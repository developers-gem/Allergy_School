import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';
import { School } from '../src/modules/schools/school.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { EmergencyGuide, GuidanceLockedError } from '../src/modules/guidance/guidance.models.js';
import { runGuideMaintenance } from '../src/modules/guidance/guides.service.js';

const app = makeApp();
const api = () => request(app);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

afterEach(() => setMockResponder(null));

async function person(school, roles, extra) {
  const user = await createUser();
  const membership = await addMember(school, user, roles, extra);
  const { accessToken } = await login(app, user);
  return { user, membership, token: accessToken, id: String(user._id) };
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
  });
  const admin = await person(school, ['school_admin']);
  const roomA = (await as(admin).post('/classrooms', { name: 'Room A' })).body.data;
  const roomB = (await as(admin).post('/classrooms', { name: 'Room B' })).body.data;
  const kid = (
    await as(admin).post('/students', {
      studentNumber: 'G-1',
      firstName: 'Juniper',
      lastName: 'Fictional',
      classroomId: roomA.id,
    })
  ).body.data;
  const nurse = await person(school, ['nurse']);
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
  const teacher2 = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
  const teacherB = await person(school, ['teacher'], { assignedClassroomIds: [roomB.id] });
  const cafeteria = await person(school, ['cafeteria']);
  return { school, base, as, admin, nurse, teacher, teacher2, teacherB, cafeteria, kid };
}

const PLAN = {
  content: {
    sections: [
      {
        key: 'warning_signs',
        title: 'Warning signs',
        paragraphs: [{ text: 'Hives, coughing or trouble breathing.' }],
      },
      {
        key: 'response_steps',
        title: 'What to do',
        paragraphs: [
          { text: 'Give the epinephrine auto-injector, then call 911.' },
          { text: 'Juniper keeps the auto-injector in the office cabinet.' },
          { text: 'Check lunch labels with the cafeteria before serving food.' },
        ],
      },
    ],
  },
  structured: {
    medications: [{ name: 'Epinephrine auto-injector', dose: '0.15 mg', route: 'IM', location: 'Office' }],
  },
  changeSummary: 'Initial plan',
};

