import { expect, it } from 'vitest';
import { taskSchema } from '../operational-tasks.js';

it('requires an owner and valid due date', () => {
  const task = { title: 'Review shift handover', ownerId: 'aaaaaaaaaaaaaaaaaaaaaaaa', dueDate: '2026-11-20' };
  expect(taskSchema.parse(task)).toEqual(task);
  expect(taskSchema.safeParse({ ...task, ownerId: '' }).success).toBe(false);
  expect(taskSchema.safeParse({ ...task, dueDate: '2026-02-30' }).success).toBe(false);
  expect(taskSchema.safeParse({ ...task, title: ' ' }).success).toBe(false);
});
