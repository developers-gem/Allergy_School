// @ts-check

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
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
