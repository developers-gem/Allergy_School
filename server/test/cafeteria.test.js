import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { CAFETERIA_DECISION_LABELS, CAFETERIA_DECISIONS } from '@allergy-school/shared';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import { CafeteriaDecision, DecisionImmutableError } from '../src/modules/cafeteria/cafeteria.models.js';
import { School } from '../src/modules/schools/school.model.js';
import { outbox } from '../src/services/mailer.js';

const app = makeApp();
const api = () => request(app);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
let keyN = 0;
const key = () => `test-key-${Date.now()}-${(keyN += 1)}`.padEnd(20, 'x');

afterEach(() => {
  setMockResponder(null);
});

/** Clinical fields that must never reach cafeteria staff. */
const CLINICAL =
  /severity|symptom|exposure|avoidance|reviewNote|recordedSeverity|dateOfBirth|emergencyContacts|notes"|studentNumber|anaphyla|epinephrine|hives/i;

async function person(school, roles, extra) {
  const user = await createUser();
  await addMember(school, user, roles, extra);
  const { accessToken } = await login(app, user);
  return { user, token: accessToken };
}

async function world({ aiEnabled = true } = {}) {
  const school = await createSchool({ settings: { aiEnabled } });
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
    patch: (p, b) => api().patch(`${base}${p}`).set(bearer(who.token)).send(b),
    del: (p) => api().delete(`${base}${p}`).set(bearer(who.token)),
  });
  const admin = await person(school, ['school_admin']);
  const nurse = await person(school, ['nurse']);
  const cafeteria = await person(school, ['cafeteria']);
  const teacher = await person(school, ['teacher']);
  const guardian = await person(school, ['guardian']);
  const room = (await as(admin).post('/classrooms', { name: 'Room 9' })).body.data;
  const mk = async (n, first, last) =>
    (
      await as(admin).post('/students', {
        studentNumber: `CAF-${n}`,
        firstName: first,
        lastName: last,
        classroomId: room.id,
      })
    ).body.data;
  const ada = await mk(1, 'Adalyn', 'Fictive');
  const ben = await mk(2, 'Benedikt', 'Madeup');
  const allergy = async (student, label, verified) => {
    const r = await as(nurse).post(`/students/${student.id}/allergies`, {
      allergenLabel: label,
      category: 'food',
      recordedSeverity: { asRecorded: 'Anaphylaxis per physician', level: 'severe' },
      documentedSymptoms: 'Hives',
      avoidanceInstructions: 'Use epinephrine',
      source: 'physician_form',
    });
    expect(r.status).toBe(201);
    if (verified)
      expect(
        (
          await as(nurse).post(`/students/${student.id}/allergies/${r.body.data.id}/verification`, {
            decision: 'verified',
          })
        ).status,
      ).toBe(200);
    return r.body.data;
  };
  await allergy(ada, 'Peanut', true);
  await allergy(ada, 'Sesame', false); // unverified: must never be matched
  await allergy(ben, 'Milk', true);
  return { school, base, as, admin, nurse, cafeteria, teacher, guardian, ada, ben };
}

