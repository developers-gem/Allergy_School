// @ts-check
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit URL-safe random token (refresh tokens, invitations, email links). */
export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

/** Stored form of a token: SHA-256 hex. Plain tokens are never persisted. */
export function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
