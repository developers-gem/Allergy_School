// @ts-check

/**
 * Wording that gives clinical or treatment advice, or judges severity. Output containing it is
 * discarded, not edited. A heuristic list: it catches the common phrasings, not every possible one,
 * which is why a person always reviews AI output before it is used.
 */
export const ADVICE =
  /\b(diagnos\w*|anaphyla\w* (?:was|is) (?:mild|moderate|severe)|(?:mild|moderate|severe|life[- ]threatening) reaction|should (?:have )?(?:given|give|administer\w*|increase\w*|reduce\w*)|increase the dose|change (?:the )?(?:medication|dose))\b/i;

/** Every number written in a text (digits only, thousands separators removed). */
export function numbersIn(text) {
  return [
    ...String(text)
      .replace(/(\d),(\d{3})/g, '$1$2')
      .matchAll(/\d+(?:\.\d+)?/g), // eslint-disable-line security/detect-unsafe-regex -- linear: no nested quantifiers
  ].map((m) => Number(m[0]));
}
