// @ts-check
import { z } from 'zod';
import { MEMBERSHIP_STATUSES, PERMISSION_KEYS } from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { paginationQuery } from '../../utils/pagination.js';
import * as members from './members.service.js';

const roleKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const permissionKey = z.enum(/** @type {[string, ...string[]]} */ (PERMISSION_KEYS));
const memberParams = schoolParams.extend({ membershipId: objectIdSchema }).strict();
const listQuery = z
  .object({
    ...paginationQuery,
    status: z.enum(/** @type {[string, ...string[]]} */ (MEMBERSHIP_STATUSES)).optional(),
    role: roleKey.optional(),
    kind: z.enum(['staff', 'family']).optional(),
    q: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
const updateSchema = z
  .object({
    roles: z.array(roleKey).min(1).max(6),
    title: z.string().trim().max(100),
    departmentId: objectIdSchema.nullable(),
    assignedClassroomIds: z.array(objectIdSchema).max(50),
    assignedGroupIds: z.array(objectIdSchema).max(50),
    permissionOverrides: z
      .object({ grant: z.array(permissionKey).max(50), deny: z.array(permissionKey).max(50) })
      .strict(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field.');

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerMemberRoutes(route) {
  const tag = 'Members';
  route({
    method: 'get',
    path: '/schools/:schoolId/members',
    access: 'school',
    permission: 'member.read',
    tag,
    params: schoolParams,
    query: listQuery,
    summary: 'List school members (staff and guardians)',
    handler: async ({ tenant, query }) => {
      const { items, meta } = await members.listMembers(tenant.schoolId, query);
      return paged(items, meta);
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/members/:membershipId',
    access: 'school',
    permission: 'member.read',
    tag,
    params: memberParams,
    summary: 'Get a member',
    handler: async ({ tenant, params }) => members.getMember(tenant.schoolId, params.membershipId),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/members/:membershipId',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: memberParams,
    body: updateSchema,
    summary: 'Update roles, title and assignments (permission overrides need role.manage)',
    handler: async ({ tenant, auth, params, body, req }) =>
      members.updateMember({
        schoolId: tenant.schoolId,
        membershipId: params.membershipId,
        patch: body,
        actor: { userId: auth.userId, permissions: tenant.permissions, req },
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/members/:membershipId/deactivate',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: memberParams,
    summary: 'Deactivate a membership (keeps history)',
    handler: async ({ tenant, auth, params, req }) =>
      members.setMemberStatus({
        schoolId: tenant.schoolId,
        membershipId: params.membershipId,
        active: false,
        actor: { userId: auth.userId, req },
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/members/:membershipId/reactivate',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: memberParams,
    summary: 'Reactivate a membership',
    handler: async ({ tenant, auth, params, req }) =>
      members.setMemberStatus({
        schoolId: tenant.schoolId,
        membershipId: params.membershipId,
        active: true,
        actor: { userId: auth.userId, req },
      }),
  });
}
