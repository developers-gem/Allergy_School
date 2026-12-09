import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';
import { MOBILE, PASSWORD, bearer, createUser, login, makeApp, tokenFromOutbox } from './helpers.js';
import { User } from '../src/modules/users/user.model.js';
import { RefreshToken } from '../src/modules/auth/refresh-token.model.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import { outbox } from '../src/services/mailer.js';

const app = makeApp();
const api = () => request(app);

describe('login', () => {
  it('issues an access token and a body refresh token to mobile clients', async () => {
    const user = await createUser();
    const data = await login(app, user);
    expect(data.accessToken).toBeTruthy();
    expect(data.refreshToken).toBeTruthy();
    expect(data.user.email).toBe(user.email);
    expect(data.user).not.toHaveProperty('passwordHash');
    const me = await api().get('/api/v1/me').set(bearer(data.accessToken));
    expect(me.status).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'auth.login' })).toBe(1);
  });

  it('gives web clients an httpOnly cookie and never a body refresh token', async () => {
    const user = await createUser();
    const res = await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.refreshToken).toBeUndefined();
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^as_rt=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('returns the same generic error for an unknown email and a wrong password', async () => {
    const user = await createUser();
    const a = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.test', password: 'whatever-password' });
    const b = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'wrong-password-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(b.body.error).toMatchObject({ code: a.body.error.code, message: a.body.error.message });
  });

  it('locks the account after repeated failures, even for the correct password', async () => {
    const user = await createUser();
    for (let i = 0; i < 5; i += 1)
      await api().post('/api/v1/auth/login').send({ email: user.email, password: 'wrong-password-123' });
    const res = await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(401);
    expect((await User.findById(user._id)).lockedUntil.getTime()).toBeGreaterThan(Date.now());
    expect(await AuditLog.countDocuments({ action: 'auth.account_locked' })).toBe(1);
  });

  it('requires a verified email', async () => {
    const user = await createUser({ emailVerifiedAt: null });
    const res = await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects deactivated users and unknown body fields', async () => {
    const user = await createUser({ status: 'deactivated' });
    expect(
      (await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD })).status,
    ).toBe(401);
    const bad = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD, admin: true });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects MongoDB operator injection in the body', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
  });
});

describe('access tokens', () => {
  it('rejects missing, malformed, expired and forged tokens', async () => {
    expect((await api().get('/api/v1/me')).status).toBe(401);
    expect((await api().get('/api/v1/me').set(bearer('not-a-jwt'))).status).toBe(401);
    const user = await createUser();
    // Forged with a different key: must fail signature verification.
    const { generateKeyPair } = await import('jose');
    const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    const forged = await new SignJWT({ sid: 'x', tv: 0 })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setSubject(String(user._id))
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    expect((await api().get('/api/v1/me').set(bearer(forged))).status).toBe(401);
  });

  it('reports TOKEN_EXPIRED for an expired access token', async () => {
    const { signAccessToken } = await import('../src/modules/auth/token.service.js');
    const user = await createUser();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - 60 * 60 * 1000);
    const token = await signAccessToken({ userId: String(user._id), sessionId: 'abc', tokenVersion: 0 });
    vi.useRealTimers();
    const res = await api().get('/api/v1/me').set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });
});

describe('refresh rotation', () => {
  it('rotates the refresh token and keeps the session id', async () => {
    const user = await createUser();
    const first = await login(app, user);
    const res = await api()
      .post('/api/v1/auth/refresh')
      .set(MOBILE)
      .send({ refreshToken: first.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.data.refreshToken).not.toBe(first.refreshToken);
    expect(res.body.data.sessionId).toBe(first.sessionId);
  });

  it('revokes the whole session when a rotated token is reused, and alerts the user', async () => {
    const user = await createUser();
    const first = await login(app, user);
    const second = (
      await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: first.refreshToken })
    ).body.data;
    outbox.length = 0;
    const reuse = await api()
      .post('/api/v1/auth/refresh')
      .set(MOBILE)
      .send({ refreshToken: first.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('SESSION_REVOKED');
    // The legitimate newest token is now dead too.
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: second.refreshToken }))
        .status,
    ).toBe(401);
    expect(outbox.some((m) => m.to === user.email && /Security alert/.test(m.subject))).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'auth.refresh_reuse_detected' })).toBeGreaterThanOrEqual(
      1,
    );
  });

  it('allows only one of two concurrent rotations of the same token', async () => {
    const user = await createUser();
    const first = await login(app, user);
    const results = await Promise.all(
      [1, 2].map(() =>
        api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: first.refreshToken }),
      ),
    );
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
  });

  it('rejects an expired refresh token', async () => {
    const user = await createUser();
    const first = await login(app, user);
    await RefreshToken.updateMany({ userId: user._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: first.refreshToken }))
        .status,
    ).toBe(401);
  });

  it('web refresh via cookie requires the CSRF header and an allowed origin', async () => {
    const user = await createUser();
    const loginRes = await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
    const cookie = loginRes.headers['set-cookie'][0].split(';')[0];
    const noHeader = await api().post('/api/v1/auth/refresh').set('Cookie', cookie).send({});
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('CSRF_REJECTED');
    const badOrigin = await api()
      .post('/api/v1/auth/refresh')
      .set({ Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', Origin: 'https://evil.example' })
      .send({});
    expect(badOrigin.status).toBe(403);
    const ok = await api()
      .post('/api/v1/auth/refresh')
      .set({ Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', Origin: 'http://localhost:5173' })
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.headers['set-cookie'][0]).toMatch(/^as_rt=/);
  });
});

describe('logout and sessions', () => {
  it('logout revokes the session', async () => {
    const user = await createUser();
    const s = await login(app, user);
    expect(
      (await api().post('/api/v1/auth/logout').set(MOBILE).send({ refreshToken: s.refreshToken })).status,
    ).toBe(204);
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: s.refreshToken })).status,
    ).toBe(401);
  });

  it('logout-all revokes every session and invalidates outstanding access tokens', async () => {
    const user = await createUser();
    const a = await login(app, user);
    const b = await login(app, user);
    expect((await api().post('/api/v1/auth/logout-all').set(bearer(a.accessToken))).status).toBe(204);
    expect((await api().get('/api/v1/me').set(bearer(b.accessToken))).status).toBe(401);
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: b.refreshToken })).status,
    ).toBe(401);
  });

  it('lists sessions and revokes one, which then cannot refresh', async () => {
    const user = await createUser();
    const a = await login(app, user);
    const b = await login(app, user);
    const list = await api().get('/api/v1/auth/sessions').set(bearer(a.accessToken));
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.find((s) => s.current).id).toBe(a.sessionId);
    expect(
      (await api().delete(`/api/v1/auth/sessions/${b.sessionId}`).set(bearer(a.accessToken))).status,
    ).toBe(204);
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: b.refreshToken })).status,
    ).toBe(401);
  });

  it("cannot revoke another user's session", async () => {
    const a = await login(app, await createUser());
    const b = await login(app, await createUser());
    expect(
      (await api().delete(`/api/v1/auth/sessions/${b.sessionId}`).set(bearer(a.accessToken))).status,
    ).toBe(404);
  });
});

