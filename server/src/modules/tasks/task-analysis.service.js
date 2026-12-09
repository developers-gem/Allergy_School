// @ts-check
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as prompts from '../ai/prompts/task-analysis.js';
import { restoreIdentifiers, tokenizeIdentifiers } from '../ai/redact.js';
import { dayIn } from '../analytics/activity.service.js';
import { activeMembersResolved } from '../memberships/members.service.js';
import { Student } from '../students/student.model.js';
import { OperationalTask, TaskAnalysis } from './task.models.js';
import { taskPriorityEvidence } from './domain/task-priority.js';

/**
 * Blocker and priority analyses of tasks a manager selects. READ-ONLY with respect to tasks: this
 * module reads OperationalTask and writes only TaskAnalysis (a test checks that it never calls a write
 * on OperationalTask). Names of staff and students are replaced with placeholders before the call.
 */

const PRIORITY_STATUS = {
  open: 'not_started',
  in_progress: 'in_progress',
  blocked: 'blocked',
  completed: 'completed',
};

async function identifiersFor(schoolId) {
  const [members, students] = await Promise.all([
    activeMembersResolved(schoolId),
    Student.find({ schoolId }).select('firstName lastName preferredName studentNumber').lean(),
  ]);
  return [
    ...members.flatMap((m) => [m.user.name?.first, m.user.name?.last, m.user.email]),
    ...students.flatMap((s) => [s.firstName, s.lastName, s.preferredName, s.studentNumber]),
  ].filter(Boolean);
}

function restoreDeep(value, tokens) {
  if (typeof value === 'string') return restoreIdentifiers(value, tokens);
  if (Array.isArray(value)) return value.map((v) => restoreDeep(v, tokens));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, restoreDeep(v, tokens)]));
  return value;
}

/** @param {{ tenant: any, userId: any, kind: 'blockers'|'priorities', body: { taskIds: string[] }, req?: any }} p */
export async function runAnalysis({ tenant, userId, kind, body, req }) {
  const found = await OperationalTask.find({ schoolId: tenant.schoolId, _id: { $in: body.taskIds } }).lean();
  if (found.length !== body.taskIds.length)
    throw errors.validation([
      { location: 'body', path: 'taskIds', message: 'Choose tasks from this school.' },
    ]);
  const byId = new Map(found.map((t) => [String(t._id), t]));
  const ordered = body.taskIds.map((tid) => byId.get(String(tid)));
  if (kind === 'priorities' && !ordered.some((t) => t.status !== 'completed' && t.status !== 'cancelled'))
    throw errors.validation([
      { location: 'body', path: 'taskIds', message: 'Choose at least one unfinished task.' },
    ]);

  const asOf = dayIn(tenant.school.timezone);
  const identifiers = await identifiersFor(tenant.schoolId);
  const tokens = new Map();
  const tok = (text) => tokenizeIdentifiers(String(text ?? ''), identifiers, tokens).text;
  // Cancelled tasks carry no priority; they are shown to the blocker review as context only.
  const usable = kind === 'priorities' ? ordered.filter((t) => t.status !== 'cancelled') : ordered;
  const evidence = taskPriorityEvidence(
    usable.map((t) => ({
      details: tok(`${t.title}${t.description ? `. ${t.description}` : ''}`),
      dueDate: t.dueDate,
      status: PRIORITY_STATUS[t.status] ?? 'completed',
    })),
    asOf,
  );
  const tasks = usable.map((t, i) => ({
    taskNumber: i + 1,
    title: tok(t.title),
    details: tok(t.description),
    status: t.status,
    priority: t.priority,
    blockedReason: tok(t.blockedReason),
    completionNotes: tok(t.completionNotes),
    dueDate: t.dueDate,
    daysUntilDue: evidence[i].daysUntilDue,
    overdue: evidence[i].overdue,
  }));
  const prompt = kind === 'blockers' ? prompts.blockers : prompts.priorities;
  const result = await runAi({
    prompt,
    school: tenant.school,
    actorId: userId,
    ctx: { tasks, evidence, asOf },
    meta: { tasks, evidence },
    subject: { type: 'TaskAnalysis', id: null },
  });
  const a = await TaskAnalysis.create({
    schoolId: tenant.schoolId,
    kind,
    taskIds: usable.map((t) => t._id),
    asOf,
    // What was compared, without any text: numbers, statuses and dates only.
    evidence: tasks.map((t) => ({
      taskNumber: t.taskNumber,
      status: t.status,
      priority: t.priority,
      dueDate: t.dueDate,
      daysUntilDue: t.daysUntilDue,
      overdue: t.overdue,
    })),
    result: result.status === 'succeeded' ? restoreDeep(result.output, tokens) : null,
    aiRun: result.aiRun,
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: `task_analysis.${kind}`,
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'TaskAnalysis', id: a._id },
    metadata: { taskCount: usable.length, aiStatus: result.status, errorCode: result.aiRun.errorCode },
    req,
  });
  return getAnalysis(tenant, a._id);
}

async function analysisView(tenant, a) {
  const tasks = await OperationalTask.find({ schoolId: tenant.schoolId, _id: { $in: a.taskIds } })
    .select('title status')
    .lean();
  const byId = new Map(tasks.map((t) => [String(t._id), t]));
  return {
    id: String(a._id),
    kind: a.kind,
    asOf: a.asOf,
    tasks: a.taskIds.map((tid, i) => ({
      taskNumber: i + 1,
      taskId: String(tid),
      title: byId.get(String(tid))?.title ?? 'Task',
      status: byId.get(String(tid))?.status ?? null,
      evidence: a.evidence[i] ?? null,
    })),
    result: a.result,
    aiRun: aiRunView(a.aiRun),
    createdAt: a.createdAt,
  };
}

export async function getAnalysis(tenant, analysisId) {
  const a = await TaskAnalysis.findOne({ schoolId: tenant.schoolId, _id: analysisId }).lean();
  if (!a) throw errors.notFound('Analysis not found.');
  return analysisView(tenant, a);
}

export async function listAnalyses(tenant, kind, q) {
  const filter = { schoolId: tenant.schoolId, kind };
  const [items, total] = await Promise.all([
    TaskAnalysis.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    TaskAnalysis.countDocuments(filter),
  ]);
  return { items: await Promise.all(items.map((a) => analysisView(tenant, a))), total };
}
