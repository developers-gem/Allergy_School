// @ts-check
import { LANGUAGE_CODES, USER_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { softDelete } from '../../db/plugins/soft-delete.js';

const userSchema = createSchema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254, unique: true },
    passwordHash: { type: String, default: null, select: false },
    name: {
      first: { type: String, trim: true, maxlength: 80, default: '' },
      last: { type: String, trim: true, maxlength: 80, default: '' },
    },
    phone: { type: String, trim: true, maxlength: 32, default: null },
    preferredLanguage: { type: String, enum: LANGUAGE_CODES, default: 'en' },
    emailVerifiedAt: { type: Date, default: null },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    failedLoginCount: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    /** Incremented to invalidate every outstanding access token (password reset, logout-all, deactivation). */
    tokenVersion: { type: Number, default: 0, min: 0 },
    platformRole: { type: String, enum: ['super_admin', null], default: null },
    mfa: {
      enabled: { type: Boolean, default: false },
      /** The TOTP secret, encrypted with FIELD_ENCRYPTION_KEY. Set at setup, used once enabled. */
      secretEnc: { type: String, default: null, select: false },
      /** SHA-256 hashes of unused single-use recovery codes. */
      recoveryCodeHashes: { type: [String], default: [], select: false },
      /** The last TOTP step accepted, so a code cannot be used twice. */
      lastStep: { type: Number, default: null, select: false },
      enabledAt: { type: Date, default: null },
    },
    lastLoginAt: { type: Date, default: null },
  },
  {
    hidden: [
      'passwordHash',
      'mfa.secretEnc',
      'mfa.recoveryCodeHashes',
      'mfa.lastStep',
      'failedLoginCount',
      'lockedUntil',
      'tokenVersion',
      'deletedBy',
    ],
  },
);
userSchema.plugin(softDelete);

/** @param {any} u */
export function publicUser(u) {
  return {
    id: String(u._id),
    email: u.email,
    firstName: u.name?.first ?? '',
    lastName: u.name?.last ?? '',
    phone: u.phone ?? null,
    preferredLanguage: u.preferredLanguage,
    emailVerified: Boolean(u.emailVerifiedAt),
    status: u.status,
    platformRole: u.platformRole ?? null,
    mfaEnabled: Boolean(u.mfa?.enabled),
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
  };
}

export const User = defineModel('User', userSchema);
