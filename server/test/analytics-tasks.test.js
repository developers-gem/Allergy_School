import request from 'supertest';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';
import {
  ActivityDailyAggregate,
  ActivityEvent,
  ActivityInsight,
} from '../src/modules/analytics/analytics.models.js';
import {
  aggregateDays,
  emitActivity,
  runAnalyticsMaintenance,
} from '../src/modules/analytics/activity.service.js';
import { activityFor, ACTIVITY_FROM_AUDIT } from '../src/modules/analytics/activity-map.js';
import { School } from '../src/modules/schools/school.model.js';
import { OperationalTask, TaskHistory, TaskHistoryLockedError } from '../src/modules/tasks/task.models.js';
import { runTaskMaintenance } from '../src/modules/tasks/tasks.service.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { ACTIVITY_CATEGORIES, ACTIVITY_SUBTYPES } from '@allergy-school/shared';

const app = makeApp();
const api = () => request(app);
const PDF = Buffer.from('%PDF-1.4\n% fictional task attachment\n%%EOF\n');
const OBJECT_ID = /\b[a-f0-9]{24}\b/;

afterEach(() => setMockResponder(null));

async function person(school, roles, extra) {
  const user = await createUser();
  const membership = await addMember(school, user, roles, extra);
  const { accessToken } = await login(app, user);
  return { user, membership, token: accessToken, id: String(user._id) };
}

async function world(schoolOverrides = {}) {
  const school = await createSchool(schoolOverrides);
  const base = `/api/v1/schools/${school.id}`;
  const as = (who) => ({
    get: (p, q) =>
      api()
        .get(`${base}${p}`)
        .query(q ?? {})
        .set(bearer(who.token)),
    post: (p, b) =>
      api()
        .post(`${base}${p}`)
        .set(bearer(who.token))
        .send(b ?? {}),
    put: (p, b) => api().put(`${base}${p}`).set(bearer(who.token)).send(b),
    patch: (p, b) => api().patch(`${base}${p}`).set(bearer(who.token)).send(b),
  });
  const admin = await person(school, ['school_admin']);
  const nurse = await person(school, ['nurse']);
  const room = (await as(admin).post('/classrooms', { name: 'Room A' })).body.data;
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [room.id] });
  const teacher2 = await person(school, ['teacher'], { assignedClassroomIds: [room.id] });
  return { school, base, as, admin, nurse, teacher, teacher2, room };
}

