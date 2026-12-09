// @ts-check
import mongoose from 'mongoose';
import { ACTIVITY_CATEGORIES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVITY_TTL_SECONDS = 400 * 24 * 3600;

/**
 * One counted thing that happened. Deliberately holds NO user id, student id or free text: only the
 * school, a closed category and subtype, the time and the school-local day. Expires after 400 days;
 * the daily aggregates keep the counts.
 */
const activityEventSchema = createSchema({
  category: { type: String, enum: ACTIVITY_CATEGORIES, required: true },
  subtype: { type: String, required: true, maxlength: 40, match: /^[a-z_]+$/ },
  occurredAt: { type: Date, required: true },
  localDay: { type: String, required: true, match: DAY },
});
activityEventSchema.plugin(tenantScoped, { index: false });
activityEventSchema.index({ schoolId: 1, localDay: 1, category: 1 });
activityEventSchema.index({ occurredAt: 1 }, { expireAfterSeconds: ACTIVITY_TTL_SECONDS });
export const ActivityEvent = defineModel('ActivityEvent', activityEventSchema);

/** Count per school, school-local day, category and subtype. Recomputed by the daily job. */
const aggregateSchema = createSchema({
  day: { type: String, required: true, match: DAY },
  category: { type: String, enum: ACTIVITY_CATEGORIES, required: true },
  subtype: { type: String, required: true, maxlength: 40 },
  count: { type: Number, required: true, min: 0 },
});
aggregateSchema.plugin(tenantScoped, { index: false });
aggregateSchema.index({ schoolId: 1, day: 1, category: 1, subtype: 1 }, { unique: true });
export const ActivityDailyAggregate = defineModel('ActivityDailyAggregate', aggregateSchema);

const evidenceSchema = new mongoose.Schema(
  {
    category: { type: String, enum: ACTIVITY_CATEGORIES, required: true },
    suppressed: { type: Boolean, required: true },
    total: { type: Number, default: null },
    comparisonDays: { type: Number, required: true },
    firstBlock: { type: Number, default: null },
    lastBlock: { type: Number, default: null },
  },
  { _id: false },
);

/**
 * An AI reading of the aggregates for a range. Always a draft: it is shown as unreviewed until a
 * person marks it reviewed or turns a suggestion into a task. It never changes any record.
 */
const insightSchema = createSchema({
  rangeStart: { type: String, required: true, match: DAY },
  rangeEnd: { type: String, required: true, match: DAY },
  threshold: { type: Number, required: true },
  evidence: { type: [evidenceSchema], default: [] },
  trends: {
    type: [new mongoose.Schema({ category: String, observation: String }, { _id: false })],
    default: [],
  },
  improvements: {
    type: [new mongoose.Schema({ category: String, suggestion: String, rationale: String }, { _id: false })],
    default: [],
  },
  limitations: { type: [String], default: [] },
  aiRun: { type: aiRunSchema, required: true },
  reviewedBy: { type: ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  convertedTaskIds: { type: [ObjectId], default: [] },
});
insightSchema.plugin(tenantScoped, { index: false });
insightSchema.plugin(auditFields);
insightSchema.index({ schoolId: 1, createdAt: -1 });
export const ActivityInsight = defineModel('ActivityInsight', insightSchema);
