// @ts-check
import { GUIDE_ACK_REMINDER_DAYS } from '@allergy-school/shared';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as guidePrompt from '../ai/prompts/emergency-guide.js';
import { validateGuideByPid } from '../emergency-plans/domain/emergency-guide.js';
import { currentApprovedVersion } from '../emergency-plans/plan-source.js';
import { EmergencyPlanVersion } from '../emergency-plans/plan.model.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { School } from '../schools/school.model.js';
import { canAccessStudent, studentScopeFilter } from '../students/students.policy.js';
import { Student } from '../students/student.model.js';
import { User } from '../users/user.model.js';
import {
  loadPlanFor,
  nameOf,
  paragraphsOf,
  planView,
  staffWhoCanSee,
  studentName,
  studentsById,
  tokenisedParagraphs,
} from './common.js';
import { EmergencyGuide, GuideReminder } from './guidance.models.js';

/**
 * Emergency response guides. A guide sorts the paragraphs of a child's APPROVED plan into fixed
 * sections and shows the plan's own words; it never rewrites anything. AI may suggest the sorting
 * (every paragraph exactly once, nothing invented); with AI off every paragraph starts under "Other plan
 * details" and a person sorts them. A nurse or administrator (`plan.approve`) approves it; staff who can
 * see the child acknowledge it, and are reminded once if they have not after a few days.
 */

const link = (schoolId, guideId) => `/s/${schoolId}/guides/${guideId}`;
const canApprove = (tenant) => tenant.permissions.has('plan.approve');
const canDraft = (tenant) => tenant.permissions.has('guide.generate');

/** The guide's sections with the ORIGINAL paragraph text, in plan order. */
function renderSections(sections, version) {
  const text = new Map(paragraphsOf(version).map((p) => [p.pid, p.text]));
  return sections.map((s) => ({
    title: s.title,
    paragraphs: s.pids.map((pid) => ({ pid, text: text.get(pid) ?? '' })),
  }));
}

