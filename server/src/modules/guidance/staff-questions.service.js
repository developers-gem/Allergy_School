// @ts-check
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as staffPrompt from '../ai/prompts/staff-plan-answer.js';
import { restoreIdentifiers, tokenizeIdentifiers } from '../ai/redact.js';
import { currentApprovedVersion } from '../emergency-plans/plan-source.js';
import { EmergencyPlanVersion } from '../emergency-plans/plan.model.js';
import { Incident } from '../incidents/incident.models.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { canAccessStudent } from '../students/students.policy.js';
import { Student } from '../students/student.model.js';
import { User } from '../users/user.model.js';
import {
  loadPlanFor,
  nameOf,
  paragraphsOf,
  planView,
  studentName,
  studentsById,
  tokenisedParagraphs,
} from './common.js';
import { StaffPlanQuestion } from './guidance.models.js';

/**
 * The staff plan-question assistant. A staff member asks about a child's APPROVED plan. AI drafts an
 * explanation that cites plan paragraphs (or says the plan does not cover it); the draft is private
 * to the asker and labelled unreviewed. The asker can send it to the nurse, who approves an answer
 * (edited, cited) or declines it. Never during an active emergency: the request is refused before any
 * AI call. With AI off, the question goes straight to the nurse.
 */

const canReview = (tenant) => tenant.permissions.has('staffPlanQuestion.approve');
const link = (schoolId, qid) => `/s/${schoolId}/plan-assistant/${qid}`;

function citedParagraphs(pids, version) {
  const text = new Map(paragraphsOf(version).map((p) => [p.pid, p.text]));
  return pids.map((pid) => ({ pid, text: text.get(pid) ?? '' }));
}

async function loadQuestion(tenant, userId, questionId) {
  const q = await StaffPlanQuestion.findOne({ schoolId: tenant.schoolId, _id: questionId });
  if (!q) throw errors.notFound('Question not found.');
  const mine = String(q.askedBy) === String(userId);
  if (mine) return { q, mine, reviewer: false };
  // Reviewers see submitted (not private) questions about students they can access.
  if (canReview(tenant) && q.status !== 'private_draft') {
    const student = await Student.findOne({ schoolId: tenant.schoolId, _id: q.studentId }).lean();
    if (student && canAccessStudent(tenant, student)) return { q, mine, reviewer: true };
  }
  throw errors.notFound('Question not found.');
}

async function questionView(tenant, q, { mine, reviewer }) {
  const [student, version, current, asker, reviewerUser] = await Promise.all([
    Student.findOne({ schoolId: tenant.schoolId, _id: q.studentId }).lean(),
    EmergencyPlanVersion.findOne({ schoolId: tenant.schoolId, _id: q.planVersionId }).lean(),
    currentApprovedVersion(tenant.schoolId, q.studentId),
    User.findById(q.askedBy).select('name').lean(),
    q.reviewedBy ? User.findById(q.reviewedBy).select('name').lean() : null,
  ]);
  return {
    id: String(q._id),
    student: { id: String(q.studentId), name: studentName(student) },
    question: q.question,
    status: q.status,
    askedBy: { id: String(q.askedBy), name: nameOf(asker) },
    planVersionNumber: version?.versionNumber ?? null,
    planChanged: Boolean(current && String(current._id) !== String(q.planVersionId)),
    // The unreviewed AI draft is shown with the plan text it cites.
    draft: q.draft
      ? {
          answer: q.draft.answer,
          notInPlan: q.draft.notInPlan,
          reviewNotes: q.draft.reviewNotes,
          citations: citedParagraphs(q.draft.citations, version),
        }
      : null,
    aiRun: aiRunView(q.aiRun),
    review: q.review
      ? {
          answer: q.review.answer,
          notInPlan: q.review.notInPlan,
          note: q.review.note,
          citations: citedParagraphs(q.review.citations, version),
          reviewedBy: reviewerUser ? nameOf(reviewerUser) : null,
          reviewedAt: q.reviewedAt,
        }
      : null,
    plan: reviewer ? planView(current) : null,
    submittedAt: q.submittedAt,
    createdAt: q.createdAt,
    can: {
      submit: mine && q.status === 'private_draft',
      review: reviewer && q.status === 'submitted',
    },
  };
}

export async function getQuestion(tenant, userId, questionId) {
  const ctx = await loadQuestion(tenant, userId, questionId);
  return questionView(tenant, ctx.q, ctx);
}

export async function listQuestions(tenant, userId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  if (q.scope === 'review') {
    if (!canReview(tenant)) throw errors.forbidden();
    filter.status = q.status && q.status !== 'private_draft' ? q.status : 'submitted';
  } else {
    filter.askedBy = userId;
    if (q.status) filter.status = q.status;
  }
  const items = await StaffPlanQuestion.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  // Reviewers see only students in their scope.
  const students = await studentsById(
    tenant.schoolId,
    items.map((x) => x.studentId),
  );
  const visible =
    q.scope === 'review'
      ? items.filter((x) => {
          const s = students.get(String(x.studentId));
          return s && canAccessStudent(tenant, s);
        })
      : items;
  const page = visible.slice((q.page - 1) * q.limit, q.page * q.limit);
  return {
    items: page.map((x) => ({
      id: String(x._id),
      student: { id: String(x.studentId), name: studentName(students.get(String(x.studentId))) },
      question: x.question,
      status: x.status,
      createdAt: x.createdAt,
    })),
    total: visible.length,
  };
}

