import { expect, it } from 'vitest';
import { insightEvidence, validateInsightRange } from '../activity-insights.js';

const now = new Date('2026-12-01T02:00:00Z');
const opts = { minDate: '2026-11-16' };
it('accepts a provided inclusive date range and rejects invalid, reversed, future and pre-capture dates', () => {
  expect(validateInsightRange({ start: '2026-11-16', end: '2026-11-20' }, now, opts)).toEqual({
    start: '2026-11-16',
    end: '2026-11-20',
  });
  for (const range of [
    { start: '2026-11-20', end: '2026-11-16' },
    { start: '2026-11-16', end: '2026-12-02' },
    { start: '2026-11-15', end: '2026-11-20' },
    { start: '2026-11-31', end: '2026-12-01' },
  ]) {
    expect(() => validateInsightRange(range, now, opts)).toThrow();
  }
});
it('has no hard-coded capture floor when none is configured', () => {
  expect(validateInsightRange({ start: '2026-11-01', end: '2026-11-02' }, now)).toEqual({
    start: '2026-11-01',
    end: '2026-11-02',
  });
});
it('derives anonymous equal-block comparisons without losing the middle day total', () => {
  const evidence = insightEvidence(
    [
      { day: '2026-11-16', category: 'parent_school_message', total: 2 },
      { day: '2026-11-17', category: 'parent_school_message', total: 9 },
      { day: '2026-11-18', category: 'parent_school_message', total: 5 },
    ],
    '2026-11-16',
    '2026-11-18',
  );
  expect(evidence.find((m) => m.category === 'parent_school_message')).toEqual({
    category: 'parent_school_message',
    total: 16,
    comparisonDays: 1,
    firstBlock: 2,
    lastBlock: 5,
  });
});
it('does not fabricate comparison evidence for single-day or empty ranges', () => {
  expect(
    insightEvidence([], '2026-11-16', '2026-11-16').every((m) => m.total === 0 && m.comparisonDays === 0),
  ).toBe(true);
});
