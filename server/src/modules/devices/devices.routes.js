// @ts-check
import { deviceRegisterSchema, deviceUnregisterSchema } from '@allergy-school/shared';
import { hashToken } from '../../utils/crypto.js';
import { encryptField } from '../../utils/field-crypto.js';
import { recordAudit } from '../audit/audit.service.js';
import { DeviceToken } from './device-token.model.js';

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerDeviceRoutes(route) {
  const tag = 'Me';
  route({
    method: 'post',
    path: '/me/devices',
    access: 'user',
    tag,
    body: deviceRegisterSchema,
    status: 204,
    summary:
      'Register this mobile install for push messages (generic text only). Re-registering moves the token to you and this session.',
    handler: async ({ auth, body, req }) => {
      const tokenHash = hashToken(body.token);
      const existing = await DeviceToken.findOne({ tokenHash }).lean();
      await DeviceToken.updateOne(
        { tokenHash },
        {
          $set: {
            userId: auth.userId,
            sessionId: auth.sessionId,
            platform: body.platform,
            tokenEnc: encryptField(body.token),
            lastSeenAt: new Date(),
          },
        },
        { upsert: true },
      );
      if (!existing || String(existing.userId) !== String(auth.userId))
        await recordAudit({
          action: 'device.registered',
          actorId: auth.userId,
          entity: { type: 'User', id: auth.userId },
          metadata: { platform: body.platform },
          req,
        });
    },
  });
  route({
    method: 'post',
    path: '/me/devices/unregister',
    access: 'user',
    tag,
    body: deviceUnregisterSchema,
    status: 204,
    summary: 'Stop push messages to this install (call before signing out)',
    handler: async ({ auth, body }) => {
      await DeviceToken.deleteOne({ tokenHash: hashToken(body.token), userId: auth.userId });
    },
  });
}
