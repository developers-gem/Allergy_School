// @ts-check
import { INCIDENT_REPORT_SECTIONS } from '@allergy-school/shared';

export const INCIDENT_CATEGORY_LABEL = {
  emergency_response: 'Emergency response',
  allergy_incident: 'Allergy incident',
  suspected_exposure: 'Possible exposure',
  near_miss: 'Near miss',
  cafeteria: 'Cafeteria',
  other: 'Other',
};

export const INCIDENT_STATUS = {
  active: { label: 'Emergency active', tone: 'red' },
  ended: { label: 'Waiting for report', tone: 'amber' },
  signed: { label: 'Report signed', tone: 'teal' },
};

export const EVENT_LABEL = {
  started: 'Emergency mode started',
  epinephrine_given: 'Epinephrine given',
  emergency_services_called: 'Emergency services called',
  family_contacted: 'Family contacted',
  nurse_arrived: 'Nurse arrived',
  handover: 'Handed over',
  note: 'Note',
  correction: 'Correction',
  ended: 'Emergency mode ended',
};

export const SECTION_TITLE = Object.fromEntries(INCIDENT_REPORT_SECTIONS.map((s) => [s.key, s.title]));

export const FOLLOW_UP_LABEL = {
  clarify_missing_facts: 'Clarify missing facts',
  review_food_handling: 'Review food handling',
  review_communication: 'Review communication',
  review_documentation: 'Review documentation',
  review_training: 'Review training',
};

export const DRILL_STATUS = {
  scheduled: { label: 'Scheduled', tone: 'navy' },
  overdue: { label: 'Overdue', tone: 'amber' },
  completed: { label: 'Recorded', tone: 'teal' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** "14:05" in the school's time zone. @param {string|Date} value @param {string} [timeZone] */
export function clockTime(value, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}

/** One line describing a timeline entry (details included). */
export function eventSummary(e) {
  const parts = [EVENT_LABEL[e.type] ?? e.type];
  if (e.device) parts.push(`device: ${e.device}`);
  if (e.to) parts.push(`to: ${e.to}`);
  if (e.correctsSeq) parts.push(`corrects entry ${e.correctsSeq}`);
  return parts.join(' · ');
}

/**
 * Value for an <input type="datetime-local"> showing `at` in the browser's local time.
 * @param {Date} [at]
 */
export function localInputValue(at = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
