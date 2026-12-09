import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import { School } from '../src/modules/schools/school.model.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import {
  PlanTranslation,
  TranslationLockedError,
} from '../src/modules/translations/plan-translation.model.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';

const app = makeApp();
const api = () => request(app);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

afterEach(() => setMockResponder(null));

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
  const mk = async (n, room, firstName) =>
    (
      await as(admin).post('/students', {
        studentNumber: `Q-${n}`,
        firstName,
        lastName: 'Fictional',
        classroomId: room.id,
      })
    ).body.data;
  const kidA = await mk(1, roomA, 'Juniper');
  const kidB = await mk(2, roomB, 'Rowan');
  const nurse = await person(school, ['nurse']);
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
  const teacherB = await person(school, ['teacher'], { assignedClassroomIds: [roomB.id] });
  const famA = await person(school, ['guardian']);
  const famA2 = await person(school, ['guardian']);
  const famB = await person(school, ['guardian']);
  for (const [fam, kid] of [
    [famA, kidA],
    [famA2, kidA],
    [famB, kidB],
  ])
    await StudentGuardian.create({
      schoolId: school._id,
      studentId: kid.id,
      userId: fam.user._id,
      relationship: 'parent',
    });
  return { school, base, as, admin, nurse, teacher, teacherB, famA, famA2, famB, kidA, kidB };
}

const planBody = (extra = {}) => ({
  content: {
    sections: [
      {
        key: 'warning_signs',
        title: 'Warning signs',
        paragraphs: [{ text: 'Hives or swelling of lips.' }, { text: 'Trouble breathing or coughing.' }],
      },
      {
        key: 'response_steps',
        title: 'What to do',
        paragraphs: [
          { text: 'Give Epinephrine auto-injector 0.15 mg, then call 911.' },
          { text: 'If Juniper seems unwell, call the nurse on 555-0100.' },
        ],
      },
    ],
  },
  structured: {
    medications: [
      { name: 'Epinephrine auto-injector', dose: '0.15 mg', route: 'IM', location: 'Nurse office' },
    ],
  },
  changeSummary: 'Initial plan',
  ...extra,
});
const approval = {
  approvingAuthority: { name: 'Dr. Example (Fictional)', credential: 'MD', organization: 'Sample Clinic' },
  approvalDate: '2026-01-15',
  reviewDate: '2099-01-15',
  attestation: true,
};

