// @ts-check

/**
 * Fidelity checks for a translated plan paragraph. They do not judge the translation's meaning
 * (a bilingual reviewer does); they catch the mechanical errors that matter most in an emergency:
 *
 * - numbers:     every number in the source (doses, minutes, counts) appears the same number of times
 * - medications: every medication named on the plan that appears in the source appears unchanged
 * - contacts:    every phone number and email address in the source appears with the same digits
 * - dates:       every date in the source appears in the same written form
 *
 * Digits written in another script (Arabic-Indic, Persian, Devanagari, Bengali, full-width) count
 * as the same digits. A failed check flags the paragraph; it can be edited or overridden with a reason.
 */

/** Zero code points of decimal digit blocks that translations commonly use. */
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0e50, 0xff10];

/** @param {string} text */
export function normalizeDigits(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    const cp = /** @type {number} */ (ch.codePointAt(0));
    const zero = DIGIT_ZEROS.find((z) => cp >= z && cp <= z + 9);
    out += zero === undefined ? ch : String(cp - zero);
  }
  return out;
}

const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const DATE = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4})\b/g;
// eslint-disable-next-line security/detect-unsafe-regex -- linear: each repetition starts with a delimiter the digit class cannot match
const NUMBER = /\d+(?:[.,]\d+)*/g;

/** @param {string[]} xs */
const sorted = (xs) => [...xs].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** @param {string} text @param {RegExp} re @returns {string[]} */
const all = (text, re) => [...(text.match(re) ?? [])];
/** @param {string} s */
const digitsOnly = (s) => s.replace(/\D/g, '');

/**
 * @param {string} source the approved English paragraph
 * @param {string} translated the reviewer's (or AI's) text
 * @param {{ medications?: string[] }} [opts] medication names from the plan's structured data
 * @returns {string[]} failed checks, in FIDELITY_CHECKS order (empty when the paragraph passes)
 */
export function fidelityFlags(source, translated, opts = {}) {
  const src = normalizeDigits(source).normalize('NFKC');
  const out = normalizeDigits(translated).normalize('NFKC');
  /** @type {string[]} */
  const flags = [];

  if (!same(src.match(NUMBER) ?? [], out.match(NUMBER) ?? [])) flags.push('numbers');

  const lowerSrc = src.toLowerCase();
  const lowerOut = out.toLowerCase();
  const meds = (opts.medications ?? []).map((m) => m.trim().toLowerCase()).filter((m) => m.length >= 3);
  if (meds.some((m) => lowerSrc.includes(m) && !lowerOut.includes(m))) flags.push('medications');

  const phonesOut = new Set(all(out, PHONE).map(digitsOnly));
  const emailsOut = new Set(all(out, EMAIL).map((e) => e.toLowerCase()));
  const phoneMissing = all(src, PHONE).some((p) => !phonesOut.has(digitsOnly(p)));
  const emailMissing = all(src, EMAIL).some((e) => !emailsOut.has(e.toLowerCase()));
  if (phoneMissing || emailMissing) flags.push('contacts');

  const datesOut = new Set(all(out, DATE));
  if (all(src, DATE).some((d) => !datesOut.has(d))) flags.push('dates');

  return flags;
}
