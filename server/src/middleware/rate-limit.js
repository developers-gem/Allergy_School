// @ts-check
import { rateLimit } from 'express-rate-limit';
import { ApiError } from '../utils/api-error.js';

/** @param {number} perMinute @param {string} name */
export function limiter(perMinute, name) {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    identifier: name,
    handler: (_req, _res, next) =>
      next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')),
  });
}

/**
 * A per-person limit, for routes behind authentication (keyed by user id, not IP, so a school's shared
 * network address does not throttle everyone).
 * @param {() => number} perMinute read per request so tests and config changes apply
 * @param {string} name
 */
export function userLimiter(perMinute, name) {
  return rateLimit({
    windowMs: 60_000,
    limit: () => perMinute(),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    identifier: name,
    keyGenerator: (req) => `${name}:${/** @type {any} */ (req).auth?.userId ?? 'anonymous'}`,
    handler: (_req, _res, next) =>
      next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')),
  });
}
