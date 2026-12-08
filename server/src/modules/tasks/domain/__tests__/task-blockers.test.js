import { expect, it } from 'vitest';
import { taskBlockerInputSchema, validateTaskBlockerReview } from '../task-blockers.js';

const result = {
  blockers: [
    { title: 'Scheduling', observation: 'Both notes report conflicting schedules.', taskNumbers: [1, 2] },
  ],
  nextSteps: [{ suggestion: 'Review schedules', rationale: 'Check reported conflicts', taskNumbers: [1] }],
  limitations: ['Self-reported notes.'],
};
it('requires task details, completion notes and privacy confirmation', () => {
  const tasks = [
    { details: 'Schedule briefing', completionNotes: 'Pending schedule approval', completed: false },
  ];
  expect(taskBlockerInputSchema.safeParse({ tasks, confirmedNonPersonal: true }).success).toBe(true);
  expect(taskBlockerInputSchema.safeParse({ tasks, confirmedNonPersonal: false }).success).toBe(false);
  expect(
    taskBlockerInputSchema.safeParse({
      tasks: [{ ...tasks[0], completionNotes: '' }],
      confirmedNonPersonal: true,
    }).success,
  ).toBe(false);
});
it('requires two distinct real tasks for a recurring blocker', () => {
  expect(validateTaskBlockerReview(result, 2).blockers[0]?.taskNumbers).toEqual([1, 2]);
  expect(() => validateTaskBlockerReview(result, 1)).toThrow();
  expect(() =>
    validateTaskBlockerReview({ ...result, blockers: [{ ...result.blockers[0], taskNumbers: [1, 1] }] }, 2),
  ).toThrow();
  expect(() =>
    validateTaskBlockerReview({ ...result, blockers: [{ ...result.blockers[0], taskNumbers: [1] }] }, 2),
  ).toThrow();
});
it('allows no recurring blockers and requires grounded next steps', () => {
  expect(validateTaskBlockerReview({ ...result, blockers: [] }, 1).blockers).toEqual([]);
  expect(() =>
    validateTaskBlockerReview({ ...result, nextSteps: [{ ...result.nextSteps[0], taskNumbers: [3] }] }, 2),
  ).toThrow();
});
