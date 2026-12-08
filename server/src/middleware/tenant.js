// @ts-check
import { resolvePermissions } from '@allergy-school/shared';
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
  const [school, membership] = await Promise.all([
    School.findById(schoolId).lean(),
    SchoolMembership.findOne({ schoolId, userId: req.auth.userId, status: 'active' }).lean(),
  ]);
  if (!school || !membership) return next(errors.notFound('School not found.'));
  if (school.status === 'suspended' || school.status === 'closed') {
    return next(errors.forbidden('This school account is not active. Contact Allergy School support.'));
  }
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
