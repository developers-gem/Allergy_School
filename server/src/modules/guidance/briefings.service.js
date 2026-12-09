// @ts-check
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as briefingPrompt from '../ai/prompts/role-briefing.js';
import { validateRoleBriefingByPid } from '../emergency-plans/domain/role-briefing.js';
import { currentApprovedVersion } from '../emergency-plans/plan-source.js';
import { EmergencyPlanVersion } from '../emergency-plans/plan.model.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { canAccessStudent, studentScopeFilter } from '../students/students.policy.js';
import { Student } from '../students/student.model.js';
import { User } from '../users/user.model.js';
import {
  loadPlanFor,
  nameOf,
  paragraphsOf,
  studentName,
  studentsById,
  tokenisedParagraphs,
} from './common.js';
import { StaffBriefing } from './guidance.models.js';

/**
 * Role-specific staff briefings. Every paragraph of a child's APPROVED plan is labelled with how it
 * relates to one role (AI may suggest the labels; it never rewrites text). A nurse (`briefing.approve`)
 * reviews and approves the labels, then distributes the briefing to chosen staff, who read and
 * acknowledge it. With AI off every paragraph starts as "Role assignment unclear" and the nurse labels it.
 */

const UNCLEAR = 'Role assignment unclear';
const canGenerate = (tenant) => tenant.permissions.has('briefing.generate');
const canApprove = (tenant) => tenant.permissions.has('briefing.approve');
const link = (schoolId, briefingId) => `/s/${schoolId}/briefings/${briefingId}`;

function labelled(paragraphs, version) {
  const text = new Map(paragraphsOf(version).map((p) => [p.pid, p.text]));
  return paragraphs.map((p) => ({ pid: p.pid, focus: p.focus, text: text.get(p.pid) ?? '' }));
}

const isRecipient = (b, userId) => b.recipients.some((r) => String(r.userId) === String(userId));

/**
 * Managers (generate or approve) see briefings for students in their scope; recipients see the
 * distributed briefings sent to them, even for a child outside their usual scope (the nurse chose to
 * share it with them).
 */
async function loadBriefing(tenant, userId, briefingId) {
  const b = await StaffBriefing.findOne({ schoolId: tenant.schoolId, _id: briefingId });
  if (!b) throw errors.notFound('Briefing not found.');
  if (b.status === 'distributed' && isRecipient(b, userId)) return { b, manager: false };
  if (canGenerate(tenant) || canApprove(tenant)) {
    const student = await Student.findOne({ schoolId: tenant.schoolId, _id: b.studentId }).lean();
    if (student && canAccessStudent(tenant, student)) return { b, manager: true };
  }
  throw errors.notFound('Briefing not found.');
}

async function briefingView(tenant, userId, b, manager) {
  const [student, version, current] = await Promise.all([
    Student.findOne({ schoolId: tenant.schoolId, _id: b.studentId }).lean(),
    EmergencyPlanVersion.findOne({ schoolId: tenant.schoolId, _id: b.planVersionId }).lean(),
    currentApprovedVersion(tenant.schoolId, b.studentId),
  ]);
  const mine = b.recipients.find((r) => String(r.userId) === String(userId));
  const view = {
    id: String(b._id),
    student: { id: String(b.studentId), name: studentName(student) },
    targetRole: b.targetRole,
    status: b.status,
    planVersionNumber: version?.versionNumber ?? null,
    planChanged: Boolean(current && String(current._id) !== String(b.planVersionId)),
    paragraphs: labelled(b.paragraphs, version),
    approvedAt: b.approvedAt,
    deliveredAt: mine?.deliveredAt ?? null,
    acknowledgedAt: mine?.acknowledgedAt ?? null,
    createdAt: b.createdAt,
    can: {
      edit: manager && b.status === 'draft' && canGenerate(tenant),
      approve: manager && b.status === 'draft' && canApprove(tenant),
      distribute: manager && ['nurse_approved', 'distributed'].includes(b.status) && canApprove(tenant),
      acknowledge: Boolean(mine && !mine.acknowledgedAt && b.status === 'distributed'),
    },
  };
  if (!manager) return view;
  const people = await User.find({
    _id: { $in: [b.approvedBy, ...b.recipients.map((r) => r.userId)].filter(Boolean) },
  })
    .select('name')
    .lean();
  const names = new Map(people.map((u) => [String(u._id), nameOf(u)]));
  return {
    ...view,
    ai: b.ai ? { paragraphs: labelled(b.ai.paragraphs, version) } : null,
    aiRun: aiRunView(b.aiRun),
    approvedBy: b.approvedBy ? (names.get(String(b.approvedBy)) ?? null) : null,
    recipients: b.recipients.map((r) => ({
      userId: String(r.userId),
      name: names.get(String(r.userId)) ?? 'Member',
      deliveredAt: r.deliveredAt,
      acknowledgedAt: r.acknowledgedAt,
    })),
  };
}

