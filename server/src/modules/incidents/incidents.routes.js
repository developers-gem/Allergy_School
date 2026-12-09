// @ts-check
import {
  drillCancelSchema,
  drillCreateSchema,
  drillListQuerySchema,
  drillRecordSchema,
  emergencyStartSchema,
  emergencyStudentSearchSchema,
  incidentAddendumSchema,
  incidentCreateSchema,
  incidentEndSchema,
  incidentEventInputSchema,
  incidentListQuerySchema,
  incidentReportInputSchema,
  incidentSignSchema,
} from '@allergy-school/shared';
import { paged, schoolParams } from '../../http/route.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { pageMeta } from '../../utils/pagination.js';
import * as drills from './drills.service.js';
import * as svc from './incidents.service.js';

const tag = 'Incidents';
const incidentParams = schoolParams.extend({ incidentId: objectIdSchema }).strict();
const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();
const drillParams = schoolParams.extend({ drillId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerIncidentRoutes(route) {
  // ---- Emergency mode (no AI anywhere on these routes) ----
  route({
    method: 'get',
    path: '/schools/:schoolId/emergency/students',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: schoolParams,
    query: emergencyStudentSearchSchema,
    summary: 'Find an enrolled student to start emergency mode for (names, grade and class only)',
    handler: ({ tenant, query }) => svc.searchStudentsForEmergency(tenant, query),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/emergency',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: schoolParams,
    body: emergencyStartSchema,
    status: 201,
    summary: 'Start emergency mode for a student (or join the emergency already active for them)',
    handler: ({ tenant, auth, body, req }) => svc.startEmergency({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/incidents/:incidentId/emergency',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: incidentParams,
    summary: 'Emergency checklist: approved plan, verified allergies, contacts and the timeline',
    handler: ({ tenant, auth, params, req }) =>
      svc.getEmergencyView({ tenant, userId: auth.userId, incidentId: params.incidentId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents/:incidentId/events',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: incidentParams,
    body: incidentEventInputSchema,
    status: 201,
    summary: 'Record a step in the timeline (append-only; a retried clientEventId is recorded once)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.recordEvent({ tenant, userId: auth.userId, incidentId: params.incidentId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents/:incidentId/end',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: incidentParams,
    body: incidentEndSchema,
    summary: 'End emergency mode; the incident then waits for a signed report',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.endIncident({ tenant, userId: auth.userId, incidentId: params.incidentId, body, req }),
  });

  // ---- Incidents ----
  route({
    method: 'get',
    path: '/schools/:schoolId/incidents',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: schoolParams,
    query: incidentListQuerySchema,
    summary: 'Incidents: all for reviewers, otherwise the ones you started or recorded in',
    handler: async ({ tenant, auth, query }) => {
      const { items, total } = await svc.listIncidents(tenant, auth.userId, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: schoolParams,
    body: incidentCreateSchema,
    status: 201,
    summary: 'Report an incident or near miss after the fact',
    handler: ({ tenant, auth, body, req }) =>
      svc.createRetrospective({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/incidents/:incidentId',
    access: 'school',
    permission: 'incident.report',
    tag,
    params: incidentParams,
    summary: 'An incident with its timeline; the draft report only for reviewers',
    handler: ({ tenant, auth, params }) => svc.getIncident(tenant, auth.userId, params.incidentId),
  });

  // ---- Report (nurse review) ----
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents/:incidentId/report/draft',
    access: 'school',
    permission: 'incident.review',
    tag,
    params: incidentParams,
    summary: 'Ask the AI for a report draft citing timeline entries (refused while the emergency is active)',
    handler: ({ tenant, auth, params, req }) =>
      svc.generateReportDraft({ tenant, userId: auth.userId, incidentId: params.incidentId, req }),
  });
  route({
    method: 'put',
    path: '/schools/:schoolId/incidents/:incidentId/report',
    access: 'school',
    permission: 'incident.review',
    tag,
    params: incidentParams,
    body: incidentReportInputSchema,
    summary: 'Save the report draft',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.saveReport({ tenant, userId: auth.userId, incidentId: params.incidentId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents/:incidentId/report/sign',
    access: 'school',
    permission: 'incident.review',
    tag,
    params: incidentParams,
    body: incidentSignSchema,
    summary: 'Sign the report: it becomes the official record and never changes',
    handler: ({ tenant, auth, params, req }) =>
      svc.signReport({ tenant, userId: auth.userId, incidentId: params.incidentId, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/incidents/:incidentId/addenda',
    access: 'school',
    permission: 'incident.review',
    tag,
    params: incidentParams,
    body: incidentAddendumSchema,
    status: 201,
    summary: 'Add an addendum to a signed report (optionally shared with the family)',
    handler: ({ tenant, auth, params, body, req }) =>
      svc.addAddendum({ tenant, userId: auth.userId, incidentId: params.incidentId, body, req }),
  });

  // ---- Families ----
  route({
    method: 'get',
    path: '/schools/:schoolId/family/students/:studentId/incidents',
    access: 'school',
    permission: 'school.read',
    tag,
    params: studentParams,
    summary: 'Family: incidents recorded for a linked child and the summaries the school shared',
    handler: ({ tenant, auth, params }) => svc.familyIncidents(tenant, auth.userId, params.studentId),
  });

  // ---- Drills ----
  route({
    method: 'get',
    path: '/schools/:schoolId/drills',
    access: 'school',
    permission: 'drill.read',
    tag: 'Drills',
    params: schoolParams,
    query: drillListQuerySchema,
    summary: 'Scheduled, overdue, recorded and cancelled emergency drills',
    handler: async ({ tenant, query }) => {
      const { items, total } = await drills.listDrills(tenant, query);
      return paged(items, pageMeta(query, total));
    },
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/drills',
    access: 'school',
    permission: 'drill.manage',
    tag: 'Drills',
    params: schoolParams,
    body: drillCreateSchema,
    status: 201,
    summary: 'Schedule a drill for a class',
    handler: ({ tenant, auth, body, req }) => drills.createDrill({ tenant, userId: auth.userId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/drills/:drillId/record',
    access: 'school',
    permission: 'drill.manage',
    tag: 'Drills',
    params: drillParams,
    body: drillRecordSchema,
    summary: 'Record a completed drill',
    handler: ({ tenant, auth, params, body, req }) =>
      drills.recordDrill({ tenant, userId: auth.userId, drillId: params.drillId, body, req }),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/drills/:drillId/cancel',
    access: 'school',
    permission: 'drill.manage',
    tag: 'Drills',
    params: drillParams,
    body: drillCancelSchema,
    summary: 'Cancel a scheduled drill with a reason',
    handler: ({ tenant, auth, params, body, req }) =>
      drills.cancelDrill({ tenant, userId: auth.userId, drillId: params.drillId, body, req }),
  });
}
