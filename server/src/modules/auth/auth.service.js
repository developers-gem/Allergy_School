// @ts-check
import { randomBytes, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { hashToken, randomToken } from '../../utils/crypto.js';
import { decryptField } from '../../utils/field-crypto.js';
import { base32Encode, verifyTotp } from '../../utils/totp.js';
import { emails } from '../../services/mailer.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { RefreshToken } from './refresh-token.model.js';
import { DeviceToken } from '../devices/device-token.model.js';
import { AuthToken } from './auth-token.model.js';
import { hashPassword, verifyPassword } from './password.service.js';
import { signAccessToken } from './token.service.js';

const DAY_MS = 86_400_000;
const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');

/** @param {import('express').Request} req */
export function clientType(req) {
  const c = req.headers['x-client'];
  return c === 'ios' || c === 'android' ? c : 'web';
}

/**
 * Create a session (refresh-token family) or rotate within one.
 * @param {any} user
 * @param {{ req: import('express').Request, deviceLabel?: string, familyId?: string, parentId?: any, familyExpiresAt?: Date, client?: string }} opts
 */
export async function issueTokens(user, opts) {
  const e = env();
  const now = Date.now();
  const familyId = opts.familyId ?? randomUUID();
  const familyExpiresAt = opts.familyExpiresAt ?? new Date(now + e.REFRESH_TOKEN_ABSOLUTE_DAYS * DAY_MS);
  const expiresAt = new Date(Math.min(now + e.REFRESH_TOKEN_IDLE_DAYS * DAY_MS, familyExpiresAt.getTime()));
  const refreshToken = randomToken();
  await RefreshToken.create({
    userId: user._id,
    familyId,
    tokenHash: hashToken(refreshToken),
    parentId: opts.parentId ?? null,
    client: opts.client ?? clientType(opts.req),
    deviceLabel: (opts.deviceLabel ?? '').slice(0, 100),
    ip: opts.req.ip ?? '',
    userAgent: String(opts.req.headers['user-agent'] ?? '').slice(0, 300),
    expiresAt,
    familyExpiresAt,
  });
  const accessToken = await signAccessToken({
    userId: String(user._id),
    sessionId: familyId,
    tokenVersion: user.tokenVersion,
  });
  return {
    accessToken,
    refreshToken,
    refreshExpiresAt: expiresAt,
    expiresIn: e.ACCESS_TOKEN_TTL_SECONDS,
    sessionId: familyId,
  };
}

/** @param {string} email @param {string} password @param {{ req: any, deviceLabel?: string }} ctx */
const MFA_CHALLENGE_MS = 5 * 60_000;

/** Count a failed sign-in attempt (password or second step) and lock the account at the limit. */
async function recordSignInFailure(user, now, req) {
  const e = env();
  const failures = user.failedLoginCount + 1;
  const lock = failures >= e.LOGIN_MAX_FAILURES;
  await User.updateOne(
    { _id: user._id },
    lock
      ? {
          $set: { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + e.LOGIN_LOCK_MINUTES * 60_000) },
        }
      : { $set: { failedLoginCount: failures } },
  );
  if (lock) {
    // A locked account also loses any open second-step challenge.
    await AuthToken.updateMany(
      { userId: user._id, purpose: 'mfa_login', usedAt: null },
      { $set: { usedAt: now } },
    );
    await recordAudit({
      action: 'auth.account_locked',
      actorId: null,
      entity: { type: 'User', id: user._id },
      req,
    });
  }
}

async function completeSignIn(user, ctx, metadata = {}) {
  const now = new Date();
  await User.updateOne(
    { _id: user._id },
    { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now } },
  );
  const tokens = await issueTokens(user, { req: ctx.req, deviceLabel: ctx.deviceLabel });
  await recordAudit({
    action: 'auth.login',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    metadata: { client: clientType(ctx.req), ...metadata },
    req: ctx.req,
  });
  return { user, tokens };
}

/**
 * Password sign-in. With two-step sign-in on, no tokens are issued yet: the caller gets a
 * short-lived challenge to exchange, with a code, at POST /auth/mfa/verify.
 * @returns {Promise<{ user: any, tokens: any } | { mfaToken: string, expiresIn: number }>}
 */
