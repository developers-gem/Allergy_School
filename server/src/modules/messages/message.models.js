// @ts-check
import mongoose from 'mongoose';
import { MESSAGE_MAX_LENGTH, THREAD_KINDS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

/**
 * A conversation about one student.
 * - family_school: the student's linked guardians and school staff (holders of message.family who can
 *   see the student). Staff who reply are added as participants.
 * - staff_internal: named staff members only. Families never see these.
 */
const threadSchema = createSchema({
  kind: { type: String, enum: THREAD_KINDS, required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true },
  subject: { type: String, required: true, trim: true, maxlength: 160 },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  participantUserIds: { type: [ObjectId], default: [] },
  lastMessageAt: { type: Date, default: null },
  /** userId → unread message count. */
  unread: { type: Map, of: Number, default: () => new Map() },
});
threadSchema.plugin(tenantScoped);
threadSchema.index({ schoolId: 1, participantUserIds: 1, lastMessageAt: -1 });
threadSchema.index({ schoolId: 1, studentId: 1, kind: 1, lastMessageAt: -1 });
export const MessageThread = defineModel('MessageThread', threadSchema);

const messageSchema = createSchema({
  threadId: { type: ObjectId, ref: 'MessageThread', required: true },
  senderId: { type: ObjectId, ref: 'User', required: true },
  /** Which side of the conversation sent it (shown instead of internal roles). */
  side: { type: String, enum: ['family', 'school'], required: true },
  body: { type: String, required: true, maxlength: MESSAGE_MAX_LENGTH },
});
messageSchema.plugin(tenantScoped);
messageSchema.index({ schoolId: 1, threadId: 1, _id: -1 });
export const Message = defineModel('Message', messageSchema);
