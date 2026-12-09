// @ts-check
import { INCIDENT_REPORT_SECTION_KEYS, INCIDENT_SIGN_ATTESTATION } from '@allergy-school/shared';
import { withTransaction } from '../../db/connection.js';
import { nextReference } from '../../db/counter.js';
import { errors } from '../../utils/api-error.js';
import { containsRegex } from '../../utils/pagination.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as reportPrompt from '../ai/prompts/incident-report.js';
import { restoreIdentifiers, tokenizeIdentifiers } from '../ai/redact.js';
import { AllergyRecord } from '../allergies/allergy-record.model.js';
import { currentApprovedVersion, planUnits } from '../emergency-plans/plan-source.js';
import { EmergencyPlanVersion } from '../emergency-plans/plan.model.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { membersWithPermission } from '../memberships/members.service.js';
import { notify, notifyLater } from '../notifications/notifications.service.js';
import { publish } from '../realtime/bus.js';
import { Classroom } from '../structure/structure.models.js';
import { loadStudentForFamily } from '../students/clinical.policy.js';
import { Student } from '../students/student.model.js';
import { StudentGuardian } from '../students/student-guardian.model.js';
import { canAccessStudent, studentAccess } from '../students/students.policy.js';
import { User } from '../users/user.model.js';
import { Incident, IncidentAddendum, IncidentEvent, IncidentReport } from './incident.models.js';

/**
 * Emergencies and incident records.
 *
 * Emergency mode: a staff member opens the child's approved plan as a checklist and records what is
 * done. Each step is an append-only timeline entry with a server timestamp. NO AI runs while an
 * emergency is active, and AI never suggests treatment, a diagnosis or a severity.
 *
 * Afterwards the nurse writes the report, optionally starting from an AI draft that cites timeline
 * entries, and signs it. A signed report is the official record and never changes; corrections are
 * addenda. Families are told that an incident happened (generic text) and see only the summary the
 * nurse chose to share.
 *
 * Who sees an incident: holders of `incident.review` who can see the student (nurses, admins), and
 * the staff who started it or recorded something in it. Everyone else gets 404.
 */

const id = (v) => (v ? String(v) : null);
const personName = (u) => (u ? `${u.name?.first ?? ''} ${u.name?.last ?? ''}`.trim() : '');
const studentRef = (s) =>
  s
    ? {
        id: String(s._id),
        firstName: s.firstName,
        lastName: s.lastName,
        preferredName: s.preferredName ?? '',
        grade: s.grade ?? null,
      }
    : null;

/** "14:05" in the school's time zone. */
export function localTime(timeZone, at) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

const canReview = (tenant) => tenant.permissions.has('incident.review');
const isParticipant = (inc, userId) =>
  String(inc.startedBy) === String(userId) || inc.responderIds.some((r) => String(r) === String(userId));

const incidentNotFound = () => errors.notFound('Incident not found.');

/** Load an incident the caller may see (404 otherwise, so existence is not disclosed). */
async function loadIncident(tenant, userId, incidentId) {
  const inc = await Incident.findOne({ schoolId: tenant.schoolId, _id: incidentId });
  if (!inc) throw incidentNotFound();
  const student = await Student.findOne({ schoolId: tenant.schoolId, _id: inc.studentId });
  if (!student) throw incidentNotFound();
  const reviewer = canReview(tenant) && canAccessStudent(tenant, student);
  if (!reviewer && !isParticipant(inc, userId)) throw incidentNotFound();
  return { inc, student, reviewer };
}

/** Reviewers and responders receive live "incident changed" signals (ids only). */
async function liveRecipients(inc) {
  const reviewers = await membersWithPermission(inc.schoolId, 'incident.review');
  return [...reviewers.map((r) => r.userId), String(inc.startedBy), ...inc.responderIds.map(String)];
}
async function signalChange(inc) {
  publish(inc.schoolId, await liveRecipients(inc), 'incident', { id: String(inc._id), status: inc.status });
}

async function guardianIds(schoolId, studentId) {
  const links = await StudentGuardian.find({ schoolId, studentId }).lean();
  return links.map((l) => l.userId);
}

async function userNames(ids) {
  const users = await User.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(String))] } })
    .select('name')
    .lean();
  return new Map(users.map((u) => [String(u._id), personName(u)]));
}

// ---- Views --------------------------------------------------------------------------------------