export async function login(email, password, ctx) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const now = new Date();
  const locked = Boolean(user?.lockedUntil && user.lockedUntil > now);
  const valid = await verifyPassword(locked ? null : user?.passwordHash, password);

  if (!user || !valid) {
    if (user && !locked) await recordSignInFailure(user, now, ctx.req);
    throw invalidCredentials();
  }
  if (user.status !== 'active') throw invalidCredentials();
  if (!user.emailVerifiedAt)
    throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address before signing in.');

  if (user.mfa?.enabled) {
    const mfaToken = await createAuthToken(user._id, 'mfa_login', MFA_CHALLENGE_MS);
    return { mfaToken, expiresIn: MFA_CHALLENGE_MS / 1000 };
  }
  return completeSignIn(user, ctx, { mfa: 'none' });
}

const mfaInvalid = () =>
  new ApiError(401, 'MFA_INVALID', 'The code is not correct. Check your authenticator app and try again.');

/**
 * Second sign-in step: a code from the authenticator app, or a single-use recovery code.
 * Wrong codes count towards the same lockout as wrong passwords. A code is accepted once only.
 * @param {string} mfaToken @param {{ code?: string, recoveryCode?: string }} answer
 */
export async function verifyMfaLogin(mfaToken, answer, ctx) {
  const now = new Date();
  const challenge = await AuthToken.findOne({
    tokenHash: hashToken(mfaToken),
    purpose: 'mfa_login',
    usedAt: null,
    expiresAt: { $gt: now },
  }).lean();
  if (!challenge)
    throw new ApiError(
      401,
      'MFA_CHALLENGE_EXPIRED',
      'Your sign-in has timed out. Enter your password again.',
    );
  const user = await User.findById(challenge.userId).select(
    '+mfa.secretEnc +mfa.recoveryCodeHashes +mfa.lastStep',
  );
  if (!user || user.status !== 'active' || !user.mfa?.enabled || !user.mfa.secretEnc)
    throw invalidCredentials();
  if (user.lockedUntil && user.lockedUntil > now) throw invalidCredentials();

  let method = null;
  if (answer.code) {
    const step = verifyTotp(decryptField(user.mfa.secretEnc), answer.code, {
      now: now.getTime(),
      notAfterStep: user.mfa.lastStep ?? null,
    });
    if (step !== null) {
      // Conditional update: two requests racing with the same code cannot both pass.
      const res = await User.updateOne(
        { _id: user._id, $or: [{ 'mfa.lastStep': null }, { 'mfa.lastStep': { $lt: step } }] },
        { $set: { 'mfa.lastStep': step } },
      );
      if (res.modifiedCount === 1) method = 'totp';
    }
  } else if (answer.recoveryCode) {
    const hash = hashToken(normaliseRecoveryCode(answer.recoveryCode));
    const res = await User.updateOne(
      { _id: user._id, 'mfa.recoveryCodeHashes': hash },
      { $pull: { 'mfa.recoveryCodeHashes': hash } },
    );
    if (res.modifiedCount === 1) method = 'recovery_code';
  }
  if (!method) {
    await recordSignInFailure(user, now, ctx.req);
    throw mfaInvalid();
  }
  const used = await AuthToken.updateOne({ _id: challenge._id, usedAt: null }, { $set: { usedAt: now } });
  if (used.modifiedCount !== 1)
    throw new ApiError(
      401,
      'MFA_CHALLENGE_EXPIRED',
      'Your sign-in has timed out. Enter your password again.',
    );
  if (method === 'recovery_code') {
    await recordAudit({
      action: 'auth.mfa_recovery_code_used',
      actorId: user._id,
      entity: { type: 'User', id: user._id },
      metadata: { remaining: Math.max(0, (user.mfa.recoveryCodeHashes?.length ?? 1) - 1) },
      req: ctx.req,
    });
  }
  return completeSignIn(user, ctx, { mfa: method });
}

/** Recovery codes are shown as xxxx-xxxx; accept them with any case, spaces or dashes. */
export const normaliseRecoveryCode = (code) => code.toUpperCase().replace(/[^A-Z2-7]/g, '');

/** Ten new single-use recovery codes. Returns the codes (shown once) and their hashes (stored). */
export function newRecoveryCodes() {
  const codes = Array.from({ length: 10 }, () => {
    const raw = base32Encode(randomBytes(5)); // 8 characters
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  });
  return { codes, hashes: codes.map((c) => hashToken(normaliseRecoveryCode(c))) };
}