async function labelReview(w, body) {
  const r = await w.as(w.cafeteria).post('/cafeteria/labels', { source: 'pasted', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data.review;
}

async function confirm(w, review, body) {
  return w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/confirm`, {
    readable: true,
    acknowledgedAiDraft: Boolean(review.aiDraft),
    ...body,
  });
}

describe('cafeteria decision wording', () => {
  it('has exactly five outcomes and never says "safe"', () => {
    expect(CAFETERIA_DECISIONS).toHaveLength(5);
    for (const d of CAFETERIA_DECISIONS) {
      expect(d).not.toMatch(/safe/i);
      expect(CAFETERIA_DECISION_LABELS[d]).toBeTruthy();
      expect(CAFETERIA_DECISION_LABELS[d]).not.toMatch(/\bsafe/i);
    }
  });
});

describe('menu items', () => {
  it('cafeteria staff manage menu items; teachers and families cannot', async () => {
    const w = await world();
    const created = await w.as(w.cafeteria).post('/cafeteria/menu-items', {
      name: 'Fictional noodle bowl',
      servedOn: '2026-12-10',
      ingredientsText: 'Noodles, soy sauce',
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ mealPeriod: 'lunch', latestDecision: null });
    const id = created.body.data.id;
    expect(
      (await w.as(w.cafeteria).patch(`/cafeteria/menu-items/${id}`, { notes: 'Served hot' })).body.data.notes,
    ).toBe('Served hot');
    const list = await w
      .as(w.cafeteria)
      .get('/cafeteria/menu-items', { from: '2026-12-01', to: '2026-12-31' });
    expect(list.body.meta.total).toBe(1);
    expect(
      (await w.as(w.cafeteria).get('/cafeteria/menu-items', { from: '2027-01-01' })).body.meta.total,
    ).toBe(0);
    expect((await w.as(w.teacher).get('/cafeteria/menu-items')).status).toBe(403);
    expect(
      (await w.as(w.guardian).post('/cafeteria/menu-items', { name: 'x', servedOn: '2026-12-10' })).status,
    ).toBe(403);
    expect((await w.as(w.cafeteria).del(`/cafeteria/menu-items/${id}`)).status).toBe(204);
    expect((await w.as(w.cafeteria).get(`/cafeteria/menu-items/${id}`)).status).toBe(404);
  });
});

describe('cafeteria projection', () => {
  it('roster and matches carry display name, classroom and allergen name only (verified only)', async () => {
    const w = await world();
    const roster = await w.as(w.cafeteria).get('/cafeteria/roster');
    expect(roster.status).toBe(200);
    expect(roster.body.data).toEqual([
      { studentId: w.ada.id, displayName: 'Adalyn F.', classroom: 'Room 9', allergens: ['Peanut'] },
      { studentId: w.ben.id, displayName: 'Benedikt M.', classroom: 'Room 9', allergens: ['Milk'] },
    ]);
    expect(JSON.stringify(roster.body)).not.toMatch(CLINICAL);
    expect(JSON.stringify(roster.body)).not.toMatch(/Sesame|Fictive|Madeup/);

    const review = await labelReview(w, {
      rawText: 'Wheat flour, sesame seeds, peanut butter.\nMay contain milk.',
    });
    const confirmed = await confirm(w, review, {
      ingredientsText: 'Wheat flour, sesame seeds, peanut butter',
      allergenStatement: 'May contain milk.',
    });
    expect(confirmed.status).toBe(200);
    const body = JSON.stringify(confirmed.body);
    expect(body).not.toMatch(CLINICAL);
    const matches = confirmed.body.data.matches;
    expect(matches.map((m) => [m.displayName, m.allergen, m.kind]).sort()).toEqual([
      ['Adalyn F.', 'Peanut', 'ingredient'],
      ['Benedikt M.', 'Milk', 'cross_contact'],
    ]);
    // Sesame is in the text, but Adalyn's sesame record is unverified: no match.
    expect(matches.some((m) => /sesame/i.test(m.allergen))).toBe(false);
    expect(Object.keys(matches[0]).sort()).toEqual(
      ['allergen', 'classroom', 'displayName', 'evidenceText', 'kind', 'source', 'studentId', 'term'].sort(),
    );
  });

  it('teachers and families cannot see the roster or reviews', async () => {
    const w = await world();
    expect((await w.as(w.teacher).get('/cafeteria/roster')).status).toBe(403);
    expect((await w.as(w.guardian).get('/cafeteria/reviews')).status).toBe(403);
  });
});

describe('labels, AI drafts and confirmation', () => {
  it('redacts student identifiers before the provider sees text, and stores the result as a draft', async () => {
    const w = await world();
    let seen;
    setMockResponder((req) => {
      seen = req;
      return {
        model: 'mock-1',
        rawText: JSON.stringify({
          productName: 'Bar',
          ingredients: 'Oats, peanuts',
          allergenStatement: '',
          readable: true,
          warnings: [],
          possibleAllergens: [{ allergen: 'Peanut', evidence: 'peanuts', kind: 'ingredient' }],
        }),
      };
    });
    const review = await labelReview(w, { rawText: 'For Adalyn Fictive (CAF-1): oats, peanuts.' });
    expect(seen.input.text).not.toMatch(/Adalyn|Fictive|CAF-1/);
    expect(seen.input.text).toMatch(/oats, peanuts/);
    // Only verified allergen names are sent, never unverified ones or student data.
    expect(seen.meta.allergenTerms).toEqual(['Milk', 'Peanut']);
    expect(review.status).toBe('ready_for_review');
    expect(review.aiDraft.possibleAllergens).toHaveLength(1);
    expect(review.aiRun).toMatchObject({ status: 'succeeded', promptVersion: 'ingredient-extraction@1' });
    expect(review.matches).toEqual([]); // the AI draft alone never produces matches
    // A draft cannot be confirmed without acknowledging it.
    expect((await confirm(w, review, { ingredientsText: 'Oats', acknowledgedAiDraft: false })).status).toBe(
      422,
    );
  });

  it('an AI-only suggestion becomes an "uncertain" match; it cannot remove a dictionary match', async () => {
    const w = await world();
    setMockResponder(() => ({
      model: 'mock-1',
      rawText: JSON.stringify({
        productName: '',
        ingredients: '',
        allergenStatement: '',
        readable: true,
        warnings: [],
        possibleAllergens: [{ allergen: 'Milk', evidence: 'creamy texture', kind: 'uncertain' }],
      }),
    }));
    const review = await labelReview(w, { rawText: 'Rice, groundnut oil' });
    const res = await confirm(w, review, { ingredientsText: 'Rice, groundnut oil' });
    const byAllergen = Object.fromEntries(res.body.data.matches.map((m) => [m.allergen, m]));
    expect(byAllergen.Peanut).toMatchObject({ kind: 'synonym', term: 'groundnut', source: 'deterministic' });
    expect(byAllergen.Milk).toMatchObject({ kind: 'uncertain', source: 'ai' });
  });

  it('a malformed AI response is rejected and recorded, and the workflow continues without a draft', async () => {
    const w = await world();
    setMockResponder(() => ({ model: 'mock-1', rawText: 'not json' }));
    const review = await labelReview(w, { rawText: 'Oats' });
    expect(review.aiDraft).toBeNull();
    expect(review.aiRun).toMatchObject({ status: 'rejected_validation', errorCode: 'AI_OUTPUT_MALFORMED' });
    expect((await confirm(w, review, { ingredientsText: 'Oats' })).status).toBe(200);
    const rows = await AiRequest.find({ schoolId: w.school._id }).lean();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/oats/i);
  });

  it('photo labels: cafeteria uploads a PNG; the development provider reports it cannot read photos', async () => {
    const w = await world();
    const start = await w.as(w.cafeteria).post('/files', {
      purpose: 'cafeteria_label',
      filename: 'label.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    expect(start.body.data.file.studentId).toBeNull();
    await api().put(start.body.data.upload.url).set('Content-Type', 'image/png').send(PNG);
    expect((await w.as(w.cafeteria).post(`/files/${start.body.data.file.id}/complete`)).status).toBe(200);
    // Teachers cannot upload label photos; PDFs are not label photos.
    expect(
      (
        await w.as(w.teacher).post('/files', {
          purpose: 'cafeteria_label',
          filename: 'l.png',
          mimeType: 'image/png',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await w.as(w.cafeteria).post('/files', {
          purpose: 'cafeteria_label',
          filename: 'l.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
        })
      ).status,
    ).toBe(422);

    let seen;
    setMockResponder(async (req) => {
      seen = req;
      const { generateStructured } = await import('../src/modules/ai/providers/mock.js');
      setMockResponder(null);
      return generateStructured(req);
    });
    const r = await w
      .as(w.cafeteria)
      .post('/cafeteria/labels', { source: 'photo', imageFileId: start.body.data.file.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(seen.input.image).toMatchObject({ mimeType: 'image/png' });
    expect(Buffer.from(seen.input.image.base64, 'base64').equals(PNG)).toBe(true);
    expect(r.body.data.review.aiDraft).toMatchObject({ readable: false });
    // Nurses (cafeteria.review holders) may open the photo; teachers may not.
    expect((await w.as(w.nurse).get(`/files/${start.body.data.file.id}`)).status).toBe(200);
    expect((await w.as(w.teacher).get(`/files/${start.body.data.file.id}`)).status).toBe(404);
  });
});

describe('decisions', () => {
  it('requires confirmation, blocks "no allergen identified" when matches exist, and is idempotent', async () => {
    const w = await world();
    const menu = (
      await w.as(w.cafeteria).post('/cafeteria/menu-items', { name: 'PB sandwich', servedOn: '2026-12-10' })
    ).body.data;
    const review = await labelReview(w, { rawText: 'Bread, peanut butter', menuItemId: menu.id });
    const k = key();
    expect(
      (
        await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
          decision: 'potential_allergen',
          idempotencyKey: k,
        })
      ).body.error.code,
    ).toBe('REVIEW_NOT_CONFIRMED');
    await confirm(w, review, { ingredientsText: 'Bread, peanut butter' });
    const blocked = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
      decision: 'no_allergen_identified',
      idempotencyKey: key(),
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('MATCHES_PRESENT');

    const body = { decision: 'potential_allergen', notes: 'Do not serve to Adalyn F.', idempotencyKey: k };
    const first = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, body);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ decision: 'potential_allergen', replayed: false });
    expect(first.body.data.reference).toMatch(/^CAF-\d{4}-000001$/);
    expect(first.body.data.snapshot).toMatchObject({ matchedAllergens: ['Peanut'], matchCount: 1 });
    expect(JSON.stringify(first.body.data.snapshot)).not.toMatch(/Adalyn/);

    const retry = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, body);
    expect(retry.body.data).toMatchObject({ id: first.body.data.id, replayed: true });
    const changed = await w
      .as(w.cafeteria)
      .post(`/cafeteria/reviews/${review.id}/decision`, { ...body, decision: 'unable_to_determine' });
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    const another = await w
      .as(w.cafeteria)
      .post(`/cafeteria/reviews/${review.id}/decision`, { ...body, idempotencyKey: key() });
    expect(another.body.error.code).toBe('REVIEW_DECIDED');
    expect(await CafeteriaDecision.countDocuments({ schoolId: w.school._id })).toBe(1);

    const item = (await w.as(w.cafeteria).get(`/cafeteria/menu-items/${menu.id}`)).body.data;
    expect(item.latestDecision).toMatchObject({
      reference: first.body.data.reference,
      decision: 'potential_allergen',
    });
    const audit = await AuditLog.findOne({
      schoolId: w.school._id,
      action: 'cafeteria_decision.create',
    }).lean();
    expect(JSON.stringify(audit)).not.toMatch(/peanut|Adalyn/i);
  });

  it('allows "no allergen identified" only for a readable label with no matches', async () => {
    const w = await world();
    const review = await labelReview(w, { rawText: 'Apples, cinnamon' });
    await confirm(w, review, { ingredientsText: 'Apples, cinnamon', readable: false });
    const notReadable = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
      decision: 'no_allergen_identified',
      idempotencyKey: key(),
    });
    expect(notReadable.body.error.code).toBe('LABEL_NOT_READABLE');
    await confirm(w, review, { ingredientsText: 'Apples, cinnamon', readable: true });
    const ok = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
      decision: 'no_allergen_identified',
      idempotencyKey: key(),
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data.label).not.toMatch(/safe/i);
  });

  it('recorded decisions cannot be edited or deleted', async () => {
    const w = await world();
    const review = await labelReview(w, { rawText: 'Milk powder' });
    await confirm(w, review, { ingredientsText: 'Milk powder' });
    const d = (
      await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
        decision: 'potential_allergen',
        idempotencyKey: key(),
      })
    ).body.data;
    const doc = await CafeteriaDecision.findOne({ schoolId: w.school._id, _id: d.id });
    doc.decision = 'no_allergen_identified';
    await expect(doc.save()).rejects.toBeInstanceOf(DecisionImmutableError);
    await expect(
      CafeteriaDecision.updateOne({ schoolId: w.school._id, _id: d.id }, { $set: { notes: 'x' } }),
    ).rejects.toBeInstanceOf(DecisionImmutableError);
    await expect(CafeteriaDecision.deleteOne({ schoolId: w.school._id, _id: d.id })).rejects.toBeInstanceOf(
      DecisionImmutableError,
    );
  });

  it('teachers cannot record decisions', async () => {
    const w = await world();
    const review = await labelReview(w, { rawText: 'Rice' });
    expect(
      (
        await w.as(w.teacher).post(`/cafeteria/reviews/${review.id}/decision`, {
          decision: 'potential_allergen',
          idempotencyKey: key(),
        })
      ).status,
    ).toBe(403);
  });
});

describe('nurse escalation', () => {
  it('escalation notifies nurses; nurse acknowledges and resolves; cafeteria cannot resolve', async () => {
    const w = await world();
    const review = await labelReview(w, { rawText: 'Contains: tree nuts. Shared equipment with peanuts.' });
    await confirm(w, review, {
      ingredientsText: 'Granola',
      allergenStatement: 'Processed on shared equipment with peanuts.',
    });
    outbox.length = 0;
    const esc = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
      decision: 'escalated_to_nurse',
      notes: 'Please check before lunch',
      idempotencyKey: key(),
    });
    expect(esc.status).toBe(201);
    expect(esc.body.data.escalation.status).toBe('open');
    await new Promise((r) => setTimeout(r, 50));
    const mail = outbox.filter((m) => /cafeteria review needs the nurse/i.test(m.subject));
    expect(mail.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(mail)).not.toMatch(/peanut|Adalyn/i);

    expect((await w.as(w.cafeteria).get('/cafeteria/escalations')).status).toBe(403);
    const queue = await w.as(w.nurse).get('/cafeteria/escalations');
    expect(queue.body.data).toHaveLength(1);
    expect(queue.body.data[0].matches[0]).toMatchObject({
      displayName: 'Adalyn F.',
      allergen: 'Peanut',
      kind: 'cross_contact',
    });
    const id = queue.body.data[0].id;
    expect(
      (await w.as(w.cafeteria).post(`/cafeteria/escalations/${id}/resolve`, { resolutionNotes: 'x' })).status,
    ).toBe(403);
    expect(
      (await w.as(w.nurse).post(`/cafeteria/escalations/${id}/acknowledge`)).body.data.escalation.status,
    ).toBe('acknowledged');
    expect((await w.as(w.nurse).post(`/cafeteria/escalations/${id}/acknowledge`)).body.error.code).toBe(
      'ESCALATION_STATE',
    );
    expect((await w.as(w.nurse).post(`/cafeteria/escalations/${id}/resolve`, {})).status).toBe(422);
    const resolved = await w.as(w.nurse).post(`/cafeteria/escalations/${id}/resolve`, {
      resolutionNotes: 'Do not serve; offered alternative.',
    });
    expect(resolved.body.data.escalation).toMatchObject({
      status: 'resolved',
      resolutionNotes: 'Do not serve; offered alternative.',
    });
    // The original decision is unchanged.
    expect(resolved.body.data.decision).toBe('escalated_to_nurse');
    expect((await w.as(w.nurse).get('/cafeteria/escalations')).body.data).toHaveLength(0);
    expect(
      (await w.as(w.nurse).get('/cafeteria/escalations', { status: 'resolved' })).body.data,
    ).toHaveLength(1);
  });
});

describe('AI disabled', () => {
  it('the whole workflow works with the school AI toggle off; no provider call is made', async () => {
    const w = await world({ aiEnabled: false });
    let called = false;
    setMockResponder(() => {
      called = true;
      return { model: 'm', rawText: '{}' };
    });
    const review = await labelReview(w, { rawText: 'Peanut flour' });
    expect(called).toBe(false);
    expect(review.aiDraft).toBeNull();
    expect(review.aiRun).toMatchObject({ status: 'disabled', errorCode: 'AI_DISABLED_FOR_SCHOOL' });
    const c = await confirm(w, review, { ingredientsText: 'Peanut flour' });
    expect(c.body.data.matches[0]).toMatchObject({ allergen: 'Peanut', source: 'deterministic' });
    const d = await w.as(w.cafeteria).post(`/cafeteria/reviews/${review.id}/decision`, {
      decision: 'escalated_to_nurse',
      idempotencyKey: key(),
    });
    expect(d.status).toBe(201);
    expect(
      (
        await w
          .as(w.nurse)
          .post(`/cafeteria/escalations/${d.body.data.id}/resolve`, { resolutionNotes: 'Handled' })
      ).status,
    ).toBe(200);
    // Turning AI back on applies to new labels only.
    await School.updateOne({ _id: w.school._id }, { $set: { 'settings.aiEnabled': true } });
    setMockResponder(null);
    expect((await labelReview(w, { rawText: 'Rice' })).aiRun.status).toBe('succeeded');
  });

  it('manual (typed) labels never call the AI', async () => {
    const w = await world();
    const review = await labelReview(w, { source: 'manual', rawText: 'Rice' });
    expect(review.aiRun).toBeNull();
    expect(await AiRequest.countDocuments({ schoolId: w.school._id })).toBe(0);
  });
});
