// @ts-check
import { errors } from '../utils/api-error.js';

/**
 * Defence in depth against MongoDB operator injection: request bodies may not contain keys that
 * start with "$" or contain ".". (Zod schemas already reject unknown keys and enforce types.)
 */
export function rejectOperatorKeys(req, _res, next) {
  if (req.body && typeof req.body === 'object' && hasOperatorKey(req.body, 0)) {
    return next(errors.badRequest('Request contains disallowed field names.', 'INVALID_FIELD_NAME'));
  }
  return next();
}

function hasOperatorKey(value, depth) {
  if (depth > 20 || value === null || typeof value !== 'object') return false;
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) return true;
    if (hasOperatorKey(value[key], depth + 1)) return true;
  }
  return false;
}
