// @ts-check
/**
 * Deterministic allergen conflict check, ported from the prototype (src/lib/allergy-check.ts).
 * Phase 5 extends this with a reviewed synonym dictionary and word-boundary matching; behaviour
 * here is intentionally identical to the prototype (parity gate).
 */

/** @typedef {'mild' | 'moderate' | 'severe'} Severity */
/** @typedef {{ student_id: string, allergen: string, severity: Severity }} StudentAllergy */
/** @typedef {{ id: string, name: string, ingredients: string, allergens: string[] }} MenuItemLike */

const normalize = (s) => s.trim().toLowerCase().replace(/s$/, '');

/** An allergy conflicts when it is declared on the item or appears in its ingredient text. */
export function itemConflictsWith(item, allergen) {
  const a = normalize(allergen);
  if (!a) return false;
  if (item.allergens.some((x) => normalize(x) === a)) return true;
  return item.ingredients.toLowerCase().includes(a);
}

/** @param {MenuItemLike[]} items @param {StudentAllergy[]} allergies */
export function findConflicts(items, allergies) {
  const out = [];
  for (const item of items) {
    for (const al of allergies) {
      if (itemConflictsWith(item, al.allergen)) {
        out.push({
          itemId: item.id,
          itemName: item.name,
          allergen: al.allergen,
          severity: al.severity,
          studentId: al.student_id,
        });
      }
    }
  }
  return out;
}

export const COMMON_ALLERGENS = [
  'peanut',
  'tree nut',
  'milk',
  'egg',
  'wheat',
  'soy',
  'fish',
  'shellfish',
  'sesame',
];
