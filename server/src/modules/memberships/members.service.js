// @ts-check
import { resolvePermissions } from '@allergy-school/shared';
import { withTransaction } from '../../db/connection.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { containsRegex, pageMeta } from '../../utils/pagination.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { assertAdminRemains, assertValidRoles } from '../roles/roles.service.js';
import { Classroom, Department, StudentGroup, assertAllInSchool } from '../structure/structure.models.js';
import { SchoolMembership } from './membership.model.js';
import { Role } from '../roles/role.model.js';

/** @param {any} m @param {any} [u] */
export function memberView(m, u) {
  return {
    id: String(m._id),
    userId: String(m.userId),
    email: u?.email ?? null,
    firstName: u?.name?.first ?? '',
    lastName: u?.name?.last ?? '',
    roles: m.roles,
    status: m.status,
    title: m.title,
    departmentId: m.departmentId ? String(m.departmentId) : null,
    assignedClassroomIds: (m.assignedClassroomIds ?? []).map(String),
    assignedGroupIds: (m.assignedGroupIds ?? []).map(String),
    permissionOverrides: m.permissionOverrides ?? { grant: [], deny: [] },
    createdAt: m.createdAt,
    deactivatedAt: m.deactivatedAt ?? null,
  };
}

export async function listMembers(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  if (q.status) filter.status = q.status;
  if (q.role) filter.roles = q.role;
  // Family memberships hold only the guardian role (staff and guardian roles are never combined).
  if (q.kind === 'family') filter.roles = 'guardian';
  if (q.kind === 'staff') filter.roles = q.role ? { $eq: q.role, $ne: 'guardian' } : { $ne: 'guardian' };
  if (q.q) {
    const rx = containsRegex(q.q);
    const users = await User.find(
      { $or: [{ email: rx }, { 'name.first': rx }, { 'name.last': rx }] },
      { _id: 1 },
    )
      .limit(500)
      .lean();
    filter.userId = { $in: users.map((u) => u._id) };
  }
  const [items, total] = await Promise.all([
    SchoolMembership.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    SchoolMembership.countDocuments(filter),
  ]);
  const users = await User.find({ _id: { $in: items.map((m) => m.userId) } }).lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return { items: items.map((m) => memberView(m, byId.get(String(m.userId)))), meta: pageMeta(q, total) };
}

export async function getMember(schoolId, membershipId) {
  const m = await SchoolMembership.findOne({ schoolId, _id: membershipId }).lean();
  if (!m) throw errors.notFound('Member not found.');
  return memberView(m, await User.findById(m.userId).lean());
}

/**
 * @param {{ schoolId: string, membershipId: string, patch: any, actor: { userId: string, permissions: Set<string>, req: any } }} p
 */
export async function updateMember({ schoolId, membershipId, patch, actor }) {
  if (patch.permissionOverrides && !actor.permissions.has('role.manage')) {
    throw errors.forbidden('Changing permission overrides requires the role.manage permission.');
  }
  const view = await withTransaction(async (session) => {
    const m = await SchoolMembership.findOne({ schoolId, _id: membershipId }, null, { session });
    if (!m) throw errors.notFound('Member not found.');
    if (patch.assignedClassroomIds)
      await assertAllInSchool(
        Classroom,
        schoolId,
        patch.assignedClassroomIds,
        'assignedClassroomIds',
        session,
      );
    if (patch.assignedGroupIds)
      await assertAllInSchool(StudentGroup, schoolId, patch.assignedGroupIds, 'assignedGroupIds', session);
    if (patch.departmentId)
      await assertAllInSchool(Department, schoolId, [patch.departmentId], 'departmentId', session);
    if (patch.roles) {
      const roles = await assertValidRoles(schoolId, patch.roles, session);
      const losingAdmin = m.roles.includes('school_admin') && !roles.includes('school_admin');
      if (losingAdmin && String(m.userId) === actor.userId) {
        throw new ApiError(409, 'SELF_DEMOTION', 'You cannot remove your own administrator role.');
      }
      if (losingAdmin) await assertAdminRemains(schoolId, m._id, session);
      patch = { ...patch, roles };
    }
    m.set({ ...patch, updatedBy: actor.userId });
    const changes = m.modifiedPaths({ includeChildren: false }).filter((p) => p !== 'updatedBy');
    await m.save({ session });
    if (changes.length) {
      await recordAudit({
        action: 'member.updated',
        schoolId,
        actorId: actor.userId,
        entity: { type: 'SchoolMembership', id: m._id },
        changes,
        metadata: patch.roles ? { roles: m.roles } : {},
        req: actor.req,
        session,
      });
    }
    return m.toObject();
  });
  return memberView(view, await User.findById(view.userId).lean());
}

