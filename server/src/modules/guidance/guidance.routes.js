// @ts-check
import {
  briefingApproveSchema,
  briefingCreateSchema,
  briefingDistributeSchema,
  briefingLabelsSchema,
  briefingListQuerySchema,
  guideCreateSchema,
  guideListQuerySchema,
  guideSectionsSchema,
  staffQuestionCreateSchema,
  staffQuestionListQuerySchema,
  staffQuestionReviewSchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as briefings from './briefings.service.js';
import * as guides from './guides.service.js';
import * as questions from './staff-questions.service.js';

const guideParams = schoolParams.extend({ guideId: objectIdSchema }).strict();
const briefingParams = schoolParams.extend({ briefingId: objectIdSchema }).strict();
const questionParams = schoolParams.extend({ questionId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerGuidanceRoutes(route) {
  // ---- Emergency guides ----
  let tag = 'Emergency guides';
  route({
    method: 'get',
    path: '/schools/:schoolId/emergency-guides',
    access: 'school',
    permission: 'plan.read',
    tag,
    params: schoolParams,
    query: guideListQuerySchema,
    summary: 'Guides for students in scope (drafts only for people who draft or approve them)',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await guides.listGuides(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/emergency-guides',
    access: 'school',
    permission: 'guide.generate',
    tag,
    params: schoolParams,
    body: guideCreateSchema,
    status: 201,
    summary: 'Start a draft guide from the approved plan (AI may sort the paragraphs; it never writes text)',
    handler: ({ tenant, auth, body, req }) => guides.createGuide({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/emergency-guides/:guideId',
    access: 'school',
    permission: 'plan.read',
    tag,
    params: guideParams,
    summary: 'A guide with the plan’s own words, and who has acknowledged it',
    handler: ({ tenant, auth, params }) => guides.getGuide(tenant, auth.userId, params.guideId),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/emergency-guides/:guideId/sections',
    access: 'school',
    permission: 'guide.generate',
    tag,
    params: guideParams,
    body: guideSectionsSchema,
    summary: 'Sort the plan paragraphs of a draft guide (each paragraph exactly once)',
    handler: ({ tenant, auth, params, body, req }) =>
      guides.saveSections({ tenant, userId: auth.userId, guideId: params.guideId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/emergency-guides/:guideId/approve',
    access: 'school',
    permission: 'plan.approve',
    tag,
    params: guideParams,
    summary: 'Approve a draft guide (archives the previous one) and ask staff to acknowledge it',
    handler: ({ tenant, auth, params, req }) =>
      guides.approveGuide({ tenant, userId: auth.userId, guideId: params.guideId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/emergency-guides/:guideId/acknowledge',
    access: 'school',
    permission: 'guide.acknowledge',
    tag,
    params: guideParams,
    summary: 'Confirm you have read an approved guide',
    handler: ({ tenant, auth, params, req }) =>
      guides.acknowledgeGuide({ tenant, userId: auth.userId, guideId: params.guideId, req }),
  });

  // ---- Staff briefings ----
  tag = 'Staff briefings';
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-briefings/inbox',
    access: 'school',
    permission: 'briefing.receive',
    tag,
    params: schoolParams,
    query: briefingListQuerySchema,
    summary: 'Briefings sent to me',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await briefings.listBriefings(tenant, auth.userId, query, { inbox: true });
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-briefings/recipients',
    access: 'school',
    permission: 'briefing.approve',
    tag,
    params: schoolParams,
    summary: 'Staff a briefing can be sent to',
    handler: ({ tenant }) => briefings.briefingRecipients(tenant),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-briefings',
    access: 'school',
    permission: 'briefing.generate',
    tag,
    params: schoolParams,
    query: briefingListQuerySchema,
    summary: 'Briefings for students in scope',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await briefings.listBriefings(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-briefings',
    access: 'school',
    permission: 'briefing.generate',
    tag,
    params: schoolParams,
    body: briefingCreateSchema,
    status: 201,
    summary: 'Start a draft briefing for a role (AI may label paragraphs; it never writes text)',
    handler: ({ tenant, auth, body, req }) =>
      briefings.createBriefing({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-briefings/:briefingId',
    access: 'school',
    permission: 'briefing.receive',
    tag,
    params: briefingParams,
    summary: 'A briefing (managers see drafts and recipients; recipients see what was sent to them)',
    handler: ({ tenant, auth, params }) => briefings.getBriefing(tenant, auth.userId, params.briefingId),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/staff-briefings/:briefingId/labels',
    access: 'school',
    permission: 'briefing.generate',
    tag,
    params: briefingParams,
    body: briefingLabelsSchema,
    summary: 'Label the paragraphs of a draft briefing (each paragraph exactly once)',
    handler: ({ tenant, auth, params, body, req }) =>
      briefings.saveLabels({ tenant, userId: auth.userId, briefingId: params.briefingId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-briefings/:briefingId/approve',
    access: 'school',
    permission: 'briefing.approve',
    tag,
    params: briefingParams,
    body: briefingApproveSchema,
    summary: 'Nurse approval of a draft briefing',
    handler: ({ tenant, auth, params, req }) =>
      briefings.approveBriefing({ tenant, userId: auth.userId, briefingId: params.briefingId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-briefings/:briefingId/distribute',
    access: 'school',
    permission: 'briefing.approve',
    tag,
    params: briefingParams,
    body: briefingDistributeSchema,
    summary: 'Send an approved briefing to chosen staff',
    handler: ({ tenant, auth, params, body, req }) =>
      briefings.distributeBriefing({ tenant, userId: auth.userId, briefingId: params.briefingId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-briefings/:briefingId/acknowledge',
    access: 'school',
    permission: 'briefing.receive',
    tag,
    params: briefingParams,
    summary: 'Confirm you have read a briefing sent to you',
    handler: ({ tenant, auth, params, req }) =>
      briefings.acknowledgeBriefing({ tenant, userId: auth.userId, briefingId: params.briefingId, req }),
  });

  // ---- Staff plan questions ----
  tag = 'Staff plan questions';
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-plan-questions',
    access: 'school',
    permission: 'staffPlanQuestion.ask',
    tag,
    params: schoolParams,
    query: staffQuestionListQuerySchema,
    summary: 'My questions, or (scope=review) questions waiting for the nurse',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await questions.listQuestions(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-plan-questions',
    access: 'school',
    permission: 'staffPlanQuestion.ask',
    tag,
    params: schoolParams,
    body: staffQuestionCreateSchema,
    status: 201,
    summary: 'Ask about a student’s approved plan (refused during an active emergency)',
    handler: ({ tenant, auth, body, req }) =>
      questions.askQuestion({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/staff-plan-questions/:questionId',
    access: 'school',
    permission: 'staffPlanQuestion.ask',
    tag,
    params: questionParams,
    summary: 'A question with its unreviewed draft and any nurse review',
    handler: ({ tenant, auth, params }) => questions.getQuestion(tenant, auth.userId, params.questionId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-plan-questions/:questionId/submit',
    access: 'school',
    permission: 'staffPlanQuestion.ask',
    tag,
    params: questionParams,
    summary: 'Send my question to the nurse for review',
    handler: ({ tenant, auth, params, req }) =>
      questions.submitQuestion({ tenant, userId: auth.userId, questionId: params.questionId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/staff-plan-questions/:questionId/review',
    access: 'school',
    permission: 'staffPlanQuestion.approve',
    tag,
    params: questionParams,
    body: staffQuestionReviewSchema,
    summary: 'Approve an answer (edited, cited) or decline the question',
    handler: ({ tenant, auth, params, body, req }) =>
      questions.reviewQuestion({ tenant, userId: auth.userId, questionId: params.questionId, body, req }),
  });
}
