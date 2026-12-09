// @ts-check
import { z } from 'zod';
import { BRIEFING_FOCUS, BRIEFING_ROLES } from '@allergy-school/shared';
import { approvedPlanSchema, planParagraphs } from './emergency-guide.js';

export const briefingRoles = /** @type {[string, ...string[]]} */ (BRIEFING_ROLES);
export const briefingFocus = /** @type {[string, ...string[]]} */ (BRIEFING_FOCUS);
export const roleBriefingInputSchema = approvedPlanSchema
  .extend({ staffRole: z.enum(briefingRoles), confirmedNurse: z.literal(true) })
  .strict();
export const roleBriefingSelectionSchema = z
  .object({
    paragraphs: z
      .array(z.object({ id: z.number().int().nonnegative(), focus: z.enum(briefingFocus) }).strict())
      .min(1)
      .max(1000),
  })
  .strict();

/** The model labels relevance, never rewrites treatment or creates staff authority. */
export function validateRoleBriefing(plan, candidate) {
  const selection = roleBriefingSelectionSchema.parse(candidate);
  return labelParagraphs(planParagraphs(plan), selection.paragraphs);
}

export const roleBriefingPidSelectionSchema = z
  .object({
    paragraphs: z
      .array(z.object({ id: z.string().min(1).max(40), focus: z.enum(briefingFocus) }).strict())
      .min(1)
      .max(1000),
  })
  .strict();

/**
 * Stored-plan variant addressed by pid: every paragraph labelled exactly once, nothing invented; the
 * briefing keeps the ORIGINAL text in plan order.
 * @param {{ id: string, text: string }[]} paragraphs
 */
export function validateRoleBriefingByPid(paragraphs, candidate) {
  const selection = roleBriefingPidSelectionSchema.parse(candidate);
  return labelParagraphs(paragraphs, selection.paragraphs);
}

/**
 * @template {string|number} T
 * @param {{ id: T, text: string }[]} source
 * @param {{ id: T, focus: string }[]} labels
 */
function labelParagraphs(source, labels) {
  const known = new Set(source.map((p) => p.id));
  const ids = labels.map((p) => p.id);
  if (
    ids.length !== source.length ||
    new Set(ids).size !== source.length ||
    ids.some((id) => !known.has(id))
  ) {
    throw new Error('The briefing omitted, repeated or invented plan content.');
  }
  return source.map((paragraph) => {
    const selected = labels.find((p) => p.id === paragraph.id);
    if (!selected) throw new Error('Missing plan paragraph.');
    return { ...paragraph, focus: selected.focus };
  });
}
