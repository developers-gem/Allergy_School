// @ts-check
import { TRAINING_EXPIRY_WARNING_DAYS } from '@allergy-school/shared';
import { nextReference } from '../../db/counter.js';
import { withTransaction } from '../../db/connection.js';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { recordAudit } from '../audit/audit.service.js';
import { addDays, localDate } from '../emergency-plans/plans.service.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { School } from '../schools/school.model.js';
import { User } from '../users/user.model.js';
import {
  TrainingAssignment,
  TrainingAttempt,
  TrainingCompletion,
  TrainingCourse,
  TrainingReminder,
} from './training.models.js';

/** Add whole months to a calendar date, clamping to the end of shorter months (Jan 31 + 1 → Feb 28). */
export function addMonths(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Training status for one person and course (pure).
 * @param {{ completion?: any, dueDate?: string|null, attempted?: boolean, today: string }} p
 */
export function trainingStatus({ completion, dueDate, attempted, today }) {
  if (completion) {
    if (completion.expiresOn && completion.expiresOn < today) return 'expired';
    if (completion.expiresOn && completion.expiresOn <= addDays(today, TRAINING_EXPIRY_WARNING_DAYS))
      return 'expiring';
    return 'completed';
  }
  if (dueDate && dueDate < today) return 'overdue';
  return attempted ? 'in_progress' : 'not_started';
}

const nameOf = (u) => [u?.name?.first, u?.name?.last].filter(Boolean).join(' ') || u?.email || 'Member';

// ---- Views --------------------------------------------------------------------------------------
/** Full course for managers (includes correct answers). @param {any} c */
export const courseView = (c) => ({
  id: String(c._id),
  title: c.title,
  category: c.category,
  description: c.description,
  audienceRoles: c.audienceRoles,
  renewalIntervalMonths: c.renewalIntervalMonths ?? null,
  passMark: c.passMark,
  status: c.status,
  version: c.version,
  publishedAt: c.publishedAt,
  modules: (c.modules ?? []).map((m) => ({
    id: String(m._id),
    title: m.title,
    body: m.body,
    durationMinutes: m.durationMinutes,
    questions: (m.questions ?? []).map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options.map((o) => ({ id: o.id, text: o.text })),
      correctOptionIds: [...q.correctOptionIds],
    })),
  })),
  updatedAt: c.updatedAt,
});

/** Learner course: never includes correct answers. @param {any} c */
export const learnerCourseView = (c) => ({
  id: String(c._id),
  title: c.title,
  category: c.category,
  description: c.description,
  renewalIntervalMonths: c.renewalIntervalMonths ?? null,
  passMark: c.passMark,
  version: c.version,
  modules: (c.modules ?? []).map((m) => ({
    id: String(m._id),
    title: m.title,
    body: m.body,
    durationMinutes: m.durationMinutes,
    questions: (m.questions ?? []).map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options.map((o) => ({ id: o.id, text: o.text })),
      multiple: q.correctOptionIds.length > 1,
    })),
  })),
});

/** @param {any} c */
export const completionView = (c, users = new Map()) => ({
  id: String(c._id),
  recordNumber: c.recordNumber,
  userId: String(c.userId),
  userName: users.size ? nameOf(users.get(String(c.userId))) : undefined,
  courseId: String(c.courseId),
  courseTitle: c.courseTitle,
  courseVersion: c.courseVersion,
  score: c.score,
  completedAt: c.completedAt,
  completedOn: c.completedOn,
  expiresOn: c.expiresOn,
  voided: Boolean(c.voidedAt),
  voidedAt: c.voidedAt,
  voidReason: c.voidReason || null,
});

// ---- Courses (managers) -------------------------------------------------------------------------
const contentKey = (c) =>
  JSON.stringify({
    title: c.title,
    description: c.description,
    passMark: c.passMark,
    modules: (c.modules ?? []).map((m) => ({
      title: m.title,
      body: m.body,
      questions: (m.questions ?? []).map((q) => ({
        id: q.id,
        prompt: q.prompt,
        options: q.options,
        correct: q.correctOptionIds,
      })),
    })),
  });

