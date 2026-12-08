import { describe, expect, it } from 'vitest';
import { canAccessStudent, studentAccess, studentScopeFilter } from '../students.policy.js';

const tenant = (perms, membership = {}) => ({ permissions: new Set(perms), membership });
describe('student access policy', () => {
  it('record maintainers see every student and notes', () => {
    const t = tenant(['student.read', 'student.write']);
    expect(studentAccess(t)).toEqual({ scope: 'all', canSeeNotes: true, canEdit: true });
    expect(studentScopeFilter(t)).toEqual({});
    expect(canAccessStudent(t, { classroomId: 'x' })).toBe(true);
  });
  it('readers without assignments see nobody', () => {
    const t = tenant(['student.read']);
    expect(studentScopeFilter(t)).toEqual({ _id: { $in: [] } });
    expect(canAccessStudent(t, { classroomId: 'a', groupIds: ['g'] })).toBe(false);
  });
  it('readers see students by classroom or group assignment', () => {
    const t = tenant(['student.read'], { assignedClassroomIds: ['a'], assignedGroupIds: ['g'] });
    expect(canAccessStudent(t, { classroomId: 'a' })).toBe(true);
    expect(canAccessStudent(t, { classroomId: 'b', groupIds: ['g'] })).toBe(true);
    expect(canAccessStudent(t, { classroomId: 'b', groupIds: ['h'] })).toBe(false);
    expect(studentScopeFilter(t).$or).toHaveLength(2);
  });
});
