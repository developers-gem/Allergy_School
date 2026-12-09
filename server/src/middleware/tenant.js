// @ts-check
import { resolvePermissions } from '@allergy-school/shared';
import { MFA_STAFF_ROLES, mfaSetupRequired } from '../modules/auth/mfa.service.js';
import { School } from '../modules/schools/school.model.js';
import { SchoolMembership } from '../modules/memberships/membership.model.js';
import { Role } from '../modules/roles/role.model.js';
import { errors } from '../utils/api-error.js';
import { isObjectId } from '../utils/object-id.js';

/**
 * Resolve :schoolId into an active membership. Non-members get 404 (never 403) so that school
 * existence is not disclosed. Platform super admins use /platform routes, not school routes.
 */
export async function resolveTenant(req, _res, next) {
  const { schoolId } = req.params;
  if (!isObjectId(schoolId)) return next(errors.notFound('School not found.'));
  // schoolId is checked to be an ObjectId string above, so it cannot carry a query operator.
  const [school, membership] = await Promise.all([
    School.findById(schoolId).lean(),
    SchoolMembership.findOne({ schoolId, userId: req.auth.userId, status: 'active' }).lean(), // nosemgrep: node_nosqli_injection
  ]);
  if (!school || !membership) return next(errors.notFound('School not found.'));
  if (school.status === 'suspended' || school.status === 'closed') {
    return next(errors.forbidden('This school account is not active. Contact Allergy School support.'));
  }
  // A school can require two-step sign-in for its administrators and nurses.
  if (
    school.settings?.requireMfaForStaff &&
    membership.roles.some((r) => MFA_STAFF_ROLES.includes(r)) &&
    !req.auth.user?.mfa?.enabled
  )
    return next(mfaSetupRequired());
  const customKeys = membership.roles.filter((r) => r.startsWith('custom_'));
  const customRoles = customKeys.length
    ? Object.fromEntries(
        (await Role.find({ schoolId, key: { $in: customKeys } }).lean()).map((r) => [r.key, r.permissions]),
      )
    : {};
  req.tenant = {
    schoolId: String(school._id),
    school,
    membership,
    permissions: resolvePermissions(membership.roles, membership.permissionOverrides, customRoles),
  };
  return next();
}
