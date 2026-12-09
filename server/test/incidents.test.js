import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import * as reportPrompt from '../src/modules/ai/prompts/incident-report.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import { School } from '../src/modules/schools/school.model.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import {
  Incident,
  IncidentAddendum,
  IncidentEvent,
  IncidentRecordLockedError,
  IncidentReport,
} from '../src/modules/incidents/incident.models.js';
import { runDrillMaintenance } from '../src/modules/incidents/drills.service.js';
import { subscribe } from '../src/modules/realtime/bus.js';
import { outbox } from '../src/services/mailer.js';
import { NOTIFICATION_TYPES } from '@allergy-school/shared';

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
  });
  const admin = await person(school, ['school_admin']);
  const roomA = (await as(admin).post('/classrooms', { name: 'Room A' })).body.data;
  const roomB = (await as(admin).post('/classrooms', { name: 'Room B' })).body.data;
  const mk = async (n, room, firstName) => {
    const res = await as(admin).post('/students', {
      studentNumber: `I-${n}`,
      firstName,
      lastName: 'Fictional',
      classroomId: room.id,
      emergencyContacts: [
        { name: 'Pat Contactperson', relationship: 'parent', phone: '555-0123', priority: 1 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data;
  };
  const kidA = await mk(1, roomA, 'Juniper');
  const kidB = await mk(2, roomB, 'Rowan');
  const nurse = await person(school, ['nurse']);
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
  const teacherB = await person(school, ['teacher'], { assignedClassroomIds: [roomB.id] });
  const cafeteria = await person(school, ['cafeteria']);
  const famA = await person(school, ['guardian']);
  const famB = await person(school, ['guardian']);
  for (const [fam, kid] of [
    [famA, kidA],
    [famB, kidB],
  ])
    await StudentGuardian.create({
      schoolId: school._id,
      studentId: kid.id,
      userId: fam.user._id,
      relationship: 'parent',
    });
  return {
    school,
    base,
    as,
    admin,
    nurse,
    teacher,
    teacherB,
    cafeteria,
    famA,
    famB,
    kidA,
    kidB,
    roomA,
    roomB,
  };
}

async function approvePlan(w) {
  const body = {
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
            { text: 'Call the nurse.' },
          ],
        },
      ],
    },
    structured: {
      medications: [{ name: 'Epinephrine auto-injector', dose: '0.15 mg', route: 'IM', location: 'Office' }],
    },
    changeSummary: 'Initial plan',
  };
  const v = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, body)).body.data;
  await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/submit`);
  const ok = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, {
    approvingAuthority: { name: 'Dr. Example (Fictional)', credential: 'MD', organization: 'Sample Clinic' },
    approvalDate: '2026-01-15',
    reviewDate: '2099-01-15',
    attestation: true,
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
}

/** Every route a family member can call that could carry incident data. */
async function everythingFamilySees(w, who, kid) {
  const bodies = await Promise.all([
    w.as(who).get(`/family/students/${kid.id}/incidents`),
    w.as(who).get(`/family/students/${kid.id}`),
    w.as(who).get('/family/overview'),
    w.as(who).get('/notifications'),
  ]);
  for (const b of bodies) expect(b.status, JSON.stringify(b.body)).toBe(200);
  return JSON.stringify(bodies.map((r) => r.body));
}

async function startEmergency(w, who, kid, location = 'Lunch hall') {
  const res = await w.as(who).post('/emergency', { studentId: kid.id, location });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
}

describe('emergency mode', () => {
  it('runs with no AI: a teacher starts it, staff record steps, the nurse is alerted, and it ends', async () => {
    const w = await world();
    await approvePlan(w);
    const nurseSignals = [];
    const unsubscribe = subscribe(w.school._id, w.nurse.user._id, (e) => nurseSignals.push(e));

    const { incidentId, joined } = await startEmergency(w, w.teacher, w.kidA);
    expect(joined).toBe(false);
    const view = (await w.as(w.teacher).get(`/incidents/${incidentId}/emergency`)).body.data;
    expect(view.access).toBe('normal');
    expect(view.plan.sections.map((s) => s.title)).toEqual(['Warning signs', 'What to do']);
    expect(view.contacts[0]).toMatchObject({ name: 'Pat Contactperson', phone: '555-0123' });
    expect(view.incident.reference).toMatch(/^INC-\d{4}-\d{6}$/);
    expect(view.incident.events.map((e) => e.type)).toEqual(['started']);
    expect(view.incident.status).toBe('active');

    // Cafeteria staff cannot normally read the plan. Starting emergency mode for the same child joins
    // the active emergency and shows the plan for as long as it is active (audited once).
    const joinedRes = await startEmergency(w, w.cafeteria, w.kidA);
    expect(joinedRes).toEqual({ incidentId, joined: true });
    const cafView = (await w.as(w.cafeteria).get(`/incidents/${incidentId}/emergency`)).body.data;
    expect(cafView.access).toBe('emergency');
    expect(cafView.plan.sections).toHaveLength(2);
    await w.as(w.cafeteria).get(`/incidents/${incidentId}/emergency`);
    expect(
      await AuditLog.countDocuments({
        action: 'incident.emergency_access',
        entity: { type: 'Incident', id: incidentId },
      }),
    ).toBe(1);
    expect((await w.as(w.cafeteria).get(`/students/${w.kidA.id}/plan`)).status).toBe(403);

    // Steps. A retried request with the same clientEventId is recorded once.
    const clientEventId = randomUUID();
    const epi = { type: 'epinephrine_given', device: 'Auto-injector 0.15 mg (fictional)', clientEventId };
    const first = await w.as(w.teacher).post(`/incidents/${incidentId}/events`, epi);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const retry = await w.as(w.teacher).post(`/incidents/${incidentId}/events`, epi);
    expect(retry.body.data.duplicate).toBe(true);
    expect(retry.body.data.event.id).toBe(first.body.data.event.id);
    for (const step of [
      { type: 'emergency_services_called' },
      { type: 'family_contacted', text: 'Reached the parent by phone.' },
    ])
      expect((await w.as(w.cafeteria).post(`/incidents/${incidentId}/events`, step)).status).toBe(201);
    expect((await w.as(w.teacher).post(`/incidents/${incidentId}/events`, { type: 'handover' })).status).toBe(
      422,
    );
    const future = new Date(Date.now() + 3600_000).toISOString();
    expect(
      (
        await w
          .as(w.teacher)
          .post(`/incidents/${incidentId}/events`, { type: 'nurse_arrived', occurredAt: future })
      ).status,
    ).toBe(422);
    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/events`, { type: 'nurse_arrived' })).status,
    ).toBe(201);
    const fix = await w.as(w.teacher).post(`/incidents/${incidentId}/events`, {
      type: 'correction',
      correctsEventId: first.body.data.event.id,
      text: 'The auto-injector was given one minute earlier than recorded.',
    });
    expect(fix.body.data.event.correctsSeq).toBe(2);

    // Not a participant and not a reviewer: the incident does not exist for them.
    expect((await w.as(w.teacherB).get(`/incidents/${incidentId}`)).status).toBe(404);
    expect(
      (await w.as(w.teacherB).post(`/incidents/${incidentId}/events`, { type: 'note', text: 'x' })).status,
    ).toBe(404);
    expect((await w.as(w.famA).get(`/incidents/${incidentId}`)).status).toBe(403);

    // While active: no AI, and families see nothing yet.
    const draft = await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`);
    expect(draft.status).toBe(409);
    expect(draft.body.error.code).toBe('INCIDENT_ACTIVE');
    expect(await AiRequest.countDocuments({ schoolId: w.school._id })).toBe(0);
    expect(JSON.parse(await everythingFamilySees(w, w.famA, w.kidA))[0].data).toEqual([]);

    const ended = await w
      .as(w.teacher)
      .post(`/incidents/${incidentId}/end`, { text: 'Paramedics took over.' });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    expect(ended.body.data.status).toBe('ended');
    expect(ended.body.data.events.map((e) => e.type)).toEqual([
      'started',
      'epinephrine_given',
      'emergency_services_called',
      'family_contacted',
      'nurse_arrived',
      'correction',
      'ended',
    ]);
    expect((await w.as(w.teacher).post(`/incidents/${incidentId}/end`)).body.error.code).toBe(
      'INCIDENT_NOT_ACTIVE',
    );
    // The emergency-only plan access ends with the emergency.
    expect((await w.as(w.cafeteria).get(`/incidents/${incidentId}/emergency`)).body.data).toMatchObject({
      access: 'none',
      plan: null,
      contacts: [],
    });
    expect(await AiRequest.countDocuments({ schoolId: w.school._id })).toBe(0);

    await wait(150);
    unsubscribe();
    expect(nurseSignals.some((s) => s.event === 'incident' && s.data.id === incidentId)).toBe(true);
    expect(JSON.stringify(nurseSignals)).not.toMatch(/Juniper|Paramedics|epinephrine/i);
    const nurseNotes = (await w.as(w.nurse).get('/notifications')).body.data.map((n) => n.type);
    expect(nurseNotes).toEqual(expect.arrayContaining(['incident_started', 'incident_needs_report']));
    const famNotes = (await w.as(w.famA).get('/notifications')).body.data;
    expect(famNotes.map((n) => n.type)).toEqual(['incident_recorded']);
    const family = (await w.as(w.famA).get(`/family/students/${w.kidA.id}/incidents`)).body.data;
    expect(family).toEqual([expect.objectContaining({ status: 'in_review', summary: null, updates: [] })]);
    expect(Object.keys(family[0]).sort()).toEqual([
      'id',
      'occurredAt',
      'reference',
      'reviewedAt',
      'status',
      'summary',
      'updates',
    ]);
    expect((await w.as(w.famB).get(`/family/students/${w.kidA.id}/incidents`)).status).toBe(404);
  });

  it('two adults starting at the same moment end up in one emergency', async () => {
    const w = await world();
    await Incident.init();
    const results = await Promise.all(
      [w.teacher, w.nurse, w.cafeteria].map((who) =>
        w.as(who).post('/emergency', { studentId: w.kidA.id, location: 'Lunch hall' }),
      ),
    );
    for (const r of results) {
      if (r.status !== 201) expect(r.body.error.code).toBe('INCIDENT_RACE');
    }
    const ids = new Set(results.filter((r) => r.status === 201).map((r) => r.body.data.incidentId));
    expect(ids.size).toBe(1);
    expect(
      await Incident.countDocuments({ schoolId: w.school._id, studentId: w.kidA.id, status: 'active' }),
    ).toBe(1);
    const retry = await startEmergency(w, w.nurse, w.kidA);
    expect(ids.has(retry.incidentId)).toBe(true);
  });

  it('timeline entries are append-only and a signed report is immutable (addenda only)', async () => {
    const w = await world();
    const { incidentId } = await startEmergency(w, w.teacher, w.kidA);
    await w.as(w.teacher).post(`/incidents/${incidentId}/end`);
    const sid = w.school._id;
    const ev = await IncidentEvent.findOne({ schoolId: sid, incidentId });
    ev.text = 'rewritten';
    await expect(ev.save()).rejects.toBeInstanceOf(IncidentRecordLockedError);
    await expect(
      IncidentEvent.updateOne({ schoolId: sid, _id: ev._id }, { text: 'x' }),
    ).rejects.toBeInstanceOf(IncidentRecordLockedError);
    await expect(IncidentEvent.deleteMany({ schoolId: sid, incidentId })).rejects.toBeInstanceOf(
      IncidentRecordLockedError,
    );

    const report = {
      category: 'emergency_response',
      location: 'Lunch hall',
      sections: [{ key: 'overview', text: 'Emergency mode was used in the lunch hall.', eventRefs: ['1'] }],
      followUps: [],
      missingInformation: [],
      familySummary: '',
    };
    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true })).body.error
        .code,
    ).toBe('REPORT_EMPTY');
    expect(
      (
        await w.as(w.nurse).put(`/incidents/${incidentId}/report`, {
          ...report,
          sections: [{ key: 'overview', text: 'x', eventRefs: ['99'] }],
        })
      ).status,
    ).toBe(422);
    expect((await w.as(w.nurse).put(`/incidents/${incidentId}/report`, report)).status).toBe(200);
    // Only reviewers sign.
    expect(
      (await w.as(w.teacher).post(`/incidents/${incidentId}/report/sign`, { attestation: true })).status,
    ).toBe(403);
    expect((await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, {})).status).toBe(422);
    const signed = await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.data).toMatchObject({ status: 'signed', canRecord: false });
    expect(signed.body.data.report).toMatchObject({ status: 'signed', eventCountAtSigning: 2 });
    expect(signed.body.data.report.signedBy.name).toBeTruthy();

    for (const [res, code] of [
      [await w.as(w.nurse).put(`/incidents/${incidentId}/report`, report), 'REPORT_SIGNED'],
      [await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`), 'REPORT_SIGNED'],
      [
        await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true }),
        'REPORT_SIGNED',
      ],
      [
        await w.as(w.teacher).post(`/incidents/${incidentId}/events`, { type: 'note', text: 'late' }),
        'INCIDENT_SIGNED',
      ],
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe(code);
    }
    const doc = await IncidentReport.findOne({ schoolId: sid, incidentId });
    doc.sections[0].text = 'Changed after signing';
    await expect(doc.save()).rejects.toBeInstanceOf(IncidentRecordLockedError);
    await expect(
      IncidentReport.updateOne({ schoolId: sid, incidentId }, { familySummary: 'x' }),
    ).rejects.toBeInstanceOf(IncidentRecordLockedError);
    await expect(IncidentReport.deleteOne({ schoolId: sid, incidentId })).rejects.toBeInstanceOf(
      IncidentRecordLockedError,
    );

    // Corrections after signing are addenda; only shared ones reach the family.
    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/addenda`, { text: 'Staff-only note.' })).status,
    ).toBe(201);
    expect(
      (
        await w
          .as(w.nurse)
          .post(`/incidents/${incidentId}/addenda`, { text: 'Update for the family.', shareWithFamily: true })
      ).status,
    ).toBe(201);
    expect((await w.as(w.teacher).post(`/incidents/${incidentId}/addenda`, { text: 'x' })).status).toBe(403);
    const add = await IncidentAddendum.findOne({ schoolId: sid, incidentId });
    add.text = 'edited';
    await expect(add.save()).rejects.toBeInstanceOf(IncidentRecordLockedError);
    const fam = (await w.as(w.famA).get(`/family/students/${w.kidA.id}/incidents`)).body.data[0];
    expect(fam).toMatchObject({ status: 'reviewed', summary: null });
    expect(fam.updates.map((u) => u.text)).toEqual(['Update for the family.']);
    // The teacher who started it can read the signed report (never a draft).
    const teacherView = (await w.as(w.teacher).get(`/incidents/${incidentId}`)).body.data;
    expect(teacherView.report.sections[0].text).toBe('Emergency mode was used in the lunch hall.');
    expect(teacherView.report.ai).toBeUndefined();
  });
});

describe('incident report', () => {
  it('AI drafts from the recorded timeline only, with citations; the nurse edits, shares a summary and signs; families never see drafts', async () => {
    const w = await world();
    await approvePlan(w);
    const { incidentId } = await startEmergency(w, w.teacher, w.kidA);
    await w.as(w.teacher).post(`/incidents/${incidentId}/events`, {
      type: 'epinephrine_given',
      device: 'Auto-injector (fictional)',
    });
    await w.as(w.teacher).post(`/incidents/${incidentId}/events`, {
      type: 'note',
      text: 'Juniper said her mouth felt itchy after lunch. Pat Contactperson is on 555-0123.',
    });
    await w.as(w.teacher).post(`/incidents/${incidentId}/end`);

    let aiInput = '';
    setMockResponder((req) => {
      aiInput = req.input.text;
      const events = req.meta.events;
      return {
        model: 'test',
        rawText: JSON.stringify({
          sections: [
            {
              key: 'timeline',
              sentences: events.map((e) => ({ text: `At ${e.time}, entry ${e.type}.`, eventIds: [e.id] })),
            },
            {
              key: 'reported_signs',
              sentences: [{ text: `A note says: ${events[2].text}`, eventIds: [events[2].id] }],
            },
          ],
          followUps: [
            {
              category: 'review_food_handling',
              text: 'Review how lunch items were checked.',
              eventIds: [events[2].id],
            },
          ],
          missingInformation: ['What was eaten is not recorded.'],
          reviewNotes: ['Compare with staff accounts.'],
        }),
      };
    });
    const gen = await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`);
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    expect(gen.body.data.aiStatus).toBe('succeeded');
    // Names and phone numbers never reach the AI provider; they are restored in the draft.
    expect(aiInput).not.toMatch(/Juniper|Contactperson|555-0123/);
    const report = gen.body.data.incident.report;
    expect(report.status).toBe('draft');
    expect(report.ai.sections[0].sentences[0].eventRefs).toEqual(['1']);
    expect(report.sections.find((s) => s.key === 'reported_signs').text).toMatch(
      /Juniper said her mouth felt itchy/,
    );
    expect(report.sections.find((s) => s.key === 'timeline').eventRefs).toEqual(['1', '2', '3', '4']);

    // Drafts stay with reviewers.
    expect((await w.as(w.teacher).get(`/incidents/${incidentId}`)).body.data.report).toBeNull();
    let familySees = await everythingFamilySees(w, w.famA, w.kidA);
    expect(familySees).not.toMatch(/itchy|entry epinephrine|Review how lunch|What was eaten/);

    const edited = {
      category: 'suspected_exposure',
      location: 'Lunch hall',
      sections: [
        {
          key: 'overview',
          text: 'NURSE-REVIEWED overview of the fictional incident.',
          eventRefs: ['1', '4'],
        },
        ...report.sections.filter((s) => s.key !== 'overview'),
      ],
      followUps: report.followUps.map((f) => ({ category: f.category, text: f.text })),
      missingInformation: report.missingInformation,
      familySummary: 'FAMILY SUMMARY: the school followed the approved plan and contacted you.',
    };
    const saved = await w.as(w.nurse).put(`/incidents/${incidentId}/report`, edited);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.category).toBe('suspected_exposure');
    expect(saved.body.data.report.followUps[0].eventRefs).toEqual(['3']);
    familySees = await everythingFamilySees(w, w.famA, w.kidA);
    expect(familySees).not.toMatch(/FAMILY SUMMARY|NURSE-REVIEWED/);

    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true })).status,
    ).toBe(200);
    await wait(100);
    familySees = await everythingFamilySees(w, w.famA, w.kidA);
    expect(familySees).toMatch(/FAMILY SUMMARY: the school followed the approved plan/);
    expect(familySees).not.toMatch(/NURSE-REVIEWED|itchy|Review how lunch|eventRefs|aiRun|reviewNotes/);
    const famNotes = (await w.as(w.famA).get('/notifications')).body.data.map((n) => n.type);
    expect(famNotes).toEqual(expect.arrayContaining(['incident_recorded', 'incident_summary_shared']));
    // Another family never sees it.
    expect(await everythingFamilySees(w, w.famB, w.kidB)).not.toMatch(/FAMILY SUMMARY/);
  });

  it('rejects uncited sentences, invented entries and times, missed entries and clinical advice; the nurse writes the report instead', async () => {
    const events = [
      { id: 'e1', type: 'started', time: '12:05', by: 'teacher' },
      { id: 'e2', type: 'note', time: '12:07', by: 'teacher', text: 'Lunch began at 11:50.' },
    ];
    const ok = {
      sections: [
        { key: 'timeline', sentences: [{ text: 'At 12:05 emergency mode started.', eventIds: ['e1'] }] },
        { key: 'overview', sentences: [{ text: 'A note says lunch began at 11:50.', eventIds: ['e2'] }] },
      ],
      followUps: [],
      missingInformation: [],
      reviewNotes: [],
    };
    const check = (out) => {
      const parsed = reportPrompt.outputSchema.safeParse(out);
      return parsed.success ? reportPrompt.postValidate(parsed.data, { events }) : null;
    };
    expect(check(ok)).not.toBeNull();
    const variant = (fn) => {
      const copy = structuredClone(ok);
      fn(copy);
      return check(copy);
    };
    expect(variant((o) => (o.sections[0].sentences[0].eventIds = []))).toBeNull(); // uncited
    expect(variant((o) => (o.sections[0].sentences[0].eventIds = ['e9']))).toBeNull(); // invented entry
    expect(variant((o) => (o.sections[0].sentences[0].text = 'At 12:30 emergency mode started.'))).toBeNull(); // invented time
    expect(variant((o) => o.sections.pop())).toBeNull(); // entry e2 not covered
    expect(variant((o) => (o.sections[1].key = 'timeline'))).toBeNull(); // repeated section
    expect(variant((o) => (o.sections[0].sentences[0].text = 'This was a severe reaction.'))).toBeNull();
    expect(
      variant((o) =>
        o.followUps.push({
          category: 'review_training',
          text: 'Staff should have given a second dose.',
          eventIds: ['e1'],
        }),
      ),
    ).toBeNull();
    expect(variant((o) => (o.treatment = 'Change medication'))).toBeNull(); // no extra fields
    expect(variant((o) => (o.sections[0].sentences[0].eventIds = ['e1', 'e1']))).toBeNull();

    // Through the gateway: an invented entry is rejected and nothing is written into the report.
    const w = await world();
    const { incidentId } = await startEmergency(w, w.teacher, w.kidA);
    await w.as(w.teacher).post(`/incidents/${incidentId}/end`);
    setMockResponder(() => ({
      model: 'test',
      rawText: JSON.stringify({
        sections: [
          { key: 'overview', sentences: [{ text: 'Something happened.', eventIds: ['e1', 'e2', 'e7'] }] },
        ],
        followUps: [],
        missingInformation: [],
        reviewNotes: [],
      }),
    }));
    const rejected = await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`);
    expect(rejected.body.data).toMatchObject({
      aiStatus: 'rejected_validation',
      aiErrorCode: 'AI_OUTPUT_UNGROUNDED',
    });
    expect(rejected.body.data.incident.report).toMatchObject({ sections: [], ai: null });

    // AI off for the school: the same screens work and the nurse writes the report.
    await School.updateOne({ _id: w.school._id }, { 'settings.aiEnabled': false });
    const off = await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`);
    expect(off.body.data).toMatchObject({ aiStatus: 'disabled', aiErrorCode: 'AI_DISABLED_FOR_SCHOOL' });
    const manual = {
      category: 'emergency_response',
      location: '',
      sections: [{ key: 'overview', text: 'Written by the nurse without AI.', eventRefs: [] }],
      followUps: [],
      missingInformation: [],
      familySummary: '',
    };
    expect((await w.as(w.nurse).put(`/incidents/${incidentId}/report`, manual)).status).toBe(200);
    expect(
      (await w.as(w.nurse).post(`/incidents/${incidentId}/report/sign`, { attestation: true })).status,
    ).toBe(200);
  });

  it('the default development provider produces a grounded draft', async () => {
    const w = await world();
    const { incidentId } = await startEmergency(w, w.teacher, w.kidA);
    await w.as(w.teacher).post(`/incidents/${incidentId}/events`, { type: 'emergency_services_called' });
    await w.as(w.teacher).post(`/incidents/${incidentId}/events`, { type: 'handover', to: 'Paramedics' });
    await w.as(w.teacher).post(`/incidents/${incidentId}/end`);
    const res = await w.as(w.nurse).post(`/incidents/${incidentId}/report/draft`);
    expect(res.body.data.aiStatus).toBe('succeeded');
    const refs = res.body.data.incident.report.sections.flatMap((s) => s.eventRefs);
    expect(new Set(refs)).toEqual(new Set(['1', '2', '3', '4']));
  });
});

