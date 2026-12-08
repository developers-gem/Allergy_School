// @ts-check
import { z } from 'zod';
import { PERMISSION_KEYS } from '@allergy-school/shared';
import { schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import * as roles from './roles.service.js';

const permissionList = z
  .array(z.enum(/** @type {[string, ...string[]]} */ (PERMISSION_KEYS)))
  .max(PERMISSION_KEYS.length);
const createRoleSchema = z
  .object({
    key: z.string().regex(/^custom_[a-z0-9_]{2,32}$/, 'Custom role keys look like custom_kitchen_lead.'),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).optional(),
    permissions: permissionList,
  })
  .strict();
const updateRoleSchema = createRoleSchema.omit({ key: true }).partial().strict();
const roleParams = schoolParams.extend({ roleId: objectIdSchema }).strict();
const roleView = (r) => ({
  id: String(r._id),
  key: r.key,
  name: r.name,
  description: r.description,
  permissions: r.permissions,
  system: false,
});

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerRoleRoutes(route) {
  const tag = 'Roles & permissions';
  route({
    method: 'get',
    path: '/schools/:schoolId/roles',
    access: 'school',
    permission: 'member.read',
    tag,
    params: schoolParams,
    summary: 'List system and custom roles with the permission catalog',
    handler: async ({ tenant }) => roles.listRoles(tenant.schoolId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/roles',
    access: 'school',
    permission: 'role.manage',
    tag,
    params: schoolParams,
    body: createRoleSchema,
    status: 201,
    summary: 'Create a custom role',
    handler: async ({ tenant, auth, body, req }) =>
      roleView(await roles.createRole(tenant.schoolId, body, { userId: auth.userId, req })),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/roles/:roleId',
    access: 'school',
    permission: 'role.manage',
    tag,
    params: roleParams,
    body: updateRoleSchema,
    summary: 'Update a custom role',
    handler: async ({ tenant, auth, body, params, req }) =>
      roleView(await roles.updateRole(tenant.schoolId, params.roleId, body, { userId: auth.userId, req })),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/roles/:roleId',
    access: 'school',
    permission: 'role.manage',
    tag,
    params: roleParams,
    status: 204,
    summary: 'Delete an unused custom role',
    handler: async ({ tenant, auth, params, req }) => {
      await roles.deleteRole(tenant.schoolId, params.roleId, { userId: auth.userId, req });
    },
  });
}
