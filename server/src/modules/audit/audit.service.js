// @ts-check
import { activityFromAudit } from '../analytics/activity.service.js';
import { AuditLog } from './audit-log.model.js';

/**
 * @typedef {object} AuditEntry
 * @property {string} action e.g. member.roles_changed
 * @property {any} [schoolId]
 * @property {any} [actorId]
 * @property {{ type: string, id: any }} [entity]
 * @property {string[]} [changes] field names only
 * @property {Record<string, unknown>} [metadata] non-sensitive context (counts, enums)
 * @property {import('express').Request} [req]
 * @property {import('mongoose').ClientSession} [session]
 */

/** @param {AuditEntry} e */
export async function recordAudit(e) {
  const doc = {
    action: e.action,
    schoolId: e.schoolId ?? null,
    actorId: e.actorId ?? null,
    actorType: e.actorId ? 'user' : 'system',
    entity: e.entity ? { type: e.entity.type, id: String(e.entity.id) } : { type: null, id: null },
    changes: e.changes ?? [],
    metadata: e.metadata ?? {},
    ip: e.req?.ip ?? '',
    userAgent: String(e.req?.headers?.['user-agent'] ?? '').slice(0, 300),
    // @ts-ignore - set by request-id middleware
    requestId: e.req?.id ?? '',
  };
  await AuditLog.create([doc], e.session ? { session: e.session } : {});
  // Anonymous activity counts are derived from the audit trail (see analytics/activity-map.js).
  if (e.schoolId) {
    await activityFromAudit({
      action: e.action,
      schoolId: e.schoolId,
      metadata: e.metadata ?? {},
      session: e.session,
    });
  }
}

/** @param {any} entry */
export function publicAuditEntry(entry) {
  return {
    id: String(entry._id),
    schoolId: entry.schoolId ? String(entry.schoolId) : null,
    actorId: entry.actorId ? String(entry.actorId) : null,
    actorType: entry.actorType,
    action: entry.action,
    entity: entry.entity,
    changes: entry.changes,
    metadata: entry.metadata,
    requestId: entry.requestId,
    at: entry.createdAt,
  };
}
