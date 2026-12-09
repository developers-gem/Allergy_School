// @ts-check
import mongoose from 'mongoose';
import { DEVICE_PLATFORMS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';

/**
 * One mobile install that can receive push messages for a signed-in user. It belongs to the user
 * (not a school) and to the session it was registered in: pushes go only to devices whose session
 * is still active, so signing out or revoking a session stops them.
 */
const deviceTokenSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  /** The refresh-token family (session) the device registered from. */
  sessionId: { type: String, required: true, index: true },
  platform: { type: String, enum: DEVICE_PLATFORMS, required: true },
  /**
   * The provider's registration token, encrypted with the field key (utils/field-crypto.js). Needed to
   * send; never returned by the API or logged.
   */
  tokenEnc: { type: String, required: true, maxlength: 8192 },
  /** SHA-256 of the token, for lookups and the unique index. */
  tokenHash: { type: String, required: true, unique: true },
  lastSeenAt: { type: Date, default: () => new Date() },
});
// A device that has not checked in for 90 days is forgotten.
deviceTokenSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const DeviceToken = defineModel('DeviceToken', deviceTokenSchema);