/**
 * End every session (refresh-token family) matching the filter and remove the push tokens registered
 * under those sessions, so a signed-out device stops receiving pushes at once.
 * @returns {Promise<number>} the number of sessions ended
 */
async function endSessions(filter, reason) {
  const live = { ...filter, revokedAt: null };
  const families = await RefreshToken.distinct('familyId', live);
  if (!families.length) return 0;
  await RefreshToken.updateMany(live, { $set: { revokedAt: new Date(), revokeReason: reason } });
  await DeviceToken.deleteMany({ sessionId: { $in: families } });
  return families.length;
}

async function revokeFamily(familyId, reason) {
  await endSessions({ familyId }, reason);
}

/** Rotate a refresh token. A reused (already rotated or revoked) token revokes its whole session. */
export async function refresh(rawToken, ctx) {
  const doc = await RefreshToken.findOne({ tokenHash: hashToken(rawToken) });
  if (!doc) throw errors.unauthenticated('Your session has ended. Please sign in again.');
  const now = new Date();

  const reuse = async () => {
    await revokeFamily(doc.familyId, 'reuse_detected');
    await recordAudit({
      action: 'auth.refresh_reuse_detected',
      actorId: null,
      entity: { type: 'User', id: doc.userId },
      metadata: { client: doc.client },
      req: ctx.req,
    });
    const owner = await User.findById(doc.userId).lean();
    if (owner) await emails.sessionAlert(owner.email);
    return new ApiError(401, 'SESSION_REVOKED', 'Your session has ended. Please sign in again.');
  };

  if (doc.revokedAt || doc.rotatedAt) throw await reuse();
  if (doc.expiresAt <= now) throw errors.unauthenticated('Your session has expired. Please sign in again.');
  const user = await User.findById(doc.userId);
  if (!user || user.status !== 'active') {
    await revokeFamily(doc.familyId, 'user_inactive');
    throw errors.unauthenticated();
  }
  // Atomic claim: only one concurrent request can rotate a given token.
  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: doc._id, rotatedAt: null, revokedAt: null },
    { $set: { rotatedAt: now } },
  );
  if (!claimed) throw await reuse();

  const tokens = await issueTokens(user, {
    req: ctx.req,
    familyId: doc.familyId,
    parentId: doc._id,
    familyExpiresAt: doc.familyExpiresAt,
    client: doc.client,
    deviceLabel: doc.deviceLabel,
  });
  return { user, tokens };
}

/** Revoke the session identified by a refresh token and/or session id. Silent if unknown. */
export async function logout({ rawToken, sessionId, userId }) {
  if (rawToken) {
    const doc = await RefreshToken.findOne({ tokenHash: hashToken(rawToken) }).lean();
    if (doc) await revokeFamily(doc.familyId, 'logout');
  }
  if (sessionId && userId) await endSessions({ familyId: sessionId, userId }, 'logout');
}

/** Revoke every session and invalidate every outstanding access token. */
export async function revokeAllSessions(userId, reason) {
  await endSessions({ userId }, reason);
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
}

