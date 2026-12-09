// @ts-check
import { z } from 'zod';
import {
  DRILL_STATUSES,
  INCIDENT_CATEGORIES,
  INCIDENT_FOLLOW_UP_CATEGORIES,
  INCIDENT_RECORDABLE_EVENT_TYPES,
  INCIDENT_REPORT_SECTION_KEYS,
  INCIDENT_STATUSES,
} from '../constants.js';
import { idSchema, isoDateSchema } from './students.js';

const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const text = (max) => z.string().trim().max(max);
const required = (max) => z.string().trim().min(1, 'Required.').max(max);
const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
/** ISO 8601 timestamp with an offset (what browsers send from Date.toISOString()). */
const timestamp = z.iso.datetime({ offset: true });

// ---- Emergency mode and incidents -------------------------------------------------------------
export const emergencyStudentSearchSchema = z.object({ q: required(80) }).strict();
export const emergencyStartSchema = z
  .object({ studentId: idSchema, location: text(200).default('') })
  .strict();

/** A report written after the fact (for example a near miss), without emergency mode. */
export const incidentCreateSchema = z
  .object({
    studentId: idSchema,
    category: enumOf(INCIDENT_CATEGORIES),
    occurredAt: timestamp,
    location: text(200).default(''),
    description: required(4000),
  })
  .strict();

export const incidentEventInputSchema = z
  .object({
    type: enumOf(INCIDENT_RECORDABLE_EVENT_TYPES),
    /** When it happened, if not now (for example entered a few minutes later). */
    occurredAt: timestamp.optional(),
    /** Epinephrine: the device or product used, as written on it. */
    device: text(120).default(''),
    /** Handover: who took over (for example "Paramedics" or "School nurse"). */
    to: text(160).default(''),
    text: text(2000).default(''),
    correctsEventId: idSchema.optional(),
    /** Set by the client so a retried request is recorded once. */
    clientEventId: z.string().uuid().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.type === 'handover' && !v.to)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Say who took over.' });
    if ((v.type === 'note' || v.type === 'correction') && !v.text)
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'Required.' });
    if (v.type === 'correction' && !v.correctsEventId)
      ctx.addIssue({ code: 'custom', path: ['correctsEventId'], message: 'Choose the entry to correct.' });
    if (v.type !== 'correction' && v.correctsEventId)
      ctx.addIssue({
        code: 'custom',
        path: ['correctsEventId'],
        message: 'Only corrections point at an entry.',
      });
  });
export const incidentEndSchema = z.object({ text: text(1000).default('') }).strict();

export const incidentListQuerySchema = z
  .object({
    ...page,
    status: enumOf(INCIDENT_STATUSES).optional(),
    category: enumOf(INCIDENT_CATEGORIES).optional(),
    studentId: idSchema.optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
  })
  .strict();

/** Event references in a report are the timeline numbers ("3" is the third entry). */
const eventRefs = z.array(z.string().regex(/^\d{1,4}$/)).max(200);

export const incidentReportInputSchema = z
  .object({
    category: enumOf(INCIDENT_CATEGORIES),
    location: text(200).default(''),
    sections: z
      .array(z.object({ key: enumOf(INCIDENT_REPORT_SECTION_KEYS), text: text(4000), eventRefs }).strict())
      .max(INCIDENT_REPORT_SECTION_KEYS.length)
      .refine((a) => new Set(a.map((s) => s.key)).size === a.length, 'Each section appears once.'),
    followUps: z
      .array(z.object({ category: enumOf(INCIDENT_FOLLOW_UP_CATEGORIES), text: required(1000) }).strict())
      .max(12),
    missingInformation: z.array(required(500)).max(12),
    /** Optional summary the nurse chooses to share with the family once signed. */
    familySummary: text(2000).default(''),
  })
  .strict();
export const incidentSignSchema = z.object({ attestation: z.literal(true) }).strict();
export const incidentAddendumSchema = z
  .object({ text: required(4000), shareWithFamily: z.boolean().default(false) })
  .strict();

// ---- Drills ------------------------------------------------------------------------------------
export const drillCreateSchema = z
  .object({ classroomId: idSchema, scheduledFor: isoDateSchema, scenario: required(200) })
  .strict();
export const drillRecordSchema = z
  .object({
    completedOn: isoDateSchema,
    durationMinutes: z.number().int().min(1).max(240),
    participantCount: z.number().int().min(0).max(5000),
    notes: text(2000).default(''),
  })
  .strict();
export const drillCancelSchema = z.object({ reason: required(500) }).strict();
export const drillListQuerySchema = z
  .object({
    ...page,
    status: z.enum([.../** @type {[string, ...string[]]} */ (DRILL_STATUSES), 'overdue']).optional(),
    classroomId: idSchema.optional(),
  })
  .strict();