describe('incidents: reporting, access and notifications', () => {
  it('a near miss can be reported afterwards; lists are scoped; other schools cannot reach it', async () => {
    const w = await world();
    const occurredAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    const body = {
      studentId: w.kidB.id,
      category: 'near_miss',
      occurredAt,
      location: 'Classroom B',
      description: 'A snack with a listed allergen was stopped before it was eaten.',
    };
    expect(
      (
        await w
          .as(w.teacherB)
          .post('/incidents', { ...body, occurredAt: new Date(Date.now() + 3600_000).toISOString() })
      ).status,
    ).toBe(422);
    const created = await w.as(w.teacherB).post('/incidents', body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data).toMatchObject({
      mode: 'retrospective',
      status: 'ended',
      category: 'near_miss',
    });
    const id = created.body.data.id;

    expect((await w.as(w.teacherB).get('/incidents')).body.data.map((i) => i.id)).toEqual([id]);
    expect((await w.as(w.teacher).get('/incidents')).body.data).toEqual([]);
    expect((await w.as(w.nurse).get('/incidents', { status: 'ended' })).body.data.map((i) => i.id)).toEqual([
      id,
    ]);
    expect((await w.as(w.nurse).get('/incidents', { status: 'signed' })).body.data).toEqual([]);
    expect((await w.as(w.famB).get('/incidents')).status).toBe(403);

    const other = await world();
    expect((await other.as(other.nurse).get(`/incidents/${id}`)).status).toBe(404);
    const crossSchool = await api().get(`${w.base}/incidents/${id}`).set(bearer(other.nurse.token));
    expect([403, 404]).toContain(crossSchool.status);

    // Emergency student search: names, grade and class only.
    const found = (await w.as(w.cafeteria).get('/emergency/students', { q: 'rowan' })).body.data;
    expect(found).toEqual([expect.objectContaining({ firstName: 'Rowan', classroom: 'Room B' })]);
    expect(Object.keys(found[0]).sort()).toEqual([
      'classroom',
      'firstName',
      'grade',
      'id',
      'lastName',
      'preferredName',
    ]);
    expect((await w.as(w.famA).get('/emergency/students', { q: 'rowan' })).status).toBe(403);
  });

  it('notification titles, bodies and emails stay generic', async () => {
    const w = await world();
    outbox.length = 0;
    const { incidentId } = await startEmergency(w, w.teacher, w.kidA, 'Juniper’s classroom');
    await w
      .as(w.teacher)
      .post(`/incidents/${incidentId}/events`, { type: 'note', text: 'Peanut cookie suspected.' });
    await w.as(w.teacher).post(`/incidents/${incidentId}/end`);
    await wait(150);
    const all = [
      ...(await w.as(w.nurse).get('/notifications')).body.data,
      ...(await w.as(w.admin).get('/notifications')).body.data,
      ...(await w.as(w.famA).get('/notifications')).body.data,
    ];
    expect(all.length).toBeGreaterThanOrEqual(4);
    for (const n of all) {
      expect(NOTIFICATION_TYPES[n.type]).toMatchObject({ title: n.title, body: n.body });
    }
    expect(JSON.stringify(all)).not.toMatch(/Juniper|Peanut|Fictional/);
    expect(outbox.length).toBeGreaterThan(0);
    expect(JSON.stringify(outbox)).not.toMatch(/Juniper|Peanut/);
  });
});

