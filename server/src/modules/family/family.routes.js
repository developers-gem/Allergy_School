// @ts-check
import { Incident } from '../incidents/incident.models.js';
import { schoolParams } from '../../http/route.js';
import { errors } from '../../utils/api-error.js';
import { AllergyRecord } from '../allergies/allergy-record.model.js';
import { AllergyChangeRequest } from '../allergies/change-request.model.js';
import { EmergencyPlan } from '../emergency-plans/plan.model.js';
import { currentApprovedVersion } from '../emergency-plans/plan-source.js';
import { unreadTotal } from '../messages/messages.service.js';
import { Notification } from '../notifications/notification.model.js';
import { PlanQuestion } from '../plan-questions/plan-question.models.js';
import { Student } from '../students/student.model.js';
import { StudentGuardian } from '../students/student-guardian.model.js';
import { PlanTranslation } from '../translations/plan-translation.model.js';

/**
 * One screen of everything a family member needs at a glance, per linked child. Counts and
 * statuses only, and only data a family may already see (verified allergies, the approved plan,
 * their own updates and questions, released translations).
 */
async function childOverview(schoolId, userId, link, student) {
  const scope = { schoolId, studentId: student._id };
  const [plan, version, allergies, openUpdates, questions, incidents] = await Promise.all([
    EmergencyPlan.findOne(scope).lean(),
    currentApprovedVersion(schoolId, student._id),
    AllergyRecord.countDocuments({ ...scope, verificationStatus: 'verified' }),
    AllergyChangeRequest.countDocuments({ ...scope, submittedBy: userId, status: 'submitted' }),
    PlanQuestion.find({ ...scope, askedBy: userId }, { status: 1 }).lean(),
    // Recorded incidents only once emergency mode ended (never while active).
    Incident.find({ ...scope, status: { $in: ['ended', 'signed'] } }, { status: 1 }).lean(),
  ]);
  const translations = version
    ? await PlanTranslation.find(
        { ...scope, planVersionId: version._id, status: 'released' },
        { language: 1 },
      ).lean()
    : [];
  return {
    student: {
      id: String(student._id),
      firstName: student.firstName,
      lastName: student.lastName,
      preferredName: student.preferredName ?? '',
      grade: student.grade ?? null,
    },
    relationship: link.relationship,
    canSubmitUpdates: Boolean(link.canSubmitUpdates),
    plan: version
      ? {
          status: version.status,
          versionNumber: version.versionNumber,
          reviewDate: version.reviewDate ?? plan?.nextReviewDate ?? null,
        }
      : { status: 'none', versionNumber: null, reviewDate: null },
    verifiedAllergies: allergies,
    openUpdates,
    questions: {
      waiting: questions.filter((q) => q.status === 'submitted' || q.status === 'drafted').length,
      answered: questions.filter((q) => q.status === 'released').length,
    },
    translations: translations.map((t) => t.language).sort(),
    incidents: {
      inReview: incidents.filter((i) => i.status === 'ended').length,
      reviewed: incidents.filter((i) => i.status === 'signed').length,
    },
  };
}

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerFamilyRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/family/overview',
    access: 'school',
    permission: 'school.read',
    tag: 'Family',
    params: schoolParams,
    summary:
      'Family dashboard: each linked child’s plan, allergies, updates and questions, plus unread counts',
    handler: async ({ tenant, auth }) => {
      if (!tenant.membership.roles.includes('guardian')) throw errors.notFound('Not found.');
      const links = await StudentGuardian.find({ schoolId: tenant.schoolId, userId: auth.userId }).lean();
      const students = await Student.find({
        schoolId: tenant.schoolId,
        _id: { $in: links.map((l) => l.studentId) },
      })
        .sort({ lastName: 1, firstName: 1 })
        .lean();
      const linkOf = new Map(links.map((l) => [String(l.studentId), l]));
      const [children, unreadMessages, unreadNotifications] = await Promise.all([
        Promise.all(
          students.map((s) => childOverview(tenant.schoolId, auth.userId, linkOf.get(String(s._id)), s)),
        ),
        unreadTotal(tenant, auth.userId),
        Notification.countDocuments({ schoolId: tenant.schoolId, userId: auth.userId, readAt: null }),
      ]);
      return { children, unreadMessages, unreadNotifications };
    },
  });
}
