// @ts-check
import mongoose from 'mongoose';
import {
  DRILL_STATUSES,
  INCIDENT_CATEGORIES,
  INCIDENT_EVENT_TYPES,
  INCIDENT_FOLLOW_UP_CATEGORIES,
  INCIDENT_MODES,
  INCIDENT_REPORT_SECTION_KEYS,
  INCIDENT_REPORT_STATUSES,
  INCIDENT_STATUSES,
} from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { auditFields } from '../../db/plugins/audit-fields.js';
import { aiRunSchema } from '../ai/ai-run.schema.js';

const ObjectId = mongoose.Schema.Types.ObjectId;

/** Thrown when code tries to change or delete an append-only or signed record. */
export class IncidentRecordLockedError extends Error {
  constructor(message = 'This incident record cannot be changed') {
    super(message);
    this.name = 'IncidentRecordLockedError';
  }
}

const QUERY_MUTATIONS = /** @type {const} */ ([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
]);

/** Insert-only: no query writes, no re-save, no delete. */
function appendOnly(schema, what) {
  schema.pre([...QUERY_MUTATIONS], { query: true, document: false }, function () {
    throw new IncidentRecordLockedError(`${what} are append-only`);
  });
  schema.pre('deleteOne', { document: true, query: false }, function () {
    throw new IncidentRecordLockedError(`${what} are append-only`);
  });
  for (const hook of /** @type {const} */ (['validate', 'save'])) {
    schema.pre(hook, function () {
      if (!this.isNew) throw new IncidentRecordLockedError(`${what} are append-only`);
    });
  }
}

// ---- Incident -----------------------------------------------------------------------------------
/**
 * One emergency or reported incident for one student. Started in emergency mode (`live`) or
 * reported afterwards (`retrospective`). Timestamps that matter are set by the server.
 */
const incidentSchema = createSchema({
  studentId: { type: ObjectId, ref: 'Student', required: true },
  reference: { type: String, required: true },
  mode: { type: String, enum: INCIDENT_MODES, required: true },
  category: { type: String, enum: INCIDENT_CATEGORIES, required: true },
  status: { type: String, enum: INCIDENT_STATUSES, required: true },
  location: { type: String, trim: true, maxlength: 200, default: '' },
  /** When it happened (server time for live incidents; reported time for retrospective ones). */
  occurredAt: { type: Date, required: true },
  startedBy: { type: ObjectId, ref: 'User', required: true },
  endedAt: { type: Date, default: null },
  endedBy: { type: ObjectId, ref: 'User', default: null },
  /** The approved plan version shown when emergency mode started (null if there was none). */
  planVersionId: { type: ObjectId, ref: 'EmergencyPlanVersion', default: null },
  /** Everyone who recorded something; they can follow the incident they took part in. */
  responderIds: { type: [ObjectId], default: [] },
  /** Responders shown the plan only because the emergency was active (audited once each). */
  emergencyPlanViewers: { type: [ObjectId], default: [] },
  /** Sequence of timeline entries (entry numbers are 1, 2, 3…). */
  eventCount: { type: Number, default: 0 },
  signedAt: { type: Date, default: null },
});
incidentSchema.plugin(tenantScoped);
incidentSchema.plugin(auditFields);
incidentSchema.index({ schoolId: 1, reference: 1 }, { unique: true });
incidentSchema.index({ schoolId: 1, status: 1, occurredAt: -1 });
incidentSchema.index({ schoolId: 1, studentId: 1, occurredAt: -1 });
incidentSchema.index({ schoolId: 1, responderIds: 1 });
// At most one active emergency per student: two adults starting at once join one record.
incidentSchema.index(
  { schoolId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_per_student' },
);
incidentSchema.post('init', function () {
  this.$locals.loadedStatus = this.status;
});
incidentSchema.pre('save', function () {
  if (!this.isNew && this.$locals.loadedStatus === 'signed')
    throw new IncidentRecordLockedError('A signed incident cannot be changed');
});
export const Incident = defineModel('Incident', incidentSchema);

// ---- Timeline entries (append-only) ---------------------------------------------------------------
const eventSchema = createSchema({
  incidentId: { type: ObjectId, ref: 'Incident', required: true },
  seq: { type: Number, required: true },
  type: { type: String, enum: INCIDENT_EVENT_TYPES, required: true },
  /** When it happened, as reported (defaults to the moment it was recorded). */
  occurredAt: { type: Date, required: true },
  /** When the server received it (createdAt is the same moment; kept explicit for reports). */
  recordedAt: { type: Date, required: true },
  recordedBy: { type: ObjectId, ref: 'User', required: true },
  device: { type: String, trim: true, maxlength: 120, default: '' },
  to: { type: String, trim: true, maxlength: 160, default: '' },
  text: { type: String, trim: true, maxlength: 2000, default: '' },
  correctsEventId: { type: ObjectId, ref: 'IncidentEvent', default: null },
  clientEventId: { type: String, default: null },
});
eventSchema.plugin(tenantScoped);
eventSchema.index({ schoolId: 1, incidentId: 1, seq: 1 }, { unique: true });
eventSchema.index(
  { schoolId: 1, incidentId: 1, clientEventId: 1 },
  { unique: true, partialFilterExpression: { clientEventId: { $type: 'string' } } },
);
appendOnly(eventSchema, 'Incident timeline entries');
export const IncidentEvent = defineModel('IncidentEvent', eventSchema);

// ---- Report ---------------------------------------------------------------------------------------
const sentenceSchema = new mongoose.Schema(
  { text: { type: String, required: true }, eventRefs: { type: [String], default: [] } },
  { _id: false },
);
const reportSectionSchema = new mongoose.Schema(
  {
    key: { type: String, enum: INCIDENT_REPORT_SECTION_KEYS, required: true },
    text: { type: String, default: '', maxlength: 4000 },
    eventRefs: { type: [String], default: [] },
  },
  { _id: false },
);
const followUpSchema = new mongoose.Schema(
  {
    category: { type: String, enum: INCIDENT_FOLLOW_UP_CATEGORIES, required: true },
    text: { type: String, required: true, maxlength: 1000 },
    eventRefs: { type: [String], default: [] },
  },
  { _id: false },
);

/**
 * The report for one incident: a draft the nurse edits (optionally starting from an AI draft) and
 * then signs. Once signed it is the official record: nothing in it changes again; corrections are
 * addenda.
 */
const reportSchema = createSchema({
  incidentId: { type: ObjectId, ref: 'Incident', required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true },
  status: { type: String, enum: INCIDENT_REPORT_STATUSES, default: 'draft' },
  category: { type: String, enum: INCIDENT_CATEGORIES, required: true },
  location: { type: String, trim: true, maxlength: 200, default: '' },
  sections: { type: [reportSectionSchema], default: [] },
  followUps: { type: [followUpSchema], default: [] },
  missingInformation: { type: [String], default: [] },
  familySummary: { type: String, trim: true, maxlength: 2000, default: '' },
  /** The AI's unreviewed suggestion, kept for audit. Staff only; never shown to families. */
  ai: {
    type: new mongoose.Schema(
      {
        sections: {
          type: [
            new mongoose.Schema(
              { key: { type: String, required: true }, sentences: { type: [sentenceSchema], default: [] } },
              { _id: false },
            ),
          ],
          default: [],
        },
        followUps: { type: [followUpSchema], default: [] },
        missingInformation: { type: [String], default: [] },
        reviewNotes: { type: [String], default: [] },
        eventCount: { type: Number, default: 0 },
      },
      { _id: false },
    ),
    default: null,
  },
  aiRun: { type: aiRunSchema, default: null },
  editedBy: { type: ObjectId, ref: 'User', default: null },
  editedAt: { type: Date, default: null },
  signedBy: { type: ObjectId, ref: 'User', default: null },
  signedAt: { type: Date, default: null },
  signerName: { type: String, default: '' },
  attestation: { type: String, default: '' },
  /** Timeline entries the signer saw (entries added later are not part of the signed report). */
  eventCountAtSigning: { type: Number, default: null },
});
reportSchema.plugin(tenantScoped);
reportSchema.plugin(auditFields);
reportSchema.index({ schoolId: 1, incidentId: 1 }, { unique: true });
reportSchema.pre([...QUERY_MUTATIONS], { query: true, document: false }, function () {
  throw new IncidentRecordLockedError('Incident reports change only through the incident service');
});
reportSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw new IncidentRecordLockedError('Incident reports are never deleted');
});
reportSchema.post('init', function () {
  this.$locals.loadedStatus = this.status;
});
reportSchema.pre('save', function () {
  if (!this.isNew && this.$locals.loadedStatus === 'signed')
    throw new IncidentRecordLockedError('A signed report cannot be changed. Add an addendum.');
});
export const IncidentReport = defineModel('IncidentReport', reportSchema);