function eventView(e, names, seqOf) {
  return {
    id: String(e._id),
    seq: e.seq,
    type: e.type,
    occurredAt: e.occurredAt,
    recordedAt: e.recordedAt,
    recordedBy: { id: String(e.recordedBy), name: names.get(String(e.recordedBy)) ?? '' },
    device: e.device,
    to: e.to,
    text: e.text,
    correctsSeq: e.correctsEventId ? (seqOf.get(String(e.correctsEventId)) ?? null) : null,
  };
}

async function eventsOf(inc) {
  const rows = await IncidentEvent.find({ schoolId: inc.schoolId, incidentId: inc._id })
    .sort({ seq: 1 })
    .lean();
  const names = await userNames(rows.map((r) => r.recordedBy));
  const seqOf = new Map(rows.map((r) => [String(r._id), r.seq]));
  return rows.map((r) => eventView(r, names, seqOf));
}

function incidentSummary(inc, student, names, report) {
  return {
    id: String(inc._id),
    reference: inc.reference,
    mode: inc.mode,
    category: inc.category,
    status: inc.status,
    location: inc.location,
    occurredAt: inc.occurredAt,
    startedAt: inc.createdAt,
    endedAt: inc.endedAt,
    signedAt: inc.signedAt,
    startedBy: { id: String(inc.startedBy), name: names.get(String(inc.startedBy)) ?? '' },
    student: studentRef(student),
    eventCount: inc.eventCount,
    reportStatus: report ? report.status : 'none',
  };
}

function reportView(r, { full }) {
  if (!r) return null;
  const base = {
    status: r.status,
    category: r.category,
    location: r.location,
    sections: INCIDENT_REPORT_SECTION_KEYS.map((key) => r.sections.find((s) => s.key === key))
      .filter(Boolean)
      .map((s) => ({ key: s.key, text: s.text, eventRefs: [...s.eventRefs] })),
    followUps: r.followUps.map((f) => ({ category: f.category, text: f.text, eventRefs: [...f.eventRefs] })),
    missingInformation: [...r.missingInformation],
    familySummary: r.familySummary,
    signedAt: r.signedAt,
    signedBy: r.signedBy ? { id: String(r.signedBy), name: r.signerName } : null,
    attestation: r.attestation,
    eventCountAtSigning: r.eventCountAtSigning,
    editedAt: r.editedAt,
  };
  if (!full) return base;
  return {
    ...base,
    ai: r.ai
      ? {
          sections: r.ai.sections.map((s) => ({
            key: s.key,
            sentences: s.sentences.map((x) => ({ text: x.text, eventRefs: [...x.eventRefs] })),
          })),
          followUps: r.ai.followUps.map((f) => ({
            category: f.category,
            text: f.text,
            eventRefs: [...f.eventRefs],
          })),
          missingInformation: [...r.ai.missingInformation],
          reviewNotes: [...r.ai.reviewNotes],
          eventCount: r.ai.eventCount,
        }
      : null,
    aiRun: r.aiRun ? aiRunView(r.aiRun) : null,
  };
}

async function addendaOf(inc) {
  const rows = await IncidentAddendum.find({ schoolId: inc.schoolId, incidentId: inc._id })
    .sort({ createdAt: 1 })
    .lean();
  return rows.map((a) => ({
    id: String(a._id),
    text: a.text,
    shareWithFamily: a.shareWithFamily,
    author: { id: id(a.createdBy), name: a.authorName },
    createdAt: a.createdAt,
  }));
}

/** Full staff view of one incident. Draft reports (and the AI suggestion) only for reviewers. */
export async function getIncident(tenant, userId, incidentId) {
  const { inc, student, reviewer } = await loadIncident(tenant, userId, incidentId);
  const [events, report, addenda, names] = await Promise.all([
    eventsOf(inc),
    IncidentReport.findOne({ schoolId: tenant.schoolId, incidentId: inc._id }).lean(),
    addendaOf(inc),
    userNames([inc.startedBy, inc.endedBy]),
  ]);
  return {
    ...incidentSummary(inc, student, names, report),
    endedBy: inc.endedBy ? { id: String(inc.endedBy), name: names.get(String(inc.endedBy)) ?? '' } : null,
    events,
    report: reviewer
      ? reportView(report, { full: true })
      : report?.status === 'signed'
        ? reportView(report, { full: false })
        : null,
    addenda: reviewer || report?.status === 'signed' ? addenda : [],
    canReview: reviewer,
    canRecord: inc.status !== 'signed',
    canEnd: inc.status === 'active',
  };
}

