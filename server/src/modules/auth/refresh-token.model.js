// @ts-check
import mongoose from 'mongoose';
import { CLIENT_TYPES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';

/**
 * One document per issued refresh token. Tokens of one login share a `familyId` (a "session").
 * A token is single-use: presenting a rotated or revoked token revokes the whole family.
 */
const refreshTokenSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  familyId: { type: String, required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  parentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  client: { type: String, enum: CLIENT_TYPES, required: true },
  deviceLabel: { type: String, maxlength: 100, default: '' },
  ip: { type: String, maxlength: 64, default: '' },
  userAgent: { type: String, maxlength: 300, default: '' },
  expiresAt: { type: Date, required: true },
  familyExpiresAt: { type: Date, required: true },
  rotatedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
  revokeReason: { type: String, maxlength: 50, default: null },
});
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
refreshTokenSchema.index({ userId: 1, revokedAt: 1, rotatedAt: 1 });

export const RefreshToken = defineModel('RefreshToken', refreshTokenSchema);
