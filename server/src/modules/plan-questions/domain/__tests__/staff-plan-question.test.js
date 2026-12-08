import { describe, expect, it } from 'vitest';
import { staffPlanQuestionSchema, validateStaffPlanExplanation } from '../staff-plan-question.js';

const input = {
  studentId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  plan: 'If symptoms occur, notify the nurse.\n\nNurse: follow the approved 0.3 mg instructions.',
  question: 'Who should I notify?',
  confirmedApproved: true,
  confirmedNurse: true,
};
const answer = {
  answer: 'Notify the nurse if symptoms occur.',
  sourceIds: [0],
  notInPlan: false,
  reviewNotes: 'Check conditions.',
};
describe('nurse-prepared staff explanations (prototype parity)', () => {
  it('requires both approval and nurse confirmation', () => {
    expect(staffPlanQuestionSchema.safeParse(input).success).toBe(true);
    expect(staffPlanQuestionSchema.safeParse({ ...input, confirmedApproved: false }).success).toBe(false);
    expect(staffPlanQuestionSchema.safeParse({ ...input, confirmedNurse: false }).success).toBe(false);
  });
  it('requires a plan and question', () => {
    expect(staffPlanQuestionSchema.safeParse({ ...input, plan: ' ' }).success).toBe(false);
    expect(staffPlanQuestionSchema.safeParse({ ...input, question: ' ' }).success).toBe(false);
  });
  it('returns exact cited approved-plan text', () => {
    expect(validateStaffPlanExplanation(input.plan, { ...answer, sourceIds: [1] }).citations).toEqual([
      { id: 1, text: 'Nurse: follow the approved 0.3 mg instructions.' },
    ]);
  });
  it('rejects invented, repeated or missing grounding', () => {
    for (const sourceIds of [[2], [0, 0], []])
      expect(() => validateStaffPlanExplanation(input.plan, { ...answer, sourceIds })).toThrow();
  });
  it('allows an explicit unanswerable question without inventing citations', () => {
    expect(
      validateStaffPlanExplanation(input.plan, { ...answer, sourceIds: [], notInPlan: true }).notInPlan,
    ).toBe(true);
  });
});