/**
 * What a responder needs on one screen during an emergency: the child, the approved plan as a
 * checklist, emergency contacts and the timeline. Staff who could not normally read this child's
 * plan (for example cafeteria staff who started emergency mode) see it only while the emergency is
 * active; the first such view is audited.
 */
export async function getEmergencyView({ tenant, userId, incidentId, req }) {
  const { inc, student, reviewer } = await loadIncident(tenant, userId, incidentId);
  const normal = tenant.permissions.has('plan.read') && canAccessStudent(tenant, student);
  let access = /** @type {'normal'|'emergency'|'none'} */ (normal || reviewer ? 'normal' : 'none');
  if (access === 'none' && inc.status === 'active' && isParticipant(inc, userId)) {
    access = 'emergency';
    if (!inc.emergencyPlanViewers.some((v) => String(v) === String(userId))) {
      await Incident.updateOne(
        { schoolId: tenant.schoolId, _id: inc._id, status: 'active' },
        { $addToSet: { emergencyPlanViewers: userId } },
      );
      await recordAudit({
        action: 'incident.emergency_access',
        schoolId: tenant.schoolId,
        actorId: userId,
        entity: { type: 'Incident', id: inc._id },
        metadata: { studentId: String(student._id) },
        req,
      });
    }
  }
  let plan = null;
  let allergies = [];
  let contacts = [];
  if (access !== 'none') {
    const version = inc.planVersionId
      ? await EmergencyPlanVersion.findOne({ schoolId: tenant.schoolId, _id: inc.planVersionId }).lean()
      : await currentApprovedVersion(tenant.schoolId, student._id);
    if (version) {
      const units = planUnits(version);
      plan = {
        versionId: String(version._id),
        versionNumber: version.versionNumber,
        approvedAt: version.approvedAt ?? null,
        sections: (version.content?.sections ?? []).map((s) => ({
          key: s.key,
          title: s.title,
          paragraphs: units
            .filter((u) => u.sectionKey === s.key && u.kind === 'paragraph')
            .map((u) => ({ pid: u.pid, text: u.text })),
        })),
      };
    }
    const records = await AllergyRecord.find({
      schoolId: tenant.schoolId,
      studentId: student._id,
      verificationStatus: 'verified',
    }).lean();
    allergies = records.map((a) => ({ allergen: a.allergenLabel, category: a.category }));
    contacts = (student.emergencyContacts ?? [])
      .map((c) => ({ name: c.name, relationship: c.relationship, phone: c.phone, priority: c.priority }))
      .sort((a, b) => a.priority - b.priority);
  }
  return {
    incident: await getIncident(tenant, userId, incidentId),
    access,
    plan,
    allergies,
    contacts,
  };
}

// ---- Starting, recording, ending ------------------------------------------------------------------

/**
 * Students anyone who may report incidents can start emergency mode for. An emergency can happen
 * anywhere (cafeteria, playground), so this is not limited to assigned classes; it returns names,
 * grade and class only.
 */
export async function searchStudentsForEmergency(tenant, q) {
  const rx = containsRegex(q.q);
  const rows = await Student.find({
    schoolId: tenant.schoolId,
    enrollmentStatus: 'enrolled',
    $or: [{ firstName: rx }, { lastName: rx }, { preferredName: rx }],
  })
    .sort({ lastName: 1, firstName: 1 })
    .limit(10)
    .lean();
  const rooms = await Classroom.find({
    schoolId: tenant.schoolId,
    _id: { $in: rows.map((s) => s.classroomId).filter(Boolean) },
  }).lean();
  const roomName = new Map(rooms.map((r) => [String(r._id), r.name]));
  return rows.map((s) => ({
    ...studentRef(s),
    classroom: s.classroomId ? (roomName.get(String(s.classroomId)) ?? null) : null,
  }));
}

async function findEnrolledStudent(schoolId, studentId) {
  const s = await Student.findOne({ schoolId, _id: studentId, enrollmentStatus: 'enrolled' });
  if (!s) throw errors.notFound('Student not found.');
  return s;
}

