// @ts-check
import mongoose from 'mongoose';

const HIDDEN = ['__v'];

/**
 * Standard schema options: timestamps, strict unknown-field rejection, and a JSON shape that exposes
 * `id` instead of `_id` and removes fields listed in `hidden`.
 * @param {mongoose.SchemaDefinition} definition
 * @param {{ hidden?: string[], collection?: string }} [opts]
 */
export function createSchema(definition, opts = {}) {
  const hidden = [...HIDDEN, ...(opts.hidden ?? [])];
  const schema = new mongoose.Schema(definition, {
    timestamps: true,
    strict: 'throw',
    collection: opts.collection,
    toJSON: {
      virtuals: false,
      /** @param {any} _doc @param {any} ret */
      transform(_doc, ret) {
        ret.id = String(ret._id);
        delete ret._id;
        for (const field of hidden) deletePath(ret, field);
        return ret;
      },
    },
  });
  return schema;
}

function deletePath(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = cur?.[parts[i]];
    if (!cur) return;
  }
  delete cur[parts[parts.length - 1]];
}

/**
 * Register (or reuse, under watch/test reloads) a model. Typed as a loosely-typed document model:
 * schemas are validated at runtime (`strict: 'throw'`), and lean results are plain records.
 * @param {string} name
 * @param {mongoose.Schema} schema
 * @returns {mongoose.Model<Record<string, any>>}
 */
export function defineModel(name, schema) {
  return /** @type {any} */ (mongoose.models[name] ?? mongoose.model(name, schema));
}
