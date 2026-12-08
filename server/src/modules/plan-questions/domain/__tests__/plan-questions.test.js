import { expect, it } from 'vitest';
import { questionSchema, validateAnswerDraft } from '../plan-questions.js';

it('accepts preferred-language questions linked to a student', () => {
  expect(
    questionSchema.safeParse({
      studentId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      language: 'ar',
      question: 'أين توجد الأدوية؟',
    }).success,
  ).toBe(true);
  expect(questionSchema.safeParse({ studentId: 'invalid', language: 'unknown', question: '' }).success).toBe(
    false,
  );
});
it('requires source evidence for a plan-grounded answer', () => {
  expect(() =>
    validateAnswerDraft('Medication is in the nurse office.', {
      answer: 'In the nurse office.',
      sourceIds: [],
      notInPlan: false,
      reviewNotes: '',
    }),
  ).toThrow();
});
it('rejects invented citations and returns original evidence verbatim', () => {
  const draft = { answer: 'In the nurse office.', sourceIds: [0], notInPlan: false, reviewNotes: '' };
  expect(validateAnswerDraft('Medication is in the nurse office.', draft).citations).toEqual([
    { id: 0, text: 'Medication is in the nurse office.' },
  ]);
  expect(() =>
    validateAnswerDraft('Medication is in the nurse office.', { ...draft, sourceIds: [7] }),
  ).toThrow();
});
it('permits explicit gaps without fabricated plan evidence', () => {
  expect(
    validateAnswerDraft('Medication is in the nurse office.', {
      answer: 'The plan does not specify this. Ask school staff.',
      sourceIds: [],
      notInPlan: true,
      reviewNotes: 'Needs clarification.',
    }).notInPlan,
  ).toBe(true);
});