describe('drills', () => {
  it('are scheduled per class, recorded or cancelled, and overdue reminders are sent once', async () => {
    const w = await world();
    const past = await w.as(w.nurse).post('/drills', {
      classroomId: w.roomA.id,
      scheduledFor: '2020-03-01',
      scenario: 'Lunch-time allergy response (fictional)',
    });
    expect(past.status, JSON.stringify(past.body)).toBe(201);
    expect(past.body.data).toMatchObject({ status: 'overdue', classroom: { name: 'Room A' } });
    const later = await w.as(w.admin).post('/drills', {
      classroomId: w.roomB.id,
      scheduledFor: '2099-05-01',
      scenario: 'Field trip response',
    });
    expect(later.body.data.status).toBe('scheduled');
    expect(
      (
        await w
          .as(w.teacher)
          .post('/drills', { classroomId: w.roomA.id, scheduledFor: '2099-01-01', scenario: 'x' })
      ).status,
    ).toBe(403);
    expect((await w.as(w.teacher).get('/drills')).body.data).toHaveLength(2);
    expect((await w.as(w.famA).get('/drills')).status).toBe(403);
    expect((await w.as(w.nurse).get('/drills', { status: 'overdue' })).body.data.map((d) => d.id)).toEqual([
      past.body.data.id,
    ]);
    expect(
      (
        await w
          .as(w.nurse)
          .post('/drills', { classroomId: w.kidA.id, scheduledFor: '2099-01-01', scenario: 'x' })
      ).status,
    ).toBe(422);

    // Concurrent and repeated runs remind once.
    const runs = await Promise.all([runDrillMaintenance(), runDrillMaintenance()]);
    expect(runs.reduce((n, r) => n + r.reminded, 0)).toBe(1);
    expect((await runDrillMaintenance()).reminded).toBe(0);
    await wait(50);
    expect((await w.as(w.nurse).get('/notifications')).body.data.map((n) => n.type)).toContain(
      'drill_overdue',
    );

    const tomorrow = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
    expect(
      (
        await w.as(w.nurse).post(`/drills/${past.body.data.id}/record`, {
          completedOn: tomorrow,
          durationMinutes: 12,
          participantCount: 24,
        })
      ).status,
    ).toBe(422);
    const recorded = await w.as(w.nurse).post(`/drills/${past.body.data.id}/record`, {
      completedOn: '2020-03-02',
      durationMinutes: 12,
      participantCount: 24,
      notes: 'Everyone knew where the auto-injector is kept.',
    });
    expect(recorded.body.data).toMatchObject({
      status: 'completed',
      durationMinutes: 12,
      participantCount: 24,
    });
    expect(recorded.body.data.recordedBy.name).toBeTruthy();
    expect(
      (await w.as(w.nurse).post(`/drills/${past.body.data.id}/cancel`, { reason: 'x' })).body.error.code,
    ).toBe('DRILL_CLOSED');
    expect((await w.as(w.admin).post(`/drills/${later.body.data.id}/cancel`, { reason: '' })).status).toBe(
      422,
    );
    const cancelled = await w
      .as(w.admin)
      .post(`/drills/${later.body.data.id}/cancel`, { reason: 'Moved to next term.' });
    expect(cancelled.body.data).toMatchObject({
      status: 'cancelled',
      cancelledReason: 'Moved to next term.',
    });
  });
});
