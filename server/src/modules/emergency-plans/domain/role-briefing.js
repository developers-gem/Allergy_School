// @ts-check
import { z } from 'zod';
import { approvedPlanSchema, planParagraphs } from './emergency-guide.js';

export const briefingRoles = /** @type {const} */ ([
  'Classroom teacher',
  'Cafeteria staff',
  'School nurse',
  'Office staff',
  'Transport staff',
  'Substitute teacher',
  'Coach / activity staff',
]);
export const briefingFocus = /** @type {const} */ ([
  'Direct role responsibility',
  'Shared response awareness',
  'Supporting plan context',
  'Role assignment unclear',
]);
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
  const source = planParagraphs(plan);
  const ids = selection.paragraphs.map((p) => p.id);
  if (ids.length !== source.length || new Set(ids).size !== source.length || ids.some((id) => !source[id])) {
    throw new Error('The briefing omitted, repeated or invented plan content.');
  }
  return source.map((paragraph) => {
    const selected = selection.paragraphs.find((p) => p.id === paragraph.id);
    if (!selected) throw new Error('Missing plan paragraph.');
    return { ...paragraph, focus: selected.focus };
  });
}
