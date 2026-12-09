import request from 'supertest';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { resetEnvCache } from '../src/config/env.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import { User } from '../src/modules/users/user.model.js';
import { base32Decode, base32Encode, hotp, totpStep, verifyTotp } from '../src/utils/totp.js';
import { MOBILE, PASSWORD, addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';

const api = '/api/v1';
const codeAt = (secret, offsetSteps = 0) => hotp(secret, totpStep() + offsetSteps);

/** Sign in, set up and enable two-step sign-in; returns the secret and recovery codes. */
async function enrol(app, user) {
  const { accessToken } = await login(app, user);
  const setup = await request(app)
    .post(`${api}/me/mfa/setup`)
    .set(bearer(accessToken))
    .send({ password: PASSWORD });
  expect(setup.status).toBe(200);
  const { secret } = setup.body.data;
  const enabled = await request(app)
    .post(`${api}/me/mfa/enable`)
    .set(bearer(accessToken))
    .send({ code: codeAt(secret) });
  expect(enabled.status).toBe(200);
  return { secret, recoveryCodes: enabled.body.data.recoveryCodes, accessToken };
}

const passwordStep = (app, user) =>
  request(app).post(`${api}/auth/login`).set(MOBILE).send({ email: user.email, password: PASSWORD });

describe('TOTP primitives', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    // RFC 6238 Appendix B, truncated to 6 digits.
    expect(hotp(secret, Math.floor(59 / 30))).toBe('287082');
    expect(hotp(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(hotp(secret, Math.floor(2000000000 / 30))).toBe('279037');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });

  it('accepts one step of clock drift either way, not more, and never a step already used', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    const now = 1111111109 * 1000;
    const step = totpStep(now);
    expect(verifyTotp(secret, hotp(secret, step - 1), { now })).toBe(step - 1);
    expect(verifyTotp(secret, hotp(secret, step + 1), { now })).toBe(step + 1);
    expect(verifyTotp(secret, hotp(secret, step + 2), { now })).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step), { now, notAfterStep: step })).toBeNull();
    expect(verifyTotp(secret, 'abcdef', { now })).toBeNull();
  });
});

