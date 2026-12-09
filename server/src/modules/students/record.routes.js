// @ts-check
import { schoolParams } from '../../http/route.js';
import { errors } from '../../utils/api-error.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { AuditLog } from '../audit/audit-log.model.js';
import { publicAuditEntry } from '../audit/audit.service.js';
import { AllergyRecord } from '../allergies/allergy-record.model.js';
import { AllergyChangeRequest } from '../allergies/change-request.model.js';
import { listAllergies } from '../allergies/allergies.service.js';
import { listFamilyChangeRequests } from '../allergies/allergies.service.js';
import { EmergencyPlan, EmergencyPlanVersion } from '../emergency-plans/plan.model.js';
import { getPlan } from '../emergency-plans/plans.service.js';
import { FileAsset } from '../files/file-asset.model.js';
import { User } from '../users/user.model.js';
import { isClinical, loadStudentForFamily, loadStudentForStaff } from './clinical.policy.js';

const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerStudentRecordRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId/history',
    access: 'school',
    permission: 'student.read',
    tag: 'Students',
    params: studentParams,
    summary:
      'Timeline of changes to the student, allergies, plans, documents and family updates (clinical staff; field names only)',
    handler: async ({ tenant, params }) => {
      if (!isClinical(tenant)) throw errors.forbidden();
      const { student } = await loadStudentForStaff(tenant, params.studentId);
      const schoolId = tenant.schoolId;
      const scope = { schoolId, studentId: student._id };
      const [records, requests, plan, versions, files] = await Promise.all([
        AllergyRecord.find(scope, { _id: 1 }).setOptions({ withDeleted: true }).lean(),
        AllergyChangeRequest.find(scope, { _id: 1 }).lean(),
        EmergencyPlan.findOne(scope, { _id: 1 }).lean(),
        EmergencyPlanVersion.find(scope, { _id: 1 }).lean(),
        FileAsset.find(scope, { _id: 1 }).setOptions({ withDeleted: true }).lean(),
      ]);
      const ids = [student._id, plan?._id, ...records, ...requests, ...versions, ...files]
        .filter(Boolean)
        .map((x) => String(x._id ?? x));
      const entries = await AuditLog.find({ schoolId, 'entity.id': { $in: ids } })
        .sort({ _id: -1 })
        .limit(300)
        .lean();
      const users = await User.find({ _id: { $in: entries.map((e) => e.actorId).filter(Boolean) } }).lean();
      const names = new Map(
        users.map((u) => [String(u._id), `${u.name?.first ?? ''} ${u.name?.last ?? ''}`.trim() || u.email]),
      );
      return entries.map((e) => ({
        ...publicAuditEntry(e),
        actorName: e.actorId ? (names.get(String(e.actorId)) ?? null) : 'System',
      }));
    },
  });

  route({
    method: 'get',
    path: '/schools/:schoolId/family/students/:studentId',
    access: 'school',
    permission: 'school.read',
    tag: 'Family',
    params: studentParams,
    summary: 'Family: a linked child’s verified allergies, approved plan and your own updates',
    handler: async ({ tenant, auth, params }) => {
      const { student, link } = await loadStudentForFamily(tenant, auth.userId, params.studentId);
      const [allergies, plan, changeRequests] = await Promise.all([
        listAllergies(tenant.schoolId, student._id, 'family'),
        getPlan(tenant.schoolId, student._id, 'family'),
        listFamilyChangeRequests(tenant.schoolId, student._id, auth.userId),
      ]);
      return {
        student: {
          id: String(student._id),
          firstName: student.firstName,
          lastName: student.lastName,
          preferredName: student.preferredName ?? '',
          grade: student.grade ?? null,
        },
        relationship: link.relationship,
        canSubmitUpdates: link.canSubmitUpdates,
        allergies,
        plan,
        changeRequests,
      };
    },
  });
}
