// @ts-check
import {
  decisionInputSchema,
  escalationListQuerySchema,
  escalationResolveSchema,
  labelCreateSchema,
  menuItemInputSchema,
  menuItemPatchSchema,
  menuListQuerySchema,
  reviewConfirmSchema,
  reviewListQuerySchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as cafeteria from './cafeteria.service.js';

const tag = 'Cafeteria';
const menuParams = schoolParams.extend({ menuItemId: objectIdSchema }).strict();
const reviewParams = schoolParams.extend({ reviewId: objectIdSchema }).strict();
const decisionParams = schoolParams.extend({ decisionId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerCafeteriaRoutes(route) {
  // ---- Menu ----
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/menu-items',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: schoolParams,
    query: menuListQuerySchema,
    summary: 'Menu items by service date',
    handler: async ({ tenant, query }) => {
      const { items, total } = await cafeteria.listMenuItems(tenant.schoolId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/menu-items',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: schoolParams,
    body: menuItemInputSchema,
    status: 201,
    summary: 'Add a menu item',
    handler: ({ tenant, auth, body, req }) =>
      cafeteria.createMenuItem({ schoolId: tenant.schoolId, body, actorId: auth.userId, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/menu-items/:menuItemId',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: menuParams,
    summary: 'One menu item',
    handler: ({ tenant, params }) => cafeteria.getMenuItem(tenant.schoolId, params.menuItemId),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/cafeteria/menu-items/:menuItemId',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: menuParams,
    body: menuItemPatchSchema,
    summary: 'Edit a menu item (its recorded decisions do not change)',
    handler: ({ tenant, auth, params, body, req }) =>
      cafeteria.updateMenuItem({
        schoolId: tenant.schoolId,
        menuItemId: params.menuItemId,
        patch: body,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/cafeteria/menu-items/:menuItemId',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: menuParams,
    status: 204,
    summary: 'Remove a menu item (soft delete)',
    handler: ({ tenant, auth, params, req }) =>
      cafeteria.removeMenuItem({
        schoolId: tenant.schoolId,
        menuItemId: params.menuItemId,
        actorId: auth.userId,
        req,
      }),
  });

  // ---- Roster projection ----
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/roster',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: schoolParams,
    summary: 'Students with verified allergies: display name, classroom and allergen names only',
    handler: ({ tenant }) => cafeteria.roster(tenant.schoolId),
  });

  // ---- Labels and reviews ----
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/labels',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: schoolParams,
    body: labelCreateSchema,
    status: 201,
    summary: 'Submit a label (photo or text). Attaches an AI draft when AI is available.',
    handler: ({ tenant, auth, body, req }) =>
      cafeteria.createLabel({ tenant, body, actorId: auth.userId, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/reviews',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: schoolParams,
    query: reviewListQuerySchema,
    summary: 'Ingredient reviews, newest first',
    handler: async ({ tenant, query }) => {
      const { items, total } = await cafeteria.listReviews(tenant.schoolId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/reviews/:reviewId',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: reviewParams,
    summary: 'One review with its label, AI draft (if any) and matches',
    handler: ({ tenant, params }) => cafeteria.getReview(tenant.schoolId, params.reviewId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/reviews/:reviewId/confirm',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: reviewParams,
    body: reviewConfirmSchema,
    summary: 'Confirm the ingredient text a person read; runs the allergen matcher',
    handler: ({ tenant, auth, params, body, req }) =>
      cafeteria.confirmReview({
        schoolId: tenant.schoolId,
        reviewId: params.reviewId,
        body,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/reviews/:reviewId/decision',
    access: 'school',
    permission: 'cafeteria.decide',
    tag,
    params: reviewParams,
    body: decisionInputSchema,
    status: 201,
    summary: 'Record a decision (idempotent per key; a retry returns the original with replayed=true)',
    handler: async ({ tenant, auth, params, body, req }) => {
      const { decision, created } = await cafeteria.decide({
        tenant,
        reviewId: params.reviewId,
        body,
        actorId: auth.userId,
        req,
      });
      return { ...decision, replayed: !created };
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/decisions/:decisionId',
    access: 'school',
    permission: 'cafeteria.review',
    tag,
    params: decisionParams,
    summary: 'One recorded decision',
    handler: ({ tenant, params }) => cafeteria.getDecision(tenant.schoolId, params.decisionId),
  });

  // ---- Nurse escalations ----
  route({
    method: 'get',
    path: '/schools/:schoolId/cafeteria/escalations',
    access: 'school',
    permission: 'escalation.resolve',
    tag,
    params: schoolParams,
    query: escalationListQuerySchema,
    summary: 'Escalated decisions (open and acknowledged by default, oldest first)',
    handler: async ({ tenant, query }) => {
      const { items, total } = await cafeteria.listEscalations(tenant.schoolId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/escalations/:decisionId/acknowledge',
    access: 'school',
    permission: 'escalation.resolve',
    tag,
    params: decisionParams,
    summary: 'Acknowledge an escalation',
    handler: ({ tenant, auth, params, req }) =>
      cafeteria.acknowledgeEscalation({
        schoolId: tenant.schoolId,
        decisionId: params.decisionId,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/cafeteria/escalations/:decisionId/resolve',
    access: 'school',
    permission: 'escalation.resolve',
    tag,
    params: decisionParams,
    body: escalationResolveSchema,
    summary: 'Resolve an escalation with notes',
    handler: ({ tenant, auth, params, body, req }) =>
      cafeteria.resolveEscalation({
        schoolId: tenant.schoolId,
        decisionId: params.decisionId,
        body,
        actorId: auth.userId,
        req,
      }),
  });
}