export async function listSessions(userId, currentSessionId) {
  const heads = await RefreshToken.find({
    userId,
    revokedAt: null,
    rotatedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .lean();
  const firstSeen = await RefreshToken.aggregate([
    { $match: { familyId: { $in: heads.map((h) => h.familyId) } } },
    { $group: { _id: '$familyId', startedAt: { $min: '$createdAt' } } },
  ]);
  const started = new Map(firstSeen.map((f) => [f._id, f.startedAt]));
  return heads.map((h) => ({
    id: h.familyId,
    client: h.client,
    deviceLabel: h.deviceLabel,
    userAgent: h.userAgent,
    startedAt: started.get(h.familyId) ?? h.createdAt,
    lastUsedAt: h.createdAt,
    expiresAt: h.expiresAt,
    current: h.familyId === currentSessionId,
  }));
}

export async function revokeSession(userId, familyId) {
  if (!(await endSessions({ userId, familyId }, 'user_revoked'))) throw errors.notFound('Session not found.');
}

/** Issue a single-use email token, invalidating earlier unused tokens of the same purpose. */
async function createAuthToken(userId, purpose, ttlMs) {
  await AuthToken.updateMany({ userId, purpose, usedAt: null }, { $set: { usedAt: new Date() } });
  const raw = randomToken();
  await AuthToken.create({
    userId,
    purpose,
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return raw;
}

async function consumeAuthToken(raw, purpose) {
  const now = new Date();
  const doc = await AuthToken.findOneAndUpdate(
    { tokenHash: hashToken(raw), purpose, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  );
  if (!doc) throw new ApiError(400, 'INVALID_TOKEN', 'This link is invalid or has expired.');
  return doc;
}

export async function sendVerificationEmail(user) {
  const raw = await createAuthToken(user._id, 'verify_email', DAY_MS);
  await emails.verifyEmail(user.email, `${env().WEB_APP_URL}/verify-email?token=${raw}`);
}

/** Open registration (disabled by default). Response is identical whether or not the email exists. */
export async function register({ email, password, firstName, lastName }, req) {
  if (!env().ALLOW_OPEN_REGISTRATION)
    throw errors.forbidden('Registration is by invitation from your school.');
  const existing = await User.findOne({ email }).lean();
  if (existing) return;
  const user = await User.create({
    email,
    passwordHash: await hashPassword(password),
    name: { first: firstName, last: lastName },
  });
  await recordAudit({
    action: 'auth.registered',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  await sendVerificationEmail(user);
}

export async function verifyEmail(raw, req) {
  const token = await consumeAuthToken(raw, 'verify_email');
  await User.updateOne(
    { _id: token.userId, emailVerifiedAt: null },
    { $set: { emailVerifiedAt: new Date() } },
  );
  await recordAudit({
    action: 'auth.email_verified',
    actorId: token.userId,
    entity: { type: 'User', id: token.userId },
    req,
  });
}

export async function resendVerification(email) {
  const user = await User.findOne({ email, emailVerifiedAt: null, status: 'active' }).lean();
  if (user) await sendVerificationEmail(user);
}

export async function forgotPassword(email, req) {
  const user = await User.findOne({ email, status: 'active' }).lean();
  if (!user) return;
  const raw = await createAuthToken(user._id, 'reset_password', 3_600_000);
  await emails.resetPassword(user.email, `${env().WEB_APP_URL}/reset-password?token=${raw}`);
  await recordAudit({
    action: 'auth.password_reset_requested',
    actorId: null,
    entity: { type: 'User', id: user._id },
    req,
  });
}

export async function resetPassword(raw, password, req) {
  const token = await consumeAuthToken(raw, 'reset_password');
  const user = await User.findById(token.userId);
  if (!user || user.status !== 'active')
    throw new ApiError(400, 'INVALID_TOKEN', 'This link is invalid or has expired.');
  user.passwordHash = await hashPassword(password);
  user.failedLoginCount = 0;
  user.lockedUntil = null;
  // Receiving the reset email proves control of the address.
  user.emailVerifiedAt ??= new Date();
  await user.save();
  await revokeAllSessions(user._id, 'password_reset');
  await recordAudit({
    action: 'auth.password_reset',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  await emails.passwordChanged(user.email);
}

/**
 * Change password. Every session ends, including the current one, and the caller gets a new session
 * (a new refresh-token family) for the same client, so a refresh token copied before the change is useless.
 * Push tokens registered for the old session move to the new one.
 */
export async function changePassword(userId, currentSessionId, currentPassword, newPassword, req) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new ApiError(400, 'INVALID_PASSWORD', 'Your current password is incorrect.');
  }
  const current = await RefreshToken.findOne({ userId, familyId: currentSessionId })
    .sort({ createdAt: -1 })
    .lean();
  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion += 1;
  await user.save();
  const pushTokens = await DeviceToken.find({ sessionId: currentSessionId }).lean();
  await endSessions({ userId }, 'password_changed');
  const tokens = await issueTokens(user, {
    req,
    client: current?.client,
    deviceLabel: current?.deviceLabel,
  });
  if (pushTokens.length)
    await DeviceToken.insertMany(
      pushTokens.map(({ _id, ...d }) => ({ ...d, sessionId: tokens.sessionId, lastSeenAt: new Date() })),
    );
  await recordAudit({
    action: 'auth.password_changed',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  await emails.passwordChanged(user.email);
  return { user, tokens };
}
