// @ts-check
import { z } from 'zod';
import {
  assignmentInputSchema,
  attemptInputSchema,
  complianceQuerySchema,
  completionVoidSchema,
  courseInputSchema,
  courseListQuerySchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as svc from './training.service.js';

const tag = 'Training';
const courseParams = schoolParams.extend({ courseId: objectIdSchema }).strict();
const assignmentParams = schoolParams.extend({ assignmentId: objectIdSchema }).strict();
const completionParams = schoolParams.extend({ completionId: objectIdSchema }).strict();
const statusBody = z.object({ status: z.enum(['published', 'archived']) }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerTrainingRoutes(route) {
  // ---- Managers ----
  route({
    method: 'get',
    path: '/schools/:schoolId/training/courses',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: schoolParams,
    query: courseListQuerySchema,
    summary: 'Courses (with answers), for training managers',
    handler: async ({ tenant, query }) => {
      const { items, total } = await svc.listCourses(tenant.schoolId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/training/courses',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: schoolParams,
    body: courseInputSchema,
    status: 201,
    summary: 'Create a draft course',
    handler: ({ tenant, auth, body, req }) =>
      svc.createCourse({ schoolId: tenant.schoolId, body, actorId: auth.userId, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/courses/:courseId/manage',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: courseParams,
    summary: 'One course with answers, for editing',
    handler: ({ tenant, params }) => svc.getCourse(tenant.schoolId, params.courseId),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/training/courses/:courseId',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: courseParams,
    body: courseInputSchema,
    summary: 'Replace course content (a published course gets a new version)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.updateCourse({
        schoolId: tenant.schoolId,
        courseId: params.courseId,
        body,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/training/courses/:courseId/status',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: courseParams,
    body: statusBody,
    summary: 'Publish or archive a course',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.setCourseStatus({
        schoolId: tenant.schoolId,
        courseId: params.courseId,
        status: body.status,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/assignments',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: schoolParams,
    query: z.object({ courseId: objectIdSchema.optional() }).strict(),
    summary: 'Active assignments',
    handler: ({ tenant, query }) => svc.listAssignments(tenant.schoolId, query.courseId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/training/assignments',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: schoolParams,
    body: assignmentInputSchema,
    status: 201,
    summary: 'Assign a published course to a staff member or a role',
    handler: ({ tenant, auth, body, req }) =>
      svc.createAssignment({ schoolId: tenant.schoolId, body, actorId: auth.userId, req }),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/training/assignments/:assignmentId',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: assignmentParams,
    status: 204,
    summary: 'Cancel an assignment (completions are kept)',
    handler: ({ tenant, auth, params, req }) =>
      svc.cancelAssignment({
        schoolId: tenant.schoolId,
        assignmentId: params.assignmentId,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/compliance',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: schoolParams,
    query: complianceQuerySchema,
    summary: 'Status of everyone with an assignment: completed, expiring, expired, overdue, not started',
    handler: ({ tenant, query }) => svc.compliance(tenant, query),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/training/completions/:completionId/void',
    access: 'school',
    permission: 'training.manage',
    tag,
    params: completionParams,
    body: completionVoidSchema,
    summary: 'Void a completion with a reason (the record is kept)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.voidCompletion({
        schoolId: tenant.schoolId,
        completionId: params.completionId,
        reason: body.reason,
        actorId: auth.userId,
        req,
      }),
  });

  // ---- Learners ----
  route({
    method: 'get',
    path: '/schools/:schoolId/training/mine',
    access: 'school',
    permission: 'training.take',
    tag,
    params: schoolParams,
    summary: 'My courses with status and due dates',
    handler: ({ tenant, auth }) => svc.myTraining(tenant, auth.userId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/courses/:courseId',
    access: 'school',
    permission: 'training.take',
    tag,
    params: courseParams,
    summary: 'A published course for learners (no answers)',
    handler: ({ tenant, params }) => svc.learnerCourse(tenant.schoolId, params.courseId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/training/courses/:courseId/attempts',
    access: 'school',
    permission: 'training.take',
    tag,
    params: courseParams,
    body: attemptInputSchema,
    status: 201,
    summary: 'Submit quiz answers; a pass records a completion. Returns the score only.',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.submitAttempt({ tenant, userId: auth.userId, courseId: params.courseId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/completions/mine',
    access: 'school',
    permission: 'training.take',
    tag,
    params: schoolParams,
    summary: 'My completion records',
    handler: ({ tenant, auth }) => svc.myCompletions(tenant.schoolId, auth.userId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/training/completions/:completionId',
    access: 'school',
    permission: 'school.read',
    tag,
    params: completionParams,
    summary: 'One completion record (its owner or a training manager)',
    handler: ({ tenant, auth, params }) => svc.getCompletion(tenant, auth.userId, params.completionId),
  });
}
