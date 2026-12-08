// @ts-check
import pino from 'pino';
import { env } from '../config/env.js';

/** Paths that must never reach logs. Bodies are not logged at all by the HTTP logger. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.accessToken',
  '*.email',
  '*.phone',
];

export const logger = pino({
  level: env().isTest ? 'silent' : env().LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  base: { service: 'allergy-school-api' },
});
