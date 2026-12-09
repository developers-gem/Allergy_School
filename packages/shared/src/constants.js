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
export const FILE_PURPOSES = ['allergy_document', 'plan_document', 'cafeteria_label', 'task_attachment'];
/** File purposes that are not about a student. */
export const FILE_PURPOSES_WITHOUT_STUDENT = ['cafeteria_label', 'task_attachment'];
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

// ---- Cafeteria (Phase 5) --------------------------------------------------------------------------
export const MEAL_PERIODS = ['breakfast', 'lunch', 'snack', 'event'];
export const LABEL_SOURCES = ['photo', 'pasted', 'manual'];
/** Label photos: images only, smaller than general documents. */
export const LABEL_MIME_TYPES = ['image/png', 'image/jpeg'];
export const LABEL_MAX_BYTES = 5 * 1024 * 1024;
export const INGREDIENT_REVIEW_STATUSES = ['ready_for_review', 'confirmed', 'decided', 'escalated'];
export const MATCH_KINDS = ['ingredient', 'synonym', 'contains', 'cross_contact', 'uncertain'];
export const MATCH_SOURCES = ['deterministic', 'ai', 'both'];
/**
 * The five cafeteria outcomes. None of them certifies food as safe: the most favourable outcome
 * only records that no listed allergen was found in the information a person reviewed.
 */
export const CAFETERIA_DECISIONS = [
  'no_allergen_identified',
  'potential_allergen',
  'further_verification',
  'unable_to_determine',
  'escalated_to_nurse',
];
/** Labels shown to people. They must never say the food is "safe" (see the wording test). */
export const CAFETERIA_DECISION_LABELS = {
  no_allergen_identified: 'No listed allergen found in the reviewed information',
  potential_allergen: 'Potential allergen — do not serve to affected students',
  further_verification: 'Needs further verification before serving',
  unable_to_determine: 'Unable to determine from the information available',
  escalated_to_nurse: 'Escalated to the school nurse',
};
export const ESCALATION_STATUSES = ['none', 'open', 'acknowledged', 'resolved'];
export const AI_TASKS = [
  'ingredient_extraction',
  'plan_answer',
  'plan_translation',
  'incident_report',
  'emergency_guide',
  'role_briefing',
  'staff_plan_answer',
  'activity_insight',
  'task_blockers',
  'task_priorities',
];
export const AI_RUN_STATUSES = [
  'succeeded',
  'failed',
  'rejected_validation',
  'refused',
  'disabled',
  'rate_limited',
];

// ---- Phase 6: notifications, messaging, training, plan questions, translations ----------------
/**
 * In-app and email notification types. Titles and bodies are generic on purpose: no student names,
 * allergens or medical details ever appear in a notification or an email.
 */
export const NOTIFICATION_TYPES = {
  allergy_update_submitted: {
    title: 'An update is waiting for review',
    body: 'A family submitted an allergy update.',
  },
  allergy_update_decided: {
    title: 'Your update was reviewed',
    body: 'The school reviewed an update you sent.',
  },
  plans_due_for_review: {
    title: 'Emergency plans need review',
    body: 'Some emergency plans are due for review or have expired.',
  },
  cafeteria_escalation: {
    title: 'A cafeteria review needs the nurse',
    body: 'Cafeteria staff escalated a food review.',
  },
  message_received: { title: 'You have a new message', body: 'Sign in to read it.' },
  plan_question_submitted: {
    title: 'A family asked about a plan',
    body: 'A question is waiting for a reviewed answer.',
  },
  plan_question_answered: {
    title: 'Your question was answered',
    body: 'The school released an answer to your question.',
  },
  translation_released: {
    title: 'A translated plan is available',
    body: 'A reviewed translation of a plan is ready to read.',
  },
  training_assigned: { title: 'You have new training', body: 'Training was assigned to you.' },
  training_overdue: { title: 'Training is overdue', body: 'Assigned training is past its due date.' },
  training_expiring: {
    title: 'Training needs renewal',
    body: 'A training completion expires soon or has expired.',
  },
  incident_started: {
    title: 'An emergency was started',
    body: 'A staff member started emergency mode. Open the incident to follow it.',
  },
  incident_needs_report: {
    title: 'An incident needs a report',
    body: 'An incident was recorded and is waiting for a reviewed report.',
  },
  incident_recorded: {
    title: 'The school recorded an incident',
    body: 'The school will contact you and may share a reviewed summary.',
  },
  incident_summary_shared: {
    title: 'The school shared an incident summary',
    body: 'Sign in to read the summary the school shared with you.',
  },
  drill_overdue: {
    title: 'An emergency drill is overdue',
    body: 'A scheduled drill has not been recorded yet.',
  },
  task_assigned: { title: 'A task was assigned to you', body: 'Sign in to see the task.' },
  task_overdue: { title: 'A task is overdue', body: 'A task assigned to you is past its due date.' },
  task_blocked: { title: 'A task is blocked', body: 'A task was marked as blocked.' },
  guide_approved: {
    title: 'An emergency guide needs your acknowledgement',
    body: 'Read the approved guide and confirm you have read it.',
  },
  guide_ack_overdue: {
    title: 'An emergency guide is still unread',
    body: 'Please read and acknowledge an approved emergency guide.',
  },
  briefing_distributed: {
    title: 'You have a new staff briefing',
    body: 'Read the briefing and confirm you have read it.',
  },
  staff_question_submitted: {
    title: 'A staff member asked about a plan',
    body: 'A staff question is waiting for review.',
  },
  staff_question_reviewed: {
    title: 'Your plan question was reviewed',
    body: 'The nurse reviewed a question you asked.',
  },
};
export const NOTIFICATION_TYPE_KEYS = Object.keys(NOTIFICATION_TYPES);
export const NOTIFICATION_CHANNELS = ['inApp', 'email'];

