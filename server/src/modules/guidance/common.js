// @ts-check
import { errors } from '../../utils/api-error.js';
import { currentApprovedVersion, planIdentifiers, planUnits } from '../emergency-plans/plan-source.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { canAccessStudent } from '../students/students.policy.js';
import { Student } from '../students/student.model.js';
import { loadStudent } from '../students/students.service.js';
import { tokenizeIdentifiers } from '../ai/redact.js';

/** Shared by guides, briefings and staff questions: all of them work only from an APPROVED plan. */

export const id = (v) => (v ? String(v) : null);
export const nameOf = (u) => [u?.name?.first, u?.name?.last].filter(Boolean).join(' ') || 'Member';
export const studentName = (s) => [s?.preferredName || s?.firstName, s?.lastName].filter(Boolean).join(' ');

export const paragraphsOf = (version) =>
  planUnits(version)
    .filter((u) => u.kind === 'paragraph')
    .map((u) => ({ pid: u.pid, sectionKey: u.sectionKey, text: u.text }));

export async function requireApprovedVersion(schoolId, studentId) {
  const version = await currentApprovedVersion(schoolId, studentId);
  if (!version) throw errors.conflict('This student has no approved emergency plan.', 'NO_APPROVED_PLAN');
  return version;
}

/** The student (404 when out of the caller's scope) and the current approved plan. */
export async function loadPlanFor(tenant, studentId) {
  const student = await loadStudent(tenant, studentId);
  const version = await requireApprovedVersion(tenant.schoolId, student._id);
  return { student, version, paragraphs: paragraphsOf(version) };
}

/** The approved plan as sections of paragraphs, for showing the original words next to a draft. */
export function planView(version) {
  if (!version) return null;
  return {
    versionId: String(version._id),
    versionNumber: version.versionNumber,
    sections: (version.content?.sections ?? []).map((s) => ({
      key: s.key,
      title: s.title,
      paragraphs: s.paragraphs.map((p) => ({ pid: p.pid, text: p.text })),
    })),
  };
}

/** Paragraphs with names and contact details replaced by placeholders before they leave the platform. */
export function tokenisedParagraphs(student, version, paragraphs, tokens = new Map()) {
  const identifiers = planIdentifiers(student, version);
  return {
    tokens,
    identifiers,
    paragraphs: paragraphs.map((p) => ({
      pid: p.pid,
      text: tokenizeIdentifiers(p.text, identifiers, tokens).text,
    })),
  };
}

/** Active staff who hold `permission` and can see this student's plan. */
export async function staffWhoCanSee(schoolId, student, permission) {
  const members = await activeMembersResolved(schoolId);
  return members.filter(
    (m) =>
      !m.membership.roles.every((r) => r === 'guardian') &&
      m.permissions.has(permission) &&
      m.permissions.has('plan.read') &&
      canAccessStudent({ permissions: m.permissions, membership: m.membership }, student),
  );
}

export async function studentsById(schoolId, ids) {
  const list = await Student.find({ schoolId, _id: { $in: [...new Set(ids.map(String))] } }).lean();
  return new Map(list.map((s) => [String(s._id), s]));
}
