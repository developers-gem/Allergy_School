// @ts-check
import { ACTIVITY_SUBTYPES } from '@allergy-school/shared';

/**
 * Which audited actions count as activity, and how. Activity is derived from the audit trail in one
 * place so every module is covered without each one emitting its own events. Each entry returns
 * zero or more [category, subtype] pairs, using only enum metadata (never names or text).
 * @type {Record<string, (metadata: Record<string, any>) => [string, string][]>}
 */
export const ACTIVITY_FROM_AUDIT = {
  'student.created': () => [['student_record_update', 'created']],
  'student.updated': () => [['student_record_update', 'updated']],
  'student.archived': () => [['student_record_update', 'archived']],
  'guardian.linked': () => [['student_record_update', 'guardian_linked']],
  'allergy.created': () => [['allergy_record_update', 'created']],
  'allergy.updated': () => [['allergy_record_update', 'updated']],
  'allergy.removed': () => [['allergy_record_update', 'removed']],
  'change_request.submitted': () => [['allergy_record_update', 'family_request']],
  'change_request.applied': () => [['allergy_record_update', 'request_applied']],
  'change_request.declined': () => [['allergy_record_update', 'request_declined']],
  'plan.version_drafted': () => [['emergency_plan_update', 'drafted']],
  'plan.version_submitted': () => [['emergency_plan_update', 'submitted']],
  'plan.version_approved': () => [['emergency_plan_update', 'approved']],
  'plan.version_rejected': () => [['emergency_plan_update', 'rejected']],
  'plan.version_expired': () => [['emergency_plan_update', 'expired']],
  'menu_item.create': () => [['ingredient_list_submission', 'menu_item_added']],
  'ingredient_review.create': (m) =>
    m.source === 'photo'
      ? [['label_photo_review', 'submitted']]
      : [['ingredient_list_submission', m.source === 'manual' ? 'manual' : 'pasted']],
  'ingredient_review.confirm': (m) => [
    ['label_photo_review', 'confirmed'],
    .../** @type {[string, string][]} */ (
      Number(m.matchCount) > 0 ? [['potential_allergen_flag', 'flagged']] : []
    ),
  ],
  'cafeteria_decision.create': (m) => [['cafeteria_decision', String(m.decision)]],
  'training_completion.create': () => [['training_completion', 'passed']],
  'message_thread.create': (m) =>
    m.kind === 'family_school' ? [['parent_school_message', 'thread_started']] : [],
  'plan_question.ask': () => [['family_plan_question', 'asked']],
  'plan_question.release': () => [['family_plan_question', 'answered']],
  'plan_question.close': () => [['family_plan_question', 'closed']],
  'incident.start': () => [['incident_report', 'emergency_started']],
  'incident.report': () => [['incident_report', 'reported']],
  'incident.sign': () => [['incident_report', 'signed']],
  'task.status_changed': (m) => (m.to === 'completed' ? [['task_completion', 'completed']] : []),
};

/** Pairs for an audit entry, keeping only known category/subtype combinations. */
export function activityFor(action, metadata = {}) {
  const map = ACTIVITY_FROM_AUDIT[action];
  if (!map) return [];
  return map(metadata ?? {}).filter(([c, s]) => ACTIVITY_SUBTYPES[c]?.includes(s));
}
