// @ts-check
import { z } from 'zod';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { AuditLog } from './audit-log.model.js';
import { publicAuditEntry } from './audit.service.js';

export const auditQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: objectIdSchema.optional(),
    action: z
      .string()
      .regex(/^[a-z][a-zA-Z_.]*$/)
      .max(80)
      .optional(),
    actorId: objectIdSchema.optional(),
    entityType: z
      .string()
      .regex(/^[A-Za-z]+$/)
      .max(60)
      .optional(),
    entityId: z.string().max(64).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

/** Cursor-paginated audit query (newest first). */
export async function queryAudit(base, q) {
  /** @type {Record<string, any>} */
  const filter = { ...base };
  if (q.before) filter._id = { $lt: q.before };
  if (q.action) filter.action = q.action;
  if (q.actorId) filter.actorId = q.actorId;
  if (q.entityType) filter['entity.type'] = q.entityType;
  if (q.entityId) filter['entity.id'] = q.entityId;
  if (q.from || q.to)
    filter.createdAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  const items = await AuditLog.find(filter)
    .sort({ _id: -1 })
    .limit(q.limit + 1)
    .lean();
  const hasMore = items.length > q.limit;
  const page = items.slice(0, q.limit);
  return paged(page.map(publicAuditEntry), {
    limit: q.limit,
    nextBefore: hasMore ? String(page[page.length - 1]._id) : null,
  });
}

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerAuditRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/audit-logs',
    access: 'school',
    permission: 'audit.read',
    tag: 'Audit',
    params: schoolParams,
    query: auditQuery,
    summary: 'Audit trail of sensitive actions in this school (field names only, no clinical values)',
    handler: async ({ tenant, query }) => queryAudit({ schoolId: tenant.schoolId }, query),
  });
}