export async function listCourses(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  if (q.status) filter.status = q.status;
  const [rows, total] = await Promise.all([
    TrainingCourse.find(filter)
      .sort({ status: 1, title: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    TrainingCourse.countDocuments(filter),
  ]);
  return { items: rows.map(courseView), total };
}

async function loadCourse(schoolId, courseId) {
  const c = await TrainingCourse.findOne({ schoolId, _id: courseId });
  if (!c) throw errors.notFound('Course not found.');
  return c;
}

export async function getCourse(schoolId, courseId) {
  return courseView(await loadCourse(schoolId, courseId));
}

export async function createCourse({ schoolId, body, actorId, req }) {
  const c = await TrainingCourse.create({ schoolId, ...body, createdBy: actorId });
  await recordAudit({
    action: 'training_course.create',
    schoolId,
    actorId,
    entity: { type: 'TrainingCourse', id: c._id },
    req,
  });
  return courseView(c);
}

/** Replace a course's content. Changing a published course increments its version. */
export async function updateCourse({ schoolId, courseId, body, actorId, req }) {
  const c = await loadCourse(schoolId, courseId);
  if (c.status === 'archived') throw errors.conflict('Archived courses cannot be edited.', 'COURSE_ARCHIVED');
  const before = contentKey(c);
  c.set({ ...body, updatedBy: actorId });
  const changed = before !== contentKey(c);
  if (changed && c.status === 'published') c.version += 1;
  await c.save();
  await recordAudit({
    action: 'training_course.update',
    schoolId,
    actorId,
    entity: { type: 'TrainingCourse', id: c._id },
    metadata: { version: c.version, contentChanged: changed },
    req,
  });
  return courseView(c);
}

export async function setCourseStatus({ schoolId, courseId, status, actorId, req }) {
  const c = await loadCourse(schoolId, courseId);
  const allowed = { draft: ['published', 'archived'], published: ['archived'], archived: ['published'] };
  if (!allowed[c.status].includes(status))
    throw errors.conflict(`A ${c.status} course cannot become ${status}.`, 'COURSE_STATE');
  c.set({ status, updatedBy: actorId, ...(status === 'published' ? { publishedAt: new Date() } : {}) });
  await c.save();
  await recordAudit({
    action: `training_course.${status}`,
    schoolId,
    actorId,
    entity: { type: 'TrainingCourse', id: c._id },
    req,
  });
  return courseView(c);
}

// ---- Assignments --------------------------------------------------------------------------------
/** Staff memberships targeted by an assignment (active users only). */
function targetsOf(assignment, members) {
  return members.filter((m) =>
    assignment.target.type === 'member'
      ? String(m.user._id) === String(assignment.target.userId)
      : m.membership.roles.includes(assignment.target.role),
  );
}

export async function listAssignments(schoolId, courseId) {
  /** @type {Record<string, any>} */
  const filter = { schoolId, cancelledAt: null };
  if (courseId) filter.courseId = courseId;
  const rows = await TrainingAssignment.find(filter).sort({ dueDate: 1 }).lean();
  const [courses, users] = await Promise.all([
    TrainingCourse.find({ schoolId, _id: { $in: rows.map((r) => r.courseId) } })
      .select('title')
      .lean(),
    User.find({ _id: { $in: rows.map((r) => r.target.userId).filter(Boolean) } })
      .select('name email')
      .lean(),
  ]);
  const c = new Map(courses.map((x) => [String(x._id), x.title]));
  const u = new Map(users.map((x) => [String(x._id), x]));
  return rows.map((a) => ({
    id: String(a._id),
    courseId: String(a.courseId),
    courseTitle: c.get(String(a.courseId)) ?? 'Course',
    target:
      a.target.type === 'member'
        ? { type: 'member', userId: String(a.target.userId), name: nameOf(u.get(String(a.target.userId))) }
        : { type: 'role', role: a.target.role },
    dueDate: a.dueDate,
    createdAt: a.createdAt,
  }));
}

export async function createAssignment({ schoolId, body, actorId, req }) {
  const course = await loadCourse(schoolId, body.courseId);
  if (course.status !== 'published')
    throw errors.conflict('Publish the course before assigning it.', 'COURSE_NOT_PUBLISHED');
  /** @type {any} */
  const target = { type: body.target.type, userId: null, role: null };
  if (body.target.type === 'member') {
    const m = await SchoolMembership.findOne({
      schoolId,
      _id: body.target.membershipId,
      status: 'active',
    }).lean();
    if (!m || m.roles.every((r) => r === 'guardian'))
      throw errors.validation([
        { location: 'body', path: 'target.membershipId', message: 'Choose an active staff member.' },
      ]);
    target.userId = m.userId;
  } else target.role = body.target.role;
  const a = await TrainingAssignment.create({
    schoolId,
    courseId: course._id,
    target,
    dueDate: body.dueDate,
    createdBy: actorId,
  });
  await recordAudit({
    action: 'training_assignment.create',
    schoolId,
    actorId,
    entity: { type: 'TrainingAssignment', id: a._id },
    metadata: { courseId: String(course._id), target: target.type },
    req,
  });
  notifyLater(async () => {
    const members = await activeMembersResolved(schoolId);
    await notify({
      schoolId,
      userIds: targetsOf(a, members).map((m) => m.user._id),
      type: 'training_assigned',
      link: `/s/${schoolId}/training/courses/${course._id}`,
      entity: { type: 'TrainingCourse', id: course._id },
    });
  });
  return (await listAssignments(schoolId, course._id)).find((x) => x.id === String(a._id));
}

export async function cancelAssignment({ schoolId, assignmentId, actorId, req }) {
  const a = await TrainingAssignment.findOneAndUpdate(
    { schoolId, _id: assignmentId, cancelledAt: null },
    { $set: { cancelledAt: new Date(), updatedBy: actorId } },
    { returnDocument: 'after' },
  );
  if (!a) throw errors.notFound('Assignment not found.');
  await recordAudit({
    action: 'training_assignment.cancel',
    schoolId,
    actorId,
    entity: { type: 'TrainingAssignment', id: a._id },
    req,
  });
}

// ---- Learner ------------------------------------------------------------------------------------
async function latestCompletions(schoolId, userIds, courseIds) {
  const rows = await TrainingCompletion.find({
    schoolId,
    userId: { $in: userIds },
    courseId: { $in: courseIds },
    voidedAt: null,
  })
    .sort({ completedAt: -1 })
    .lean();
  const latest = new Map();
  for (const r of rows) {
    const k = `${r.userId}:${r.courseId}`;
    if (!latest.has(k)) latest.set(k, r);
  }
  return latest;
}

/** Courses for me: assigned to me or my roles, or published for my roles; with status and due date. */
export async function myTraining(tenant, userId) {
  const schoolId = tenant.schoolId;
  const roles = tenant.membership.roles;
  const today = localDate(tenant.school.timezone);
  const assignments = await TrainingAssignment.find({
    schoolId,
    cancelledAt: null,
    $or: [{ 'target.userId': userId }, { 'target.role': { $in: roles } }],
  }).lean();
  const courses = await TrainingCourse.find({
    schoolId,
    status: 'published',
    $or: [{ _id: { $in: assignments.map((a) => a.courseId) } }, { audienceRoles: { $in: roles } }],
  })
    .sort({ title: 1 })
    .lean();
  const latest = await latestCompletions(
    schoolId,
    [userId],
    courses.map((c) => c._id),
  );
  const attempted = new Set(
    (
      await TrainingAttempt.find({ schoolId, userId, courseId: { $in: courses.map((c) => c._id) } })
        .select('courseId')
        .lean()
    ).map((a) => String(a.courseId)),
  );
  return courses.map((c) => {
    const due =
      assignments
        .filter((a) => String(a.courseId) === String(c._id))
        .map((a) => a.dueDate)
        .sort()[0] ?? null;
    const completion = latest.get(`${userId}:${c._id}`);
    return {
      course: {
        id: String(c._id),
        title: c.title,
        category: c.category,
        description: c.description,
        moduleCount: c.modules.length,
        minutes: c.modules.reduce((n, m) => n + (m.durationMinutes ?? 0), 0),
      },
      assigned: due !== null,
      dueDate: due,
      status: trainingStatus({ completion, dueDate: due, attempted: attempted.has(String(c._id)), today }),
      completion: completion ? completionView(completion) : null,
    };
  });
}

async function loadPublished(schoolId, courseId) {
  const c = await TrainingCourse.findOne({ schoolId, _id: courseId, status: 'published' }).lean();
  if (!c) throw errors.notFound('Course not found.');
  return c;
}

export async function learnerCourse(schoolId, courseId) {
  return learnerCourseView(await loadPublished(schoolId, courseId));
}

/** Score a quiz (pure). A question is correct only if exactly the correct options were chosen. */
export function scoreAttempt(course, answers) {
  const questions = course.modules.flatMap((m) => m.questions ?? []);
  const given = new Map(answers.map((a) => [a.questionId, new Set(a.optionIds)]));
  let correct = 0;
  for (const q of questions) {
    const chosen = given.get(q.id) ?? new Set();
    const right = new Set(q.correctOptionIds);
    if (chosen.size === right.size && [...right].every((o) => chosen.has(o))) correct += 1;
  }
  const total = questions.length;
  const score = total === 0 ? 100 : Math.round((correct / total) * 100);
  return { correct, total, score, passed: score >= course.passMark };
}

/**
 * Submit a quiz attempt. A pass records an immutable completion with a record number. The response
 * reports the score only, never which answers were right.
 */
export async function submitAttempt({ tenant, userId, courseId, body, req }) {
  const schoolId = tenant.schoolId;
  const course = await loadPublished(schoolId, courseId);
  const known = new Set(course.modules.flatMap((m) => (m.questions ?? []).map((q) => q.id)));
  if (body.answers.some((a) => !known.has(a.questionId)))
    throw errors.validation([
      { location: 'body', path: 'answers', message: 'Answer the questions of this course.' },
    ]);
  const result = scoreAttempt(course, body.answers);
  const now = new Date();
  const today = localDate(tenant.school.timezone, now);
  const completion = await withTransaction(async (session) => {
    const [attempt] = await TrainingAttempt.create(
      [
        {
          schoolId,
          userId,
          courseId: course._id,
          courseVersion: course.version,
          answers: body.answers,
          score: result.score,
          passed: result.passed,
        },
      ],
      { session },
    );
    if (!result.passed) return null;
    const recordNumber = await nextReference(schoolId, 'TRN', now.getUTCFullYear(), session);
    const [c] = await TrainingCompletion.create(
      [
        {
          schoolId,
          userId,
          courseId: course._id,
          courseTitle: course.title,
          courseVersion: course.version,
          attemptId: attempt._id,
          recordNumber,
          score: result.score,
          completedAt: now,
          completedOn: today,
          expiresOn: course.renewalIntervalMonths ? addMonths(today, course.renewalIntervalMonths) : null,
        },
      ],
      { session },
    );
    await recordAudit({
      action: 'training_completion.create',
      schoolId,
      actorId: userId,
      entity: { type: 'TrainingCompletion', id: c._id },
      metadata: { courseId: String(course._id), recordNumber, score: result.score },
      req,
      session,
    });
    return c;
  });
  return {
    score: result.score,
    passed: result.passed,
    correctCount: result.correct,
    questionCount: result.total,
    passMark: course.passMark,
    completion: completion ? completionView(completion) : null,
  };
}

export async function myCompletions(schoolId, userId) {
  const rows = await TrainingCompletion.find({ schoolId, userId }).sort({ completedAt: -1 }).lean();
  return rows.map((c) => completionView(c));
}

/** A completion record: its owner or a training manager. */
export async function getCompletion(tenant, userId, completionId) {
  const c = await TrainingCompletion.findOne({ schoolId: tenant.schoolId, _id: completionId }).lean();
  if (!c || (String(c.userId) !== String(userId) && !tenant.permissions.has('training.manage')))
    throw errors.notFound('Record not found.');
  const users = new Map(
    (await User.find({ _id: c.userId }).select('name email').lean()).map((u) => [String(u._id), u]),
  );
  return completionView(c, users);
}

export async function voidCompletion({ schoolId, completionId, reason, actorId, req }) {
  const c = await TrainingCompletion.findOne({ schoolId, _id: completionId });
  if (!c) throw errors.notFound('Record not found.');
  if (c.voidedAt) throw errors.conflict('This record is already void.', 'COMPLETION_VOID');
  c.set({ voidedAt: new Date(), voidedBy: actorId, voidReason: reason });
  await c.save();
  await recordAudit({
    action: 'training_completion.void',
    schoolId,
    actorId,
    entity: { type: 'TrainingCompletion', id: c._id },
    req,
  });
  return completionView(c);
}

// ---- Compliance ---------------------------------------------------------------------------------
/** Everyone an active assignment targets, per course, with their status. */
export async function compliance(tenant, q, now = new Date()) {
  const schoolId = tenant.schoolId;
  const today = localDate(tenant.school.timezone, now);
  /** @type {Record<string, any>} */
  const filter = { schoolId, cancelledAt: null };
  if (q.courseId) filter.courseId = q.courseId;
  const assignments = await TrainingAssignment.find(filter).lean();
  const members = await activeMembersResolved(schoolId);
  const courses = new Map(
    (
      await TrainingCourse.find({ schoolId, _id: { $in: assignments.map((a) => a.courseId) } })
        .select('title')
        .lean()
    ).map((c) => [String(c._id), c.title]),
  );
  /** @type {Map<string, { userId: string, name: string, courseId: string, dueDate: string }>} */
  const pairs = new Map();
  for (const a of assignments) {
    for (const m of targetsOf(a, members)) {
      const key = `${m.user._id}:${a.courseId}`;
      const prev = pairs.get(key);
      if (!prev || a.dueDate < prev.dueDate)
        pairs.set(key, {
          userId: String(m.user._id),
          name: nameOf(m.user),
          courseId: String(a.courseId),
          dueDate: a.dueDate,
        });
    }
  }
  const list = [...pairs.values()];
  const latest = await latestCompletions(
    schoolId,
    list.map((p) => p.userId),
    [...new Set(list.map((p) => p.courseId))],
  );
  const attempts = new Set(
    (
      await TrainingAttempt.find({ schoolId, userId: { $in: list.map((p) => p.userId) } })
        .select('userId courseId')
        .lean()
    ).map((a) => `${a.userId}:${a.courseId}`),
  );
  const rows = list
    .map((p) => {
      const completion = latest.get(`${p.userId}:${p.courseId}`);
      return {
        ...p,
        courseTitle: courses.get(p.courseId) ?? 'Course',
        status: trainingStatus({
          completion,
          dueDate: p.dueDate,
          attempted: attempts.has(`${p.userId}:${p.courseId}`),
          today,
        }),
        recordNumber: completion?.recordNumber ?? null,
        completionId: completion ? String(completion._id) : null,
        expiresOn: completion?.expiresOn ?? null,
      };
    })
    .sort((a, b) => a.courseTitle.localeCompare(b.courseTitle) || a.name.localeCompare(b.name));
  const summary = rows.reduce(
    (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
    /** @type {Record<string, number>} */ ({}),
  );
  return { rows, summary, total: rows.length };
}

// ---- Reminders job ------------------------------------------------------------------------------
async function claim(schoolId, userId, courseId, kind, key) {
  try {
    await TrainingReminder.create({ schoolId, userId, courseId, kind, key });
    return true;
  } catch (err) {
    if (/** @type {any} */ (err)?.code === 11000) return false;
    throw err;
  }
}

/**
 * Send one reminder per person for overdue assignments and for completions that expire soon or have
 * expired. Each reminder is claimed through a unique index, so running on several instances or
 * several times sends it once.
 */
export async function runTrainingMaintenance(now = new Date()) {
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } }).lean();
  let overdue = 0;
  let expiring = 0;
  for (const school of schools) {
    const tenant = { schoolId: school._id, school };
    const { rows } = await compliance(tenant, {}, now);
    for (const r of rows) {
      let kind = null;
      let key = null;
      if (r.status === 'overdue') [kind, key] = ['overdue', r.dueDate];
      else if (r.status === 'expiring') [kind, key] = ['expiring', r.completionId];
      else if (r.status === 'expired') [kind, key] = ['expired', r.completionId];
      if (!kind || !(await claim(school._id, r.userId, r.courseId, kind, key))) continue;
      await notify({
        schoolId: school._id,
        userIds: [r.userId],
        type: kind === 'overdue' ? 'training_overdue' : 'training_expiring',
        link: `/s/${school._id}/training/courses/${r.courseId}`,
        entity: { type: 'TrainingCourse', id: r.courseId },
      });
      if (kind === 'overdue') overdue += 1;
      else expiring += 1;
    }
  }
  return { overdue, expiring };
}

export function scheduleTrainingMaintenance() {
  const run = () =>
    runTrainingMaintenance()
      .then((r) => {
        if (r.overdue || r.expiring) logger.info(r, 'Training reminders');
      })
      .catch((err) => logger.error({ err: { message: err.message } }, 'Training maintenance failed'));
  const first = setTimeout(run, 45_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
