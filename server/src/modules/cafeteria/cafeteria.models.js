// @ts-check
import mongoose from 'mongoose';
import {
  CAFETERIA_DECISIONS,
  ESCALATION_STATUSES,
  INGREDIENT_REVIEW_STATUSES,
  LABEL_SOURCES,
  MATCH_KINDS,
  MATCH_SOURCES,
  MEAL_PERIODS,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { softDelete } from '../../db/plugins/soft-delete.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

// ---- Menu items ---------------------------------------------------------------------------------
const menuItemSchema = createSchema({
  name: { type: String, trim: true, required: true, maxlength: 160 },
  servedOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  mealPeriod: { type: String, enum: MEAL_PERIODS, default: 'lunch' },
  ingredientsText: { type: String, default: '', maxlength: 12000 },
  declaredAllergens: { type: [String], default: [] },
  notes: { type: String, default: '', maxlength: 1000 },
  latestDecision: {
    id: { type: ObjectId, default: null },
    decision: { type: String, enum: [...CAFETERIA_DECISIONS, null], default: null },
    reference: { type: String, default: null },
    decidedAt: { type: Date, default: null },
  },
});
menuItemSchema.plugin(tenantScoped);
menuItemSchema.plugin(auditFields);
menuItemSchema.plugin(softDelete);
menuItemSchema.index({ schoolId: 1, servedOn: 1 });
export const MenuItem = defineModel('MenuItem', menuItemSchema);

// ---- Labels -------------------------------------------------------------------------------------
const labelSchema = createSchema({
  source: { type: String, enum: LABEL_SOURCES, required: true },
  imageFileId: { type: ObjectId, ref: 'FileAsset', default: null },
  productName: { type: String, default: '', maxlength: 200 },
  brand: { type: String, default: '', maxlength: 120 },
  /** As submitted (pasted or typed). Never sent to a provider without redaction. */
  rawText: { type: String, default: '', maxlength: 12000 },
  menuItemId: { type: ObjectId, ref: 'MenuItem', default: null },
});
labelSchema.plugin(tenantScoped);
labelSchema.plugin(auditFields);
labelSchema.index({ schoolId: 1, createdAt: -1 });
export const IngredientLabel = defineModel('IngredientLabel', labelSchema);

// ---- Reviews ------------------------------------------------------------------------------------
const aiRunSchema = new mongoose.Schema(
  {
    task: String,
    provider: String,
    model: String,
    promptVersion: String,
    inputHash: String,
    status: String,
    errorCode: { type: String, default: null },
    startedAt: Date,
    completedAt: Date,
    latencyMs: Number,
    tokenUsage: { in: Number, out: Number },
  },
  { _id: false },
);

const reviewSchema = createSchema({
  labelId: { type: ObjectId, ref: 'IngredientLabel', required: true },
  menuItemId: { type: ObjectId, ref: 'MenuItem', default: null },
  /** Unreviewed AI output. Shown as a draft only; never used for matching or decisions. */
  aiDraft: {
    type: new mongoose.Schema(
      {
        productName: String,
        ingredients: String,
        allergenStatement: String,
        readable: Boolean,
        warnings: [String],
        possibleAllergens: [{ _id: false, allergen: String, evidence: String, kind: String }],
      },
      { _id: false },
    ),
    default: null,
  },
  aiRun: { type: aiRunSchema, default: null },
  /** What a person confirmed after reading the label (and the AI draft, if any). */
  confirmed: {
    type: new mongoose.Schema(
      {
        productName: String,
        ingredientsText: String,
        allergenStatement: String,
        readable: Boolean,
        acknowledgedAiDraft: Boolean,
        confirmedBy: { type: ObjectId, ref: 'User' },
        confirmedAt: Date,
      },
      { _id: false },
    ),
    default: null,
  },
  matches: [
    {
      _id: false,
      allergyRecordId: { type: ObjectId, ref: 'AllergyRecord' },
      studentId: { type: ObjectId, ref: 'Student' },
      allergen: String,
      term: String,
      evidenceText: String,
      kind: { type: String, enum: MATCH_KINDS },
      source: { type: String, enum: MATCH_SOURCES },
    },
  ],
  matchedAt: { type: Date, default: null },
  status: { type: String, enum: INGREDIENT_REVIEW_STATUSES, default: 'ready_for_review' },
  decisionId: { type: ObjectId, ref: 'CafeteriaDecision', default: null },
});
reviewSchema.plugin(tenantScoped);
reviewSchema.plugin(auditFields);
reviewSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
export const IngredientReview = defineModel('IngredientReview', reviewSchema);

// ---- Decisions ----------------------------------------------------------------------------------
export class DecisionImmutableError extends Error {
  constructor() {
    super('Cafeteria decisions cannot be changed. Record a new review instead.');
    this.name = 'DecisionImmutableError';
  }
}

const decisionSchema = createSchema({
  reviewId: { type: ObjectId, ref: 'IngredientReview', required: true },
  menuItemId: { type: ObjectId, ref: 'MenuItem', default: null },
  reference: { type: String, required: true },
  decision: { type: String, enum: CAFETERIA_DECISIONS, required: true },
  notes: { type: String, default: '', maxlength: 1000 },
  decidedBy: { type: ObjectId, ref: 'User', required: true },
  decidedAt: { type: Date, required: true },
  snapshot: {
    productName: String,
    ingredientsText: String,
    allergenStatement: String,
    readable: Boolean,
    /** Allergen terms only: no student names or clinical details. */
    matchedAllergens: [String],
    matchCount: Number,
    uncertainCount: Number,
    aiAssisted: Boolean,
  },
  escalation: {
    status: { type: String, enum: ESCALATION_STATUSES, default: 'none' },
    openedAt: { type: Date, default: null },
    acknowledgedBy: { type: ObjectId, ref: 'User', default: null },
    acknowledgedAt: { type: Date, default: null },
    resolvedBy: { type: ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    resolutionNotes: { type: String, default: '', maxlength: 1000 },
  },
  idempotencyKey: { type: String, required: true },
  requestHash: { type: String, required: true },
});
decisionSchema.plugin(tenantScoped);
decisionSchema.plugin(auditFields);
decisionSchema.index({ schoolId: 1, reference: 1 }, { unique: true });
decisionSchema.index({ schoolId: 1, idempotencyKey: 1 }, { unique: true });
decisionSchema.index({ schoolId: 1, 'escalation.status': 1, createdAt: -1 });
decisionSchema.index({ schoolId: 1, menuItemId: 1, createdAt: -1 });

/** Only the escalation workflow may change after a decision is recorded. */
const MUTABLE = /^(escalation(\.|$)|updatedAt$|updatedBy$)/;
decisionSchema.pre('save', function () {
  if (this.isNew) return;
  const bad = this.modifiedPaths({ includeChildren: false }).filter((p) => !MUTABLE.test(p));
  if (bad.length) throw new DecisionImmutableError();
});
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace']) {
  decisionSchema.pre(/** @type {any} */ (op), { query: true, document: false }, function () {
    const update = /** @type {any} */ (this).getUpdate() ?? {};
    const paths = Object.entries(update).flatMap(([k, v]) =>
      k.startsWith('$') ? Object.keys(v ?? {}) : [k],
    );
    if (op.includes('Replace') || op === 'replaceOne' || paths.some((p) => !MUTABLE.test(p)))
      throw new DecisionImmutableError();
  });
}
for (const op of ['deleteOne', 'deleteMany', 'findOneAndDelete']) {
  decisionSchema.pre(/** @type {any} */ (op), { document: false, query: true }, function () {
    throw new DecisionImmutableError();
  });
}
decisionSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw new DecisionImmutableError();
});
export const CafeteriaDecision = defineModel('CafeteriaDecision', decisionSchema);

// ---- Reference counter --------------------------------------------------------------------------
const counterSchema = createSchema({
  key: { type: String, required: true },
  seq: { type: Number, default: 0 },
});
counterSchema.plugin(tenantScoped);
counterSchema.index({ schoolId: 1, key: 1 }, { unique: true });
export const Counter = defineModel('Counter', counterSchema);

/** Next human-readable reference such as CAF-2026-000123 (per school and year). */
export async function nextReference(schoolId, prefix, year, session) {
  const key = `${prefix}-${year}`;
  const c = await Counter.findOneAndUpdate(
    { schoolId, key },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, session: session ?? null },
  );
  return `${key}-${String(c.seq).padStart(6, '0')}`;
}