async function guideView(tenant, userId, g, { full = false } = {}) {
  const [student, version, current] = await Promise.all([
    Student.findOne({ schoolId: tenant.schoolId, _id: g.studentId }).lean(),
    // The version the guide was built from (it is approved or superseded, never deleted).
    EmergencyPlanVersion.findOne({ schoolId: tenant.schoolId, _id: g.planVersionId }).lean(),
    currentApprovedVersion(tenant.schoolId, g.studentId),
  ]);
  const mine = g.acknowledgements.find((a) => String(a.userId) === String(userId));
  const view = {
    id: String(g._id),
    student: { id: String(g.studentId), name: studentName(student) },
    status: g.status,
    planVersionId: String(g.planVersionId),
    planVersionNumber: version?.versionNumber ?? null,
    planChanged: Boolean(current && String(current._id) !== String(g.planVersionId)),
    sections: renderSections(g.sections, version),
    approvedAt: g.approvedAt,
    acknowledgedAt: mine?.at ?? null,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    can: {
      edit: g.status === 'draft' && canDraft(tenant),
      approve: g.status === 'draft' && canApprove(tenant),
      acknowledge: g.status === 'approved' && !mine && tenant.permissions.has('guide.acknowledge'),
    },
  };
  if (!full) return view;
  const staff = student ? await staffWhoCanSee(tenant.schoolId, student, 'guide.acknowledge') : [];
  const ackBy = new Map(g.acknowledgements.map((a) => [String(a.userId), a.at]));
  const approver = g.approvedBy ? await User.findById(g.approvedBy).select('name').lean() : null;
  return {
    ...view,
    plan: canDraft(tenant) || canApprove(tenant) ? planView(version) : null,
    ai: g.ai ? { sections: renderSections(g.ai.sections, version) } : null,
    aiRun: aiRunView(g.aiRun),
    approvedBy: approver ? nameOf(approver) : null,
    acknowledgements:
      g.status === 'draft'
        ? []
        : staff
            .map((m) => ({
              userId: String(m.user._id),
              name: nameOf(m.user),
              acknowledgedAt: ackBy.get(String(m.user._id)) ?? null,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** A guide the caller may see: drafts only for drafters and approvers; always within student scope. */
async function loadGuide(tenant, guideId) {
  const g = await EmergencyGuide.findOne({ schoolId: tenant.schoolId, _id: guideId });
  if (!g) throw errors.notFound('Guide not found.');
  const student = await Student.findOne({ schoolId: tenant.schoolId, _id: g.studentId }).lean();
  if (!student || !canAccessStudent(tenant, student)) throw errors.notFound('Guide not found.');
  if (g.status === 'draft' && !canDraft(tenant) && !canApprove(tenant))
    throw errors.notFound('Guide not found.');
  return g;
}

export async function listGuides(tenant, userId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  const scope = studentScopeFilter(tenant);
  /** @type {Set<string>|null} */
  let visible = null;
  if (Object.keys(scope).length) {
    const rows = await Student.find({ schoolId: tenant.schoolId, ...scope })
      .select('_id')
      .lean();
    visible = new Set(rows.map((s) => String(s._id)));
  }
  if (q.studentId) filter.studentId = !visible || visible.has(q.studentId) ? q.studentId : { $in: [] };
  else if (visible) filter.studentId = { $in: [...visible] };
  if (q.status) filter.status = q.status;
  if (!canDraft(tenant) && !canApprove(tenant))
    filter.status = q.status === 'archived' ? 'archived' : 'approved';
  else if (!q.status) filter.status = { $ne: 'archived' };
  const [items, total] = await Promise.all([
    EmergencyGuide.find(filter)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    EmergencyGuide.countDocuments(filter),
  ]);
  const students = await studentsById(
    tenant.schoolId,
    items.map((g) => g.studentId),
  );
  return {
    items: items.map((g) => ({
      id: String(g._id),
      student: { id: String(g.studentId), name: studentName(students.get(String(g.studentId))) },
      status: g.status,
      approvedAt: g.approvedAt,
      acknowledgedAt: g.acknowledgements.find((a) => String(a.userId) === String(userId))?.at ?? null,
      acknowledgementCount: g.acknowledgements.length,
      updatedAt: g.updatedAt,
    })),
    total,
  };
}

export async function getGuide(tenant, userId, guideId) {
  const g = await loadGuide(tenant, guideId);
  return guideView(tenant, userId, g, { full: true });
}

/**
 * Start a draft guide from the current approved plan. With `useAi` and AI available the sorting is
 * suggested by AI; otherwise every paragraph starts under "Other plan details".
 */
export async function createGuide({ tenant, userId, body, req }) {
  const { student, version, paragraphs } = await loadPlanFor(tenant, body.studentId);
  /** @type {{ title: string, pids: string[] }[]} */
  let sections = [{ title: 'Other plan details', pids: paragraphs.map((p) => p.pid) }];
  let ai = null;
  let aiRun = null;
  let aiStatus = 'not_requested';
  if (body.useAi) {
    const { paragraphs: safe } = tokenisedParagraphs(student, version, paragraphs);
    const result = await runAi({
      prompt: guidePrompt,
      school: tenant.school,
      actorId: userId,
      ctx: { paragraphs: safe },
      meta: { paragraphs: safe },
      subject: { type: 'EmergencyGuide', id: null },
    });
    aiRun = result.aiRun;
    aiStatus = result.status;
    if (result.status === 'succeeded') {
      // Re-validate and store in plan order; the text itself always comes from the plan.
      const groups = validateGuideByPid(
        paragraphs.map((p) => ({ id: p.pid, text: p.text })),
        result.output,
      );
      const order = new Map(groups.map((g, i) => [g.title, i]));
      sections = result.output.sections
        .map((s) => ({
          title: s.title,
          pids: paragraphs.map((p) => p.pid).filter((pid) => s.paragraphIds.includes(pid)),
        }))
        .sort((a, b) => (order.get(a.title) ?? 0) - (order.get(b.title) ?? 0));
      ai = { sections };
    }
  }
  // Starting again replaces any older draft for this child.
  await EmergencyGuide.updateMany(
    { schoolId: tenant.schoolId, studentId: student._id, status: 'draft' },
    { $set: { status: 'archived', updatedBy: userId } },
  );
  const g = await EmergencyGuide.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    sections,
    ai,
    aiRun,
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: 'guide.create',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyGuide', id: g._id },
    metadata: { aiStatus, errorCode: aiRun?.errorCode ?? null },
    req,
  });
  return { aiStatus, aiErrorCode: aiRun?.errorCode ?? null, guide: await getGuide(tenant, userId, g._id) };
}

/** Edit the sorting of a draft. Every paragraph of the plan must appear exactly once. */
export async function saveSections({ tenant, userId, guideId, body, req }) {
  const g = await loadGuide(tenant, guideId);
  if (g.status !== 'draft') throw errors.conflict('Only a draft guide can be edited.', 'GUIDE_NOT_DRAFT');
  const version = await currentApprovedVersion(tenant.schoolId, g.studentId);
  if (!version || String(version._id) !== String(g.planVersionId))
    throw errors.conflict(
      'The plan changed since this guide was started. Start a new guide.',
      'PLAN_CHANGED',
    );
  const paragraphs = paragraphsOf(version);
  try {
    validateGuideByPid(
      paragraphs.map((p) => ({ id: p.pid, text: p.text })),
      body,
    );
  } catch {
    throw errors.validation([
      { location: 'body', path: 'sections', message: 'Place every plan paragraph in exactly one section.' },
    ]);
  }
  g.sections = body.sections.map((s) => ({
    title: s.title,
    pids: paragraphs.map((p) => p.pid).filter((pid) => s.paragraphIds.includes(pid)),
  }));
  g.updatedBy = userId;
  await g.save();
  await recordAudit({
    action: 'guide.edit',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyGuide', id: g._id },
    req,
  });
  return getGuide(tenant, userId, g._id);
}

export async function approveGuide({ tenant, userId, guideId, req }) {
  const g = await loadGuide(tenant, guideId);
  if (g.status !== 'draft') throw errors.conflict('Only a draft guide can be approved.', 'GUIDE_NOT_DRAFT');
  const version = await currentApprovedVersion(tenant.schoolId, g.studentId);
  if (!version || String(version._id) !== String(g.planVersionId))
    throw errors.conflict(
      'The plan changed since this guide was started. Start a new guide.',
      'PLAN_CHANGED',
    );
  // The previous approved guide for this child is archived first (one approved guide per child).
  await EmergencyGuide.updateMany(
    { schoolId: tenant.schoolId, studentId: g.studentId, status: 'approved' },
    { $set: { status: 'archived', updatedBy: userId } },
  );
  g.set({ status: 'approved', approvedBy: userId, approvedAt: new Date(), updatedBy: userId });
  await g.save();
  await recordAudit({
    action: 'guide.approve',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyGuide', id: g._id },
    req,
  });
  const student = await Student.findOne({ schoolId: tenant.schoolId, _id: g.studentId }).lean();
  notifyLater(async () => {
    const staff = await staffWhoCanSee(tenant.schoolId, student, 'guide.acknowledge');
    const userIds = staff.map((m) => m.user._id).filter((u) => String(u) !== String(userId));
    if (userIds.length)
      await notify({
        schoolId: tenant.schoolId,
        userIds,
        type: 'guide_approved',
        link: link(tenant.schoolId, g._id),
        entity: { type: 'EmergencyGuide', id: g._id },
      });
  });
  return getGuide(tenant, userId, g._id);
}

export async function acknowledgeGuide({ tenant, userId, guideId, req }) {
  const g = await loadGuide(tenant, guideId);
  if (g.status !== 'approved')
    throw errors.conflict('Only an approved guide can be acknowledged.', 'GUIDE_NOT_APPROVED');
  // Conditional push: acknowledging twice (or in two tabs) records one acknowledgement.
  const res = await EmergencyGuide.updateOne(
    { schoolId: tenant.schoolId, _id: g._id, status: 'approved', 'acknowledgements.userId': { $ne: userId } },
    { $push: { acknowledgements: { userId, at: new Date(), planVersionId: g.planVersionId } } },
  );
  if (res.modifiedCount) {
    await recordAudit({
      action: 'guide.acknowledge',
      schoolId: tenant.schoolId,
      actorId: userId,
      entity: { type: 'EmergencyGuide', id: g._id },
      req,
    });
  }
  return getGuide(tenant, userId, g._id);
}

/**
 * Remind staff once per guide when they have not acknowledged an approved guide within
 * GUIDE_ACK_REMINDER_DAYS. The reminder is claimed through a unique index first (idempotent).
 */
export async function runGuideMaintenance(now = new Date()) {
  const cutoff = new Date(now.getTime() - GUIDE_ACK_REMINDER_DAYS * 86400_000);
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } })
    .select('_id')
    .lean();
  let reminded = 0;
  for (const school of schools) {
    const guides = await EmergencyGuide.find({
      schoolId: school._id,
      status: 'approved',
      approvedAt: { $lte: cutoff },
    }).lean();
    for (const g of guides) {
      const student = await Student.findOne({ schoolId: school._id, _id: g.studentId }).lean();
      if (!student) continue;
      const acked = new Set(g.acknowledgements.map((a) => String(a.userId)));
      const staff = await staffWhoCanSee(school._id, student, 'guide.acknowledge');
      for (const m of staff) {
        if (acked.has(String(m.user._id))) continue;
        try {
          await GuideReminder.create({ schoolId: school._id, guideId: g._id, userId: m.user._id });
        } catch (err) {
          if (/** @type {any} */ (err)?.code === 11000) continue;
          throw err;
        }
        await notify({
          schoolId: school._id,
          userIds: [m.user._id],
          type: 'guide_ack_overdue',
          link: link(school._id, g._id),
          entity: { type: 'EmergencyGuide', id: g._id },
        });
        reminded += 1;
      }
    }
  }
  return { reminded };
}

export function scheduleGuideMaintenance() {
  const run = () =>
    runGuideMaintenance()
      .then((r) => {
        if (r.reminded) logger.info(r, 'Guide acknowledgement reminders');
      })
      .catch((err) => logger.error({ err: { message: err.message } }, 'Guide maintenance failed'));
  const first = setTimeout(run, 80_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
