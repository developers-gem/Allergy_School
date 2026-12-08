// @ts-check
import { errors } from '../utils/api-error.js';

export function requirePlatformAdmin(req, _res, next) {
  if (req.auth?.user?.platformRole !== 'super_admin') return next(errors.notFound());
  return next();
}