export async function getBriefing(tenant, userId, briefingId) {
  const { b, manager } = await loadBriefing(tenant, userId, briefingId);
  return briefingView(tenant, userId, b, manager);
}

/** Briefings for managers (by student scope), or the caller's inbox. */
export async function listBriefings(tenant, userId, q, { inbox = false } = {}) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  if (inbox) {
    filter.status = 'distributed';
    filter['recipients.userId'] = userId;
  } else {
    const scope = studentScopeFilter(tenant);
    if (Object.keys(scope).length) {
      const rows = await Student.find({ schoolId: tenant.schoolId, ...scope })
        .select('_id')
        .lean();
      filter.studentId = { $in: rows.map((s) => s._id) };
    }
    if (q.status) filter.status = q.status;
    else filter.status = { $ne: 'archived' };
  }
  if (q.studentId)
    filter.studentId = filter.studentId
      ? { $in: filter.studentId.$in.filter((s) => String(s) === q.studentId) }
      : q.studentId;
  const [items, total] = await Promise.all([
    StaffBriefing.find(filter)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    StaffBriefing.countDocuments(filter),
  ]);
  const students = await studentsById(
    tenant.schoolId,
    items.map((b) => b.studentId),
  );
  return {
    items: items.map((b) => {
      const mine = b.recipients.find((r) => String(r.userId) === String(userId));
      return {
        id: String(b._id),
        student: { id: String(b.studentId), name: studentName(students.get(String(b.studentId))) },
        targetRole: b.targetRole,
        status: b.status,
        recipientCount: b.recipients.length,
        acknowledgedCount: b.recipients.filter((r) => r.acknowledgedAt).length,
        deliveredAt: mine?.deliveredAt ?? null,
        acknowledgedAt: mine?.acknowledgedAt ?? null,
        updatedAt: b.updatedAt,
      };
    }),
    total,
  };
}

export async function createBriefing({ tenant, userId, body, req }) {
  const { student, version, paragraphs } = await loadPlanFor(tenant, body.studentId);
  let labels = paragraphs.map((p) => ({ pid: p.pid, focus: UNCLEAR }));
  let ai = null;
  let aiRun = null;
  let aiStatus = 'not_requested';
  if (body.useAi) {
    const { paragraphs: safe } = tokenisedParagraphs(student, version, paragraphs);
    const result = await runAi({
      prompt: briefingPrompt,
      school: tenant.school,
      actorId: userId,
      ctx: { paragraphs: safe, role: body.targetRole },
      meta: { paragraphs: safe, role: body.targetRole },
      subject: { type: 'StaffBriefing', id: null },
    });
    aiRun = result.aiRun;
    aiStatus = result.status;
    if (result.status === 'succeeded') {
      const out = validateRoleBriefingByPid(
        paragraphs.map((p) => ({ id: p.pid, text: p.text })),
        result.output,
      );
      labels = out.map((p) => ({ pid: p.id, focus: p.focus }));
      ai = { paragraphs: labels };
    }
  }
  const b = await StaffBriefing.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    planVersionId: version._id,
    targetRole: body.targetRole,
    paragraphs: labels,
    ai,
    aiRun,
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: 'briefing.create',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffBriefing', id: b._id },
    metadata: { targetRole: body.targetRole, aiStatus, errorCode: aiRun?.errorCode ?? null },
    req,
  });
  return {
    aiStatus,
    aiErrorCode: aiRun?.errorCode ?? null,
    briefing: await getBriefing(tenant, userId, b._id),
  };
}

async function assertCurrentPlan(tenant, b) {
  const version = await currentApprovedVersion(tenant.schoolId, b.studentId);
  if (!version || String(version._id) !== String(b.planVersionId))
    throw errors.conflict(
      'The plan changed since this briefing was started. Start a new briefing.',
      'PLAN_CHANGED',
    );
  return version;
}

