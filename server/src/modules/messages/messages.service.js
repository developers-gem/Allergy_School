// @ts-check
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { emitActivity } from '../analytics/activity.service.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { markEntityRead, notify, notifyLater } from '../notifications/notifications.service.js';
import { publish } from '../realtime/bus.js';
import { StudentGuardian } from '../students/student-guardian.model.js';
import { Student } from '../students/student.model.js';
import { canAccessStudent } from '../students/students.policy.js';
import { User } from '../users/user.model.js';
import { Message, MessageThread } from './message.models.js';

/**
 * Messaging rules (service-level; routes only require school.read):
 * - Families (guardian role + link to the student) see family threads about their linked children.
 * - Staff with message.family who can see the student see that student's family threads.
 * - Staff threads are visible to their participants only, and only while they can still see the student.
 * Anything else is a 404.
 */

const isFamily = (tenant) =>
  tenant.membership.roles.includes('guardian') && tenant.membership.roles.length === 1;
const notFound = () => errors.notFound('Conversation not found.');
const ids = (list) => list.map(String);

async function familyLink(tenant, userId, studentId) {
  return StudentGuardian.findOne({ schoolId: tenant.schoolId, studentId, userId }).lean();
}

async function staffCanSee(tenant, studentId) {
  const s = await Student.findOne({ schoolId: tenant.schoolId, _id: studentId }).lean();
  return s && canAccessStudent(tenant, s) ? s : null;
}

/** May the caller read this thread? Returns the caller's side or throws 404. */
async function access(tenant, userId, thread) {
  if (isFamily(tenant)) {
    if (thread.kind !== 'family_school') throw notFound();
    if (!(await familyLink(tenant, userId, thread.studentId))) throw notFound();
    return 'family';
  }
  if (!(await staffCanSee(tenant, thread.studentId))) throw notFound();
  if (thread.kind === 'family_school') {
    if (!tenant.permissions.has('message.family')) throw notFound();
    return 'school';
  }
  if (!ids(thread.participantUserIds).includes(String(userId))) throw notFound();
  return 'school';
}

/** Staff who may take part in a student's conversations: message.family holders who can see the student. */
async function schoolSideFor(schoolId, student, permission = 'message.family') {
  const members = await activeMembersResolved(schoolId);
  return members.filter(
    (m) =>
      !m.membership.roles.includes('guardian') &&
      m.permissions.has(permission) &&
      canAccessStudent({ permissions: m.permissions, membership: m.membership }, student),
  );
}

async function guardiansOf(schoolId, studentId) {
  const links = await StudentGuardian.find({ schoolId, studentId }).lean();
  return links.map((l) => String(l.userId));
}

const nameOf = (u) => [u?.name?.first, u?.name?.last].filter(Boolean).join(' ') || 'Member';

async function threadViews(tenant, userId, threads) {
  const userIds = [...new Set(threads.flatMap((t) => ids(t.participantUserIds)))];
  const studentIds = [...new Set(threads.map((t) => String(t.studentId)))];
  const [users, students, guardianLinks] = await Promise.all([
    User.find({ _id: { $in: userIds } })
      .select('name')
      .lean(),
    Student.find({ schoolId: tenant.schoolId, _id: { $in: studentIds } })
      .select('firstName lastName preferredName')
      .lean(),
    StudentGuardian.find({ schoolId: tenant.schoolId, studentId: { $in: studentIds } })
      .select('studentId userId')
      .lean(),
  ]);
  const u = new Map(users.map((x) => [String(x._id), x]));
  const s = new Map(students.map((x) => [String(x._id), x]));
  const familyIds = new Set(guardianLinks.map((l) => `${l.studentId}:${l.userId}`));
  return threads.map((t) => {
    const st = s.get(String(t.studentId));
    const unread = t.unread instanceof Map ? t.unread.get(String(userId)) : t.unread?.[String(userId)];
    return {
      id: String(t._id),
      kind: t.kind,
      subject: t.subject,
      student: st
        ? { id: String(st._id), firstName: st.preferredName || st.firstName, lastName: st.lastName }
        : null,
      participants: ids(t.participantUserIds).map((pid) => ({
        userId: pid,
        name: nameOf(u.get(pid)),
        side: familyIds.has(`${t.studentId}:${pid}`) ? 'family' : 'school',
      })),
      lastMessageAt: t.lastMessageAt,
      unread: unread ?? 0,
      createdAt: t.createdAt,
    };
  });
}

