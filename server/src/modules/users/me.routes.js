// @ts-check
import {
  changePasswordSchema,
  mfaCodeSchema,
  mfaDisableSchema,
  mfaSetupSchema,
  resolvePermissions,
  updateMeSchema,
} from '@allergy-school/shared';
import { recordAudit } from '../audit/audit.service.js';
import { changePassword } from '../auth/auth.service.js';
import { deliverTokens } from '../auth/auth.routes.js';
import * as mfa from '../auth/mfa.service.js';
import { userLimiter } from '../../middleware/rate-limit.js';
import { env } from '../../config/env.js';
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
  const mfaLimit = userLimiter(() => env().RATE_LIMIT_AUTH_PER_MIN, 'mfa');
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
    summary:
      'Change your password. Every session ends; this client gets a new session (new access and refresh tokens, delivered as at sign-in).',
    handler: async ({ auth, body, req, res }) => {
      const { user, tokens } = await changePassword(
        auth.userId,
        auth.sessionId,
        body.currentPassword,
        body.newPassword,
        req,
      );
      return deliverTokens(req, res, user, tokens);
    },
  });

  // ---- Two-step sign-in -----------------------------------------------------------------------
  // Password and code checks here are rate limited like sign-in.
  route({
    method: 'post',
    path: '/me/mfa/setup',
    access: 'user',
    tag,
    afterAuth: mfaLimit,
    body: mfaSetupSchema,
    summary:
      'Start two-step sign-in: confirm your password and get a new key for an authenticator app (not on until confirmed with a code)',
    handler: ({ auth, body, req }) => mfa.startMfaSetup(auth.userId, body.password, req),
  });
  route({
    method: 'post',
    path: '/me/mfa/enable',
    access: 'user',
    tag,
    afterAuth: mfaLimit,
    body: mfaCodeSchema,
    summary:
      'Turn two-step sign-in on with a code from the app. Returns ten single-use recovery codes, shown once.',
    handler: async ({ auth, body, req }) => {
      const { user, recoveryCodes } = await mfa.enableMfa(auth.userId, body.code, req);
      return { user: publicUser(user), recoveryCodes };
    },
  });
  route({
    method: 'post',
    path: '/me/mfa/disable',
    access: 'user',
    tag,
    afterAuth: mfaLimit,
    body: mfaDisableSchema,
    summary: 'Turn two-step sign-in off (password and a current code). Platform administrators cannot.',
    handler: async ({ auth, body, req }) => ({
      user: publicUser(await mfa.disableMfa(auth.userId, body.password, body.code, req)),
    }),
  });
  route({
    method: 'post',
    path: '/me/mfa/recovery-codes',
    access: 'user',
    tag,
    afterAuth: mfaLimit,
    body: mfaCodeSchema,
    summary: 'Replace the recovery codes (the old ones stop working). Needs a current code.',
    handler: ({ auth, body, req }) => mfa.regenerateRecoveryCodes(auth.userId, body.code, req),
  });
}
