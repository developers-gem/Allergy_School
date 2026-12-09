// @ts-check
import { ACTIVITY_CATEGORIES } from '@allergy-school/shared';
import { activityInsightSchema } from '../../analytics/domain/activity-insights.js';
import { ADVICE, numbersIn } from './guards.js';

/**
 * Read anonymous activity aggregates for a date range and suggest operational improvements. The
 * input holds only category counts (small counts already suppressed): no people, no children, no
 * text. The output is a draft that an administrator reviews; it never changes anything.
 */
export const version = 'activity-insight@1';
export const task = 'activity_insight';

export const system = [
  'You help a school administrator read anonymous activity counts about allergy safety work.',
  'Use ONLY the supplied counts. Each category has a total and an equal-length first and last block for comparison.',
  'Categories marked suppressed have too few events to show: never mention them as a trend or suggestion.',
  'Only write numbers that appear in that category’s evidence or the range length. Do not compute percentages or rates.',
  'Do not guess causes about individuals. Never give medical advice, diagnose or judge how severe anything is.',
  'Suggestions are operational (training, reviews, staffing, communication). Always list limitations of this data.',
  'Return strict JSON.',
].join(' ');

export const outputSchema = activityInsightSchema;

export const jsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    trends: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: ACTIVITY_CATEGORIES },
          observation: { type: 'string' },
        },
        required: ['category', 'observation'],
      },
    },
    improvements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: ACTIVITY_CATEGORIES },
          suggestion: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['category', 'suggestion', 'rationale'],
      },
    },
    limitations: { type: 'array', items: { type: 'string' } },
  },
  required: ['trends', 'improvements', 'limitations'],
};

/**
 * @typedef {{ category: string, label: string, suppressed: boolean, total: number|null, comparisonDays: number,
 *   firstBlock: number|null, lastBlock: number|null }} Evidence
 * @param {{ evidence: Evidence[], days: number, threshold: number }} ctx
 */
export function buildInput(ctx) {
  const rows = ctx.evidence.map((e) =>
    e.suppressed
      ? { category: e.category, label: e.label, suppressed: true }
      : {
          category: e.category,
          label: e.label,
          total: e.total,
          comparisonDays: e.comparisonDays,
          firstBlock: e.firstBlock,
          lastBlock: e.lastBlock,
        },
  );
  return {
    text: [
      `Range length: ${ctx.days} days. Counts below ${ctx.threshold} are suppressed.`,
      'Activity evidence (JSON):',
      JSON.stringify(rows),
    ].join('\n'),
    image: null,
  };
}

/**
 * Grounding check: trends and suggestions may only be about shown (not suppressed) categories, a
 * trend only about a category with events, every
 * number written must be one of that category's shown numbers or the range length, and nothing may
 * read as clinical advice.
 * @param {import('zod').infer<typeof activityInsightSchema>} out
 * @param {{ evidence: Evidence[], days: number }} ctx
 */
export function postValidate(out, ctx) {
  const byCategory = new Map(ctx.evidence.map((e) => [e.category, e]));
  const items = [
    ...out.trends.map((t) => ({ category: t.category, text: t.observation, trend: true })),
    ...out.improvements.map((i) => ({
      category: i.category,
      text: `${i.suggestion} ${i.rationale}`,
      trend: false,
    })),
  ];
  for (const item of items) {
    const e = byCategory.get(item.category);
    if (!e || e.suppressed) return null;
    // A trend needs something to have happened; a suggestion may be about an empty category.
    if (item.trend && !e.total) return null;
    const allowed = new Set([e.total, e.firstBlock, e.lastBlock, e.comparisonDays, ctx.days]);
    if (numbersIn(item.text).some((n) => !allowed.has(n))) return null;
    if (ADVICE.test(item.text)) return null;
  }
  if (out.limitations.some((l) => ADVICE.test(l))) return null;
  return out;
}
