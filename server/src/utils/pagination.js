// @ts-check
import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;

/** Query schema fragment for page-based pagination. */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
};

/**
 * @param {{ page: number, limit: number }} q
 * @param {number} total
 */
export function pageMeta(q, total) {
  return { page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) };
}

/** Escape user input for a case-insensitive "contains" regex (prevents ReDoS / operator injection). */
export function containsRegex(text) {
  // eslint-disable-next-line security/detect-non-literal-regexp -- input is fully escaped and length-bounded
  return new RegExp(
    String(text)
      .slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'i',
  );
}
