// @ts-check
import { GRADES, GROUP_KINDS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { errors } from '../../utils/api-error.js';
import { auditFields } from '../../db/plugins/audit-fields.js';

/**
 * School structure. Staff assignment lives on SchoolMembership (assignedClassroomIds / assignedGroupIds /
 * departmentId) and student placement on Student (classroomId / groupIds): one source of truth each.
 */
const departmentSchema = createSchema({ name: { type: String, required: true, trim: true, maxlength: 100 } });
departmentSchema.plugin(tenantScoped);
departmentSchema.plugin(auditFields);
departmentSchema.index({ schoolId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

const classroomSchema = createSchema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  grade: { type: String, enum: [...GRADES, null], default: null },
  academicYear: { type: String, trim: true, match: /^\d{4}-\d{4}$/, default: null },
});
classroomSchema.plugin(tenantScoped);
classroomSchema.plugin(auditFields);
classroomSchema.index(
  { schoolId: 1, academicYear: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);

const groupSchema = createSchema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  kind: { type: String, enum: GROUP_KINDS, default: 'custom' },
});
groupSchema.plugin(tenantScoped);
groupSchema.plugin(auditFields);
groupSchema.index({ schoolId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const Department = defineModel('Department', departmentSchema);
export const Classroom = defineModel('Classroom', classroomSchema);
export const StudentGroup = defineModel('StudentGroup', groupSchema);

/** @param {any} d */
export const departmentView = (d) => ({ id: String(d._id), name: d.name, createdAt: d.createdAt });
/** @param {any} c */
export const classroomView = (c) => ({
  id: String(c._id),
  name: c.name,
  grade: c.grade ?? null,
  academicYear: c.academicYear ?? null,
  createdAt: c.createdAt,
});
/** @param {any} g */
export const groupView = (g) => ({ id: String(g._id), name: g.name, kind: g.kind, createdAt: g.createdAt });

/**
 * Verify that every id belongs to the school (prevents attaching another school's classroom).
 * @param {any} Model @param {any} schoolId @param {string[]} ids @param {string} label
 */
export async function assertAllInSchool(Model, schoolId, ids, label, session) {
  const unique = [...new Set(ids.map(String))];
  if (!unique.length) return;
  const found = await Model.countDocuments({ schoolId, _id: { $in: unique } }, { session });
  if (found !== unique.length) {
    throw errors.validation([{ location: 'body', path: label, message: 'Unknown item for this school.' }]);
  }
}
