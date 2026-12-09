// @ts-check
import { z } from 'zod';
import { SCHOOL_STATUSES, SUBSCRIPTION_PLANS, emailSchema } from '@allergy-school/shared';
import { paged } from '../../http/route.js';
import { errors } from '../../utils/api-error.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { containsRegex, pageMeta, paginationQuery } from '../../utils/pagination.js';
import { auditQuery, queryAudit } from '../audit/audit.routes.js';
import { recordAudit } from '../audit/audit.service.js';
import { School, publicSchool } from '../schools/school.model.js';
import { SchoolSubscription } from '../schools/subscription.model.js';
import { addressSchema, contactSchema, timezoneSchema } from '../schools/schools.routes.js';
import { User, publicUser } from '../users/user.model.js';
import { onboardSchool, resetUserMfa, setUserStatus } from './platform.service.js';

const onboardSchema = z
  .object({
    school: z
      .object({
        name: z.string().trim().min(1).max(160),
        slug: z
          .string()
          .trim()
          .toLowerCase()
          // eslint-disable-next-line security/detect-unsafe-regex -- linear: each repetition starts with a delimiter the previous class cannot match
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .max(60),
        timezone: timezoneSchema,
        address: addressSchema.optional(),
        contact: contactSchema.optional(),
        locale: z.string().trim().max(20).optional(),
      })
      .strict(),
    admin: z.object({ email: emailSchema, title: z.string().trim().max(100).optional() }).strict(),
    subscription: z
      .object({
        plan: z.enum(/** @type {[string, ...string[]]} */ (SUBSCRIPTION_PLANS)),
        seats: z.number().int().min(0).max(100000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const idParams = z.object({ id: objectIdSchema }).strict();
const schoolListQuery = z
  .object({
    ...paginationQuery,
    q: z.string().trim().min(1).max(100).optional(),
    status: z.enum(/** @type {[string, ...string[]]} */ (SCHOOL_STATUSES)).optional(),
  })
  .strict();
const userListQuery = z
  .object({ ...paginationQuery, q: z.string().trim().min(1).max(100).optional() })
  .strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerPlatformRoutes(route) {
  const tag = 'Platform';
  route({
    method: 'post',
    path: '/platform/schools',
    access: 'platform',
    tag,
    body: onboardSchema,
    status: 201,
    summary: 'Onboard a school and invite its first administrator',
    handler: async ({ auth, body, req }) => {
      const r = await onboardSchool(body, { userId: auth.userId, req });
      return {
        school: publicSchool(r.school),
        subscription: r.subscription.toJSON(),
        invitation: r.invitation,
      };
    },
  });
  route({
    method: 'get',
    path: '/platform/schools',
    access: 'platform',
    tag,
    query: schoolListQuery,
    summary: 'List schools',
    handler: async ({ query }) => {
      /** @type {Record<string, any>} */
      const filter = {};
      if (query.status) filter.status = query.status;
      if (query.q) filter.$or = [{ name: containsRegex(query.q) }, { slug: containsRegex(query.q) }];
      const [items, total] = await Promise.all([
        School.find(filter)
          .sort({ createdAt: -1 })
          .skip((query.page - 1) * query.limit)
          .limit(query.limit),
        School.countDocuments(filter),
      ]);
      return paged(items.map(publicSchool), pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/platform/schools/:id',
    access: 'platform',
    tag,
    params: idParams,
    summary: 'Get a school with its subscription',
    handler: async ({ params }) => {
      const school = await School.findById(params.id);
      if (!school) throw errors.notFound('School not found.');
      const subscription = await SchoolSubscription.findOne({ schoolId: school._id });
      return { ...publicSchool(school), subscription: subscription?.toJSON() ?? null };
    },
  });
  route({
    method: 'patch',
    path: '/platform/schools/:id',
    access: 'platform',
    tag,
    params: idParams,
    body: z
      .object({
        status: z.enum(/** @type {[string, ...string[]]} */ (SCHOOL_STATUSES)),
        name: z.string().trim().min(1).max(160),
      })
      .partial()
      .strict(),
    summary: 'Change a school’s status (activate, suspend, close) or name',
    handler: async ({ params, body, auth, req }) => {
      const school = await School.findById(params.id);
      if (!school) throw errors.notFound('School not found.');
      school.set({ ...body, updatedBy: auth.userId });
      const changes = school.modifiedPaths().filter((p) => p !== 'updatedBy');
      await school.save();
      await recordAudit({
        action: 'platform.school_updated',
        schoolId: school._id,
        actorId: auth.userId,
        entity: { type: 'School', id: school._id },
        changes,
        metadata: body.status ? { status: body.status } : {},
        req,
      });
      return publicSchool(school);
    },
  });
  route({
    method: 'get',
    path: '/platform/users',
    access: 'platform',
    tag,
    query: userListQuery,
    summary: 'List user accounts (identity fields only)',
    handler: async ({ query }) => {
      const filter = query.q
        ? {
            $or: [
              { email: containsRegex(query.q) },
              { 'name.first': containsRegex(query.q) },
              { 'name.last': containsRegex(query.q) },
            ],
          }
        : {};
      const [items, total] = await Promise.all([
        User.find(filter)
          .sort({ createdAt: -1 })
          .skip((query.page - 1) * query.limit)
          .limit(query.limit)
          .lean(),
        User.countDocuments(filter),
      ]);
      return paged(items.map(publicUser), pageMeta(query, total));
    },
  });
  route({
    method: 'patch',
    path: '/platform/users/:id',
    access: 'platform',
    tag,
    params: idParams,
    body: z.object({ status: z.enum(['active', 'deactivated']) }).strict(),
    summary: 'Deactivate or reactivate a user account (deactivation signs out every session)',
    handler: async ({ params, body, auth, req }) =>
      publicUser(await setUserStatus(params.id, body.status, { userId: auth.userId, req })),
  });
  route({
    method: 'post',
    path: '/platform/users/:id/mfa-reset',
    access: 'platform',
    tag,
    params: idParams,
    body: z.object({ reason: z.string().trim().min(10).max(500) }).strict(),
    summary:
      'Reset two-step sign-in for someone who lost their device and recovery codes, after confirming who they are. Signs them out everywhere. The reason is audited.',
    handler: async ({ params, body, auth, req }) =>
      publicUser(await resetUserMfa(params.id, body.reason, { userId: auth.userId, req })),
  });
  route({
    method: 'get',
    path: '/platform/audit-logs',
    access: 'platform',
    tag,
    query: auditQuery.extend({ schoolId: objectIdSchema.optional() }).strict(),
    summary: 'Platform-wide audit trail',
    handler: async ({ query }) => {
      const { schoolId, ...rest } = query;
      return queryAudit(schoolId ? { schoolId } : {}, rest);
    },
  });
}
