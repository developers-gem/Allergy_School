// @ts-check
import mongoose from 'mongoose';
import { createSchema, defineModel } from '../../db/base-schema.js';

/**
 * Append-only audit trail. `changes` records field names, never clinical values.
 * Every update/delete path is blocked at the model layer; production should also use a DB role
 * with insert/find privileges only on this collection.
 */
const auditLogSchema = createSchema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', default: null },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorType: { type: String, enum: ['user', 'system'], default: 'user' },
  // eslint-disable-next-line security/detect-unsafe-regex -- linear: each repetition starts with a delimiter the previous class cannot match
  action: { type: String, required: true, maxlength: 80, match: /^[a-z][a-zA-Z_]*(\.[a-z][a-zA-Z_]*)+$/ },
  entity: {
    type: { type: String, maxlength: 60, default: null },
    id: { type: String, maxlength: 64, default: null },
  },
  changes: { type: [String], default: [] },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  ip: { type: String, maxlength: 64, default: '' },
  userAgent: { type: String, maxlength: 300, default: '' },
  requestId: { type: String, maxlength: 64, default: '' },
});
auditLogSchema.index({ schoolId: 1, createdAt: -1 });
auditLogSchema.index({ 'entity.type': 1, 'entity.id': 1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });

export class AuditImmutableError extends Error {
  constructor() {
    super('Audit log entries are append-only');
    this.name = 'AuditImmutableError';
  }
}
const MUTATIONS = /** @type {const} */ ([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]);
auditLogSchema.pre([...MUTATIONS], function blockMutation() {
  throw new AuditImmutableError();
});
// Checked at validate (runs before save) and at save, so an edited entry always fails as immutable.
for (const hook of /** @type {const} */ (['validate', 'save'])) {
  auditLogSchema.pre(hook, function blockResave() {
    if (!this.isNew) throw new AuditImmutableError();
  });
}

export const AuditLog = defineModel('AuditLog', auditLogSchema);
