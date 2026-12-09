// @ts-check
import { z } from 'zod';
import {
  translationCreateSchema,
  translationOverrideSchema,
  translationParagraphSchema,
} from '@allergy-school/shared';
import { schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import * as svc from './translations.service.js';

const tag = 'Plan translations';
const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const translationParams = schoolParams.extend({ translationId: objectIdSchema }).strict();
const paragraphParams = translationParams.extend({ pid: z.string().min(1).max(40) }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerTranslationRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId/plan-translations',
    access: 'school',
    permission: 'translation.generate',
    tag,
    params: studentParams,
    summary: 'Translations of a student’s plan (all statuses)',
    handler: ({ tenant, params }) => svc.listForStudent(tenant, params.studentId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/students/:studentId/plan-translations',
    access: 'school',
    permission: 'translation.generate',
    tag,
    params: studentParams,
    body: translationCreateSchema,
    status: 201,
    summary: 'Start a translation of the current approved plan (AI suggestion when available)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.createTranslation({
        tenant,
        studentId: params.studentId,
        language: body.language,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/plan-translations/:translationId',
    access: 'school',
    permission: 'translation.generate',
    tag,
    params: translationParams,
    summary: 'A translation with source text, suggestions, fidelity flags and overrides',
    handler: ({ tenant, params }) => svc.getTranslation(tenant, params.translationId),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/plan-translations/:translationId/paragraphs/:pid',
    access: 'school',
    permission: 'translation.generate',
    tag,
    params: paragraphParams,
    body: translationParagraphSchema,
    summary: 'Save the reviewed text of one paragraph (fidelity is re-checked)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.editParagraph({
        tenant,
        translationId: params.translationId,
        pid: params.pid,
        finalText: body.finalText,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-translations/:translationId/paragraphs/:pid/override',
    access: 'school',
    permission: 'translation.approve',
    tag,
    params: paragraphParams,
    body: translationOverrideSchema,
    summary: 'Accept a flagged paragraph as written, with a reason',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.overrideParagraph({
        tenant,
        translationId: params.translationId,
        pid: params.pid,
        reason: body.reason,
        actorId: auth.userId,
        req,
      }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-translations/:translationId/approve',
    access: 'school',
    permission: 'translation.approve',
    tag,
    params: translationParams,
    summary: 'Approve (blocked while any paragraph is empty or has an unresolved fidelity flag)',
    handler: ({ tenant, auth, params, req }) =>
      svc.approveTranslation({ tenant, translationId: params.translationId, actorId: auth.userId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/plan-translations/:translationId/release',
    access: 'school',
    permission: 'translation.approve',
    tag,
    params: translationParams,
    summary: 'Release an approved translation to the child’s families',
    handler: ({ tenant, auth, params, req }) =>
      svc.releaseTranslation({ tenant, translationId: params.translationId, actorId: auth.userId, req }),
  });
  route({
    method: 'delete',
    path: '/schools/:schoolId/plan-translations/:translationId',
    access: 'school',
    permission: 'translation.generate',
    tag,
    params: translationParams,
    summary: 'Discard a draft translation',
    handler: ({ tenant, auth, params, req }) =>
      svc.discardTranslation({ tenant, translationId: params.translationId, actorId: auth.userId, req }),
  });

  route({
    method: 'get',
    path: '/schools/:schoolId/family/students/:studentId/plan-translations',
    access: 'school',
    permission: 'school.read',
    tag,
    params: studentParams,
    summary: 'Family: released translations of a linked child’s current plan',
    handler: ({ tenant, auth, params }) => svc.familyTranslations(tenant, auth.userId, params.studentId),
  });
}