/** A note added to a signed report (append-only). Shared with the family only when chosen. */
const addendumSchema = createSchema({
  incidentId: { type: ObjectId, ref: 'Incident', required: true },
  text: { type: String, required: true, trim: true, maxlength: 4000 },
  shareWithFamily: { type: Boolean, default: false },
  authorName: { type: String, default: '' },
});
addendumSchema.plugin(tenantScoped);
addendumSchema.plugin(auditFields);
addendumSchema.index({ schoolId: 1, incidentId: 1, createdAt: 1 });
appendOnly(addendumSchema, 'Report addenda');
export const IncidentAddendum = defineModel('IncidentAddendum', addendumSchema);

// ---- Drills -----------------------------------------------------------------------------------------
const drillSchema = createSchema({
  classroomId: { type: ObjectId, ref: 'Classroom', required: true },
  scheduledFor: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  scenario: { type: String, required: true, trim: true, maxlength: 200 },
  status: { type: String, enum: DRILL_STATUSES, default: 'scheduled' },
  completedOn: { type: String, default: null },
  durationMinutes: { type: Number, default: null },
  participantCount: { type: Number, default: null },
  notes: { type: String, trim: true, maxlength: 2000, default: '' },
  recordedBy: { type: ObjectId, ref: 'User', default: null },
  cancelledReason: { type: String, trim: true, maxlength: 500, default: '' },
});
drillSchema.plugin(tenantScoped);
drillSchema.plugin(auditFields);
drillSchema.index({ schoolId: 1, status: 1, scheduledFor: 1 });
drillSchema.index({ schoolId: 1, classroomId: 1, scheduledFor: -1 });
export const EmergencyDrill = defineModel('EmergencyDrill', drillSchema);

/** One row per overdue reminder: the unique index makes the drill job idempotent across instances. */
const drillReminderSchema = createSchema({
  drillId: { type: ObjectId, ref: 'EmergencyDrill', required: true },
});
drillReminderSchema.plugin(tenantScoped);
drillReminderSchema.index({ schoolId: 1, drillId: 1 }, { unique: true });
export const DrillReminder = defineModel('DrillReminder', drillReminderSchema);