export const THREAD_KINDS = ['family_school', 'staff_internal'];
export const MESSAGE_MAX_LENGTH = 4000;

export const TRAINING_CATEGORIES = [
  'allergy_awareness',
  'emergency_response',
  'food_safety',
  'policy',
  'other',
];
export const TRAINING_COURSE_STATUSES = ['draft', 'published', 'archived'];
export const TRAINING_ASSIGNABLE_ROLES = ['school_admin', 'nurse', 'teacher', 'cafeteria'];
/** Days before expiry when a completion counts as "expiring soon". */
export const TRAINING_EXPIRY_WARNING_DAYS = 30;
export const TRAINING_STATUSES = [
  'not_started',
  'in_progress',
  'completed',
  'expiring',
  'expired',
  'overdue',
];

export const PLAN_QUESTION_STATUSES = ['submitted', 'drafted', 'released', 'closed'];
export const PLAN_TRANSLATION_STATUSES = ['draft', 'approved', 'released', 'superseded'];
/** Fidelity checks run on every translated paragraph; a failure blocks approval until edited or overridden. */
export const FIDELITY_CHECKS = ['numbers', 'medications', 'contacts', 'dates'];

// ---- Phase 7: emergencies, incidents and drills ------------------------------------------------
export const INCIDENT_CATEGORIES = [
  'emergency_response',
  'allergy_incident',
  'suspected_exposure',
  'near_miss',
  'cafeteria',
  'other',
];
/** active: emergency mode is running; ended: waiting for a signed report; signed: official record. */
export const INCIDENT_STATUSES = ['active', 'ended', 'signed'];
export const INCIDENT_MODES = ['live', 'retrospective'];
/**
 * Append-only timeline entries. `started` and `ended` are written by the server; a mistake is
 * fixed with a `correction` that points at the entry it corrects, never by editing it.
 */
export const INCIDENT_EVENT_TYPES = [
  'started',
  'epinephrine_given',
  'emergency_services_called',
  'family_contacted',
  'nurse_arrived',
  'handover',
  'note',
  'correction',
  'ended',
];
export const INCIDENT_RECORDABLE_EVENT_TYPES = INCIDENT_EVENT_TYPES.filter(
  (t) => t !== 'started' && t !== 'ended',
);
/** Report sections, in order. Titles are what people see. */
export const INCIDENT_REPORT_SECTIONS = [
  { key: 'overview', title: 'Overview' },
  { key: 'timeline', title: 'Timeline and setting' },
  { key: 'possible_exposure', title: 'Possible exposure' },
  { key: 'reported_signs', title: 'Reported signs' },
  { key: 'actions_taken', title: 'Actions already taken' },
  { key: 'outcome', title: 'Reported outcome' },
];
export const INCIDENT_REPORT_SECTION_KEYS = INCIDENT_REPORT_SECTIONS.map((s) => s.key);
/** Follow-ups are operational review questions, never medical advice. */
export const INCIDENT_FOLLOW_UP_CATEGORIES = [
  'clarify_missing_facts',
  'review_food_handling',
  'review_communication',
  'review_documentation',
  'review_training',
];
export const INCIDENT_REPORT_STATUSES = ['draft', 'signed'];
export const INCIDENT_SIGN_ATTESTATION =
  'I reviewed this report against the recorded events. It contains no diagnosis or severity assessment.';

