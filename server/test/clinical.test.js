import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import {
  EmergencyPlanVersion,
  PlanVersionImmutableError,
} from '../src/modules/emergency-plans/plan.model.js';
import { approvedPlanParagraphs, runPlanMaintenance } from '../src/modules/emergency-plans/plans.service.js';
import { FileAsset } from '../src/modules/files/file-asset.model.js';
import { signToken } from '../src/modules/files/storage.js';
import { setScanner } from '../src/modules/files/scanner.js';
import { purgeExpiredLabelPhotos } from '../src/modules/files/files.service.js';
import { resetEnvCache } from '../src/config/env.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import { outbox } from '../src/services/mailer.js';

const app = makeApp();
const api = () => request(app);
const PDF = Buffer.from('%PDF-1.4\n% fictional test document\n%%EOF\n');

async function person(school, roles, extra) {
  const user = await createUser();
  const membership = await addMember(school, user, roles, extra);
  const { accessToken } = await login(app, user);
  return { user, membership, token: accessToken };
}

/** A school with a nurse, a teacher assigned to Room A, cafeteria staff and two linked families. */
async function world() {
  const school = await createSchool({ timezone: 'America/New_York' });
  const base = `/api/v1/schools/${school.id}`;
  const admin = await person(school, ['school_admin']);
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
    patch: (p, b) => api().patch(`${base}${p}`).set(bearer(who.token)).send(b),
    del: (p) => api().delete(`${base}${p}`).set(bearer(who.token)),
  });
  const roomA = (await as(admin).post('/classrooms', { name: 'Room A' })).body.data;
  const roomB = (await as(admin).post('/classrooms', { name: 'Room B' })).body.data;
  const mk = async (n, room) =>
    (
      await as(admin).post('/students', {
        studentNumber: `T-${n}`,
        firstName: `Kid${n}`,
        lastName: 'Fictional',
        classroomId: room.id,
      })
    ).body.data;
  const kidA = await mk(1, roomA);
  const kidB = await mk(2, roomB);
  const nurse = await person(school, ['nurse']);
  const teacher = await person(school, ['teacher'], { assignedClassroomIds: [roomA.id] });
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
  return { school, base, as, admin, nurse, teacher, cafeteria, famA, famB, kidA, kidB };
}

const peanut = {
  allergenLabel: 'Peanut',
  category: 'food',
  recordedSeverity: { asRecorded: 'Anaphylaxis risk (physician form)', level: 'severe' },
  documentedSymptoms: 'Hives, throat tightness',
  avoidanceInstructions: 'No peanut products; check labels',
  exposureNotes: 'Reacts to trace amounts',
  source: 'physician_form',
};

const planBody = (extra = {}) => ({
  content: {
    sections: [
      {
        key: 'warning_signs',
        title: 'Warning signs',
        paragraphs: [{ text: 'Hives or swelling of lips.' }, { text: 'Trouble breathing.' }],
      },
      {
        key: 'response_steps',
        title: 'What to do',
        paragraphs: [{ text: 'Give epinephrine as prescribed, then call 911.' }],
      },
    ],
  },
  structured: {
    medications: [
      {
        name: 'Epinephrine auto-injector',
        dose: '0.15 mg',
        route: 'IM',
        location: 'Nurse office, labelled box',
      },
    ],
  },
  changeSummary: 'Initial plan',
  ...extra,
});

const approval = (overrides = {}) => ({
  approvingAuthority: { name: 'Dr. Example (Fictional)', credential: 'MD', organization: 'Sample Clinic' },
  approvalDate: '2026-01-15',
  reviewDate: '2099-01-15',
  attestation: true,
  ...overrides,
});