/**
 * @param {{ inc: any, userId: any, type: string, occurredAt?: Date|null,
 *   fields?: { device?: string, to?: string, text?: string, correctsEventId?: any }, clientEventId?: string|null }} p
 */
async function appendEvent({ inc, userId, type, occurredAt = null, fields = {}, clientEventId = null }) {
  const now = new Date();
  const updated = await Incident.findOneAndUpdate(
    { schoolId: inc.schoolId, _id: inc._id, status: { $ne: 'signed' } },
    { $inc: { eventCount: 1 }, $addToSet: { responderIds: userId } },
    { returnDocument: 'after' },
  );
  if (!updated)
    throw errors.conflict('This incident report is signed. Add an addendum instead.', 'INCIDENT_SIGNED');
  const event = await IncidentEvent.create({
    schoolId: inc.schoolId,
    incidentId: inc._id,
    seq: updated.eventCount,
    type,
    occurredAt: occurredAt ?? now,
    recordedAt: now,
    recordedBy: userId,
    device: fields.device ?? '',
    to: fields.to ?? '',
    text: fields.text ?? '',
    correctsEventId: fields.correctsEventId ?? null,
    clientEventId,
  });
  return { event, inc: updated };
}

/**
 * Start emergency mode for a student. If an emergency is already active for this student, the
 * caller joins it instead of starting a second one.
 */
export async function startEmergency({ tenant, userId, body, req }) {
  const student = await findEnrolledStudent(tenant.schoolId, body.studentId);
  const existing = await Incident.findOne({
    schoolId: tenant.schoolId,
    studentId: student._id,
    status: 'active',
  });
  if (existing) {
    if (!isParticipant(existing, userId)) {
      await Incident.updateOne(
        { schoolId: tenant.schoolId, _id: existing._id },
        { $addToSet: { responderIds: userId } },
      );
      await recordAudit({
        action: 'incident.join',
        schoolId: tenant.schoolId,
        actorId: userId,
        entity: { type: 'Incident', id: existing._id },
        req,
      });
    }
    return { incidentId: String(existing._id), joined: true };
  }
  const now = new Date();
  const version = await currentApprovedVersion(tenant.schoolId, student._id);
  const reference = await nextReference(tenant.schoolId, 'INC', now.getUTCFullYear());
  let inc;
  try {
    inc = await Incident.create({
      schoolId: tenant.schoolId,
      studentId: student._id,
      reference,
      mode: 'live',
      category: 'emergency_response',
      status: 'active',
      location: body.location,
      occurredAt: now,
      startedBy: userId,
      responderIds: [userId],
      planVersionId: version?._id ?? null,
      createdBy: userId,
      updatedBy: userId,
    });
  } catch (err) {
    if (/** @type {any} */ (err)?.code !== 11000) throw err;
    throw errors.conflict('Another emergency was started at the same moment. Try again.', 'INCIDENT_RACE');
  }
  await appendEvent({ inc, userId, type: 'started', occurredAt: now, fields: { text: body.location } });
  await recordAudit({
    action: 'incident.start',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { studentId: String(student._id), hasApprovedPlan: Boolean(version) },
    req,
  });
  notifyLater(async () => {
    const reviewers = await membersWithPermission(tenant.schoolId, 'incident.review');
    await notify({
      schoolId: tenant.schoolId,
      userIds: reviewers.map((r) => r.userId).filter((u) => u !== String(userId)),
      type: 'incident_started',
      link: `/s/${tenant.schoolId}/emergency/${inc._id}`,
      entity: { type: 'Incident', id: inc._id },
    });
    await signalChange(inc);
  });
  return { incidentId: String(inc._id), joined: false };
}

/** A report written after the fact (no emergency mode), for example a near miss. */
export async function createRetrospective({ tenant, userId, body, req }) {
  const student = await findEnrolledStudent(tenant.schoolId, body.studentId);
  const occurredAt = new Date(body.occurredAt);
  if (occurredAt.getTime() > Date.now() + 60_000)
    throw errors.validation([{ path: 'occurredAt', message: 'This time is in the future.' }]);
  const reference = await nextReference(tenant.schoolId, 'INC', occurredAt.getUTCFullYear());
  const inc = await Incident.create({
    schoolId: tenant.schoolId,
    studentId: student._id,
    reference,
    mode: 'retrospective',
    category: body.category,
    status: 'ended',
    location: body.location,
    occurredAt,
    startedBy: userId,
    responderIds: [userId],
    endedAt: new Date(),
    endedBy: userId,
    createdBy: userId,
    updatedBy: userId,
  });
  await appendEvent({ inc, userId, type: 'note', occurredAt, fields: { text: body.description } });
  await recordAudit({
    action: 'incident.report',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { studentId: String(student._id), category: body.category },
    req,
  });
  notifyAfterEnd(tenant.schoolId, inc, userId);
  return getIncident(tenant, userId, inc._id);
}

