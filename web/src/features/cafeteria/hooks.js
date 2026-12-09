// @ts-check
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

/** Query keys for cafeteria data. Mutations invalidate the whole school scope. */
export const cafKeys = {
  all: (schoolId) => ['cafeteria', schoolId],
  menu: (schoolId, q) => ['cafeteria', schoolId, 'menu', q],
  roster: (schoolId) => ['cafeteria', schoolId, 'roster'],
  reviews: (schoolId, q) => ['cafeteria', schoolId, 'reviews', q],
  review: (schoolId, id) => ['cafeteria', schoolId, 'review', id],
  decision: (schoolId, id) => ['cafeteria', schoolId, 'decision', id],
  escalations: (schoolId, q) => ['cafeteria', schoolId, 'escalations', q],
};

const cp = (schoolId) => `/schools/${schoolId}/cafeteria`;

export const useRoster = (schoolId) =>
  useQuery({ queryKey: cafKeys.roster(schoolId), queryFn: () => api(`${cp(schoolId)}/roster`) });

export const useReview = (schoolId, id) =>
  useQuery({ queryKey: cafKeys.review(schoolId, id), queryFn: () => api(`${cp(schoolId)}/reviews/${id}`) });

/** @param {string} schoolId @param {string|null|undefined} id */
export const useDecision = (schoolId, id) =>
  useQuery({
    queryKey: cafKeys.decision(schoolId, id),
    queryFn: () => api(`${cp(schoolId)}/decisions/${id}`),
    enabled: Boolean(id),
  });

export function useRefreshCafeteria(schoolId) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: cafKeys.all(schoolId) });
}

/** A fresh idempotency key: retrying the same submission reuses it, so no duplicate decision. */
export function newIdempotencyKey() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '');
  // randomUUID needs a secure context; getRandomValues does not. Never Math.random.
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Calendar date (YYYY-MM-DD) in the school's time zone, optionally shifted by days. Menus are
 * planned in school time, not in the viewer's time zone.
 * @param {number} [offset] @param {string} [timeZone] @param {Date} [from]
 */
export function isoDay(offset = 0, timeZone = undefined, from = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(from);
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}
