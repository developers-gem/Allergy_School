// @ts-check
import { LANGUAGE_CODES, SCHOOL_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

export function isValidTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const schoolSchema = createSchema({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  slug: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    maxlength: 60,
    unique: true,
    // eslint-disable-next-line security/detect-unsafe-regex -- linear: each repetition starts with a delimiter the previous class cannot match
    match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  },
  address: {
    line1: { type: String, trim: true, maxlength: 160, default: '' },
    line2: { type: String, trim: true, maxlength: 160, default: '' },
    city: { type: String, trim: true, maxlength: 100, default: '' },
    region: { type: String, trim: true, maxlength: 100, default: '' },
    postalCode: { type: String, trim: true, maxlength: 20, default: '' },
    country: { type: String, trim: true, uppercase: true, minlength: 2, maxlength: 2, default: 'US' },
  },
  timezone: {
    type: String,
    required: true,
    validate: { validator: isValidTimeZone, message: 'Invalid IANA time zone' },
  },
  locale: { type: String, default: 'en-US', maxlength: 20 },
  contact: {
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    phone: { type: String, trim: true, maxlength: 32, default: '' },
  },
  status: { type: String, enum: SCHOOL_STATUSES, default: 'onboarding', index: true },
  settings: {
    smallCountThreshold: { type: Number, min: 1, max: 50, default: 5 },
    openRegistration: { type: Boolean, default: false },
    allowedLanguages: { type: [{ type: String, enum: LANGUAGE_CODES }], default: () => [...LANGUAGE_CODES] },
    requireMfaForStaff: { type: Boolean, default: false },
    requireNurseApproval: { type: Boolean, default: true },
    aiEnabled: { type: Boolean, default: true },
  },
});
schoolSchema.plugin(auditFields);

/** @param {any} s */
export function publicSchool(s) {
  const json = s.toJSON ? s.toJSON() : { ...s, id: String(s._id) };
  delete json._id;
  delete json.__v;
  return json;
}

export const School = defineModel('School', schoolSchema);
