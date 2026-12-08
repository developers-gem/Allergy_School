// @ts-check
import { PERMISSIONS, ROLE_KEYS, STAFF_ROLE_KEYS, SYSTEM_ROLES } from '@allergy-school/shared';
import { ApiError, errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { Invitation } from '../invitations/invitation.model.js';
import { Role } from './role.model.js';

/**
 * Validate a role set for a school: every role must exist (system or this school's custom roles),
 * and guardian access is never combined with staff roles in one membership.
 */
export async function assertValidRoles(schoolId, roles, session) {
  const unique = [...new Set(roles)];
  if (unique.length !== roles.length)
    throw errors.validation([{ location: 'body', path: 'roles', message: 'Duplicate roles.' }]);
  const custom = unique.filter((r) => !ROLE_KEYS.includes(/** @type {any} */ (r)));
  if (custom.length) {
    const found = await Role.find({ schoolId, key: { $in: custom } }, null, { session }).lean();
    if (found.length !== custom.length)
      throw errors.validation([{ location: 'body', path: 'roles', message: 'Unknown role.' }]);
  }
  if (unique.includes('guardian') && unique.length > 1) {
    throw errors.validation([
      {
        location: 'body',
        path: 'roles',
        message: 'Guardian access cannot be combined with staff roles. Use a separate account.',
      },
    ]);
  }
  return unique;
}

/** A school must always keep at least one active school administrator. */
export async function assertAdminRemains(schoolId, excludingMembershipId, session) {
  const count = await SchoolMembership.countDocuments(
    { schoolId, roles: 'school_admin', status: 'active', _id: { $ne: excludingMembershipId } },
    { session },
  );
  if (count < 1)
    throw new ApiError(409, 'LAST_ADMIN', 'A school must keep at least one active administrator.');
}

export function systemRoleList() {
  return Object.entries(SYSTEM_ROLES).map(([key, r]) => ({
    key,
    name: r.name,
    description: r.description,
    permissions: r.permissions,
    system: true,
    staff: STAFF_ROLE_KEYS.includes(key),
  }));
}

export async function listRoles(schoolId) {
  const custom = await Role.find({ schoolId }).sort({ name: 1 }).lean();
  return {
    roles: [
      ...systemRoleList(),
      ...custom.map((r) => ({
        key: r.key,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        system: false,
        staff: true,
        id: String(r._id),
      })),
    ],
    permissions: PERMISSIONS,
  };
}

export async function createRole(schoolId, data, actor) {
  const role = await Role.create({ schoolId, ...data, createdBy: actor.userId, updatedBy: actor.userId });
  await recordAudit({
    action: 'role.created',
    schoolId,
    actorId: actor.userId,
    entity: { type: 'Role', id: role._id },
    changes: ['key', 'name', 'permissions'],
    req: actor.req,
  });
  return role;
}

export async function updateRole(schoolId, roleId, patch, actor) {
  const role = await Role.findOne({ schoolId, _id: roleId });
  if (!role) throw errors.notFound('Role not found.');
  role.set({ ...patch, updatedBy: actor.userId });
  const changes = role.modifiedPaths().filter((p) => p !== 'updatedBy');
  await role.save();
  await recordAudit({
    action: 'role.updated',
    schoolId,
    actorId: actor.userId,
    entity: { type: 'Role', id: role._id },
    changes,
    req: actor.req,
  });
  return role;
}

export async function deleteRole(schoolId, roleId, actor) {
  const role = await Role.findOne({ schoolId, _id: roleId });
  if (!role) throw errors.notFound('Role not found.');
  const inUse =
    (await SchoolMembership.countDocuments({ schoolId, roles: role.key, status: { $ne: 'deactivated' } })) +
    (await Invitation.countDocuments({
      schoolId,
      roles: role.key,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }));
  if (inUse)
    throw new ApiError(409, 'ROLE_IN_USE', 'Remove this role from members and pending invitations first.');
  await Role.deleteOne({ schoolId, _id: role._id });
  await recordAudit({
    action: 'role.deleted',
    schoolId,
    actorId: actor.userId,
    entity: { type: 'Role', id: role._id },
    req: actor.req,
  });
}
