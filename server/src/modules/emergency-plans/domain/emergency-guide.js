// @ts-check
import { z } from 'zod';
import { GUIDE_SECTIONS } from '@allergy-school/shared';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
export const guideSections = /** @type {[string, ...string[]]} */ (GUIDE_SECTIONS);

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
 * @returns {{ title: string, quotes: string[] }[]}
 */
export function validateResponseGuide(plan, candidate) {
  const selection = guideSelectionSchema.parse(candidate);
  return groupGuide(planParagraphs(plan), selection.sections);
}

/**
 * Stored-plan variant: paragraphs are addressed by their stable pid. Same rules: every paragraph
 * exactly once, nothing invented, each section once; the guide shows the ORIGINAL text in plan order.
 * @param {{ id: string, text: string }[]} paragraphs
 * @param {unknown} candidate `{ sections: [{ title, paragraphIds: string[] }] }`
 */
export function validateGuideByPid(paragraphs, candidate) {
  const selection = guidePidSelectionSchema.parse(candidate);
  return groupGuide(paragraphs, selection.sections);
}

export const guidePidSelectionSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            title: z.enum(guideSections),
            paragraphIds: z.array(z.string().min(1).max(40)).min(1),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict();

/**
 * @template {string|number} T
 * @param {{ id: T, text: string }[]} paragraphs
 * @param {{ title: string, paragraphIds: T[] }[]} sections
 * @returns {{ title: string, quotes: string[], ids: T[] }[]}
 */
function groupGuide(paragraphs, sections) {
  const known = new Set(paragraphs.map((p) => p.id));
  const ids = sections.flatMap((section) => section.paragraphIds);
  if (
    ids.length !== paragraphs.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !known.has(id))
  ) {
    throw new Error('The guide omitted, repeated or invented plan content.');
  }
  if (new Set(sections.map((s) => s.title)).size !== sections.length)
    throw new Error('Repeated guide section.');
  /** @type {{ title: string, quotes: string[], ids: T[] }[]} */
  const groups = [];
  for (const paragraph of paragraphs) {
    const section = sections.find((s) => s.paragraphIds.includes(paragraph.id));
    if (!section) throw new Error('Missing plan content.');
    const last = groups.at(-1);
    if (last?.title === section.title) {
      last.quotes.push(paragraph.text);
      last.ids.push(paragraph.id);
    } else groups.push({ title: section.title, quotes: [paragraph.text], ids: [paragraph.id] });
  }
  return groups;
}
