// @ts-check
import {
  analyticsSummaryQuerySchema,
  insightCreateSchema,
  insightListQuerySchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import { analyticsSummary } from './activity.service.js';
import * as insights from './insights.service.js';

const tag = 'Analytics';
const insightParams = schoolParams.extend({ insightId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerAnalyticsRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/analytics/summary',
    access: 'school',
    permission: 'analytics.read',
    tag,
    params: schoolParams,
    query: analyticsSummaryQuerySchema,
    summary: 'Activity counts by category over a range, with small counts suppressed (no people, no text)',
    handler: ({ tenant, query }) => analyticsSummary(tenant, query),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/analytics/insights',
    access: 'school',
    permission: 'insights.generate',
    tag,
    params: schoolParams,
    body: insightCreateSchema,
    status: 201,
    summary: 'Ask AI to read the aggregates for a range (stored as an unreviewed draft)',
    handler: ({ tenant, auth, body, req }) =>
      insights.generateInsight({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/analytics/insights',
    access: 'school',
    permission: 'analytics.read',
    tag,
    params: schoolParams,
    query: insightListQuerySchema,
    summary: 'Saved insights, newest first',
    handler: async ({ tenant, query }) => {
      const { items, total } = await insights.listInsights(tenant, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/analytics/insights/:insightId',
    access: 'school',
    permission: 'analytics.read',
    tag,
    params: insightParams,
    summary: 'One insight with the evidence it was given',
    handler: ({ tenant, params }) => insights.getInsight(tenant, params.insightId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/analytics/insights/:insightId/review',
    access: 'school',
    permission: 'insights.generate',
    tag,
    params: insightParams,
    summary: 'Mark an insight as reviewed by a person (its content never changes)',
    handler: ({ tenant, auth, params, req }) =>
      insights.markReviewed({ tenant, userId: auth.userId, insightId: params.insightId, req }),
  });
}
