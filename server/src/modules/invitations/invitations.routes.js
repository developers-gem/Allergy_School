// @ts-check
import { z } from 'zod';
import { acceptInvitationSchema, emailSchema, invitationStudentLinkSchema } from '@allergy-school/shared';
import { schoolParams, paged } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { errors } from '../../utils/api-error.js';
import { pageMeta, paginationQuery } from '../../utils/pagination.js';
import { verifyAccessToken } from '../auth/token.service.js';
import { issueTokens } from '../auth/auth.service.js';
import { deliverTokens } from '../auth/auth.routes.js';
import { User } from '../users/user.model.js';
import { Invitation } from './invitation.model.js';
import * as invitations from './invitations.service.js';

const roleKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const inviteSchema = z
  .object({
    email: emailSchema,
    roles: z.array(roleKey).min(1).max(6),
    title: z.string().trim().max(100).optional(),
    studentLinks: z.array(invitationStudentLinkSchema).max(10).optional(),
  })
  .strict();
const invitationParams = schoolParams.extend({ invitationId: objectIdSchema }).strict();
const tokenParams = z.object({ token: z.string().min(20).max(200) }).strict();
const listQuery = z
  .object({ ...paginationQuery, status: z.enum(['pending', 'accepted', 'revoked', 'expired']).optional() })
  .strict();

function statusFilter(status) {
  const now = new Date();
  switch (status) {
    case 'pending':
      return { acceptedAt: null, revokedAt: null, expiresAt: { $gt: now } };
    case 'accepted':
      return { acceptedAt: { $ne: null } };
    case 'revoked':
      return { revokedAt: { $ne: null }, acceptedAt: null };
    case 'expired':
      return { acceptedAt: null, revokedAt: null, expiresAt: { $lte: now } };
    default:
      return {};
  }
}

/**
 * @param {(def: import('../../http/route.js').RouteDef) => void} route
 * @param {{ authLimiter: import('express').RequestHandler }} deps
 */
export function registerInvitationRoutes(route, { authLimiter }) {
  const tag = 'Invitations';
  route({
    method: 'get',
    path: '/schools/:schoolId/invitations',
    access: 'school',
    permission: 'member.read',
    tag,
    params: schoolParams,
    query: listQuery,
    summary: 'List invitations',
    handler: async ({ tenant, query }) => {
      const filter = { schoolId: tenant.schoolId, ...statusFilter(query.status) };
      const [items, total] = await Promise.all([
        Invitation.find(filter)
          .sort({ createdAt: -1 })
          .skip((query.page - 1) * query.limit)
          .limit(query.limit)
          .lean(),
        Invitation.countDocuments(filter),
      ]);
      return paged(items.map(invitations.invitationView), pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/invitations',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: schoolParams,
    body: inviteSchema,
    status: 201,
    summary: 'Invite a staff member or guardian by email',
    handler: async ({ tenant, auth, body, req }) => {
      if (body.studentLinks?.length && !tenant.permissions.has('student.write')) {
        throw errors.forbidden(
          'Linking students to a family invitation requires the student.write permission.',
        );
      }
      return invitations.invitationView(
        await invitations.inviteMember({ schoolId: tenant.schoolId, ...body, actorId: auth.userId, req }),
      );
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/invitations/:invitationId/revoke',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: invitationParams,
    summary: 'Revoke a pending invitation',
    handler: async ({ tenant, auth, params, req }) =>
      invitations.invitationView(
        await invitations.revokeInvitation(tenant.schoolId, params.invitationId, {
          userId: auth.userId,
          req,
        }),
      ),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/invitations/:invitationId/resend',
    access: 'school',
    permission: 'member.manage',
    tag,
    params: invitationParams,
    status: 201,
    summary: 'Resend an invitation with a new link (the old link stops working)',
    handler: async ({ tenant, auth, params, req }) =>
      invitations.invitationView(
        await invitations.resendInvitation(tenant.schoolId, params.invitationId, {
          userId: auth.userId,
          req,
        }),
      ),
  });

  route({
    method: 'get',
    path: '/invitations/:token',
    access: 'public',
    tag,
    params: tokenParams,
    before: [authLimiter],
    summary: 'Preview an invitation (school name and roles)',
    handler: async ({ params }) => invitations.previewInvitation(params.token),
  });
  route({
    method: 'post',
    path: '/invitations/:token/accept',
    access: 'public',
    tag,
    params: tokenParams,
    body: acceptInvitationSchema,
    before: [authLimiter],
    summary:
      'Accept an invitation. New accounts are created and signed in; existing accounts must send their access token.',
    handler: async ({ params, body, req, res }) => {
      let authUserId = null;
      const header = req.headers.authorization;
      if (typeof header === 'string' && header.startsWith('Bearer ')) {
        const claims = await verifyAccessToken(header.slice(7));
        const u = await User.findById(claims.userId).lean();
        if (u && u.tokenVersion === claims.tokenVersion) authUserId = claims.userId;
      }
      const result = await invitations.acceptInvitation(params.token, body, authUserId, req);
      const membership = {
        id: String(result.membership._id),
        schoolId: String(result.school._id),
        schoolName: result.school.name,
        roles: result.membership.roles,
      };
      if (result.newAccount) {
        const tokens = await issueTokens(result.user, { req, deviceLabel: body.deviceLabel });
        return { ...deliverTokens(req, res, result.user, tokens), membership };
      }
      return { membership };
    },
  });
}