async function approvePlan(w, body = PLAN) {
  const v = (await w.as(w.nurse).post(`/students/${w.kid.id}/plan/versions`, body)).body.data;
  await w.as(w.nurse).post(`/students/${w.kid.id}/plan/versions/${v.id}/submit`);
  const ok = await w.as(w.nurse).post(`/students/${w.kid.id}/plan/versions/${v.id}/approve`, {
    approvingAuthority: { name: 'Dr. Example (Fictional)', credential: 'MD', organization: 'Sample Clinic' },
    approvalDate: '2026-01-15',
    reviewDate: '2099-01-15',
    attestation: true,
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return ok.body.data;
}

function capture() {
  const seen = [];
  return {
    seen,
    async install() {
      const { generateStructured } = await import('../src/modules/ai/providers/mock.js');
      setMockResponder(async (req) => {
        seen.push(JSON.stringify(req));
        setMockResponder(null);
        const out = await generateStructured(req);
        await this.install();
        return out;
      });
    },
  };
}

describe('emergency guides', () => {
  it('sort the approved plan’s own paragraphs; a nurse approves; staff acknowledge and are reminded once', async () => {
    const w = await world();
    const noPlan = await w.as(w.teacher).post('/emergency-guides', { studentId: w.kid.id });
    expect(noPlan.body.error.code).toBe('NO_APPROVED_PLAN');
    await approvePlan(w);

    const cap = capture();
    await cap.install();
    const created = await w.as(w.teacher).post('/emergency-guides', { studentId: w.kid.id });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.aiStatus).toBe('succeeded');
    const guide = created.body.data.guide;
    const allText = guide.sections.flatMap((s) => s.paragraphs.map((p) => p.text));
    expect(allText.sort()).toEqual(
      PLAN.content.sections.flatMap((s) => s.paragraphs.map((p) => p.text)).sort(),
    );
    expect(guide.sections.find((s) => s.title === 'Medication location').paragraphs[0].text).toBe(
      'Juniper keeps the auto-injector in the office cabinet.',
    );
    // The child's name never left the platform.
    expect(cap.seen.join('')).not.toContain('Juniper');
    expect(cap.seen.join('')).toMatch(/⟦\d+⟧/);
    setMockResponder(null);

    // Output that drops a paragraph is rejected; the draft starts unsorted for a person to sort.
    setMockResponder(async () => ({
      model: 'mock-1',
      rawText: JSON.stringify({
        sections: [{ title: 'Warning signs', paragraphIds: [guide.sections[0].paragraphs[0].pid] }],
      }),
    }));
    const rejected = await w.as(w.teacher).post('/emergency-guides', { studentId: w.kid.id });
    expect(rejected.body.data.aiStatus).toBe('rejected_validation');
    expect(rejected.body.data.guide.sections.map((s) => [s.title, s.paragraphs.length])).toEqual([
      ['Other plan details', 4],
    ]);
    setMockResponder(null);
    // AI off: same result, nothing sent.
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const off = await w.as(w.teacher).post('/emergency-guides', { studentId: w.kid.id });
    expect(off.body.data.aiStatus).toBe('disabled');
    const draft = off.body.data.guide;
    // Only the newest draft remains open.
    expect(
      (await w.as(w.nurse).get('/emergency-guides', { studentId: w.kid.id })).body.data.map((g) => g.id),
    ).toEqual([draft.id]);

    const pids = draft.sections[0].paragraphs.map((p) => p.pid);
    const save = (sections) => w.as(w.teacher).put(`/emergency-guides/${draft.id}/sections`, { sections });
    expect((await save([{ title: 'Warning signs', paragraphIds: pids.slice(0, 2) }])).status).toBe(422);
    expect(
      (
        await save([
          { title: 'Warning signs', paragraphIds: [pids[0]] },
          { title: 'Response actions', paragraphIds: [pids[1], pids[3]] },
          { title: 'Medication location', paragraphIds: [pids[2]] },
        ])
      ).status,
    ).toBe(200);

    // Teachers draft; only plan approvers approve. Staff outside the class cannot see it.
    expect((await w.as(w.teacher).post(`/emergency-guides/${draft.id}/approve`)).status).toBe(403);
    expect((await w.as(w.teacherB).get(`/emergency-guides/${draft.id}`)).status).toBe(404);
    const approved = await w.as(w.nurse).post(`/emergency-guides/${draft.id}/approve`);
    expect(approved.body.data).toMatchObject({ status: 'approved', can: { edit: false } });
    expect((await save([{ title: 'Other plan details', paragraphIds: pids }])).body.error.code).toBe(
      'GUIDE_NOT_DRAFT',
    );
    const doc = await EmergencyGuide.findOne({ schoolId: w.school._id, _id: draft.id });
    doc.sections = [];
    await expect(doc.save()).rejects.toThrow(GuidanceLockedError);

    await wait(100);
    const told = await Notification.find({ schoolId: w.school._id, type: 'guide_approved' }).lean();
    expect(told.map((n) => String(n.userId)).sort()).toEqual(
      [w.admin.id, w.teacher.id, w.teacher2.id].sort(), // the nurse approved it
    );
    expect(told[0].title).toBe('An emergency guide needs your acknowledgement');

    await w.as(w.teacher).post(`/emergency-guides/${draft.id}/acknowledge`);
    const twice = await w.as(w.teacher).post(`/emergency-guides/${draft.id}/acknowledge`);
    expect(twice.body.data.acknowledgedAt).toBeTruthy();
    const full = (await w.as(w.nurse).get(`/emergency-guides/${draft.id}`)).body.data;
    expect(full.acknowledgements.filter((a) => a.acknowledgedAt).map((a) => a.userId)).toEqual([
      w.teacher.id,
    ]);

    // Reminder after a few days, once, only to those who have not acknowledged.
    const later = new Date(Date.now() + 4 * 86400_000);
    await runGuideMaintenance(later);
    await runGuideMaintenance(later);
    const reminded = await Notification.find({ schoolId: w.school._id, type: 'guide_ack_overdue' }).lean();
    expect(reminded.map((n) => String(n.userId)).sort()).toEqual(
      [w.admin.id, w.nurse.id, w.teacher2.id].sort(),
    );

    // A new plan version marks the guide as out of date.
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': true } });
    await approvePlan(w, { ...PLAN, changeSummary: 'Second version' });
    expect((await w.as(w.teacher).get(`/emergency-guides/${draft.id}`)).body.data.planChanged).toBe(true);

    const other = await world();
    expect(
      (await api().get(`${w.base}/emergency-guides/${draft.id}`).set(bearer(other.nurse.token))).status,
    ).toBe(404);
  });
});

describe('staff briefings', () => {
  it('a nurse labels, approves and sends a role briefing; recipients read and acknowledge it', async () => {
    const w = await world();
    await approvePlan(w);
    expect(
      (await w.as(w.teacher).post('/staff-briefings', { studentId: w.kid.id, targetRole: 'Cafeteria staff' }))
        .status,
    ).toBe(403);

    const created = await w
      .as(w.nurse)
      .post('/staff-briefings', { studentId: w.kid.id, targetRole: 'Cafeteria staff' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const b = created.body.data.briefing;
    expect(created.body.data.aiStatus).toBe('succeeded');
    expect(b.paragraphs).toHaveLength(4);
    expect(b.paragraphs.find((p) => p.text.startsWith('Check lunch labels')).focus).toBe(
      'Direct role responsibility',
    );

    // An invented paragraph id is rejected; the draft starts with every paragraph "unclear".
    setMockResponder(async () => ({
      model: 'mock-1',
      rawText: JSON.stringify({ paragraphs: [{ id: 'p_invented', focus: 'Direct role responsibility' }] }),
    }));
    const rejected = await w
      .as(w.nurse)
      .post('/staff-briefings', { studentId: w.kid.id, targetRole: 'Office staff' });
    expect(rejected.body.data.aiStatus).toBe('rejected_validation');
    expect(new Set(rejected.body.data.briefing.paragraphs.map((p) => p.focus))).toEqual(
      new Set(['Role assignment unclear']),
    );
    setMockResponder(null);

    const labels = b.paragraphs.map((p) => ({ id: p.pid, focus: 'Shared response awareness' }));
    expect(
      (await w.as(w.nurse).put(`/staff-briefings/${b.id}/labels`, { paragraphs: labels.slice(1) })).status,
    ).toBe(422);
    expect((await w.as(w.nurse).put(`/staff-briefings/${b.id}/labels`, { paragraphs: labels })).status).toBe(
      200,
    );

    const send = (userIds) => w.as(w.nurse).post(`/staff-briefings/${b.id}/distribute`, { userIds });
    expect((await send([w.cafeteria.id])).body.error.code).toBe('BRIEFING_NOT_APPROVED');
    expect((await w.as(w.nurse).post(`/staff-briefings/${b.id}/approve`, {})).status).toBe(422);
    expect(
      (await w.as(w.nurse).post(`/staff-briefings/${b.id}/approve`, { confirmedNurse: true })).body.data
        .status,
    ).toBe('nurse_approved');
    expect(
      (await w.as(w.nurse).put(`/staff-briefings/${b.id}/labels`, { paragraphs: labels })).body.error.code,
    ).toBe('BRIEFING_NOT_DRAFT');
    expect((await send([w.kid.id])).status).toBe(422);
    const sent = await send([w.cafeteria.id]);
    expect(sent.body.data.status).toBe('distributed');
    await wait(100);
    expect(
      await Notification.countDocuments({
        schoolId: w.school._id,
        userId: w.cafeteria.user._id,
        type: 'briefing_distributed',
      }),
    ).toBe(1);

    // The cafeteria worker cannot normally read plans, but reads the briefing the nurse chose to send.
    const inbox = (await w.as(w.cafeteria).get('/staff-briefings/inbox')).body.data;
    expect(inbox.map((x) => x.id)).toEqual([b.id]);
    const seen = (await w.as(w.cafeteria).get(`/staff-briefings/${b.id}`)).body.data;
    expect(seen.paragraphs).toHaveLength(4);
    expect(seen).not.toHaveProperty('ai');
    expect(seen).not.toHaveProperty('recipients');
    expect((await w.as(w.cafeteria).get(`/students/${w.kid.id}/plan`)).status).toBe(403);
    const ack = await w.as(w.cafeteria).post(`/staff-briefings/${b.id}/acknowledge`);
    expect(ack.body.data.acknowledgedAt).toBeTruthy();
    expect((await w.as(w.teacherB).get(`/staff-briefings/${b.id}`)).status).toBe(404);
    expect((await w.as(w.teacherB).post(`/staff-briefings/${b.id}/acknowledge`)).status).toBe(404);
    const manager = (await w.as(w.nurse).get(`/staff-briefings/${b.id}`)).body.data;
    expect(manager.recipients).toMatchObject([{ userId: w.cafeteria.id }]);
    expect(manager.recipients[0].acknowledgedAt).toBeTruthy();
  });
});

describe('staff plan questions', () => {
  it('drafts privately with citations, goes to the nurse on request, and is refused during an emergency', async () => {
    const w = await world();
    expect(
      (await w.as(w.teacher).post('/staff-plan-questions', { studentId: w.kid.id, question: 'Where?' })).body
        .error.code,
    ).toBe('NO_APPROVED_PLAN');
    await approvePlan(w);
    const ask = (question, who = w.teacher) =>
      w.as(who).post('/staff-plan-questions', { studentId: w.kid.id, question });
    const res = await ask('Where is the auto-injector kept?');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const q = res.body.data.question;
    expect(q.status).toBe('private_draft');
    expect(q.draft.citations.length).toBeGreaterThan(0);
    expect(q.draft.citations[0].text).toBeTruthy();

    // Private until the asker sends it.
    expect((await w.as(w.nurse).get(`/staff-plan-questions/${q.id}`)).status).toBe(404);
    expect((await w.as(w.nurse).get('/staff-plan-questions', { scope: 'review' })).body.data).toEqual([]);
    expect((await w.as(w.teacher).get('/staff-plan-questions', { scope: 'review' })).status).toBe(403);
    await w.as(w.teacher).post(`/staff-plan-questions/${q.id}/submit`);
    expect(
      (await w.as(w.nurse).get('/staff-plan-questions', { scope: 'review' })).body.data.map((x) => x.id),
    ).toEqual([q.id]);
    const review = (body) => w.as(w.nurse).post(`/staff-plan-questions/${q.id}/review`, body);
    expect(
      (await review({ decision: 'approve', answer: 'In the office.', citations: ['p_nope'] })).status,
    ).toBe(422);
    const full = (await w.as(w.nurse).get(`/staff-plan-questions/${q.id}`)).body.data;
    const pid = full.plan.sections[1].paragraphs[1].pid;
    expect(
      (await review({ decision: 'approve', answer: 'In the office cabinet.', citations: [pid] })).body.data
        .status,
    ).toBe('approved');
    await wait(100);
    expect(
      await Notification.countDocuments({
        schoolId: w.school._id,
        userId: w.teacher.user._id,
        type: 'staff_question_reviewed',
      }),
    ).toBe(1);
    const mine = (await w.as(w.teacher).get(`/staff-plan-questions/${q.id}`)).body.data;
    expect(mine.review).toMatchObject({ answer: 'In the office cabinet.', citations: [{ pid }] });

    // Not in the plan.
    const outside = await ask('Can the class have a cooking day?');
    expect(outside.body.data.question.draft).toMatchObject({ notInPlan: true, citations: [] });

    // Ungrounded output and AI off: the question goes straight to the nurse.
    setMockResponder(async () => ({
      model: 'mock-1',
      rawText: JSON.stringify({
        answer: 'Give a second dose.',
        citations: ['p_fake'],
        notInPlan: false,
        reviewNotes: [],
      }),
    }));
    const bad = await ask('What if it happens again?');
    expect(bad.body.data).toMatchObject({
      aiStatus: 'rejected_validation',
      question: { status: 'submitted', draft: null },
    });
    setMockResponder(null);
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const off = await ask('Who carries the kit on trips?');
    expect(off.body.data).toMatchObject({ aiStatus: 'disabled', question: { status: 'submitted' } });
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': true } });

    // During an active emergency: refused before any AI call.
    const started = await w.as(w.teacher).post('/emergency', { studentId: w.kid.id, location: 'Room A' });
    expect(started.status).toBe(201);
    const calls = await AiRequest.countDocuments({ schoolId: w.school._id });
    const blocked = await ask('What do I do now?');
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('INCIDENT_ACTIVE');
    expect(await AiRequest.countDocuments({ schoolId: w.school._id })).toBe(calls);

    expect((await ask('Where?', w.teacherB)).status).toBe(404);
    const other = await world();
    expect(
      (await api().get(`${w.base}/staff-plan-questions/${q.id}`).set(bearer(other.teacher.token))).status,
    ).toBe(404);
  });
});
