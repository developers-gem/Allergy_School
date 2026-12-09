// @ts-check
import { z } from 'zod';
import { LANGUAGES } from '@allergy-school/shared';
import { planParagraphs } from '../../emergency-plans/domain/emergency-guide.js';

export const questionLanguages = LANGUAGES;
export const questionSchema = z
  .object({
    studentId: z.string().regex(/^[a-fA-F0-9]{24}$/),
    language: z.string().refine((c) => questionLanguages.some((l) => l.code === c)),
    question: z.string().trim().min(1).max(2000),
  })
  .strict();
export const answerDraftSchema = z
  .object({
    answer: z.string().trim().min(1).max(12000),
    sourceIds: z.array(z.number().int().nonnegative()).max(100),
    notInPlan: z.boolean(),
    reviewNotes: z.string().max(3000),
  })
  .strict();

/** Grounded answers must cite real, unique plan paragraphs unless explicitly marked "not in plan". */
export function validateAnswerDraft(plan, value) {
  const draft = answerDraftSchema.parse(value);
  const source = planParagraphs(plan);
  if (!draft.notInPlan && !draft.sourceIds.length) throw new Error('Answer needs plan evidence.');
  if (draft.sourceIds.some((id) => !source[id]) || new Set(draft.sourceIds).size !== draft.sourceIds.length)
    throw new Error('Invalid plan evidence.');
  return { ...draft, citations: draft.sourceIds.map((id) => ({ id, text: source[id]?.text ?? '' })) };
}
