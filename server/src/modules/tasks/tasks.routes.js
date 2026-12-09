// @ts-check
import {
  taskAnalysisListQuerySchema,
  taskAnalysisSchema,
  taskAttachmentSchema,
  taskCommentSchema,
  taskCreateSchema,
  taskListQuerySchema,
  taskStatusSchema,
  taskUpdateSchema,
} from '@allergy-school/shared';
import { z } from 'zod';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as analysis from './task-analysis.service.js';
import * as svc from './tasks.service.js';

const tag = 'Tasks';
const taskParams = schoolParams.extend({ taskId: objectIdSchema }).strict();
const kindParams = schoolParams.extend({ kind: z.enum(['blockers', 'priorities']) }).strict();
const analysisParams = kindParams.extend({ analysisId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerTaskRoutes(route) {
  // Analyses first, so `/tasks/analysis/...` is never read as a task id.
  route({
    method: 'post',
    path: '/schools/:schoolId/tasks/analysis/:kind',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: kindParams,
    body: taskAnalysisSchema,
    status: 201,
    summary: 'AI blocker or priority analysis of selected tasks (read-only: it never changes a task)',
    handler: ({ tenant, auth, params, body, req }) =>
      analysis.runAnalysis({ tenant, userId: auth.userId, kind: params.kind, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/analysis/:kind',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: kindParams,
    query: taskAnalysisListQuerySchema,
    summary: 'Saved analyses of one kind, newest first',
    handler: async ({ tenant, params, query }) => {
      const { items, total } = await analysis.listAnalyses(tenant, params.kind, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/analysis/:kind/:analysisId',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: analysisParams,
    summary: 'One saved analysis',
    handler: ({ tenant, params }) => analysis.getAnalysis(tenant, params.analysisId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/assignees',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: schoolParams,
    summary: 'Staff a task can be assigned to',
    handler: ({ tenant }) => svc.assignableMembers(tenant),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: schoolParams,
    query: taskListQuerySchema,
    summary: 'Tasks: every task for managers, otherwise your own',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await svc.listTasks(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/tasks',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: schoolParams,
    body: taskCreateSchema,
    status: 201,
    summary: 'Create a task (by hand, or from an insight, a signed incident or an analysis)',
    handler: ({ tenant, auth, body, req }) => svc.createTask({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/:taskId',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    summary: 'One task with its attachments',
    handler: ({ tenant, auth, params }) => svc.getTask(tenant, auth.userId, params.taskId),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId/tasks/:taskId',
    access: 'school',
    permission: 'task.manage',
    tag,
    params: taskParams,
    body: taskUpdateSchema,
    summary: 'Edit an open task (each change is written to its history)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.updateTask({ tenant, userId: auth.userId, taskId: params.taskId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/tasks/:taskId/status',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    body: taskStatusSchema,
    summary: 'Move a task to another status (only allowed moves; blocked and cancelled need a reason)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.changeStatus({ tenant, userId: auth.userId, taskId: params.taskId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/:taskId/comments',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    summary: 'Comments on a task',
    handler: ({ tenant, auth, params }) => svc.listComments(tenant, auth.userId, params.taskId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/tasks/:taskId/comments',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    body: taskCommentSchema,
    status: 201,
    summary: 'Comment on a task',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.addComment({ tenant, userId: auth.userId, taskId: params.taskId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/tasks/:taskId/history',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    summary: 'The append-only history of a task',
    handler: ({ tenant, auth, params }) => svc.listHistory(tenant, auth.userId, params.taskId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/tasks/:taskId/attachments',
    access: 'school',
    permission: 'task.update_own',
    tag,
    params: taskParams,
    body: taskAttachmentSchema,
    status: 201,
    summary: 'Attach a finished task_attachment upload',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.addAttachment({ tenant, userId: auth.userId, taskId: params.taskId, body, req }),
  });
}
