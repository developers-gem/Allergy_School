import { describe, expect, it } from 'vitest';
import { ingredientReviewInputSchema, labelMatches, validateLabelFile } from '../label-review.js';

const label = {
  productName: 'Snack',
  ingredients: 'Oats, whey',
  allergenStatement: 'May contain peanuts',
  warnings: [],
  readable: true,
  possibleAllergens: [{ allergen: 'milk', evidence: 'Whey is milk-derived', kind: 'ingredient' }],
};
describe('label staff review (prototype parity)', () => {
  it('accepts an ingredient list or a label photo path, but not both', () => {
    expect(
      ingredientReviewInputSchema.parse({ ingredients: '  Oats, whey. May contain peanuts.  ' }),
    ).toEqual({ ingredients: 'Oats, whey. May contain peanuts.' });
    expect(ingredientReviewInputSchema.safeParse({ path: 'abc-def/abc-def.jpg' }).success).toBe(true);
    expect(
      ingredientReviewInputSchema.safeParse({ ingredients: 'whey', path: 'abc-def/abc-def.jpg' }).success,
    ).toBe(false);
  });
  it('rejects empty ingredient lists and lists exceeding 12000 characters', () => {
    expect(ingredientReviewInputSchema.safeParse({ ingredients: '  ' }).success).toBe(false);
    expect(ingredientReviewInputSchema.safeParse({ ingredients: 'a'.repeat(12000) }).success).toBe(true);
    expect(ingredientReviewInputSchema.safeParse({ ingredients: 'a'.repeat(12001) }).success).toBe(false);
  });
  it('maps model-extracted ingredient matches to student allergy records', () => {
    expect(labelMatches(label, [{ student_id: 'child-1', allergen: 'milk', severity: 'severe' }])).toEqual([
      {
        student_id: 'child-1',
        allergen: 'milk',
        severity: 'severe',
        evidence: 'Whey is milk-derived',
        kind: 'ingredient',
      },
    ]);
  });
  it('flags precautionary label text even when the model omits it', () => {
    expect(
      labelMatches(label, [{ student_id: 'child-2', allergen: 'peanut', severity: 'moderate' }])[0]
        ?.student_id,
    ).toBe('child-2');
  });
  it('does not invent students or allergy records from model suggestions', () => {
    expect(labelMatches(label, [{ student_id: 'child-3', allergen: 'egg', severity: 'mild' }])).toEqual([]);
  });
  it('accepts label images and rejects other files or oversized uploads', () => {
    expect(validateLabelFile({ type: 'image/png', size: 1024 })).toBeNull();
    expect(validateLabelFile({ type: 'text/html', size: 1024 })).not.toBeNull();
    expect(validateLabelFile({ type: 'image/png', size: 6 * 1024 * 1024 })).not.toBeNull();
  });
});
