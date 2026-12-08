// @ts-check
import { SignJWT, jwtVerify, importPKCS8, importSPKI, generateKeyPair, errors as joseErrors } from 'jose';
import { env } from '../../config/env.js';
import { errors } from '../../utils/api-error.js';

const ALG = 'EdDSA';
/** @type {Promise<{ privateKey: any, publicKey: any }> | undefined} */
let keysPromise;

function loadKeys() {
  const e = env();
  if (e.JWT_PRIVATE_KEY && e.JWT_PUBLIC_KEY) {
    const unescape = (s) => s.replace(/\\n/g, '\n');
    return Promise.all([
      importPKCS8(unescape(e.JWT_PRIVATE_KEY), ALG),
      importSPKI(unescape(e.JWT_PUBLIC_KEY), ALG),
    ]).then(([privateKey, publicKey]) => ({ privateKey, publicKey }));
  }
  if (e.isProduction) throw new Error('JWT keys are required in production');
  // Development/test only: ephemeral keys; every restart invalidates outstanding access tokens.
  return generateKeyPair(ALG, { crv: 'Ed25519' });
}
const keys = () => (keysPromise ??= loadKeys());

/**
 * Access token: short-lived, carries no roles or personal data (permissions are resolved per request).
 * @param {{ userId: string, sessionId: string, tokenVersion: number }} p
 */
export async function signAccessToken(p) {
  const e = env();
  const { privateKey } = await keys();
  return new SignJWT({ sid: p.sessionId, ver: p.tokenVersion })
    .setProtectedHeader({ alg: ALG, kid: e.JWT_KEY_ID, typ: 'JWT' })
    .setSubject(p.userId)
    .setIssuer(e.JWT_ISSUER)
    .setAudience(e.JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${e.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(privateKey);
}

/** @param {string} token */
export async function verifyAccessToken(token) {
  const e = env();
  const { publicKey } = await keys();
  try {
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: [ALG],
      issuer: e.JWT_ISSUER,
      audience: e.JWT_AUDIENCE,
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string' || typeof payload.ver !== 'number')
      throw errors.unauthenticated();
    return { userId: payload.sub, sessionId: payload.sid, tokenVersion: payload.ver };
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) throw errors.tokenExpired();
    throw errors.unauthenticated();
  }
}
