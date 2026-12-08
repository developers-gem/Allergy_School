// @ts-check
import { verifyAccessToken } from '../modules/auth/token.service.js';
import { User } from '../modules/users/user.model.js';
import { errors } from '../utils/api-error.js';

/** Verifies the Bearer access token and that the user is still active and the token not revoked. */
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return next(errors.unauthenticated());
  const claims = await verifyAccessToken(header.slice(7).trim());
  const user = await User.findById(claims.userId).lean();
  if (!user || user.status !== 'active' || user.tokenVersion !== claims.tokenVersion)
    return next(errors.unauthenticated());
  req.auth = { userId: String(user._id), user, sessionId: claims.sessionId };
  return next();
}
