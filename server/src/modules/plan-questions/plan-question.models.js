// @ts-check
import mongoose from 'mongoose';
import { LANGUAGE_CODES, PLAN_QUESTION_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

const citationSchema = new mongoose.Schema(
  { pid: { type: String, required: true }, text: { type: String, required: true } },
  { _id: false },
);

/**
 * A family's question about a child's approved plan, and the answer a nurse RELEASED. Drafts live
 * in PlanAnswerDraft, a separate collection that no family route reads.
 */
const questionSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  askedBy: { type: ObjectId, ref: 'User', required: true },
  language: { type: String, enum: LANGUAGE_CODES, default: 'en' },
  question: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: PLAN_QUESTION_STATUSES, default: 'submitted' },
  answer: {
    type: new mongoose.Schema(
      {
        text: { type: String, required: true, maxlength: 6000 },
        citations: { type: [citationSchema], default: [] },
        notInPlan: { type: Boolean, default: false },
        planVersionId: { type: ObjectId, required: true },
        releasedBy: { type: ObjectId, ref: 'User', required: true },
        releasedAt: { type: Date, required: true },
      },
      { _id: false },
    ),
    default: null,
  },
  closedBy: { type: ObjectId, ref: 'User', default: null },
  closedAt: { type: Date, default: null },
  closedReason: { type: String, maxlength: 500, default: '' },
});
questionSchema.plugin(tenantScoped);
questionSchema.plugin(auditFields);
questionSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
questionSchema.index({ schoolId: 1, studentId: 1, askedBy: 1, createdAt: -1 });
export const PlanQuestion = defineModel('PlanQuestion', questionSchema);

/** The working answer: the AI suggestion (if any) and the nurse's edited text. Staff only. */
const draftSchema = createSchema({
  questionId: { type: ObjectId, ref: 'PlanQuestion', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  text: { type: String, default: '', maxlength: 6000 },
  citations: { type: [String], default: [] },
  notInPlan: { type: Boolean, default: false },
  ai: {
    type: new mongoose.Schema(
      {
        answer: String,
        citations: [String],
        notInPlan: Boolean,
        reviewNotes: [String],
      },
      { _id: false },
    ),
    default: null,
  },
  aiRun: { type: aiRunSchema, default: null },
  editedBy: { type: ObjectId, ref: 'User', default: null },
  editedAt: { type: Date, default: null },
});
draftSchema.plugin(tenantScoped);
draftSchema.plugin(auditFields);
draftSchema.index({ schoolId: 1, questionId: 1 }, { unique: true });
export const PlanAnswerDraft = defineModel('PlanAnswerDraft', draftSchema);
