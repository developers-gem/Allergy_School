// @ts-check
import { createHash } from 'node:crypto';
import { CAFETERIA_DECISION_LABELS } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { withTransaction } from '../../db/connection.js';
import { emails } from '../../services/mailer.js';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { runAi } from '../ai/ai.service.js';
import * as extraction from '../ai/prompts/ingredient-extraction.js';
import { redactIdentifiers } from '../ai/redact.js';
import { AllergyRecord } from '../allergies/allergy-record.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { readLabelImage } from '../files/files.service.js';
import { matchRecords } from '../ingredients/domain/allergen-matcher.js';
import { membersWithPermission } from '../memberships/members.service.js';
import { Classroom } from '../structure/structure.models.js';
import { Student } from '../students/student.model.js';
import {
  CafeteriaDecision,
  IngredientLabel,
  IngredientReview,
  MenuItem,
  nextReference,
} from './cafeteria.models.js';

/**
 * Cafeteria workflow: label → (optional AI draft) → a person confirms the text → the deterministic
 * matcher checks it against VERIFIED allergy records → a person records one of five decisions,
 * optionally escalating to the nurse.
 *
 * Cafeteria staff see a projection only: student display name, classroom and allergen name. Never
 * severity, symptoms, notes, plans or documents. Nothing here ever says food is "safe".
 */

const id = (v) => (v ? String(v) : null);

function notify(fn) {
  Promise.resolve()
    .then(fn)
    .catch((err) => logger.error({ err: { message: err.message } }, 'Notification failed'));
}

// ---- Menu items ---------------------------------------------------------------------------------
/** @param {any} m */
export const menuItemView = (m) => ({
  id: String(m._id),
  name: m.name,
  servedOn: m.servedOn,
  mealPeriod: m.mealPeriod,
  ingredientsText: m.ingredientsText,
  declaredAllergens: m.declaredAllergens,
  notes: m.notes,
  latestDecision: m.latestDecision?.id
    ? {
        id: String(m.latestDecision.id),
        decision: m.latestDecision.decision,
        label: CAFETERIA_DECISION_LABELS[m.latestDecision.decision],
        reference: m.latestDecision.reference,
        decidedAt: m.latestDecision.decidedAt,
      }
    : null,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
});

