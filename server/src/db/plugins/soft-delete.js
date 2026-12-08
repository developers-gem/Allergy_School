// @ts-check
import mongoose from 'mongoose';

const READ_OPS = /** @type {const} */ ([
  'countDocuments',
  'find',
  'findOne',
  'findOneAndUpdate',
  'updateOne',
  'updateMany',
  'distinct',
]);

/**
 * Soft deletion: documents get `deletedAt`/`deletedBy` and are hidden from queries unless
 * `.setOptions({ withDeleted: true })` is used. Hard deletes remain possible only via retention jobs.
 * @param {mongoose.Schema} schema
 */
export function softDelete(schema) {
  schema.add({
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  });
  schema.pre([...READ_OPS], function excludeDeleted() {
    // @ts-ignore - custom option
    if (this.getOptions().withDeleted === true) return;
    const filter = this.getFilter();
    if (!('deletedAt' in filter)) this.where({ deletedAt: null });
  });
  schema.method('softDelete', function softDeleteDoc(actorId) {
    this.set({ deletedAt: new Date(), deletedBy: actorId ?? null });
    return this.save();
  });
}
