// @ts-check
import mongoose from 'mongoose';
import { ENROLLMENT_STATUSES, GRADES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { softDelete } from '../../db/plugins/soft-delete.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { randomToken } from '../../utils/crypto.js';

const contactSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    relationship: { type: String, trim: true, maxlength: 60, default: '' },
    phone: { type: String, required: true, trim: true, maxlength: 32 },
    priority: { type: Number, min: 1, max: 9, default: 1 },
  },
  { _id: false, strict: 'throw' },
);

const studentSchema = createSchema(
  {
    studentNumber: { type: String, required: true, trim: true, maxlength: 40 },
    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, required: true, trim: true, maxlength: 80 },
    preferredName: { type: String, trim: true, maxlength: 80, default: '' },
    /** Calendar date (YYYY-MM-DD) kept as a string so it never shifts across time zones. */
    dateOfBirth: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, default: null },
    grade: { type: String, enum: [...GRADES, null], default: null },
    classroomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
    groupIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    enrollmentStatus: { type: String, enum: ENROLLMENT_STATUSES, default: 'enrolled' },
    emergencyContacts: { type: [contactSchema], default: [] },
    /** Internal staff notes; only roles that maintain student records can read them. */
    notes: { type: String, trim: true, maxlength: 4000, default: '' },
    /** Random reference for AI and analytics. Never derived from the id, name or student number. */
    pseudonymRef: { type: String, required: true, immutable: true, default: () => `p_${randomToken(12)}` },
  },
  { hidden: ['pseudonymRef', 'deletedBy'] },
);
studentSchema.plugin(tenantScoped);
studentSchema.plugin(softDelete);
studentSchema.plugin(auditFields);
studentSchema.index(
  { schoolId: 1, studentNumber: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
studentSchema.index({ schoolId: 1, classroomId: 1 });
studentSchema.index({ schoolId: 1, groupIds: 1 });
studentSchema.index({ schoolId: 1, lastName: 1, firstName: 1 });
studentSchema.index({ pseudonymRef: 1 }, { unique: true });

export const Student = defineModel('Student', studentSchema);
