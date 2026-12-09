// @ts-check
import {
  planAnswerSchema,
  planQuestionCloseSchema,
  planQuestionInputSchema,
  planQuestionListQuerySchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as svc from './plan-questions.service.js';

const tag = 'Plan questions';
const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const questionParams = schoolParams.extend({ questionId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerPlanQuestionRoutes(route) {
  // ---- Families: question, status and RELEASED answer only ----
  route({
    method: 'post',
    path: '/schools/:schoolId/family/students/:studentId/plan-questions',
    access: 'school',
    permission: 'planQuestion.ask',
    tag,
    params: studentParams,
    body: planQuestionInputSchema,
    status: 201,
    summary: 'Family: ask a question about a linked child’s approved plan',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.askQuestion({ tenant, userId: auth.userId, studentId: params.studentId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/family/students/:studentId/plan-questions',
    access: 'school',
    permission: 'planQuestion.ask',
    tag,
    params: studentParams,
    summary: 'Family: your questions and released answers (never drafts)',
    handler: ({ tenant, auth, params }) => svc.familyQuestions(tenant, auth.userId, params.studentId),
  });

  // ---- Staff ----
  route({
    method: 'get',
    path: '/schools/:schoolId/plan-questions',
    access: 'school',
    permission: 'planQuestion.draft',
    tag,
    params: schoolParams,
    query: planQuestionListQuerySchema,
    summary: 'Questions waiting for an answer (or by status), for students in your scope',
    handler: async ({ tenant, query }) => {
      const { items, total } = await svc.listQueue(tenant, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/plan-questions/:questionId',
    access: 'school',
    permission: 'planQuestion.draft',
    tag,
    params: questionParams,
    summary: 'A question with the approved plan paragraphs, the working draft and any released answer',
    handler: ({ tenant, params }) => svc.getForStaff(tenant, params.questionId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-questions/:questionId/draft',
    access: 'school',
    permission: 'planQuestion.draft',
    tag,
    params: questionParams,
    summary: 'Ask the AI for a draft answer grounded in the approved plan (staff review required)',
    handler: ({ tenant, auth, params, req }) =>
      svc.generateDraft({ tenant, questionId: params.questionId, actorId: auth.userId, req }),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/plan-questions/:questionId/draft',
    access: 'school',
    permission: 'planQuestion.draft',
    tag,
    params: questionParams,
    body: planAnswerSchema,
    summary: 'Save the working answer with its plan citations',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.saveDraft({ tenant, questionId: params.questionId, body, actorId: auth.userId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-questions/:questionId/release',
    access: 'school',
    permission: 'planQuestion.release',
    tag,
    params: questionParams,
    summary: 'Release the saved answer to the family',
    handler: ({ tenant, auth, params, req }) =>
      svc.releaseAnswer({ tenant, questionId: params.questionId, actorId: auth.userId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-questions/:questionId/close',
    access: 'school',
    permission: 'planQuestion.draft',
    tag,
    params: questionParams,
    body: planQuestionCloseSchema,
    summary: 'Close a question without an answer (for example, answered in person)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.closeQuestion({
        tenant,
        questionId: params.questionId,
        reason: body.reason,
        actorId: auth.userId,
        req,
      }),
  });
}
