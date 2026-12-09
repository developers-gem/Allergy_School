// @ts-check
import { z } from 'zod';
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SOURCES,
  CHANGE_REQUEST_KINDS,
  FILE_MAX_BYTES,
  FILE_MIME_TYPES,
  FILE_PURPOSES,
  LABEL_MAX_BYTES,
  LABEL_MIME_TYPES,
  PLAN_SECTION_KEYS,
  RECORDED_SEVERITY_LEVELS,
} from '../constants.js';
import { idSchema, isoDateSchema } from './students.js';

const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const text = (max) => z.string().trim().max(max);
const required = (max) => z.string().trim().min(1, 'Required.').max(max);

// ---- Allergy records --------------------------------------------------------------------------
export const recordedSeveritySchema = z
  .object({
    /** Wording copied from the source document, e.g. "anaphylaxis risk" or "hives only". */
    asRecorded: text(200).default(''),
    level: enumOf(RECORDED_SEVERITY_LEVELS).default('unspecified'),
  })
  .strict();

const allergyFields = {
  allergenLabel: required(80),
  category: enumOf(ALLERGY_CATEGORIES),
  recordedSeverity: recordedSeveritySchema,
  documentedSymptoms: text(2000),
  exposureNotes: text(2000),
  avoidanceInstructions: text(2000),
  source: enumOf(ALLERGY_SOURCES),
  sourceDocumentIds: z.array(idSchema).max(10),
};

export const allergyRecordInputSchema = z
  .object({
    ...allergyFields,
    recordedSeverity: recordedSeveritySchema.default({ asRecorded: '', level: 'unspecified' }),
    documentedSymptoms: allergyFields.documentedSymptoms.default(''),
    exposureNotes: allergyFields.exposureNotes.default(''),
    avoidanceInstructions: allergyFields.avoidanceInstructions.default(''),
    sourceDocumentIds: allergyFields.sourceDocumentIds.default([]),
  })
  .strict();

export const allergyRecordPatchSchema = z
  .object({
    ...allergyFields,
    /** A verifier confirms the edit matches the verified source, so the record stays verified. */
    keepVerified: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field.');

export const allergyVerificationSchema = z
  .object({ decision: z.enum(['verified', 'rejected']), note: text(500).default('') })
  .strict();

// ---- Family change requests -------------------------------------------------------------------
/** What a family may propose. Source and verification are always set by school staff. */
export const proposedAllergySchema = z
  .object({
    allergenLabel: required(80),
    category: enumOf(ALLERGY_CATEGORIES),
    recordedSeverity: recordedSeveritySchema.default({ asRecorded: '', level: 'unspecified' }),
    documentedSymptoms: text(2000).default(''),
    avoidanceInstructions: text(2000).default(''),
    exposureNotes: text(2000).default(''),
  })
  .strict();

export const changeRequestInputSchema = z
  .object({
    kind: enumOf(CHANGE_REQUEST_KINDS),
    allergyRecordId: idSchema.optional(),
    proposed: proposedAllergySchema.optional(),
    message: text(1000).default(''),
    documentIds: z.array(idSchema).max(5).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind !== 'add' && !v.allergyRecordId)
      ctx.addIssue({ code: 'custom', path: ['allergyRecordId'], message: 'Choose the allergy to change.' });
    if (v.kind === 'add' && v.allergyRecordId)
      ctx.addIssue({
        code: 'custom',
        path: ['allergyRecordId'],
        message: 'Not used when adding an allergy.',
      });
    if (v.kind !== 'remove' && !v.proposed)
      ctx.addIssue({ code: 'custom', path: ['proposed'], message: 'Describe the allergy.' });
    if (v.kind === 'remove' && !v.message)
      ctx.addIssue({
        code: 'custom',
        path: ['message'],
        message: 'Tell the nurse why this should be removed.',
      });
  });

export const changeRequestDecisionSchema = z
  .object({
    action: z.enum(['apply', 'decline']),
    reviewerNotes: text(1000).default(''),
    /** When applying: the nurse confirms the details against a source and marks the record verified. */
    verify: z.boolean().default(false),
    /** When applying an add/update: the nurse's corrected version of the proposal. */
    final: proposedAllergySchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.action === 'decline' && !v.reviewerNotes)
      ctx.addIssue({ code: 'custom', path: ['reviewerNotes'], message: 'Tell the family why.' });
  });