export const DRILL_STATUSES = ['scheduled', 'completed', 'cancelled'];

// ---- Phase 8: analytics, operational tasks, guides and briefings --------------------------------
/**
 * Activity categories and their closed subtypes. Activity events and aggregates hold only these
 * enums, the school and the time: never a user, a student or free text.
 */
export const ACTIVITY_SUBTYPES = {
  student_record_update: ['created', 'updated', 'archived', 'guardian_linked'],
  allergy_record_update: [
    'created',
    'updated',
    'removed',
    'family_request',
    'request_applied',
    'request_declined',
  ],
  emergency_plan_update: ['drafted', 'submitted', 'approved', 'rejected', 'expired'],
  ingredient_list_submission: ['menu_item_added', 'pasted', 'manual'],
  label_photo_review: ['submitted', 'confirmed'],
  potential_allergen_flag: ['flagged'],
  cafeteria_decision: [
    'no_allergen_identified',
    'potential_allergen',
    'further_verification',
    'unable_to_determine',
    'escalated_to_nurse',
  ],
  training_completion: ['passed'],
  parent_school_message: ['thread_started', 'sent_by_family', 'sent_by_school'],
  family_plan_question: ['asked', 'answered', 'closed'],
  incident_report: ['emergency_started', 'reported', 'signed'],
  task_completion: ['completed'],
};
export const ACTIVITY_CATEGORIES = Object.keys(ACTIVITY_SUBTYPES);
export const ACTIVITY_CATEGORY_LABELS = {
  student_record_update: 'Student records',
  allergy_record_update: 'Allergy records',
  emergency_plan_update: 'Emergency plans',
  ingredient_list_submission: 'Ingredient lists',
  label_photo_review: 'Label photos',
  potential_allergen_flag: 'Possible allergen flags',
  cafeteria_decision: 'Cafeteria decisions',
  training_completion: 'Training completions',
  parent_school_message: 'Family messages',
  family_plan_question: 'Family plan questions',
  incident_report: 'Incidents',
  task_completion: 'Completed tasks',
};
export const ANALYTICS_RANGES = ['today', '7d', '30d', '90d', 'custom'];
export const ANALYTICS_MAX_DAYS = 366;
export const DEFAULT_SMALL_COUNT_THRESHOLD = 5;

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'completed', 'cancelled'];
export const TASK_OPEN_STATUSES = ['open', 'in_progress', 'blocked'];
/** Allowed moves. Completed and cancelled tasks are closed for good. */
export const TASK_TRANSITIONS = {
  open: ['in_progress', 'blocked', 'completed', 'cancelled'],
  in_progress: ['open', 'blocked', 'completed', 'cancelled'],
  blocked: ['open', 'in_progress', 'cancelled'],
  completed: [],
  cancelled: [],
};
export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const TASK_SOURCES = [
  'manual',
  'activity_insight',
  'incident',
  'blocker_analysis',
  'priority_analysis',
];
export const TASK_ANALYSIS_KINDS = ['blockers', 'priorities'];
export const TASK_ANALYSIS_RISKS = ['at_risk', 'watch', 'no_signal'];

/** Emergency guide sections (prototype parity): the AI only sorts approved plan paragraphs into them. */
export const GUIDE_SECTIONS = [
  'Warning signs',
  'Response actions',
  'Medication instructions',
  'Medication location',
  'Other plan details',
];
export const GUIDE_STATUSES = ['draft', 'approved', 'archived'];
export const GUIDE_ACK_REMINDER_DAYS = 3;
export const BRIEFING_ROLES = [
  'Classroom teacher',
  'Cafeteria staff',
  'School nurse',
  'Office staff',
  'Transport staff',
  'Substitute teacher',
  'Coach / activity staff',
];
export const BRIEFING_FOCUS = [
  'Direct role responsibility',
  'Shared response awareness',
  'Supporting plan context',
  'Role assignment unclear',
];
export const BRIEFING_STATUSES = ['draft', 'nurse_approved', 'distributed', 'archived'];
export const STAFF_QUESTION_STATUSES = ['private_draft', 'submitted', 'approved', 'rejected'];
