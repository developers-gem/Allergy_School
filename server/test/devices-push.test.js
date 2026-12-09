import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { addMember, createSchool, createUser, login, makeApp, MOBILE } from './helpers.js';
import { DeviceToken } from '../src/modules/devices/device-token.model.js';
import { fcmMessage, PUSH_TEXT, setPushTransport } from '../src/modules/devices/push.service.js';
import { notify } from '../src/modules/notifications/notifications.service.js';

const TOKEN_A = 'fcm-token-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'fcm-token-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('mobile devices and push', () => {
  let app;
  let school;
  let user;
  let session;
  /** @type {any[]} */
  let sent;
  const auth = (s = session) => ({ ...MOBILE, Authorization: `Bearer ${s.accessToken}` });

  beforeEach(async () => {
    app = makeApp();
    school = await createSchool();
    user = await createUser();
    await addMember(school, user, ['teacher'], { status: 'active' });
    session = await login(app, user);
    sent = [];
    setPushTransport(async (m) => {
      sent.push(m);
      return m.token === TOKEN_B ? 'invalid_token' : 'sent';
    });
  });
  afterEach(() => setPushTransport(null));

  it('registers a device and pushes generic, id-only data for each notification', async () => {
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned', link: '/s/x/tasks/1' });
    expect(sent).toHaveLength(1);
    expect(sent[0].data).toEqual({
      type: 'task_assigned',
      notificationId: expect.any(String),
      schoolId: String(school._id),
    });
    // The lock-screen text says nothing about what happened, whom it concerns or which school.
    const msg = fcmMessage(sent[0]);
    expect(msg.message.notification).toEqual(PUSH_TEXT);
    expect(JSON.stringify(msg)).not.toContain(school.name);
    expect(JSON.stringify(msg)).not.toContain(user.name.last);
    expect(Object.keys(msg.message.data).sort()).toEqual(['notificationId', 'schoolId', 'type']);

    // The app opens the push by fetching the notification after sign-in.
    const one = await request(app)
      .get(`/api/v1/schools/${school._id}/notifications/${sent[0].data.notificationId}`)
      .set(auth())
      .expect(200);
    expect(one.body.data.type).toBe('task_assigned');
  });

  it('never returns or stores more than needed, and requires sign-in', async () => {
    await request(app).post('/api/v1/me/devices').send({ token: TOKEN_A, platform: 'ios' }).expect(401);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: 'short', platform: 'ios' })
      .expect(422);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'web' })
      .expect(422);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'ios' })
      .expect(204);
    const d = await DeviceToken.findOne({ userId: user._id }).lean();
    expect(d.tokenHash).not.toBe(TOKEN_A);
    expect(d.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    // The raw token is stored only encrypted.
    expect(JSON.stringify(d)).not.toContain(TOKEN_A);
    expect(d.tokenEnc).toMatch(/^enc:v1:/);
  });

  it('removes the push tokens of a session as soon as it is revoked from another device', async () => {
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    const other = await login(app, user);
    const sessions = await request(app).get('/api/v1/auth/sessions').set(auth(other));
    const target = sessions.body.data.find((x) => !x.current);
    await request(app).delete(`/api/v1/auth/sessions/${target.id}`).set(auth(other)).expect(204);
    expect(await DeviceToken.countDocuments({ userId: user._id })).toBe(0);
  });

  it('stops pushing after sign-out, after unregistering, and drops tokens the provider rejects', async () => {
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_B, platform: 'ios' })
      .expect(204);
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned' });
    expect(sent.map((m) => m.token).sort()).toEqual([TOKEN_A, TOKEN_B]);
    expect(await DeviceToken.countDocuments({ userId: user._id })).toBe(1); // B was rejected

    await request(app).post('/api/v1/me/devices/unregister').set(auth()).send({ token: TOKEN_A }).expect(204);
    sent = [];
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned' });
    expect(sent).toHaveLength(0);

    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await request(app)
      .post('/api/v1/auth/logout')
      .set(auth())
      .send({ refreshToken: session.refreshToken })
      .expect(204);
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned' });
    expect(sent).toHaveLength(0);
    expect(await DeviceToken.countDocuments({ userId: user._id })).toBe(0); // pruned: session ended
  });

  it('moves a token to whoever registers it last (a shared device)', async () => {
    const other = await createUser();
    await addMember(school, other, ['teacher'], { status: 'active' });
    const s2 = await login(app, other);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth(s2))
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned' });
    expect(sent).toHaveLength(0);
    await notify({ schoolId: school._id, userIds: [other._id], type: 'task_assigned' });
    expect(sent).toHaveLength(1);
    // Another user cannot unregister someone else's device.
    await request(app).post('/api/v1/me/devices/unregister').set(auth()).send({ token: TOKEN_A }).expect(204);
    expect(await DeviceToken.countDocuments({})).toBe(1);
  });

  it('cannot read another member’s notification', async () => {
    const other = await createUser();
    await addMember(school, other, ['teacher'], { status: 'active' });
    await request(app)
      .post('/api/v1/me/devices')
      .set(auth())
      .send({ token: TOKEN_A, platform: 'android' })
      .expect(204);
    await notify({ schoolId: school._id, userIds: [user._id], type: 'task_assigned' });
    const s2 = await login(app, other);
    await request(app)
      .get(`/api/v1/schools/${school._id}/notifications/${sent[0].data.notificationId}`)
      .set(auth(s2))
      .expect(404);
  });
});
