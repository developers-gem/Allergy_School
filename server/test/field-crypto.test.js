import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { resetEnvCache } from '../src/config/env.js';
import { decryptField, encryptField, isEncrypted } from '../src/utils/field-crypto.js';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});
const useKeys = (current, previous = '') => {
  process.env.FIELD_ENCRYPTION_KEY = current;
  process.env.FIELD_ENCRYPTION_KEY_PREVIOUS = previous;
  resetEnvCache();
};

describe('field encryption', () => {
  it('round-trips with a random IV and detects tampering', () => {
    useKeys(randomBytes(32).toString('base64'));
    const a = encryptField('device-token-value');
    const b = encryptField('device-token-value');
    expect(a).not.toBe(b);
    expect(isEncrypted(a)).toBe(true);
    expect(a).not.toContain('device-token-value');
    expect(decryptField(a)).toBe('device-token-value');
    const parts = a.split(':');
    parts[5] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptField(parts.join(':'))).toThrow();
  });

  it('reads values written with the previous key during a rotation, and not after it', () => {
    const oldKey = randomBytes(32).toString('base64');
    const newKey = randomBytes(32).toString('base64');
    useKeys(oldKey);
    const stored = encryptField('secret');
    useKeys(newKey, oldKey);
    expect(decryptField(stored)).toBe('secret');
    expect(decryptField(encryptField('again'))).toBe('again');
    useKeys(newKey);
    expect(() => decryptField(stored)).toThrow(/rotated/);
  });

  it('refuses keys of the wrong length', () => {
    useKeys(Buffer.from('short').toString('base64'));
    expect(() => encryptField('x')).toThrow(/32 bytes/);
  });
});
