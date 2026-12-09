// @ts-check
import { LANGUAGES } from '@allergy-school/shared';
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import * as answerPrompt from '../ai/prompts/plan-answer.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import { restoreIdentifiers, tokenizeIdentifiers } from '../ai/redact.js';
import { currentApprovedVersion, planIdentifiers, planUnits } from '../emergency-plans/plan-source.js';
import { notify, notifyLater, notifyPermission } from '../notifications/notifications.service.js';
import { loadStudentForFamily } from '../students/clinical.policy.js';
import { Student } from '../students/student.model.js';
import { studentScopeFilter } from '../students/students.policy.js';
import { loadStudent } from '../students/students.service.js';
import { User } from '../users/user.model.js';
import { PlanAnswerDraft, PlanQuestion } from './plan-question.models.js';

/**
 * Family questions about a child's APPROVED plan.
 *
 * guardian asks → (optional) AI drafts an answer grounded in the plan, citing paragraph ids, or
 * marks it "not in plan" → a nurse edits → a nurse releases. Families only ever see the question,
 * a coarse status and the released answer. Everything works with AI switched off: the nurse writes
 * the answer.
 */

const id = (v) => (v ? String(v) : null);
const paragraphsOf = (version) => planUnits(version).filter((u) => u.kind === 'paragraph');

// ---- Views --------------------------------------------------------------------------------------

/** The only shape a family ever receives. No draft, no AI output, no reviewer identity. */
export function familyQuestionView(q) {
  return {
    id: String(q._id),
    studentId: String(q.studentId),
    question: q.question,
    language: q.language,
    status: q.status === 'released' ? 'answered' : q.status === 'closed' ? 'closed' : 'waiting',
    answer:
      q.status === 'released' && q.answer
        ? {
            text: q.answer.text,
            notInPlan: q.answer.notInPlan,
            citations: q.answer.citations.map((c) => ({ pid: c.pid, text: c.text })),
            releasedAt: q.answer.releasedAt,
          }
        : null,
    closedReason: q.status === 'closed' ? q.closedReason : '',
    createdAt: q.createdAt,
  };
}

function draftView(d) {
  if (!d) return null;
  return {
    planVersionId: String(d.planVersionId),
    text: d.text,
    citations: [...d.citations],
    notInPlan: d.notInPlan,
    ai: d.ai
      ? {
          answer: d.ai.answer,
          citations: [...(d.ai.citations ?? [])],
          notInPlan: Boolean(d.ai.notInPlan),
          reviewNotes: [...(d.ai.reviewNotes ?? [])],
        }
      : null,
    aiRun: aiRunView(d.aiRun),
    editedBy: id(d.editedBy),
    editedAt: d.editedAt,
  };
}

const nameOf = (u) => (u ? `${u.name?.first ?? ''} ${u.name?.last ?? ''}`.trim() || u.email : '');

function staffSummary(q, student, asker) {
  return {
    id: String(q._id),
    studentId: String(q.studentId),
    student: student
      ? {
          id: String(student._id),
          firstName: student.firstName,
          lastName: student.lastName,
          preferredName: student.preferredName ?? '',
        }
      : null,
    askedBy: { id: String(q.askedBy), name: nameOf(asker) },
    question: q.question,
    language: q.language,
    status: q.status,
    createdAt: q.createdAt,
  };
}

// ---- Family -------------------------------------------------------------------------------------

export async function askQuestion({ tenant, userId, studentId, body, req }) {
  const { student } = await loadStudentForFamily(tenant, userId, studentId);
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  if (!version)
    throw errors.conflict(
      'There is no approved plan to ask about yet. Message the school instead.',
      'NO_APPROVED_PLAN',
    );
  const q = await PlanQuestion.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    askedBy: userId,
    language: body.language,
    question: body.question,
    createdBy: userId,
  });
  await recordAudit({
    action: 'plan_question.ask',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'PlanQuestion', id: q._id },
    metadata: { studentId: String(student._id), language: body.language },
    req,
  });
  notifyLater(() =>
    notifyPermission({
      schoolId: tenant.schoolId,
      permission: 'planQuestion.draft',
      type: 'plan_question_submitted',
      link: `/s/${tenant.schoolId}/plan-questions/${q._id}`,
      entity: { type: 'PlanQuestion', id: q._id },
    }),
  );
  return familyQuestionView(q);
}

