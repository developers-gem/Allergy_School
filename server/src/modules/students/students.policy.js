// @ts-check
/**
 * Who can see which students (pure functions, tested directly).
 *
 * - Members holding `student.write` (administrators, nurses, or anyone granted it) maintain records and
 *   see every student in the school, including internal notes.
 * - Other members holding `student.read` (teachers and staff) see only students placed in a classroom or
 *   group they are assigned to, without internal notes. With no assignments they see no students.
 * - Guardians do not use these routes; they see linked children through /me/children.
 */

/** @typedef {{ permissions: Set<string>, membership: { assignedClassroomIds?: any[], assignedGroupIds?: any[] } }} TenantLike */

/** @param {TenantLike} tenant */
export function studentAccess(tenant) {
  const full = tenant.permissions.has('student.write');
  return { scope: full ? 'all' : 'assigned', canSeeNotes: full, canEdit: full };
}

/**
 * Mongo filter fragment restricting students to the caller's scope.
 * @param {TenantLike} tenant
 */
export function studentScopeFilter(tenant) {
  if (studentAccess(tenant).scope === 'all') return {};
  const classrooms = tenant.membership.assignedClassroomIds ?? [];
  const groups = tenant.membership.assignedGroupIds ?? [];
  const or = [];
  if (classrooms.length) or.push({ classroomId: { $in: classrooms } });
  if (groups.length) or.push({ groupIds: { $in: groups } });
  return or.length ? { $or: or } : { _id: { $in: [] } };
}

/**
 * @param {TenantLike} tenant
 * @param {{ classroomId?: any, groupIds?: any[] }} student
 */
export function canAccessStudent(tenant, student) {
  if (studentAccess(tenant).scope === 'all') return true;
  const classrooms = new Set((tenant.membership.assignedClassroomIds ?? []).map(String));
  const groups = new Set((tenant.membership.assignedGroupIds ?? []).map(String));
  if (student.classroomId && classrooms.has(String(student.classroomId))) return true;
  return (student.groupIds ?? []).some((g) => groups.has(String(g)));
}
