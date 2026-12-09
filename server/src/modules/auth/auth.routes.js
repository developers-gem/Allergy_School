// @ts-check
import { z } from 'zod';
import {
  emailOnlySchema,
  loginSchema,
  mfaVerifySchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  tokenSchema,
} from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/api-error.js';
import { publicUser } from '../users/user.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { verifyAccessToken } from './token.service.js';
import * as auth from './auth.service.js';

const COOKIE_PATH = '/api/v1/auth';
export const refreshCookieName = () => (env().COOKIE_SECURE ? '__Secure-as_rt' : 'as_rt');

/**
 * Web clients receive the refresh token only as an httpOnly cookie; mobile clients (X-Client: ios|android)
 * receive it in the body and keep it in secure storage.
 * @param {import('express').Request} req @param {import('express').Response} res
 */
export function deliverTokens(req, res, user, tokens) {
  const client = auth.clientType(req);
  const body = {
    accessToken: tokens.accessToken,
    expiresIn: tokens.expiresIn,
    sessionId: tokens.sessionId,
    user: publicUser(user),
  };
  if (client === 'web') {
    res.cookie(refreshCookieName(), tokens.refreshToken, {
      httpOnly: true,
      secure: env().COOKIE_SECURE,
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: tokens.refreshExpiresAt,
    });
    return body;
  }
  return { ...body, refreshToken: tokens.refreshToken, refreshExpiresAt: tokens.refreshExpiresAt };
}

function clearRefreshCookie(res) {
  res.clearCookie(refreshCookieName(), {
    httpOnly: true,
    secure: env().COOKIE_SECURE,
    sameSite: 'strict',
    path: COOKIE_PATH,
  });
}

/**
 * Read the refresh token from the body (mobile) or cookie (web). Cookie use additionally requires
 * a custom header and an allowed Origin, so a cross-site form cannot trigger it (CSRF).
 */
function readRefreshToken(req, body) {
  if (body?.refreshToken) return body.refreshToken;
  const cookie = req.cookies?.[refreshCookieName()];
  if (!cookie) return null;
  const origin = req.headers.origin;
  if (
    req.headers['x-requested-with'] !== 'XMLHttpRequest' ||
    (origin && !env().corsOrigins.includes(origin))
  ) {
    throw new ApiError(403, 'CSRF_REJECTED', 'Request rejected.');
  }
  return cookie;
}

/**
 * @param {(def: import('../../http/route.js').RouteDef) => void} route
 * @param {{ authLimiter: import('express').RequestHandler }} deps
 */
