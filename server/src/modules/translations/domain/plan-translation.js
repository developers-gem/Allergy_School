// @ts-check
import { z } from 'zod';
import { LANGUAGES } from '@allergy-school/shared';
import { approvedPlanSchema, planParagraphs } from '../../emergency-plans/domain/emergency-guide.js';

export const familyLanguages = LANGUAGES.filter((l) => l.code !== 'en');
export const translationInputSchema = approvedPlanSchema.extend({
  language: z
    .string()
    .refine((code) => familyLanguages.some((l) => l.code === code), 'Choose a preferred language.'),
});
export const translationOutputSchema = z
  .object({
    paragraphs: z
      .array(
        z.object({ id: z.number().int().nonnegative(), text: z.string().trim().min(1).max(24000) }).strict(),
      )
      .min(1),
    reviewNotes: z.array(z.string().max(1000)).max(20),
    familyReviewNotice: z.string().trim().min(1).max(2000),
  })
  .strict();

// eslint-disable-next-line security/detect-unsafe-regex -- linear: each repetition starts with a delimiter the previous class cannot match
const numbers = (text) => (text.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g) ?? []).sort();

/** One-to-one paragraph coverage and exact numeric fidelity (doses, timing, phone numbers). */
export function validatePlanTranslation(plan, candidate) {
  const result = translationOutputSchema.parse(candidate);
  const source = planParagraphs(plan);
  if (
    result.paragraphs.length !== source.length ||
    new Set(result.paragraphs.map((p) => p.id)).size !== source.length
  )
    throw new Error('Incomplete translation.');
  for (const p of result.paragraphs) {
    const original = source[p.id];
    if (!original || JSON.stringify(numbers(original.text)) !== JSON.stringify(numbers(p.text)))
      throw new Error('Numbers changed in translation.');
  }
  return { ...result, paragraphs: [...result.paragraphs].sort((a, b) => a.id - b.id) };
}

export function translationReviewDocument(plan, result, language) {
  const source = planParagraphs(plan);
  return [
    'Allergy School — Family review draft',
    `Preferred language: ${language}`,
    'AI-generated translation. Not an approved replacement. A qualified bilingual reviewer must check medical meaning, conditions, doses, routes, timing and contact details against the original before reliance. Do not wait for AI during an emergency.',
    result.familyReviewNotice,
    ...result.paragraphs.map((p) => `Original:\n${source[p.id]?.text ?? ''}\n\nTranslation:\n${p.text}`),
    'Review notes:',
    ...result.reviewNotes,
    'Family comments: ____________________',
    'Reviewer / date: ____________________',
  ].join('\n\n');
}