function notifyAfterEnd(schoolId, inc, userId) {
  notifyLater(async () => {
    const reviewers = await membersWithPermission(schoolId, 'incident.review');
    await notify({
      schoolId,
      userIds: reviewers.map((r) => r.userId).filter((u) => u !== String(userId)),
      type: 'incident_needs_report',
      link: `/s/${schoolId}/incidents/${inc._id}`,
      entity: { type: 'Incident', id: inc._id },
    });
    await notify({
      schoolId,
      userIds: await guardianIds(schoolId, inc.studentId),
      type: 'incident_recorded',
      link: `/s/${schoolId}/children/${inc.studentId}`,
      entity: { type: 'Incident', id: inc._id },
    });
    await signalChange(inc);
  });
}

export async function recordEvent({ tenant, userId, incidentId, body, req }) {
  const { inc } = await loadIncident(tenant, userId, incidentId);
  if (body.clientEventId) {
    const dup = await IncidentEvent.findOne({
      schoolId: tenant.schoolId,
      incidentId: inc._id,
      clientEventId: body.clientEventId,
    }).lean();
    if (dup) return { event: (await eventsOf(inc)).find((e) => e.id === String(dup._id)), duplicate: true };
  }
  if (inc.status === 'signed')
    throw errors.conflict('This incident report is signed. Add an addendum instead.', 'INCIDENT_SIGNED');
  const now = Date.now();
  const occurredAt = body.occurredAt ? new Date(body.occurredAt) : null;
  if (occurredAt) {
    if (occurredAt.getTime() > now + 60_000)
      throw errors.validation([{ path: 'occurredAt', message: 'This time is in the future.' }]);
    if (occurredAt.getTime() < inc.occurredAt.getTime() - 24 * 3600_000)
      throw errors.validation([
        { path: 'occurredAt', message: 'This time is more than a day before the incident started.' },
      ]);
  }
  if (body.correctsEventId) {
    const target = await IncidentEvent.findOne({
      schoolId: tenant.schoolId,
      incidentId: inc._id,
      _id: body.correctsEventId,
    }).lean();
    if (!target)
      throw errors.validation([{ path: 'correctsEventId', message: 'Choose an entry of this incident.' }]);
  }
  let event;
  try {
    ({ event } = await appendEvent({
      inc,
      userId,
      type: body.type,
      occurredAt,
      fields: body,
      clientEventId: body.clientEventId ?? null,
    }));
  } catch (err) {
    // Two copies of the same retried request: the first one won.
    if (/** @type {any} */ (err)?.code === 11000 && body.clientEventId) {
      const dup = await IncidentEvent.findOne({
        schoolId: tenant.schoolId,
        incidentId: inc._id,
        clientEventId: body.clientEventId,
      }).lean();
      if (dup) return { event: (await eventsOf(inc)).find((e) => e.id === String(dup._id)), duplicate: true };
    }
    throw err;
  }
  await recordAudit({
    action: 'incident.event',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { type: body.type, seq: event.seq },
    req,
  });
  notifyLater(() => signalChange(inc));
  return { event: (await eventsOf(inc)).find((e) => e.id === String(event._id)), duplicate: false };
}

export async function endIncident({ tenant, userId, incidentId, body, req }) {
  const { inc } = await loadIncident(tenant, userId, incidentId);
  if (inc.status !== 'active')
    throw errors.conflict('This emergency has already ended.', 'INCIDENT_NOT_ACTIVE');
  await appendEvent({ inc, userId, type: 'ended', fields: { text: body.text } });
  const fresh = await Incident.findOne({ schoolId: tenant.schoolId, _id: inc._id });
  if (!fresh) throw incidentNotFound();
  fresh.status = 'ended';
  fresh.endedAt = new Date();
  fresh.endedBy = userId;
  fresh.updatedBy = userId;
  await fresh.save();
  await recordAudit({
    action: 'incident.end',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    req,
  });
  notifyAfterEnd(tenant.schoolId, fresh, userId);
  return getIncident(tenant, userId, inc._id);
}

