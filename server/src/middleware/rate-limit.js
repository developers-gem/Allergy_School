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
