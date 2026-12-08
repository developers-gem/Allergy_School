// @ts-check
import mongoose from 'mongoose';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

const invitationSchema = createSchema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    roles: {
      type: [String],
      validate: { validator: (v) => v.length > 0 && v.length <= 6, message: '1–6 roles' },
    },
    title: { type: String, trim: true, maxlength: 100, default: '' },
    /** Guardian invitations only: students to link when the invitation is accepted. */
    studentLinks: {
      type: [
        new mongoose.Schema(
          {
            studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
            relationship: { type: String, default: 'parent' },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: [],
    },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date, default: null },
    acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    revokedAt: { type: Date, default: null },
  },
  { hidden: ['tokenHash'] },
);
invitationSchema.plugin(tenantScoped);
invitationSchema.index({ schoolId: 1, email: 1, acceptedAt: 1, revokedAt: 1 });

/** @param {any} inv */
export function invitationStatus(inv, now = new Date()) {
  if (inv.acceptedAt) return 'accepted';
  if (inv.revokedAt) return 'revoked';
  if (inv.expiresAt <= now) return 'expired';
  return 'pending';
}

export const Invitation = defineModel('Invitation', invitationSchema);
