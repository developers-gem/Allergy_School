// @ts-check
import mongoose from 'mongoose';

export class TenantScopeError extends Error {
  constructor(model, op) {
    super(`Unscoped ${op} on tenant collection ${model}: queries must filter by schoolId`);
    this.name = 'TenantScopeError';
  }
}

const QUERY_OPS = /** @type {const} */ ([
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
]);

function hasSchoolFilter(filter) {
  if (!filter || typeof filter !== 'object') return false;
  const value = filter.schoolId;
  return value !== undefined && value !== null;
}

/**
 * Adds a required, immutable `schoolId` and refuses any query or aggregate that is not
 * filtered by it. Platform-level code may opt out explicitly with
 * `.setOptions({ crossTenant: true })` / `aggregate(...).option({ crossTenant: true })`.
 * @param {mongoose.Schema} schema
 * @param {{ index?: boolean }} [options] set index:false when the schema declares its own unique schoolId index
 */
export function tenantScoped(schema, options = {}) {
  schema.add({
    schoolId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'School',
      required: true,
      immutable: true,
      index: options.index !== false,
    },
  });
  schema.pre([...QUERY_OPS], function enforceTenantFilter() {
    // @ts-ignore - custom option
    if (this.getOptions().crossTenant === true) return;
    if (!hasSchoolFilter(this.getFilter()))
      throw new TenantScopeError(this.model.modelName, /** @type {any} */ (this).op);
  });
  schema.pre('aggregate', function enforceTenantMatch() {
    // @ts-ignore - custom option
    if (this.options?.crossTenant === true) return;
    const first = this.pipeline()[0];
    if (!first || !('$match' in first) || !hasSchoolFilter(first.$match)) {
      // @ts-ignore - model is available on aggregate middleware
      throw new TenantScopeError(this.model()?.modelName ?? 'unknown', 'aggregate');
    }
  });
}
