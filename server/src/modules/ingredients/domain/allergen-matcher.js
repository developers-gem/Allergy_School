// @ts-check
import { allergenKey } from '@allergy-school/shared';
/**
 * Deterministic allergen matcher with a reviewed synonym dictionary. This — not any AI model —
 * decides which allergens match. It uses whole-word matching (so "nutmeg" is not a nut and
 * "buckwheat" is not wheat), suppresses known false friends ("cocoa butter", "oat milk"), and
 * reads "contains" and "may contain" statements separately. When in doubt it reports an
 * `uncertain` match rather than nothing: the goal is never to miss an allergen.
 *
 * The dictionary is reference data for review support, not medical advice; schools should have a
 * clinician review it before relying on it.
 */

/**
 * @typedef {{ terms: string[], uncertain?: string[], exclude?: string[] }} DictEntry
 * Keys are allergen keys as produced by `allergenKey()` ("Tree nuts" → "tree_nuts").
 * @type {Record<string, DictEntry>}
 */
export const SYNONYMS = {
  peanut: {
    terms: [
      'peanut',
      'peanuts',
      'groundnut',
      'groundnuts',
      'arachis',
      'arachis oil',
      'monkey nut',
      'monkey nuts',
      'beer nuts',
      'mandelonas',
    ],
    uncertain: ['nut oil', 'vegetable protein'],
  },
  tree_nuts: {
    terms: [
      'tree nut',
      'tree nuts',
      'almond',
      'almonds',
      'cashew',
      'cashews',
      'walnut',
      'walnuts',
      'pecan',
      'pecans',
      'hazelnut',
      'hazelnuts',
      'filbert',
      'filberts',
      'pistachio',
      'pistachios',
      'macadamia',
      'brazil nut',
      'brazil nuts',
      'pine nut',
      'pine nuts',
      'chestnut',
      'chestnuts',
      'praline',
      'marzipan',
      'gianduja',
      'nougat',
      'frangipane',
      'amaretto',
    ],
    uncertain: ['nuts', 'nut', 'natural flavour', 'natural flavor', 'nut extract'],
    exclude: ['nutmeg', 'water chestnut', 'water chestnuts', 'butternut', 'coconut'],
  },
  milk: {
    terms: [
      'milk',
      'whey',
      'casein',
      'caseinate',
      'caseinates',
      'sodium caseinate',
      'calcium caseinate',
      'lactose',
      'lactalbumin',
      'lactoglobulin',
      'butter',
      'buttermilk',
      'butterfat',
      'cream',
      'cheese',
      'ghee',
      'yogurt',
      'yoghurt',
      'curd',
      'curds',
      'milk powder',
      'milk solids',
      'skimmed milk',
      'dairy',
      'kefir',
      'paneer',
    ],
    uncertain: [
      'lactic acid starter culture',
      'caramel colour',
      'caramel color',
      'natural flavour',
      'natural flavor',
    ],
    exclude: [
      'cocoa butter',
      'shea butter',
      'peanut butter',
      'nut butter',
      'apple butter',
      'coconut milk',
      'coconut cream',
      'oat milk',
      'almond milk',
      'soy milk',
      'soya milk',
      'rice milk',
      'cream of tartar',
      'dairy-free',
      'dairy free',
      'milk-free',
      'milk free',
      'lactic acid',
    ],
  },
  egg: {
    terms: [
      'egg',
      'eggs',
      'albumen',
      'albumin',
      'ovalbumin',
      'ovomucoid',
      'lysozyme',
      'mayonnaise',
      'meringue',
      'egg white',
      'egg yolk',
      'eggnog',
    ],
    exclude: ['eggplant', 'egg-free', 'egg free'],
  },
  wheat: {
    terms: [
      'wheat',
      'semolina',
      'durum',
      'spelt',
      'farina',
      'couscous',
      'bulgur',
      'seitan',
      'einkorn',
      'emmer',
      'kamut',
      'triticale',
      'graham flour',
      'wheat flour',
      'wheat starch',
    ],
    uncertain: [
      'flour',
      'gluten',
      'modified starch',
      'modified food starch',
      'malt',
      'breadcrumbs',
      'cereal',
    ],
    exclude: [
      'buckwheat',
      'rice flour',
      'corn flour',
      'cornflour',
      'coconut flour',
      'almond flour',
      'chickpea flour',
      'gluten-free',
      'gluten free',
      'wheat-free',
      'wheat free',
    ],
  },
  soy: {
    terms: [
      'soy',
      'soya',
      'soybean',
      'soybeans',
      'soy protein',
      'soy lecithin',
      'soya lecithin',
      'edamame',
      'tofu',
      'tempeh',
      'miso',
      'natto',
      'shoyu',
      'tamari',
    ],
    uncertain: ['lecithin', 'vegetable protein', 'vegetable oil', 'textured vegetable protein'],
    exclude: ['soy-free', 'soy free'],
  },
  fish: {
    terms: [
      'fish',
      'anchovy',
      'anchovies',
      'cod',
      'salmon',
      'tuna',
      'tilapia',
      'pollock',
      'haddock',
      'hake',
      'trout',
      'sardine',
      'sardines',
      'mackerel',
      'fish sauce',
      'fish oil',
      'worcestershire sauce',
      'surimi',
    ],
    exclude: ['shellfish'],
  },
  shellfish: {
    terms: [
      'shellfish',
      'shrimp',
      'prawn',
      'prawns',
      'crab',
      'lobster',
      'crayfish',
      'crawfish',
      'langoustine',
      'scampi',
      'krill',
    ],
    uncertain: ['seafood', 'seafood flavour', 'seafood flavor'],
  },
  sesame: {
    terms: [
      'sesame',
      'sesame seed',
      'sesame seeds',
      'sesame oil',
      'tahini',
      'tahina',
      'benne',
      'gingelly',
      'til',
      'halva',
      'halvah',
    ],
    exclude: ['sesame-free', 'sesame free'],
  },
};

