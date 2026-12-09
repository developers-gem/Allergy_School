// @ts-check
/**
 * Permission catalog and system roles. This is the single source of truth for
 * authorization keys: the server enforces them, the web app uses them to shape
 * navigation. Clients never decide access on their own.
 */

/** @typedef {{ key: string, module: string, description: string, sensitive?: boolean }} PermissionDef */

/** @type {PermissionDef[]} */
export const PERMISSIONS = [
  // School administration
  { key: 'school.read', module: 'schools', description: 'View the school profile' },
  { key: 'school.manage', module: 'schools', description: 'Edit school profile, structure and settings' },
  { key: 'member.read', module: 'schools', description: 'View staff and family memberships' },
  {
    key: 'member.manage',
    module: 'schools',
    description: 'Invite, deactivate and assign roles to members',
    sensitive: true,
  },
  {
    key: 'role.manage',
    module: 'schools',
    description: 'Create custom roles and permission overrides',
    sensitive: true,
  },
  { key: 'audit.read', module: 'audit', description: 'View the school audit log', sensitive: true },
  // Students and clinical records
  {
    key: 'student.read',
    module: 'students',
    description: 'View student records within assigned scope',
    sensitive: true,
  },
  {
    key: 'student.read_minimal',
    module: 'students',
    description: 'View the minimal cafeteria projection of students with allergies',
  },
  {
    key: 'student.write',
    module: 'students',
    description: 'Create and edit student records',
    sensitive: true,
  },
  {
    key: 'allergy.write',
    module: 'allergies',
    description: 'Create and edit allergy records',
    sensitive: true,
  },
  {
    key: 'allergy.verify',
    module: 'allergies',
    description: 'Verify allergy records and apply family change requests',
    sensitive: true,
  },
  {
    key: 'plan.read',
    module: 'emergency-plans',
    description: 'View approved emergency plans within scope',
    sensitive: true,
  },
  {
    key: 'plan.draft',
    module: 'emergency-plans',
    description: 'Draft emergency plan versions',
    sensitive: true,
  },
  {
    key: 'plan.approve',
    module: 'emergency-plans',
    description: 'Approve, reject and supersede plan versions',
    sensitive: true,
  },
  // Cafeteria
  {
    key: 'cafeteria.review',
    module: 'cafeteria',
    description: 'Submit ingredient lists and label photos for review',
  },
  { key: 'cafeteria.decide', module: 'cafeteria', description: 'Record cafeteria review decisions' },
  {
    key: 'escalation.resolve',
    module: 'cafeteria',
    description: 'Acknowledge and resolve nurse escalations',
    sensitive: true,
  },
  // Training
  { key: 'training.take', module: 'training', description: 'Take assigned training' },
  { key: 'training.manage', module: 'training', description: 'Manage courses, assignments and completions' },
  // Communication
  { key: 'message.family', module: 'messages', description: 'Message families of students within scope' },
  {
    key: 'planQuestion.ask',
    module: 'plan-questions',
    description: 'Ask questions about a linked child’s approved plan',
  },
  {
    key: 'planQuestion.draft',
    module: 'plan-questions',
    description: 'Generate and edit draft answers',
    sensitive: true,
  },
  {
    key: 'planQuestion.release',
    module: 'plan-questions',
    description: 'Release reviewed answers to families',
    sensitive: true,
  },
  {
    key: 'translation.generate',
    module: 'translations',
    description: 'Generate and edit plan translations',
    sensitive: true,
  },
  {
    key: 'translation.approve',
    module: 'translations',
    description: 'Approve and release plan translations',
    sensitive: true,
  },
  {
    key: 'guide.generate',
    module: 'emergency-plans',
    description: 'Generate emergency response guides',
    sensitive: true,
  },
  {
    key: 'guide.acknowledge',
    module: 'emergency-plans',
    description: 'Acknowledge emergency response guides',
  },
  {
    key: 'briefing.generate',
    module: 'briefings',
    description: 'Generate role-specific staff briefings',
    sensitive: true,
  },
  {
    key: 'briefing.approve',
    module: 'briefings',
    description: 'Approve and distribute staff briefings',
    sensitive: true,
  },
  { key: 'briefing.receive', module: 'briefings', description: 'Receive and acknowledge staff briefings' },
  {
    key: 'staffPlanQuestion.ask',
    module: 'plan-questions',
    description: 'Ask the staff plan question assistant',
  },
  {
    key: 'staffPlanQuestion.approve',
    module: 'plan-questions',
    description: 'Approve staff plan explanations',
    sensitive: true,
  },
  // Incidents
  {
    key: 'incident.report',
    module: 'incidents',
    description: 'Report incidents and near misses',
    sensitive: true,
  },
  {
    key: 'incident.review',
    module: 'incidents',
    description: 'Review and finalize incident reports',
    sensitive: true,
  },
  // Drills
  { key: 'drill.read', module: 'incidents', description: 'View scheduled and recorded emergency drills' },
  { key: 'drill.manage', module: 'incidents', description: 'Schedule and record emergency drills' },
  // Analytics and operations
  { key: 'analytics.read', module: 'analytics', description: 'View aggregate school analytics' },
  {
    key: 'insights.generate',
    module: 'analytics',
    description: 'Generate AI activity insights from aggregates',
  },
  { key: 'task.manage', module: 'tasks', description: 'Create, assign and analyze operational tasks' },
  { key: 'task.update_own', module: 'tasks', description: 'Update operational tasks assigned to you' },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

/** System role keys (per school). Platform super admin is a user-level flag, not a school role. */
export const ROLE_KEYS = /** @type {const} */ (['school_admin', 'nurse', 'teacher', 'cafeteria', 'guardian']);

const ALL_STAFF_COMMON = [
  'school.read',
  'training.take',
  'guide.acknowledge',
  'briefing.receive',
  'incident.report',
  'drill.read',
  'task.update_own',
];

/** @type {Record<string, { name: string, description: string, permissions: string[] }>} */
export const SYSTEM_ROLES = {
  school_admin: {
    name: 'School administrator',
    description: 'Manages the school, its people, records and operations.',
    permissions: [
      ...ALL_STAFF_COMMON,
      'school.manage',
      'member.read',
      'member.manage',
      'role.manage',
      'audit.read',
      'student.read',
      'student.write',
      'allergy.write',
      'allergy.verify',
      'plan.read',
      'plan.draft',
      'plan.approve',
      'cafeteria.review',
      'cafeteria.decide',
      'escalation.resolve',
      'training.manage',
      'message.family',
      'planQuestion.draft',
      'planQuestion.release',
      'translation.generate',
      'translation.approve',
      'guide.generate',
      'briefing.generate',
      'briefing.approve',
      'staffPlanQuestion.ask',
      'staffPlanQuestion.approve',
      'incident.review',
      'drill.manage',
      'analytics.read',
      'insights.generate',
      'task.manage',
    ],
  },
  nurse: {
    name: 'School nurse',
    description: 'Maintains allergy records and emergency plans and reviews AI drafts.',
    permissions: [
      ...ALL_STAFF_COMMON,
      'member.read',
      'student.read',
      'student.write',
      'allergy.write',
      'allergy.verify',
      'plan.read',
      'plan.draft',
      'plan.approve',
      'cafeteria.review',
      'cafeteria.decide',
      'escalation.resolve',
      'message.family',
      'planQuestion.draft',
      'planQuestion.release',
      'translation.generate',
      'translation.approve',
      'guide.generate',
      'briefing.generate',
      'briefing.approve',
      'staffPlanQuestion.ask',
      'staffPlanQuestion.approve',
      'incident.review',
      'drill.manage',
    ],
  },
  teacher: {
    name: 'Teacher / school staff',
    description: 'Views approved information for assigned students, trains and reports incidents.',
    permissions: [
      ...ALL_STAFF_COMMON,
      'student.read',
      'plan.read',
      'message.family',
      'guide.generate',
      'staffPlanQuestion.ask',
    ],
  },
  cafeteria: {
    name: 'Cafeteria staff',
    description: 'Reviews ingredients and records cafeteria decisions.',
    permissions: [...ALL_STAFF_COMMON, 'student.read_minimal', 'cafeteria.review', 'cafeteria.decide'],
  },
  guardian: {
    name: 'Parent / guardian',
    description: 'Views linked children’s approved information and communicates with the school.',
    permissions: ['school.read', 'planQuestion.ask'],
  },
};

/** Roles that only staff can hold together; a guardian membership is kept separate from staff roles. */
export const STAFF_ROLE_KEYS = ['school_admin', 'nurse', 'teacher', 'cafeteria'];

/**
 * Resolve the effective permission set for a membership.
 * @param {string[]} roleKeys
 * @param {{ grant?: string[], deny?: string[] }} [overrides]
 * @param {Record<string, string[]>} [customRoles] map of custom role key → permissions
 * @returns {Set<string>}
 */
export function resolvePermissions(roleKeys, overrides = {}, customRoles = {}) {
  const set = new Set();
  for (const key of roleKeys) {
    const perms = SYSTEM_ROLES[key]?.permissions ?? customRoles[key] ?? [];
    for (const p of perms) set.add(p);
  }
  for (const p of overrides.grant ?? []) if (PERMISSION_KEYS.includes(p)) set.add(p);
  for (const p of overrides.deny ?? []) set.delete(p);
  return set;
}