async function approvedPlan(w, body = planBody()) {
  const v = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, body)).body.data;
  await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/submit`);
  const ok = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, approval());
  expect(ok.status).toBe(200);
  return ok.body.data;
}

async function upload(
  w,
  who,
  studentId,
  { bytes = PDF, mimeType = 'application/pdf', purpose = 'allergy_document' } = {},
) {
  const start = await w
    .as(who)
    .post('/files', { purpose, studentId, filename: 'form.pdf', mimeType, sizeBytes: bytes.length });
  if (start.status !== 201) return { start };
  const put = await api().put(start.body.data.upload.url).set('Content-Type', mimeType).send(bytes);
  const done = await w.as(who).post(`/files/${start.body.data.file.id}/complete`);
  return { start, put, done, id: start.body.data.file.id };
}

describe('allergy records', () => {
  it('nurse records, edits and verifies; edits send verified records back to review; audit holds field names only', async () => {
    const w = await world();
    const created = await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, peanut);
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ allergenKey: 'peanut', verificationStatus: 'unverified' });
    const rec = created.body.data;
    expect(
      (await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, { ...peanut, allergenLabel: 'peanut ' }))
        .body.error.code,
    ).toBe('ALLERGY_EXISTS');

    const verified = await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies/${rec.id}/verification`, { decision: 'verified' });
    expect(verified.body.data.verificationStatus).toBe('verified');

    const edited = await w
      .as(w.nurse)
      .patch(`/students/${w.kidA.id}/allergies/${rec.id}`, { avoidanceInstructions: 'Peanut-free table' });
    expect(edited.body.data.verificationStatus).toBe('pending_review');
    const last = edited.body.data.history.at(-1);
    expect(last).toMatchObject({
      action: 'updated',
      previous: { avoidanceInstructions: 'No peanut products; check labels' },
    });

    // A verifier can confirm an edit matches the verified source; a flag alone is not an edit.
    await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies/${rec.id}/verification`, { decision: 'verified' });
    const kept = await w.as(w.nurse).patch(`/students/${w.kidA.id}/allergies/${rec.id}`, {
      exposureNotes: 'Typo fixed',
      keepVerified: true,
    });
    expect(kept.body.data.verificationStatus).toBe('verified');
    expect(
      (await w.as(w.nurse).patch(`/students/${w.kidA.id}/allergies/${rec.id}`, { keepVerified: true }))
        .status,
    ).toBe(422);

    const entries = await AuditLog.find({ 'entity.type': 'AllergyRecord' }).lean();
    expect(entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(['allergy.created', 'allergy.verified', 'allergy.updated']),
    );
    expect(JSON.stringify(entries)).not.toMatch(/Peanut|Hives|epinephrine|peanut-free|Typo/i);
    expect(entries.filter((e) => e.action === 'allergy.updated').map((e) => e.changes)).toEqual(
      expect.arrayContaining([['avoidanceInstructions'], ['exposureNotes']]),
    );
  });

  it('never computes severity: the level is stored exactly as entered, and defaults to unspecified', async () => {
    const w = await world();
    const r = await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, {
      allergenLabel: 'Sesame',
      category: 'food',
      source: 'parent_report',
    });
    expect(r.body.data.recordedSeverity).toEqual({ asRecorded: '', level: 'unspecified' });
  });

  it('teachers see verified records for assigned students only, without notes, sources or history', async () => {
    const w = await world();
    const a = (await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, peanut)).body.data;
    await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, { ...peanut, allergenLabel: 'Egg' });
    await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies/${a.id}/verification`, { decision: 'verified' });
    const seen = await w.as(w.teacher).get(`/students/${w.kidA.id}/allergies`);
    expect(seen.body.data.map((r) => r.allergenLabel)).toEqual(['Peanut']);
    expect(seen.body.data[0]).not.toHaveProperty('history');
    expect(seen.body.data[0]).not.toHaveProperty('exposureNotes');
    expect(seen.body.data[0]).not.toHaveProperty('sourceDocumentIds');
    expect((await w.as(w.teacher).get(`/students/${w.kidB.id}/allergies`)).status).toBe(404);
    expect((await w.as(w.teacher).post(`/students/${w.kidA.id}/allergies`, peanut)).status).toBe(403);
    expect(
      (
        await w
          .as(w.teacher)
          .post(`/students/${w.kidA.id}/allergies/${a.id}/verification`, { decision: 'rejected' })
      ).status,
    ).toBe(403);
    expect((await w.as(w.teacher).get(`/students/${w.kidA.id}/history`)).status).toBe(403);
  });

  it('cafeteria staff and guardians cannot use staff record routes', async () => {
    const w = await world();
    for (const who of [w.cafeteria, w.famA]) {
      expect((await w.as(who).get(`/students/${w.kidA.id}/allergies`)).status).toBe(403);
      expect((await w.as(who).get(`/students/${w.kidA.id}/plan`)).status).toBe(403);
      expect((await w.as(who).get('/change-requests')).status).toBe(403);
    }
  });
});