/** @param {any} m @param {Map<string, any>} users */
const messageView = (m, users) => ({
  id: String(m._id),
  senderId: String(m.senderId),
  senderName: nameOf(users.get(String(m.senderId))),
  side: m.side,
  body: m.body,
  createdAt: m.createdAt,
});

export async function listThreads(tenant, userId, q) {
  /** @type {Record<string, any>} */
  let filter;
  if (isFamily(tenant)) {
    const links = await StudentGuardian.find({ schoolId: tenant.schoolId, userId }).lean();
    const mine = ids(links.map((l) => l.studentId));
    const studentIds = q.studentId ? mine.filter((x) => x === q.studentId) : mine;
    filter = { schoolId: tenant.schoolId, kind: 'family_school', studentId: { $in: studentIds } };
  } else {
    /** @type {Record<string, any>[]} */
    const or = [{ participantUserIds: userId }];
    if (q.studentId && tenant.permissions.has('message.family') && (await staffCanSee(tenant, q.studentId)))
      or.push({ kind: 'family_school', studentId: q.studentId });
    filter = { schoolId: tenant.schoolId, $or: or };
    if (q.studentId) filter.studentId = q.studentId;
    if (q.kind) filter.kind = q.kind;
  }
  const rows = await MessageThread.find(filter).sort({ lastMessageAt: -1 }).limit(500).lean();
  // Staff keep only threads about students they can still see.
  const visible = [];
  for (const t of rows) {
    try {
      await access(tenant, userId, t);
      visible.push(t);
    } catch {
      /* out of scope */
    }
  }
  const pageRows = visible.slice((q.page - 1) * q.limit, q.page * q.limit);
  return { items: await threadViews(tenant, userId, pageRows), total: visible.length };
}

async function loadThread(tenant, userId, threadId) {
  const t = await MessageThread.findOne({ schoolId: tenant.schoolId, _id: threadId });
  if (!t) throw notFound();
  const side = await access(tenant, userId, t);
  return { thread: t, side };
}

export async function getThread(tenant, userId, threadId) {
  const { thread } = await loadThread(tenant, userId, threadId);
  const [view] = await threadViews(tenant, userId, [thread]);
  return view;
}

export async function listMessages(tenant, userId, threadId, q) {
  const { thread } = await loadThread(tenant, userId, threadId);
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId, threadId: thread._id };
  if (q.before) filter._id = { $lt: q.before };
  const rows = await Message.find(filter)
    .sort({ _id: -1 })
    .limit(q.limit + 1)
    .lean();
  const more = rows.length > q.limit;
  const page = rows.slice(0, q.limit).reverse();
  const users = new Map(
    (
      await User.find({ _id: { $in: page.map((m) => m.senderId) } })
        .select('name')
        .lean()
    ).map((u) => [String(u._id), u]),
  );
  return { items: page.map((m) => messageView(m, users)), more };
}

/** Append a message, update unread counts, publish a live event and notify people with nothing unread. */
async function append(tenant, userId, thread, side, body) {
  const msg = await Message.create({
    schoolId: tenant.schoolId,
    threadId: thread._id,
    senderId: userId,
    side,
    body,
  });
  if (thread.kind === 'family_school') {
    await emitActivity({
      schoolId: tenant.schoolId,
      pairs: [['parent_school_message', side === 'family' ? 'sent_by_family' : 'sent_by_school']],
    });
  }
  const participants = new Set(ids(thread.participantUserIds));
  participants.add(String(userId));
  if (thread.kind === 'family_school' && side === 'family') {
    // A family message always reaches the school side, even if no staff member is in the thread yet.
    const guardians = new Set(await guardiansOf(tenant.schoolId, thread.studentId));
    if (![...participants].some((p) => !guardians.has(p))) {
      const student = await Student.findOne({ schoolId: tenant.schoolId, _id: thread.studentId }).lean();
      for (const m of await schoolSideFor(tenant.schoolId, student)) participants.add(String(m.user._id));
    }
  }
  const unread = thread.unread instanceof Map ? thread.unread : new Map(Object.entries(thread.unread ?? {}));
  const toNotify = [];
  for (const p of participants) {
    if (p === String(userId)) {
      unread.set(p, 0);
      continue;
    }
    if (!unread.get(p)) toNotify.push(p);
    unread.set(p, (unread.get(p) ?? 0) + 1);
  }
  thread.set({ participantUserIds: [...participants], unread, lastMessageAt: msg.createdAt });
  await thread.save();
  publish(tenant.schoolId, [...participants], 'message', {
    threadId: String(thread._id),
    messageId: String(msg._id),
  });
  notifyLater(() =>
    notify({
      schoolId: tenant.schoolId,
      userIds: toNotify,
      type: 'message_received',
      link: `/s/${tenant.schoolId}/messages/${thread._id}`,
      entity: { type: 'MessageThread', id: thread._id },
    }),
  );
  return msg;
}

