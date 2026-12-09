// @ts-check
import { z } from 'zod';
import { ENROLLMENT_STATUSES, GRADES, GROUP_KINDS, GUARDIAN_RELATIONSHIPS } from '../constants.js';

/** 24-hex identifier as sent over the API. */
export const idSchema = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid identifier.');
const enumOf = (values) => z.enum(/** @type {[string, ...string[]]} */ (values));
const name = (max = 80) => z.string().trim().min(1, 'Required.').max(max);

/** Calendar date without a time zone (YYYY-MM-DD), validated as a real date. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Enter a real date.');

export const gradeSchema = enumOf(GRADES);

// ---- School structure -------------------------------------------------------------------------
export const departmentInputSchema = z.object({ name: name(100) }).strict();
export const classroomInputSchema = z
  .object({
    name: name(100),
    grade: gradeSchema.nullable().optional(),
    academicYear: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{4}$/, 'Use the format 2026-2027.')
      .optional(),
  })
  .strict();
export const groupInputSchema = z
  .object({ name: name(100), kind: enumOf(GROUP_KINDS).default('custom') })
  .strict();

// ---- Students ----------------------------------------------------------------------------------
export const emergencyContactSchema = z
  .object({
    name: name(120),
    relationship: z.string().trim().max(60).default(''),
    phone: z.string().trim().min(3, 'Enter a phone number.').max(32),
    priority: z.number().int().min(1).max(9).default(1),
  })
  .strict();

export const studentInputSchema = z
  .object({
    studentNumber: z
      .string()
      .trim()
      .min(1, 'Required.')
      .max(40)
      .regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, dots, dashes or underscores.'),
    firstName: name(),
    lastName: name(),
    preferredName: z.string().trim().max(80).default(''),
    dateOfBirth: isoDateSchema.nullable().default(null),
    grade: gradeSchema.nullable().default(null),
    classroomId: idSchema.nullable().default(null),
    groupIds: z.array(idSchema).max(30).default([]),
    enrollmentStatus: enumOf(ENROLLMENT_STATUSES).default('enrolled'),
    emergencyContacts: z.array(emergencyContactSchema).max(6).default([]),
    notes: z.string().trim().max(4000).default(''),
  })
  .strict();

/** PATCH: every field optional, no defaults applied. */
export const studentPatchSchema = z
  .object({
    studentNumber: studentInputSchema.shape.studentNumber,
    firstName: name(),
    lastName: name(),
    preferredName: z.string().trim().max(80),
    dateOfBirth: isoDateSchema.nullable(),
    grade: gradeSchema.nullable(),
    classroomId: idSchema.nullable(),
    groupIds: z.array(idSchema).max(30),
    enrollmentStatus: enumOf(ENROLLMENT_STATUSES),
    emergencyContacts: z.array(emergencyContactSchema).max(6),
    notes: z.string().trim().max(4000),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field.');

export const guardianLinkInputSchema = z
  .object({
    membershipId: idSchema,
    relationship: enumOf(GUARDIAN_RELATIONSHIPS).default('parent'),
    isPrimary: z.boolean().default(false),
    receivesNotifications: z.boolean().default(true),
    canSubmitUpdates: z.boolean().default(true),
  })
  .strict();
export const guardianLinkPatchSchema = z
  .object({
    relationship: enumOf(GUARDIAN_RELATIONSHIPS),
    isPrimary: z.boolean(),
    receivesNotifications: z.boolean(),
    canSubmitUpdates: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field.');

/** Links attached to a guardian invitation, created when the invitation is accepted. */
export const invitationStudentLinkSchema = z
  .object({ studentId: idSchema, relationship: enumOf(GUARDIAN_RELATIONSHIPS).default('parent') })
  .strict();
