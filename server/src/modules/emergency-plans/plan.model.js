// @ts-check
import mongoose from 'mongoose';
import {
  PLAN_LOCKED_STATUSES,
  PLAN_SECTION_KEYS,
  PLAN_STATUSES,
  PLAN_VERSION_STATUSES,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

/** One plan per student; it points at the current approved version and the latest version. */
const planSchema = createSchema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  status: { type: String, enum: PLAN_STATUSES, default: 'none' },
  currentVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmergencyPlanVersion', default: null },
  latestVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmergencyPlanVersion', default: null },
  versionCount: { type: Number, default: 0 },
  /** Review date of the current version (YYYY-MM-DD, school calendar). */
  nextReviewDate: { type: String, default: null },
  /** The review date a reminder was last sent for (makes reminders idempotent across instances). */
  reviewReminderSentFor: { type: String, default: null },
});
planSchema.plugin(tenantScoped);
planSchema.plugin(auditFields);
planSchema.index({ schoolId: 1, studentId: 1 }, { unique: true });
planSchema.index({ schoolId: 1, nextReviewDate: 1 });

export const EmergencyPlan = defineModel('EmergencyPlan', planSchema);

const paragraphSchema = new mongoose.Schema(
  { pid: { type: String, required: true }, text: { type: String, required: true, maxlength: 2000 } },
  { _id: false, strict: 'throw' },
);
const sectionSchema = new mongoose.Schema(
  {
    key: { type: String, enum: PLAN_SECTION_KEYS, required: true },
    title: { type: String, required: true, maxlength: 120 },
    paragraphs: { type: [paragraphSchema], default: [] },
  },
  { _id: false, strict: 'throw' },
);
const medicationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 120 },
    dose: { type: String, maxlength: 120, default: '' },
    route: { type: String, maxlength: 60, default: '' },
    location: { type: String, maxlength: 200, default: '' },
  },
  { _id: false, strict: 'throw' },
);

const versionSchema = createSchema({
  planId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmergencyPlan', required: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  versionNumber: { type: Number, required: true, min: 1 },
  status: { type: String, enum: PLAN_VERSION_STATUSES, default: 'draft' },
  /** Sections of paragraphs with stable ids, so later features can quote exact paragraphs. */
  content: { sections: { type: [sectionSchema], default: [] } },
  structured: {
    medications: { type: [medicationSchema], default: [] },
    physician: {
      name: { type: String, maxlength: 120, default: '' },
      phone: { type: String, maxlength: 32, default: '' },
      organization: { type: String, maxlength: 160, default: '' },
    },
  },
  changeSummary: { type: String, maxlength: 500, default: '' },
  sourceDocumentIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  basedOnVersionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  submittedAt: { type: Date, default: null },
  approvingAuthority: {
    name: { type: String, maxlength: 120, default: '' },
    credential: { type: String, maxlength: 80, default: '' },
    organization: { type: String, maxlength: 160, default: '' },
  },
  approvalDate: { type: String, default: null },
  effectiveFrom: { type: String, default: null },
  reviewDate: { type: String, default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  contentHash: { type: String, default: null },
  rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rejectedAt: { type: Date, default: null },
  rejectionReason: { type: String, maxlength: 500, default: '' },
  supersededAt: { type: Date, default: null },
  expiredAt: { type: Date, default: null },
});
versionSchema.plugin(tenantScoped);
versionSchema.plugin(auditFields);
versionSchema.index({ schoolId: 1, planId: 1, versionNumber: 1 }, { unique: true });
versionSchema.index({ schoolId: 1, status: 1 });
versionSchema.index({ status: 1, reviewDate: 1 });

export class PlanVersionImmutableError extends Error {
  constructor(message = 'Approved emergency plan versions cannot be changed') {
    super(message);
    this.name = 'PlanVersionImmutableError';
  }
}

/** Once locked, only these lifecycle transitions are allowed, and only these fields may change. */
const TRANSITIONS = { approved: ['superseded', 'expired'] };
const TRANSITION_FIELDS = new Set(['status', 'supersededAt', 'expiredAt', 'updatedAt', 'updatedBy']);

// Query-level writes bypass document checks, so they are refused outright: every change goes through save().
const QUERY_MUTATIONS = /** @type {const} */ ([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]);
versionSchema.pre([...QUERY_MUTATIONS], { query: true, document: false }, function blockQueryWrites() {
  throw new PlanVersionImmutableError('Plan versions change only through the plan service');
});
versionSchema.pre('deleteOne', { document: true, query: false }, function blockDelete() {
  throw new PlanVersionImmutableError('Plan versions are never deleted');
});
versionSchema.post('init', function rememberStatus() {
  this.$locals.loadedStatus = this.status;
});
versionSchema.pre('save', function guardLocked() {
  if (this.isNew) return;
  const from = /** @type {string} */ (this.$locals.loadedStatus);
  if (!PLAN_LOCKED_STATUSES.includes(from)) return;
  const changed = this.modifiedPaths({ includeChildren: true });
  if (changed.some((p) => !TRANSITION_FIELDS.has(p))) throw new PlanVersionImmutableError();
  if (this.isModified('status') && !(TRANSITIONS[from] ?? []).includes(this.status))
    throw new PlanVersionImmutableError(`A ${from} version cannot become ${this.status}`);
});
versionSchema.post('save', function updateStatus() {
  this.$locals.loadedStatus = this.status;
});

export const EmergencyPlanVersion = defineModel('EmergencyPlanVersion', versionSchema);
