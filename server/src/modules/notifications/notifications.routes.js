// @ts-check
import { notificationListQuerySchema, notificationPreferencesSchema } from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as svc from './notifications.service.js';

const tag = 'Notifications';
const idParams = schoolParams.extend({ notificationId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerNotificationRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/notifications',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    query: notificationListQuerySchema,
    summary: 'My notifications in this school, newest first (meta.unread is the unread count)',
    handler: async ({ tenant, auth, query }) => {
      const { items, total, unread } = await svc.listMine(tenant.schoolId, auth.userId, query);
      return paged(items, { ...pageMeta(query, total), unread });
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/notifications/:notificationId',
    access: 'school',
    permission: 'school.read',
    tag,
    params: idParams,
    summary: 'One of my notifications (used to open a push message)',
    handler: ({ tenant, auth, params }) => svc.getMine(tenant.schoolId, auth.userId, params.notificationId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/notifications/:notificationId/read',
    access: 'school',
    permission: 'school.read',
    tag,
    params: idParams,
    summary: 'Mark one notification as read',
    handler: ({ tenant, auth, params }) => svc.markRead(tenant.schoolId, auth.userId, params.notificationId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/notifications/read-all',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    summary: 'Mark all my notifications as read',
    handler: ({ tenant, auth }) => svc.markAllRead(tenant.schoolId, auth.userId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/notification-preferences',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    summary: 'My notification channels per type',
    handler: ({ tenant, auth }) => svc.getPreferences(tenant.schoolId, auth.userId),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/notification-preferences',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    body: notificationPreferencesSchema,
    summary: 'Switch notification channels on or off per type',
    handler: ({ tenant, auth, body }) => svc.setPreferences(tenant.schoolId, auth.userId, body),
  });
}
