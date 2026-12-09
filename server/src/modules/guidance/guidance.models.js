// @ts-check
import mongoose from 'mongoose';
import {
  BRIEFING_FOCUS,
  BRIEFING_ROLES,
  BRIEFING_STATUSES,
  GUIDE_SECTIONS,
  GUIDE_STATUSES,
  STAFF_QUESTION_STATUSES,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

/** Thrown when code tries to change an approved guide or a distributed briefing. */
export class GuidanceLockedError extends Error {
  constructor(message = 'Approved guidance cannot be changed') {
    super(message);
    this.name = 'GuidanceLockedError';
  }
}

const sectionSchema = new mongoose.Schema(
  { title: { type: String, enum: GUIDE_SECTIONS, required: true }, pids: { type: [String], default: [] } },
  { _id: false },
);

/**
 * A quick-reference guide to one child's APPROVED plan: the plan's own paragraphs (by pid), sorted
 * into fixed sections. It never holds rewritten text. Approved by a nurse or administrator; staff who
 * can see the child acknowledge it. Locked once approved (only acknowledgements and archiving).
 */
const guideSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  sections: { type: [sectionSchema], default: [] },
  ai: { type: { sections: { type: [sectionSchema], default: [] } }, default: null },
  aiRun: { type: aiRunSchema, default: null },
  status: { type: String, enum: GUIDE_STATUSES, default: 'draft' },
  approvedBy: { type: ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  acknowledgements: {
    type: [
      new mongoose.Schema(
        { userId: { type: ObjectId, ref: 'User' }, at: Date, planVersionId: ObjectId },
        { _id: false },
      ),
    ],
    default: [],
  },
});
guideSchema.plugin(tenantScoped, { index: false });
guideSchema.plugin(auditFields);
guideSchema.index({ schoolId: 1, studentId: 1, status: 1 });
// At most one approved guide per student.
guideSchema.index(
  { schoolId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { status: 'approved' }, name: 'one_approved_guide' },
);
guideSchema.pre('save', function lockApproved() {
  const doc = /** @type {any} */ (this);
  if (doc.isNew || doc.$locals.loadedStatus !== 'approved') return;
  const allowed = new Set(['acknowledgements', 'status', 'updatedBy', 'updatedAt']);
  if (doc.modifiedPaths().some((p) => !allowed.has(p.split('.')[0])))
    throw new GuidanceLockedError('An approved guide cannot be edited. Create a new guide.');
  if (doc.isModified('status') && doc.status !== 'archived') throw new GuidanceLockedError();
});
guideSchema.post('init', function remember() {
  /** @type {any} */ (this).$locals.loadedStatus = /** @type {any} */ (this).status;
});
export const EmergencyGuide = defineModel('EmergencyGuide', guideSchema);

const reminderSchema = createSchema({
  guideId: { type: ObjectId, required: true },
  userId: { type: ObjectId, required: true },
});
reminderSchema.plugin(tenantScoped, { index: false });
reminderSchema.index({ schoolId: 1, guideId: 1, userId: 1 }, { unique: true });
export const GuideReminder = defineModel('GuideReminder', reminderSchema);

const labelSchema = new mongoose.Schema(
  { pid: { type: String, required: true }, focus: { type: String, enum: BRIEFING_FOCUS, required: true } },
  { _id: false },
);

/**
 * A role-specific reading of one child's APPROVED plan: every paragraph, labelled with how it relates
 * to the role. Never rewritten. A nurse approves, then distributes it to chosen staff, who acknowledge.
 */
const briefingSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  targetRole: { type: String, enum: BRIEFING_ROLES, required: true },
  paragraphs: { type: [labelSchema], default: [] },
  ai: { type: { paragraphs: { type: [labelSchema], default: [] } }, default: null },
  aiRun: { type: aiRunSchema, default: null },
  status: { type: String, enum: BRIEFING_STATUSES, default: 'draft' },
  approvedBy: { type: ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  recipients: {
    type: [
      new mongoose.Schema(
        {
          userId: { type: ObjectId, ref: 'User', required: true },
          deliveredAt: { type: Date, required: true },
          acknowledgedAt: { type: Date, default: null },
        },
        { _id: false },
      ),
    ],
    default: [],
  },
});
briefingSchema.plugin(tenantScoped, { index: false });
briefingSchema.plugin(auditFields);
briefingSchema.index({ schoolId: 1, studentId: 1 });
briefingSchema.index({ schoolId: 1, 'recipients.userId': 1 });
briefingSchema.pre('save', function lockApproved() {
  const doc = /** @type {any} */ (this);
  if (doc.isNew || doc.$locals.loadedStatus === 'draft') return;
  const allowed = new Set(['recipients', 'status', 'updatedBy', 'updatedAt']);
  if (doc.modifiedPaths().some((p) => !allowed.has(p.split('.')[0])))
    throw new GuidanceLockedError('An approved briefing cannot be edited. Create a new briefing.');
});
briefingSchema.post('init', function remember() {
  /** @type {any} */ (this).$locals.loadedStatus = /** @type {any} */ (this).status;
});
export const StaffBriefing = defineModel('StaffBriefing', briefingSchema);

const answerSchema = new mongoose.Schema(
  {
    answer: { type: String, default: '', maxlength: 6000 },
    citations: { type: [String], default: [] },
    notInPlan: { type: Boolean, default: false },
    reviewNotes: { type: [String], default: [] },
  },
  { _id: false },
);

/**
 * A staff member's question about a child's APPROVED plan. The AI draft is private to the asker and
 * shown as unreviewed; a nurse may approve an answer (edited, with citations) or decline it.
 */
const staffQuestionSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  askedBy: { type: ObjectId, ref: 'User', required: true },
  question: { type: String, required: true, trim: true, maxlength: 2000 },
  draft: { type: answerSchema, default: null },
  aiRun: { type: aiRunSchema, default: null },
  status: { type: String, enum: STAFF_QUESTION_STATUSES, default: 'private_draft' },
  submittedAt: { type: Date, default: null },
  review: {
    type: new mongoose.Schema(
      {
        answer: { type: String, default: '' },
        citations: { type: [String], default: [] },
        notInPlan: { type: Boolean, default: false },
        note: { type: String, default: '' },
      },
      { _id: false },
    ),
    default: null,
  },
  reviewedBy: { type: ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
});
staffQuestionSchema.plugin(tenantScoped, { index: false });
staffQuestionSchema.plugin(auditFields);
staffQuestionSchema.index({ schoolId: 1, askedBy: 1, createdAt: -1 });
staffQuestionSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
export const StaffPlanQuestion = defineModel('StaffPlanQuestion', staffQuestionSchema);
