// @ts-check
/**
 * Display helpers. Clinical and audit timestamps use a 24-hour ISO-like format in the school's time zone
 * (spec §8.8), with the zone abbreviation available for a title attribute.
 */

/** @param {string | Date | null | undefined} value @param {string} [timeZone] */
export function formatDateTime(value, timeZone) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** @param {string | Date | null | undefined} value @param {string} [timeZone] */
export function formatDate(value, timeZone) {
  return value ? formatDateTime(value, timeZone).slice(0, 10) : '—';
}

/** Short zone name (e.g. "CST") for hover hints. @param {string} [timeZone] */
export function zoneName(timeZone, at = new Date()) {
  try {
    return (
      new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value ??
      timeZone ??
      ''
    );
  } catch {
    return timeZone ?? '';
  }
}

/** @param {{ firstName?: string, lastName?: string, preferredName?: string, email?: string | null }} p */
export function personName(p) {
  const first = p.preferredName || p.firstName || '';
  const full = `${first} ${p.lastName ?? ''}`.trim();
  return full || p.email || 'Unnamed';
}

/** @param {{ firstName?: string, lastName?: string, preferredName?: string }} p */
export function initials(p) {
  const a = (p.preferredName || p.firstName || '').trim()[0] ?? '';
  const b = (p.lastName ?? '').trim()[0] ?? '';
  return (a + b).toUpperCase() || '?';
}

/** Human label for a grade code. @param {string | null | undefined} g */
export function gradeLabel(g) {
  if (!g) return '—';
  if (g === 'K') return 'Kindergarten';
  if (g === 'PK') return 'Pre-K';
  return `Grade ${g}`;
}

/** "school_admin" -> "School admin" (fallback when no role name is provided). @param {string} key */
export function humanize(key) {
  const s = key.replace(/^custom_/, '').replace(/[_.]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** IANA time zones offered in pickers (falls back to a short list on older browsers). */
export function timeZones() {
  try {
    return /** @type {any} */ (Intl).supportedValuesOf('timeZone');
  } catch {
    return ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'UTC'];
  }
}