export function registerAuthRoutes(route, { authLimiter }) {
  const tag = 'Auth';
  const before = [authLimiter];

  route({
    method: 'post',
    path: '/auth/register',
    access: 'public',
    tag,
    before,
    status: 202,
    body: registerSchema,
    summary: 'Register an account (only when open registration is enabled)',
    handler: async ({ body, req }) => {
      await auth.register(body, req);
      return { message: 'If this email can be registered, a confirmation link has been sent.' };
    },
  });

  route({
    method: 'post',
    path: '/auth/login',
    access: 'public',
    tag,
    before,
    body: loginSchema,
    summary: 'Sign in with email and password',
    handler: async ({ body, req, res }) => {
      const result = await auth.login(body.email, body.password, {
        req,
        deviceLabel: body.deviceLabel,
      });
      // Two-step sign-in: no tokens yet, only a 5-minute challenge for POST /auth/mfa/verify.
      if ('mfaToken' in result)
        return { mfaRequired: true, mfaToken: result.mfaToken, expiresIn: result.expiresIn };
      return deliverTokens(req, res, result.user, result.tokens);
    },
  });

  route({
    method: 'post',
    path: '/auth/mfa/verify',
    access: 'public',
    tag,
    before,
    body: mfaVerifySchema,
    summary:
      'Second sign-in step: a 6-digit code from the authenticator app, or a single-use recovery code. Wrong codes count towards account lockout.',
    handler: async ({ body, req, res }) => {
      const { user, tokens } = await auth.verifyMfaLogin(
        body.mfaToken,
        { code: body.code, recoveryCode: body.recoveryCode },
        { req, deviceLabel: body.deviceLabel },
      );
      return deliverTokens(req, res, user, tokens);
    },
  });

  route({
    method: 'post',
    path: '/auth/refresh',
    access: 'public',
    tag,
    before,
    body: refreshSchema,
    summary: 'Rotate the refresh token and get a new access token',
    handler: async ({ body, req, res }) => {
      const raw = readRefreshToken(req, body);
      if (!raw) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
      try {
        const { user, tokens } = await auth.refresh(raw, { req });
        return deliverTokens(req, res, user, tokens);
      } catch (err) {
        clearRefreshCookie(res);
        throw err;
      }
    },
  });

  route({
    method: 'post',
    path: '/auth/logout',
    access: 'public',
    tag,
    body: refreshSchema,
    status: 204,
    summary: 'Sign out of the current session',
    handler: async ({ body, req, res }) => {
      const raw = readRefreshToken(req, body);
      let sessionId;
      let userId;
      const header = req.headers.authorization;
      if (typeof header === 'string' && header.startsWith('Bearer ')) {
        const claims = await verifyAccessToken(header.slice(7)).catch(() => null);
        sessionId = claims?.sessionId;
        userId = claims?.userId;
      }
      await auth.logout({ rawToken: raw, sessionId, userId });
      clearRefreshCookie(res);
    },
  });

  route({
    method: 'post',
    path: '/auth/logout-all',
    access: 'user',
    tag,
    status: 204,
    summary: 'Sign out of every session on every device',
    handler: async ({ auth: a, req, res }) => {
      await auth.revokeAllSessions(a.userId, 'logout_all');
      await recordAudit({
        action: 'auth.logout_all',
        actorId: a.userId,
        entity: { type: 'User', id: a.userId },
        req,
      });
      clearRefreshCookie(res);
    },
  });

  route({
    method: 'get',
    path: '/auth/sessions',
    access: 'user',
    tag,
    summary: 'List your active sessions',
    handler: async ({ auth: a }) => auth.listSessions(a.userId, a.sessionId),
  });

  route({
    method: 'delete',
    path: '/auth/sessions/:sessionId',
    access: 'user',
    tag,
    status: 204,
    params: z.object({ sessionId: z.string().uuid() }).strict(),
    summary: 'Revoke one of your sessions (its push tokens are removed too)',
    handler: async ({ auth: a, params, req }) => {
      await auth.revokeSession(a.userId, params.sessionId);
      await recordAudit({
        action: 'auth.session_revoked',
        actorId: a.userId,
        entity: { type: 'User', id: a.userId },
        metadata: { current: params.sessionId === a.sessionId },
        req,
      });
    },
  });

  route({
    method: 'post',
    path: '/auth/verify-email',
    access: 'public',
    tag,
    before,
    body: tokenSchema,
    summary: 'Confirm an email address with the emailed token',
    handler: async ({ body, req }) => {
      await auth.verifyEmail(body.token, req);
      return { verified: true };
    },
  });

  route({
    method: 'post',
    path: '/auth/resend-verification',
    access: 'public',
    tag,
    before,
    body: emailOnlySchema,
    status: 202,
    summary: 'Resend the email confirmation link',
    handler: async ({ body }) => {
      await auth.resendVerification(body.email);
      return { message: 'If this account needs confirmation, a new link has been sent.' };
    },
  });

  route({
    method: 'post',
    path: '/auth/forgot-password',
    access: 'public',
    tag,
    before,
    body: emailOnlySchema,
    status: 202,
    summary: 'Request a password reset link',
    handler: async ({ body, req }) => {
      await auth.forgotPassword(body.email, req);
      return { message: 'If an account exists for this email, a reset link has been sent.' };
    },
  });

  route({
    method: 'post',
    path: '/auth/reset-password',
    access: 'public',
    tag,
    before,
    body: resetPasswordSchema,
    summary: 'Set a new password with the emailed token (signs out every session)',
    handler: async ({ body, req }) => {
      await auth.resetPassword(body.token, body.password, req);
      return { reset: true };
    },
  });
}
