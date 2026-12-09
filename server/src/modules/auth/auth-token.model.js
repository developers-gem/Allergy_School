// @ts-check
import mongoose from 'mongoose';
import { createSchema, defineModel } from '../../db/base-schema.js';

/** Single-use, hashed, expiring tokens: email verification, password reset and the second sign-in step. */
const authTokenSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  purpose: { type: String, enum: ['verify_email', 'reset_password', 'mfa_login'], required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
});
authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });

export const AuthToken = defineModel('AuthToken', authTokenSchema);
