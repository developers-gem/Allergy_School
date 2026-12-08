import { expect, it } from 'vitest';
import {
  taskPriorityEvidence,
  taskPriorityInputSchema,
  validateTaskPriorityReview,
} from '../task-priority.js';

const tasks = [
  { details: 'Schedule briefing', dueDate: '2026-11-15', status: 'not_started' },
  { details: 'Review schedule', dueDate: '2026-11-16', status: 'in_progress' },
  { details: 'Completed audit', dueDate: '2026-11-10', status: 'completed' },
];
const evidence = taskPriorityEvidence(tasks, '2026-11-16');
const output = {
  priorities: [
    { taskNumber: 1, risk: 'at_risk', rationale: 'Overdue', nextStep: 'Review schedule' },
    { taskNumber: 2, risk: 'watch', rationale: 'Due today', nextStep: 'Confirm progress' },
  ],
  limitations: ['Capacity unknown'],
};
it('requires real due dates and a provided status', () => {
  expect(taskPriorityInputSchema.safeParse({ tasks, confirmedNonPersonal: true }).success).toBe(true);
  expect(
    taskPriorityInputSchema.safeParse({
      tasks: [{ ...tasks[0], dueDate: '2026-02-30' }],
      confirmedNonPersonal: true,
    }).success,
  ).toBe(false);
  expect(
    taskPriorityInputSchema.safeParse({
      tasks: [{ ...tasks[0], status: 'unknown' }],
      confirmedNonPersonal: true,
    }).success,
  ).toBe(false);
});
it("computes UTC deadline evidence without flagging completed tasks or today's deadline as overdue", () => {
  expect(evidence.map((task) => [task.daysUntilDue, task.overdue])).toEqual([
    [-1, true],
    [0, false],
    [-6, false],
  ]);
});
it('ranks each unfinished task once and excludes completed tasks', () => {
  expect(validateTaskPriorityReview(output, evidence).priorities.map((item) => item.taskNumber)).toEqual([
    1, 2,
  ]);
  for (const priorities of [
    [output.priorities[0]],
    [output.priorities[0], output.priorities[0]],
    [output.priorities[0], { ...output.priorities[1], taskNumber: 3 }],
  ]) {
    expect(() => validateTaskPriorityReview({ ...output, priorities }, evidence)).toThrow();
  }
});
it('requires overdue and blocked tasks to be identified as at risk', () => {
  expect(() =>
    validateTaskPriorityReview(
      { ...output, priorities: output.priorities.map((item) => ({ ...item, risk: 'no_signal' })) },
      evidence,
    ),
  ).toThrow();
  const blocked = taskPriorityEvidence(
    [{ details: 'Review schedule', dueDate: '2026-11-16', status: 'blocked' }],
    '2026-11-16',
  );
  expect(() =>
    validateTaskPriorityReview(
      { ...output, priorities: [{ ...output.priorities[0], risk: 'watch' }] },
      blocked,
    ),
  ).toThrow();
});
