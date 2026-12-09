// @ts-check
import { TASK_OPEN_STATUSES, TASK_TRANSITIONS } from '@allergy-school/shared';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { recordAudit } from '../audit/audit.service.js';
import { dayIn } from '../analytics/activity.service.js';
import { ActivityInsight } from '../analytics/analytics.models.js';
import { FileAsset } from '../files/file-asset.model.js';
import { Incident } from '../incidents/incident.models.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { School } from '../schools/school.model.js';
import { Department } from '../structure/structure.models.js';
import { User } from '../users/user.model.js';
import { OperationalTask, TaskAnalysis, TaskComment, TaskHistory, TaskReminder } from './task.models.js';

/**
 * Operational tasks: one owner, a due date, a priority and a status that moves only along
 * TASK_TRANSITIONS. Every change is written to the append-only TaskHistory. Managers
 * (`task.manage`) see and edit every task; everyone else (`task.update_own`) sees only the tasks
 * they own and can move, comment on and attach files to them. AI analyses (in task-analysis.service)
 * only read tasks.
 */

const id = (v) => (v ? String(v) : null);
const MAX_ATTACHMENTS = 10;
export const nameOf = (u) => [u?.name?.first, u?.name?.last].filter(Boolean).join(' ') || 'Member';

const canManage = (tenant) => tenant.permissions.has('task.manage');
const today = (school) => dayIn(school.timezone);
const link = (schoolId, taskId) => `/s/${schoolId}/tasks/${taskId}`;

async function namesFor(userIds) {
  const users = await User.find({ _id: { $in: [...new Set(userIds.filter(Boolean).map(String))] } })
    .select('name')
    .lean();
  return new Map(users.map((u) => [String(u._id), nameOf(u)]));
}

/** @param {any} t @param {Map<string,string>} names @param {any} tenant @param {any} userId */
function taskView(t, names, tenant, userId) {
  const open = TASK_OPEN_STATUSES.includes(t.status);
  const isOwner = String(t.ownerId) === String(userId);
  return {
    id: String(t._id),
    title: t.title,
    description: t.description,
    source: { kind: t.source?.kind ?? 'manual', refId: id(t.source?.refId) },
    owner: { id: String(t.ownerId), name: names.get(String(t.ownerId)) ?? 'Member' },
    departmentId: id(t.departmentId),
    priority: t.priority,
    dueDate: t.dueDate,
    status: t.status,
    overdue: open && t.dueDate < today(tenant.school),
    blockedReason: t.blockedReason,
    completionNotes: t.completionNotes,
    cancelledReason: t.cancelledReason,
    completedAt: t.completedAt,
    commentCount: t.commentCount ?? 0,
    attachmentCount: (t.attachmentFileIds ?? []).length,
    createdBy: { id: id(t.createdBy), name: names.get(String(t.createdBy)) ?? null },
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    can: {
      edit: canManage(tenant) && open,
      changeStatus: open && (canManage(tenant) || isOwner),
      nextStatuses: open && (canManage(tenant) || isOwner) ? TASK_TRANSITIONS[t.status] : [],
      comment: canManage(tenant) || isOwner,
    },
  };
}

/** Managers may load any task; others only their own. Anything else is 404. */
async function loadTask(tenant, userId, taskId) {
  const filter = { schoolId: tenant.schoolId, _id: taskId };
  if (!canManage(tenant)) Object.assign(filter, { ownerId: userId });
  const t = await OperationalTask.findOne(filter);
  if (!t) throw errors.notFound('Task not found.');
  return t;
}

async function history(tenant, t, actorId, entry, session) {
  await TaskHistory.create([{ schoolId: tenant.schoolId, taskId: t._id, actorId, ...entry }], { session });
}

/** An owner must be an active staff member who can work on tasks. */
async function assertOwner(tenant, ownerId) {
  const members = await activeMembersResolved(tenant.schoolId);
  const m = members.find((x) => String(x.user._id) === String(ownerId));
  if (!m || !(m.permissions.has('task.update_own') || m.permissions.has('task.manage')))
    throw errors.validation([
      { location: 'body', path: 'ownerId', message: 'Choose an active staff member of this school.' },
    ]);
}

async function assertDepartment(tenant, departmentId) {
  if (!departmentId) return;
  const d = await Department.findOne({ schoolId: tenant.schoolId, _id: departmentId }).lean();
  if (!d)
    throw errors.validation([{ location: 'body', path: 'departmentId', message: 'Department not found.' }]);
}

