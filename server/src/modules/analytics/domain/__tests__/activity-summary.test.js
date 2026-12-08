import { describe, expect, it } from 'vitest';
import { activityRowSchema, activityWindow, summarizeActivity } from '../activity-summary.js';

describe('privacy-safe admin activity (prototype parity)', () => {
  it('counts the four requested activities, combining menu and label checks', () => {
    const { totals } = summarizeActivity(
      [
        { day: '2026-11-16', category: 'student_record', total: 3 },
        { day: '2026-11-16', category: 'cafeteria_menu', total: 2 },
        { day: '2026-11-16', category: 'cafeteria_label', total: 4 },
        { day: '2026-11-16', category: 'staff_training', total: 5 },
        { day: '2026-11-16', category: 'message', total: 7 },
      ],
      '2026-11-16',
      '2026-11-16',
    );
    expect(totals.student_record).toBe(3);
    expect(totals.cafeteria_menu + totals.cafeteria_label).toBe(6);
    expect(totals.staff_training).toBe(5);
    expect(totals.message).toBe(7);
  });
  it('includes empty days and excludes counts outside the selected range', () => {
    const summary = summarizeActivity(
      [{ day: '2026-11-14', category: 'message', total: 9 }],
      '2026-11-15',
      '2026-11-16',
    );
    expect(summary.daily).toHaveLength(2);
    expect(summary.totals.message).toBe(0);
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
        category: 'message',
        total: 1,
        student_name: 'Private',
        body: 'Private',
      }),
    ).toEqual({ day: '2026-11-16', category: 'message', total: 1 });
  });
});
