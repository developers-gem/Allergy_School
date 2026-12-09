// @ts-check
import mongoose from 'mongoose';
import { CHANGE_REQUEST_KINDS, CHANGE_REQUEST_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

/**
 * A family's proposed change to a child's allergy record. It never changes the record by itself:
 * a member holding `allergy.verify` applies (optionally corrected) or declines it.
 */
const changeRequestSchema = createSchema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: CHANGE_REQUEST_KINDS, required: true },
  allergyRecordId: { type: mongoose.Schema.Types.ObjectId, ref: 'AllergyRecord', default: null },
  proposed: { type: mongoose.Schema.Types.Mixed, default: null },
  message: { type: String, trim: true, maxlength: 1000, default: '' },
  documentIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  status: { type: String, enum: CHANGE_REQUEST_STATUSES, default: 'submitted' },
  reviewerNotes: { type: String, trim: true, maxlength: 1000, default: '' },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  resultRecordId: { type: mongoose.Schema.Types.ObjectId, ref: 'AllergyRecord', default: null },
});
changeRequestSchema.plugin(tenantScoped);
changeRequestSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
changeRequestSchema.index({ schoolId: 1, studentId: 1, createdAt: -1 });

export const AllergyChangeRequest = defineModel('AllergyChangeRequest', changeRequestSchema);
