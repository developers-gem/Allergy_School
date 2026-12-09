// @ts-check
import { randomUUID } from 'node:crypto';

/** Accept a well-formed upstream request id or generate one; echo it back for support/debugging. */
export function requestId(req, res, next) {
  const incoming = req.headers['x-request-id']; // nosemgrep: regex_dos
  // Anchored, one character class, length capped at 64: no catastrophic backtracking.
  const id = typeof incoming === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}
