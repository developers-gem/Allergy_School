// @ts-check
import { z } from 'zod';
import {
  ENROLLMENT_STATUSES,
  gradeSchema,
  guardianLinkInputSchema,
  guardianLinkPatchSchema,
  studentInputSchema,
  studentPatchSchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { paginationQuery } from '../../utils/pagination.js';
import * as students from './students.service.js';

const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const linkParams = studentParams.extend({ linkId: objectIdSchema }).strict();
const listQuery = z
  .object({
    ...paginationQuery,
    q: z.string().trim().min(1).max(100).optional(),
    classroomId: objectIdSchema.optional(),
    groupId: objectIdSchema.optional(),
    grade: gradeSchema.optional(),
    enrollmentStatus: z.enum(/** @type {[string, ...string[]]} */ (ENROLLMENT_STATUSES)).optional(),
  })
  .strict();

const actorOf = (auth, req) => ({ userId: auth.userId, req });

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerStudentRoutes(route) {
  const tag = 'Students';
  route({
    method: 'get',
    path: '/schools/:schoolId/students',
    access: 'school',
    permission: 'student.read',
    tag,
    params: schoolParams,
    query: listQuery,
    summary: 'List students in your scope (all for record maintainers, assigned classes/groups otherwise)',
    handler: async ({ tenant, query }) => {
      const { items, meta } = await students.listStudents(tenant, query);
      return paged(items, meta);
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/students',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: schoolParams,
    body: studentInputSchema,
    status: 201,
    summary: 'Create a student record',
    handler: async ({ tenant, auth, body, req }) => students.createStudent(tenant, body, actorOf(auth, req)),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId',
    access: 'school',
    permission: 'student.read',
    tag,
    params: studentParams,
    summary: 'Get a student profile (404 when outside your scope)',
    handler: async ({ tenant, params }) => students.getStudent(tenant, params.studentId),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/students/:studentId',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: studentParams,
    body: studentPatchSchema,
    summary: 'Update a student profile',
    handler: async ({ tenant, auth, params, body, req }) =>
      students.updateStudent(tenant, params.studentId, body, actorOf(auth, req)),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/students/:studentId',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: studentParams,
    status: 204,
    summary: 'Archive a student record (soft delete; history is kept)',
    handler: async ({ tenant, auth, params, req }) => {
      await students.archiveStudent(tenant, params.studentId, actorOf(auth, req));
    },
  });

  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId/guardians',
    access: 'school',
    permission: 'student.read',
    tag,
    params: studentParams,
    summary: 'List family members linked to a student',
    handler: async ({ tenant, params }) => students.listGuardians(tenant, params.studentId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/students/:studentId/guardians',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: studentParams,
    body: guardianLinkInputSchema,
    status: 201,
    summary: 'Link an existing family member (guardian membership) to a student',
    handler: async ({ tenant, auth, params, body, req }) =>
      students.linkGuardian(tenant, params.studentId, body, actorOf(auth, req)),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/students/:studentId/guardians/:linkId',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: linkParams,
    body: guardianLinkPatchSchema,
    summary: 'Update a guardian link',
    handler: async ({ tenant, auth, params, body, req }) =>
      students.updateGuardianLink(tenant, params.studentId, params.linkId, body, actorOf(auth, req)),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/students/:studentId/guardians/:linkId',
    access: 'school',
    permission: ['student.read', 'student.write'],
    tag,
    params: linkParams,
    status: 204,
    summary: 'Unlink a family member from a student',
    handler: async ({ tenant, auth, params, req }) => {
      await students.unlinkGuardian(tenant, params.studentId, params.linkId, actorOf(auth, req));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/members/:membershipId/students',
    access: 'school',
    permission: ['member.read', 'student.read'],
    tag,
    params: schoolParams.extend({ membershipId: objectIdSchema }).strict(),
    summary: 'Students (within your scope) linked to a family member',
    handler: async ({ tenant, params }) => students.studentsForGuardian(tenant, params.membershipId),
  });
}
