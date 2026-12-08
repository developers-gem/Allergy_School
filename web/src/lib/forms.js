// @ts-check
import { ApiError } from './api.js';

/**
 * Validate form values with a shared Zod schema (the same one the API uses).
 * @param {import('zod').ZodTypeAny} schema
 * @param {any} values
 * @returns {{ ok: boolean, data?: any, errors?: Record<string, string> }}
 */
export function validate(schema, values) {
  const r = schema.safeParse(values);
  if (r.success) return { ok: true, data: r.data };
  /** @type {Record<string, string>} */
  const errors = {};
  for (const issue of r.error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** Field errors from an API validation response (422), keyed like `validate` output. @param {unknown} err */
export function serverFieldErrors(err) {
  return err instanceof ApiError ? err.fieldErrors : {};
}

/** Remove empty-string values so optional fields are omitted. @param {Record<string, any>} obj */
export function compact(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== '' && v !== undefined));
}
