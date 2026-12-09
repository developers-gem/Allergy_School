import { describe, expect, it } from 'vitest';
import { diffCounts, diffPlanContent } from '../plan-diff.js';

const v = (sections) => ({ sections });

describe('diffPlanContent', () => {
  it('matches paragraphs by id, not position', () => {
    const before = v([
      {
        key: 'warning_signs',
        title: 'Signs',
        paragraphs: [
          { pid: 'p_aaaaaaaa', text: 'Hives' },
          { pid: 'p_bbbbbbbb', text: 'Cough' },
        ],
      },
    ]);
    const after = v([
      {
        key: 'warning_signs',
        title: 'Signs',
        paragraphs: [
          { pid: 'p_cccccccc', text: 'Wheeze' },
          { pid: 'p_aaaaaaaa', text: 'Hives or swelling' },
        ],
      },
    ]);
    const d = diffPlanContent(before, after);
    expect(d[0].rows).toEqual([
      { pid: 'p_cccccccc', kind: 'added', after: 'Wheeze' },
      { pid: 'p_aaaaaaaa', kind: 'changed', before: 'Hives', after: 'Hives or swelling' },
      { pid: 'p_bbbbbbbb', kind: 'removed', before: 'Cough' },
    ]);
    expect(diffCounts(d)).toEqual({ added: 1, changed: 1, removed: 1 });
  });
  it('handles added and removed sections and title changes', () => {
    const before = v([
      { key: 'warning_signs', title: 'Signs', paragraphs: [{ pid: 'p_aaaaaaaa', text: 'A' }] },
      { key: 'other', title: 'Other', paragraphs: [{ pid: 'p_dddddddd', text: 'D' }] },
    ]);
    const after = v([
      { key: 'warning_signs', title: 'Warning signs', paragraphs: [{ pid: 'p_aaaaaaaa', text: 'A' }] },
      { key: 'contacts', title: 'Contacts', paragraphs: [{ pid: 'p_eeeeeeee', text: 'E' }] },
    ]);
    const d = diffPlanContent(before, after);
    expect(d.map((s) => [s.key, s.titleChanged])).toEqual([
      ['warning_signs', true],
      ['contacts', false],
      ['other', false],
    ]);
    expect(d[1].rows[0].kind).toBe('added');
    expect(d[2].rows[0].kind).toBe('removed');
    expect(diffCounts(d)).toEqual({ same: 1, added: 1, removed: 1 });
  });
  it('treats a missing previous version as all added', () => {
    const d = diffPlanContent(
      null,
      v([{ key: 'other', title: 'O', paragraphs: [{ pid: 'p_ffffffff', text: 'F' }] }]),
    );
    expect(d[0].rows[0].kind).toBe('added');
  });
});
