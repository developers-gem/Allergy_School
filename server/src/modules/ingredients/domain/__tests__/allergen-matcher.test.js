import { describe, expect, it } from 'vitest';
import { entryFor, matchAllergen, matchRecords } from '../allergen-matcher.js';

const m = (ingredientsText, label, extra = {}) => matchAllergen({ ingredientsText, ...extra }, label);

describe('allergen matcher: synonyms', () => {
  it.each([
    ['Water, sugar, whey powder, salt', 'Milk', 'whey', 'synonym'],
    ['Sodium caseinate, cocoa', 'Milk', 'sodium caseinate', 'synonym'],
    ['Flour, butter, sugar', 'Milk', 'butter', 'synonym'],
    ['Rice, ALMONDS (12%), honey', 'Tree nuts', 'almonds', 'synonym'],
    ['Chocolate, marzipan', 'Tree nuts', 'marzipan', 'synonym'],
    ['Oats, arachis oil', 'Peanut', 'arachis oil', 'synonym'],
    ['Pasta (durum semolina), tomato', 'Wheat', 'durum', 'synonym'],
    ['Dressing (tahini, lemon)', 'Sesame', 'tahini', 'synonym'],
    ['Sauce: worcestershire sauce, vinegar', 'Fish', 'worcestershire sauce', 'synonym'],
    ['Mayonnaise, mustard', 'Egg', 'mayonnaise', 'synonym'],
    ['Stir fry with edamame', 'Soy', 'edamame', 'synonym'],
    ['Peanuts, salt', 'Peanut', 'peanuts', 'ingredient'],
    ['Kiwi slices, apple', 'Kiwi', 'kiwi', 'ingredient'],
  ])('%s → %s via %s', (text, label, term, kind) => {
    expect(m(text, label)).toMatchObject({ term, kind });
  });
});

describe('allergen matcher: false friends are not matches', () => {
  it.each([
    ['Spices (nutmeg, cinnamon)', 'Tree nuts'],
    ['Buckwheat noodles', 'Wheat'],
    ['Dark chocolate (cocoa butter, sugar)', 'Milk'],
    ['Oat milk, coconut milk', 'Milk'],
    ['Roasted eggplant', 'Egg'],
    ['Butternut squash soup', 'Milk'],
    ['Cream of tartar, baking soda', 'Milk'],
    ['Rice flour, corn flour', 'Wheat'],
    ['Water chestnuts, soy sauce', 'Tree nuts'],
  ])('%s is not %s', (text, label) => {
    expect(m(text, label)).toBeNull();
  });
});

describe('allergen matcher: statements and uncertainty (no false negatives)', () => {
  it('reads contains and may-contain statements', () => {
    expect(m('Oats, sugar. Contains: milk, soy.', 'Soy')).toMatchObject({ kind: 'contains' });
    expect(m('Oats, sugar.', 'Peanut', { allergenStatement: 'May contain peanuts.' })).toMatchObject({
      kind: 'cross_contact',
      term: 'peanuts',
    });
    expect(m('Biscuit. Made in a factory that also handles sesame.', 'Sesame')).toMatchObject({
      kind: 'cross_contact',
    });
    expect(m('Bar. May contain nuts.', 'Tree nuts')).toMatchObject({ kind: 'cross_contact', term: 'nuts' });
  });
  it('flags ambiguous ingredients as uncertain instead of passing them', () => {
    expect(m('Flour, water, yeast', 'Wheat')).toMatchObject({ kind: 'uncertain', term: 'flour' });
    expect(m('Chocolate, lecithin', 'Soy')).toMatchObject({ kind: 'uncertain', term: 'lecithin' });
    expect(m('Mixed nuts, raisins', 'Tree nuts')).toMatchObject({ kind: 'uncertain' });
  });
  it('treats declared allergens on the menu item as contains', () => {
    expect(m('', 'Peanut', { declaredAllergens: ['Peanuts'] })).toMatchObject({ kind: 'contains' });
  });
  it('matches across hyphens, case and line breaks', () => {
    expect(m('PEANUT\nBUTTER', 'Peanut')).not.toBeNull();
    expect(m('egg-white powder', 'Egg')).not.toBeNull();
  });
  it('maps record labels to dictionary entries', () => {
    expect(entryFor('Tree nuts').key).toBe('tree_nuts');
    expect(entryFor('Peanuts').key).toBe('peanut');
    expect(entryFor('Dairy').key).toBe('milk');
    expect(entryFor('Kiwi').known).toBe(false);
  });
});

describe('matchRecords', () => {
  const records = [
    { id: 'a', allergenLabel: 'Peanut' },
    { id: 'b', allergenLabel: 'Milk' },
    { id: 'c', allergenLabel: 'Sesame' },
  ];
  it('combines deterministic matches with AI suggestions, which can only add concern', () => {
    const out = matchRecords({ ingredientsText: 'Peanuts, rice' }, records, [
      { allergen: 'Peanut', evidence: 'peanuts', kind: 'ingredient' },
      { allergen: 'Sesame', evidence: 'looks like seeds', kind: 'uncertain' },
    ]);
    expect(out.map((r) => [r.id, r.match.kind, r.match.source])).toEqual([
      ['a', 'ingredient', 'both'],
      ['c', 'uncertain', 'ai'],
    ]);
  });
  it('keeps a deterministic match even if the AI missed it', () => {
    const out = matchRecords({ ingredientsText: 'whey' }, records, []);
    expect(out.map((r) => [r.id, r.match.source])).toEqual([['b', 'deterministic']]);
  });
});
