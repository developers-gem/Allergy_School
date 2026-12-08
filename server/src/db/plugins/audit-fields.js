// @ts-check
import mongoose from 'mongoose';

/**
 * `createdBy` / `updatedBy` references. Services set them explicitly from the authenticated actor;
 * they are never taken from request bodies.
 * @param {mongoose.Schema} schema
 */
export function auditFields(schema) {
  schema.add({
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  });
}
