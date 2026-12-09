// @ts-check
import { z } from 'zod';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
export const guideSections = /** @type {const} */ ([
  'Warning signs',
  'Response actions',
  'Medication instructions',
  'Medication location',
  'Other plan details',
]);

/**
 * Prototype input shape (plan text supplied by the client + approval attestation). Phase 7 replaces
 * `plan` with a server-loaded approved EmergencyPlanVersion; the attestation remains as a UI step.
 */
export const approvedPlanSchema = z.object({
  studentId: objectId,
  plan: z
    .string()
    .trim()
    .min(1, 'Provide the approved plan.')
    .max(12000, 'Keep the plan under 12,000 characters.'),
  confirmedApproved: z.literal(true),
});

/** Whole paragraphs remain indivisible: conditions, doses and timing cannot be shortened away. */
export function planParagraphs(plan) {
  return plan
    .trim()
    .split(/\n\s*\n/)
    .map((text, id) => ({ id, text: text.trim() }))
    .filter((p) => p.text);
}

export const guideSelectionSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            title: z.enum(guideSections),
            paragraphIds: z.array(z.number().int().nonnegative()).min(1),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict();

/**
 * Validate a model's paragraph classification and render the ORIGINAL plan text in source order.
 * @returns {{ title: typeof guideSections[number], quotes: string[] }[]}
 */
export function validateResponseGuide(plan, candidate) {
  const selection = guideSelectionSchema.parse(candidate);
  const paragraphs = planParagraphs(plan);
  const ids = selection.sections.flatMap((section) => section.paragraphIds);
  if (
    ids.length !== paragraphs.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !paragraphs[id])
  ) {
    throw new Error('The guide omitted, repeated or invented plan content.');
  }
  if (new Set(selection.sections.map((s) => s.title)).size !== selection.sections.length)
    throw new Error('Repeated guide section.');
  /** @type {{ title: typeof guideSections[number], quotes: string[] }[]} */
  const groups = [];
  for (const paragraph of paragraphs) {
    const section = selection.sections.find((s) => s.paragraphIds.includes(paragraph.id));
    if (!section) throw new Error('Missing plan content.');
    const last = groups.at(-1);
    if (last?.title === section.title) last.quotes.push(paragraph.text);
    else groups.push({ title: section.title, quotes: [paragraph.text] });
  }
  return groups;
}
