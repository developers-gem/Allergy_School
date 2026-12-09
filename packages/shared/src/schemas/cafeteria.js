// @ts-check
import { z } from 'zod';
import { CAFETERIA_DECISIONS, LABEL_SOURCES, MEAL_PERIODS } from '../constants.js';
import { idSchema, isoDateSchema } from './students.js';

const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const text = (max) => z.string().trim().max(max);
const required = (max) => z.string().trim().min(1, 'Required.').max(max);
const allergenList = z.array(required(80)).max(30);

// ---- Menu items -------------------------------------------------------------------------------
export const menuItemInputSchema = z
  .object({
    name: required(160),
    servedOn: isoDateSchema,
    mealPeriod: enumOf(MEAL_PERIODS).default('lunch'),
    ingredientsText: text(12000).default(''),
    declaredAllergens: allergenList.default([]),
    notes: text(1000).default(''),
  })
  .strict();

export const menuItemPatchSchema = z
  .object({
    name: required(160),
    servedOn: isoDateSchema,
    mealPeriod: enumOf(MEAL_PERIODS),
    ingredientsText: text(12000),
    declaredAllergens: allergenList,
    notes: text(1000),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field.');

export const menuListQuerySchema = z
  .object({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

// ---- Labels and reviews -----------------------------------------------------------------------
export const labelCreateSchema = z
  .object({
    source: enumOf(LABEL_SOURCES),
    productName: text(200).default(''),
    brand: text(120).default(''),
    /** Pasted or typed ingredient text (pasted and manual sources). */
    rawText: text(12000).default(''),
    /** A ready `cafeteria_label` file (photo source). */
    imageFileId: idSchema.optional(),
    menuItemId: idSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.source === 'photo' && !v.imageFileId)
      ctx.addIssue({ code: 'custom', path: ['imageFileId'], message: 'Upload a photo of the label.' });
    if (v.source !== 'photo' && v.imageFileId)
      ctx.addIssue({ code: 'custom', path: ['imageFileId'], message: 'Only used for photos.' });
    if (v.source === 'pasted' && !v.rawText)
      ctx.addIssue({ code: 'custom', path: ['rawText'], message: 'Paste the ingredient list.' });
  });

/**
 * A person confirms (or corrects) the ingredient text. Only confirmed text is checked against
 * allergies and used for a decision; an AI draft on its own never is.
 */
export const reviewConfirmSchema = z
  .object({
    productName: text(200).default(''),
    ingredientsText: required(12000),
    allergenStatement: text(4000).default(''),
    /** The reviewer read the whole label (or full ingredient list) and it was legible. */
    readable: z.boolean(),
    /** The reviewer looked at the AI draft, if there was one, before confirming. */
    acknowledgedAiDraft: z.boolean().default(false),
  })
  .strict();

export const decisionInputSchema = z
  .object({
    decision: enumOf(CAFETERIA_DECISIONS),
    notes: text(1000).default(''),
    /** Client-generated key: retrying the same request never records a second decision. */
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, 'Invalid idempotency key.'),
  })
  .strict();

export const escalationResolveSchema = z.object({ resolutionNotes: required(1000) }).strict();

export const reviewListQuerySchema = z
  .object({
    status: z.enum(['ready_for_review', 'confirmed', 'decided', 'escalated']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const escalationListQuerySchema = z
  .object({
    status: z.enum(['open', 'acknowledged', 'resolved']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
