import { expect, it } from 'vitest';
import { incidentReportSchema, validateIncidentDraft } from '../incident-review.js';

const report =
  'At lunch the label listed milk.\n\nThe meal was stopped before serving. No symptoms were reported.';
const candidate = () => ({
  sections: [
    {
      title: 'Overview',
      summary: 'Milk was listed and the meal was stopped before serving; no symptoms were reported.',
      sourceIds: [0, 1],
    },
  ],
  followUps: [
    {
      category: 'Review food handling',
      suggestion: 'Review the pre-serving label check with the nurse.',
      sourceIds: [0, 1],
    },
  ],
  missingInformation: ['Whether another meal was provided is not reported.'],
  reviewNotes: 'Compare all details with the report.',
});
it('accepts incident and near-miss reports with de-identification confirmation', () => {
  for (const kind of ['Allergy incident', 'Near miss'])
    expect(incidentReportSchema.safeParse({ kind, report, confirmedDeidentified: true }).success).toBe(true);
  expect(
    incidentReportSchema.safeParse({ kind: 'Near miss', report, confirmedDeidentified: false }).success,
  ).toBe(false);
  expect(
    incidentReportSchema.safeParse({ kind: 'Near miss', report: ' ', confirmedDeidentified: true }).success,
  ).toBe(false);
});
it('keeps original near-miss evidence including negative observations', () => {
  const draft = validateIncidentDraft(report, candidate());
  expect(draft.sections[0]?.citations).toEqual([
    { id: 0, text: 'At lunch the label listed milk.' },
    { id: 1, text: 'The meal was stopped before serving. No symptoms were reported.' },
  ]);
});
it('rejects summaries omitting a report paragraph from evidence', () => {
  const value = candidate();
  value.sections = [{ title: 'Overview', summary: 'Only the label.', sourceIds: [0] }];
  expect(() => validateIncidentDraft(report, value)).toThrow('omitted');
});
it('rejects invented and repeated follow-up evidence', () => {
  for (const ids of [[2], [0, 0]]) {
    const value = candidate();
    value.followUps = [
      { category: 'Review food handling', suggestion: 'Review label checks.', sourceIds: ids },
    ];
    expect(() => validateIncidentDraft(report, value)).toThrow('Invalid report evidence');
  }
});
it('rejects unstructured treatment fields and repeated sections', () => {
  expect(() => validateIncidentDraft(report, { ...candidate(), treatment: 'Change medication' })).toThrow();
  const value = candidate();
  value.sections.push({ title: 'Overview', summary: 'Repeated overview.', sourceIds: [0, 1] });
  expect(() => validateIncidentDraft(report, value)).toThrow('Repeated section');
});
