// @ts-check
import { z } from 'zod';
import {
  ANALYTICS_RANGES,
  BRIEFING_FOCUS,
  BRIEFING_ROLES,
  GUIDE_SECTIONS,
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
} from '../constants.js';
import { idSchema, isoDateSchema } from './students.js';

const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const text = (max) => z.string().trim().max(max);
const required = (max) => z.string().trim().min(1, 'Required.').max(max);
const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
const pid = z.string().min(1).max(40);

// ---- Analytics and insights ---------------------------------------------------------------------
export const analyticsSummaryQuerySchema = z
  .object({
    range: enumOf(ANALYTICS_RANGES).default('30d'),
    start: isoDateSchema.optional(),
    end: isoDateSchema.optional(),
  })
  .strict();
export const insightCreateSchema = z
  .object({ start: isoDateSchema, end: isoDateSchema })
  .strict()
  .refine((v) => v.start <= v.end, { path: ['end'], message: 'The end date is before the start.' });
export const insightListQuerySchema = z.object(page).strict();

// ---- Operational tasks ----------------------------------------------------------------------------
const taskFields = {
  title: required(200),
  description: text(4000).default(''),
  ownerId: idSchema,
  departmentId: idSchema.nullable().default(null),
  priority: enumOf(TASK_PRIORITIES).default('medium'),
  dueDate: isoDateSchema,
};
export const taskCreateSchema = z
  .object({
    ...taskFields,
    source: z
      .object({ kind: enumOf(TASK_SOURCES), refId: idSchema.nullable().default(null) })
      .strict()
      .default({ kind: 'manual', refId: null }),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.source.kind !== 'manual' && !v.source.refId)
      ctx.addIssue({ code: 'custom', path: ['source', 'refId'], message: 'Say where this task came from.' });
  });
export const taskUpdateSchema = z
  .object({
    title: required(200).optional(),
    description: text(4000).optional(),
    ownerId: idSchema.optional(),
    departmentId: idSchema.nullable().optional(),
    priority: enumOf(TASK_PRIORITIES).optional(),
    dueDate: isoDateSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Change at least one field.' });
export const taskStatusSchema = z
  .object({ status: enumOf(TASK_STATUSES), note: text(2000).default('') })
  .strict()
  .superRefine((v, ctx) => {
    if (['blocked', 'cancelled'].includes(v.status) && !v.note)
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: v.status === 'blocked' ? 'Say what is blocking it.' : 'Say why it is cancelled.',
      });
  });
export const taskCommentSchema = z.object({ body: required(2000) }).strict();
export const taskAttachmentSchema = z.object({ fileId: idSchema }).strict();
export const taskListQuerySchema = z
  .object({
    ...page,
    status: z.union([enumOf(TASK_STATUSES), z.literal('active'), z.literal('overdue')]).optional(),
    priority: enumOf(TASK_PRIORITIES).optional(),
    ownerId: z.union([idSchema, z.literal('me')]).optional(),
    departmentId: idSchema.optional(),
    sourceKind: enumOf(TASK_SOURCES).optional(),
    q: text(100).optional(),
  })
  .strict();
export const taskAnalysisSchema = z
  .object({
    taskIds: z.array(idSchema).min(1).max(20),
    /** The person confirms the selected task text holds no personal or medical details. */
    confirmedNonPersonal: z.literal(true),
  })
  .strict()
  .refine((v) => new Set(v.taskIds).size === v.taskIds.length, {
    path: ['taskIds'],
    message: 'Choose each task once.',
  });
export const taskAnalysisListQuerySchema = z.object(page).strict();

// ---- Emergency guides -----------------------------------------------------------------------------
export const guideCreateSchema = z.object({ studentId: idSchema, useAi: z.boolean().default(true) }).strict();
export const guideSectionsSchema = z
  .object({
    sections: z
      .array(z.object({ title: enumOf(GUIDE_SECTIONS), paragraphIds: z.array(pid).min(1) }).strict())
      .min(1)
      .max(GUIDE_SECTIONS.length),
  })
  .strict();
export const guideListQuerySchema = z
  .object({
    ...page,
    studentId: idSchema.optional(),
    status: z.enum(['draft', 'approved', 'archived']).optional(),
  })
  .strict();

// ---- Staff briefings ------------------------------------------------------------------------------
export const briefingCreateSchema = z
  .object({ studentId: idSchema, targetRole: enumOf(BRIEFING_ROLES), useAi: z.boolean().default(true) })
  .strict();
export const briefingLabelsSchema = z
  .object({
    paragraphs: z
      .array(z.object({ id: pid, focus: enumOf(BRIEFING_FOCUS) }).strict())
      .min(1)
      .max(1000),
  })
  .strict();
export const briefingApproveSchema = z.object({ confirmedNurse: z.literal(true) }).strict();
export const briefingDistributeSchema = z
  .object({ userIds: z.array(idSchema).min(1).max(200) })
  .strict()
  .refine((v) => new Set(v.userIds).size === v.userIds.length, {
    path: ['userIds'],
    message: 'Choose each person once.',
  });
export const briefingListQuerySchema = z
  .object({
    ...page,
    studentId: idSchema.optional(),
    status: z.enum(['draft', 'nurse_approved', 'distributed', 'archived']).optional(),
  })
  .strict();

// ---- Staff plan questions -----------------------------------------------------------------------
export const staffQuestionCreateSchema = z.object({ studentId: idSchema, question: required(2000) }).strict();
export const staffQuestionReviewSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    answer: text(6000).default(''),
    citations: z.array(pid).max(30).default([]),
    notInPlan: z.boolean().default(false),
    note: text(1000).default(''),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.decision === 'reject' && !v.note)
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Say why it is not approved.' });
    if (v.decision === 'approve') {
      if (!v.answer) ctx.addIssue({ code: 'custom', path: ['answer'], message: 'Write the answer.' });
      if (!v.notInPlan && !v.citations.length)
        ctx.addIssue({
          code: 'custom',
          path: ['citations'],
          message: 'Cite the plan paragraphs it relies on.',
        });
      if (v.notInPlan && v.citations.length)
        ctx.addIssue({
          code: 'custom',
          path: ['citations'],
          message: 'An answer outside the plan cites nothing.',
        });
    }
  });
export const staffQuestionListQuerySchema = z
  .object({
    ...page,
    scope: z.enum(['mine', 'review']).default('mine'),
    status: z.enum(['private_draft', 'submitted', 'approved', 'rejected']).optional(),
  })
  .strict();