const STATEMENT_RE =
  /(may contain|may also contain|contains|produced|processed|made|manufactured|packed|prepared)\b[^.\n]*/gi;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (term) =>
  // eslint-disable-next-line security/detect-non-literal-regexp -- terms are regex-escaped
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(term).replace(/\\? /g, '[\\s-]+')}(?![\\p{L}\\p{N}])`, 'giu');

/** Same normalization as allergy records ("Tree nuts" → "tree_nuts"). */
export const keyOf = allergenKey;

/** Common aliases for allergy labels so "Peanuts" or "Nuts (tree)" use the right dictionary entry. */
const ALIASES = {
  peanuts: 'peanut',
  tree_nut: 'tree_nuts',
  nuts: 'tree_nuts',
  dairy: 'milk',
  eggs: 'egg',
  soya: 'soy',
  sesame_seeds: 'sesame',
  gluten: 'wheat',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
};

/** Dictionary entry for an allergy label, or a literal entry for allergens it does not know. */
export function entryFor(label) {
  const k = keyOf(label);
  const key = SYNONYMS[k] ? k : ALIASES[k] && SYNONYMS[ALIASES[k]] ? ALIASES[k] : null;
  if (key) return { key, entry: SYNONYMS[key], known: true };
  const base = String(label).trim().toLowerCase();
  const singular = base.replace(/s$/, '');
  return { key: k, entry: { terms: [...new Set([base, singular, `${singular}s`])] }, known: false };
}

/** Blank out excluded phrases (keeping offsets) so they cannot produce matches. */
function mask(text, exclude = []) {
  let out = text;
  for (const phrase of exclude) out = out.replace(wordRe(phrase), (m) => ' '.repeat(m.length));
  return out;
}

function snippet(text, index, length) {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + length + 40);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

/** @param {string} text @param {string[]} terms */
function firstHit(text, terms) {
  let best = null;
  for (const term of terms) {
    const re = wordRe(term);
    const m = re.exec(text);
    if (m && (!best || m.index < best.index || (m.index === best.index && m[0].length > best.length)))
      best = { term, index: m.index, length: m[0].length };
  }
  return best;
}

/**
 * Find allergen matches for one allergy label in confirmed label text.
 * @param {{ ingredientsText: string, allergenStatement?: string, declaredAllergens?: string[] }} source
 * @param {string} label
 * @returns {null | { allergen: string, term: string, kind: 'ingredient'|'synonym'|'contains'|'cross_contact'|'uncertain', evidenceText: string }}
 */
export function matchAllergen(source, label) {
  const { entry, key } = entryFor(label);
  const declared = (source.declaredAllergens ?? []).find((d) => entryFor(d).key === key);
  if (declared)
    return {
      allergen: label,
      term: declared,
      kind: 'contains',
      evidenceText: `Declared allergen: ${declared}`,
    };

  const statementText = [
    source.allergenStatement ?? '',
    ...(source.ingredientsText.match(STATEMENT_RE) ?? []),
  ].join('\n');
  const statements = statementText.match(STATEMENT_RE) ?? [];
  const ingredientsOnly = source.ingredientsText.replace(STATEMENT_RE, (m) => ' '.repeat(m.length));
  const all = [...entry.terms];

  // 1. "Contains" and cross-contact statements.
  for (const st of statements) {
    const masked = mask(st, entry.exclude);
    const hit = firstHit(masked, all) ?? (entry.uncertain ? firstHit(masked, entry.uncertain) : null);
    if (hit) {
      const cross = /^(may|produced|processed|made|manufactured|packed|prepared)/i.test(st.trim());
      return {
        allergen: label,
        term: hit.term,
        kind: cross ? 'cross_contact' : 'contains',
        evidenceText: st.trim(),
      };
    }
  }
  // 2. The ingredient list.
  const masked = mask(ingredientsOnly, entry.exclude);
  const direct = firstHit(masked, all);
  if (direct) {
    const isName =
      keyOf(direct.term).replace(/s$/, '') === key.replace(/s$/, '') ||
      keyOf(label).startsWith(keyOf(direct.term).replace(/s$/, ''));
    return {
      allergen: label,
      term: direct.term,
      kind: isName ? 'ingredient' : 'synonym',
      evidenceText: snippet(ingredientsOnly, direct.index, direct.length),
    };
  }
  // 3. Ambiguous ingredients that may hide the allergen.
  const maybe = entry.uncertain ? firstHit(masked, entry.uncertain) : null;
  if (maybe)
    return {
      allergen: label,
      term: maybe.term,
      kind: 'uncertain',
      evidenceText: snippet(ingredientsOnly, maybe.index, maybe.length),
    };
  return null;
}

/**
 * Match confirmed text against allergy records. AI suggestions can only ADD concern: a suggestion
 * the dictionary did not confirm becomes an `uncertain` match from source `ai`; it can never
 * remove a deterministic match.
 * @template {{ allergenLabel: string }} R
 * @param {{ ingredientsText: string, allergenStatement?: string, declaredAllergens?: string[] }} source
 * @param {R[]} records
 * @param {{ allergen: string, evidence: string, kind: string }[]} [aiSuggestions]
 * @returns {(R & { match: NonNullable<ReturnType<typeof matchAllergen>> & { source: 'deterministic'|'ai'|'both' } })[]}
 */
export function matchRecords(source, records, aiSuggestions = []) {
  const out = [];
  for (const r of records) {
    const ai = aiSuggestions.find((s) => entryFor(s.allergen).key === entryFor(r.allergenLabel).key);
    const m = matchAllergen(source, r.allergenLabel);
    if (m) out.push({ ...r, match: { ...m, source: ai ? 'both' : 'deterministic' } });
    else if (ai)
      out.push({
        ...r,
        match: {
          allergen: r.allergenLabel,
          term: ai.allergen,
          kind: 'uncertain',
          evidenceText: `AI suggestion (not confirmed by the dictionary): ${ai.evidence}`.slice(0, 1000),
          source: 'ai',
        },
      });
  }
  return /** @type {any} */ (out);
}
