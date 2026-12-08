// @ts-check
import { z } from 'zod';
import { activityCategories, summarizeActivity } from './activity-summary.js';

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Choose a valid date.');
export const insightRangeSchema = z
  .object({ start: dateSchema, end: dateSchema })
  .strict()
  .superRefine(({ start, end }, ctx) => {
    const span = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    if (span < 1 || span > 90)
      ctx.addIssue({ code: 'custom', message: 'Choose an ordered range of up to 90 days.' });
  });

/**
 * @param {unknown} input
 * @param {Date} [now]
 * @param {{ minDate?: string }} [opts] earliest date with recorded activity (the prototype hard-coded 2026-11-16)
 */
export function validateInsightRange(input, now = new Date(), opts = {}) {
  const range = insightRangeSchema.parse(input);
  if (range.end > now.toISOString().slice(0, 10)) throw new Error('End date cannot be in the future.');
  if (opts.minDate && range.start < opts.minDate)
    throw new Error(`Activity counts begin ${opts.minDate}. Choose a range starting on or after that date.`);
  return range;
}

/** Equal-sized comparison blocks; an odd middle day remains in totals, not the comparison. */
export function insightEvidence(rows, start, end) {
  const { totals, daily } = summarizeActivity(rows, start, end);
  const half = Math.floor(daily.length / 2);
  return activityCategories.map((category) => ({
    category,
    total: totals[category],
    comparisonDays: half,
    firstBlock: daily.slice(0, half).reduce((sum, day) => sum + day.counts[category], 0),
    lastBlock: half ? daily.slice(-half).reduce((sum, day) => sum + day.counts[category], 0) : 0,
  }));
}

export const activityInsightSchema = z
  .object({
    trends: z
      .array(
        z
          .object({ category: z.enum(activityCategories), observation: z.string().trim().min(1).max(1200) })
          .strict(),
      )
      .max(5),
    improvements: z
      .array(
        z
          .object({
            category: z.enum(activityCategories),
            suggestion: z.string().trim().min(1).max(1200),
            rationale: z.string().trim().min(1).max(1200),
          })
          .strict(),
      )
      .max(5),
    limitations: z.array(z.string().trim().min(1).max(1200)).min(1).max(8),
  })
  .strict();
