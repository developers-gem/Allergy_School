// @ts-check
/**
 * Prototype assessment options (3), kept unchanged as the Phase 2 parity record. The live workflow
 * uses the five outcomes in `CAFETERIA_DECISIONS` (@allergy-school/shared). The brief's "safe per
 * reviewed information" became `no_allergen_identified`, because the product never says "safe".
 */
export const assessmentOptions = /** @type {const} */ ([
  { value: 'potential_allergen', label: 'Potential allergen concern' },
  { value: 'no_match_identified', label: 'No match identified after review' },
  { value: 'needs_further_review', label: 'Needs further review' },
]);
export function assessmentLabel(value) {
  return assessmentOptions.find((option) => option.value === value)?.label ?? value;
}
