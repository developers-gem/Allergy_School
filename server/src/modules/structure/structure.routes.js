// @ts-check
import { classroomInputSchema, departmentInputSchema, groupInputSchema } from '@allergy-school/shared';
import { schoolParams } from '../../http/route.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { recordAudit } from '../audit/audit.service.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { Student } from '../students/student.model.js';
import {
  Classroom,
  Department,
  StudentGroup,
  classroomView,
  departmentView,
  groupView,
} from './structure.models.js';

const idParams = schoolParams.extend({ itemId: objectIdSchema }).strict();

/**
 * One definition per structure collection. `inUse` returns how many people reference the item;
 * deletion is refused while it is in use so no student or staff assignment silently disappears.
 */
const KINDS = [
  {
    segment: 'departments',
    label: 'department',
    entity: 'Department',
    Model: Department,
    view: departmentView,
    input: departmentInputSchema,
    sort: { name: 1 },
    inUse: (schoolId, id) => SchoolMembership.countDocuments({ schoolId, departmentId: id }),
  },
  {
    segment: 'classrooms',
    label: 'classroom',
    entity: 'Classroom',
    Model: Classroom,
    view: classroomView,
    input: classroomInputSchema,
    sort: { grade: 1, name: 1 },
    inUse: async (schoolId, id) =>
      (await Student.countDocuments({ schoolId, classroomId: id })) +
      (await SchoolMembership.countDocuments({ schoolId, assignedClassroomIds: id })),
  },
  {
    segment: 'groups',
    label: 'group',
    entity: 'StudentGroup',
    Model: StudentGroup,
    view: groupView,
    input: groupInputSchema,
    sort: { name: 1 },
    inUse: async (schoolId, id) =>
      (await Student.countDocuments({ schoolId, groupIds: id })) +
      (await SchoolMembership.countDocuments({ schoolId, assignedGroupIds: id })),
  },
];

const duplicate = (label) => new ApiError(409, 'DUPLICATE_NAME', `A ${label} with this name already exists.`);
const isDuplicateKey = (err) => err?.code === 11000;

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerStructureRoutes(route) {
  const tag = 'School structure';
  for (const k of KINDS) {
    const base = `/schools/:schoolId/${k.segment}`;
    route({
      method: 'get',
      path: base,
      access: 'school',
      permission: 'school.read',
      tag,
      params: schoolParams,
      summary: `List ${k.segment}`,
      handler: async ({ tenant }) => {
        const items = await k.Model.find({ schoolId: tenant.schoolId }).sort(k.sort).limit(1000).lean();
        return items.map(k.view);
      },
    });
    route({
      method: 'post',
      path: base,
      access: 'school',
      permission: 'school.manage',
      tag,
      params: schoolParams,
      body: k.input,
      status: 201,
      summary: `Create a ${k.label}`,
      handler: async ({ tenant, auth, body, req }) => {
        try {
          const doc = await k.Model.create({
            ...body,
            schoolId: tenant.schoolId,
            createdBy: auth.userId,
            updatedBy: auth.userId,
          });
          await recordAudit({
            action: `${k.label}.created`,
            schoolId: tenant.schoolId,
            actorId: auth.userId,
            entity: { type: k.entity, id: doc._id },
            req,
          });
          return k.view(doc);
        } catch (err) {
          if (isDuplicateKey(err)) throw duplicate(k.label);
          throw err;
        }
      },
    });
    route({
      method: 'patch',
      path: `${base}/:itemId`,
      access: 'school',
      permission: 'school.manage',
      tag,
      params: idParams,
      body: k.input.partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field.'),
      summary: `Update a ${k.label}`,
      handler: async ({ tenant, auth, params, body, req }) => {
        const doc = await k.Model.findOne({ schoolId: tenant.schoolId, _id: params.itemId });
        if (!doc) throw errors.notFound(`The ${k.label} was not found.`);
        doc.set({ ...body, updatedBy: auth.userId });
        const changes = doc.modifiedPaths({ includeChildren: false }).filter((p) => p !== 'updatedBy');
        try {
          await doc.save();
        } catch (err) {
          if (isDuplicateKey(err)) throw duplicate(k.label);
          throw err;
        }
        if (changes.length) {
          await recordAudit({
            action: `${k.label}.updated`,
            schoolId: tenant.schoolId,
            actorId: auth.userId,
            entity: { type: k.entity, id: doc._id },
            changes,
            req,
          });
        }
        return k.view(doc);
      },
    });
    route({
      method: 'delete',
      path: `${base}/:itemId`,
      access: 'school',
      permission: 'school.manage',
      tag,
      params: idParams,
      status: 204,
      summary: `Delete an unused ${k.label}`,
      handler: async ({ tenant, auth, params, req }) => {
        const doc = await k.Model.findOne({ schoolId: tenant.schoolId, _id: params.itemId });
        if (!doc) throw errors.notFound(`The ${k.label} was not found.`);
        const uses = await k.inUse(tenant.schoolId, doc._id);
        if (uses > 0) {
          throw new ApiError(
            409,
            'IN_USE',
            `This ${k.label} is still assigned to ${uses} ${uses === 1 ? 'person' : 'people'}. Reassign them first.`,
          );
        }
        await k.Model.deleteOne({ schoolId: tenant.schoolId, _id: doc._id });
        await recordAudit({
          action: `${k.label}.deleted`,
          schoolId: tenant.schoolId,
          actorId: auth.userId,
          entity: { type: k.entity, id: doc._id },
          req,
        });
      },
    });
  }
}
