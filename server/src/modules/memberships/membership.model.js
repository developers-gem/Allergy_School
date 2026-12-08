// @ts-check
import mongoose from 'mongoose';
import { MEMBERSHIP_STATUSES, PERMISSION_KEYS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

const roleKey = { type: String, trim: true, match: /^[a-z][a-z0-9_]{1,39}$/ };
const membershipSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  roles: {
    type: [roleKey],
    validate: { validator: (v) => v.length > 0 && v.length <= 6, message: 'A membership needs 1–6 roles' },
  },
  status: { type: String, enum: MEMBERSHIP_STATUSES, default: 'active' },
  title: { type: String, trim: true, maxlength: 100, default: '' },
  departmentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  assignedClassroomIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  assignedGroupIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  permissionOverrides: {
    grant: { type: [{ type: String, enum: PERMISSION_KEYS }], default: [] },
    deny: { type: [{ type: String, enum: PERMISSION_KEYS }], default: [] },
  },
  deactivatedAt: { type: Date, default: null },
});
membershipSchema.plugin(tenantScoped);
membershipSchema.plugin(auditFields);
membershipSchema.index({ schoolId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, status: 1 });
membershipSchema.index({ schoolId: 1, roles: 1, status: 1 });

export const SchoolMembership = defineModel('SchoolMembership', membershipSchema);
