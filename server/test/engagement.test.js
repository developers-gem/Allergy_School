import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { CompletionImmutableError, TrainingCompletion } from '../src/modules/training/training.models.js';
import {
  addMonths,
  runTrainingMaintenance,
  scoreAttempt,
  trainingStatus,
} from '../src/modules/training/training.service.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import { outbox } from '../src/services/mailer.js';
import { listenerCount } from '../src/modules/realtime/bus.js';

const app = makeApp();
const api = () => request(app);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function person(school, roles, extra) {
  const user = await createUser();
  const membership = await addMember(school, user, roles, extra);
  const { accessToken } = await login(app, user);
  return { user, membership, token: accessToken };
}

async function world() {
  const school = await createSchool();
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
    del: (p) => api().delete(`${base}${p}`).set(bearer(who.token)),
  });
  const admin = await person(school, ['school_admin']);
  const roomA = (await as(admin).post('/classrooms', { name: 'Room A' })).body.data;
  const roomB = (await as(admin).post('/classrooms', { name: 'Room B' })).body.data;
  const mk = async (n, room) =>
    (
      await as(admin).post('/students', {
        studentNumber: `E-${n}`,
        firstName: `Kid${n}`,
        lastName: 'Fictional',
        classroomId: room.id,
      })
    ).body.data;
  const kidA = await mk(1, roomA);
  const kidB = await mk(2, roomB);
  const nurse = await person(school, ['nurse']);
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
  const teacherB = await person(school, ['teacher'], { assignedClassroomIds: [roomB.id] });
  const cafeteria = await person(school, ['cafeteria']);
  const famA = await person(school, ['guardian']);
  const famB = await person(school, ['guardian']);
  await StudentGuardian.create({
    schoolId: school._id,
    studentId: kidA.id,
    userId: famA.user._id,
    relationship: 'parent',
  });
  await StudentGuardian.create({
    schoolId: school._id,
    studentId: kidB.id,
    userId: famB.user._id,
    relationship: 'parent',
  });
  return { school, base, as, admin, nurse, teacher, teacherB, cafeteria, famA, famB, kidA, kidB };
}

/** Open an SSE stream and collect events until closed. */
async function openStream(server, path, token) {
  const { port } = server.address();
  const controller = new AbortController();
  const events = [];
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: controller.signal,
  });
  const done = (async () => {
    if (!res.ok) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += decoder.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(chunk)?.[1];
          const data = /^data: (.+)$/m.exec(chunk)?.[1];
          if (ev) events.push({ event: ev, data: data ? JSON.parse(data) : null });
        }
      }
    } catch {
      /* aborted */
    }
  })();
  return { res, events, close: async () => (controller.abort(), done) };
}

describe('notifications', () => {
  it('are generic, per user and school, can be read, and respect channel preferences', async () => {
    const w = await world();
    // A family update notifies reviewers in-app and by email, with generic text only.
    const sent = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Kiwi', category: 'food', documentedSymptoms: 'FICTIONAL itching' },
    });
    expect(sent.status).toBe(201);
    await wait(100);
    const list = await w.as(w.nurse).get('/notifications');
    expect(list.body.meta.unread).toBe(1);
    const [n] = list.body.data;
    expect(n).toMatchObject({
      type: 'allergy_update_submitted',
      title: 'An update is waiting for review',
      link: `/s/${w.school.id}/reviews`,
    });
    expect(JSON.stringify(list.body)).not.toMatch(/Kiwi|Kid1|itching/);
    expect(
      outbox.some((m) => m.subject === 'An update is waiting for review' && !/Kiwi|Kid1/.test(m.text)),
    ).toBe(true);
    // Other users (and other schools) do not see it; others cannot mark it read.
    expect((await w.as(w.teacher).get('/notifications')).body.data).toHaveLength(0);
    expect((await w.as(w.teacher).post(`/notifications/${n.id}/read`)).status).toBe(404);
    expect((await w.as(w.nurse).post(`/notifications/${n.id}/read`)).body.data.readAt).toBeTruthy();
    expect((await w.as(w.nurse).get('/notifications', { unread: 'true' })).body.data).toHaveLength(0);

    // Preferences: switching email off for a type stops the email but keeps the in-app notification.
    const prefs = await w
      .as(w.nurse)
      .put('/notification-preferences', { email: { allergy_update_submitted: false } });
    expect(prefs.body.data.types.find((t) => t.type === 'allergy_update_submitted')).toMatchObject({
      email: false,
      inApp: true,
    });
    outbox.length = 0;
    await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Mango', category: 'food' },
    });
    await wait(100);
    const nurseEmail = (await w.nurse.user.constructor.findById(w.nurse.user._id)).email;
    expect(outbox.some((m) => m.to === nurseEmail)).toBe(false);
    expect((await w.as(w.nurse).get('/notifications', { unread: 'true' })).body.data).toHaveLength(1);
    expect((await w.as(w.nurse).post('/notifications/read-all')).body.data.updated).toBe(1);
    expect(await Notification.countDocuments({ schoolId: w.school._id, userId: w.admin.user._id })).toBe(2);
  });
});