export async function listMenuItems(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  if (q.from || q.to) filter.servedOn = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  const [rows, total] = await Promise.all([
    MenuItem.find(filter)
      .sort({ servedOn: 1, mealPeriod: 1, name: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    MenuItem.countDocuments(filter),
  ]);
  return { items: rows.map(menuItemView), total };
}

async function loadMenuItem(schoolId, menuItemId) {
  const m = await MenuItem.findOne({ schoolId, _id: menuItemId });
  if (!m) throw errors.notFound('Menu item not found.');
  return m;
}

export async function getMenuItem(schoolId, menuItemId) {
  return menuItemView(await loadMenuItem(schoolId, menuItemId));
}

export async function createMenuItem({ schoolId, body, actorId, req }) {
  const m = await MenuItem.create({ schoolId, ...body, createdBy: actorId });
  await recordAudit({
    action: 'menu_item.create',
    schoolId,
    actorId,
    entity: { type: 'MenuItem', id: m._id },
    req,
  });
  return menuItemView(m);
}

export async function updateMenuItem({ schoolId, menuItemId, patch, actorId, req }) {
  const m = await loadMenuItem(schoolId, menuItemId);
  m.set({ ...patch, updatedBy: actorId });
  const changes = m.modifiedPaths().filter((p) => p in patch);
  await m.save();
  await recordAudit({
    action: 'menu_item.update',
    schoolId,
    actorId,
    entity: { type: 'MenuItem', id: m._id },
    changes,
    req,
  });
  return menuItemView(m);
}

export async function removeMenuItem({ schoolId, menuItemId, actorId, req }) {
  const m = await loadMenuItem(schoolId, menuItemId);
  await /** @type {any} */ (m).softDelete(actorId);
  await recordAudit({
    action: 'menu_item.delete',
    schoolId,
    actorId,
    entity: { type: 'MenuItem', id: m._id },
    req,
  });
}

// ---- Roster projection --------------------------------------------------------------------------
/** First name (or preferred name) and last initial: enough to find the child at the counter. */
const displayName = (s) => `${s.preferredName || s.firstName} ${String(s.lastName).charAt(0)}.`;

/**
 * Verified, current allergy records of enrolled students, with the student decoration needed for
 * the cafeteria projection. Unverified records are deliberately excluded from matching.
 */
async function verifiedRecords(schoolId) {
  const records = await AllergyRecord.find({ schoolId, verificationStatus: 'verified' })
    .select('studentId allergenLabel')
    .lean();
  const students = await Student.find({
    schoolId,
    _id: { $in: [...new Set(records.map((r) => String(r.studentId)))] },
    enrollmentStatus: { $ne: 'withdrawn' },
  })
    .select('firstName lastName preferredName studentNumber classroomId')
    .lean();
  const byId = new Map(students.map((s) => [String(s._id), s]));
  return {
    records: records
      .filter((r) => byId.has(String(r.studentId)))
      .map((r) => ({ _id: r._id, studentId: r.studentId, allergenLabel: r.allergenLabel })),
    students: byId,
  };
}

/** Cafeteria roster: one row per student with verified allergen names. No other clinical data. */
export async function roster(schoolId) {
  const { records, students } = await verifiedRecords(schoolId);
  const classrooms = new Map(
    (await Classroom.find({ schoolId }).select('name').lean()).map((c) => [String(c._id), c.name]),
  );
  const rows = new Map();
  for (const r of records) {
    const s = students.get(String(r.studentId));
    const key = String(s._id);
    if (!rows.has(key))
      rows.set(key, {
        studentId: key,
        displayName: displayName(s),
        classroom: s.classroomId ? (classrooms.get(String(s.classroomId)) ?? null) : null,
        allergens: [],
      });
    rows.get(key).allergens.push(r.allergenLabel);
  }
  return [...rows.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

// ---- Labels and reviews -------------------------------------------------------------------------
/** @param {any} r @param {Map<string, any>} [projection] studentId → { displayName, classroom } */
export function reviewView(r, projection = new Map()) {
  return {
    id: String(r._id),
    labelId: String(r.labelId),
    menuItemId: id(r.menuItemId),
    status: r.status,
    aiDraft: r.aiDraft
      ? {
          productName: r.aiDraft.productName ?? '',
          ingredients: r.aiDraft.ingredients ?? '',
          allergenStatement: r.aiDraft.allergenStatement ?? '',
          readable: Boolean(r.aiDraft.readable),
          warnings: r.aiDraft.warnings ?? [],
          possibleAllergens: (r.aiDraft.possibleAllergens ?? []).map((p) => ({
            allergen: p.allergen,
            evidence: p.evidence,
            kind: p.kind,
          })),
        }
      : null,
    aiRun: r.aiRun
      ? {
          task: r.aiRun.task,
          provider: r.aiRun.provider,
          model: r.aiRun.model,
          promptVersion: r.aiRun.promptVersion,
          status: r.aiRun.status,
          errorCode: r.aiRun.errorCode ?? null,
          completedAt: r.aiRun.completedAt,
        }
      : null,
    confirmed: r.confirmed
      ? {
          productName: r.confirmed.productName,
          ingredientsText: r.confirmed.ingredientsText,
          allergenStatement: r.confirmed.allergenStatement,
          readable: r.confirmed.readable,
          acknowledgedAiDraft: r.confirmed.acknowledgedAiDraft,
          confirmedBy: id(r.confirmed.confirmedBy),
          confirmedAt: r.confirmed.confirmedAt,
        }
      : null,
    matches: (r.matches ?? []).map((m) => ({
      studentId: String(m.studentId),
      displayName: projection.get(String(m.studentId))?.displayName ?? 'Student',
      classroom: projection.get(String(m.studentId))?.classroom ?? null,
      allergen: m.allergen,
      term: m.term,
      evidenceText: m.evidenceText,
      kind: m.kind,
      source: m.source,
    })),
    matchedAt: r.matchedAt,
    decisionId: id(r.decisionId),
    createdAt: r.createdAt,
  };
}

async function projectionFor(schoolId, reviews) {
  const ids = [...new Set(reviews.flatMap((r) => (r.matches ?? []).map((m) => String(m.studentId))))];
  if (!ids.length) return new Map();
  const students = await Student.find({ schoolId, _id: { $in: ids } })
    .select('firstName lastName preferredName classroomId')
    .lean();
  const classrooms = new Map(
    (
      await Classroom.find({ schoolId, _id: { $in: students.map((s) => s.classroomId).filter(Boolean) } })
        .select('name')
        .lean()
    ).map((c) => [String(c._id), c.name]),
  );
  return new Map(
    students.map((s) => [
      String(s._id),
      {
        displayName: displayName(s),
        classroom: s.classroomId ? (classrooms.get(String(s.classroomId)) ?? null) : null,
      },
    ]),
  );
}

async function decorate(schoolId, reviews) {
  const projection = await projectionFor(schoolId, reviews);
  return reviews.map((r) => reviewView(r, projection));
}

/**
 * Record a label and, when AI is available, attach a DRAFT extraction. The AI never sees student
 * identifiers (they are redacted from the text) and its output is never used for matching until a
 * person confirms the text.
 */
export async function createLabel({ tenant, body, actorId, req }) {
  const schoolId = tenant.schoolId;
  if (body.menuItemId) await loadMenuItem(schoolId, body.menuItemId);
  let image = null;
  if (body.source === 'photo') {
    const { mimeType, buffer } = await readLabelImage(tenant, body.imageFileId);
    image = { mimeType, base64: buffer.toString('base64') };
  }
  const label = await IngredientLabel.create({
    schoolId,
    source: body.source,
    imageFileId: body.imageFileId ?? null,
    productName: body.productName,
    brand: body.brand,
    rawText: body.rawText,
    menuItemId: body.menuItemId ?? null,
    createdBy: actorId,
  });

  /** @type {any} */
  let aiDraft = null;
  /** @type {any} */
  let aiRun = null;
  // Typed (manual) text is already what a person read; AI extraction is for photos and pastes.
  if (body.source !== 'manual') {
    const { records, students } = await verifiedRecords(schoolId);
    const allergenTerms = [...new Set(records.map((r) => r.allergenLabel))].sort();
    const identifiers = [...students.values()].flatMap((s) => [
      s.firstName,
      s.lastName,
      s.preferredName,
      s.studentNumber,
    ]);
    const { text } = redactIdentifiers(body.rawText ?? '', identifiers.filter(Boolean));
    const result = await runAi({
      prompt: extraction,
      school: tenant.school,
      actorId,
      ctx: { allergenTerms, text, image, isPasted: body.source === 'pasted' },
      meta: { allergenTerms, text, hasImage: Boolean(image) },
      subject: { type: 'IngredientLabel', id: label._id },
    });
    aiRun = result.aiRun;
    if (result.status === 'succeeded') aiDraft = result.output;
  }

  const review = await IngredientReview.create({
    schoolId,
    labelId: label._id,
    menuItemId: label.menuItemId,
    aiDraft,
    aiRun,
    createdBy: actorId,
  });
  await recordAudit({
    action: 'ingredient_review.create',
    schoolId,
    actorId,
    entity: { type: 'IngredientReview', id: review._id },
    metadata: { source: body.source, aiStatus: aiRun?.status ?? 'not_requested' },
    req,
  });
  return { label: labelView(label), review: reviewView(review) };
}

/** @param {any} l */
export const labelView = (l) => ({
  id: String(l._id),
  source: l.source,
  imageFileId: id(l.imageFileId),
  productName: l.productName,
  brand: l.brand,
  rawText: l.rawText,
  menuItemId: id(l.menuItemId),
  createdAt: l.createdAt,
});

export async function listReviews(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  if (q.status) filter.status = q.status;
  const [rows, total] = await Promise.all([
    IngredientReview.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    IngredientReview.countDocuments(filter),
  ]);
  return { items: await decorate(schoolId, rows), total };
}

async function loadReview(schoolId, reviewId) {
  const r = await IngredientReview.findOne({ schoolId, _id: reviewId });
  if (!r) throw errors.notFound('Review not found.');
  return r;
}

export async function getReview(schoolId, reviewId) {
  const r = await loadReview(schoolId, reviewId);
  const label = await IngredientLabel.findOne({ schoolId, _id: r.labelId }).lean();
  const [view] = await decorate(schoolId, [r]);
  return { ...view, label: label ? labelView(label) : null };
}

/**
 * A person confirms the text they read. The matcher then runs against verified allergies only.
 * AI suggestions can add `uncertain` matches but never remove a dictionary match.
 */
export async function confirmReview({ schoolId, reviewId, body, actorId, req }) {
  const r = await loadReview(schoolId, reviewId);
  if (r.status !== 'ready_for_review' && r.status !== 'confirmed')
    throw errors.conflict('This review already has a decision.', 'REVIEW_DECIDED');
  if (r.aiDraft && !body.acknowledgedAiDraft)
    throw errors.validation([
      {
        location: 'body',
        path: 'acknowledgedAiDraft',
        message: 'Confirm that you checked the AI draft against the label.',
      },
    ]);
  let declaredAllergens = [];
  if (r.menuItemId)
    declaredAllergens =
      (await MenuItem.findOne({ schoolId, _id: r.menuItemId }).lean())?.declaredAllergens ?? [];
  const { records } = await verifiedRecords(schoolId);
  /** @type {any[]} */
  const matched = matchRecords(
    { ingredientsText: body.ingredientsText, allergenStatement: body.allergenStatement, declaredAllergens },
    records,
    r.aiDraft?.possibleAllergens ?? [],
  );
  r.set({
    confirmed: { ...body, confirmedBy: actorId, confirmedAt: new Date() },
    matches: matched.map((m) => ({
      allergyRecordId: m._id,
      studentId: m.studentId,
      allergen: m.match.allergen,
      term: m.match.term,
      evidenceText: m.match.evidenceText,
      kind: m.match.kind,
      source: m.match.source,
    })),
    matchedAt: new Date(),
    status: 'confirmed',
    updatedBy: actorId,
  });
  await r.save();
  await recordAudit({
    action: 'ingredient_review.confirm',
    schoolId,
    actorId,
    entity: { type: 'IngredientReview', id: r._id },
    metadata: { matchCount: matched.length, aiAssisted: Boolean(r.aiDraft) },
    req,
  });
  const [view] = await decorate(schoolId, [r]);
  return view;
}

// ---- Decisions ----------------------------------------------------------------------------------
/** @param {any} d */
export const decisionView = (d) => ({
  id: String(d._id),
  reviewId: String(d.reviewId),
  menuItemId: id(d.menuItemId),
  reference: d.reference,
  decision: d.decision,
  label: CAFETERIA_DECISION_LABELS[d.decision],
  notes: d.notes,
  decidedBy: String(d.decidedBy),
  decidedAt: d.decidedAt,
  snapshot: {
    productName: d.snapshot?.productName ?? '',
    ingredientsText: d.snapshot?.ingredientsText ?? '',
    allergenStatement: d.snapshot?.allergenStatement ?? '',
    readable: Boolean(d.snapshot?.readable),
    matchedAllergens: d.snapshot?.matchedAllergens ?? [],
    matchCount: d.snapshot?.matchCount ?? 0,
    uncertainCount: d.snapshot?.uncertainCount ?? 0,
    aiAssisted: Boolean(d.snapshot?.aiAssisted),
  },
  escalation: {
    status: d.escalation?.status ?? 'none',
    openedAt: d.escalation?.openedAt ?? null,
    acknowledgedBy: id(d.escalation?.acknowledgedBy),
    acknowledgedAt: d.escalation?.acknowledgedAt ?? null,
    resolvedBy: id(d.escalation?.resolvedBy),
    resolvedAt: d.escalation?.resolvedAt ?? null,
    resolutionNotes: d.escalation?.resolutionNotes ?? '',
  },
  createdAt: d.createdAt,
});

const hashOf = (reviewId, body) =>
  createHash('sha256')
    .update(JSON.stringify([String(reviewId), body.decision, body.notes ?? '']))
    .digest('hex');

/**
 * Record a decision. Retrying with the same idempotency key and body returns the original
 * decision; the same key with a different body is a conflict.
 * @returns {Promise<{ decision: any, created: boolean }>}
 */
export async function decide({ tenant, reviewId, body, actorId, req }) {
  const schoolId = tenant.schoolId;
  const requestHash = hashOf(reviewId, body);
  const existing = await CafeteriaDecision.findOne({ schoolId, idempotencyKey: body.idempotencyKey }).lean();
  if (existing) {
    if (existing.requestHash !== requestHash)
      throw errors.conflict(
        'This request key was already used for a different decision.',
        'IDEMPOTENCY_MISMATCH',
      );
    return { decision: decisionView(existing), created: false };
  }

  const r = await loadReview(schoolId, reviewId);
  if (r.status === 'decided' || r.status === 'escalated')
    throw errors.conflict('This review already has a decision.', 'REVIEW_DECIDED');
  if (r.status !== 'confirmed' || !r.confirmed)
    throw errors.conflict('Confirm the ingredient text before recording a decision.', 'REVIEW_NOT_CONFIRMED');
  const matches = r.matches ?? [];
  if (body.decision === 'no_allergen_identified') {
    if (matches.length)
      throw errors.conflict(
        'Allergen matches were found. Choose another outcome or escalate to the nurse.',
        'MATCHES_PRESENT',
      );
    if (!r.confirmed.readable)
      throw errors.conflict(
        'The label was not fully readable. Choose another outcome.',
        'LABEL_NOT_READABLE',
      );
  }
  const escalated = body.decision === 'escalated_to_nurse';
  const now = new Date();

  let decision;
  try {
    decision = await withTransaction(async (session) => {
      const reference = await nextReference(schoolId, 'CAF', now.getUTCFullYear(), session);
      const [d] = await CafeteriaDecision.create(
        [
          {
            schoolId,
            reviewId: r._id,
            menuItemId: r.menuItemId,
            reference,
            decision: body.decision,
            notes: body.notes,
            decidedBy: actorId,
            decidedAt: now,
            snapshot: {
              productName: r.confirmed.productName,
              ingredientsText: r.confirmed.ingredientsText,
              allergenStatement: r.confirmed.allergenStatement,
              readable: r.confirmed.readable,
              matchedAllergens: [...new Set(matches.map((m) => m.allergen))],
              matchCount: matches.length,
              uncertainCount: matches.filter((m) => m.kind === 'uncertain').length,
              aiAssisted: Boolean(r.aiDraft),
            },
            escalation: escalated ? { status: 'open', openedAt: now } : { status: 'none' },
            idempotencyKey: body.idempotencyKey,
            requestHash,
            createdBy: actorId,
          },
        ],
        { session },
      );
      r.set({ status: escalated ? 'escalated' : 'decided', decisionId: d._id, updatedBy: actorId });
      await r.save({ session });
      if (r.menuItemId)
        await MenuItem.updateOne(
          { schoolId, _id: r.menuItemId },
          { $set: { latestDecision: { id: d._id, decision: d.decision, reference, decidedAt: now } } },
          { session },
        );
      await recordAudit({
        action: 'cafeteria_decision.create',
        schoolId,
        actorId,
        entity: { type: 'CafeteriaDecision', id: d._id },
        metadata: { decision: d.decision, reference, matchCount: matches.length },
        req,
        session,
      });
      return d;
    });
  } catch (err) {
    // A concurrent retry with the same key won the race: answer as the retry would.
    if (
      /** @type {any} */ (err)?.code === 11000 &&
      /idempotencyKey/.test(String(/** @type {any} */ (err).message))
    ) {
      const again = await CafeteriaDecision.findOne({ schoolId, idempotencyKey: body.idempotencyKey }).lean();
      if (again && again.requestHash === requestHash)
        return { decision: decisionView(again), created: false };
      throw errors.conflict(
        'This request key was already used for a different decision.',
        'IDEMPOTENCY_MISMATCH',
      );
    }
    throw err;
  }

  if (escalated)
    notify(async () => {
      const nurses = await membersWithPermission(schoolId, 'escalation.resolve');
      const url = `${env().WEB_APP_URL}/s/${schoolId}/cafeteria/escalations`;
      for (const n of nurses) await emails.escalationOpened(n.email, tenant.school.name, url);
    });
  return { decision: decisionView(decision), created: true };
}

export async function getDecision(schoolId, decisionId) {
  const d = await CafeteriaDecision.findOne({ schoolId, _id: decisionId }).lean();
  if (!d) throw errors.notFound('Decision not found.');
  return decisionView(d);
}

// ---- Escalations --------------------------------------------------------------------------------
export async function listEscalations(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  filter['escalation.status'] = q.status ?? { $in: ['open', 'acknowledged'] };
  const [rows, total] = await Promise.all([
    CafeteriaDecision.find(filter)
      .sort({ 'escalation.openedAt': q.status === 'resolved' ? -1 : 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    CafeteriaDecision.countDocuments(filter),
  ]);
  const reviews = await IngredientReview.find({ schoolId, _id: { $in: rows.map((d) => d.reviewId) } }).lean();
  const views = new Map((await decorate(schoolId, reviews)).map((v) => [v.id, v]));
  return {
    items: rows.map((d) => ({ ...decisionView(d), matches: views.get(String(d.reviewId))?.matches ?? [] })),
    total,
  };
}

async function transition({ schoolId, decisionId, from, set, action, actorId, req }) {
  const d = await CafeteriaDecision.findOneAndUpdate(
    { schoolId, _id: decisionId, 'escalation.status': { $in: from } },
    { $set: { ...set, updatedBy: actorId } },
    { new: true },
  ).lean();
  if (!d) {
    const exists = await CafeteriaDecision.exists({
      schoolId,
      _id: decisionId,
      'escalation.status': { $ne: 'none' },
    });
    if (!exists) throw errors.notFound('Escalation not found.');
    throw errors.conflict('This escalation has already moved on.', 'ESCALATION_STATE');
  }
  await recordAudit({
    action,
    schoolId,
    actorId,
    entity: { type: 'CafeteriaDecision', id: d._id },
    changes: Object.keys(set),
    req,
  });
  return decisionView(d);
}

export const acknowledgeEscalation = ({ schoolId, decisionId, actorId, req }) =>
  transition({
    schoolId,
    decisionId,
    from: ['open'],
    set: {
      'escalation.status': 'acknowledged',
      'escalation.acknowledgedBy': actorId,
      'escalation.acknowledgedAt': new Date(),
    },
    action: 'escalation.acknowledge',
    actorId,
    req,
  });

export const resolveEscalation = ({ schoolId, decisionId, body, actorId, req }) =>
  transition({
    schoolId,
    decisionId,
    from: ['open', 'acknowledged'],
    set: {
      'escalation.status': 'resolved',
      'escalation.resolvedBy': actorId,
      'escalation.resolvedAt': new Date(),
      'escalation.resolutionNotes': body.resolutionNotes,
    },
    action: 'escalation.resolve',
    actorId,
    req,
  });
