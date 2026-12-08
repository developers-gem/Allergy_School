// @ts-check
/** Languages supported for family-facing content (carried over from the prototype). */
export const LANGUAGES = [
  { code: 'en', name: 'English', direction: 'ltr' },
  { code: 'es', name: 'Spanish', direction: 'ltr' },
  { code: 'fr', name: 'French', direction: 'ltr' },
  { code: 'ar', name: 'Arabic', direction: 'rtl' },
  { code: 'zh', name: 'Chinese (Simplified)', direction: 'ltr' },
  { code: 'pt', name: 'Portuguese', direction: 'ltr' },
  { code: 'vi', name: 'Vietnamese', direction: 'ltr' },
  { code: 'hi', name: 'Hindi', direction: 'ltr' },
  { code: 'ur', name: 'Urdu', direction: 'rtl' },
  { code: 'so', name: 'Somali', direction: 'ltr' },
  { code: 'yo', name: 'Yoruba', direction: 'ltr' },
];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);

export const SCHOOL_STATUSES = ['onboarding', 'active', 'suspended', 'closed'];
export const MEMBERSHIP_STATUSES = ['invited', 'active', 'deactivated'];
export const USER_STATUSES = ['active', 'deactivated'];
export const SUBSCRIPTION_PLANS = ['trial', 'standard', 'enterprise'];
export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'cancelled'];
export const CLIENT_TYPES = ['web', 'ios', 'android'];

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const ENROLLMENT_STATUSES = ['enrolled', 'withdrawn', 'graduated'];
export const GROUP_KINDS = ['activity', 'transport', 'club', 'custom'];
export const GUARDIAN_RELATIONSHIPS = [
  'parent',
  'guardian',
  'grandparent',
  'foster_parent',
  'relative',
  'other',
];
/** Grade labels used across the product (K-12; PK for pre-kindergarten). */
export const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
