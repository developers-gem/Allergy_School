// @ts-check
import mongoose from 'mongoose';
import { TASK_ANALYSIS_KINDS, TASK_PRIORITIES, TASK_SOURCES, TASK_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Thrown when code tries to change or delete task history. */
export class TaskHistoryLockedError extends Error {
  constructor() {
    super('Task history cannot be changed');
    this.name = 'TaskHistoryLockedError';
  }
}

/**
 * A piece of operational work with one owner. Status moves only along TASK_TRANSITIONS (enforced in
 * the service, which also writes TaskHistory on every change). AI never writes here.
 */
const taskSchema = createSchema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, default: '', maxlength: 4000 },
  source: {
    kind: { type: String, enum: TASK_SOURCES, default: 'manual' },
    refId: { type: ObjectId, default: null },
  },
  ownerId: { type: ObjectId, ref: 'User', required: true },
  departmentId: { type: ObjectId, default: null },
  priority: { type: String, enum: TASK_PRIORITIES, default: 'medium' },
  dueDate: { type: String, required: true, match: DAY },
  status: { type: String, enum: TASK_STATUSES, default: 'open' },
  blockedReason: { type: String, default: '', maxlength: 2000 },
  completionNotes: { type: String, default: '', maxlength: 2000 },
  cancelledReason: { type: String, default: '', maxlength: 2000 },
  attachmentFileIds: { type: [ObjectId], default: [] },
  completedAt: { type: Date, default: null },
  commentCount: { type: Number, default: 0 },
});
taskSchema.plugin(tenantScoped, { index: false });
taskSchema.plugin(auditFields);
taskSchema.index({ schoolId: 1, status: 1, dueDate: 1 });
taskSchema.index({ schoolId: 1, ownerId: 1, status: 1 });
taskSchema.index({ schoolId: 1, 'source.kind': 1, 'source.refId': 1 });
taskSchema.index({ schoolId: 1, attachmentFileIds: 1 });
export const OperationalTask = defineModel('OperationalTask', taskSchema);

const commentSchema = createSchema({
  taskId: { type: ObjectId, ref: 'OperationalTask', required: true },
  authorId: { type: ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, maxlength: 2000 },
});
commentSchema.plugin(tenantScoped, { index: false });
commentSchema.index({ schoolId: 1, taskId: 1, createdAt: 1 });
export const TaskComment = defineModel('TaskComment', commentSchema);

/** One entry per change. Insert-only: no query writes, no re-save, no delete. */
const historySchema = createSchema({
  taskId: { type: ObjectId, ref: 'OperationalTask', required: true },
  actorId: { type: ObjectId, ref: 'User', default: null },
  action: {
    type: String,
    enum: ['created', 'status_changed', 'updated', 'commented', 'attachment_added', 'reassigned'],
    required: true,
  },
  field: { type: String, default: null },
  from: { type: String, default: null, maxlength: 2000 },
  to: { type: String, default: null, maxlength: 2000 },
  note: { type: String, default: '', maxlength: 2000 },
  at: { type: Date, default: () => new Date() },
});
historySchema.plugin(tenantScoped, { index: false });
historySchema.index({ schoolId: 1, taskId: 1, at: 1 });
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]) {
  historySchema.pre(/** @type {any} */ (op), function block() {
    throw new TaskHistoryLockedError();
  });
}
historySchema.pre('save', function onlyInsert() {
  if (!this.isNew) throw new TaskHistoryLockedError();
});
historySchema.pre('deleteOne', { document: true, query: false }, function noDelete() {
  throw new TaskHistoryLockedError();
});
export const TaskHistory = defineModel('TaskHistory', historySchema);

/**
 * A read-only AI analysis of selected tasks: the evidence sent (numbered tasks, names already
 * replaced), the validated result, and the run metadata. It never changes a task.
 */
const analysisSchema = createSchema({
  kind: { type: String, enum: TASK_ANALYSIS_KINDS, required: true },
  taskIds: { type: [ObjectId], required: true },
  asOf: { type: String, required: true, match: DAY },
  evidence: { type: [mongoose.Schema.Types.Mixed], default: [] },
  result: { type: mongoose.Schema.Types.Mixed, default: null },
  aiRun: { type: aiRunSchema, required: true },
});
analysisSchema.plugin(tenantScoped, { index: false });
analysisSchema.plugin(auditFields);
analysisSchema.index({ schoolId: 1, kind: 1, createdAt: -1 });
export const TaskAnalysis = defineModel('TaskAnalysis', analysisSchema);

/** Claims an overdue reminder per task and due date, so it is sent once even with several instances. */
const reminderSchema = createSchema({
  taskId: { type: ObjectId, required: true },
  dueDate: { type: String, required: true, match: DAY },
});
reminderSchema.plugin(tenantScoped, { index: false });
reminderSchema.index({ schoolId: 1, taskId: 1, dueDate: 1 }, { unique: true });
export const TaskReminder = defineModel('TaskReminder', reminderSchema);
