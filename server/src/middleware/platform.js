// @ts-check
import { env } from '../config/env.js';
import { mfaSetupRequired } from '../modules/auth/mfa.service.js';
import { errors } from '../utils/api-error.js';

export function requirePlatformAdmin(req, _res, next) {
  if (req.auth?.user?.platformRole !== 'super_admin') return next(errors.notFound());
  // Platform administration needs two-step sign-in (PLATFORM_MFA_REQUIRED, on in production).
  if (env().platformMfaRequired && !req.auth.user.mfa?.enabled) return next(mfaSetupRequired());
  return next();
}