describe('two-step sign-in', () => {
  let app;
  beforeEach(() => {
    app = makeApp();
  });

  it('setup stores the secret encrypted and needs the password; enabling needs a valid code', async () => {
    const user = await createUser();
    const { accessToken } = await login(app, user);
    const wrong = await request(app)
      .post(`${api}/me/mfa/setup`)
      .set(bearer(accessToken))
      .send({ password: 'nope' });
    expect(wrong.status).toBe(400);

    const setup = await request(app)
      .post(`${api}/me/mfa/setup`)
      .set(bearer(accessToken))
      .send({ password: PASSWORD });
    expect(setup.body.data.otpauthUri).toMatch(/^otpauth:\/\/totp\/Allergy%20School/);
    const stored = await User.findById(user._id).select('+mfa.secretEnc').lean();
    expect(stored.mfa.secretEnc).toMatch(/^enc:v1:/);
    expect(stored.mfa.secretEnc).not.toContain(setup.body.data.secret);
    expect(stored.mfa.enabled).toBe(false);

    const bad = await request(app)
      .post(`${api}/me/mfa/enable`)
      .set(bearer(accessToken))
      .send({ code: '000000' });
    expect(bad.status).toBe(400);
    const ok = await request(app)
      .post(`${api}/me/mfa/enable`)
      .set(bearer(accessToken))
      .send({ code: codeAt(setup.body.data.secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.mfaEnabled).toBe(true);
    expect(ok.body.data.recoveryCodes).toHaveLength(10);
    // Secrets never leave the server in user views.
    expect(JSON.stringify(ok.body.data.user)).not.toMatch(/secret|recovery/i);
  });

  it('with two-step sign-in on, the password alone issues no tokens; a code completes sign-in once', async () => {
    const user = await createUser();
    const { secret } = await enrol(app, user);

    const first = await passwordStep(app, user);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ mfaRequired: true, expiresIn: 300 });
    expect(first.body.data.accessToken).toBeUndefined();
    expect(first.body.data.refreshToken).toBeUndefined();
    expect(first.headers['set-cookie']).toBeUndefined();

    // The code used to enable is spent; the next step's code works.
    const code = codeAt(secret, 1);
    const done = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: first.body.data.mfaToken, code });
    expect(done.status).toBe(200);
    expect(done.body.data.accessToken).toBeTruthy();
    expect(done.body.data.refreshToken).toBeTruthy();

    // The challenge is single-use, and the same code cannot be replayed with a new challenge.
    const again = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: first.body.data.mfaToken, code });
    expect(again.status).toBe(401);
    const second = await passwordStep(app, user);
    const replay = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: second.body.data.mfaToken, code });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('MFA_INVALID');

    const audit = await AuditLog.find({ action: 'auth.login', actorId: user._id }).lean();
    expect(audit.map((x) => x.metadata.mfa).sort()).toEqual(['none', 'totp']);
  });

  it('web clients get the refresh cookie only after the second step', async () => {
    const user = await createUser();
    const { secret } = await enrol(app, user);
    const web = { 'X-Client': 'web' };
    const first = await request(app)
      .post(`${api}/auth/login`)
      .set(web)
      .send({ email: user.email, password: PASSWORD });
    expect(first.headers['set-cookie']).toBeUndefined();
    const done = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(web)
      .send({ mfaToken: first.body.data.mfaToken, code: codeAt(secret, 1) });
    expect(done.status).toBe(200);
    expect(String(done.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(done.body.data.refreshToken).toBeUndefined();
  });

  it('a recovery code works once, in any format', async () => {
    const user = await createUser();
    const { recoveryCodes } = await enrol(app, user);
    const messy = ` ${recoveryCodes[0].toLowerCase().replace('-', ' ')} `;
    const c1 = await passwordStep(app, user);
    const ok = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c1.body.data.mfaToken, recoveryCode: messy });
    expect(ok.status).toBe(200);
    const c2 = await passwordStep(app, user);
    const reuse = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c2.body.data.mfaToken, recoveryCode: recoveryCodes[0] });
    expect(reuse.status).toBe(401);
    expect(await AuditLog.countDocuments({ action: 'auth.mfa_recovery_code_used', actorId: user._id })).toBe(
      1,
    );
  });

  it('wrong codes count towards the account lockout and end the challenge', async () => {
    const user = await createUser();
    await enrol(app, user);
    const c = await passwordStep(app, user);
    for (let i = 0; i < 5; i += 1) {
      const r = await request(app)
        .post(`${api}/auth/mfa/verify`)
        .set(MOBILE)
        .send({ mfaToken: c.body.data.mfaToken, code: '000000' });
      expect(r.status).toBe(401);
    }
    const locked = await User.findById(user._id).lean();
    expect(locked.lockedUntil.getTime()).toBeGreaterThan(Date.now());
    const after = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c.body.data.mfaToken, code: '000000' });
    expect(after.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');
    expect(await AuditLog.countDocuments({ action: 'auth.account_locked' })).toBe(1);
  });

  it('a challenge expires after five minutes', async () => {
    const user = await createUser();
    const { secret } = await enrol(app, user);
    const c = await passwordStep(app, user);
    const { AuthToken } = await import('../src/modules/auth/auth-token.model.js');
    await AuthToken.updateMany(
      { userId: user._id, purpose: 'mfa_login' },
      { $set: { expiresAt: new Date(Date.now() - 1) } },
    );
    const r = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c.body.data.mfaToken, code: codeAt(secret, 1) });
    expect(r.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');
  });

  it('turning it off needs the password and a code; platform administrators cannot', async () => {
    const user = await createUser();
    const { secret, accessToken } = await enrol(app, user);
    const noCode = await request(app)
      .post(`${api}/me/mfa/disable`)
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: '000000' });
    expect(noCode.status).toBe(400);
    const off = await request(app)
      .post(`${api}/me/mfa/disable`)
      .set(bearer(accessToken))
      .send({ password: PASSWORD, code: codeAt(secret, 1) });
    expect(off.status).toBe(200);
    expect(off.body.data.user.mfaEnabled).toBe(false);
    expect((await passwordStep(app, user)).body.data.accessToken).toBeTruthy();

    const admin = await createUser({ platformRole: 'super_admin' });
    const a = await enrol(app, admin);
    const refused = await request(app)
      .post(`${api}/me/mfa/disable`)
      .set(bearer(a.accessToken))
      .send({ password: PASSWORD, code: codeAt(a.secret, 1) });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('MFA_REQUIRED');
  });

  it('recovery codes can be replaced; the old ones stop working', async () => {
    const user = await createUser();
    const { secret, recoveryCodes, accessToken } = await enrol(app, user);
    const r = await request(app)
      .post(`${api}/me/mfa/recovery-codes`)
      .set(bearer(accessToken))
      .send({ code: codeAt(secret, 1) });
    expect(r.status).toBe(200);
    expect(r.body.data.recoveryCodes).toHaveLength(10);
    const c = await passwordStep(app, user);
    const old = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c.body.data.mfaToken, recoveryCode: recoveryCodes[1] });
    expect(old.status).toBe(401);
  });
});

