// @ts-check
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { hashToken, randomToken } from '../../utils/crypto.js';
import { emails } from '../../services/mailer.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { RefreshToken } from './refresh-token.model.js';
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
export async function login(email, password, ctx) {
  const e = env();
  const user = await User.findOne({ email }).select('+passwordHash');
  const now = new Date();
  const locked = Boolean(user?.lockedUntil && user.lockedUntil > now);
  const valid = await verifyPassword(locked ? null : user?.passwordHash, password);

  if (!user || !valid) {
    if (user && !locked) {
      const failures = user.failedLoginCount + 1;
      const lock = failures >= e.LOGIN_MAX_FAILURES;
      await User.updateOne(
        { _id: user._id },
        lock
          ? {
              $set: {
                failedLoginCount: 0,
                lockedUntil: new Date(now.getTime() + e.LOGIN_LOCK_MINUTES * 60_000),
              },
            }
          : { $set: { failedLoginCount: failures } },
      );
      if (lock)
        await recordAudit({
          action: 'auth.account_locked',
          actorId: null,
          entity: { type: 'User', id: user._id },
          req: ctx.req,
        });
    }
    throw invalidCredentials();
  }
  if (user.status !== 'active') throw invalidCredentials();
  if (!user.emailVerifiedAt)
    throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address before signing in.');

  await User.updateOne(
    { _id: user._id },
    { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now } },
  );
  const tokens = await issueTokens(user, { req: ctx.req, deviceLabel: ctx.deviceLabel });
  await recordAudit({
    action: 'auth.login',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    metadata: { client: clientType(ctx.req) },
    req: ctx.req,
  });
  return { user, tokens };
}

async function revokeFamily(familyId, reason) {
  await RefreshToken.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: reason } },
  );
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
  if (sessionId && userId)
    await RefreshToken.updateMany(
      { familyId: sessionId, userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokeReason: 'logout' } },
    );
}

/** Revoke every session and invalidate every outstanding access token. */
export async function revokeAllSessions(userId, reason) {
  await RefreshToken.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: reason } },
  );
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
  const result = await RefreshToken.updateMany(
    { userId, familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: 'user_revoked' } },
  );
  if (!result.matchedCount) throw errors.notFound('Session not found.');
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

/** Change password: other sessions are revoked; the current session gets a fresh access token. */
export async function changePassword(userId, currentSessionId, currentPassword, newPassword, req) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new ApiError(400, 'INVALID_PASSWORD', 'Your current password is incorrect.');
  }
  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion += 1;
  await user.save();
  await RefreshToken.updateMany(
    { userId, familyId: { $ne: currentSessionId }, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: 'password_changed' } },
  );
  await recordAudit({
    action: 'auth.password_changed',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  await emails.passwordChanged(user.email);
  return signAccessToken({
    userId: String(user._id),
    sessionId: currentSessionId,
    tokenVersion: user.tokenVersion,
  });
}
