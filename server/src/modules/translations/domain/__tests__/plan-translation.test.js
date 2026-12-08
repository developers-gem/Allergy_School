import { expect, it } from 'vitest';
import {
  translationInputSchema,
  translationReviewDocument,
  validatePlanTranslation,
} from '../plan-translation.js';

const plan = 'Give prescribed 0.3 mg IM only if directed.\n\nRepeat after 5 minutes only as prescribed.';
const output = {
  paragraphs: [
    { id: 0, text: 'Administrar 0.3 mg IM solo según indicación.' },
    { id: 1, text: 'Repetir después de 5 minutos solo según prescripción.' },
  ],
  reviewNotes: [],
  familyReviewNotice: 'Borrador para revisión familiar.',
};
it('requires an approved plan and a supported family language', () => {
  const input = { studentId: 'aaaaaaaaaaaaaaaaaaaaaaaa', plan, language: 'es', confirmedApproved: true };
  expect(translationInputSchema.safeParse(input).success).toBe(true);
  expect(translationInputSchema.safeParse({ ...input, confirmedApproved: false }).success).toBe(false);
  expect(translationInputSchema.safeParse({ ...input, language: 'unknown' }).success).toBe(false);
});
it('preserves paragraph coverage and source order', () => {
  expect(
    validatePlanTranslation(plan, { ...output, paragraphs: [...output.paragraphs].reverse() }).paragraphs,
  ).toEqual(output.paragraphs);
});
it('rejects omitted, duplicated and invented paragraphs', () => {
  for (const paragraphs of [
    [output.paragraphs[0]],
    [output.paragraphs[0], output.paragraphs[0]],
    [{ id: 5, text: '0.3' }, output.paragraphs[1]],
  ]) {
    expect(() => validatePlanTranslation(plan, { ...output, paragraphs })).toThrow();
  }
});
it('rejects changed doses and timing', () => {
  expect(() =>
    validatePlanTranslation(plan, {
      ...output,
      paragraphs: [{ id: 0, text: 'Administrar 0.5 mg IM.' }, output.paragraphs[1]],
    }),
  ).toThrow();
  expect(() =>
    validatePlanTranslation(plan, {
      ...output,
      paragraphs: [output.paragraphs[0], { id: 1, text: 'Repetir después de 10 minutos.' }],
    }),
  ).toThrow();
});
it('keeps both original and translated instructions in the family-review document', () => {
  const text = translationReviewDocument(plan, validatePlanTranslation(plan, output), 'Spanish');
  expect(text).toContain('Give prescribed 0.3 mg IM only if directed.');
  expect(text).toContain('Administrar 0.3 mg IM solo según indicación.');
});
