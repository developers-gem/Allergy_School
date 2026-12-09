// @ts-check
import { errors } from '../../utils/api-error.js';
import { Student } from './student.model.js';
import { StudentGuardian } from './student-guardian.model.js';
import { loadStudent } from './students.service.js';

/**
 * Who sees what in the clinical record (allergies, emergency plans, documents):
 *
 * - **clinical**: holders of `allergy.write` or `plan.draft` (nurses, administrators) see every record,
 *   including unverified allergies, drafts, documents and history, for students in their scope.
 * - **staff**: other holders of `student.read` (teachers) see verified allergies and the current approved
 *   (or expired) plan for students in their assigned classes and groups. Never drafts or documents.
 * - **family**: a guardian linked to the student sees verified allergies and the current approved (or
 *   expired) plan, and their own change requests. Never drafts, documents of others or history.
 *
 * Anything outside these rules is reported as 404, never 403, so existence is not disclosed.
 */

/** @param {{ permissions: Set<string> }} tenant */
export const isClinical = (tenant) =>
  tenant.permissions.has('allergy.write') || tenant.permissions.has('plan.draft');

/** Staff route access: returns the student and the caller's audience. */
export async function loadStudentForStaff(tenant, studentId) {
  const student = await loadStudent(tenant, studentId);
  const audience = /** @type {'clinical'|'staff'} */ (isClinical(tenant) ? 'clinical' : 'staff');
  return { student, audience };
}

/**
 * Family route access: the caller must hold a guardian role in this school and be linked to the student.
 * @param {any} tenant @param {string} userId @param {string} studentId @param {{ submit?: boolean }} [opts]
 */
export async function loadStudentForFamily(tenant, userId, studentId, opts = {}) {
  const notFound = () => errors.notFound('Student not found.');
  if (!tenant.membership.roles.includes('guardian')) throw notFound();
  const link = await StudentGuardian.findOne({ schoolId: tenant.schoolId, studentId, userId }).lean();
  if (!link) throw notFound();
  const student = await Student.findOne({ schoolId: tenant.schoolId, _id: studentId });
  if (!student) throw notFound();
  if (opts.submit && !link.canSubmitUpdates)
    throw errors.forbidden('The school has not enabled updates from your account for this student.');
  return { student, link, audience: /** @type {'family'} */ ('family') };
}