describe('family change requests', () => {
  it('a family proposes, the nurse corrects and applies with verification, and the family sees the result', async () => {
    const w = await world();
    const sent = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Tree nuts', category: 'food', documentedSymptoms: 'Itchy mouth' },
      message: 'New diagnosis last week',
    });
    expect(sent.status).toBe(201);
    // The record is untouched until a nurse acts.
    expect((await w.as(w.nurse).get(`/students/${w.kidA.id}/allergies`)).body.data).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 50));
    const notice = outbox.find((m) => m.subject === 'An update is waiting for review');
    expect(notice).toBeTruthy();
    expect(notice.text).not.toMatch(/Tree nuts|Kid1|Itchy/);

    const queue = await w.as(w.nurse).get('/change-requests', { status: 'submitted' });
    expect(queue.body.data).toHaveLength(1);
    expect(queue.body.data[0].student.firstName).toBe('Kid1');

    expect(
      (await w.as(w.nurse).post(`/change-requests/${sent.body.data.id}/decision`, { action: 'decline' }))
        .status,
    ).toBe(422);
    const applied = await w.as(w.nurse).post(`/change-requests/${sent.body.data.id}/decision`, {
      action: 'apply',
      verify: true,
      final: {
        allergenLabel: 'Tree nuts',
        category: 'food',
        documentedSymptoms: 'Itchy mouth, hives',
        recordedSeverity: { asRecorded: 'per parent', level: 'unspecified' },
      },
    });
    expect(applied.status).toBe(200);
    expect(applied.body.data.status).toBe('applied');
    expect(
      (await w.as(w.nurse).post(`/change-requests/${sent.body.data.id}/decision`, { action: 'apply' })).body
        .error.code,
    ).toBe('REQUEST_DECIDED');

    const family = (await w.as(w.famA).get(`/family/students/${w.kidA.id}`)).body.data;
    expect(family.allergies).toHaveLength(1);
    expect(family.allergies[0]).toMatchObject({
      allergenLabel: 'Tree nuts',
      documentedSymptoms: 'Itchy mouth, hives',
      verificationStatus: 'verified',
    });
    expect(family.allergies[0]).not.toHaveProperty('history');
    expect(family.changeRequests[0].status).toBe('applied');
    const rec = (await w.as(w.nurse).get(`/students/${w.kidA.id}/allergies`)).body.data[0];
    expect(rec.source).toBe('parent_report');
  });

  it('update and remove requests apply through the normal record paths; families can withdraw', async () => {
    const w = await world();
    const rec = (await w.as(w.nurse).post(`/students/${w.kidA.id}/allergies`, peanut)).body.data;
    // Unverified records are not visible to families, so they cannot target them.
    expect(
      (
        await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
          kind: 'remove',
          allergyRecordId: rec.id,
          message: 'Outgrown',
        })
      ).status,
    ).toBe(422);
    await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies/${rec.id}/verification`, { decision: 'verified' });

    const upd = (
      await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
        kind: 'update',
        allergyRecordId: rec.id,
        proposed: { ...peanut, avoidanceInstructions: 'Also avoid peanut oil' },
      })
    ).body;
    expect(upd.error?.code).toBe('VALIDATION_FAILED'); // `source` is not something families can set
    const upd2 = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'update',
      allergyRecordId: rec.id,
      proposed: { allergenLabel: 'Peanut', category: 'food', avoidanceInstructions: 'Also avoid peanut oil' },
    });
    await w.as(w.nurse).post(`/change-requests/${upd2.body.data.id}/decision`, { action: 'apply' });
    const after = (await w.as(w.nurse).get(`/students/${w.kidA.id}/allergies`)).body.data[0];
    expect(after).toMatchObject({
      avoidanceInstructions: 'Also avoid peanut oil',
      verificationStatus: 'pending_review',
    });

    await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies/${rec.id}/verification`, { decision: 'verified' });
    const rm = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'remove',
      allergyRecordId: rec.id,
      message: 'Outgrown per allergist',
    });
    const wd = await w
      .as(w.famA)
      .post(`/family/students/${w.kidA.id}/change-requests/${rm.body.data.id}/withdraw`);
    expect(wd.body.data.status).toBe('withdrawn');
    const rm2 = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'remove',
      allergyRecordId: rec.id,
      message: 'Outgrown per allergist',
    });
    await w.as(w.nurse).post(`/change-requests/${rm2.body.data.id}/decision`, { action: 'apply' });
    expect((await w.as(w.nurse).get(`/students/${w.kidA.id}/allergies`)).body.data).toHaveLength(0);
  });
});

