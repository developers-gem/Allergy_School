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

// ---- Allergies --------------------------------------------------------------------------------
export const ALLERGY_CATEGORIES = ['food', 'medication', 'insect', 'latex', 'environmental', 'other'];
/**
 * Severity exactly as written in the source document, chosen by a person. The product never computes,
 * infers or suggests a severity.
 */
export const RECORDED_SEVERITY_LEVELS = ['unspecified', 'mild', 'moderate', 'severe'];
export const ALLERGY_SOURCES = ['physician_form', 'parent_report', 'school_nurse', 'other'];
export const ALLERGY_VERIFICATION_STATUSES = ['unverified', 'pending_review', 'verified', 'rejected'];
/** Suggested allergen names for pickers. Any other name can be entered. */
export const COMMON_ALLERGENS = [
  'Peanut',
  'Tree nuts',
  'Milk',
  'Egg',
  'Wheat',
  'Soy',
  'Fish',
  'Shellfish',
  'Sesame',
];
export const CHANGE_REQUEST_KINDS = ['add', 'update', 'remove'];
export const CHANGE_REQUEST_STATUSES = ['submitted', 'applied', 'declined', 'withdrawn'];

// ---- Emergency plans --------------------------------------------------------------------------
export const PLAN_STATUSES = ['none', 'draft', 'approved', 'expired'];
export const PLAN_VERSION_STATUSES = ['draft', 'submitted', 'approved', 'superseded', 'expired', 'rejected'];
/** Version statuses whose content can never change again. */
export const PLAN_LOCKED_STATUSES = ['approved', 'superseded', 'expired', 'rejected'];
export const PLAN_SECTION_KEYS = [
  'warning_signs',
  'response_steps',
  'medication',
  'medication_location',
  'contacts',
  'other',
];
/** Days before the review date when nurses are reminded. */
export const PLAN_REVIEW_REMINDER_DAYS = 30;

// ---- Files ------------------------------------------------------------------------------------
export const FILE_PURPOSES = ['allergy_document', 'plan_document'];
export const FILE_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
export const FILE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Normalized allergen key used for matching ("Tree nuts" → "tree_nuts").
 * @param {string} label
 */
export function allergenKey(label) {
  return String(label)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}