export async function listIncidents(tenant, userId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  const seesAll = canReview(tenant) && studentAccess(tenant).scope === 'all';
  if (!seesAll) filter.$or = [{ startedBy: userId }, { responderIds: userId }];
  if (q.status) filter.status = q.status;
  if (q.category) filter.category = q.category;
  if (q.studentId) filter.studentId = q.studentId;
  if (q.from || q.to) {
    filter.occurredAt = {};
    if (q.from) filter.occurredAt.$gte = new Date(`${q.from}T00:00:00Z`);
    if (q.to) filter.occurredAt.$lt = new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 86400_000);
  }
  const [rows, total] = await Promise.all([
    Incident.find(filter)
      .sort({ status: 1, occurredAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Incident.countDocuments(filter),
  ]);
  const [students, reports, names] = await Promise.all([
    Student.find({ schoolId: tenant.schoolId, _id: { $in: rows.map((r) => r.studentId) } }).lean(),
    IncidentReport.find(
      { schoolId: tenant.schoolId, incidentId: { $in: rows.map((r) => r._id) } },
      { incidentId: 1, status: 1 },
    ).lean(),
    userNames(rows.map((r) => r.startedBy)),
  ]);
  const studentOf = new Map(students.map((s) => [String(s._id), s]));
  const reportOf = new Map(reports.map((r) => [String(r.incidentId), r]));
  return {
    items: rows.map((r) =>
      incidentSummary(r, studentOf.get(String(r.studentId)), names, reportOf.get(String(r._id))),
    ),
    total,
  };
}

// ---- Report: AI draft, edit, sign, addenda ------------------------------------------------------

async function loadForReview(tenant, userId, incidentId) {
  const ctx = await loadIncident(tenant, userId, incidentId);
  if (!ctx.reviewer) throw incidentNotFound();
  if (ctx.inc.status === 'active')
    throw errors.conflict('End the emergency before writing the report.', 'INCIDENT_ACTIVE');
  const report = await IncidentReport.findOne({ schoolId: tenant.schoolId, incidentId: ctx.inc._id });
  if (ctx.inc.status === 'signed' || report?.status === 'signed')
    throw errors.conflict('This report is signed. Add an addendum instead.', 'REPORT_SIGNED');
  return { ...ctx, report };
}

function newReport(tenant, inc, userId) {
  return new IncidentReport({
    schoolId: tenant.schoolId,
    incidentId: inc._id,
    studentId: inc.studentId,
    category: inc.category,
    location: inc.location,
    createdBy: userId,
  });
}

async function roleLabels(schoolId, userIds) {
  const ms = await SchoolMembership.find({ schoolId, userId: { $in: userIds } }).lean();
  return new Map(ms.map((m) => [String(m.userId), m.roles.find((r) => r !== 'guardian') ?? 'staff']));
}

/**
 * Ask the AI for a report draft built only from the recorded timeline. Refused while the emergency
 * is active (no AI call is made). The draft replaces the working text; the nurse edits and signs.
 */
export async function generateReportDraft({ tenant, userId, incidentId, req }) {
  const { inc, student, report: existing } = await loadForReview(tenant, userId, incidentId);
  const raw = await IncidentEvent.find({ schoolId: tenant.schoolId, incidentId: inc._id })
    .sort({ seq: 1 })
    .lean();
  const tz = tenant.school.timezone ?? 'UTC';
  const [roles, names] = await Promise.all([
    roleLabels(
      tenant.schoolId,
      raw.map((e) => e.recordedBy),
    ),
    userNames(raw.map((e) => e.recordedBy)),
  ]);
  const identifiers = [
    student.firstName,
    student.lastName,
    student.preferredName,
    student.studentNumber,
    ...(student.emergencyContacts ?? []).map((c) => c.name),
    ...names.values(),
  ].filter(Boolean);
  const tokens = new Map();
  const tok = (t) => (t ? tokenizeIdentifiers(t, identifiers, tokens).text : '');
  const seqOf = new Map(raw.map((e) => [String(e._id), e.seq]));
  const events = raw.map((e) => ({
    id: `e${e.seq}`,
    type: e.type,
    time: localTime(tz, e.occurredAt),
    by: roles.get(String(e.recordedBy)) ?? 'staff',
    device: tok(e.device),
    to: tok(e.to),
    text: tok(e.text),
    corrects: e.correctsEventId ? `e${seqOf.get(String(e.correctsEventId))}` : null,
  }));
  const category = existing?.category ?? inc.category;
  const location = tok(existing?.location ?? inc.location);
  const result = await runAi({
    prompt: reportPrompt,
    school: tenant.school,
    actorId: userId,
    ctx: { events, category, location },
    meta: { events, category },
    subject: { type: 'Incident', id: inc._id },
  });
  const report = existing ?? newReport(tenant, inc, userId);
  report.aiRun = /** @type {any} */ (result.aiRun);
  if (result.status === 'succeeded') {
    const out = result.output;
    const refs = (ids) => ids.map((x) => x.slice(1));
    const back = (t) => restoreIdentifiers(t, tokens);
    const ai = {
      sections: out.sections.map((s) => ({
        key: s.key,
        sentences: s.sentences.map((x) => ({ text: back(x.text), eventRefs: refs(x.eventIds) })),
      })),
      followUps: out.followUps.map((f) => ({
        category: f.category,
        text: back(f.text),
        eventRefs: refs(f.eventIds),
      })),
      missingInformation: out.missingInformation.map(back),
      reviewNotes: out.reviewNotes.map(back),
      eventCount: raw.length,
    };
    report.set({
      ai,
      sections: INCIDENT_REPORT_SECTION_KEYS.map((key) => ai.sections.find((s) => s.key === key))
        .filter(Boolean)
        .map((s) => ({
          key: s?.key,
          text: (s?.sentences ?? []).map((x) => x.text).join(' '),
          eventRefs: [...new Set((s?.sentences ?? []).flatMap((x) => x.eventRefs))],
        })),
      followUps: ai.followUps,
      missingInformation: ai.missingInformation,
    });
  }
  report.updatedBy = userId;
  await report.save();
  await recordAudit({
    action: 'incident.report_draft',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { aiStatus: result.status, errorCode: result.aiRun.errorCode },
    req,
  });
  return {
    aiStatus: result.status,
    aiErrorCode: result.aiRun.errorCode,
    incident: await getIncident(tenant, userId, incidentId),
  };
}

export async function saveReport({ tenant, userId, incidentId, body, req }) {
  const { inc, report: existing } = await loadForReview(tenant, userId, incidentId);
  const seqs = new Set(
    (await IncidentEvent.find({ schoolId: tenant.schoolId, incidentId: inc._id }, { seq: 1 }).lean()).map(
      (e) => String(e.seq),
    ),
  );
  const bad = body.sections.flatMap((s, i) =>
    s.eventRefs
      .filter((r) => !seqs.has(r))
      .map(() => ({ path: `sections.${i}.eventRefs`, message: 'Unknown timeline entry.' })),
  );
  if (bad.length) throw errors.validation(bad);
  const report = existing ?? newReport(tenant, inc, userId);
  report.set({
    category: body.category,
    location: body.location,
    sections: body.sections.map((s) => ({ key: s.key, text: s.text, eventRefs: [...new Set(s.eventRefs)] })),
    // Follow-ups keep the AI's references only when the text is unchanged.
    followUps: body.followUps.map((f) => ({
      ...f,
      eventRefs:
        report.followUps.find((o) => o.text === f.text && o.category === f.category)?.eventRefs ?? [],
    })),
    missingInformation: body.missingInformation,
    familySummary: body.familySummary,
    editedBy: userId,
    editedAt: new Date(),
    updatedBy: userId,
  });
  await report.save();
  inc.category = body.category;
  inc.location = body.location;
  inc.updatedBy = userId;
  await inc.save();
  await recordAudit({
    action: 'incident.report_save',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    req,
  });
  return getIncident(tenant, userId, incidentId);
}

export async function signReport({ tenant, userId, incidentId, req }) {
  const { inc, report } = await loadForReview(tenant, userId, incidentId);
  if (!report || !report.sections.some((s) => s.text.trim()))
    throw errors.conflict('Write and save the report before signing it.', 'REPORT_EMPTY');
  const signer = await User.findById(userId).lean();
  const now = new Date();
  await withTransaction(async (session) => {
    const r = await IncidentReport.findOne({ schoolId: tenant.schoolId, _id: report._id }).session(session);
    const i = await Incident.findOne({ schoolId: tenant.schoolId, _id: inc._id }).session(session);
    if (!r || !i || r.status !== 'draft' || i.status !== 'ended')
      throw errors.conflict('This report changed. Reload and try again.', 'REPORT_CHANGED');
    r.set({
      status: 'signed',
      signedBy: userId,
      signedAt: now,
      signerName: personName(signer),
      attestation: INCIDENT_SIGN_ATTESTATION,
      eventCountAtSigning: i.eventCount,
      updatedBy: userId,
    });
    await r.save({ session });
    i.set({ status: 'signed', signedAt: now, updatedBy: userId });
    await i.save({ session });
  });
  await recordAudit({
    action: 'incident.sign',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { sharedWithFamily: Boolean(report.familySummary) },
    req,
  });
  notifyLater(async () => {
    if (report.familySummary)
      await notify({
        schoolId: tenant.schoolId,
        userIds: await guardianIds(tenant.schoolId, inc.studentId),
        type: 'incident_summary_shared',
        link: `/s/${tenant.schoolId}/children/${inc.studentId}`,
        entity: { type: 'Incident', id: inc._id },
      });
    await signalChange(inc);
  });
  return getIncident(tenant, userId, incidentId);
}

export async function addAddendum({ tenant, userId, incidentId, body, req }) {
  const { inc, reviewer } = await loadIncident(tenant, userId, incidentId);
  if (!reviewer) throw incidentNotFound();
  if (inc.status !== 'signed')
    throw errors.conflict('Addenda are for signed reports. Edit the draft instead.', 'REPORT_NOT_SIGNED');
  const author = await User.findById(userId).lean();
  await IncidentAddendum.create({
    schoolId: tenant.schoolId,
    incidentId: inc._id,
    text: body.text,
    shareWithFamily: body.shareWithFamily,
    authorName: personName(author),
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: 'incident.addendum',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'Incident', id: inc._id },
    metadata: { sharedWithFamily: body.shareWithFamily },
    req,
  });
  if (body.shareWithFamily)
    notifyLater(async () =>
      notify({
        schoolId: tenant.schoolId,
        userIds: await guardianIds(tenant.schoolId, inc.studentId),
        type: 'incident_summary_shared',
        link: `/s/${tenant.schoolId}/children/${inc.studentId}`,
        entity: { type: 'Incident', id: inc._id },
      }),
    );
  return getIncident(tenant, userId, incidentId);
}

