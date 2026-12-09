// @ts-check
import mongoose from 'mongoose';
import { AI_RUN_STATUSES, AI_TASKS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

/**
 * One AI call: what ran and how it ended. It never holds prompts, label text, model output or any
 * student data; `inputHash` lets an operator correlate a run without storing its input.
 */
const aiRequestSchema = createSchema({
  task: { type: String, enum: AI_TASKS, required: true },
  provider: { type: String, required: true },
  model: { type: String, default: '' },
  promptVersion: { type: String, required: true },
  inputHash: { type: String, required: true },
  status: { type: String, enum: AI_RUN_STATUSES, required: true },
  errorCode: { type: String, default: null },
  latencyMs: { type: Number, default: 0 },
  attempts: { type: Number, default: 0 },
  tokenUsage: { in: { type: Number, default: 0 }, out: { type: Number, default: 0 } },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  subject: {
    type: { type: String, default: null },
    id: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
});
aiRequestSchema.plugin(tenantScoped);
aiRequestSchema.index({ schoolId: 1, createdAt: -1 });
aiRequestSchema.index({ schoolId: 1, task: 1, status: 1 });

export const AiRequest = defineModel('AiRequest', aiRequestSchema);