describe('family access (IDOR)', () => {
  it('a guardian reaches only their own child, their own requests and their own files', async () => {
    const w = await world();
    // Another child in the same school.
    expect((await w.as(w.famA).get(`/family/students/${w.kidB.id}`)).status).toBe(404);
    expect(
      (
        await w.as(w.famA).post(`/family/students/${w.kidB.id}/change-requests`, {
          kind: 'add',
          proposed: { allergenLabel: 'Egg', category: 'food' },
        })
      ).status,
    ).toBe(404);
    // Staff (non-guardian) membership cannot use family routes even for a real student.
    expect((await w.as(w.nurse).get(`/family/students/${w.kidA.id}`)).status).toBe(404);
    // Another family's request.
    const theirs = await w.as(w.famB).post(`/family/students/${w.kidB.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Egg', category: 'food' },
    });
    expect(
      (
        await w
          .as(w.famA)
          .post(`/family/students/${w.kidA.id}/change-requests/${theirs.body.data.id}/withdraw`)
      ).status,
    ).toBe(404);
    expect(
      (
        await w
          .as(w.famA)
          .post(`/family/students/${w.kidB.id}/change-requests/${theirs.body.data.id}/withdraw`)
      ).status,
    ).toBe(404);
    // Another school entirely.
    const other = await world();
    expect(
      (await api().get(`${other.base}/family/students/${other.kidA.id}`).set(bearer(w.famA.token))).status,
    ).toBe(404);
    // Files: a nurse's document and another family's upload are invisible; borrowing them fails.
    const nurseDoc = await upload(w, w.nurse, w.kidA.id);
    const famBDoc = await upload(w, w.famB, w.kidB.id);
    expect((await w.as(w.famA).get(`/files/${nurseDoc.id}`)).status).toBe(404);
    expect((await w.as(w.famA).post(`/files/${famBDoc.id}/download-url`)).status).toBe(404);
    expect(
      (
        await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
          kind: 'add',
          proposed: { allergenLabel: 'Egg', category: 'food' },
          documentIds: [nurseDoc.id],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await w.as(w.famA).post('/files', {
          purpose: 'allergy_document',
          studentId: w.kidB.id,
          filename: 'x.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await w.as(w.famA).post('/files', {
          purpose: 'plan_document',
          studentId: w.kidA.id,
          filename: 'x.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(403);
  });

  it('respects the school turning off updates for a guardian', async () => {
    const w = await world();
    await StudentGuardian.updateOne(
      { schoolId: w.school._id, userId: w.famA.user._id },
      { $set: { canSubmitUpdates: false } },
    );
    const r = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Egg', category: 'food' },
    });
    expect(r.status).toBe(403);
    expect((await w.as(w.famA).get(`/family/students/${w.kidA.id}`)).body.data.canSubmitUpdates).toBe(false);
  });
});

describe('emergency plans', () => {
  it('drafts and submitted versions are never visible to teachers or families; approval publishes', async () => {
    const w = await world();
    const v = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, planBody())).body.data;
    expect(v.content.sections[0].paragraphs[0].pid).toMatch(/^p_[a-f0-9]{12}$/);
    for (const step of ['draft', 'submitted']) {
      expect((await w.as(w.teacher).get(`/students/${w.kidA.id}/plan`)).body.data).toEqual({
        status: 'none',
        current: null,
      });
      expect((await w.as(w.famA).get(`/family/students/${w.kidA.id}`)).body.data.plan).toEqual({
        status: 'none',
        current: null,
      });
      if (step === 'draft') await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/submit`);
    }
    expect(
      (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, planBody())).body.error.code,
    ).toBe('OPEN_VERSION_EXISTS');
    expect(
      (await w.as(w.teacher).post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, approval())).status,
    ).toBe(403);

    expect(
      (
        await w
          .as(w.nurse)
          .post(
            `/students/${w.kidA.id}/plan/versions/${v.id}/approve`,
            approval({ approvalDate: '2099-01-01', reviewDate: '2099-06-01' }),
          )
      ).status,
    ).toBe(422);
    expect(
      (
        await w
          .as(w.nurse)
          .post(
            `/students/${w.kidA.id}/plan/versions/${v.id}/approve`,
            approval({ reviewDate: '2020-01-01' }),
          )
      ).status,
    ).toBe(422);
    expect(
      (
        await w
          .as(w.nurse)
          .post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, { ...approval(), attestation: false })
      ).status,
    ).toBe(422);
    const ok = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/approve`, approval());
    expect(ok.body.data).toMatchObject({
      status: 'approved',
      contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });

    const teacherView = (await w.as(w.teacher).get(`/students/${w.kidA.id}/plan`)).body.data;
    expect(teacherView.status).toBe('approved');
    expect(teacherView.current.content.sections).toHaveLength(2);
    expect(teacherView.current).not.toHaveProperty('sourceDocumentIds');
    expect(teacherView.current).not.toHaveProperty('approvedBy');
    expect(
      (await w.as(w.famA).get(`/family/students/${w.kidA.id}`)).body.data.plan.current.versionNumber,
    ).toBe(1);
    expect((await w.as(w.teacher).get(`/students/${w.kidB.id}/plan`)).status).toBe(404);
  });

  it('approved versions are immutable at the API and the model; a new version supersedes and keeps paragraph ids', async () => {
    const w = await world();
    const v1 = await approvedPlan(w);
    const patched = await w
      .as(w.nurse)
      .patch(`/students/${w.kidA.id}/plan/versions/${v1.id}`, { changeSummary: 'sneaky' });
    expect(patched.body.error.code).toBe('VERSION_NOT_DRAFT');

    const doc = await EmergencyPlanVersion.findOne({ schoolId: w.school._id, _id: v1.id });
    doc.content.sections[0].paragraphs[0].text = 'Tampered';
    await expect(doc.save()).rejects.toBeInstanceOf(PlanVersionImmutableError);
    await expect(
      EmergencyPlanVersion.updateOne(
        { schoolId: w.school._id, _id: v1.id },
        { $set: { changeSummary: 'x' } },
      ),
    ).rejects.toBeInstanceOf(PlanVersionImmutableError);
    await expect(
      EmergencyPlanVersion.deleteOne({ schoolId: w.school._id, _id: v1.id }),
    ).rejects.toBeInstanceOf(PlanVersionImmutableError);
    const fresh = await EmergencyPlanVersion.findOne({ schoolId: w.school._id, _id: v1.id });
    fresh.status = 'draft';
    await expect(fresh.save()).rejects.toBeInstanceOf(PlanVersionImmutableError);

    const keep = v1.content.sections[0].paragraphs[0];
    const body = planBody({ changeSummary: 'Updated dose' });
    body.content.sections[0].paragraphs[0] = { pid: keep.pid, text: keep.text };
    body.content.sections[1].paragraphs[0] = {
      pid: 'p_doesnotexist1',
      text: 'Give epinephrine, call 911, then call family.',
    };
    const v2 = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, body)).body.data;
    expect(v2.content.sections[0].paragraphs[0].pid).toBe(keep.pid);
    expect(v2.content.sections[1].paragraphs[0].pid).not.toBe('p_doesnotexist1');
    expect(v2.basedOnVersionId).toBe(v1.id);
    await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v2.id}/submit`);
    await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v2.id}/approve`, approval());

    const plan = (await w.as(w.nurse).get(`/students/${w.kidA.id}/plan`)).body.data;
    expect(plan.versions.map((x) => [x.versionNumber, x.status])).toEqual([
      [2, 'approved'],
      [1, 'superseded'],
    ]);
    const old = (await w.as(w.nurse).get(`/students/${w.kidA.id}/plan/versions/${v1.id}`)).body.data;
    expect(old.contentHash).toBe(v1.contentHash);
    expect(old.content).toEqual(v1.content);
  });

  it('rejects a draft; the plan stays without an approved version', async () => {
    const w = await world();
    const v = (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, planBody())).body.data;
    expect(
      (await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/reject`, { reason: '' }))
        .status,
    ).toBe(422);
    const r = await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions/${v.id}/reject`, {
      reason: 'Does not match the signed form',
    });
    expect(r.body.data.status).toBe('rejected');
    expect((await w.as(w.nurse).get(`/students/${w.kidA.id}/plan`)).body.data.status).toBe('none');
    expect((await w.as(w.nurse).post(`/students/${w.kidA.id}/plan/versions`, planBody())).status).toBe(201);
  });

  it('expires plans past their review date and reminds approvers once per review date', async () => {
    const w = await world();
    await approvedPlan(w);
    const before = await runPlanMaintenance(new Date('2098-12-20T15:00:00Z'));
    expect(before).toMatchObject({ expired: 0, reminded: 1 });
    const mails = outbox.filter((m) => m.subject === 'Emergency plans need review');
    expect(mails.length).toBeGreaterThanOrEqual(2); // admin and nurse hold plan.approve
    expect(mails[0].text).not.toMatch(/Kid1/);
    expect((await runPlanMaintenance(new Date('2098-12-21T15:00:00Z'))).reminded).toBe(0);

    const after = await runPlanMaintenance(new Date('2099-01-16T15:00:00Z'));
    expect(after.expired).toBe(1);
    const teacherView = (await w.as(w.teacher).get(`/students/${w.kidA.id}/plan`)).body.data;
    expect(teacherView.status).toBe('expired');
    expect(teacherView.current).not.toBeNull();
    expect(await AuditLog.countDocuments({ action: 'plan.version_expired', actorType: 'system' })).toBe(1);
    const worklist = (await w.as(w.nurse).get('/plans/worklist')).body.data;
    expect(worklist.review[0]).toMatchObject({ status: 'expired', student: { firstName: 'Kid1' } });
  });

  it('feeds approved text to the plan-grounded domain modules paragraph by paragraph', async () => {
    const w = await world();
    const v = await approvedPlan(w);
    const paragraphs = approvedPlanParagraphs(v);
    // two section titles + three paragraphs
    expect(paragraphs.map((p) => p.text)).toEqual([
      'Warning signs',
      'Hives or swelling of lips.',
      'Trouble breathing.',
      'What to do',
      'Give epinephrine as prescribed, then call 911.',
    ]);
    expect(() => approvedPlanParagraphs({ ...v, status: 'draft' })).toThrow();
  });
});

describe('documents', () => {
  it('uploads through a signed URL, checks the file signature, and downloads through a short-lived URL', async () => {
    const w = await world();
    const ok = await upload(w, w.nurse, w.kidA.id);
    expect(ok.put.status).toBe(204);
    expect(ok.done.body.data).toMatchObject({ status: 'ready', scanStatus: 'skipped' });
    const f = await FileAsset.findOne({ schoolId: w.school._id, _id: ok.id }).lean();
    expect(f.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(f.storageKey).not.toContain(w.kidA.id);

    const link = await w.as(w.nurse).post(`/files/${ok.id}/download-url`);
    const got = await api()
      .get(link.body.data.url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(got.status).toBe(200);
    expect(got.headers['content-disposition']).toMatch(/attachment/);
    expect(got.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(got.body, PDF)).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'file.download_issued' })).toBe(1);

    // Teachers never get documents; the file appears in the clinical list.
    expect((await w.as(w.teacher).post(`/files/${ok.id}/download-url`)).status).toBe(404);
    expect((await w.as(w.nurse).get(`/students/${w.kidA.id}/files`)).body.data).toHaveLength(1);
    expect((await w.as(w.teacher).get(`/students/${w.kidA.id}/files`)).status).toBe(403);

    // Attach to a record.
    const rec = await w
      .as(w.nurse)
      .post(`/students/${w.kidA.id}/allergies`, { ...peanut, sourceDocumentIds: [ok.id] });
    expect(rec.body.data.sourceDocumentIds).toEqual([ok.id]);
    expect(
      (
        await w
          .as(w.nurse)
          .post(`/students/${w.kidB.id}/allergies`, { ...peanut, sourceDocumentIds: [ok.id] })
      ).status,
    ).toBe(422);
  });

  it('blocks files the malware scan flags, and fails closed when the scanner cannot answer', async () => {
    const w = await world();
    try {
      setScanner(async (chunks) => {
        const parts = [];
        for await (const c of chunks) parts.push(c);
        return { result: Buffer.concat(parts).equals(PDF) ? 'infected' : 'clean', signature: 'Test-Sig' };
      });
      const bad = await upload(w, w.nurse, w.kidA.id);
      expect(bad.done.status).toBe(422);
      expect(bad.done.body.error.message).toMatch(/virus scan/);
      expect(JSON.stringify(bad.done.body)).not.toContain('Test-Sig');
      const f = await FileAsset.findOne({ schoolId: w.school._id, _id: bad.id }).lean();
      expect(f).toMatchObject({ status: 'rejected', scanStatus: 'infected' });
      expect((await w.as(w.nurse).post(`/files/${bad.id}/download-url`)).status).toBe(409);
      expect(await AuditLog.countDocuments({ action: 'file.blocked_by_scan' })).toBe(1);

      setScanner(async () => ({ result: 'error' }));
      const down = await upload(w, w.nurse, w.kidA.id);
      expect(down.done.status).toBe(503);
      expect(down.done.body.error.code).toBe('FILE_SCAN_UNAVAILABLE');

      setScanner(async () => ({ result: 'clean' }));
      const good = await upload(w, w.nurse, w.kidA.id);
      expect(good.done.body.data).toMatchObject({ status: 'ready', scanStatus: 'clean' });
    } finally {
      setScanner(null);
    }
  });

  it('retention: label photos are deleted after 30 days; the record stays and is no longer served', async () => {
    const w = await world();
    const PNG = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 1),
    ]);
    const photo = await upload(w, w.cafeteria, undefined, {
      bytes: PNG,
      mimeType: 'image/png',
      purpose: 'cafeteria_label',
    });
    expect(photo.done.status).toBe(200);
    const doc = await upload(w, w.nurse, w.kidA.id);
    expect(await purgeExpiredLabelPhotos(new Date(Date.now() + 29 * 86_400_000))).toBe(0);
    expect(await purgeExpiredLabelPhotos(new Date(Date.now() + 31 * 86_400_000))).toBe(1);
    expect((await FileAsset.findOne({ schoolId: w.school._id, _id: photo.id }).lean()).status).toBe('purged');
    expect((await w.as(w.cafeteria).post(`/files/${photo.id}/download-url`)).status).toBe(409);
    // Clinical documents are not touched by this rule.
    expect((await FileAsset.findOne({ schoolId: w.school._id, _id: doc.id }).lean()).status).toBe('ready');
  });

  it('limits upload starts per person', async () => {
    const w = await world();
    process.env.RATE_LIMIT_UPLOAD_PER_MIN = '2';
    resetEnvCache();
    try {
      const codes = [];
      for (let i = 0; i < 3; i += 1) codes.push((await upload(w, w.nurse, w.kidA.id)).start.status);
      expect(codes).toEqual([201, 201, 429]);
      // The limit is per person: a guardian uploading at the same time is not affected.
      expect((await upload(w, w.famA, w.kidA.id)).start.status).toBe(201);
    } finally {
      delete process.env.RATE_LIMIT_UPLOAD_PER_MIN;
      resetEnvCache();
    }
  });

  it('rejects disguised files, wrong sizes, expired links and replays', async () => {
    const w = await world();
    const fake = await upload(w, w.nurse, w.kidA.id, { bytes: Buffer.from('<html>not a pdf</html>') });
    expect(fake.done.status).toBe(422);
    expect(fake.done.body.error.code).toBe('FILE_REJECTED');

    const start = await w.as(w.nurse).post('/files', {
      purpose: 'plan_document',
      studentId: w.kidA.id,
      filename: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    const url = start.body.data.upload.url;
    expect((await api().put(url).set('Content-Type', 'image/png').send(PDF)).status).toBe(400);
    expect(
      (
        await api()
          .put(url)
          .set('Content-Type', 'application/pdf')
          .send(Buffer.concat([PDF, PDF]))
      ).status,
    ).toBe(413);
    expect(
      (
        await api()
          .put(url.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))
          .set('Content-Type', 'application/pdf')
          .send(PDF)
      ).status,
    ).toBe(403);
    const key = (await FileAsset.findOne({ schoolId: w.school._id, _id: start.body.data.file.id }).lean())
      .storageKey;
    const expiredPut = signToken({
      op: 'put',
      k: key,
      ct: 'application/pdf',
      max: PDF.length,
      exp: Date.now() - 1000,
    });
    expect(
      (
        await api()
          .put(`/api/v1/storage/objects/${expiredPut}`)
          .set('Content-Type', 'application/pdf')
          .send(PDF)
      ).status,
    ).toBe(403);
    expect((await api().put(url).set('Content-Type', 'application/pdf').send(PDF)).status).toBe(204);
    expect((await w.as(w.nurse).post(`/files/${start.body.data.file.id}/complete`)).status).toBe(200);
    expect((await api().put(url).set('Content-Type', 'application/pdf').send(PDF)).status).toBe(409);
    const expiredGet = signToken({
      op: 'get',
      k: key,
      ct: 'application/pdf',
      fn: 'a.pdf',
      exp: Date.now() - 1000,
    });
    expect((await api().get(`/api/v1/storage/objects/${expiredGet}`)).status).toBe(403);
    // A put token cannot be used to read.
    expect((await api().get(url)).status).toBe(403);

    const late = await w.as(w.nurse).post('/files', {
      purpose: 'plan_document',
      studentId: w.kidA.id,
      filename: 'b.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    await FileAsset.updateOne(
      { schoolId: w.school._id, _id: late.body.data.file.id },
      { $set: { uploadExpiresAt: new Date(Date.now() - 1000) } },
    );
    expect((await w.as(w.nurse).post(`/files/${late.body.data.file.id}/complete`)).status).toBe(410);
    expect(
      (
        await w.as(w.nurse).post('/files', {
          purpose: 'plan_document',
          studentId: w.kidA.id,
          filename: 'c.exe',
          mimeType: 'application/x-msdownload',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await w.as(w.nurse).post('/files', {
          purpose: 'plan_document',
          studentId: w.kidA.id,
          filename: 'big.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 11 * 1024 * 1024,
        })
      ).status,
    ).toBe(422);
  });

  it('a guardian can attach their own upload to a change request, and the nurse can open it', async () => {
    const w = await world();
    const doc = await upload(w, w.famA, w.kidA.id);
    expect(doc.done.body.data.status).toBe('ready');
    const cr = await w.as(w.famA).post(`/family/students/${w.kidA.id}/change-requests`, {
      kind: 'add',
      proposed: { allergenLabel: 'Egg', category: 'food' },
      documentIds: [doc.id],
    });
    expect(cr.status).toBe(201);
    expect((await w.as(w.famA).post(`/files/${doc.id}/download-url`)).status).toBe(200);
    expect((await w.as(w.nurse).post(`/files/${doc.id}/download-url`)).status).toBe(200);
    const history = await w.as(w.nurse).get(`/students/${w.kidA.id}/history`);
    expect(history.body.data.map((e) => e.action)).toEqual(
      expect.arrayContaining(['change_request.submitted', 'file.uploaded']),
    );
  });
});
