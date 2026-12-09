// @ts-check
import mongoose from 'mongoose';
import { NOTIFICATION_TYPE_KEYS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

/** One in-app notification. Title and body come from the generic type catalogue. */
const notificationSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: NOTIFICATION_TYPE_KEYS, required: true },
  title: { type: String, required: true, maxlength: 160 },
  body: { type: String, default: '', maxlength: 500 },
  /** In-app path relative to the web app, e.g. /s/:schoolId/messages/:threadId */
  link: { type: String, default: null, maxlength: 300 },
  entity: {
    type: { type: String, default: null },
    id: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  readAt: { type: Date, default: null },
});
notificationSchema.plugin(tenantScoped);
notificationSchema.index({ schoolId: 1, userId: 1, readAt: 1, createdAt: -1 });
// Notifications are pointers, not records: they expire after 180 days.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600 });
export const Notification = defineModel('Notification', notificationSchema);

/** Per member and school: types switched off per channel (everything is on by default). */
const preferenceSchema = createSchema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  disabledEmail: { type: [{ type: String, enum: NOTIFICATION_TYPE_KEYS }], default: [] },
  disabledInApp: { type: [{ type: String, enum: NOTIFICATION_TYPE_KEYS }], default: [] },
});
preferenceSchema.plugin(tenantScoped);
preferenceSchema.index({ schoolId: 1, userId: 1 }, { unique: true });
export const NotificationPreference = defineModel('NotificationPreference', preferenceSchema);
