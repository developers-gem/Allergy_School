// @ts-check
import { z } from 'zod';

export const taskReviewEntrySchema = z
  .object({
    details: z.string().trim().min(1).max(2400),
    completionNotes: z.string().trim().min(1).max(2400),
    completed: z.boolean(),
  })
  .strict();
export const taskBlockerInputSchema = z
  .object({ tasks: z.array(taskReviewEntrySchema).min(1).max(20), confirmedNonPersonal: z.literal(true) })
  .strict();
const refs = z.array(z.number().int().min(1)).min(1).max(20);
export const taskBlockerOutputSchema = z
  .object({
    blockers: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(300),
            observation: z.string().trim().min(1).max(1600),
            taskNumbers: refs.min(2),
          })
          .strict(),
      )
      .max(8),
    nextSteps: z
      .array(
        z
          .object({
            suggestion: z.string().trim().min(1).max(1600),
            rationale: z.string().trim().min(1).max(1600),
            taskNumbers: refs,
          })
          .strict(),
      )
      .max(8),
    limitations: z.array(z.string().trim().min(1).max(1600)).min(1).max(8),
  })
  .strict();

/** A recurring blocker needs ≥2 distinct real tasks; every reference must exist. */
export function validateTaskBlockerReview(input, taskCount) {
  const result = taskBlockerOutputSchema.parse(input);
  for (const item of [...result.blockers, ...result.nextSteps]) {
    if (
      new Set(item.taskNumbers).size !== item.taskNumbers.length ||
      item.taskNumbers.some((n) => n > taskCount)
    ) {
      throw new Error('The review references unavailable or duplicate tasks.');
    }
  }
  return result;
}
