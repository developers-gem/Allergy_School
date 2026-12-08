// @ts-check
import { PERMISSION_KEYS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

/** Custom, school-defined roles. System roles live in code (@allergy-school/shared) and are not stored. */
const roleSchema = createSchema({
  key: { type: String, required: true, trim: true, match: /^custom_[a-z0-9_]{2,32}$/ },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  permissions: { type: [{ type: String, enum: PERMISSION_KEYS }], default: [] },
});
roleSchema.plugin(tenantScoped);
roleSchema.plugin(auditFields);
roleSchema.index({ schoolId: 1, key: 1 }, { unique: true });

export const Role = defineModel('Role', roleSchema);
