// @ts-check
import mongoose from 'mongoose';
import {
  TRAINING_ASSIGNABLE_ROLES,
  TRAINING_CATEGORIES,
  TRAINING_COURSE_STATUSES,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

// Modules and quiz questions are embedded in the course so a course version is one document.
// Correct answers live here and are stripped from every learner response (see learnerCourseView).
const questionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    prompt: { type: String, required: true, maxlength: 500 },
    options: [
      {
        _id: false,
        id: { type: String, required: true },
        text: { type: String, required: true, maxlength: 300 },
      },
    ],
    correctOptionIds: { type: [String], default: [] },
  },
  { _id: false },
);
const moduleSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, required: true, maxlength: 20000 },
    durationMinutes: { type: Number, default: 5 },
    questions: { type: [questionSchema], default: [] },
  },
  { _id: true },
);

const courseSchema = createSchema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  category: { type: String, enum: TRAINING_CATEGORIES, default: 'allergy_awareness' },
  description: { type: String, default: '', maxlength: 2000 },
  audienceRoles: { type: [{ type: String, enum: TRAINING_ASSIGNABLE_ROLES }], default: [] },
  renewalIntervalMonths: { type: Number, default: 12, min: 1, max: 60 },
  passMark: { type: Number, default: 80, min: 1, max: 100 },
  modules: { type: [moduleSchema], default: [] },
  status: { type: String, enum: TRAINING_COURSE_STATUSES, default: 'draft' },
  /** Increments whenever published content changes; completions record the version they passed. */
  version: { type: Number, default: 1 },
  publishedAt: { type: Date, default: null },
});
courseSchema.plugin(tenantScoped);
courseSchema.plugin(auditFields);
courseSchema.index({ schoolId: 1, status: 1, title: 1 });
export const TrainingCourse = defineModel('TrainingCourse', courseSchema);

const assignmentSchema = createSchema({
  courseId: { type: ObjectId, ref: 'TrainingCourse', required: true },
  target: {
    type: { type: String, enum: ['member', 'role'], required: true },
    userId: { type: ObjectId, ref: 'User', default: null },
    role: { type: String, enum: [...TRAINING_ASSIGNABLE_ROLES, null], default: null },
  },
  /** School calendar date (YYYY-MM-DD). */
  dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  cancelledAt: { type: Date, default: null },
});
assignmentSchema.plugin(tenantScoped);
assignmentSchema.plugin(auditFields);
assignmentSchema.index({ schoolId: 1, courseId: 1, cancelledAt: 1 });
assignmentSchema.index({ schoolId: 1, 'target.userId': 1 });
assignmentSchema.index({ schoolId: 1, 'target.role': 1 });
export const TrainingAssignment = defineModel('TrainingAssignment', assignmentSchema);

const attemptSchema = createSchema({
  userId: { type: ObjectId, ref: 'User', required: true },
  courseId: { type: ObjectId, ref: 'TrainingCourse', required: true },
  courseVersion: { type: Number, required: true },
  answers: [{ _id: false, questionId: String, optionIds: [String] }],
  score: { type: Number, required: true },
  passed: { type: Boolean, required: true },
});
attemptSchema.plugin(tenantScoped);
attemptSchema.index({ schoolId: 1, userId: 1, courseId: 1, createdAt: -1 });
export const TrainingAttempt = defineModel('TrainingAttempt', attemptSchema);

export class CompletionImmutableError extends Error {
  constructor() {
    super('Training completions cannot be changed. Void it with a reason instead.');
    this.name = 'CompletionImmutableError';
  }
}

const completionSchema = createSchema({
  userId: { type: ObjectId, ref: 'User', required: true },
  courseId: { type: ObjectId, ref: 'TrainingCourse', required: true },
  courseTitle: { type: String, required: true },
  courseVersion: { type: Number, required: true },
  attemptId: { type: ObjectId, ref: 'TrainingAttempt', required: true },
  recordNumber: { type: String, required: true },
  score: { type: Number, required: true },
  completedAt: { type: Date, required: true },
  /** School calendar dates (YYYY-MM-DD). expiresOn is null when the course never needs renewal. */
  completedOn: { type: String, required: true },
  expiresOn: { type: String, default: null },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: ObjectId, ref: 'User', default: null },
  voidReason: { type: String, default: '', maxlength: 500 },
});
completionSchema.plugin(tenantScoped);
completionSchema.index({ schoolId: 1, recordNumber: 1 }, { unique: true });
completionSchema.index({ schoolId: 1, userId: 1, courseId: 1, completedAt: -1 });
completionSchema.index({ schoolId: 1, expiresOn: 1 });

/** Only the void fields may change after a completion is recorded. */
const MUTABLE = /^(voidedAt|voidedBy|voidReason|updatedAt)$/;
completionSchema.pre('save', function () {
  if (this.isNew) return;
  const bad = this.modifiedPaths({ includeChildren: false }).filter((p) => !MUTABLE.test(p));
  if (bad.length) throw new CompletionImmutableError();
});
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace']) {
  completionSchema.pre(/** @type {any} */ (op), { query: true, document: false }, function () {
    const update = /** @type {any} */ (this).getUpdate() ?? {};
    const paths = Object.entries(update).flatMap(([k, v]) =>
      k.startsWith('$') ? Object.keys(v ?? {}) : [k],
    );
    if (op.includes('eplace') || paths.some((p) => !MUTABLE.test(p))) throw new CompletionImmutableError();
  });
}
for (const op of ['deleteOne', 'deleteMany', 'findOneAndDelete']) {
  completionSchema.pre(/** @type {any} */ (op), { query: true, document: false }, function () {
    throw new CompletionImmutableError();
  });
}
completionSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw new CompletionImmutableError();
});
export const TrainingCompletion = defineModel('TrainingCompletion', completionSchema);

/** One row per reminder sent: the unique index makes the reminder job idempotent across instances. */
const reminderSchema = createSchema({
  userId: { type: ObjectId, ref: 'User', required: true },
  courseId: { type: ObjectId, ref: 'TrainingCourse', required: true },
  kind: { type: String, enum: ['overdue', 'expiring', 'expired'], required: true },
  key: { type: String, required: true },
});
reminderSchema.plugin(tenantScoped);
reminderSchema.index({ schoolId: 1, userId: 1, courseId: 1, kind: 1, key: 1 }, { unique: true });
export const TrainingReminder = defineModel('TrainingReminder', reminderSchema);
