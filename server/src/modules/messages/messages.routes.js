// @ts-check
import { z } from 'zod';
import {
  messageBodySchema,
  messageListQuerySchema,
  threadCreateSchema,
  threadListQuerySchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as svc from './messages.service.js';

const tag = 'Messages';
const threadParams = schoolParams.extend({ threadId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerMessageRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/threads',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    query: threadListQuerySchema,
    summary: 'Conversations I can see, most recent first (with my unread count per thread)',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await svc.listThreads(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/threads',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    body: threadCreateSchema,
    status: 201,
    summary: 'Start a conversation about a student (family or staff) with a first message',
    handler: ({ tenant, auth, body, req }) => svc.createThread({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/threads/:threadId',
    access: 'school',
    permission: 'school.read',
    tag,
    params: threadParams,
    summary: 'One conversation',
    handler: ({ tenant, auth, params }) => svc.getThread(tenant, auth.userId, params.threadId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/threads/:threadId/messages',
    access: 'school',
    permission: 'school.read',
    tag,
    params: threadParams,
    query: messageListQuerySchema,
    summary: 'Messages, oldest first within the page; pass before=<messageId> for older ones',
    handler: ({ tenant, auth, params, query }) =>
      svc.listMessages(tenant, auth.userId, params.threadId, query),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/threads/:threadId/messages',
    access: 'school',
    permission: 'school.read',
    tag,
    params: threadParams,
    body: messageBodySchema,
    status: 201,
    summary: 'Send a message',
    handler: ({ tenant, auth, params, body }) =>
      svc.postMessage({ tenant, userId: auth.userId, threadId: params.threadId, body }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/threads/:threadId/read',
    access: 'school',
    permission: 'school.read',
    tag,
    params: threadParams,
    summary: 'Mark a conversation as read',
    handler: ({ tenant, auth, params }) => svc.markThreadRead(tenant, auth.userId, params.threadId),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/messaging/colleagues',
    access: 'school',
    permission: 'student.read',
    tag,
    params: schoolParams,
    query: z.object({ studentId: objectIdSchema }).strict(),
    summary: 'Staff who can see a student (for starting a staff conversation)',
    handler: ({ tenant, auth, query }) => svc.colleaguesFor(tenant, auth.userId, query.studentId),
  });
}
