import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MOBILE, PASSWORD, addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { outbox } from '../src/services/mailer.js';
import { School } from '../src/modules/schools/school.model.js';
import { SchoolSubscription } from '../src/modules/schools/subscription.model.js';

const app = makeApp();
const api = () => request(app);
const inviteToken = () => outbox.at(-1).text.match(/\/invite\/([A-Za-z0-9_-]+)/)[1];

async function adminOf(school) {
  const admin = await createUser();
  await addMember(school, admin, ['school_admin']);
  return (await login(app, admin)).accessToken;
}

describe('invitations', () => {
  it('a new person previews and accepts an invitation, creating a verified account', async () => {
    const school = await createSchool();
    const token = await adminOf(school);
    const res = await api()
      .post(`/api/v1/schools/${school.id}/invitations`)
      .set(bearer(token))
      .send({ email: 'Nurse.New@Example.test', roles: ['nurse'], title: 'School nurse' });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toMatch(/tokenHash/);
    const raw = inviteToken();
    const preview = await api().get(`/api/v1/invitations/${raw}`);
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body.data)).toContain(school.name);
    const missing = await api().post(`/api/v1/invitations/${raw}/accept`).send({});
    expect(missing.status).toBe(422);
    const accept = await api()
      .post(`/api/v1/invitations/${raw}/accept`)
      .set(MOBILE)
      .send({ firstName: 'Nia', lastName: 'Fictional', password: 'a-strong-password-1' });
    expect(accept.status).toBeLessThan(300);
    expect(accept.body.data.accessToken).toBeTruthy();
    const login2 = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'nurse.new@example.test', password: 'a-strong-password-1' });
    expect(login2.status).toBe(200);
    // single use
    expect((await api().get(`/api/v1/invitations/${raw}`)).status).toBe(404);
    expect(
      (
        await api()
          .post(`/api/v1/invitations/${raw}/accept`)
          .send({ firstName: 'A', lastName: 'B', password: 'a-strong-password-1' })
      ).status,
    ).toBe(404);
  });

  it('an existing account must be signed in as the invited email to accept', async () => {
    const school = await createSchool();
    const token = await adminOf(school);
    const existing = await createUser();
    await api()
      .post(`/api/v1/schools/${school.id}/invitations`)
      .set(bearer(token))
      .send({ email: existing.email, roles: ['teacher'] });
    const raw = inviteToken();
    const anon = await api().post(`/api/v1/invitations/${raw}/accept`).send({});
    expect(anon.status).toBe(409);
    expect(anon.body.error.code).toBe('SIGN_IN_REQUIRED');
    const someoneElse = (await login(app, await createUser())).accessToken;
    expect(
      (await api().post(`/api/v1/invitations/${raw}/accept`).set(bearer(someoneElse)).send({})).body.error
        .code,
    ).toBe('SIGN_IN_REQUIRED');
    const own = (await login(app, existing)).accessToken;
    const ok = await api().post(`/api/v1/invitations/${raw}/accept`).set(bearer(own)).send({});
    expect(ok.status).toBeLessThan(300);
    expect((await api().get(`/api/v1/schools/${school.id}`).set(bearer(own))).status).toBe(200);
  });

  it('revoked and re-sent invitations invalidate the earlier link; existing members cannot be re-invited', async () => {
    const school = await createSchool();
    const token = await adminOf(school);
    const inv = (
      await api()
        .post(`/api/v1/schools/${school.id}/invitations`)
        .set(bearer(token))
        .send({ email: 'x1@example.test', roles: ['teacher'] })
    ).body.data;
    const first = inviteToken();
    expect(
      (await api().post(`/api/v1/schools/${school.id}/invitations/${inv.id}/resend`).set(bearer(token)))
        .status,
    ).toBe(201);
    const second = inviteToken();
    expect(second).not.toBe(first);
    expect((await api().get(`/api/v1/invitations/${first}`)).status).toBe(404);
    const latest = (
      await api().get(`/api/v1/schools/${school.id}/invitations?status=pending`).set(bearer(token))
    ).body.data[0];
    expect(
      (await api().post(`/api/v1/schools/${school.id}/invitations/${latest.id}/revoke`).set(bearer(token)))
        .status,
    ).toBeLessThan(300);
    expect((await api().get(`/api/v1/invitations/${second}`)).status).toBe(404);

    const member = await createUser();
    await addMember(school, member, ['nurse']);
    const dup = await api()
      .post(`/api/v1/schools/${school.id}/invitations`)
      .set(bearer(token))
      .send({ email: member.email, roles: ['nurse'] });
    expect(dup.body.error.code).toBe('ALREADY_MEMBER');
  });
});

describe('platform onboarding', () => {
  it('is invisible to non-platform users', async () => {
    const token = (await login(app, await createUser())).accessToken;
    expect((await api().get('/api/v1/platform/schools').set(bearer(token))).status).toBe(404);
  });

  it('onboards a school, and the admin accepting activates it', async () => {
    const sa = (await login(app, await createUser({ platformRole: 'super_admin' }))).accessToken;
    const body = {
      school: {
        name: 'Cedar Hollow Demo School (FICTIONAL)',
        slug: 'cedar-hollow',
        timezone: 'America/Denver',
      },
      admin: { email: 'principal@example.test' },
    };
    const res = await api().post('/api/v1/platform/schools').set(bearer(sa)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.school.status).toBe('onboarding');
    expect(await SchoolSubscription.countDocuments({ schoolId: res.body.data.school.id })).toBe(1);
    expect((await api().post('/api/v1/platform/schools').set(bearer(sa)).send(body)).body.error.code).toBe(
      'SLUG_TAKEN',
    );
    const bad = await api()
      .post('/api/v1/platform/schools')
      .set(bearer(sa))
      .send({ ...body, school: { ...body.school, slug: 'other', timezone: 'Mars/Base' } });
    expect(bad.status).toBe(422);

    const raw = inviteToken();
    const accept = await api()
      .post(`/api/v1/invitations/${raw}/accept`)
      .send({ firstName: 'Pat', lastName: 'Fictional', password: PASSWORD });
    expect(accept.status).toBeLessThan(300);
    expect((await School.findById(res.body.data.school.id)).status).toBe('active');
  });

  it('a super admin can deactivate a user, which ends their sessions, but not themselves', async () => {
    const saUser = await createUser({ platformRole: 'super_admin' });
    const sa = (await login(app, saUser)).accessToken;
    const user = await createUser();
    const s = await login(app, user);
    expect(
      (await api().patch(`/api/v1/platform/users/${user.id}`).set(bearer(sa)).send({ status: 'deactivated' }))
        .status,
    ).toBe(200);
    expect((await api().get('/api/v1/me').set(bearer(s.accessToken))).status).toBe(401);
    expect(
      (
        await api()
          .patch(`/api/v1/platform/users/${saUser.id}`)
          .set(bearer(sa))
          .send({ status: 'deactivated' })
      ).body.error.code,
    ).toBe('SELF_DEACTIVATION');
  });
});
