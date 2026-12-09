// @ts-check
import { LANGUAGES } from '@allergy-school/shared';
import { ApiError, errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as translationPrompt from '../ai/prompts/plan-translation.js';
import { restoreIdentifiers, tokenizeIdentifiers } from '../ai/redact.js';
import { currentApprovedVersion, planIdentifiers, planUnits } from '../emergency-plans/plan-source.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { loadStudentForFamily } from '../students/clinical.policy.js';
import { StudentGuardian } from '../students/student-guardian.model.js';
import { loadStudent } from '../students/students.service.js';
import { fidelityFlags } from './domain/fidelity.js';
import { PlanTranslation } from './plan-translation.model.js';

/**
 * Plan translations: generate (AI, or blank for a human translator when AI is off) → edit
 * paragraph by paragraph → approve → release to the child's families.
 *
 * Every paragraph is checked for fidelity (numbers, medication names, contact details, dates) on
 * generation and on every edit. Approval is blocked while any paragraph is empty, or flagged and
 * neither fixed nor overridden with a reason.
 */

const id = (v) => (v ? String(v) : null);
const languageOf = (code) => LANGUAGES.find((l) => l.code === code) ?? { code, name: code, direction: 'ltr' };
const medicationsOf = (version) =>
  (version?.structured?.medications ?? []).map((m) => m.name).filter(Boolean);
const unresolved = (p) => !p.finalText.trim() || (p.flags.length > 0 && !p.override);

// ---- Views --------------------------------------------------------------------------------------

function summaryView(t) {
  const lang = languageOf(t.language);
  return {
    id: String(t._id),
    studentId: String(t.studentId),
    planVersionId: String(t.planVersionId),
    language: t.language,
    languageName: lang.name,
    direction: lang.direction,
    status: t.status,
    paragraphCount: t.paragraphs.length,
    flaggedCount: t.paragraphs.filter((p) => p.flags.length && !p.override).length,
    emptyCount: t.paragraphs.filter((p) => !p.finalText.trim()).length,
    approvedAt: t.approvedAt,
    releasedAt: t.releasedAt,
    supersededAt: t.supersededAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

/** Full staff view, including AI suggestions, flags and overrides. */
export function staffView(t, currentVersionId) {
  return {
    ...summaryView(t),
    current: currentVersionId ? String(t.planVersionId) === String(currentVersionId) : false,
    blockers: t.paragraphs.filter(unresolved).map((p) => p.pid),
    aiRun: aiRunView(t.aiRun),
    aiReviewNotes: [...(t.aiReviewNotes ?? [])],
    approvedBy: id(t.approvedBy),
    releasedBy: id(t.releasedBy),
    paragraphs: t.paragraphs.map((p) => ({
      pid: p.pid,
      sectionKey: p.sectionKey,
      kind: p.kind,
      sourceText: p.sourceText,
      aiText: p.aiText,
      finalText: p.finalText,
      flags: [...p.flags],
      override: p.override
        ? {
            reason: p.override.reason,
            by: String(p.override.by),
            at: p.override.at,
            flags: [...(p.override.flags ?? [])],
          }
        : null,
      editedAt: p.editedAt,
    })),
  };
}

/** What a family sees: the released text, grouped by section. No AI text, flags or reviewers. */
function familyView(t) {
  const lang = languageOf(t.language);
  /** @type {{ key: string, title: string, paragraphs: { pid: string, text: string }[] }[]} */
  const sections = [];
  for (const p of t.paragraphs) {
    let section = sections.find((s) => s.key === p.sectionKey);
    if (!section) {
      section = { key: p.sectionKey, title: '', paragraphs: [] };
      sections.push(section);
    }
    if (p.kind === 'title') section.title = p.finalText;
    else section.paragraphs.push({ pid: p.pid, text: p.finalText });
  }
  return {
    id: String(t._id),
    language: t.language,
    languageName: lang.name,
    direction: lang.direction,
    releasedAt: t.releasedAt,
    sections,
  };
}

// ---- Staff --------------------------------------------------------------------------------------

export async function listForStudent(tenant, studentId) {
  const student = await loadStudent(tenant, studentId);
  const [rows, version] = await Promise.all([
    PlanTranslation.find({ schoolId: tenant.schoolId, studentId: student._id })
      .sort({ createdAt: -1 })
      .limit(100),
    currentApprovedVersion(tenant.schoolId, student._id),
  ]);
  return rows.map((t) => ({
    ...summaryView(t),
    current: version ? String(t.planVersionId) === String(version._id) : false,
  }));
}

async function loadForStaff(tenant, translationId) {
  const t = await PlanTranslation.findOne({ schoolId: tenant.schoolId, _id: translationId });
  if (!t) throw errors.notFound('Translation not found.');
  const student = await loadStudent(tenant, t.studentId); // 404 when out of scope
  return { t, student };
}

export async function getTranslation(tenant, translationId) {
  const { t, student } = await loadForStaff(tenant, translationId);
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  return staffView(t, version?._id);
}

/**
 * Start a translation of the current approved plan. With AI available, each paragraph gets a
 * suggested translation (identifiers are replaced with placeholders before sending and restored
 * after) and is fidelity-checked; otherwise every paragraph starts empty for a human translator.
 */
export async function createTranslation({ tenant, studentId, language, actorId, req }) {
  const student = await loadStudent(tenant, studentId);
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  if (!version) throw errors.conflict('The student has no approved plan to translate.', 'NO_APPROVED_PLAN');
  const open = await PlanTranslation.findOne({
    schoolId: tenant.schoolId,
    studentId: student._id,
    language,
    status: { $in: ['draft', 'approved'] },
  });
  if (open && String(open.planVersionId) === String(version._id))
    throw new ApiError(
      409,
      'TRANSLATION_EXISTS',
      'A translation into this language is already in progress.',
      [{ location: 'body', path: 'translationId', message: String(open._id) }],
    );
  if (open) {
    // Work on a superseded plan version can never be released; retire it.
    open.status = 'superseded';
    open.supersededAt = new Date();
    open.updatedBy = actorId;
    await open.save();
  }

  const units = planUnits(version);
  const identifiers = planIdentifiers(student, version);
  const tokens = new Map();
  const tokenised = units.map((u) => ({
    pid: u.pid,
    text: tokenizeIdentifiers(u.text, identifiers, tokens).text,
  }));
  const lang = languageOf(language);
  const result = await runAi({
    prompt: translationPrompt,
    school: tenant.school,
    actorId,
    ctx: { paragraphs: tokenised, language, languageName: lang.name },
    meta: { paragraphs: tokenised, language },
    subject: { type: 'Student', id: student._id },
  });
  const suggested = new Map(
    result.status === 'succeeded'
      ? result.output.paragraphs.map((p) => [p.pid, restoreIdentifiers(p.text, tokens)])
      : [],
  );
  const medications = medicationsOf(version);
  const t = await PlanTranslation.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    language,
    aiRun: result.aiRun,
    aiReviewNotes: result.status === 'succeeded' ? result.output.reviewNotes : [],
    paragraphs: units.map((u) => {
      const text = suggested.get(u.pid) ?? '';
      return {
        pid: u.pid,
        sectionKey: u.sectionKey,
        kind: u.kind,
        sourceText: u.text,
        aiText: text,
        finalText: text,
        flags: text ? fidelityFlags(u.text, text, { medications }) : [],
      };
    }),
    createdBy: actorId,
  });
  await recordAudit({
    action: 'plan_translation.create',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    metadata: {
      studentId: String(student._id),
      language,
      aiStatus: result.status,
      flagged: t.paragraphs.filter((p) => p.flags.length).length,
    },
    req,
  });
  return staffView(t, version._id);
}

function draftParagraph(t, pid) {
  if (t.status !== 'draft')
    throw errors.conflict('Only a draft translation can be changed.', 'TRANSLATION_LOCKED');
  const p = t.paragraphs.find((x) => x.pid === pid);
  if (!p) throw errors.notFound('Paragraph not found.');
  return p;
}

/** Save a reviewer's text for one paragraph. Fidelity is re-checked; any earlier override lapses. */
export async function editParagraph({ tenant, translationId, pid, finalText, actorId, req }) {
  const { t, student } = await loadForStaff(tenant, translationId);
  const p = draftParagraph(t, pid);
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  const medications = medicationsOf(
    version && String(version._id) === String(t.planVersionId) ? version : null,
  );
  p.finalText = finalText;
  p.flags = /** @type {any} */ (fidelityFlags(p.sourceText, finalText, { medications }));
  p.override = null;
  p.editedBy = actorId;
  p.editedAt = new Date();
  t.updatedBy = actorId;
  await t.save();
  await recordAudit({
    action: 'plan_translation.edit',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    metadata: { pid, flags: [...p.flags] },
    req,
  });
  return staffView(t, version?._id);
}

/** Accept a flagged paragraph as it is, with a reason (for example, a date written the local way). */
export async function overrideParagraph({ tenant, translationId, pid, reason, actorId, req }) {
  const { t, student } = await loadForStaff(tenant, translationId);
  const p = draftParagraph(t, pid);
  if (!p.flags.length) throw errors.conflict('This paragraph has no fidelity flags.', 'NOT_FLAGGED');
  if (!p.finalText.trim())
    throw errors.conflict('Write the paragraph before accepting it.', 'EMPTY_PARAGRAPH');
  p.override = /** @type {any} */ ({ reason, by: actorId, at: new Date(), flags: [...p.flags] });
  t.updatedBy = actorId;
  await t.save();
  await recordAudit({
    action: 'plan_translation.override',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    metadata: { pid, flags: [...p.flags] },
    req,
  });
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  return staffView(t, version?._id);
}

async function requireCurrent(tenant, t, student) {
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  if (!version || String(version._id) !== String(t.planVersionId))
    throw errors.conflict(
      'The plan changed since this translation was made. Start a new translation.',
      'PLAN_CHANGED',
    );
  return version;
}

export async function approveTranslation({ tenant, translationId, actorId, req }) {
  const { t, student } = await loadForStaff(tenant, translationId);
  if (t.status !== 'draft')
    throw errors.conflict('Only a draft translation can be approved.', 'TRANSLATION_LOCKED');
  const version = await requireCurrent(tenant, t, student);
  const blockers = t.paragraphs.filter(unresolved);
  if (blockers.length)
    throw new ApiError(
      409,
      'TRANSLATION_BLOCKED',
      'Every paragraph needs text, and every fidelity flag must be fixed or accepted with a reason.',
      blockers.map((p) => ({
        location: 'body',
        path: p.pid,
        message: p.finalText.trim() ? `Unresolved: ${p.flags.join(', ')}` : 'Empty',
      })),
    );
  Object.assign(t, { status: 'approved', approvedBy: actorId, approvedAt: new Date(), updatedBy: actorId });
  await t.save();
  await recordAudit({
    action: 'plan_translation.approve',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    metadata: { overrides: t.paragraphs.filter((p) => p.override).length },
    req,
  });
  return staffView(t, version._id);
}

/** Make an approved translation visible to the child's families; it replaces the previous release. */
export async function releaseTranslation({ tenant, translationId, actorId, req }) {
  const { t, student } = await loadForStaff(tenant, translationId);
  if (t.status !== 'approved')
    throw errors.conflict('Approve the translation before releasing it.', 'TRANSLATION_NOT_APPROVED');
  const version = await requireCurrent(tenant, t, student);
  const previous = await PlanTranslation.find({
    schoolId: tenant.schoolId,
    studentId: student._id,
    language: t.language,
    status: 'released',
  });
  for (const old of previous) {
    old.status = 'superseded';
    old.supersededAt = new Date();
    old.updatedBy = actorId;
    await old.save();
  }
  Object.assign(t, { status: 'released', releasedBy: actorId, releasedAt: new Date(), updatedBy: actorId });
  await t.save();
  await recordAudit({
    action: 'plan_translation.release',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    metadata: { language: t.language, superseded: previous.length },
    req,
  });
  notifyLater(async () => {
    const guardians = await StudentGuardian.find({
      schoolId: tenant.schoolId,
      studentId: student._id,
    }).distinct('userId');
    await notify({
      schoolId: tenant.schoolId,
      userIds: guardians,
      type: 'translation_released',
      link: `/s/${tenant.schoolId}/children/${student._id}`,
      entity: { type: 'PlanTranslation', id: t._id },
    });
  });
  return staffView(t, version._id);
}

/** Throw away a draft (nothing was released from it). */
export async function discardTranslation({ tenant, translationId, actorId, req }) {
  const { t } = await loadForStaff(tenant, translationId);
  if (t.status !== 'draft')
    throw errors.conflict('Only a draft translation can be discarded.', 'TRANSLATION_LOCKED');
  await PlanTranslation.deleteOne({ schoolId: tenant.schoolId, _id: t._id });
  await recordAudit({
    action: 'plan_translation.discard',
    schoolId: tenant.schoolId,
    actorId,
    entity: { type: 'PlanTranslation', id: t._id },
    req,
  });
  return { discarded: true };
}

// ---- Family -------------------------------------------------------------------------------------

/** Released translations of the child's CURRENT approved plan. */
export async function familyTranslations(tenant, userId, studentId) {
  const { student } = await loadStudentForFamily(tenant, userId, studentId);
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  if (!version) return [];
  const rows = await PlanTranslation.find({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    status: 'released',
  }).sort({ language: 1 });
  return rows.map(familyView);
}
