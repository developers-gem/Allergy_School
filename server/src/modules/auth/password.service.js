// @ts-check
import argon2 from 'argon2';

// OWASP-recommended Argon2id baseline (19 MiB, t=2, p=1).
/** @type {import('argon2').HashOptions} */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };



export const hashPassword = (password) => argon2.hash(password, OPTIONS);

/** Constant-work verification: always runs a hash comparison even when the user does not exist. */
let dummyHash;
export async function verifyPassword(hash, password) {
  if (!hash) {
    dummyHash ??= await argon2.hash('not-a-real-password-placeholder', OPTIONS);
    await argon2.verify(dummyHash, password).catch(() => false);
    return false;
  }
  return argon2.verify(hash, password).catch(() => false);
}
