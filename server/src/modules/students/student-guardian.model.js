// @ts-check
import mongoose from 'mongoose';
import { GUARDIAN_RELATIONSHIPS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { softDelete } from '../../db/plugins/soft-delete.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

/** Link between a student and a guardian's user account. Guardians see only linked children. */
const linkSchema = createSchema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  relationship: { type: String, enum: GUARDIAN_RELATIONSHIPS, default: 'parent' },
  isPrimary: { type: Boolean, default: false },
  receivesNotifications: { type: Boolean, default: true },
  canSubmitUpdates: { type: Boolean, default: true },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null },
});
linkSchema.plugin(tenantScoped);
linkSchema.plugin(softDelete);
linkSchema.plugin(auditFields);
linkSchema.index(
  { schoolId: 1, studentId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
linkSchema.index({ userId: 1 });

export const StudentGuardian = defineModel('StudentGuardian', linkSchema);