describe('where two-step sign-in is required', () => {
  afterEach(() => {
    delete process.env.PLATFORM_MFA_REQUIRED;
    resetEnvCache();
  });

  it('platform routes need it when PLATFORM_MFA_REQUIRED is on (the production default)', async () => {
    process.env.PLATFORM_MFA_REQUIRED = 'true';
    resetEnvCache();
    const app = makeApp();
    const admin = await createUser({ platformRole: 'super_admin' });
    const { accessToken } = await login(app, admin);
    const blocked = await request(app).get(`${api}/platform/schools`).set(bearer(accessToken));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('MFA_SETUP_REQUIRED');
    // Non-admins still see nothing at all.
    const other = await createUser();
    const o = await login(app, other);
    expect((await request(app).get(`${api}/platform/schools`).set(bearer(o.accessToken))).status).toBe(404);

    const { secret } = await enrol(app, admin);
    const c = await passwordStep(app, admin);
    const done = await request(app)
      .post(`${api}/auth/mfa/verify`)
      .set(MOBILE)
      .send({ mfaToken: c.body.data.mfaToken, code: codeAt(secret, 1) });
    const allowed = await request(app).get(`${api}/platform/schools`).set(bearer(done.body.data.accessToken));
    expect(allowed.status).toBe(200);
  });

  it("a school's setting applies to its administrators and nurses, not to other roles", async () => {
    const app = makeApp();
    const school = await createSchool({ settings: { requireMfaForStaff: true } });
    const nurse = await createUser();
    const teacher = await createUser();
    await addMember(school, nurse, ['nurse']);
    await addMember(school, teacher, ['teacher']);
    const n = await login(app, nurse);
    const t = await login(app, teacher);
    const nurseRes = await request(app).get(`${api}/schools/${school._id}`).set(bearer(n.accessToken));
    expect(nurseRes.status).toBe(403);
    expect(nurseRes.body.error.code).toBe('MFA_SETUP_REQUIRED');
    expect((await request(app).get(`${api}/schools/${school._id}`).set(bearer(t.accessToken))).status).toBe(
      200,
    );
    // The nurse can still reach their own account to turn it on.
    expect((await request(app).get(`${api}/me`).set(bearer(n.accessToken))).status).toBe(200);
  });
});

describe('platform reset of two-step sign-in', () => {
  it('clears it, signs the person out everywhere, and audits the reason', async () => {
    const app = makeApp();
    const user = await createUser();
    await enrol(app, user);
    const c = await passwordStep(app, user);
    expect(c.body.data.mfaRequired).toBe(true);
    const admin = await createUser({ platformRole: 'super_admin' });
    const { accessToken } = await login(app, admin);

    const short = await request(app)
      .post(`${api}/platform/users/${user._id}/mfa-reset`)
      .set(bearer(accessToken))
      .send({ reason: 'lost' });
    expect(short.status).toBe(422);
    const res = await request(app)
      .post(`${api}/platform/users/${user._id}/mfa-reset`)
      .set(bearer(accessToken))
      .send({ reason: 'Lost phone; identity confirmed by school office call-back' });
    expect(res.status).toBe(200);
    expect(res.body.data.mfaEnabled).toBe(false);
    const audit = await AuditLog.findOne({ action: 'platform.user_mfa_reset' }).lean();
    expect(audit.metadata.reason).toMatch(/identity confirmed/);
    expect((await passwordStep(app, user)).body.data.accessToken).toBeTruthy();

    const self = await request(app)
      .post(`${api}/platform/users/${admin._id}/mfa-reset`)
      .set(bearer(accessToken))
      .send({ reason: 'Trying to reset my own' });
    expect(self.status).toBe(409);
  });
});
