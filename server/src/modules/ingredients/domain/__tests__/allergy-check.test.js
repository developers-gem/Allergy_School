import { describe, expect, it } from 'vitest';
import { findConflicts, itemConflictsWith } from '../allergy-check.js';

const bar = { id: '1', name: 'PB Bar', ingredients: 'Oats, peanut butter', allergens: ['peanut'] };
const salad = { id: '2', name: 'Salad', ingredients: 'Lettuce, Walnuts', allergens: [] };

describe('allergy check (prototype parity)', () => {
  it('flags declared allergens regardless of plural/case', () =>
    expect(itemConflictsWith(bar, 'Peanuts')).toBe(true));
  it('flags allergens found only in ingredient text', () =>
    expect(itemConflictsWith(salad, 'walnut')).toBe(true));
  it('does not flag unrelated items', () => expect(itemConflictsWith(salad, 'egg')).toBe(false));
  it('returns one conflict per item/allergy pair', () => {
    const c = findConflicts([bar, salad], [{ student_id: 's', allergen: 'peanut', severity: 'severe' }]);
    expect(c).toHaveLength(1);
    expect(c[0]?.itemName).toBe('PB Bar');
  });
});
