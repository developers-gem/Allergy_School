// @ts-check
import { z } from 'zod';

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Choose a valid due date.');

/** Prototype assignment shape (title, owner, due date). Phase 8 extends with priority, department, status. */
export const taskSchema = z.object({
  title: z.string().trim().min(1).max(1200),
  ownerId: z.string().regex(/^[a-fA-F0-9]{24}$/),
  dueDate: isoDateSchema,
});
