// @ts-check
import { createSign } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { RefreshToken } from '../auth/refresh-token.model.js';
import { DeviceToken } from './device-token.model.js';
import { decryptField } from '../../utils/field-crypto.js';

/** Shown on the lock screen. It never says what happened, who it is about or which school. */
export const PUSH_TEXT = { title: 'Allergy School', body: 'You have a new item in Allergy School.' };

/**
 * @typedef {{ type: string, notificationId: string, schoolId: string }} PushData
 * @typedef {{ token: string, platform: string, data: PushData }} PushMessage
 * @typedef {(message: PushMessage) => Promise<'sent'|'invalid_token'|'failed'>} PushTransport
 */

/** @type {PushTransport | null} */
let override = null;
/** Tests replace the transport to see exactly what would leave the server. @param {PushTransport | null} t */
export function setPushTransport(t) {
  override = t;
}

/** The FCM HTTP v1 message: generic text plus ids only. Exported for tests. @param {PushMessage} m */
export function fcmMessage(m) {
  return {
    message: {
      token: m.token,
      data: { type: m.data.type, notificationId: m.data.notificationId, schoolId: m.data.schoolId },
      notification: PUSH_TEXT,
      android: { priority: 'high', notification: { tag: m.data.notificationId } },
      apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
    },
  };
}

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** @type {{ token: string, expiresAt: number } | null} */
let accessToken = null;

/** OAuth access token for FCM from the service account (JWT bearer grant), cached until near expiry. */
async function fcmAccessToken() {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) return accessToken.token;
  const e = env();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({
    iss: e.FCM_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign('RSA-SHA256')
    .update(unsigned)
    .sign(e.FCM_PRIVATE_KEY.replace(/\\n/g, '\n'))
    .toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`FCM auth failed with ${res.status}`);
  const body = /** @type {any} */ (await res.json());
  accessToken = { token: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 };
  return accessToken.token;
}

/** @type {PushTransport} */
async function fcmTransport(m) {
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env().FCM_PROJECT_ID)}/messages:send`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${await fcmAccessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify(fcmMessage(m)),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (res.ok) return 'sent';
  const text = await res.text().catch(() => '');
  if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT.*registration/i.test(text)) return 'invalid_token';
  return 'failed';
}

/** @type {PushTransport} */
async function logTransport(m) {
  logger.info({ push: { platform: m.platform, type: m.data.type } }, 'Push (log provider)');
  return 'sent';
}

function transport() {
  if (override) return override;
  const provider = env().PUSH_PROVIDER;
  if (provider === 'fcm') return fcmTransport;
  if (provider === 'log') return logTransport;
  return null;
}

/**
 * Push one notification per recipient to each of their devices whose session is still active.
 * Devices from ended sessions and tokens the provider rejects are removed. Never throws.
 * @param {{ schoolId: any, items: { userId: any, notificationId: any, type: string }[] }} p
 */
export async function pushNotifications({ schoolId, items }) {
  const send = transport();
  if (!send || !items.length) return { sent: 0 };
  try {
    const devices = await DeviceToken.find({ userId: { $in: items.map((i) => i.userId) } }).lean();
    if (!devices.length) return { sent: 0 };
    const live = new Set(
      await RefreshToken.distinct('familyId', {
        familyId: { $in: [...new Set(devices.map((d) => d.sessionId))] },
        revokedAt: null,
        rotatedAt: null,
        familyExpiresAt: { $gt: new Date() },
        expiresAt: { $gt: new Date() },
      }),
    );
    const stale = devices.filter((d) => !live.has(d.sessionId)).map((d) => d._id);
    /** @type {Map<string, string>} */
    const tokens = new Map();
    for (const d of devices) {
      try {
        tokens.set(String(d._id), decryptField(d.tokenEnc));
      } catch {
        stale.push(d._id); // written with a key that was rotated out: the app registers again
      }
    }
    let sent = 0;
    for (const item of items) {
      for (const d of devices) {
        const token = tokens.get(String(d._id));
        if (String(d.userId) !== String(item.userId) || !live.has(d.sessionId) || !token) continue;
        const r = await send({
          token,
          platform: d.platform,
          data: { type: item.type, notificationId: String(item.notificationId), schoolId: String(schoolId) },
        }).catch(() => /** @type {const} */ ('failed'));
        if (r === 'sent') sent += 1;
        if (r === 'invalid_token') stale.push(d._id);
      }
    }
    if (stale.length) await DeviceToken.deleteMany({ _id: { $in: stale } });
    return { sent };
  } catch (err) {
    logger.error({ err: { message: /** @type {any} */ (err).message } }, 'Push failed');
    return { sent: 0 };
  }
}
