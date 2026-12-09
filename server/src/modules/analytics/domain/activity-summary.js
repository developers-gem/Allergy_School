// @ts-check
import { z } from 'zod';
import { ACTIVITY_CATEGORIES } from '@allergy-school/shared';

/** The 12 closed activity categories (the prototype had 5; Phase 8 uses the data model's list). */
export const activityCategories = /** @type {[string, ...string[]]} */ (ACTIVITY_CATEGORIES);
export const activityRowSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(activityCategories),
  total: z.number().int().nonnegative(),
});

/**
 * Inclusive window of `days` ending on the calendar date of `now` in `timeZone` (UTC by default).
 * @param {number} days @param {Date} [now] @param {string} [timeZone]
 */
export function activityWindow(days, now = new Date(), timeZone = 'UTC') {
  const end = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const start = new Date(`${end}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { start: start.toISOString().slice(0, 10), end };
}

const emptyCounts = () => Object.fromEntries(activityCategories.map((c) => [c, 0]));

/** @param {z.infer<typeof activityRowSchema>[]} rows */
export function summarizeActivity(rows, start, end) {
  const totals = emptyCounts();
  const daily = [];
  for (
    const d = new Date(`${start}T00:00:00Z`);
    d.toISOString().slice(0, 10) <= end;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    daily.push({ day: d.toISOString().slice(0, 10), counts: emptyCounts() });
  }
  for (const row of rows) {
    const day = daily.find((d) => d.day === row.day);
    if (!day) continue;
    day.counts[row.category] += row.total;
    totals[row.category] += row.total;
  }
  return { totals, daily };
}