/** The caller's own questions about a linked child. */
export async function familyQuestions(tenant, userId, studentId) {
  const { student } = await loadStudentForFamily(tenant, userId, studentId);
  const rows = await PlanQuestion.find({ schoolId: tenant.schoolId, studentId: student._id, askedBy: userId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  return rows.map(familyQuestionView);
}

// ---- Staff --------------------------------------------------------------------------------------

export async function listQueue(tenant, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  const scope = studentScopeFilter(tenant);
  if (Object.keys(scope).length) {
    const ids = await Student.find({ schoolId: tenant.schoolId, ...scope }).distinct('_id');
    filter.studentId = { $in: ids };
  }
  if (q.status) filter.status = q.status;
  else filter.status = { $in: ['submitted', 'drafted'] };
  const [rows, total] = await Promise.all([
    PlanQuestion.find(filter)
      .sort({ createdAt: q.status ? -1 : 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PlanQuestion.countDocuments(filter),
  ]);
  const [students, users] = await Promise.all([
    Student.find({ schoolId: tenant.schoolId, _id: { $in: rows.map((r) => r.studentId) } }).lean(),
    User.find({ _id: { $in: rows.map((r) => r.askedBy) } }).lean(),
  ]);
  const sById = new Map(students.map((s) => [String(s._id), s]));
  const uById = new Map(users.map((u) => [String(u._id), u]));
  return {
    items: rows.map((r) => staffSummary(r, sById.get(String(r.studentId)), uById.get(String(r.askedBy)))),
    total,
  };
}

async function loadForStaff(tenant, questionId) {
  const q = await PlanQuestion.findOne({ schoolId: tenant.schoolId, _id: questionId });
  if (!q) throw errors.notFound('Question not found.');
  const student = await loadStudent(tenant, q.studentId); // 404 when out of scope
  return { q, student };
}

/** A question with the current approved plan's paragraphs, the working draft and the released answer. */
export async function getForStaff(tenant, questionId) {
  const { q, student } = await loadForStaff(tenant, questionId);
  const [version, draft, asker] = await Promise.all([
    currentApprovedVersion(tenant.schoolId, student._id),
    PlanAnswerDraft.findOne({ schoolId: tenant.schoolId, questionId: q._id }).lean(),
    User.findById(q.askedBy).lean(),
  ]);
  return {
    ...staffSummary(q, student, asker),
    plan: version
      ? {
          versionId: String(version._id),
          versionNumber: version.versionNumber,
          sections: (version.content?.sections ?? []).map((s) => ({
            key: s.key,
            title: s.title,
            paragraphs: s.paragraphs.map((p) => ({ pid: p.pid, text: p.text })),
          })),
        }
      : null,
    planChanged: Boolean(version && draft && String(draft.planVersionId) !== String(version._id)),
    draft: draftView(draft),
    answer: q.answer
      ? {
          text: q.answer.text,
          notInPlan: q.answer.notInPlan,
          citations: q.answer.citations.map((c) => ({ pid: c.pid, text: c.text })),
          releasedBy: String(q.answer.releasedBy),
          releasedAt: q.answer.releasedAt,
        }
      : null,
    closedReason: q.closedReason,
    closedAt: q.closedAt,
  };
}

function assertOpen(q) {
  if (!['submitted', 'drafted'].includes(q.status))
    throw errors.conflict('This question has already been answered or closed.', 'QUESTION_NOT_OPEN');
}

async function requireVersion(schoolId, studentId) {
  const version = await currentApprovedVersion(schoolId, studentId);
  if (!version) throw errors.conflict('The student no longer has an approved plan.', 'NO_APPROVED_PLAN');
  return version;
}

/**
 * Ask the AI for a draft. Names and contact details are replaced with placeholders before the plan
 * and question leave the platform and are put back afterwards. The result only ever lands in the
 * staff draft; with AI off (or a rejected output) the draft is unchanged and the nurse writes it.
 */
export async function generateDraft({ tenant, questionId, actorId, req }) {
  const { q, student } = await loadForStaff(tenant, questionId);
  assertOpen(q);
  const version = await requireVersion(tenant.schoolId, student._id);
  const tokens = new Map();
  const identifiers = planIdentifiers(student, version);
  const paragraphs = paragraphsOf(version).map((p) => ({
    pid: p.pid,
    text: tokenizeIdentifiers(p.text, identifiers, tokens).text,
  }));
  const question = tokenizeIdentifiers(q.question, identifiers, tokens).text;
  const language = LANGUAGES.find((l) => l.code === q.language)?.name ?? 'English';
  const result = await runAi({
    prompt: answerPrompt,
    school: tenant.school,
    actorId,
    ctx: { paragraphs, question, language },
    meta: { paragraphs, question, language: q.language },
    subject: { type: 'PlanQuestion', id: q._id },
  });

  /** @type {Record<string, any>} */
  const set = { aiRun: result.aiRun, updatedBy: actorId };
  if (result.status === 'succeeded') {
    const out = result.output;
    const answer = restoreIdentifiers(out.answer, tokens);
    set.ai = { answer, citations: out.citations, notInPlan: out.notInPlan, reviewNotes: out.reviewNotes };
    Object.assign(set, {
      planVersionId: version._id,
      text: answer,
      citations: out.citations,
      notInPlan: out.notInPlan,
    });
  }
  const existing = await PlanAnswerDraft.findOne({ schoolId: tenant.schoolId, questionId: q._id });
  if (existing) {
    existing.set(set);
    await existing.save();
  } else {
    // Created even when the AI produced nothing, so reviewers can see why there is no suggestion.
    await PlanAnswerDraft.create({
      schoolId: tenant.schoolId,
      questionId: q._id,
      planVersionId: version._id,
      createdBy: actorId,
      ...set,
    });
  }
  if (result.status === 'succeeded' && q.status === 'submitted') {
    q.status = 'drafted';
    q.updatedBy = actorId;
    await q.save();
  }
  await recordAudit({
    action: 'plan_question.draft_generate',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanQuestion', id: q._id },
    metadata: { aiStatus: result.status, errorCode: result.aiRun.errorCode },
    req,
  });
  return {
    aiStatus: result.status,
    aiErrorCode: result.aiRun.errorCode,
    question: await getForStaff(tenant, questionId),
  };
}

function checkCitations(version, citations) {
  const pids = new Set(paragraphsOf(version).map((p) => p.pid));
  const bad = citations.filter((c) => !pids.has(c));
  if (bad.length)
    throw errors.validation([
      { location: 'body', path: 'citations', message: 'Cite paragraphs of the current approved plan only.' },
    ]);
}

/** Save the nurse's working answer (written by hand or edited from the AI suggestion). */
export async function saveDraft({ tenant, questionId, body, actorId, req }) {
  const { q, student } = await loadForStaff(tenant, questionId);
  assertOpen(q);
  const version = await requireVersion(tenant.schoolId, student._id);
  checkCitations(version, body.citations);
  const fields = {
    planVersionId: version._id,
    text: body.text,
    citations: body.notInPlan ? [] : body.citations,
    notInPlan: body.notInPlan,
    editedBy: actorId,
    editedAt: new Date(),
    updatedBy: actorId,
  };
  const existing = await PlanAnswerDraft.findOne({ schoolId: tenant.schoolId, questionId: q._id });
  if (existing) {
    existing.set(fields);
    await existing.save();
  } else {
    await PlanAnswerDraft.create({
      schoolId: tenant.schoolId,
      questionId: q._id,
      createdBy: actorId,
      ...fields,
    });
  }
  if (q.status === 'submitted') {
    q.status = 'drafted';
    q.updatedBy = actorId;
    await q.save();
  }
  await recordAudit({
    action: 'plan_question.draft_save',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanQuestion', id: q._id },
    metadata: { notInPlan: body.notInPlan, citations: fields.citations.length },
    req,
  });
  return getForStaff(tenant, questionId);
}

/**
 * Release the saved draft to the family, exactly as saved. Refused if the approved plan changed
 * since the draft was saved, so a family never gets an answer quoting a superseded plan.
 */
export async function releaseAnswer({ tenant, questionId, actorId, req }) {
  const { q, student } = await loadForStaff(tenant, questionId);
  assertOpen(q);
  const draft = await PlanAnswerDraft.findOne({ schoolId: tenant.schoolId, questionId: q._id }).lean();
  if (!draft || !draft.text.trim())
    throw errors.conflict('Write and save an answer before releasing it.', 'NO_DRAFT');
  const version = await requireVersion(tenant.schoolId, student._id);
  if (String(draft.planVersionId) !== String(version._id))
    throw errors.conflict(
      'The plan changed since this answer was drafted. Review and save it again.',
      'PLAN_CHANGED',
    );
  if (!draft.notInPlan && !draft.citations.length)
    throw errors.conflict('Cite the plan paragraphs, or mark the answer as not in the plan.', 'NO_CITATIONS');
  checkCitations(version, draft.citations);
  const textOf = new Map(paragraphsOf(version).map((p) => [p.pid, p.text]));
  q.answer = /** @type {any} */ ({
    text: draft.text,
    notInPlan: draft.notInPlan,
    citations: draft.citations.map((pid) => ({ pid, text: textOf.get(pid) ?? '' })),
    planVersionId: version._id,
    releasedBy: actorId,
    releasedAt: new Date(),
  });
  q.status = 'released';
  q.updatedBy = actorId;
  await q.save();
  await recordAudit({
    action: 'plan_question.release',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanQuestion', id: q._id },
    metadata: {
      notInPlan: draft.notInPlan,
      citations: draft.citations.length,
      editedFromAi: Boolean(draft.ai && draft.ai.answer !== draft.text),
      aiStatus: draft.aiRun?.status ?? 'not_requested',
    },
    req,
  });
  notifyLater(() =>
    notify({
      schoolId: tenant.schoolId,
      userIds: [q.askedBy],
      type: 'plan_question_answered',
      link: `/s/${tenant.schoolId}/children/${student._id}`,
      entity: { type: 'PlanQuestion', id: q._id },
    }),
  );
  return getForStaff(tenant, questionId);
}

export async function closeQuestion({ tenant, questionId, reason, actorId, req }) {
  const { q } = await loadForStaff(tenant, questionId);
  assertOpen(q);
  Object.assign(q, {
    status: 'closed',
    closedBy: actorId,
    closedAt: new Date(),
    closedReason: reason,
    updatedBy: actorId,
  });
  await q.save();
  await recordAudit({
    action: 'plan_question.close',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanQuestion', id: q._id },
    req,
  });
  return getForStaff(tenant, questionId);
}
