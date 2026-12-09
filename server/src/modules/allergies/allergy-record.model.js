// @ts-check
import mongoose from 'mongoose';
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SOURCES,
  ALLERGY_VERIFICATION_STATUSES,
  RECORDED_SEVERITY_LEVELS,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { softDelete } from '../../db/plugins/soft-delete.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

/** Prior values of clinical fields, kept inside the record (the audit log holds field names only). */
const historySchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, required: true, maxlength: 40 },
    previous: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { _id: false },
);

const allergySchema = createSchema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    allergenKey: { type: String, required: true, maxlength: 80 },
    allergenLabel: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, enum: ALLERGY_CATEGORIES, required: true },
    /** As written in the source and chosen by a person. Never computed or inferred. */
    recordedSeverity: {
      asRecorded: { type: String, trim: true, maxlength: 200, default: '' },
      level: { type: String, enum: RECORDED_SEVERITY_LEVELS, default: 'unspecified' },
    },
    documentedSymptoms: { type: String, trim: true, maxlength: 2000, default: '' },
    exposureNotes: { type: String, trim: true, maxlength: 2000, default: '' },
    avoidanceInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
    source: { type: String, enum: ALLERGY_SOURCES, required: true },
    sourceDocumentIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    verificationStatus: { type: String, enum: ALLERGY_VERIFICATION_STATUSES, default: 'unverified' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, trim: true, maxlength: 500, default: '' },
    history: { type: [historySchema], default: [] },
  },
  { hidden: ['deletedBy'] },
);
allergySchema.plugin(tenantScoped);
allergySchema.plugin(softDelete);
allergySchema.plugin(auditFields);
allergySchema.index({ schoolId: 1, studentId: 1 });
allergySchema.index({ schoolId: 1, allergenKey: 1 });
allergySchema.index(
  { schoolId: 1, studentId: 1, allergenKey: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export const AllergyRecord = defineModel('AllergyRecord', allergySchema);

/** Fields whose change sends a verified record back to review. */
export const CLINICAL_FIELDS = [
  'allergenLabel',
  'category',
  'recordedSeverity',
  'documentedSymptoms',
  'exposureNotes',
  'avoidanceInstructions',
  'source',
  'sourceDocumentIds',
];