// ---- Emergency plans --------------------------------------------------------------------------
export const planParagraphSchema = z
  .object({
    pid: z
      .string()
      .regex(/^p_[a-z0-9]{8,24}$/)
      .optional(),
    text: required(2000),
  })
  .strict();

export const planSectionSchema = z
  .object({
    key: enumOf(PLAN_SECTION_KEYS),
    title: required(120),
    paragraphs: z.array(planParagraphSchema).min(1, 'Add at least one paragraph.').max(40),
  })
  .strict();

export const planContentSchema = z
  .object({ sections: z.array(planSectionSchema).min(1, 'Add at least one section.').max(12) })
  .strict();

export const planStructuredSchema = z
  .object({
    medications: z
      .array(
        z
          .object({
            name: required(120),
            dose: text(120).default(''),
            route: text(60).default(''),
            location: text(200).default(''),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    physician: z
      .object({
        name: text(120).default(''),
        phone: text(32).default(''),
        organization: text(160).default(''),
      })
      .strict()
      .default({ name: '', phone: '', organization: '' }),
  })
  .strict();

export const planDraftInputSchema = z
  .object({
    content: planContentSchema,
    structured: planStructuredSchema.default({
      medications: [],
      physician: { name: '', phone: '', organization: '' },
    }),
    changeSummary: text(500).default(''),
    sourceDocumentIds: z.array(idSchema).max(10).default([]),
  })
  .strict();

export const planDraftPatchSchema = z
  .object({
    content: planContentSchema,
    structured: planStructuredSchema,
    changeSummary: text(500),
    sourceDocumentIds: z.array(idSchema).max(10),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field.');

export const planApprovalSchema = z
  .object({
    /** The clinician who signed the source plan (not the school user clicking approve). */
    approvingAuthority: z
      .object({ name: required(120), credential: text(80).default(''), organization: text(160).default('') })
      .strict(),
    approvalDate: isoDateSchema,
    effectiveFrom: isoDateSchema.optional(),
    reviewDate: isoDateSchema,
    /** The approver confirms the text matches the signed source document. */
    attestation: z.literal(true, { message: 'Confirm that the plan matches the signed source.' }),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.reviewDate <= v.approvalDate)
      ctx.addIssue({
        code: 'custom',
        path: ['reviewDate'],
        message: 'The review date must be after the approval date.',
      });
    if (v.effectiveFrom && v.effectiveFrom < v.approvalDate)
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveFrom'],
        message: 'Cannot start before the approval date.',
      });
  });

export const planRejectionSchema = z.object({ reason: required(500) }).strict();

// ---- Files ------------------------------------------------------------------------------------
export const fileCreateSchema = z
  .object({
    purpose: enumOf(FILE_PURPOSES),
    /** Required for student documents; not used for cafeteria label photos. */
    studentId: idSchema.optional(),
    filename: required(200),
    mimeType: enumOf(FILE_MIME_TYPES),
    sizeBytes: z.number().int().min(1).max(FILE_MAX_BYTES, 'Files can be up to 10 MB.'),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.purpose === 'cafeteria_label') {
      if (v.studentId)
        ctx.addIssue({
          code: 'custom',
          path: ['studentId'],
          message: 'Label photos are not linked to a student.',
        });
      if (!LABEL_MIME_TYPES.includes(v.mimeType))
        ctx.addIssue({
          code: 'custom',
          path: ['mimeType'],
          message: 'Choose a PNG or JPEG photo of the label.',
        });
      if (v.sizeBytes > LABEL_MAX_BYTES)
        ctx.addIssue({ code: 'custom', path: ['sizeBytes'], message: 'Label photos can be up to 5 MB.' });
    } else if (v.purpose === 'task_attachment') {
      if (v.studentId)
        ctx.addIssue({
          code: 'custom',
          path: ['studentId'],
          message: 'Task attachments are not linked to a student.',
        });
    } else if (!v.studentId) {
      ctx.addIssue({ code: 'custom', path: ['studentId'], message: 'Choose the student.' });
    }
  });
