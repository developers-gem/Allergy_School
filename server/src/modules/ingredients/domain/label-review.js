// @ts-check
import { z } from 'zod';
import { itemConflictsWith } from './allergy-check.js';

export const LABEL_MAX_BYTES = 5 * 1024 * 1024;
export const LABEL_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const ingredientReviewInputSchema = z.union([
  z
    .object({
      path: z
        .string()
        .max(300)
        .regex(/^[a-f0-9-]+\/[a-f0-9-]+\.(jpg|png|webp)$/),
    })
    .strict(),
  z.object({ ingredients: z.string().trim().min(1).max(12000) }).strict(),
]);
export const labelExtractionSchema = z.object({
  productName: z.string().max(200),
  ingredients: z.string().max(12000),
  allergenStatement: z.string().max(4000),
  warnings: z.array(z.string().max(1000)).max(30),
  readable: z.boolean(),
  possibleAllergens: z
    .array(
      z.object({
        allergen: z.string().max(200),
        evidence: z.string().max(1000),
        kind: z.enum(['ingredient', 'contains', 'cross_contact', 'uncertain']),
      }),
    )
    .max(100),
});

/** @param {{ size: number, type: string }} file */
export function validateLabelFile(file) {
  if (!LABEL_MIME_TYPES.includes(file.type)) return 'Choose a JPG, PNG, or WebP ingredient label.';
  if (!file.size || file.size > LABEL_MAX_BYTES) return 'Choose a label image smaller than 5 MB.';
  return null;
}

/**
 * Candidates never certify safety; AI suggestions are mapped only to actual allergy records.
 * @param {z.infer<typeof labelExtractionSchema>} extraction
 * @param {import('./allergy-check.js').StudentAllergy[]} allergies
 */
export function labelMatches(extraction, allergies) {
  return allergies.flatMap((allergy) => {
    const suggestions = extraction.possibleAllergens.filter(
      (p) => p.allergen.trim().toLowerCase() === allergy.allergen.trim().toLowerCase(),
    );
    const direct = itemConflictsWith(
      {
        id: 'label',
        name: extraction.productName,
        ingredients: `${extraction.ingredients}\n${extraction.allergenStatement}`,
        allergens: [],
      },
      allergy.allergen,
    );
    if (!direct && !suggestions.length) return [];
    return [
      {
        ...allergy,
        evidence: suggestions.map((s) => s.evidence).join('; ') || `Label text mentions ${allergy.allergen}.`,
        kind: suggestions[0]?.kind ?? 'ingredient',
      },
    ];
  });
}
