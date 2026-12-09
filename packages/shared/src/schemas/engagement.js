// @ts-check
import { z } from 'zod';
import {
  LANGUAGE_CODES,
  MESSAGE_MAX_LENGTH,
  NOTIFICATION_TYPE_KEYS,
  THREAD_KINDS,
  TRAINING_ASSIGNABLE_ROLES,
  TRAINING_CATEGORIES,
} from '../constants.js';
import { idSchema, isoDateSchema } from './students.js';

const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const text = (max) => z.string().trim().max(max);
const required = (max) => z.string().trim().min(1, 'Required.').max(max);
const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

// ---- Notifications ----------------------------------------------------------------------------
export const notificationListQuerySchema = z
  .object({ ...page, unread: z.enum(['true', 'false']).optional() })
  .strict();
export const notificationPreferencesSchema = z
  .object({
    email: z.partialRecord(enumOf(NOTIFICATION_TYPE_KEYS), z.boolean()).default({}),
    inApp: z.partialRecord(enumOf(NOTIFICATION_TYPE_KEYS), z.boolean()).default({}),
  })
  .strict();

// ---- Messaging --------------------------------------------------------------------------------
export const messageBodySchema = z.object({ body: required(MESSAGE_MAX_LENGTH) }).strict();
export const threadCreateSchema = z
  .object({
    kind: enumOf(THREAD_KINDS),
    studentId: idSchema,
    subject: required(160),
    body: required(MESSAGE_MAX_LENGTH),
    /** Staff threads only: the other staff members (membership ids) to include. */
    participantMembershipIds: z.array(idSchema).max(20).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'staff_internal' && v.participantMembershipIds.length === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['participantMembershipIds'],
        message: 'Choose at least one colleague.',
      });
    if (v.kind === 'family_school' && v.participantMembershipIds.length)
      ctx.addIssue({
        code: 'custom',
        path: ['participantMembershipIds'],
        message: 'Family threads include the family automatically.',
      });
  });
export const threadListQuerySchema = z
  .object({ ...page, studentId: idSchema.optional(), kind: enumOf(THREAD_KINDS).optional() })
  .strict();
export const messageListQuerySchema = z
  .object({ before: idSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
  .strict();

// ---- Training ---------------------------------------------------------------------------------
const optionSchema = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,20}$/), text: required(300) }).strict();
const questionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]{1,20}$/),
    prompt: required(500),
    options: z.array(optionSchema).min(2).max(6),
    correctOptionIds: z.array(z.string()).min(1).max(6),
  })
  .strict()
  .superRefine((q, ctx) => {
    const ids = q.options.map((o) => o.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Option ids must be unique.' });
    if (q.correctOptionIds.some((c) => !ids.includes(c)))
      ctx.addIssue({
        code: 'custom',
        path: ['correctOptionIds'],
        message: 'Correct answers must be options.',
      });
  });
const moduleSchema = z
  .object({
    title: required(160),
    body: required(20000),
    durationMinutes: z.number().int().min(1).max(240).default(5),
    questions: z.array(questionSchema).max(20).default([]),
  })
  .strict();

export const courseInputSchema = z
  .object({
    title: required(160),
    category: enumOf(TRAINING_CATEGORIES).default('allergy_awareness'),
    description: text(2000).default(''),
    audienceRoles: z.array(enumOf(TRAINING_ASSIGNABLE_ROLES)).max(4).default([]),
    /** null: completions never expire. */
    renewalIntervalMonths: z.number().int().min(1).max(60).nullable().default(12),
    passMark: z.number().int().min(1).max(100).default(80),
    modules: z.array(moduleSchema).min(1).max(30),
  })
  .strict()
  .superRefine((c, ctx) => {
    const ids = c.modules.flatMap((m) => m.questions.map((q) => q.id));
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: 'custom',
        path: ['modules'],
        message: 'Question ids must be unique across the course.',
      });
  });

export const courseListQuerySchema = z
  .object({ ...page, status: z.enum(['draft', 'published', 'archived']).optional() })
  .strict();
export const assignmentInputSchema = z
  .object({
    courseId: idSchema,
    target: z.discriminatedUnion('type', [
      z.object({ type: z.literal('member'), membershipId: idSchema }).strict(),
      z.object({ type: z.literal('role'), role: enumOf(TRAINING_ASSIGNABLE_ROLES) }).strict(),
    ]),
    dueDate: isoDateSchema,
  })
  .strict();
export const attemptInputSchema = z
  .object({
    answers: z
      .array(
        z.object({ questionId: z.string().max(20), optionIds: z.array(z.string().max(20)).max(6) }).strict(),
      )
      .max(200),
  })
  .strict();
export const completionVoidSchema = z.object({ reason: required(500) }).strict();
export const complianceQuerySchema = z.object({ courseId: idSchema.optional() }).strict();

// ---- Plan questions ---------------------------------------------------------------------------
export const planQuestionInputSchema = z
  .object({
    language: enumOf(LANGUAGE_CODES).default('en'),
    question: required(2000),
  })
  .strict();
const citationsSchema = z.array(z.string().min(1).max(40)).max(30);
export const planAnswerSchema = z
  .object({
    text: required(6000),
    citations: citationsSchema.default([]),
    notInPlan: z.boolean().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.notInPlan && v.citations.length === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['citations'],
        message: 'Cite the plan paragraphs, or mark the answer as not in the plan.',
      });
    if (new Set(v.citations).size !== v.citations.length)
      ctx.addIssue({ code: 'custom', path: ['citations'], message: 'Cite each paragraph once.' });
  });
export const planQuestionCloseSchema = z.object({ reason: required(500) }).strict();
export const planQuestionListQuerySchema = z
  .object({ ...page, status: z.enum(['submitted', 'drafted', 'released', 'closed']).optional() })
  .strict();

// ---- Plan translations ------------------------------------------------------------------------
export const translationCreateSchema = z
  .object({ language: enumOf(LANGUAGE_CODES.filter((c) => c !== 'en')) })
  .strict();
export const translationParagraphSchema = z.object({ finalText: required(4000) }).strict();
export const translationOverrideSchema = z.object({ reason: required(500) }).strict();
export const translationListQuerySchema = z
  .object({ ...page, status: z.enum(['draft', 'approved', 'released', 'superseded']).optional() })
  .strict();