/** Where a task came from must exist in this school (a signed incident, an insight, an analysis). */
async function assertSource(tenant, source) {
  if (source.kind === 'manual') return null;
  const bad = (message) => errors.validation([{ location: 'body', path: 'source.refId', message }]);
  if (source.kind === 'incident') {
    const inc = await Incident.findOne({ schoolId: tenant.schoolId, _id: source.refId }).lean();
    if (!inc) throw bad('Incident not found.');
    if (inc.status !== 'signed') throw bad('Create follow-up tasks once the incident report is signed.');
    return inc;
  }
  if (source.kind === 'activity_insight') {
    const insight = await ActivityInsight.findOne({ schoolId: tenant.schoolId, _id: source.refId }).lean();
    if (!insight) throw bad('Insight not found.');
    return insight;
  }
  const kind = source.kind === 'blocker_analysis' ? 'blockers' : 'priorities';
  const a = await TaskAnalysis.findOne({ schoolId: tenant.schoolId, _id: source.refId, kind }).lean();
  if (!a?.result) throw bad('Analysis not found.');
  return a;
}

export async function listTasks(tenant, userId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  if (!canManage(tenant)) filter.ownerId = userId;
  else if (q.ownerId) filter.ownerId = q.ownerId === 'me' ? userId : q.ownerId;
  if (q.status === 'active') filter.status = { $in: TASK_OPEN_STATUSES };
  else if (q.status === 'overdue') {
    filter.status = { $in: TASK_OPEN_STATUSES };
    filter.dueDate = { $lt: today(tenant.school) };
  } else if (q.status) filter.status = q.status;
  if (q.priority) filter.priority = q.priority;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.sourceKind) filter['source.kind'] = q.sourceKind;
  if (q.q) {
    const escaped = q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // eslint-disable-next-line security/detect-non-literal-regexp -- escaped above
    filter.title = { $regex: new RegExp(escaped, 'i') };
  }
  const [items, total] = await Promise.all([
    OperationalTask.find(filter)
      .sort({ dueDate: 1, _id: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    OperationalTask.countDocuments(filter),
  ]);
  const names = await namesFor(items.flatMap((t) => [t.ownerId, t.createdBy]));
  return { items: items.map((t) => taskView(t, names, tenant, userId)), total };
}

export async function getTask(tenant, userId, taskId) {
  const t = await loadTask(tenant, userId, taskId);
  const files = await FileAsset.find({
    schoolId: tenant.schoolId,
    _id: { $in: t.attachmentFileIds },
    status: 'ready',
  }).lean();
  const names = await namesFor([t.ownerId, t.createdBy, ...files.map((f) => f.ownerId)]);
  return {
    ...taskView(t, names, tenant, userId),
    attachments: files.map((f) => ({
      id: String(f._id),
      filename: f.filename,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      uploadedBy: names.get(String(f.ownerId)) ?? 'Member',
      createdAt: f.createdAt,
    })),
  };
}

export async function createTask({ tenant, userId, body, req }) {
  await assertOwner(tenant, body.ownerId);
  await assertDepartment(tenant, body.departmentId);
  await assertSource(tenant, body.source);
  const t = await OperationalTask.create({
    schoolId: tenant.schoolId,
    title: body.title,
    description: body.description,
    source: body.source,
    ownerId: body.ownerId,
    departmentId: body.departmentId,
    priority: body.priority,
    dueDate: body.dueDate,
    createdBy: userId,
    updatedBy: userId,
  });
  await history(tenant, t, userId, { action: 'created', to: 'open' });
  if (body.source.kind === 'activity_insight') {
    // Turning a suggestion into a task is a person acting on the insight: it counts as reviewed.
    await ActivityInsight.updateOne(
      { schoolId: tenant.schoolId, _id: body.source.refId },
      { $addToSet: { convertedTaskIds: t._id } },
    );
    await ActivityInsight.updateOne(
      { schoolId: tenant.schoolId, _id: body.source.refId, reviewedAt: null },
      { $set: { reviewedAt: new Date(), reviewedBy: userId } },
    );
  }
  await recordAudit({
    action: 'task.create',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'OperationalTask', id: t._id },
    metadata: { sourceKind: body.source.kind, priority: body.priority },
    req,
  });
  if (String(body.ownerId) !== String(userId)) {
    notifyLater(() =>
      notify({
        schoolId: tenant.schoolId,
        userIds: [body.ownerId],
        type: 'task_assigned',
        link: link(tenant.schoolId, t._id),
        entity: { type: 'OperationalTask', id: t._id },
      }),
    );
  }
  return getTask(tenant, userId, t._id);
}

const EDITABLE = ['title', 'description', 'ownerId', 'departmentId', 'priority', 'dueDate'];

