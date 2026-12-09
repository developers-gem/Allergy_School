// @ts-check
import { EmergencyPlan, EmergencyPlanVersion } from './plan.model.js';

/**
 * The approved (or expired: the last one a clinician signed) plan version currently shown for a
 * student, or null. Plan-grounded features (family questions, translations) use only this.
 * @param {any} schoolId @param {any} studentId
 */
export async function currentApprovedVersion(schoolId, studentId) {
  const plan = await EmergencyPlan.findOne({ schoolId, studentId }).lean();
  if (!plan?.currentVersionId || !['approved', 'expired'].includes(plan.status)) return null;
  return EmergencyPlanVersion.findOne({
    schoolId,
    _id: plan.currentVersionId,
    status: { $in: ['approved', 'expired'] },
  }).lean();
}

/**
 * The version's text as addressable units: each section title (`t_<sectionKey>`) followed by its
 * paragraphs (their stable pids).
 * @param {any} version
 * @returns {{ pid: string, sectionKey: string, kind: 'title'|'paragraph', text: string }[]}
 */
export function planUnits(version) {
  return (version?.content?.sections ?? []).flatMap((s) => [
    { pid: `t_${s.key}`, sectionKey: s.key, kind: /** @type {const} */ ('title'), text: s.title },
    ...s.paragraphs.map((p) => ({
      pid: p.pid,
      sectionKey: s.key,
      kind: /** @type {const} */ ('paragraph'),
      text: p.text,
    })),
  ]);
}

/** Names that must not leave the platform when plan text is sent to an AI provider. */
export function planIdentifiers(student, version) {
  return [
    student?.firstName,
    student?.lastName,
    student?.preferredName,
    student?.studentNumber,
    version?.structured?.physician?.name,
    version?.structured?.physician?.organization,
  ].filter(Boolean);
}