async function addStudents(w, n, prefix = 'S') {
  for (let i = 0; i < n; i += 1) {
    const res = await w.as(w.admin).post('/students', {
      studentNumber: `${prefix}-${i}`,
      firstName: `Kid${prefix}${i}`,
      lastName: 'Fictional',
      classroomId: w.room.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
}

const due = (days) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

async function makeTask(w, overrides = {}) {
  const res = await w.as(w.admin).post('/tasks', {
    title: 'Check the epinephrine storage log (fictional)',
    description: 'Make sure every classroom log is current.',
    ownerId: w.teacher.id,
    priority: 'high',
    dueDate: due(7),
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
}

describe('activity events', () => {
  it('are derived from audited actions and hold no people, students or text', async () => {
    const w = await world();
    await addStudents(w, 2);
    const events = await ActivityEvent.find({ schoolId: w.school._id }).lean();
    expect(
      events.filter((e) => e.category === 'student_record_update' && e.subtype === 'created'),
    ).toHaveLength(2);
    const allowed = new Set([
      '_id',
      'schoolId',
      'category',
      'subtype',
      'occurredAt',
      'localDay',
      'createdAt',
      'updatedAt',
      '__v',
    ]);
    for (const e of events) for (const key of Object.keys(e)) expect(allowed.has(key), key).toBe(true);
    // The schemas themselves cannot hold anything else (strict models reject unknown fields).
    for (const Model of [ActivityEvent, ActivityDailyAggregate]) {
      const paths = Object.keys(Model.schema.paths);
      expect(paths.filter((p) => /user|student|actor|text|body|name|note|title/i.test(p))).toEqual([]);
    }
    await expect(
      ActivityEvent.create({
        schoolId: w.school._id,
        category: 'student_record_update',
        subtype: 'created',
        occurredAt: new Date(),
        localDay: '2026-01-01',
        studentId: w.admin.user._id,
      }),
    ).rejects.toThrow();
  });

  it('map only to the closed category and subtype lists', () => {
    for (const [action, fn] of Object.entries(ACTIVITY_FROM_AUDIT)) {
      for (const meta of [
        {},
        { source: 'photo' },
        { matchCount: 2 },
        { decision: 'potential_allergen' },
        { kind: 'family_school' },
        { to: 'completed' },
      ]) {
        for (const [c, s] of fn(meta)) {
          if (!ACTIVITY_SUBTYPES[c]?.includes(s)) continue; // filtered by activityFor
          expect(ACTIVITY_CATEGORIES).toContain(c);
        }
        for (const [c, s] of activityFor(action, meta)) expect(ACTIVITY_SUBTYPES[c]).toContain(s);
      }
    }
    expect(activityFor('cafeteria_decision.create', { decision: 'invented' })).toEqual([]);
    expect(activityFor('auth.login', {})).toEqual([]);
    // Every one of the 12 categories has a source.
    const covered = new Set(
      Object.values(ACTIVITY_FROM_AUDIT).flatMap((fn) =>
        [
          {},
          { source: 'photo' },
          { matchCount: 2 },
          { decision: 'potential_allergen' },
          { kind: 'family_school' },
          { to: 'completed' },
        ].flatMap((m) => fn(m).map(([c]) => c)),
      ),
    );
    covered.add('parent_school_message'); // also emitted for each family message
    expect([...covered].sort()).toEqual([...ACTIVITY_CATEGORIES].sort());
  });

  it('use the school-local day, and the daily job is idempotent', async () => {
    const w = await world({ timezone: 'America/Chicago' });
    // 04:30 UTC on 10 March is still 9 March in Chicago.
    await emitActivity({
      schoolId: w.school._id,
      pairs: [['training_completion', 'passed']],
      at: new Date('2026-03-10T04:30:00Z'),
    });
    const e = await ActivityEvent.findOne({ schoolId: w.school._id, category: 'training_completion' }).lean();
    expect(e.localDay).toBe('2026-03-09');

    for (let i = 0; i < 6; i += 1)
      await emitActivity({
        schoolId: w.school._id,
        pairs: [['training_completion', 'passed']],
        at: new Date('2026-03-10T18:00:00Z'),
      });
    const now = new Date('2026-03-12T18:00:00Z');
    await runAnalyticsMaintenance(now);
    await runAnalyticsMaintenance(now);
    await aggregateDays(w.school._id, ['2026-03-10']);
    const rows = await ActivityDailyAggregate.find({ schoolId: w.school._id }).sort({ day: 1 }).lean();
    expect(rows.map((r) => [r.day, r.category, r.subtype, r.count])).toEqual([
      ['2026-03-09', 'training_completion', 'passed', 1],
      ['2026-03-10', 'training_completion', 'passed', 6],
    ]);

    // Completed days are read from the aggregates (events can expire), today live from events.
    await ActivityEvent.deleteMany({ schoolId: w.school._id, localDay: '2026-03-10' });
    const res = await w
      .as(w.admin)
      .get('/analytics/summary', { range: 'custom', start: '2026-03-09', end: '2026-03-10' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const training = res.body.data.categories.find((c) => c.category === 'training_completion');
    expect(training).toMatchObject({ count: 7, suppressed: false });
    // 1 on the 9th is below the threshold (5) and is suppressed; 6 on the 10th is shown.
    expect(training.series.map((s) => [s.start, s.count, s.suppressed])).toEqual([
      ['2026-03-09', null, true],
      ['2026-03-10', 6, false],
    ]);
  });
});

describe('analytics summary', () => {
  it('suppresses small counts, carries no ids or names, and is for analytics readers only', async () => {
    const w = await world();
    await addStudents(w, 3, 'A');
    const res = await w.as(w.admin).get('/analytics/summary', { range: '7d' });
    expect(res.status).toBe(200);
    const students = res.body.data.categories.find((c) => c.category === 'student_record_update');
    expect(students).toMatchObject({ count: null, suppressed: true });
    expect(students.subtypes.find((s) => s.subtype === 'created')).toMatchObject({
      count: null,
      suppressed: true,
    });
    const text = JSON.stringify(res.body.data);
    expect(text).not.toMatch(OBJECT_ID);
    expect(text).not.toMatch(/KidA|Fictional|example\.test/);

    await addStudents(w, 3, 'B');
    const more = await w.as(w.admin).get('/analytics/summary', { range: 'today' });
    expect(more.body.data.categories.find((c) => c.category === 'student_record_update').count).toBe(6);

    // A lower threshold shows smaller counts; it is a school setting.
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.smallCountThreshold': 1 } });
    const low = await w.as(w.admin).get('/analytics/summary', { range: 'today' });
    expect(low.body.data.threshold).toBe(1);

    for (const who of [w.nurse, w.teacher])
      expect((await w.as(who).get('/analytics/summary')).status).toBe(403);
    expect(
      (
        await w
          .as(w.admin)
          .get('/analytics/summary', { range: 'custom', start: '2026-01-10', end: '2026-01-01' })
      ).status,
    ).toBe(422);
    expect(
      (
        await w
          .as(w.admin)
          .get('/analytics/summary', { range: 'custom', start: '2026-01-01', end: '2099-01-01' })
      ).status,
    ).toBe(422);

    const other = await world();
    expect((await api().get(`${w.base}/analytics/summary`).set(bearer(other.admin.token))).status).toBe(404);
  });
});

describe('activity insights', () => {
  it('are drafts built from suppressed aggregates only; ungrounded output is rejected; AI off stores nothing', async () => {
    const w = await world();
    await addStudents(w, 6, 'C');
    const end = (await w.as(w.admin).get('/analytics/summary', { range: 'today' })).body.data.range.end;
    const body = { start: end, end };

    const ok = await w.as(w.admin).post('/analytics/insights', body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.data.aiStatus).toBe('succeeded');
    const insight = ok.body.data.insight;
    expect(insight.reviewed).toBe(false);
    expect(insight.trends[0]).toMatchObject({ category: 'student_record_update' });
    expect(insight.evidence.find((e) => e.category === 'student_record_update')).toMatchObject({
      total: 6,
      suppressed: false,
    });

    // What the AI was given: counts only, nothing personal.
    let sent = '';
    setMockResponder(async (req) => {
      sent = JSON.stringify(req);
      return {
        model: 'mock-1',
        rawText: JSON.stringify({
          trends: [{ category: 'student_record_update', observation: 'Records: 6 in 1 days.' }],
          improvements: [],
          limitations: ['Counts only.'],
        }),
      };
    });
    expect((await w.as(w.admin).post('/analytics/insights', body)).body.data.aiStatus).toBe('succeeded');
    expect(sent).not.toMatch(/KidC|Fictional|example\.test/);
    expect(sent).not.toMatch(OBJECT_ID);

    const reject = async (output) => {
      setMockResponder(async () => ({ model: 'mock-1', rawText: JSON.stringify(output) }));
      const res = await w.as(w.admin).post('/analytics/insights', body);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ aiStatus: 'rejected_validation', insight: null });
    };
    const before = await ActivityInsight.countDocuments({ schoolId: w.school._id });
    // A number that is not in the evidence.
    await reject({
      trends: [{ category: 'student_record_update', observation: 'Records rose by 40.' }],
      improvements: [],
      limitations: ['x'],
    });
    // A trend about an empty category (and below, a suppressed one).
    await reject({
      trends: [{ category: 'cafeteria_decision', observation: 'Decisions are rising.' }],
      improvements: [],
      limitations: ['x'],
    });
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.smallCountThreshold': 7 } });
    await reject({
      trends: [{ category: 'student_record_update', observation: 'Records were added.' }],
      improvements: [],
      limitations: ['x'],
    });
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.smallCountThreshold': 5 } });
    // Clinical advice.
    await reject({
      trends: [],
      improvements: [
        {
          category: 'student_record_update',
          suggestion: 'Staff should give a higher dose.',
          rationale: 'Diagnosis trends.',
        },
      ],
      limitations: ['x'],
    });
    expect(await ActivityInsight.countDocuments({ schoolId: w.school._id })).toBe(before);

    setMockResponder(null);
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const off = await w.as(w.admin).post('/analytics/insights', body);
    expect(off.body.data).toMatchObject({ aiStatus: 'disabled', insight: null });
    expect(off.body.data.evidence.length).toBe(12);
    expect(await ActivityInsight.countDocuments({ schoolId: w.school._id })).toBe(before);

    // A person reviews it, or turns a suggestion into a task; the insight text never changes.
    const reviewed = await w.as(w.admin).post(`/analytics/insights/${insight.id}/review`);
    expect(reviewed.body.data).toMatchObject({ reviewed: true, trends: insight.trends });
    const task = await makeTask(w, { source: { kind: 'activity_insight', refId: insight.id } });
    const after = (await w.as(w.admin).get(`/analytics/insights/${insight.id}`)).body.data;
    expect(after.convertedTaskIds).toEqual([task.id]);
    expect(task.source).toEqual({ kind: 'activity_insight', refId: insight.id });

    expect((await w.as(w.nurse).post('/analytics/insights', body)).status).toBe(403);
    const other = await world();
    expect(
      (await api().get(`${w.base}/analytics/insights/${insight.id}`).set(bearer(other.admin.token))).status,
    ).toBe(404);
  });
});

describe('operational tasks', () => {
  it('follow the state machine, write history on every change, and are visible to their owner only', async () => {
    const w = await world();
    const t = await makeTask(w);
    expect(t).toMatchObject({ status: 'open', owner: { id: w.teacher.id }, can: { edit: true } });
    const assigned = await Notification.findOne({
      schoolId: w.school._id,
      userId: w.teacher.user._id,
      type: 'task_assigned',
    });
    expect(assigned?.title).toBe('A task was assigned to you');

    // The owner sees it; another teacher does not.
    expect((await w.as(w.teacher).get(`/tasks/${t.id}`)).body.data.can).toMatchObject({
      edit: false,
      changeStatus: true,
    });
    expect((await w.as(w.teacher2).get(`/tasks/${t.id}`)).status).toBe(404);
    expect((await w.as(w.teacher2).post(`/tasks/${t.id}/status`, { status: 'in_progress' })).status).toBe(
      404,
    );
    expect((await w.as(w.teacher2).get('/tasks')).body.data).toEqual([]);
    expect((await w.as(w.teacher).get('/tasks')).body.data.map((x) => x.id)).toEqual([t.id]);
    // Only managers edit or create.
    expect((await w.as(w.teacher).patch(`/tasks/${t.id}`, { title: 'Mine now' })).status).toBe(403);
    expect(
      (await w.as(w.teacher).post('/tasks', { title: 'x', ownerId: w.teacher.id, dueDate: due(1) })).status,
    ).toBe(403);

    const move = (who, status, note) =>
      w.as(who).post(`/tasks/${t.id}/status`, { status, ...(note ? { note } : {}) });
    expect((await move(w.teacher, 'in_progress')).status).toBe(200);
    expect((await move(w.teacher, 'blocked')).status).toBe(422); // needs a reason
    expect((await move(w.teacher, 'blocked', 'Waiting for the new log sheets.')).body.data).toMatchObject({
      status: 'blocked',
      blockedReason: 'Waiting for the new log sheets.',
    });
    const blockedNote = await Notification.findOne({
      schoolId: w.school._id,
      userId: w.admin.user._id,
      type: 'task_blocked',
    });
    expect(blockedNote).toBeTruthy();
    const invalid = await move(w.teacher, 'completed'); // blocked → completed is not allowed
    expect(invalid.status).toBe(409);
    expect(invalid.body.error.code).toBe('TASK_TRANSITION_INVALID');
    expect((await move(w.teacher, 'in_progress')).body.data.blockedReason).toBe('');
    const done = await move(w.teacher, 'completed', 'All logs checked.');
    expect(done.body.data).toMatchObject({ status: 'completed', completionNotes: 'All logs checked.' });
    expect((await move(w.teacher, 'open')).body.error.code).toBe('TASK_TRANSITION_INVALID');
    expect((await w.as(w.admin).patch(`/tasks/${t.id}`, { title: 'Too late' })).body.error.code).toBe(
      'TASK_CLOSED',
    );

    // Completion counts as activity (no names).
    expect(await ActivityEvent.countDocuments({ schoolId: w.school._id, category: 'task_completion' })).toBe(
      1,
    );

    const hist = (await w.as(w.teacher).get(`/tasks/${t.id}/history`)).body.data;
    expect(hist.map((h) => [h.action, h.from, h.to])).toEqual([
      ['created', null, 'open'],
      ['status_changed', 'open', 'in_progress'],
      ['status_changed', 'in_progress', 'blocked'],
      ['status_changed', 'blocked', 'in_progress'],
      ['status_changed', 'in_progress', 'completed'],
    ]);
    // History is append-only.
    await expect(
      TaskHistory.updateOne({ schoolId: w.school._id, taskId: t.id }, { $set: { note: 'x' } }),
    ).rejects.toThrow(TaskHistoryLockedError);
    await expect(TaskHistory.deleteMany({ schoolId: w.school._id })).rejects.toThrow(TaskHistoryLockedError);
    const h = await TaskHistory.findOne({ schoolId: w.school._id, taskId: t.id });
    h.note = 'changed';
    await expect(h.save()).rejects.toThrow(TaskHistoryLockedError);
  });

  it('edits, reassignment, comments and attachments are recorded; files follow task access', async () => {
    const w = await world();
    const t = await makeTask(w);
    const edit = await w.as(w.admin).patch(`/tasks/${t.id}`, { priority: 'urgent', ownerId: w.teacher2.id });
    expect(edit.body.data).toMatchObject({ priority: 'urgent', owner: { id: w.teacher2.id } });
    expect((await w.as(w.teacher).get(`/tasks/${t.id}`)).status).toBe(404);
    expect((await w.as(w.admin).patch(`/tasks/${t.id}`, { ownerId: w.room.id })).status).toBe(422);

    const c = await w.as(w.teacher2).post(`/tasks/${t.id}/comments`, { body: 'Started on Room A.' });
    expect(c.status).toBe(201);
    expect((await w.as(w.admin).get(`/tasks/${t.id}/comments`)).body.data.map((x) => x.body)).toEqual([
      'Started on Room A.',
    ]);

    const start = await w.as(w.teacher2).post('/files', {
      purpose: 'task_attachment',
      filename: 'log.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    await api().put(start.body.data.upload.url).set('Content-Type', 'application/pdf').send(PDF);
    expect((await w.as(w.teacher2).post(`/files/${start.body.data.file.id}/complete`)).status).toBe(200);
    const fileId = start.body.data.file.id;
    expect((await w.as(w.teacher).post(`/tasks/${t.id}/attachments`, { fileId })).status).toBe(404);
    const att = await w.as(w.teacher2).post(`/tasks/${t.id}/attachments`, { fileId });
    expect(att.status, JSON.stringify(att.body)).toBe(201);
    expect(att.body.data.attachments.map((a) => a.filename)).toEqual(['log.pdf']);
    expect((await w.as(w.admin).post(`/files/${fileId}/download-url`)).status).toBe(200);
    expect((await w.as(w.teacher).post(`/files/${fileId}/download-url`)).status).toBe(404);
    // A task file cannot carry a student, and it cannot be attached twice.
    expect(
      (
        await w.as(w.teacher2).post('/files', {
          purpose: 'task_attachment',
          studentId: w.room.id,
          filename: 'x.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(422);
    const t2 = await makeTask(w, { ownerId: w.teacher2.id });
    expect((await w.as(w.teacher2).post(`/tasks/${t2.id}/attachments`, { fileId })).body.error.code).toBe(
      'FILE_IN_USE',
    );

    const actions = (await w.as(w.admin).get(`/tasks/${t.id}/history`)).body.data.map((h) => [
      h.action,
      h.field,
    ]);
    expect(actions).toEqual([
      ['created', null],
      ['reassigned', 'ownerId'],
      ['updated', 'priority'],
      ['commented', null],
      ['attachment_added', null],
    ]);

    const other = await world();
    expect((await api().get(`${w.base}/tasks/${t.id}`).set(bearer(other.admin.token))).status).toBe(404);
    expect(
      (await other.as(other.admin).post('/tasks', { title: 'x', ownerId: w.teacher.id, dueDate: due(1) }))
        .status,
    ).toBe(422);
  });

  it('can be created from a signed incident only, and overdue reminders are sent once', async () => {
    const w = await world();
    await addStudents(w, 1, 'I');
    const student = (await w.as(w.admin).get('/students')).body.data[0];
    const inc = await w.as(w.nurse).post('/incidents', {
      studentId: student.id,
      category: 'near_miss',
      occurredAt: new Date(Date.now() - 3600_000).toISOString(),
      location: 'Lunch hall',
      description: 'A snack with a listed allergen was stopped before it was eaten.',
    });
    expect(inc.status, JSON.stringify(inc.body)).toBe(201);
    const incidentId = inc.body.data.id;
    const source = { kind: 'incident', refId: incidentId };
    expect(
      (
        await w
          .as(w.admin)
          .post('/tasks', { title: 'Follow up', ownerId: w.nurse.id, dueDate: due(3), source })
      ).status,
    ).toBe(422);
    await w.as(w.nurse).put(`/incidents/${incidentId}/report`, {
      category: 'near_miss',
      location: 'Lunch hall',
      sections: [{ key: 'overview', text: 'A snack was stopped before it was eaten.', eventRefs: ['1'] }],
      followUps: [{ category: 'review_food_handling', text: 'Review snack labels with Room A.' }],
      missingInformation: [],
      familySummary: '',
    });
    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true })).status,
    ).toBe(200);
    const task = await makeTask(w, {
      title: 'Review snack labels with Room A.',
      ownerId: w.nurse.id,
      source,
    });
    expect(task.source).toEqual(source);

    // Overdue: one reminder per task and due date, however often the job runs.
    const late = await makeTask(w, { dueDate: '2026-01-02' });
    expect((await w.as(w.teacher).get('/tasks', { status: 'overdue' })).body.data.map((x) => x.id)).toEqual([
      late.id,
    ]);
    await runTaskMaintenance();
    await runTaskMaintenance();
    const reminders = await Notification.find({ schoolId: w.school._id, type: 'task_overdue' }).lean();
    expect(reminders).toHaveLength(1);
    expect(String(reminders[0].userId)).toBe(w.teacher.id);
    expect(reminders[0].title).toBe('A task is overdue');
  });
});

describe('task analyses', () => {
  it('describe selected tasks with names replaced, validate references, and never change a task', async () => {
    const w = await world();
    await addStudents(w, 1, 'N');
    const a = await makeTask(w, { title: 'Order new auto-injector cases', dueDate: '2026-01-02' });
    const b = await makeTask(w, {
      title: `Train ${w.teacher2.user.name.first} ${w.teacher2.user.name.last} on KidN0's plan`,
    });
    const c = await makeTask(w, { title: 'Update the lunch seating chart', dueDate: due(30) });
    for (const t of [a, b])
      await w
        .as(w.teacher)
        .post(`/tasks/${t.id}/status`, { status: 'blocked', note: 'Waiting for the supplier.' });
    const snapshot = async () =>
      JSON.stringify(await OperationalTask.find({ schoolId: w.school._id }).sort({ _id: 1 }).lean());
    const before = await snapshot();

    let sent = '';
    setMockResponder(null);
    const { generateStructured } = await import('../src/modules/ai/providers/mock.js');
    setMockResponder(async (req) => {
      sent = JSON.stringify(req);
      setMockResponder(null);
      return generateStructured(req);
    });
    const taskIds = [a.id, b.id, c.id];
    const blockers = await w
      .as(w.admin)
      .post('/tasks/analysis/blockers', { taskIds, confirmedNonPersonal: true });
    expect(blockers.status, JSON.stringify(blockers.body)).toBe(201);
    expect(blockers.body.data.result.blockers[0].taskNumbers).toEqual([1, 2]);
    expect(blockers.body.data.tasks.map((t) => t.taskId)).toEqual(taskIds);
    expect(sent).not.toContain(w.teacher2.user.name.last);
    expect(sent).not.toContain('KidN0');
    expect(sent).toMatch(/⟦\d+⟧/);

    const prio = await w
      .as(w.admin)
      .post('/tasks/analysis/priorities', { taskIds, confirmedNonPersonal: true });
    expect(prio.body.data.result.priorities.map((p) => [p.taskNumber, p.risk])).toEqual([
      [1, 'at_risk'],
      [2, 'at_risk'],
      [3, 'no_signal'],
    ]);

    // Outputs that contradict the evidence or invent tasks are rejected (and stored without a result).
    const bad = async (kind, output) => {
      setMockResponder(async () => ({ model: 'mock-1', rawText: JSON.stringify(output) }));
      const res = await w
        .as(w.admin)
        .post(`/tasks/analysis/${kind}`, { taskIds, confirmedNonPersonal: true });
      expect(res.status).toBe(201);
      expect(res.body.data.result).toBeNull();
      expect(res.body.data.aiRun.status).toBe('rejected_validation');
    };
    await bad('priorities', {
      priorities: [
        { taskNumber: 1, risk: 'no_signal', rationale: 'Fine.', nextStep: 'None.' },
        { taskNumber: 2, risk: 'at_risk', rationale: 'Blocked.', nextStep: 'Ask.' },
        { taskNumber: 3, risk: 'watch', rationale: 'Soon.', nextStep: 'Plan.' },
      ],
      limitations: ['x'],
    });
    await bad('priorities', {
      priorities: [{ taskNumber: 1, risk: 'at_risk', rationale: 'Late.', nextStep: 'Ask.' }],
      limitations: ['x'],
    });
    await bad('blockers', {
      blockers: [{ title: 'One task', observation: 'Only one.', taskNumbers: [1] }],
      nextSteps: [],
      limitations: ['x'],
    });
    await bad('blockers', {
      blockers: [],
      nextSteps: [{ suggestion: 'Check task 9.', rationale: 'Invented.', taskNumbers: [9] }],
      limitations: ['x'],
    });

    expect(await snapshot()).toBe(before);
    expect((await w.as(w.admin).get('/tasks/analysis/priorities')).body.meta.total).toBe(3);
    expect((await w.as(w.admin).post('/tasks/analysis/blockers', { taskIds })).status).toBe(422);
    expect(
      (await w.as(w.teacher).post('/tasks/analysis/blockers', { taskIds, confirmedNonPersonal: true }))
        .status,
    ).toBe(403);

    setMockResponder(null);
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const off = await w.as(w.admin).post('/tasks/analysis/blockers', { taskIds, confirmedNonPersonal: true });
    expect(off.body.data).toMatchObject({ result: null, aiRun: { status: 'disabled' } });
    expect(await snapshot()).toBe(before);
    expect(await AiRequest.countDocuments({ schoolId: w.school._id, task: 'task_blockers' })).toBe(4);
  });

  it('the analysis and AI modules contain no write to tasks', () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test-only, fixed repository paths
    const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
    const analysis = read('../src/modules/tasks/task-analysis.service.js');
    expect(analysis).not.toMatch(
      /OperationalTask\.(create|insertMany|bulkWrite|update\w*|replaceOne|delete\w*|findOneAnd\w*)|\.save\(|TaskHistory|TaskComment/,
    );
    for (const p of [
      '../src/modules/ai/ai.service.js',
      '../src/modules/ai/prompts/task-analysis.js',
      '../src/modules/ai/prompts/activity-insight.js',
      '../src/modules/analytics/insights.service.js',
    ]) {
      expect(read(p)).not.toMatch(/task\.models|tasks\.service/);
    }
  });
});
