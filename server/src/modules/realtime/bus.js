// @ts-check
import { EventEmitter } from 'node:events';

/**
 * In-process event bus for server-sent events. Channels are per school AND per user, so an event
 * can only reach a user's own connections in the school it was published for.
 *
 * Limitation: one API process only. Several instances need a shared channel (Redis pub/sub or
 * MongoDB change streams) — planned for Phase 10. Clients re-fetch on reconnect, so a missed event
 * only delays an update.
 */
const bus = new EventEmitter();
bus.setMaxListeners(0);

const channel = (schoolId, userId) => `${schoolId}:${userId}`;

/**
 * @param {any} schoolId @param {any[]} userIds @param {string} event
 * @param {Record<string, unknown>} data ids and generic text only, never clinical content
 */
export function publish(schoolId, userIds, event, data) {
  for (const u of new Set(userIds.map(String))) bus.emit(channel(String(schoolId), u), { event, data });
}

/** @returns {() => void} unsubscribe */
export function subscribe(schoolId, userId, fn) {
  const ch = channel(String(schoolId), String(userId));
  bus.on(ch, fn);
  return () => bus.off(ch, fn);
}

export const listenerCount = (schoolId, userId) =>
  bus.listenerCount(channel(String(schoolId), String(userId)));
