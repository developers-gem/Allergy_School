// @ts-check
import {
  planApprovalSchema,
  planDraftInputSchema,
  planDraftPatchSchema,
  planRejectionSchema,
} from '@allergy-school/shared';
import { schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { loadStudentForStaff } from '../students/clinical.policy.js';
import { Student } from '../students/student.model.js';
import * as plans from './plans.service.js';

const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const versionParams = studentParams.extend({ versionId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerPlanRoutes(route) {
  const tag = 'Emergency plans';
  const base = '/schools/:schoolId/students/:studentId/plan';
  route({
    method: 'get',
    path: base,
    access: 'school',
    permission: 'student.read',
    tag,
    params: studentParams,
    summary:
      'Emergency plan: all versions for clinical staff; only the current approved (or expired) version for other staff in scope',
    handler: async ({ tenant, params }) => {
      const { student, audience } = await loadStudentForStaff(tenant, params.studentId);
      if (audience === 'staff' && !tenant.permissions.has('plan.read'))
        return { status: 'none', current: null };
      return plans.getPlan(tenant.schoolId, student._id, audience);
    },
  });
  route({
    method: 'get',
    path: `${base}/versions/:versionId`,
    access: 'school',
    permission: ['student.read', 'plan.draft'],
    tag,
    params: versionParams,
    summary: 'One plan version (any status), for comparison and history',
    handler: async ({ tenant, params }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.getVersion(tenant.schoolId, student._id, params.versionId);
    },
  });
  route({
    method: 'post',
    path: `${base}/versions`,
    access: 'school',
    permission: ['student.read', 'plan.draft'],
    tag,
    params: studentParams,
    body: planDraftInputSchema,
    status: 201,
    summary: 'Start a new draft version (one version in progress at a time)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.createDraft({
        schoolId: tenant.schoolId,
        studentId: student._id,
        body,
        actorId: auth.userId,
        req,
      });
    },
  });
  route({
    method: 'patch',
    path: `${base}/versions/:versionId`,
    access: 'school',
    permission: ['student.read', 'plan.draft'],
    tag,
    params: versionParams,
    body: planDraftPatchSchema,
    summary: 'Edit a draft (approved versions can never change)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.updateDraft({
        schoolId: tenant.schoolId,
        studentId: student._id,
        versionId: params.versionId,
        patch: body,
        actorId: auth.userId,
        req,
      });
    },
  });
  route({
    method: 'post',
    path: `${base}/versions/:versionId/submit`,
    access: 'school',
    permission: ['student.read', 'plan.draft'],
    tag,
    params: versionParams,
    summary: 'Submit a draft for approval',
    handler: async ({ tenant, auth, params, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.submitVersion({
        schoolId: tenant.schoolId,
        studentId: student._id,
        versionId: params.versionId,
        actorId: auth.userId,
        req,
      });
    },
  });
  route({
    method: 'post',
    path: `${base}/versions/:versionId/approve`,
    access: 'school',
    permission: ['student.read', 'plan.approve'],
    tag,
    params: versionParams,
    body: planApprovalSchema,
    summary: 'Approve a submitted version against the signed source (supersedes the previous one)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.approveVersion({
        tenant,
        studentId: student._id,
        versionId: params.versionId,
        body,
        actorId: auth.userId,
        req,
      });
    },
  });
  route({
    method: 'post',
    path: `${base}/versions/:versionId/reject`,
    access: 'school',
    permission: ['student.read', 'plan.approve'],
    tag,
    params: versionParams,
    body: planRejectionSchema,
    summary: 'Reject a version in progress',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      return plans.rejectVersion({
        schoolId: tenant.schoolId,
        studentId: student._id,
        versionId: params.versionId,
        reason: body.reason,
        actorId: auth.userId,
        req,
      });
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/plans/worklist',
    access: 'school',
    permission: ['student.read', 'plan.draft'],
    tag,
    params: schoolParams,
    summary: 'Plans needing attention: in progress, due for review within 30 days, or expired',
    handler: async ({ tenant }) => {
      const { today, open, dueOrExpired } = await plans.planWorklist(tenant);
      const ids = [...open.map((v) => v.studentId), ...dueOrExpired.map((p) => p.studentId)];
      const students = await Student.find({ schoolId: tenant.schoolId, _id: { $in: ids } }).lean();
      const byId = new Map(students.map((s) => [String(s._id), s]));
      const who = (id) => {
        const s = byId.get(String(id));
        return s
          ? {
              id: String(s._id),
              firstName: s.firstName,
              lastName: s.lastName,
              preferredName: s.preferredName ?? '',
              studentNumber: s.studentNumber,
            }
          : null;
      };
      return {
        today,
        inProgress: open
          .filter((v) => byId.has(String(v.studentId)))
          .map((v) => ({
            versionId: String(v._id),
            versionNumber: v.versionNumber,
            status: v.status,
            updatedAt: v.updatedAt,
            student: who(v.studentId),
          })),
        review: dueOrExpired
          .filter((p) => byId.has(String(p.studentId)))
          .map((p) => ({
            planId: String(p._id),
            status: p.status,
            nextReviewDate: p.nextReviewDate,
            student: who(p.studentId),
          })),
      };
    },
  });
}
