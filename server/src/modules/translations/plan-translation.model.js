// @ts-check
import mongoose from 'mongoose';
import { FIDELITY_CHECKS, LANGUAGE_CODES, PLAN_TRANSLATION_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

const paragraphSchema = new mongoose.Schema(
  {
    pid: { type: String, required: true },
    sectionKey: { type: String, required: true },
    kind: { type: String, enum: ['title', 'paragraph'], required: true },
    sourceText: { type: String, required: true },
    /** What the AI suggested (empty when AI was off or its output was rejected). Staff only. */
    aiText: { type: String, default: '' },
    /** What the reviewer settled on; the only text a family ever sees. */
    finalText: { type: String, default: '', maxlength: 4000 },
    flags: { type: [{ type: String, enum: FIDELITY_CHECKS }], default: [] },
    override: {
      type: new mongoose.Schema(
        {
          reason: { type: String, required: true, maxlength: 500 },
          by: { type: ObjectId, ref: 'User', required: true },
          at: { type: Date, required: true },
          flags: { type: [String], default: [] },
        },
        { _id: false },
      ),
      default: null,
    },
    editedBy: { type: ObjectId, ref: 'User', default: null },
    editedAt: { type: Date, default: null },
  },
  { _id: false },
);

/**
 * A family-language rendering of ONE approved plan version. The English plan stays the official
 * record; a translation reaches families only once approved and released, and only while the
 * version it was made from is the current one.
 */
const translationSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', required: true },
  language: { type: String, enum: LANGUAGE_CODES, required: true },
  status: { type: String, enum: PLAN_TRANSLATION_STATUSES, default: 'draft' },
  paragraphs: { type: [paragraphSchema], default: [] },
  aiRun: { type: aiRunSchema, default: null },
  aiReviewNotes: { type: [String], default: [] },
  approvedBy: { type: ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  releasedBy: { type: ObjectId, ref: 'User', default: null },
  releasedAt: { type: Date, default: null },
  supersededAt: { type: Date, default: null },
});
translationSchema.plugin(tenantScoped);
translationSchema.plugin(auditFields);
translationSchema.index({ schoolId: 1, studentId: 1, language: 1, status: 1 });
translationSchema.index({ schoolId: 1, status: 1, updatedAt: -1 });
export class TranslationLockedError extends Error {
  constructor(message = 'An approved translation cannot be edited') {
    super(message);
    this.name = 'TranslationLockedError';
  }
}
// Once approved, the text is fixed: only the lifecycle (release, supersede) may change.
const LIFECYCLE_FIELDS = new Set([
  'status',
  'releasedBy',
  'releasedAt',
  'supersededAt',
  'updatedAt',
  'updatedBy',
]);
translationSchema.post('init', function rememberStatus() {
  this.$locals.loadedStatus = this.status;
});
translationSchema.pre('save', function guardLocked() {
  if (this.isNew || this.$locals.loadedStatus === 'draft') return;
  if (this.modifiedPaths().some((p) => !LIFECYCLE_FIELDS.has(p.split('.')[0])))
    throw new TranslationLockedError();
});
translationSchema.post('save', function updateStatus() {
  this.$locals.loadedStatus = this.status;
});

export const PlanTranslation = defineModel('PlanTranslation', translationSchema);
