// @ts-check

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/g;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Remove anything that could identify a student before text leaves the platform: email addresses,
 * phone numbers, and the school's own student names and numbers. Short names (under 3 letters)
 * are skipped to avoid destroying ingredient words.
 * @param {string} text
 * @param {string[]} identifiers names and student numbers known to this school
 * @returns {{ text: string, redactions: number }}
 */
export function redactIdentifiers(text, identifiers = []) {
  let count = 0;
  const hit = () => {
    count += 1;
    return '[redacted]';
  };
  let out = String(text ?? '')
    .replace(EMAIL, hit)
    .replace(PHONE, hit);
  const terms = [
    ...new Set(identifiers.map((s) => String(s ?? '').trim()).filter((s) => s.length >= 3)),
  ].sort((a, b) => b.length - a.length);
  for (const term of terms) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- input is regex-escaped above
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'giu'), hit);
  }
  return { text: out, redactions: count };
}

/**
 * Like `redactIdentifiers`, but each identifier becomes a numbered placeholder (`⟦1⟧`) so it can
 * be put back after the AI call. Used where the output must keep the identifier (a translation
 * keeps the phone number; a drafted answer keeps the child's name) without sending it out.
 * The same value always gets the same placeholder within one `tokens` map.
 * @param {string} text
 * @param {string[]} identifiers
 * @param {Map<string, string>} [tokens] placeholder → original, shared across calls
 * @returns {{ text: string, tokens: Map<string, string> }}
 */
export function tokenizeIdentifiers(text, identifiers = [], tokens = new Map()) {
  const byValue = new Map([...tokens].map(([k, v]) => [v.toLowerCase(), k]));
  const swap = (match) => {
    const key = match.toLowerCase();
    let token = byValue.get(key);
    if (!token) {
      token = `⟦${tokens.size + 1}⟧`;
      tokens.set(token, match);
      byValue.set(key, token);
    }
    return token;
  };
  let out = String(text ?? '')
    .replace(EMAIL, swap)
    .replace(PHONE, swap);
  const terms = [
    ...new Set(identifiers.map((s) => String(s ?? '').trim()).filter((s) => s.length >= 3)),
  ].sort((a, b) => b.length - a.length);
  for (const term of terms) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- input is regex-escaped above
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'giu'), swap);
  }
  return { text: out, tokens };
}

/** Put placeholders back. Unknown placeholders are left as they are, for a reviewer to see. */
export function restoreIdentifiers(text, tokens) {
  return String(text ?? '').replace(/⟦\d+⟧/g, (t) => tokens.get(t) ?? t);
}