export async function setMemberStatus({ schoolId, membershipId, active, actor }) {
  const view = await withTransaction(async (session) => {
    const m = await SchoolMembership.findOne({ schoolId, _id: membershipId }, null, { session });
    if (!m) throw errors.notFound('Member not found.');
    if (!active) {
      if (String(m.userId) === actor.userId)
        throw new ApiError(409, 'SELF_DEACTIVATION', 'You cannot deactivate your own membership.');
      if (m.roles.includes('school_admin') && m.status === 'active')
        await assertAdminRemains(schoolId, m._id, session);
      m.set({ status: 'deactivated', deactivatedAt: new Date(), updatedBy: actor.userId });
    } else {
      if (m.status === 'invited')
        throw new ApiError(409, 'INVITATION_PENDING', 'This person has not accepted their invitation yet.');
      m.set({ status: 'active', deactivatedAt: null, updatedBy: actor.userId });
    }
    await m.save({ session });
    await recordAudit({
      action: active ? 'member.reactivated' : 'member.deactivated',
      schoolId,
      actorId: actor.userId,
      entity: { type: 'SchoolMembership', id: m._id },
      changes: ['status'],
      req: actor.req,
      session,
    });
    return m.toObject();
  });
  return memberView(view, await User.findById(view.userId).lean());
}

/**
 * Active members of a school who hold a permission (system or custom roles, with overrides applied).
 * Used to address operational notifications (e.g. "updates are waiting for review").
 * @param {any} schoolId @param {string} permission
 * @returns {Promise<{ userId: string, email: string }[]>}
 */
export async function membersWithPermission(schoolId, permission) {
  const members = await SchoolMembership.find({ schoolId, status: 'active' }).lean();
  const customKeys = [...new Set(members.flatMap((m) => m.roles.filter((r) => r.startsWith('custom_'))))];
  const custom = customKeys.length
    ? Object.fromEntries(
        (await Role.find({ schoolId, key: { $in: customKeys } }).lean()).map((r) => [r.key, r.permissions]),
      )
    : {};
  const holders = members.filter((m) =>
    resolvePermissions(m.roles, m.permissionOverrides, custom).has(permission),
  );
  const users = await User.find({ _id: { $in: holders.map((m) => m.userId) }, status: 'active' }).lean();
  return users.map((u) => ({ userId: String(u._id), email: u.email }));
}

/**
 * Active members of a school with resolved permissions and their user record (active users only).
 * Used where a feature must decide, per member, what they may see (messaging, training rosters).
 * @param {any} schoolId
 * @returns {Promise<{ membership: any, user: any, permissions: Set<string> }[]>}
 */
export async function activeMembersResolved(schoolId) {
  const members = await SchoolMembership.find({ schoolId, status: 'active' }).lean();
  const customKeys = [...new Set(members.flatMap((m) => m.roles.filter((r) => r.startsWith('custom_'))))];
  const custom = customKeys.length
    ? Object.fromEntries(
        (await Role.find({ schoolId, key: { $in: customKeys } }).lean()).map((r) => [r.key, r.permissions]),
      )
    : {};
  const users = new Map(
    (await User.find({ _id: { $in: members.map((m) => m.userId) }, status: 'active' }).lean()).map((u) => [
      String(u._id),
      u,
    ]),
  );
  return members
    .filter((m) => users.has(String(m.userId)))
    .map((m) => ({
      membership: m,
      user: users.get(String(m.userId)),
      permissions: resolvePermissions(m.roles, m.permissionOverrides, custom),
    }));
}
