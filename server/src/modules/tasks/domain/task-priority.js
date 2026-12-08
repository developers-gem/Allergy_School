// @ts-check
import { z } from 'zod';
import { isoDateSchema } from './operational-tasks.js';

export const taskPriorityEntrySchema = z
  .object({
    details: z.string().trim().min(1).max(2400),
    dueDate: isoDateSchema,
    status: z.enum(['not_started', 'in_progress', 'blocked', 'completed']),
  })
  .strict();
export const taskPriorityInputSchema = z
  .object({ tasks: z.array(taskPriorityEntrySchema).min(1).max(20), confirmedNonPersonal: z.literal(true) })
  .strict();

/** Deterministic UTC deadline evidence. Today's deadline is not overdue; completed tasks never are. */
export function taskPriorityEvidence(tasks, asOf) {
  isoDateSchema.parse(asOf);
  return tasks.map((task, i) => {
    const daysUntilDue = Math.round((Date.parse(task.dueDate) - Date.parse(asOf)) / 86400000);
    return {
      taskNumber: i + 1,
      ...task,
      daysUntilDue,
      overdue: task.status !== 'completed' && daysUntilDue < 0,
    };
  });
}

const taskPriorityOutputSchema = z
  .object({
    priorities: z
      .array(
        z
          .object({
            taskNumber: z.number().int().min(1).max(20),
            risk: z.enum(['at_risk', 'watch', 'no_signal']),
            rationale: z.string().trim().min(1).max(1600),
            nextStep: z.string().trim().min(1).max(1600),
          })
          .strict(),
      )
      .max(20),
    limitations: z.array(z.string().trim().min(1).max(1600)).min(1).max(8),
  })
  .strict();

/** Every unfinished task ranked exactly once; overdue or blocked tasks must be at_risk. */
export function validateTaskPriorityReview(input, evidence) {
  const review = taskPriorityOutputSchema.parse(input);
  const active = evidence.filter((task) => task.status !== 'completed');
  const numbers = new Set(review.priorities.map((item) => item.taskNumber));
  if (
    numbers.size !== review.priorities.length ||
    review.priorities.length !== active.length ||
    active.some((task) => !numbers.has(task.taskNumber))
  ) {
    throw new Error('Priority review must cover each unfinished task exactly once.');
  }
  for (const item of review.priorities) {
    const task = active.find((t) => t.taskNumber === item.taskNumber);
    if (!task || ((task.overdue || task.status === 'blocked') && item.risk !== 'at_risk'))
      throw new Error('Priority review contradicts task status or due-date evidence.');
  }
  return review;
}
