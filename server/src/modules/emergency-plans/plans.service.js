// @ts-check
import { createHash, randomBytes } from 'node:crypto';
import { PLAN_REVIEW_REMINDER_DAYS } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { withTransaction } from '../../db/connection.js';
import { emails } from '../../services/mailer.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { recordAudit } from '../audit/audit.service.js';
import { assertAttachable, purgeAbandonedUploads } from '../files/files.service.js';
import { membersWithPermission } from '../memberships/members.service.js';
import { School } from '../schools/school.model.js';
import { EmergencyPlan, EmergencyPlanVersion } from './plan.model.js';
import { planParagraphs } from './domain/emergency-guide.js';

/** Calendar date (YYYY-MM-DD) in a time zone. */
export function localDate(timeZone, at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const newPid = () => `p_${randomBytes(8).toString('hex').slice(0, 12)}`;

/** Deterministic JSON (sorted keys) so the same approved content always hashes the same. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** @param {any} v */
export function contentHashOf(v) {
  const plain = (x) => JSON.parse(JSON.stringify(x ?? null));
  return createHash('sha256')
    .update(
      canonical({
        content: plain(v.content),
        structured: plain(v.structured),
        approvingAuthority: plain(v.approvingAuthority),
        approvalDate: v.approvalDate,
        effectiveFrom: v.effectiveFrom,
        reviewDate: v.reviewDate,
      }),
    )
    .digest('hex');
}

/**
 * The approved plan as plain text, one paragraph per block, for the plan-grounded features in
 * `./domain` (guides, briefings, questions). Blank lines inside a paragraph are collapsed so that
 * paragraph boundaries survive `planParagraphs`.
 * @param {any} version
 */
export function approvedPlanText(version) {
  if (!['approved', 'expired'].includes(version.status))
    throw new Error('Only approved plan text can be used');
  return version.content.sections
    .flatMap((s) => [s.title, ...s.paragraphs.map((p) => p.text)])
    .map((t) =>
      String(t)
        .replace(/\n\s*\n/g, '\n')
        .trim(),
    )
    .join('\n\n');
}
export const approvedPlanParagraphs = (version) => planParagraphs(approvedPlanText(version));

/**
 * Keep paragraph ids that already exist in the version this draft continues from; give every other
 * paragraph a new one. Ids are unique within a version.
 */
function assignPids(content, knownPids) {
  const seen = new Set();
  return {
    sections: content.sections.map((s) => ({
      key: s.key,
      title: s.title,
      paragraphs: s.paragraphs.map((p) => {
        let pid = p.pid && knownPids.has(p.pid) && !seen.has(p.pid) ? p.pid : newPid();
        while (seen.has(pid)) pid = newPid();
        seen.add(pid);
        return { pid, text: p.text };
      }),
    })),
  };
}
const pidsOf = (v) => new Set((v?.content?.sections ?? []).flatMap((s) => s.paragraphs.map((p) => p.pid)));

// ---- Views --------------------------------------------------------------------------------------

/** Full version for clinical staff. */
export function versionView(v) {
  const plain = JSON.parse(JSON.stringify(v));
  return {
    id: String(v._id),
    planId: String(v.planId),
    studentId: String(v.studentId),
    versionNumber: v.versionNumber,
    status: v.status,
    content: plain.content,
    structured: plain.structured,
    changeSummary: v.changeSummary,
    sourceDocumentIds: (v.sourceDocumentIds ?? []).map(String),
    basedOnVersionId: v.basedOnVersionId ? String(v.basedOnVersionId) : null,
    submittedBy: v.submittedBy ? String(v.submittedBy) : null,
    submittedAt: v.submittedAt,
    approvingAuthority: plain.approvingAuthority,
    approvalDate: v.approvalDate,
    effectiveFrom: v.effectiveFrom,
    reviewDate: v.reviewDate,
    approvedBy: v.approvedBy ? String(v.approvedBy) : null,
    approvedAt: v.approvedAt,
    contentHash: v.contentHash,
    rejectedAt: v.rejectedAt,
    rejectionReason: v.rejectionReason,
    supersededAt: v.supersededAt,
    expiredAt: v.expiredAt,
    createdBy: v.createdBy ? String(v.createdBy) : null,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

/** What teachers and families see: the approved text and who approved it, nothing else. */
export function publishedVersionView(v) {
  const plain = JSON.parse(JSON.stringify(v));
  return {
    id: String(v._id),
    versionNumber: v.versionNumber,
    status: v.status,
    content: plain.content,
    structured: plain.structured,
    approvingAuthority: plain.approvingAuthority,
    approvalDate: v.approvalDate,
    effectiveFrom: v.effectiveFrom,
    reviewDate: v.reviewDate,
    contentHash: v.contentHash,
  };
}

const summaryOf = (v) => ({
  id: String(v._id),
  versionNumber: v.versionNumber,
  status: v.status,
  changeSummary: v.changeSummary,
  approvalDate: v.approvalDate,
  reviewDate: v.reviewDate,
  createdAt: v.createdAt,
  approvedAt: v.approvedAt,
  rejectedAt: v.rejectedAt,
});

async function findPlan(schoolId, studentId, session) {
  return EmergencyPlan.findOne({ schoolId, studentId }).session(session ?? null);
}

/**
 * @param {any} schoolId @param {any} studentId @param {'clinical'|'staff'|'family'} audience
 */
export async function getPlan(schoolId, studentId, audience) {
  const plan = await findPlan(schoolId, studentId);
  if (audience !== 'clinical') {
    // Only an approved version is ever shown outside clinical staff. An expired one stays visible,
    // clearly marked, because it is the last plan a clinician signed.
    if (!plan?.currentVersionId || !['approved', 'expired'].includes(plan.status))
      return { status: 'none', current: null };
    const current = await EmergencyPlanVersion.findOne({
      schoolId,
      _id: plan.currentVersionId,
      status: { $in: ['approved', 'expired'] },
    }).lean();
    return current
      ? { status: current.status, current: publishedVersionView(current) }
      : { status: 'none', current: null };
  }
  if (!plan)
    return { id: null, status: 'none', nextReviewDate: null, current: null, open: null, versions: [] };
  const versions = await EmergencyPlanVersion.find({ schoolId, planId: plan._id })
    .sort({ versionNumber: -1 })
    .lean();
  const current = versions.find((v) => String(v._id) === String(plan.currentVersionId)) ?? null;
  const open = versions.find((v) => v.status === 'draft' || v.status === 'submitted') ?? null;
  return {
    id: String(plan._id),
    status: plan.status,
    nextReviewDate: plan.nextReviewDate,
    current: current ? versionView(current) : null,
    open: open ? versionView(open) : null,
    versions: versions.map(summaryOf),
  };
}

export async function getVersion(schoolId, studentId, versionId) {
  const v = await EmergencyPlanVersion.findOne({ schoolId, studentId, _id: versionId }).lean();
  if (!v) throw errors.notFound('Plan version not found.');
  return versionView(v);
}

// ---- Lifecycle ----------------------------------------------------------------------------------

async function loadOpenVersion(schoolId, studentId, versionId, session) {
  const v = await EmergencyPlanVersion.findOne({ schoolId, studentId, _id: versionId }).session(
    session ?? null,
  );
  if (!v) throw errors.notFound('Plan version not found.');
  return v;
}

export async function createDraft({ schoolId, studentId, body, actorId, req }) {
  const sourceDocumentIds = await assertAttachable({
    schoolId,
    studentId,
    ids: body.sourceDocumentIds,
    path: 'sourceDocumentIds',
  });
  const v = await withTransaction(async (session) => {
    let plan = await findPlan(schoolId, studentId, session);
    if (!plan)
      [plan] = await EmergencyPlan.create([{ schoolId, studentId, createdBy: actorId, updatedBy: actorId }], {
        session,
      });
    const open = await EmergencyPlanVersion.exists({
      schoolId,
      planId: plan._id,
      status: { $in: ['draft', 'submitted'] },
    }).session(session);
    if (open)
      throw new ApiError(409, 'OPEN_VERSION_EXISTS', 'Finish or reject the version in progress first.');
    const base = plan.currentVersionId
      ? await EmergencyPlanVersion.findOne({ schoolId, _id: plan.currentVersionId }).session(session).lean()
      : null;
    plan.versionCount += 1;
    const [version] = await EmergencyPlanVersion.create(
      [
        {
          schoolId,
          studentId,
          planId: plan._id,
          versionNumber: plan.versionCount,
          content: assignPids(body.content, pidsOf(base)),
          structured: body.structured,
          changeSummary: body.changeSummary,
          sourceDocumentIds,
          basedOnVersionId: base?._id ?? null,
          createdBy: actorId,
          updatedBy: actorId,
        },
      ],
      { session },
    );
    plan.latestVersionId = version._id;
    if (plan.status === 'none') plan.status = 'draft';
    plan.updatedBy = actorId;
    await plan.save({ session });
    await recordAudit({
      action: 'plan.version_drafted',
      schoolId,
      actorId,
      entity: { type: 'EmergencyPlanVersion', id: version._id },
      metadata: { studentId: String(studentId), versionNumber: version.versionNumber },
      req,
      session,
    });
    return version;
  });
  return versionView(v);
}

export async function updateDraft({ schoolId, studentId, versionId, patch, actorId, req }) {
  const v = await loadOpenVersion(schoolId, studentId, versionId);
  if (v.status !== 'draft') throw new ApiError(409, 'VERSION_NOT_DRAFT', 'Only drafts can be edited.');
  if (patch.sourceDocumentIds)
    patch.sourceDocumentIds = await assertAttachable({
      schoolId,
      studentId,
      ids: patch.sourceDocumentIds,
      path: 'sourceDocumentIds',
    });
  if (patch.content) {
    const base = v.basedOnVersionId
      ? await EmergencyPlanVersion.findOne({ schoolId, _id: v.basedOnVersionId }).lean()
      : null;
    patch.content = assignPids(patch.content, new Set([...pidsOf(base), ...pidsOf(v)]));
  }
  v.set({ ...patch, updatedBy: actorId });
  const changes = Object.keys(patch);
  await v.save();
  await recordAudit({
    action: 'plan.version_updated',
    schoolId,
    actorId,
    entity: { type: 'EmergencyPlanVersion', id: v._id },
    changes,
    metadata: { studentId: String(studentId) },
    req,
  });
  return versionView(v);
}

export async function submitVersion({ schoolId, studentId, versionId, actorId, req }) {
  const v = await loadOpenVersion(schoolId, studentId, versionId);
  if (v.status !== 'draft') throw new ApiError(409, 'VERSION_NOT_DRAFT', 'Only drafts can be submitted.');
  v.set({ status: 'submitted', submittedBy: actorId, submittedAt: new Date(), updatedBy: actorId });
  await v.save();
  await recordAudit({
    action: 'plan.version_submitted',
    schoolId,
    actorId,
    entity: { type: 'EmergencyPlanVersion', id: v._id },
    metadata: { studentId: String(studentId) },
    req,
  });
  return versionView(v);
}

/** Approve a submitted version. The previous approved version is superseded in the same transaction. */
export async function approveVersion({ tenant, studentId, versionId, body, actorId, req }) {
  const schoolId = tenant.schoolId;
  const today = localDate(tenant.school.timezone);
  const issues = [];
  if (body.approvalDate > today)
    issues.push({
      location: 'body',
      path: 'approvalDate',
      message: 'The approval date cannot be in the future.',
    });
  if (body.reviewDate <= today)
    issues.push({ location: 'body', path: 'reviewDate', message: 'The review date must be in the future.' });
  if (issues.length) throw errors.validation(issues);
  const v = await withTransaction(async (session) => {
    const version = await loadOpenVersion(schoolId, studentId, versionId, session);
    if (version.status !== 'submitted')
      throw new ApiError(409, 'VERSION_NOT_SUBMITTED', 'Submit the draft for approval first.');
    const plan = await EmergencyPlan.findOne({ schoolId, _id: version.planId }).session(session);
    if (!plan) throw errors.notFound('Plan not found.');
    version.set({
      status: 'approved',
      approvingAuthority: body.approvingAuthority,
      approvalDate: body.approvalDate,
      effectiveFrom: body.effectiveFrom ?? body.approvalDate,
      reviewDate: body.reviewDate,
      approvedBy: actorId,
      approvedAt: new Date(),
      updatedBy: actorId,
    });
    version.set('contentHash', contentHashOf(version));
    if (plan.currentVersionId) {
      const previous = await EmergencyPlanVersion.findOne({ schoolId, _id: plan.currentVersionId }).session(
        session,
      );
      if (previous?.status === 'approved') {
        previous.set({ status: 'superseded', supersededAt: new Date(), updatedBy: actorId });
        await previous.save({ session });
      }
    }
    await version.save({ session });
    plan.set({
      currentVersionId: version._id,
      status: 'approved',
      nextReviewDate: body.reviewDate,
      reviewReminderSentFor: null,
      updatedBy: actorId,
    });
    await plan.save({ session });
    await recordAudit({
      action: 'plan.version_approved',
      schoolId,
      actorId,
      entity: { type: 'EmergencyPlanVersion', id: version._id },
      metadata: {
        studentId: String(studentId),
        versionNumber: version.versionNumber,
        contentHash: version.contentHash,
      },
      req,
      session,
    });
    return version;
  });
  return versionView(v);
}

export async function rejectVersion({ schoolId, studentId, versionId, reason, actorId, req }) {
  const v = await withTransaction(async (session) => {
    const version = await loadOpenVersion(schoolId, studentId, versionId, session);
    if (!['draft', 'submitted'].includes(version.status))
      throw new ApiError(409, 'VERSION_NOT_OPEN', 'Only versions in progress can be rejected.');
    version.set({
      status: 'rejected',
      rejectedBy: actorId,
      rejectedAt: new Date(),
      rejectionReason: reason,
      updatedBy: actorId,
    });
    await version.save({ session });
    const plan = await EmergencyPlan.findOne({ schoolId, _id: version.planId }).session(session);
    if (plan && plan.status === 'draft' && !plan.currentVersionId) {
      plan.set({ status: 'none', updatedBy: actorId });
      await plan.save({ session });
    }
    await recordAudit({
      action: 'plan.version_rejected',
      schoolId,
      actorId,
      entity: { type: 'EmergencyPlanVersion', id: version._id },
      metadata: { studentId: String(studentId) },
      req,
      session,
    });
    return version;
  });
  return versionView(v);
}

// ---- Maintenance (expiry and review reminders) -------------------------------------------------

/**
 * Expire approved versions whose review date has passed (school calendar), send one generic reminder per
 * school for plans due within the reminder window, and clean up abandoned uploads. Safe to run on every
 * instance: each step claims documents atomically or is idempotent.
 */
export async function runPlanMaintenance(now = new Date()) {
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } }).lean();
  let expired = 0;
  let reminded = 0;
  for (const school of schools) {
    const today = localDate(school.timezone, now);
    const due = await EmergencyPlanVersion.find({
      schoolId: school._id,
      status: 'approved',
      reviewDate: { $lt: today },
    });
    for (const v of due) {
      v.set({ status: 'expired', expiredAt: now });
      await v.save();
      const plan = await EmergencyPlan.findOne({ schoolId: school._id, _id: v.planId });
      if (plan && String(plan.currentVersionId) === String(v._id)) {
        plan.status = 'expired';
        await plan.save();
      }
      await recordAudit({
        action: 'plan.version_expired',
        schoolId: school._id,
        entity: { type: 'EmergencyPlanVersion', id: v._id },
        metadata: { studentId: String(v.studentId) },
      });
      expired += 1;
    }
    const horizon = addDays(today, PLAN_REVIEW_REMINDER_DAYS);
    const candidates = await EmergencyPlan.find({
      schoolId: school._id,
      status: { $in: ['approved', 'expired'] },
      nextReviewDate: { $ne: null, $lte: horizon },
    }).lean();
    let dueCount = 0;
    let expiredCount = 0;
    for (const p of candidates) {
      // Claim atomically: only the instance that flips the marker counts this plan.
      const claimed = await EmergencyPlan.findOneAndUpdate(
        { schoolId: school._id, _id: p._id, reviewReminderSentFor: { $ne: p.nextReviewDate } },
        { $set: { reviewReminderSentFor: p.nextReviewDate } },
      );
      if (!claimed) continue;
      if (p.nextReviewDate < today) expiredCount += 1;
      else dueCount += 1;
    }
    if (dueCount + expiredCount > 0) {
      const url = `${env().WEB_APP_URL}/s/${school._id}/plans`;
      const reviewers = await membersWithPermission(school._id, 'plan.approve');
      for (const r of reviewers)
        await emails.plansDueForReview(r.email, school.name, dueCount, expiredCount, url);
      reminded += dueCount + expiredCount;
    }
  }
  const purgedUploads = await purgeAbandonedUploads(now);
  return { expired, reminded, purgedUploads };
}

/** Hourly in-process schedule (disabled in tests; see PLAN_JOBS_ENABLED). */
export function schedulePlanMaintenance() {
  const run = () =>
    runPlanMaintenance()
      .then((r) => {
        if (r.expired || r.reminded || r.purgedUploads) logger.info(r, 'Plan maintenance');
      })
      .catch((err) => logger.error({ err: { message: err.message } }, 'Plan maintenance failed'));
  const first = setTimeout(run, 30_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Plans needing attention for the nurse dashboard: drafts, submitted, due soon or expired. */
export async function planWorklist(tenant) {
  const schoolId = tenant.schoolId;
  const today = localDate(tenant.school.timezone);
  const horizon = addDays(today, PLAN_REVIEW_REMINDER_DAYS);
  const [open, dueOrExpired] = await Promise.all([
    EmergencyPlanVersion.find({ schoolId, status: { $in: ['draft', 'submitted'] } })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean(),
    EmergencyPlan.find({
      schoolId,
      $or: [{ status: 'expired' }, { status: 'approved', nextReviewDate: { $lte: horizon } }],
    })
      .sort({ nextReviewDate: 1 })
      .limit(200)
      .lean(),
  ]);
  return { today, open, dueOrExpired };
}
