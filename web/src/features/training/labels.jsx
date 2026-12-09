import { Tag } from '../../components/ui/index.js';

export const TRAINING_STATUS = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'navy' },
  completed: { label: 'Completed', tone: 'teal' },
  expiring: { label: 'Renewal due soon', tone: 'amber' },
  expired: { label: 'Expired', tone: 'red' },
  overdue: { label: 'Overdue', tone: 'red' },
};
export const CATEGORY_LABEL = {
  allergy_awareness: 'Allergy awareness',
  emergency_response: 'Emergency response',
  food_safety: 'Food safety',
  policy: 'Policy',
  other: 'Other',
};
export const ROLE_LABEL = {
  school_admin: 'Administrators',
  nurse: 'Nurses',
  teacher: 'Teachers',
  cafeteria: 'Cafeteria staff',
};

/** @param {{ status: string }} props */
export function TrainingStatus({ status }) {
  const s = TRAINING_STATUS[status] ?? { label: status, tone: 'neutral' };
  return <Tag tone={/** @type {any} */ (s.tone)}>{s.label}</Tag>;
}

/** Calendar dates (YYYY-MM-DD) shown as written, without time-zone shifting. */
export function dayLabel(iso) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${iso}T12:00:00Z`),
  );
}