// ---- Families ---------------------------------------------------------------------------------------

/**
 * The only incident data a family receives: that an incident was recorded (once emergency mode
 * ended), whether the school has finished reviewing it, and the text the nurse chose to share.
 * Never the timeline, the draft, the AI suggestion or staff names.
 */
export async function familyIncidents(tenant, userId, studentId) {
  const { student } = await loadStudentForFamily(tenant, userId, studentId);
  const incidents = await Incident.find({
    schoolId: tenant.schoolId,
    studentId: student._id,
    status: { $in: ['ended', 'signed'] },
  })
    .sort({ occurredAt: -1 })
    .lean();
  const signedIds = incidents.filter((i) => i.status === 'signed').map((i) => i._id);
  const [reports, addenda] = await Promise.all([
    IncidentReport.find({
      schoolId: tenant.schoolId,
      incidentId: { $in: signedIds },
      status: 'signed',
    }).lean(),
    IncidentAddendum.find({
      schoolId: tenant.schoolId,
      incidentId: { $in: signedIds },
      shareWithFamily: true,
    })
      .sort({ createdAt: 1 })
      .lean(),
  ]);
  const reportOf = new Map(reports.map((r) => [String(r.incidentId), r]));
  return incidents.map((i) => {
    const r = reportOf.get(String(i._id));
    return {
      id: String(i._id),
      reference: i.reference,
      occurredAt: i.occurredAt,
      status: r ? 'reviewed' : 'in_review',
      summary: r?.familySummary ? r.familySummary : null,
      reviewedAt: r?.signedAt ?? null,
      updates: addenda
        .filter((a) => String(a.incidentId) === String(i._id))
        .map((a) => ({ text: a.text, createdAt: a.createdAt })),
    };
  });
}
