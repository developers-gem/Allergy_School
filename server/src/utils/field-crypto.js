// @ts-check
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Field-level encryption for secrets kept in the database (AES-256-GCM, random 96-bit IV).
 * Stored form: `enc:v1:<keyId>:<iv>:<tag>:<ciphertext>` (base64url parts). The key id is a short hash of
 * the key, so after a rotation values written with FIELD_ENCRYPTION_KEY_PREVIOUS can still be read.
 *
 * Development and test runs without FIELD_ENCRYPTION_KEY use a fixed, publicly known key derived below:
 * it protects nothing and production refuses to start without a real key (see config/env.js).
 */
const DEV_KEY = createHash('sha256').update('allergy-school-development-only-field-key').digest();
const PREFIX = 'enc:v1:';

const keyId = (key) => createHash('sha256').update(key).digest('base64url').slice(0, 8);

function keys() {
  const e = env();
  const decode = (v) => (v ? Buffer.from(v, 'base64') : null);
  const current = decode(e.FIELD_ENCRYPTION_KEY) ?? DEV_KEY;
  const previous = decode(e.FIELD_ENCRYPTION_KEY_PREVIOUS);
  for (const k of [current, previous])
    if (k && k.length !== 32) throw new Error('Field encryption keys must be 32 bytes');
  return { current, all: [current, previous].filter(Boolean) };
}

const TAG_BYTES = 16;

export const isEncrypted = (value) => typeof value === 'string' && value.startsWith(PREFIX);

/** @param {string} plain */
export function encryptField(plain) {
  const { current } = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', current, iv, { authTagLength: TAG_BYTES });
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${PREFIX}${keyId(current)}:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`;
}

/** @param {string} stored @returns {string} */
export function decryptField(stored) {
  if (!isEncrypted(stored)) throw new Error('Value is not encrypted');
  const [kid, iv, tag, ct] = stored.slice(PREFIX.length).split(':');
  const key = keys().all.find((k) => k && keyId(k) === kid);
  if (!key) throw new Error('No key for this value (was the key rotated out?)');
  // A full 16-byte tag is required: a truncated tag would make forgery easier.
  const tagBytes = Buffer.from(tag ?? '', 'base64url');
  if (tagBytes.length !== TAG_BYTES) throw new Error('Encrypted value is malformed');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(tagBytes);
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