export async function updateTask({ tenant, userId, taskId, body, req }) {
  const t = await loadTask(tenant, userId, taskId);
  if (!TASK_OPEN_STATUSES.includes(t.status))
    throw errors.conflict('Completed or cancelled tasks cannot be edited.', 'TASK_CLOSED');
  if (body.ownerId) await assertOwner(tenant, body.ownerId);
  if (body.departmentId) await assertDepartment(tenant, body.departmentId);
  const changes = EDITABLE.filter(
    (f) => body[f] !== undefined && String(body[f] ?? '') !== String(t[f] ?? ''),
  );
  if (!changes.length) return getTask(tenant, userId, taskId);
  const before = Object.fromEntries(changes.map((f) => [f, t[f]]));
  for (const f of changes) t.set(f, body[f]);
  t.updatedBy = userId;
  await t.save();
  for (const f of changes) {
    const freeText = f === 'description';
    await history(tenant, t, userId, {
      action: f === 'ownerId' ? 'reassigned' : 'updated',
      field: f,
      // Long text is not copied into history; the change itself is recorded.
      from: freeText ? null : id(before[f]),
      to: freeText ? null : id(body[f]),
    });
  }
  await recordAudit({
    action: 'task.update',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'OperationalTask', id: t._id },
    changes,
    req,
  });
  if (changes.includes('ownerId') && String(body.ownerId) !== String(userId)) {
    notifyLater(() =>
      notify({
        schoolId: tenant.schoolId,
        userIds: [body.ownerId],
        type: 'task_assigned',
        link: link(tenant.schoolId, t._id),
        entity: { type: 'OperationalTask', id: t._id },
      }),
    );
  }
  return getTask(tenant, userId, taskId);
}

/**
 * Move a task along the state machine. The update is conditional on the status we read, so two
 * people changing it at once cannot both succeed.
 */
export async function changeStatus({ tenant, userId, taskId, body, req }) {
  const t = await loadTask(tenant, userId, taskId);
  const from = t.status;
  const to = body.status;
  if (!(TASK_TRANSITIONS[from] ?? []).includes(to))
    throw errors.conflict(
      `A ${from.replace('_', ' ')} task cannot move to ${to.replace('_', ' ')}.`,
      'TASK_TRANSITION_INVALID',
    );
  /** @type {Record<string, any>} */
  const set = { status: to, updatedBy: userId };
  if (to === 'blocked') set.blockedReason = body.note;
  if (from === 'blocked') set.blockedReason = '';
  if (to === 'completed') {
    set.completionNotes = body.note;
    set.completedAt = new Date();
  }
  if (to === 'cancelled') set.cancelledReason = body.note;
  const updated = await OperationalTask.findOneAndUpdate(
    { schoolId: tenant.schoolId, _id: t._id, status: from },
    { $set: set },
    { returnDocument: 'after' },
  );
  if (!updated) throw errors.conflict('This task changed. Reload and try again.', 'TASK_CHANGED');
  await history(tenant, t, userId, { action: 'status_changed', from, to, note: body.note });
  await recordAudit({
    action: 'task.status_changed',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'OperationalTask', id: t._id },
    metadata: { from, to },
    req,
  });
  if (to === 'blocked') {
    notifyLater(async () => {
      const members = await activeMembersResolved(tenant.schoolId);
      const managers = members
        .filter((m) => m.permissions.has('task.manage') && String(m.user._id) !== String(userId))
        .map((m) => m.user._id);
      if (managers.length)
        await notify({
          schoolId: tenant.schoolId,
          userIds: managers,
          type: 'task_blocked',
          link: link(tenant.schoolId, t._id),
          entity: { type: 'OperationalTask', id: t._id },
        });
    });
  }
  return getTask(tenant, userId, taskId);
}

export async function addComment({ tenant, userId, taskId, body, req }) {
  const t = await loadTask(tenant, userId, taskId);
  const c = await TaskComment.create({
    schoolId: tenant.schoolId,
    taskId: t._id,
    authorId: userId,
    body: body.body,
  });
  await OperationalTask.updateOne({ schoolId: tenant.schoolId, _id: t._id }, { $inc: { commentCount: 1 } });
  await history(tenant, t, userId, { action: 'commented' });
  await recordAudit({
    action: 'task.comment',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'OperationalTask', id: t._id },
    req,
  });
  const names = await namesFor([userId]);
  return {
    id: String(c._id),
    body: c.body,
    author: { id: String(userId), name: names.get(String(userId)) },
    createdAt: c.createdAt,
  };
}

export async function listComments(tenant, userId, taskId) {
  const t = await loadTask(tenant, userId, taskId);
  const items = await TaskComment.find({ schoolId: tenant.schoolId, taskId: t._id })
    .sort({ createdAt: 1 })
    .lean();
  const names = await namesFor(items.map((c) => c.authorId));
  return items.map((c) => ({
    id: String(c._id),
    body: c.body,
    author: { id: String(c.authorId), name: names.get(String(c.authorId)) ?? 'Member' },
    createdAt: c.createdAt,
  }));
}

