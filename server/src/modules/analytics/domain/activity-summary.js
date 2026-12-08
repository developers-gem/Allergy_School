// @ts-check
import { z } from 'zod';

/** Prototype categories (5). Phase 8 expands to the 12 categories in the data model. */
export const activityCategories = /** @type {const} */ ([
  'student_record',
  'cafeteria_menu',
  'cafeteria_label',
  'staff_training',
  'message',
]);
export const activityRowSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(activityCategories),
  total: z.number().int().nonnegative(),
});

/** Inclusive window of `days` ending on the UTC date of `now`. Phase 8 switches to the school timezone. */
export function activityWindow(days, now = new Date()) {
  const end = now.toISOString().slice(0, 10);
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