async function approvePlan(w, body = planBody()) {
  const v = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, body)).body.data;
  await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/submit`);
  const ok = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, approval);
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return ok.body.data;
}
const pidOf = (version, text) =>
  version.content.sections.flatMap((s) => s.paragraphs).find((p) => p.text.startsWith(text)).pid;

/** Every route a family member can call that could carry question or translation data. */
async function everythingFamilySees(w, who, kid) {
  const bodies = await Promise.all([
    w.as(who).get(`/family/students/${kid.id}/plan-questions`),
    w.as(who).get(`/family/students/${kid.id}/plan-translations`),
    w.as(who).get(`/family/students/${kid.id}`),
    w.as(who).get('/family/overview'),
    w.as(who).get('/notifications'),
    w.as(who).get('/threads'),
  ]);
  return JSON.stringify(bodies.map((r) => r.body));
}

describe('plan questions', () => {
  it('guardian asks → AI drafts with citations → nurse edits and releases → guardian reads; families never see drafts', async () => {
    const w = await world();
    const ask = { question: 'What should I do about trouble breathing?' };
    expect(
      (await w.as(w.famA).post(`/family/students/${w.kidA.id}/plan-questions`, ask)).body.error.code,
    ).toBe('NO_APPROVED_PLAN');
    const version = await approvePlan(w);
    expect((await w.as(w.famB).post(`/family/students/${w.kidA.id}/plan-questions`, ask)).status).toBe(404);
    expect((await w.as(w.teacher).post(`/family/students/${w.kidA.id}/plan-questions`, ask)).status).toBe(
      403,
    );
    const asked = await w.as(w.famA).post(`/family/students/${w.kidA.id}/plan-questions`, ask);
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const qid = asked.body.data.id;
    expect(asked.body.data).toEqual({
      id: qid,
      studentId: w.kidA.id,
      question: ask.question,
      language: 'en',
      status: 'waiting',
      answer: null,
      closedReason: '',
      createdAt: expect.any(String),
    });
    await wait(100);
    expect((await w.as(w.nurse).get('/notifications')).body.data[0]).toMatchObject({
      type: 'plan_question_submitted',
    });
    expect(JSON.stringify((await w.as(w.nurse).get('/notifications')).body)).not.toMatch(
      /trouble breathing/i,
    );

    // Staff queue, scoped; families and teachers cannot reach staff routes.
    expect((await w.as(w.nurse).get('/plan-questions')).body.data.map((q) => q.id)).toEqual([qid]);
    for (const who of [w.famA, w.teacher]) {
      expect((await w.as(who).get('/plan-questions')).status).toBe(403);
      expect((await w.as(who).get(`/plan-questions/${qid}`)).status).toBe(403);
      expect((await w.as(who).post(`/plan-questions/${qid}/draft`)).status).toBe(403);
    }

    // AI draft: grounded in the plan, names and phone numbers never sent.
    let sent = '';
    setMockResponder((req) => {
      sent = req.input.text;
      const breathing = req.meta.paragraphs.find((p) => /breathing/.test(p.text));
      return {
        model: 'mock-1',
        rawText: JSON.stringify({
          answer: `AI-SUGGESTION: ${breathing.text}`,
          citations: [breathing.pid],
          notInPlan: false,
          reviewNotes: [],
        }),
      };
    });
    const drafted = await w.as(w.nurse).post(`/plan-questions/${qid}/draft`);
    expect(drafted.body.data.aiStatus).toBe('succeeded');
    expect(sent).not.toMatch(/Juniper|555-0100/);
    expect(sent).toMatch(/⟦\d⟧/);
    const breathingPid = pidOf(version, 'Trouble breathing');
    expect(drafted.body.data.question.draft).toMatchObject({ citations: [breathingPid], notInPlan: false });
    expect(drafted.body.data.question.status).toBe('drafted');

    // Nurse edits; invalid citations are refused.
    expect(
      (await w.as(w.nurse).put(`/plan-questions/${qid}/draft`, { text: 'x', citations: ['p_nope'] })).status,
    ).toBe(422);
    expect(
      (await w.as(w.nurse).put(`/plan-questions/${qid}/draft`, { text: 'x', citations: [] })).status,
    ).toBe(422);
    const saved = await w.as(w.nurse).put(`/plan-questions/${qid}/draft`, {
      text: 'NURSE-EDITED: the plan lists trouble breathing as a warning sign. Follow the steps in the plan.',
      citations: [breathingPid],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    // Before release, no family member (asker, other guardian, other family) sees the draft.
    for (const [who, kid] of [
      [w.famA, w.kidA],
      [w.famA2, w.kidA],
      [w.famB, w.kidB],
    ]) {
      const seen = await everythingFamilySees(w, who, kid);
      expect(seen).not.toMatch(/AI-SUGGESTION|NURSE-EDITED|reviewNotes|aiRun|"drafted"/);
    }
    expect((await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-questions`)).body.data[0].status).toBe(
      'waiting',
    );

    // Release needs planQuestion.release.
    expect((await w.as(w.teacher).post(`/plan-questions/${qid}/release`)).status).toBe(403);
    const released = await w.as(w.nurse).post(`/plan-questions/${qid}/release`);
    expect(released.body.data.status).toBe('released');
    expect((await w.as(w.nurse).post(`/plan-questions/${qid}/release`)).body.error.code).toBe(
      'QUESTION_NOT_OPEN',
    );
    const famView = (await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-questions`)).body.data[0];
    expect(famView).toMatchObject({
      status: 'answered',
      answer: {
        text: expect.stringMatching(/^NURSE-EDITED/),
        notInPlan: false,
        citations: [{ pid: breathingPid, text: 'Trouble breathing or coughing.' }],
      },
    });
    expect(JSON.stringify(famView)).not.toMatch(/AI-SUGGESTION|releasedBy/);
    // Another guardian does not see someone else's question.
    expect((await w.as(w.famA2).get(`/family/students/${w.kidA.id}/plan-questions`)).body.data).toEqual([]);
    await wait(100);
    expect((await w.as(w.famA).get('/notifications')).body.data[0]).toMatchObject({
      type: 'plan_question_answered',
      title: 'Your question was answered',
    });
  });

  it('works with AI off, rejects ungrounded AI output, and refuses release after the plan changes', async () => {
    const w = await world();
    await approvePlan(w);
    const q1 = (
      await w
        .as(w.famA)
        .post(`/family/students/${w.kidA.id}/plan-questions`, { question: 'Can she bring cake?' })
    ).body.data.id;

    // Ungrounded: cites a paragraph the plan does not have → nothing kept.
    setMockResponder(() => ({
      model: 'mock-1',
      rawText: JSON.stringify({
        answer: 'Invented',
        citations: ['p_invented'],
        notInPlan: false,
        reviewNotes: [],
      }),
    }));
    const bad = await w.as(w.nurse).post(`/plan-questions/${q1}/draft`);
    expect(bad.body.data).toMatchObject({
      aiStatus: 'rejected_validation',
      aiErrorCode: 'AI_OUTPUT_UNGROUNDED',
    });
    expect(bad.body.data.question.draft).toMatchObject({ text: '', ai: null });
    expect(bad.body.data.question.status).toBe('submitted');
    setMockResponder(null);

    // The development provider reports "not in plan" when nothing matches.
    const none = await w.as(w.nurse).post(`/plan-questions/${q1}/draft`);
    expect(none.body.data.question.draft).toMatchObject({ notInPlan: true, citations: [] });

    // AI off for the school: generating does nothing, the nurse writes and releases by hand.
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const q2 = (
      await w.as(w.famA).post(`/family/students/${w.kidA.id}/plan-questions`, {
        question: 'Where is the auto-injector kept?',
      })
    ).body.data.id;
    const off = await w.as(w.nurse).post(`/plan-questions/${q2}/draft`);
    expect(off.body.data).toMatchObject({ aiStatus: 'disabled', aiErrorCode: 'AI_DISABLED_FOR_SCHOOL' });
    expect(off.body.data.question.draft.ai).toBeNull();
    expect((await w.as(w.nurse).post(`/plan-questions/${q2}/release`)).body.error.code).toBe('NO_DRAFT');
    await w.as(w.nurse).put(`/plan-questions/${q2}/draft`, {
      text: 'It is kept in the nurse office.',
      citations: [],
      notInPlan: true,
    });
    expect((await w.as(w.nurse).post(`/plan-questions/${q2}/release`)).body.data.status).toBe('released');
    expect(
      (await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-questions`)).body.data[0],
    ).toMatchObject({
      status: 'answered',
      answer: { notInPlan: true, citations: [] },
    });

    // Plan changes after the draft was saved: release is refused until it is saved again.
    const plan = (await w.as(w.nurse).get(`/students/${w.kidA.id}/plan`)).body.data;
    const pid = plan.current.content.sections[0].paragraphs[0].pid;
    await w.as(w.nurse).put(`/plan-questions/${q1}/draft`, { text: 'See the plan.', citations: [pid] });
    await approvePlan(w, planBody({ changeSummary: 'Updated' }));
    expect((await w.as(w.nurse).post(`/plan-questions/${q1}/release`)).body.error.code).toBe('PLAN_CHANGED');
    expect((await w.as(w.nurse).get(`/plan-questions/${q1}`)).body.data.planChanged).toBe(true);

    // Close without an answer.
    expect(
      (await w.as(w.nurse).post(`/plan-questions/${q1}/close`, { reason: 'Answered by phone' })).body.data
        .status,
    ).toBe('closed');
    expect(
      (await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-questions`)).body.data.find(
        (q) => q.id === q1,
      ),
    ).toMatchObject({
      status: 'closed',
      closedReason: 'Answered by phone',
      answer: null,
    });
    // AI runs record status only, never text.
    const runs = await AiRequest.find({ schoolId: w.school._id, task: 'plan_answer' }).lean();
    expect(runs.map((r) => r.status).sort()).toEqual(['disabled', 'rejected_validation', 'succeeded']);
    expect(JSON.stringify(runs)).not.toMatch(/cake|Invented/);
  });
});

describe('plan translations', () => {
  it('flags fidelity problems, blocks approval until fixed or overridden, and only releases reach families', async () => {
    const w = await world();
    const version = await approvePlan(w);
    let sent = '';
    // A "translation" that changes the dose in one paragraph and drops the phone number in another.
    setMockResponder((req) => {
      sent = req.input.text;
      return {
        model: 'mock-1',
        rawText: JSON.stringify({
          paragraphs: req.meta.paragraphs.map((p) => ({
            id: p.pid,
            text: /0\.15/.test(p.text)
              ? 'Dé Epinephrine auto-injector 1.5 mg, luego llame al 911.'
              : /unwell/.test(p.text)
                ? `Si ${p.text.match(/⟦\d⟧/)[0]} se siente mal, llame a la enfermera.`
                : `[es] ${p.text}`,
          })),
          reviewNotes: ['Fictional note'],
        }),
      };
    });
    expect(
      (await w.as(w.teacher).post(`/students/${w.kidA.id}/plan-translations`, { language: 'es' })).status,
    ).toBe(403);
    expect(
      (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan-translations`, { language: 'en' })).status,
    ).toBe(422);
    const created = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan-translations`, { language: 'es' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(sent).not.toMatch(/Juniper|555-0100/);
    const t = created.body.data;
    const dosePid = pidOf(version, 'Give Epinephrine');
    const phonePid = pidOf(version, 'If Juniper');
    const byPid = (x, pid) => x.paragraphs.find((p) => p.pid === pid);
    expect(byPid(t, dosePid).flags).toEqual(['numbers']);
    expect(byPid(t, phonePid).flags).toEqual(['numbers', 'contacts']);
    expect(byPid(t, phonePid).finalText).toBe('Si Juniper se siente mal, llame a la enfermera.');
    expect(t.paragraphs.find((p) => p.pid === 't_warning_signs')).toMatchObject({
      kind: 'title',
      finalText: '[es] Warning signs',
      flags: [],
    });
    expect(t.blockers.sort()).toEqual([dosePid, phonePid].sort());
    expect(
      (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan-translations`, { language: 'es' })).body.error
        .code,
    ).toBe('TRANSLATION_EXISTS');

    const blocked = await w.as(w.nurse).post(`/plan-translations/${t.id}/approve`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('TRANSLATION_BLOCKED');
    expect(await everythingFamilySees(w, w.famA, w.kidA)).not.toMatch(/\[es\]|Si Juniper/);

    // Fix the dose by editing; accept the other paragraph with a reason.
    const fixed = await w.as(w.nurse).put(`/plan-translations/${t.id}/paragraphs/${dosePid}`, {
      finalText: 'Dé Epinephrine auto-injector 0.15 mg, luego llame al 911.',
    });
    expect(byPid(fixed.body.data, dosePid).flags).toEqual([]);
    expect(
      (await w.as(w.nurse).post(`/plan-translations/${t.id}/paragraphs/${dosePid}/override`, { reason: 'x' }))
        .body.error.code,
    ).toBe('NOT_FLAGGED');
    expect(
      (
        await w
          .as(w.teacher)
          .post(`/plan-translations/${t.id}/paragraphs/${phonePid}/override`, { reason: 'x' })
      ).status,
    ).toBe(403);
    const over = await w.as(w.nurse).post(`/plan-translations/${t.id}/paragraphs/${phonePid}/override`, {
      reason: 'Reviewer prefers families to call the office number on the cover sheet',
    });
    expect(byPid(over.body.data, phonePid).override).toMatchObject({ flags: ['numbers', 'contacts'] });
    // Editing an overridden paragraph re-checks it and drops the override.
    const reEdited = await w.as(w.nurse).put(`/plan-translations/${t.id}/paragraphs/${phonePid}`, {
      finalText: 'Si Juniper se siente mal, llame a la enfermera al 555-0100.',
    });
    expect(byPid(reEdited.body.data, phonePid)).toMatchObject({ flags: [], override: null });

    const approved = await w.as(w.nurse).post(`/plan-translations/${t.id}/approve`);
    expect(approved.body.data.status).toBe('approved');
    expect(
      (await w.as(w.nurse).put(`/plan-translations/${t.id}/paragraphs/${dosePid}`, { finalText: 'x 0.15' }))
        .body.error.code,
    ).toBe('TRANSLATION_LOCKED');
    const doc = await PlanTranslation.findOne({ schoolId: w.school._id, _id: t.id });
    doc.paragraphs[0].finalText = 'tampered';
    await expect(doc.save()).rejects.toBeInstanceOf(TranslationLockedError);
    // Approved but not released: still invisible to families.
    expect((await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-translations`)).body.data).toEqual([]);

    const released = await w.as(w.nurse).post(`/plan-translations/${t.id}/release`);
    expect(released.body.data.status).toBe('released');
    const fam = (await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-translations`)).body.data;
    expect(fam).toHaveLength(1);
    expect(fam[0]).toMatchObject({ language: 'es', languageName: 'Spanish', direction: 'ltr' });
    expect(fam[0].sections[1]).toEqual({
      key: 'response_steps',
      title: '[es] What to do',
      paragraphs: [
        { pid: dosePid, text: 'Dé Epinephrine auto-injector 0.15 mg, luego llame al 911.' },
        { pid: phonePid, text: 'Si Juniper se siente mal, llame a la enfermera al 555-0100.' },
      ],
    });
    expect(JSON.stringify(fam)).not.toMatch(/aiText|flags|override|sourceText|1\.5 mg/);
    expect((await w.as(w.famB).get(`/family/students/${w.kidA.id}/plan-translations`)).status).toBe(404);
    await wait(100);
    for (const who of [w.famA, w.famA2]) {
      expect((await w.as(who).get('/notifications')).body.data.map((n) => n.type)).toContain(
        'translation_released',
      );
    }

    // A new approved plan version hides the old translation from families.
    await approvePlan(w, planBody({ changeSummary: 'v2' }));
    expect((await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-translations`)).body.data).toEqual([]);
  });

  it('works with AI off: every paragraph starts empty and a reviewer writes the translation', async () => {
    const w = await world();
    await approvePlan(w);
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': false } });
    const t = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan-translations`, { language: 'fr' })).body
      .data;
    expect(t.aiRun).toMatchObject({ status: 'disabled' });
    expect(t.paragraphs.every((p) => p.finalText === '' && p.aiText === '')).toBe(true);
    expect(t.emptyCount).toBe(t.paragraphCount);
    expect((await w.as(w.nurse).post(`/plan-translations/${t.id}/approve`)).body.error.code).toBe(
      'TRANSLATION_BLOCKED',
    );
    let latest;
    for (const p of t.paragraphs)
      latest = (
        await w
          .as(w.nurse)
          .put(`/plan-translations/${t.id}/paragraphs/${p.pid}`, { finalText: `(fr) ${p.sourceText}` })
      ).body.data;
    expect(latest.blockers).toEqual([]);
    expect((await w.as(w.nurse).post(`/plan-translations/${t.id}/approve`)).body.data.status).toBe(
      'approved',
    );
    const rel = await w.as(w.nurse).post(`/plan-translations/${t.id}/release`);
    expect(rel.body.data?.status, JSON.stringify(rel.body)).toBe('released');
    expect(
      (await w.as(w.famA).get(`/family/students/${w.kidA.id}/plan-translations`)).body.data[0].language,
    ).toBe('fr');

    // A newer release replaces the older one; drafts can be discarded.
    const t2 = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan-translations`, { language: 'fr' })).body
      .data;
    expect((await w.as(w.nurse).del(`/plan-translations/${t2.id}`)).body.data).toEqual({ discarded: true });
    expect((await w.as(w.nurse).del(`/plan-translations/${t.id}`)).body.error.code).toBe(
      'TRANSLATION_LOCKED',
    );
    // Out-of-scope staff cannot reach the translation.
    expect((await w.as(w.teacherB).get(`/plan-translations/${t.id}`)).status).toBe(403);
  });
});

describe('family overview', () => {
  it('summarises each linked child and unread counts, for guardians only', async () => {
    const w = await world();
    await approvePlan(w);
    await w
      .as(w.famA)
      .post(`/family/students/${w.kidA.id}/plan-questions`, { question: 'A fictional question?' });
    await w.as(w.nurse).post('/threads', {
      kind: 'family_school',
      studentId: w.kidA.id,
      subject: 'Hello',
      body: 'Fictional hello',
    });
    await wait(150);
    const res = await w.as(w.famA).get('/family/overview');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      unreadMessages: 1,
      unreadNotifications: 1,
      children: [
        {
          student: { id: w.kidA.id, firstName: 'Juniper' },
          plan: { status: 'approved', versionNumber: 1, reviewDate: '2099-01-15' },
          verifiedAllergies: 0,
          openUpdates: 0,
          questions: { waiting: 1, answered: 0 },
          translations: [],
        },
      ],
    });
    expect((await w.as(w.famB).get('/family/overview')).body.data.children.map((c) => c.student.id)).toEqual([
      w.kidB.id,
    ]);
    expect((await w.as(w.nurse).get('/family/overview')).status).toBe(404);
  });
});
