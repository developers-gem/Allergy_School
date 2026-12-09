// @ts-check
import { z } from 'zod';
import {
  CHANGE_REQUEST_STATUSES,
  allergyRecordInputSchema,
  allergyRecordPatchSchema,
  allergyVerificationSchema,
  changeRequestDecisionSchema,
  changeRequestInputSchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta, paginationQuery } from '../../utils/pagination.js';
import { loadStudentForFamily, loadStudentForStaff } from '../students/clinical.policy.js';
import { errors } from '../../utils/api-error.js';
import * as allergies from './allergies.service.js';

const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const recordParams = studentParams.extend({ recordId: objectIdSchema }).strict();
const requestParams = schoolParams.extend({ requestId: objectIdSchema }).strict();
const familyRequestParams = studentParams.extend({ requestId: objectIdSchema }).strict();
const listQuery = z
  .object({
    ...paginationQuery,
    status: z.enum(/** @type {[string, ...string[]]} */ (CHANGE_REQUEST_STATUSES)).optional(),
    studentId: objectIdSchema.optional(),
  })
  .strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerAllergyRoutes(route) {
  const tag = 'Allergies';
  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId/allergies',
    access: 'school',
    permission: 'student.read',
    tag,
    params: studentParams,
    summary:
      'Allergy records (all, with history, for clinical staff; verified only for other staff in scope)',
    handler: async ({ tenant, params }) => {
      const { student, audience } = await loadStudentForStaff(tenant, params.studentId);
      return allergies.listAllergies(tenant.schoolId, student._id, audience);
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/students/:studentId/allergies',
    access: 'school',
    permission: ['student.read', 'allergy.write'],
    tag,
    params: studentParams,
    body: allergyRecordInputSchema,
    status: 201,
    summary: 'Record an allergy (starts unverified)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      const r = await allergies.createAllergy({
        schoolId: tenant.schoolId,
        studentId: student._id,
        body,
        actorId: auth.userId,
        req,
      });
      return allergies.allergyView(r, 'clinical');
    },
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/students/:studentId/allergies/:recordId',
    access: 'school',
    permission: ['student.read', 'allergy.write'],
    tag,
    params: recordParams,
    body: allergyRecordPatchSchema,
    summary: 'Edit an allergy record (a verified record returns to review)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      const { keepVerified = false, ...patch } = body;
      if (keepVerified && !tenant.permissions.has('allergy.verify'))
        throw errors.forbidden('Only staff who can verify allergies can keep a record verified.');
      if (!Object.keys(patch).length)
        throw errors.validation([{ location: 'body', path: '', message: 'Change at least one field.' }]);
      const r = await allergies.updateAllergy({
        schoolId: tenant.schoolId,
        studentId: student._id,
        recordId: params.recordId,
        patch,
        keepVerified,
        actorId: auth.userId,
        req,
      });
      return allergies.allergyView(r, 'clinical');
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/students/:studentId/allergies/:recordId/verification',
    access: 'school',
    permission: ['student.read', 'allergy.verify'],
    tag,
    params: recordParams,
    body: allergyVerificationSchema,
    summary: 'Verify or reject an allergy record against its source',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      const r = await allergies.verifyAllergy({
        schoolId: tenant.schoolId,
        studentId: student._id,
        recordId: params.recordId,
        ...body,
        actorId: auth.userId,
        req,
      });
      return allergies.allergyView(r, 'clinical');
    },
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/students/:studentId/allergies/:recordId',
    access: 'school',
    permission: ['student.read', 'allergy.write'],
    tag,
    params: recordParams,
    status: 204,
    summary: 'Remove an allergy record (soft delete; history kept)',
    handler: async ({ tenant, auth, params, req }) => {
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      await allergies.removeAllergy({
        schoolId: tenant.schoolId,
        studentId: student._id,
        recordId: params.recordId,
        actorId: auth.userId,
        req,
      });
    },
  });

  // ---- Review queue (nurses) ----
  route({
    method: 'get',
    path: '/schools/:schoolId/change-requests',
    access: 'school',
    permission: 'allergy.verify',
    tag,
    params: schoolParams,
    query: listQuery,
    summary: 'Family allergy updates (oldest first when filtering submitted)',
    handler: async ({ tenant, query }) => {
      const { items, total } = await allergies.listChangeRequests(tenant.schoolId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/change-requests/:requestId',
    access: 'school',
    permission: 'allergy.verify',
    tag,
    params: requestParams,
    summary: 'One family update with the current record for comparison',
    handler: ({ tenant, params }) => allergies.getChangeRequest(tenant.schoolId, params.requestId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/change-requests/:requestId/decision',
    access: 'school',
    permission: ['allergy.verify', 'allergy.write'],
    tag,
    params: requestParams,
    body: changeRequestDecisionSchema,
    summary: 'Apply (optionally corrected and verified) or decline a family update',
    handler: ({ tenant, auth, params, body, req }) =>
      allergies.decideChangeRequest({ tenant, requestId: params.requestId, body, actorId: auth.userId, req }),
  });

  // ---- Family (guardians linked to the student) ----
  route({
    method: 'post',
    path: '/schools/:schoolId/family/students/:studentId/change-requests',
    access: 'school',
    permission: 'school.read',
    tag,
    params: studentParams,
    body: changeRequestInputSchema,
    status: 201,
    summary: 'Family: propose adding, changing or removing an allergy (reviewed by the nurse)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { student } = await loadStudentForFamily(tenant, auth.userId, params.studentId, { submit: true });
      return allergies.submitChangeRequest({ tenant, userId: auth.userId, student, body, req });
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/family/students/:studentId/change-requests/:requestId/withdraw',
    access: 'school',
    permission: 'school.read',
    tag,
    params: familyRequestParams,
    summary: 'Family: withdraw an update that has not been reviewed',
    handler: async ({ tenant, auth, params, req }) => {
      const { student } = await loadStudentForFamily(tenant, auth.userId, params.studentId);
      return allergies.withdrawChangeRequest({
        schoolId: tenant.schoolId,
        studentId: student._id,
        userId: auth.userId,
        requestId: params.requestId,
        req,
      });
    },
  });
}