async function notifyReviewers(tenant, student, q) {
  const members = await activeMembersResolved(tenant.schoolId);
  const userIds = members
    .filter(
      (m) =>
        m.permissions.has('staffPlanQuestion.approve') &&
        String(m.user._id) !== String(q.askedBy) &&
        canAccessStudent({ permissions: m.permissions, membership: m.membership }, student),
    )
    .map((m) => m.user._id);
  if (userIds.length)
    await notify({
      schoolId: tenant.schoolId,
      userIds,
      type: 'staff_question_submitted',
      link: link(tenant.schoolId, q._id),
      entity: { type: 'StaffPlanQuestion', id: q._id },
    });
}

export async function askQuestion({ tenant, userId, body, req }) {
  const { student, version, paragraphs } = await loadPlanFor(tenant, body.studentId);
  // During an emergency staff follow the approved plan on the emergency screen; no AI is used.
  const active = await Incident.exists({
    schoolId: tenant.schoolId,
    studentId: student._id,
    status: 'active',
  });
  if (active)
    throw errors.conflict(
      'An emergency is active for this student. Follow the approved plan in emergency mode.',
      'INCIDENT_ACTIVE',
    );
  const { tokens, identifiers, paragraphs: safe } = tokenisedParagraphs(student, version, paragraphs);
  const question = tokenizeIdentifiers(body.question, identifiers, tokens).text;
  const result = await runAi({
    prompt: staffPrompt,
    school: tenant.school,
    actorId: userId,
    ctx: { paragraphs: safe, question },
    meta: { paragraphs: safe, question },
    subject: { type: 'StaffPlanQuestion', id: null },
  });
  const ok = result.status === 'succeeded';
  const q = await StaffPlanQuestion.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    askedBy: userId,
    question: body.question,
    draft: ok
      ? {
          answer: restoreIdentifiers(result.output.answer, tokens),
          citations: result.output.citations,
          notInPlan: result.output.notInPlan,
          reviewNotes: result.output.reviewNotes.map((n) => restoreIdentifiers(n, tokens)),
        }
      : null,
    aiRun: result.aiRun,
    // Without a usable draft the question goes straight to the nurse.
    status: ok ? 'private_draft' : 'submitted',
    submittedAt: ok ? null : new Date(),
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: 'staff_question.ask',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffPlanQuestion', id: q._id },
    metadata: { aiStatus: result.status, errorCode: result.aiRun.errorCode },
    req,
  });
  if (!ok) notifyLater(() => notifyReviewers(tenant, student, q));
  return {
    aiStatus: result.status,
    aiErrorCode: result.aiRun.errorCode,
    question: await getQuestion(tenant, userId, q._id),
  };
}

export async function submitQuestion({ tenant, userId, questionId, req }) {
  const { q, mine } = await loadQuestion(tenant, userId, questionId);
  if (!mine) throw errors.forbidden();
  if (q.status !== 'private_draft')
    throw errors.conflict('This question was already sent.', 'QUESTION_NOT_OPEN');
  q.set({ status: 'submitted', submittedAt: new Date(), updatedBy: userId });
  await q.save();
  await recordAudit({
    action: 'staff_question.submit',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffPlanQuestion', id: q._id },
    req,
  });
  const student = await Student.findOne({ schoolId: tenant.schoolId, _id: q.studentId }).lean();
  notifyLater(() => notifyReviewers(tenant, student, q));
  return getQuestion(tenant, userId, q._id);
}

export async function reviewQuestion({ tenant, userId, questionId, body, req }) {
  const { q, reviewer } = await loadQuestion(tenant, userId, questionId);
  if (!reviewer) throw errors.notFound('Question not found.');
  if (q.status !== 'submitted')
    throw errors.conflict('This question is not waiting for review.', 'QUESTION_NOT_OPEN');
  if (body.decision === 'approve') {
    const version = await currentApprovedVersion(tenant.schoolId, q.studentId);
    if (!version || String(version._id) !== String(q.planVersionId))
      throw errors.conflict('The plan changed since this question was asked. Ask again.', 'PLAN_CHANGED');
    const pids = new Set(paragraphsOf(version).map((p) => p.pid));
    if (body.citations.some((c) => !pids.has(c)) || new Set(body.citations).size !== body.citations.length)
      throw errors.validation([
        { location: 'body', path: 'citations', message: 'Cite paragraphs of the approved plan, each once.' },
      ]);
  }
  q.set({
    status: body.decision === 'approve' ? 'approved' : 'rejected',
    review: {
      answer: body.decision === 'approve' ? body.answer : '',
      citations: body.decision === 'approve' ? body.citations : [],
      notInPlan: body.decision === 'approve' ? body.notInPlan : false,
      note: body.note,
    },
    reviewedBy: userId,
    reviewedAt: new Date(),
    updatedBy: userId,
  });
  await q.save();
  await recordAudit({
    action: `staff_question.${body.decision}`,
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffPlanQuestion', id: q._id },
    req,
  });
  notifyLater(() =>
    notify({
      schoolId: tenant.schoolId,
      userIds: [q.askedBy],
      type: 'staff_question_reviewed',
      link: link(tenant.schoolId, q._id),
      entity: { type: 'StaffPlanQuestion', id: q._id },
    }),
  );
  return getQuestion(tenant, userId, q._id);
}
