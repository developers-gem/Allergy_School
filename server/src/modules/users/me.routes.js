// @ts-check
import { changePasswordSchema, resolvePermissions, updateMeSchema } from '@allergy-school/shared';
import { recordAudit } from '../audit/audit.service.js';
import { changePassword } from '../auth/auth.service.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { School } from '../schools/school.model.js';
import { Role } from '../roles/role.model.js';
import { User, publicUser } from './user.model.js';
import { myChildren } from '../students/students.service.js';

/** Memberships for the signed-in user across schools. Cross-tenant by design: filtered by the user's own id. */
async function myMemberships(userId) {
  const memberships = await SchoolMembership.find({ userId, status: 'active' })
    .setOptions({ crossTenant: true })
    .lean();
  const schools = await School.find({
    _id: { $in: memberships.map((m) => m.schoolId) },
    status: { $in: ['onboarding', 'active'] },
  }).lean();
  const result = [];
  for (const m of memberships) {
    const school = schools.find((s) => String(s._id) === String(m.schoolId));
    if (!school) continue;
    const customKeys = m.roles.filter((r) => r.startsWith('custom_'));
    const custom = customKeys.length
      ? Object.fromEntries(
          (await Role.find({ schoolId: m.schoolId, key: { $in: customKeys } }).lean()).map((r) => [
            r.key,
            r.permissions,
          ]),
        )
      : {};
    result.push({
      membershipId: String(m._id),
      school: {
        id: String(school._id),
        name: school.name,
        slug: school.slug,
        timezone: school.timezone,
        status: school.status,
      },
      roles: m.roles,
      title: m.title,
      permissions: [...resolvePermissions(m.roles, m.permissionOverrides, custom)].sort(),
    });
  }
  return result;
}

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerMeRoutes(route) {
  const tag = 'Me';
  route({
    method: 'get',
    path: '/me',
    access: 'user',
    tag,
    summary: 'Your profile and school memberships',
    handler: async ({ auth }) => ({
      user: publicUser(auth.user),
      memberships: await myMemberships(auth.userId),
    }),
  });
  route({
    method: 'get',
    path: '/me/memberships',
    access: 'user',
    tag,
    summary: 'Your active school memberships with effective permissions',
    handler: async ({ auth }) => myMemberships(auth.userId),
  });
  route({
    method: 'get',
    path: '/me/children',
    access: 'user',
    tag,
    summary: 'Children linked to you as a parent or guardian, across your schools',
    handler: async ({ auth }) => myChildren(auth.userId),
  });
  route({
    method: 'patch',
    path: '/me',
    access: 'user',
    tag,
    body: updateMeSchema,
    summary: 'Update your name, phone and preferred language',
    handler: async ({ auth, body, req }) => {
      const user = await User.findById(auth.userId);
      const { firstName, lastName, ...rest } = body;
      user.set(rest);
      if (firstName !== undefined) user.set('name.first', firstName);
      if (lastName !== undefined) user.set('name.last', lastName);
      const changes = user.modifiedPaths({ includeChildren: true }).filter((p) => p !== 'name');
      await user.save();
      if (changes.length)
        await recordAudit({
          action: 'user.profile_updated',
          actorId: auth.userId,
          entity: { type: 'User', id: auth.userId },
          changes,
          req,
        });
      return publicUser(user);
    },
  });
  route({
    method: 'post',
    path: '/me/change-password',
    access: 'user',
    tag,
    body: changePasswordSchema,
    summary: 'Change your password (other sessions are signed out; returns a new access token)',
    handler: async ({ auth, body, req }) => ({
      accessToken: await changePassword(
        auth.userId,
        auth.sessionId,
        body.currentPassword,
        body.newPassword,
        req,
      ),
    }),
  });
}
