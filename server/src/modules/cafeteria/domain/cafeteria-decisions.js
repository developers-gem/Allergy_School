// @ts-check
/**
 * Prototype assessment options (3), ported unchanged for parity. Phase 5 replaces these with the five
 * decisions required by the brief (safe per reviewed information, potential allergen, further
 * verification, unable to determine, escalated to nurse).
 */
export const assessmentOptions = /** @type {const} */ ([
  { value: 'potential_allergen', label: 'Potential allergen concern' },
  { value: 'no_match_identified', label: 'No match identified after review' },
  { value: 'needs_further_review', label: 'Needs further review' },
]);
export function assessmentLabel(value) {
  return assessmentOptions.find((option) => option.value === value)?.label ?? value;
}