export async function createThread({ tenant, userId, body, req }) {
  const family = isFamily(tenant);
  let participants;
  let side;
  if (body.kind === 'family_school') {
    if (family) {
      if (!(await familyLink(tenant, userId, body.studentId))) throw errors.notFound('Student not found.');
      const student = await Student.findOne({ schoolId: tenant.schoolId, _id: body.studentId }).lean();
      if (!student) throw errors.notFound('Student not found.');
      const school = await schoolSideFor(tenant.schoolId, student);
      participants = [
        String(userId),
        ...(await guardiansOf(tenant.schoolId, body.studentId)),
        ...school.map((m) => String(m.user._id)),
      ];
      side = 'family';
    } else {
      if (!tenant.permissions.has('message.family')) throw errors.forbidden();
      if (!(await staffCanSee(tenant, body.studentId))) throw errors.notFound('Student not found.');
      const guardians = await guardiansOf(tenant.schoolId, body.studentId);
      if (!guardians.length)
        throw errors.conflict('No family account is linked to this student yet.', 'NO_FAMILY_LINKED');
      participants = [String(userId), ...guardians];
      side = 'school';
    }
  } else {
    if (family) throw errors.forbidden();
    const student = await staffCanSee(tenant, body.studentId);
    if (!student) throw errors.notFound('Student not found.');
    const members = await activeMembersResolved(tenant.schoolId);
    const chosen = members.filter((m) => body.participantMembershipIds.includes(String(m.membership._id)));
    const ok = chosen.filter(
      (m) =>
        !m.membership.roles.includes('guardian') &&
        canAccessStudent({ permissions: m.permissions, membership: m.membership }, student),
    );
    if (ok.length !== body.participantMembershipIds.length)
      throw errors.validation([
        {
          location: 'body',
          path: 'participantMembershipIds',
          message: 'Choose colleagues who can see this student.',
        },
      ]);
    participants = [String(userId), ...ok.map((m) => String(m.user._id))];
    side = 'school';
  }
  const thread = await MessageThread.create({
    schoolId: tenant.schoolId,
    kind: body.kind,
    studentId: body.studentId,
    subject: body.subject,
    createdBy: userId,
    participantUserIds: [...new Set(participants)],
  });
  await append(tenant, userId, thread, side, body.body);
  await recordAudit({
    action: 'message_thread.create',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'MessageThread', id: thread._id },
    metadata: { kind: body.kind, studentId: String(body.studentId) },
    req,
  });
  return getThread(tenant, userId, thread._id);
}

export async function postMessage({ tenant, userId, threadId, body }) {
  const { thread, side } = await loadThread(tenant, userId, threadId);
  const msg = await append(tenant, userId, thread, side, body.body);
  const users = new Map([[String(userId), await User.findById(userId).select('name').lean()]]);
  return messageView(msg, users);
}

export async function markThreadRead(tenant, userId, threadId) {
  const { thread } = await loadThread(tenant, userId, threadId);
  await MessageThread.updateOne(
    { schoolId: tenant.schoolId, _id: thread._id },
    { $set: { [`unread.${userId}`]: 0 } },
  );
  await markEntityRead(tenant.schoolId, userId, thread._id);
  return { threadId: String(thread._id), unread: 0 };
}

/** Colleagues who can see the student (for starting a staff conversation). */
export async function colleaguesFor(tenant, userId, studentId) {
  const student = await staffCanSee(tenant, studentId);
  if (!student) throw errors.notFound('Student not found.');
  const members = await activeMembersResolved(tenant.schoolId);
  return members
    .filter(
      (m) =>
        String(m.user._id) !== String(userId) &&
        !m.membership.roles.includes('guardian') &&
        canAccessStudent({ permissions: m.permissions, membership: m.membership }, student),
    )
    .map((m) => ({
      membershipId: String(m.membership._id),
      name: nameOf(m.user),
      title: m.membership.title ?? '',
      roles: m.membership.roles,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Unread total across my visible threads (family dashboard and nav badge). */
export async function unreadTotal(tenant, userId) {
  const { items } = await listThreads(tenant, userId, { page: 1, limit: 500 });
  return items.reduce((n, t) => n + (t.unread ?? 0), 0);
}