describe('messaging', () => {
  it('a family starts a conversation; the school side (who can see the child) receives it; others cannot see it', async () => {
    const w = await world();
    const t = await w.as(w.famA).post('/threads', {
      kind: 'family_school',
      studentId: w.kidA.id,
      subject: 'Lunch question',
      body: 'Hello, a fictional question about lunch.',
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const thread = t.body.data;
    expect(thread.participants.map((p) => p.side).sort()).toContain('family');
    await wait(100);
    // Nurse, admin and Room A teacher (message.family + student access) are on the school side.
    for (const who of [w.nurse, w.admin, w.teacher]) {
      const mine = await w.as(who).get('/threads');
      expect(mine.body.data.map((x) => x.id)).toContain(thread.id);
      expect(mine.body.data.find((x) => x.id === thread.id).unread).toBe(1);
    }
    expect((await w.as(w.nurse).get('/notifications')).body.data[0]).toMatchObject({
      type: 'message_received',
      title: 'You have a new message',
    });
    expect(JSON.stringify(outbox)).not.toMatch(/fictional question/);
    // Room B teacher, cafeteria and another family see nothing (404 on direct access).
    for (const who of [w.teacherB, w.cafeteria, w.famB]) {
      expect((await w.as(who).get('/threads')).body.data.map((x) => x.id)).not.toContain(thread.id);
      expect((await w.as(who).get(`/threads/${thread.id}/messages`)).status).toBe(404);
      expect((await w.as(who).post(`/threads/${thread.id}/messages`, { body: 'x' })).status).toBe(404);
    }
    // Reply, read state, pagination.
    expect(
      (await w.as(w.nurse).post(`/threads/${thread.id}/messages`, { body: 'Reply from the nurse.' })).status,
    ).toBe(201);
    const fam = await w.as(w.famA).get(`/threads/${thread.id}/messages`);
    expect(fam.body.data.items.map((m) => [m.side, m.body])).toEqual([
      ['family', 'Hello, a fictional question about lunch.'],
      ['school', 'Reply from the nurse.'],
    ]);
    expect((await w.as(w.famA).get('/threads')).body.data[0].unread).toBe(1);
    await w.as(w.famA).post(`/threads/${thread.id}/read`);
    expect((await w.as(w.famA).get('/threads')).body.data[0].unread).toBe(0);
    expect(
      (await w.as(w.famA).post(`/threads/${thread.id}/messages`, { body: 'x'.repeat(4001) })).status,
    ).toBe(422);
  });

  it('staff threads are visible to named colleagues who can see the student, never to families', async () => {
    const w = await world();
    const colleagues = await w.as(w.nurse).get('/messaging/colleagues', { studentId: w.kidA.id });
    const names = colleagues.body.data.map((c) => c.membershipId);
    expect(names).toContain(String(w.teacher.membership._id));
    expect(names).not.toContain(String(w.teacherB.membership._id));
    expect(names).not.toContain(String(w.famA.membership._id));
    // A colleague who cannot see the student is refused.
    const bad = await w.as(w.nurse).post('/threads', {
      kind: 'staff_internal',
      studentId: w.kidA.id,
      subject: 'Internal',
      body: 'x',
      participantMembershipIds: [String(w.teacherB.membership._id)],
    });
    expect(bad.status).toBe(422);
    const ok = await w.as(w.nurse).post('/threads', {
      kind: 'staff_internal',
      studentId: w.kidA.id,
      subject: 'Internal',
      body: 'Staff-only note (fictional).',
      participantMembershipIds: [String(w.teacher.membership._id)],
    });
    expect(ok.status).toBe(201);
    expect((await w.as(w.teacher).get(`/threads/${ok.body.data.id}/messages`)).status).toBe(200);
    expect((await w.as(w.admin).get(`/threads/${ok.body.data.id}`)).status).toBe(404);
    expect((await w.as(w.famA).get(`/threads/${ok.body.data.id}`)).status).toBe(404);
    expect((await w.as(w.famA).get('/threads')).body.data).toHaveLength(0);
    // Families cannot start staff threads; staff without message.family cannot message families.
    expect(
      (
        await w.as(w.famA).post('/threads', {
          kind: 'staff_internal',
          studentId: w.kidA.id,
          subject: 's',
          body: 'b',
          participantMembershipIds: [String(w.nurse.membership._id)],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await w
          .as(w.cafeteria)
          .post('/threads', { kind: 'family_school', studentId: w.kidA.id, subject: 's', body: 'b' })
      ).status,
    ).toBe(403);
    // Another school's members cannot reach this school's threads.
    const other = await createSchool();
    const outsider = await person(other, ['school_admin']);
    expect(
      (
        await api()
          .get(`/api/v1/schools/${w.school.id}/threads/${ok.body.data.id}`)
          .set(bearer(outsider.token))
      ).status,
    ).toBe(404);
  });

  it('server-sent events reach only the addressed member, in the right school', async () => {
    const w = await world();
    const server = app.listen(0);
    try {
      const nurseStream = await openStream(server, `${w.base}/events`, w.nurse.token);
      const famBStream = await openStream(server, `${w.base}/events`, w.famB.token);
      expect(nurseStream.res.headers.get('content-type')).toMatch(/text\/event-stream/);
      const denied = await fetch(`http://127.0.0.1:${server.address().port}${w.base}/events`);
      expect(denied.status).toBe(401);
      const other = await createSchool();
      const otherStream = await openStream(server, `/api/v1/schools/${other.id}/events`, w.nurse.token);
      expect(otherStream.res.status).toBe(404);
      await wait(50);
      expect(listenerCount(w.school.id, w.nurse.user._id)).toBe(1);

      const t = await w.as(w.famA).post('/threads', {
        kind: 'family_school',
        studentId: w.kidA.id,
        subject: 'Hi',
        body: 'Live message (fictional).',
      });
      await wait(200);
      const kinds = nurseStream.events.map((e) => e.event);
      expect(kinds).toEqual(expect.arrayContaining(['ready', 'message', 'notification']));
      const msgEvent = nurseStream.events.find((e) => e.event === 'message');
      expect(msgEvent.data).toEqual({ threadId: t.body.data.id, messageId: expect.any(String) });
      expect(JSON.stringify(nurseStream.events)).not.toMatch(/Live message/);
      expect(famBStream.events.map((e) => e.event)).toEqual(['ready']);
      await nurseStream.close();
      await famBStream.close();
      await wait(50);
      expect(listenerCount(w.school.id, w.nurse.user._id)).toBe(0);
    } finally {
      server.close();
    }
  });
});

const course = (extra = {}) => ({
  title: 'Allergy awareness (fictional)',
  category: 'allergy_awareness',
  description: 'Basics',
  audienceRoles: [],
  renewalIntervalMonths: 12,
  passMark: 75,
  modules: [
    {
      title: 'Recognising reactions',
      body: 'Fictional training text.',
      questions: [
        {
          id: 'q1',
          prompt: 'First step?',
          options: [
            { id: 'a', text: 'Wait' },
            { id: 'b', text: 'Follow the plan' },
          ],
          correctOptionIds: ['b'],
        },
        {
          id: 'q2',
          prompt: 'Who to call?',
          options: [
            { id: 'a', text: '911' },
            { id: 'b', text: 'Nobody' },
          ],
          correctOptionIds: ['a'],
        },
      ],
    },
    {
      title: 'Labels',
      body: 'Read every label.',
      questions: [
        {
          id: 'q3',
          prompt: 'Pick all allergens',
          options: [
            { id: 'a', text: 'Peanut' },
            { id: 'b', text: 'Milk' },
            { id: 'c', text: 'Rice' },
          ],
          correctOptionIds: ['a', 'b'],
        },
        {
          id: 'q4',
          prompt: 'Trace amounts matter?',
          options: [
            { id: 'y', text: 'Yes' },
            { id: 'n', text: 'No' },
          ],
          correctOptionIds: ['y'],
        },
      ],
    },
  ],
  ...extra,
});
const ALL_RIGHT = [
  { questionId: 'q1', optionIds: ['b'] },
  { questionId: 'q2', optionIds: ['a'] },
  { questionId: 'q3', optionIds: ['a', 'b'] },
  { questionId: 'q4', optionIds: ['y'] },
];

describe('training', () => {
  it('pure helpers: scoring needs exact option sets; months clamp; status rules', () => {
    const c = { passMark: 75, modules: course().modules };
    expect(scoreAttempt(c, ALL_RIGHT)).toMatchObject({ score: 100, passed: true });
    expect(
      scoreAttempt(c, [...ALL_RIGHT.slice(0, 2), { questionId: 'q3', optionIds: ['a'] }, ALL_RIGHT[3]]),
    ).toMatchObject({ score: 75, passed: true });
    expect(scoreAttempt(c, [{ questionId: 'q1', optionIds: ['a', 'b'] }])).toMatchObject({
      score: 0,
      passed: false,
    });
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
    const today = '2026-12-09';
    expect(trainingStatus({ today, completion: { expiresOn: '2027-06-01' } })).toBe('completed');
    expect(trainingStatus({ today, completion: { expiresOn: '2026-12-20' } })).toBe('expiring');
    expect(trainingStatus({ today, completion: { expiresOn: '2026-12-01' } })).toBe('expired');
    expect(trainingStatus({ today, completion: { expiresOn: null } })).toBe('completed');
    expect(trainingStatus({ today, dueDate: '2026-12-01' })).toBe('overdue');
    expect(trainingStatus({ today, dueDate: '2026-12-31', attempted: true })).toBe('in_progress');
  });

  it('manager builds, publishes and assigns; learners never see answers; a pass records an immutable completion', async () => {
    const w = await world();
    expect((await w.as(w.teacher).post('/training/courses', course())).status).toBe(403);
    const created = await w.as(w.admin).post('/training/courses', course());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id;
    expect(created.body.data).toMatchObject({ status: 'draft', version: 1 });
    // Not visible to learners or assignable until published.
    expect((await w.as(w.teacher).get(`/training/courses/${id}`)).status).toBe(404);
    expect(
      (
        await w.as(w.admin).post('/training/assignments', {
          courseId: id,
          target: { type: 'role', role: 'teacher' },
          dueDate: '2030-01-31',
        })
      ).body.error.code,
    ).toBe('COURSE_NOT_PUBLISHED');
    expect(
      (await w.as(w.admin).post(`/training/courses/${id}/status`, { status: 'published' })).body.data.status,
    ).toBe('published');
    const assigned = await w.as(w.admin).post('/training/assignments', {
      courseId: id,
      target: { type: 'role', role: 'teacher' },
      dueDate: '2030-01-31',
    });
    expect(assigned.status).toBe(201);
    await wait(100);
    expect((await w.as(w.teacher).get('/notifications')).body.data[0].type).toBe('training_assigned');
    expect((await w.as(w.cafeteria).get('/notifications')).body.data).toHaveLength(0);

    const mine = await w.as(w.teacher).get('/training/mine');
    expect(mine.body.data).toEqual([
      expect.objectContaining({ assigned: true, dueDate: '2030-01-31', status: 'not_started' }),
    ]);
    const learner = await w.as(w.teacher).get(`/training/courses/${id}`);
    expect(JSON.stringify(learner.body)).not.toMatch(/correct/i);
    expect(learner.body.data.modules[1].questions[0].multiple).toBe(true);
    expect((await w.as(w.teacher).get(`/training/courses/${id}/manage`)).status).toBe(403);

    const fail = await w
      .as(w.teacher)
      .post(`/training/courses/${id}/attempts`, { answers: ALL_RIGHT.slice(0, 2) });
    expect(fail.body.data).toMatchObject({ score: 50, passed: false, completion: null, questionCount: 4 });
    expect(JSON.stringify(fail.body)).not.toMatch(/q3|correctOptionIds/);
    expect((await w.as(w.teacher).get('/training/mine')).body.data[0].status).toBe('in_progress');
    const pass = await w.as(w.teacher).post(`/training/courses/${id}/attempts`, { answers: ALL_RIGHT });
    expect(pass.body.data).toMatchObject({ score: 100, passed: true });
    const completion = pass.body.data.completion;
    expect(completion.recordNumber).toMatch(/^TRN-\d{4}-000001$/);
    expect(completion.expiresOn).toBe(addMonths(completion.completedOn, 12));
    expect((await w.as(w.teacher).get('/training/mine')).body.data[0].status).toBe('completed');
    expect((await w.as(w.teacher).get(`/training/completions/${completion.id}`)).body.data.recordNumber).toBe(
      completion.recordNumber,
    );
    expect((await w.as(w.teacherB).get(`/training/completions/${completion.id}`)).status).toBe(404);
    expect((await w.as(w.admin).get(`/training/completions/${completion.id}`)).status).toBe(200);
    expect(
      (
        await w
          .as(w.teacher)
          .post(`/training/courses/${id}/attempts`, { answers: [{ questionId: 'zz', optionIds: [] }] })
      ).status,
    ).toBe(422);

    // Completions are immutable except voiding with a reason.
    const doc = await TrainingCompletion.findOne({ schoolId: w.school._id, _id: completion.id });
    doc.score = 50;
    await expect(doc.save()).rejects.toBeInstanceOf(CompletionImmutableError);
    await expect(
      TrainingCompletion.deleteOne({ schoolId: w.school._id, _id: completion.id }),
    ).rejects.toBeInstanceOf(CompletionImmutableError);
    expect((await w.as(w.admin).post(`/training/completions/${completion.id}/void`, {})).status).toBe(422);
    const voided = await w
      .as(w.admin)
      .post(`/training/completions/${completion.id}/void`, { reason: 'Entered for the wrong person' });
    expect(voided.body.data).toMatchObject({ voided: true, voidReason: 'Entered for the wrong person' });

    // Compliance: teacher A not started again (void), teacher B not started.
    const report = await w.as(w.admin).get('/training/compliance', { courseId: id });
    expect(report.body.data.total).toBe(2);
    expect(report.body.data.rows.map((r) => r.status).sort()).toEqual(['in_progress', 'not_started']);

    // Editing published content bumps the version; completions keep the version they passed.
    const edited = await w
      .as(w.admin)
      .put(`/training/courses/${id}`, course({ title: 'Allergy awareness v2 (fictional)' }));
    expect(edited.body.data.version).toBe(2);
    const again = await w.as(w.teacher).post(`/training/courses/${id}/attempts`, { answers: ALL_RIGHT });
    expect(again.body.data.completion.courseVersion).toBe(2);
  });

  it('reminders for overdue and expiring training are sent once, even when the job runs repeatedly', async () => {
    const w = await world();
    const id = (await w.as(w.admin).post('/training/courses', course({ renewalIntervalMonths: 1 }))).body.data
      .id;
    await w.as(w.admin).post(`/training/courses/${id}/status`, { status: 'published' });
    await w.as(w.admin).post('/training/assignments', {
      courseId: id,
      target: { type: 'role', role: 'teacher' },
      dueDate: '2020-01-01',
    });
    // Teacher A passes (expires in one month); teacher B is overdue.
    await w.as(w.teacher).post(`/training/courses/${id}/attempts`, { answers: ALL_RIGHT });
    await wait(100);
    await Notification.deleteMany({ schoolId: w.school._id });
    // A few days on, the one-month completion is inside the 30-day warning window.
    const soon = new Date(Date.now() + 5 * 86400_000);
    const first = await runTrainingMaintenance(soon);
    const second = await runTrainingMaintenance(soon);
    expect(first).toMatchObject({ overdue: 1, expiring: 1 });
    expect(second).toEqual({ overdue: 0, expiring: 0 });
    const [a, b] = await Promise.all([
      Notification.find({ schoolId: w.school._id, userId: w.teacher.user._id }).lean(),
      Notification.find({ schoolId: w.school._id, userId: w.teacherB.user._id }).lean(),
    ]);
    expect(a.map((n) => n.type)).toEqual(['training_expiring']);
    expect(b.map((n) => n.type)).toEqual(['training_overdue']);
    // Concurrent runs also send each reminder once.
    await Notification.deleteMany({ schoolId: w.school._id });
    const later = new Date(Date.now() + 40 * 86400_000);
    const results = await Promise.all([runTrainingMaintenance(later), runTrainingMaintenance(later)]);
    expect(results.reduce((n, r) => n + r.expiring, 0)).toBe(1);
    expect(await Notification.countDocuments({ schoolId: w.school._id, type: 'training_expiring' })).toBe(1);
  });
});