/** Edit the labels of a draft. Every paragraph must be labelled exactly once. */
export async function saveLabels({ tenant, userId, briefingId, body, req }) {
  const { b, manager } = await loadBriefing(tenant, userId, briefingId);
  if (!manager || !canGenerate(tenant)) throw errors.forbidden();
  if (b.status !== 'draft')
    throw errors.conflict('Only a draft briefing can be edited.', 'BRIEFING_NOT_DRAFT');
  const version = await assertCurrentPlan(tenant, b);
  let out;
  try {
    out = validateRoleBriefingByPid(
      paragraphsOf(version).map((p) => ({ id: p.pid, text: p.text })),
      body,
    );
  } catch {
    throw errors.validation([
      { location: 'body', path: 'paragraphs', message: 'Label every plan paragraph exactly once.' },
    ]);
  }
  b.paragraphs = out.map((p) => ({ pid: p.id, focus: p.focus }));
  b.updatedBy = userId;
  await b.save();
  await recordAudit({
    action: 'briefing.edit',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffBriefing', id: b._id },
    req,
  });
  return getBriefing(tenant, userId, b._id);
}

export async function approveBriefing({ tenant, userId, briefingId, req }) {
  const { b, manager } = await loadBriefing(tenant, userId, briefingId);
  if (!manager) throw errors.forbidden();
  if (b.status !== 'draft')
    throw errors.conflict('Only a draft briefing can be approved.', 'BRIEFING_NOT_DRAFT');
  await assertCurrentPlan(tenant, b);
  b.set({ status: 'nurse_approved', approvedBy: userId, approvedAt: new Date(), updatedBy: userId });
  await b.save();
  await recordAudit({
    action: 'briefing.approve',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffBriefing', id: b._id },
    req,
  });
  return getBriefing(tenant, userId, b._id);
}

/** Staff a briefing can go to: active staff members who receive briefings. */
export async function briefingRecipients(tenant) {
  const members = await activeMembersResolved(tenant.schoolId);
  return members
    .filter((m) => m.permissions.has('briefing.receive'))
    .map((m) => ({
      userId: String(m.user._id),
      name: nameOf(m.user),
      roles: m.membership.roles,
      title: m.membership.title ?? '',
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function distributeBriefing({ tenant, userId, briefingId, body, req }) {
  const { b, manager } = await loadBriefing(tenant, userId, briefingId);
  if (!manager) throw errors.forbidden();
  if (!['nurse_approved', 'distributed'].includes(b.status))
    throw errors.conflict('Approve the briefing before sending it.', 'BRIEFING_NOT_APPROVED');
  await assertCurrentPlan(tenant, b);
  const eligible = new Set((await briefingRecipients(tenant)).map((r) => r.userId));
  const bad = body.userIds.filter((u) => !eligible.has(u));
  if (bad.length)
    throw errors.validation([
      { location: 'body', path: 'userIds', message: 'Choose active staff members of this school.' },
    ]);
  const already = new Set(b.recipients.map((r) => String(r.userId)));
  const added = body.userIds.filter((u) => !already.has(u));
  const now = new Date();
  for (const u of added) b.recipients.push({ userId: u, deliveredAt: now, acknowledgedAt: null });
  b.status = 'distributed';
  b.updatedBy = userId;
  await b.save();
  await recordAudit({
    action: 'briefing.distribute',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'StaffBriefing', id: b._id },
    metadata: { recipientCount: added.length },
    req,
  });
  if (added.length)
    notifyLater(() =>
      notify({
        schoolId: tenant.schoolId,
        userIds: added,
        type: 'briefing_distributed',
        link: link(tenant.schoolId, b._id),
        entity: { type: 'StaffBriefing', id: b._id },
      }),
    );
  return getBriefing(tenant, userId, b._id);
}

export async function acknowledgeBriefing({ tenant, userId, briefingId, req }) {
  const { b } = await loadBriefing(tenant, userId, briefingId);
  if (b.status !== 'distributed' || !isRecipient(b, userId))
    throw errors.conflict('This briefing was not sent to you.', 'NOT_A_RECIPIENT');
  const res = await StaffBriefing.updateOne(
    {
      schoolId: tenant.schoolId,
      _id: b._id,
      recipients: { $elemMatch: { userId, acknowledgedAt: null } },
    },
    { $set: { 'recipients.$.acknowledgedAt': new Date() } },
  );
  if (res.modifiedCount)
    await recordAudit({
      action: 'briefing.acknowledge',
      schoolId: tenant.schoolId,
      actorId: userId,
      entity: { type: 'StaffBriefing', id: b._id },
      req,
    });
  return getBriefing(tenant, userId, b._id);
}