export async function listHistory(tenant, userId, taskId) {
  const t = await loadTask(tenant, userId, taskId);
  const items = await TaskHistory.find({ schoolId: tenant.schoolId, taskId: t._id })
    .sort({ at: 1, _id: 1 })
    .lean();
  const ownerIds = items.filter((h) => h.field === 'ownerId').flatMap((h) => [h.from, h.to]);
  const names = await namesFor([...items.map((h) => h.actorId), ...ownerIds]);
  return items.map((h) => ({
    id: String(h._id),
    action: h.action,
    field: h.field,
    from: h.field === 'ownerId' ? (names.get(String(h.from)) ?? null) : h.from,
    to: h.field === 'ownerId' ? (names.get(String(h.to)) ?? null) : h.to,
    note: h.note,
    actor: { id: id(h.actorId), name: names.get(String(h.actorId)) ?? 'System' },
    at: h.at,
  }));
}

/** Attach a finished `task_attachment` upload made by the caller. */
export async function addAttachment({ tenant, userId, taskId, body, req }) {
  const t = await loadTask(tenant, userId, taskId);
  if (t.attachmentFileIds.length >= MAX_ATTACHMENTS)
    throw errors.conflict(`A task can have up to ${MAX_ATTACHMENTS} files.`, 'TASK_ATTACHMENT_LIMIT');
  const f = await FileAsset.findOne({
    schoolId: tenant.schoolId,
    _id: body.fileId,
    ownerId: userId,
    purpose: 'task_attachment',
    status: 'ready',
  }).lean();
  if (!f)
    throw errors.validation([
      { location: 'body', path: 'fileId', message: 'Attach a finished upload of your own.' },
    ]);
  const inUse = await OperationalTask.exists({ schoolId: tenant.schoolId, attachmentFileIds: f._id });
  if (inUse) throw errors.conflict('This file is already attached to a task.', 'FILE_IN_USE');
  await OperationalTask.updateOne(
    { schoolId: tenant.schoolId, _id: t._id },
    { $addToSet: { attachmentFileIds: f._id }, $set: { updatedBy: userId } },
  );
  await history(tenant, t, userId, { action: 'attachment_added', to: f.filename });
  await recordAudit({
    action: 'task.attachment',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'OperationalTask', id: t._id },
    metadata: { fileId: String(f._id) },
    req,
  });
  return getTask(tenant, userId, taskId);
}

/** Used by the files module: may this person open a task attachment? */
export async function canReadTaskFile(tenant, userId, fileId) {
  const filter = { schoolId: tenant.schoolId, attachmentFileIds: fileId };
  if (!canManage(tenant)) Object.assign(filter, { ownerId: userId });
  return Boolean(await OperationalTask.exists(filter));
}

/** People a task can be assigned to. */
export async function assignableMembers(tenant) {
  const members = await activeMembersResolved(tenant.schoolId);
  return members
    .filter((m) => m.permissions.has('task.update_own') || m.permissions.has('task.manage'))
    .map((m) => ({ userId: String(m.user._id), name: nameOf(m.user), roles: m.membership.roles }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Remind each owner once per task and due date when an open task passes its due date. The reminder is
 * claimed through a unique index first, so several instances or repeated runs send it once.
 */
export async function runTaskMaintenance(now = new Date()) {
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } }).lean();
  let reminded = 0;
  for (const school of schools) {
    const overdue = await OperationalTask.find({
      schoolId: school._id,
      status: { $in: TASK_OPEN_STATUSES },
      dueDate: { $lt: dayIn(school.timezone, now) },
    }).lean();
    for (const t of overdue) {
      try {
        await TaskReminder.create({ schoolId: school._id, taskId: t._id, dueDate: t.dueDate });
      } catch (err) {
        if (/** @type {any} */ (err)?.code === 11000) continue;
        throw err;
      }
      await notify({
        schoolId: school._id,
        userIds: [t.ownerId],
        type: 'task_overdue',
        link: link(school._id, t._id),
        entity: { type: 'OperationalTask', id: t._id },
      });
      reminded += 1;
    }
  }
  return { reminded };
}

export function scheduleTaskMaintenance() {
  const run = () =>
    runTaskMaintenance()
      .then((r) => {
        if (r.reminded) logger.info(r, 'Task reminders');
      })
      .catch((err) => logger.error({ err: { message: err.message } }, 'Task maintenance failed'));
  const first = setTimeout(run, 60_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
