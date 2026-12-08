// @ts-check
import { z } from 'zod';
import { planParagraphs } from '../../emergency-plans/domain/emergency-guide.js';

export const incidentKinds = /** @type {const} */ (['Allergy incident', 'Near miss']);
export const incidentSections = /** @type {const} */ ([
  'Overview',
  'Timeline and setting',
  'Possible exposure',
  'Reported signs',
  'Actions already taken',
  'Reported outcome',
]);
export const followUpCategories = /** @type {const} */ ([
  'Clarify missing facts',
  'Review food handling',
  'Review communication',
  'Review documentation',
  'Review training',
]);
export const incidentReportSchema = z
  .object({
    kind: z.enum(incidentKinds),
    report: z.string().trim().min(1, 'Provide a report.').max(12000),
    confirmedDeidentified: z.literal(true),
  })
  .strict();
export const reportParagraphs = planParagraphs;
const sourceIds = z.array(z.number().int().nonnegative()).min(1).max(1000);
const boundedText = z.string().trim().min(1).max(4000);
export const incidentDraftSchema = z
  .object({
    sections: z
      .array(z.object({ title: z.enum(incidentSections), summary: boundedText, sourceIds }).strict())
      .min(1)
      .max(6),
    followUps: z
      .array(z.object({ category: z.enum(followUpCategories), suggestion: boundedText, sourceIds }).strict())
      .max(8),
    missingInformation: z.array(boundedText).max(12),
    reviewNotes: boundedText,
  })
  .strict();

/** Every report paragraph must be cited by at least one summary; follow-ups must cite real paragraphs. */
export function validateIncidentDraft(report, candidate) {
  const draft = incidentDraftSchema.parse(candidate);
  const paragraphs = reportParagraphs(report);
  if (new Set(draft.sections.map((s) => s.title)).size !== draft.sections.length)
    throw new Error('Repeated section.');
  const evidence = (ids) => {
    if (new Set(ids).size !== ids.length || ids.some((id) => !paragraphs[id]))
      throw new Error('Invalid report evidence.');
    return paragraphs.filter((p) => ids.includes(p.id));
  };
  const sections = draft.sections.map((s) => ({ ...s, citations: evidence(s.sourceIds) }));
  const covered = new Set(sections.flatMap((s) => s.sourceIds));
  if (covered.size !== paragraphs.length) throw new Error('Report details were omitted from evidence.');
  return {
    ...draft,
    sections,
    followUps: draft.followUps.map((s) => ({ ...s, citations: evidence(s.sourceIds) })),
  };
}
