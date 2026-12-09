// @ts-check
export const FLAG_LABEL = {
  numbers: 'Numbers differ from the original',
  medications: 'A medication name is missing or changed',
  contacts: 'A phone number or email is missing or changed',
  dates: 'A date is missing or written differently',
};
export const TRANSLATION_STATUS = {
  draft: { label: 'Draft', tone: 'amber' },
  approved: { label: 'Approved, not released', tone: 'navy' },
  released: { label: 'Released to families', tone: 'teal' },
  superseded: { label: 'Replaced', tone: 'neutral' },
};
