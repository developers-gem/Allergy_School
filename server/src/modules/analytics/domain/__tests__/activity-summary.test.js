import { describe, expect, it } from 'vitest';
import { activityRowSchema, activityWindow, summarizeActivity } from '../activity-summary.js';

describe('privacy-safe admin activity (prototype parity)', () => {
  it('counts the four requested activities, combining menu and label checks', () => {
    const { totals } = summarizeActivity(
      [
        { day: '2026-11-16', category: 'student_record_update', total: 3 },
        { day: '2026-11-16', category: 'ingredient_list_submission', total: 2 },
        { day: '2026-11-16', category: 'label_photo_review', total: 4 },
        { day: '2026-11-16', category: 'training_completion', total: 5 },
        { day: '2026-11-16', category: 'parent_school_message', total: 7 },
      ],
      '2026-11-16',
      '2026-11-16',
    );
    expect(totals.student_record_update).toBe(3);
    expect(totals.ingredient_list_submission + totals.label_photo_review).toBe(6);
    expect(totals.training_completion).toBe(5);
    expect(totals.parent_school_message).toBe(7);
  });
  it('includes empty days and excludes counts outside the selected range', () => {
    const summary = summarizeActivity(
      [{ day: '2026-11-14', category: 'parent_school_message', total: 9 }],
      '2026-11-15',
      '2026-11-16',
    );
    expect(summary.daily).toHaveLength(2);
    expect(summary.totals.parent_school_message).toBe(0);
  });
  it('uses inclusive UTC date boundaries', () => {
    expect(activityWindow(7, new Date('2026-11-16T01:00:00Z'))).toEqual({
      start: '2026-11-10',
      end: '2026-11-16',
    });
  });
  it('returns category counts without personal properties', () => {
    expect(
      activityRowSchema.parse({
        day: '2026-11-16',
        category: 'parent_school_message',
        total: 1,
        student_name: 'Private',
        body: 'Private',
      }),
    ).toEqual({ day: '2026-11-16', category: 'parent_school_message', total: 1 });
  });
});

describe('school time zone windows', () => {
  it('ends on the school-local date, not the UTC date', () => {
    // 01:00 UTC on 16 Nov is still 15 Nov in Los Angeles.
    expect(activityWindow(7, new Date('2026-11-16T01:00:00Z'), 'America/Los_Angeles')).toEqual({
      start: '2026-11-09',
      end: '2026-11-15',
    });
  });
});
