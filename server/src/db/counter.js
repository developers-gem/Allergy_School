// @ts-check
import { createSchema, defineModel } from './base-schema.js';
import { tenantScoped } from './plugins/tenant-scoped.js';

/** Per-school sequences for human-readable references (cafeteria decisions, training records…). */
const counterSchema = createSchema({
  key: { type: String, required: true },
  seq: { type: Number, default: 0 },
});
counterSchema.plugin(tenantScoped);
counterSchema.index({ schoolId: 1, key: 1 }, { unique: true });
export const Counter = defineModel('Counter', counterSchema);

/** Next reference such as CAF-2026-000123 (per school, prefix and year). */
export async function nextReference(schoolId, prefix, year, session) {
  const key = `${prefix}-${year}`;
  const c = await Counter.findOneAndUpdate(
    { schoolId, key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', session: session ?? null },
  );
  return `${key}-${String(c.seq).padStart(6, '0')}`;
}
