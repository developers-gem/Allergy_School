// @ts-check
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_KEYS } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { emails } from '../../services/mailer.js';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { membersWithPermission } from '../memberships/members.service.js';
import { publish } from '../realtime/bus.js';
import { pushNotifications } from '../devices/push.service.js';
import { School } from '../schools/school.model.js';
import { User } from '../users/user.model.js';
import { Notification, NotificationPreference } from './notification.model.js';

/** @param {any} n */
export const notificationView = (n) => ({
  id: String(n._id),
  type: n.type,
  title: n.title,
  body: n.body,
  link: n.link,
  readAt: n.readAt,
  createdAt: n.createdAt,
});

/**
 * Notify members of one school. Each recipient gets an in-app notification and an email unless
 * they switched that channel off for the type. Content is the generic catalogue text only.
 * Never throws: notifications must not fail the action that caused them.
 * @param {{ schoolId: any, userIds: any[], type: keyof typeof NOTIFICATION_TYPES, link?: string|null, entity?: { type: string, id: any } }} p
 */
export async function notify({ schoolId, userIds, type, link = null, entity }) {
  try {
    const ids = [...new Set(userIds.map(String))];
    if (!ids.length) return;
    const meta = NOTIFICATION_TYPES[type];
    const [prefs, users, school] = await Promise.all([
      NotificationPreference.find({ schoolId, userId: { $in: ids } }).lean(),
      User.find({ _id: { $in: ids }, status: 'active' })
        .select('email')
        .lean(),
      School.findById(schoolId).select('name').lean(),
    ]);
    const prefOf = new Map(prefs.map((p) => [String(p.userId), p]));
    const active = users.map((u) => String(u._id));
    const inApp = active.filter((u) => !prefOf.get(u)?.disabledInApp.includes(type));
    const docs = await Notification.insertMany(
      inApp.map((userId) => ({
        schoolId,
        userId,
        type,
        title: meta.title,
        body: meta.body,
        link,
        entity: entity ?? { type: null, id: null },
      })),
    );
    for (const d of docs) publish(schoolId, [d.userId], 'notification', { id: String(d._id), type });
    // Mobile push carries only the type and ids; the app fetches the details after sign-in.
    await pushNotifications({
      schoolId,
      items: docs.map((d) => ({ userId: d.userId, notificationId: d._id, type })),
    });
    const url = `${env().WEB_APP_URL}${link ?? `/s/${schoolId}/notifications`}`;
    for (const u of users) {
      if (prefOf.get(String(u._id))?.disabledEmail.includes(type)) continue;
      await emails.notification(u.email, school?.name ?? 'Your school', meta.title, meta.body, url);
    }
  } catch (err) {
    logger.error({ err: { message: /** @type {any} */ (err).message }, type }, 'Notification failed');
  }
}

/**
 * Notify every active member holding a permission.
 * @param {{ schoolId: any, permission: string, type: keyof typeof NOTIFICATION_TYPES, link?: string|null, entity?: { type: string, id: any } }} p
 */
export async function notifyPermission({ schoolId, permission, type, link = null, entity }) {
  const members = await membersWithPermission(schoolId, permission);
  return notify({ schoolId, userIds: members.map((m) => m.userId), type, link, entity });
}

/** Fire-and-forget wrapper for request handlers. */
export function notifyLater(fn) {
  Promise.resolve()
    .then(fn)
    .catch((err) => logger.error({ err: { message: err.message } }, 'Notification failed'));
}

export async function listMine(schoolId, userId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId, userId };
  if (q.unread === 'true') filter.readAt = null;
  const [rows, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ schoolId, userId, readAt: null }),
  ]);
  return { items: rows.map(notificationView), total, unread };
}

export async function getMine(schoolId, userId, notificationId) {
  const n = await Notification.findOne({ schoolId, userId, _id: notificationId }).lean();
  if (!n) throw errors.notFound('Notification not found.');
  return notificationView(n);
}

export async function markRead(schoolId, userId, notificationId) {
  const n = await Notification.findOneAndUpdate(
    { schoolId, userId, _id: notificationId },
    { $set: { readAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!n) throw errors.notFound('Notification not found.');
  return notificationView(n);
}

export async function markAllRead(schoolId, userId) {
  const r = await Notification.updateMany(
    { schoolId, userId, readAt: null },
    { $set: { readAt: new Date() } },
  );
  return { updated: r.modifiedCount };
}

/** Mark notifications that point at an entity as read (e.g. when a thread is opened). */
export async function markEntityRead(schoolId, userId, entityId) {
  await Notification.updateMany(
    { schoolId, userId, 'entity.id': entityId, readAt: null },
    { $set: { readAt: new Date() } },
  );
}

export async function getPreferences(schoolId, userId) {
  const p = await NotificationPreference.findOne({ schoolId, userId }).lean();
  const off = (list) => new Set(list ?? []);
  const e = off(p?.disabledEmail);
  const a = off(p?.disabledInApp);
  return {
    types: NOTIFICATION_TYPE_KEYS.map((type) => ({
      type,
      title: NOTIFICATION_TYPES[type].title,
      email: !e.has(type),
      inApp: !a.has(type),
    })),
  };
}

export async function setPreferences(schoolId, userId, body) {
  const current = await getPreferences(schoolId, userId);
  const disabledEmail = current.types
    .filter((t) => (body.email[t.type] ?? t.email) === false)
    .map((t) => t.type);
  const disabledInApp = current.types
    .filter((t) => (body.inApp[t.type] ?? t.inApp) === false)
    .map((t) => t.type);
  await NotificationPreference.updateOne(
    { schoolId, userId },
    { $set: { disabledEmail, disabledInApp } },
    { upsert: true },
  );
  return getPreferences(schoolId, userId);
}