describe('email verification and password reset', () => {
  it('verifies an email with a single-use token', async () => {
    const user = await createUser({ emailVerifiedAt: null });
    expect((await api().post('/api/v1/auth/resend-verification').send({ email: user.email })).status).toBe(
      202,
    );
    const token = tokenFromOutbox(/verify-email\?token=/);
    expect((await api().post('/api/v1/auth/verify-email').send({ token })).status).toBe(200);
    expect((await api().post('/api/v1/auth/verify-email').send({ token })).status).toBe(400);
    expect(
      (await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD })).status,
    ).toBe(200);
  });

  it('resets a password, signs out every session, and does not reveal unknown emails', async () => {
    const user = await createUser();
    const s = await login(app, user);
    const unknown = await api().post('/api/v1/auth/forgot-password').send({ email: 'nobody@example.test' });
    expect(unknown.status).toBe(202);
    expect(outbox).toHaveLength(0);
    const res = await api().post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect(res.body.data.message).toBe(unknown.body.data.message);
    const token = tokenFromOutbox(/reset-password\?token=/);
    expect(
      (await api().post('/api/v1/auth/reset-password').send({ token, password: 'a-brand-new-password-9' }))
        .status,
    ).toBe(200);
    expect((await api().get('/api/v1/me').set(bearer(s.accessToken))).status).toBe(401);
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: s.refreshToken })).status,
    ).toBe(401);
    expect(
      (await api().post('/api/v1/auth/login').send({ email: user.email, password: 'a-brand-new-password-9' }))
        .status,
    ).toBe(200);
    expect(
      (await api().post('/api/v1/auth/reset-password').send({ token, password: 'another-password-99' }))
        .status,
    ).toBe(400);
  });

  it('rejects short passwords', async () => {
    const user = await createUser();
    await api().post('/api/v1/auth/forgot-password').send({ email: user.email });
    const token = tokenFromOutbox(/reset-password\?token=/);
    expect((await api().post('/api/v1/auth/reset-password').send({ token, password: 'short' })).status).toBe(
      422,
    );
  });

  it('change-password requires the current password and replaces every session, the current one too', async () => {
    const user = await createUser();
    const a = await login(app, user);
    const b = await login(app, user);
    const wrong = await api()
      .post('/api/v1/me/change-password')
      .set(bearer(a.accessToken))
      .send({ currentPassword: 'nope-nope-nope', newPassword: 'a-brand-new-password-9' });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    const ok = await api()
      .post('/api/v1/me/change-password')
      .set(bearer(a.accessToken))
      .set(MOBILE)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password-9' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.sessionId).not.toBe(a.sessionId);
    for (const old of [a.refreshToken, b.refreshToken])
      expect((await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: old })).status).toBe(
        401,
      );
    // The old access token is invalid (token version), the new pair works.
    expect((await api().get('/api/v1/me').set(bearer(a.accessToken))).status).toBe(401);
    expect((await api().get('/api/v1/me').set(bearer(ok.body.data.accessToken))).status).toBe(200);
    expect(
      (await api().post('/api/v1/auth/refresh').set(MOBILE).send({ refreshToken: ok.body.data.refreshToken }))
        .status,
    ).toBe(200);
  });
});

describe('registration', () => {
  it('is closed unless open registration is enabled', async () => {
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ email: 'new@example.test', password: 'long-enough-password', firstName: 'A', lastName: 'B' });
    expect(res.status).toBe(403);
  });
});

describe('rate limiting', () => {
  it('limits auth endpoints', async () => {
    const limited = makeApp({ authPerMinute: 3 });
    const codes = [];
    for (let i = 0; i < 5; i += 1)
      codes.push(
        (
          await request(limited)
            .post('/api/v1/auth/login')
            .send({ email: 'x@example.test', password: 'whatever-pass' })
        ).status,
      );
    expect(codes.slice(0, 3).every((c) => c === 401)).toBe(true);
    expect(codes[4]).toBe(429);
  });
});
