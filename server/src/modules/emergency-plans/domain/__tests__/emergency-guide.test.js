import { describe, expect, it } from 'vitest';
import { approvedPlanSchema, validateResponseGuide } from '../emergency-guide.js';

const plan =
  'If breathing is difficult, give the prescribed epinephrine 0.3 mg IM immediately. Do not wait.\n\nCall the emergency number in the approved plan. Repeat only as prescribed after 5 minutes.';
describe('approved-plan guide safety (prototype parity)', () => {
  it('requires staff confirmation of an approved plan', () => {
    const input = { studentId: 'aaaaaaaaaaaaaaaaaaaaaaaa', plan, confirmedApproved: false };
    expect(approvedPlanSchema.safeParse(input).success).toBe(false);
    expect(approvedPlanSchema.safeParse({ ...input, confirmedApproved: true }).success).toBe(true);
  });
  it('preserves all conditions, doses, negatives and timing verbatim in plan order', () => {
    const guide = validateResponseGuide(plan, {
      sections: [{ title: 'Response actions', paragraphIds: [1, 0] }],
    });
    expect(guide[0]?.quotes).toEqual(plan.split('\n\n'));
  });
  it('rejects omitted approved instructions', () => {
    expect(() =>
      validateResponseGuide(plan, { sections: [{ title: 'Response actions', paragraphIds: [0] }] }),
    ).toThrow();
  });
  it('rejects invented or duplicate source references', () => {
    for (const ids of [
      [0, 2],
      [0, 0],
    ])
      expect(() =>
        validateResponseGuide(plan, { sections: [{ title: 'Response actions', paragraphIds: ids }] }),
      ).toThrow();
  });
  it('rejects model-generated treatment text rather than displaying it', () => {
    expect(() =>
      validateResponseGuide(plan, {
        sections: [{ title: 'Response actions', paragraphIds: [0, 1], treatment: 'Give a different dose' }],
      }),
    ).toThrow();
  });
});
