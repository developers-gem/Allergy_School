// @ts-check
import { allergenKey } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { withTransaction } from '../../db/connection.js';
import { emails } from '../../services/mailer.js';
import { logger } from '../../utils/logger.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { assertAttachable } from '../files/files.service.js';
import { membersWithPermission } from '../memberships/members.service.js';
import { Student } from '../students/student.model.js';
import { User } from '../users/user.model.js';
import { AllergyRecord, CLINICAL_FIELDS } from './allergy-record.model.js';
import { AllergyChangeRequest } from './change-request.model.js';

const HISTORY_LIMIT = 50;
const exists = () =>
  new ApiError(409, 'ALLERGY_EXISTS', 'This student already has a record for this allergen.');

/**
 * @param {any} r
 * @param {'clinical'|'staff'|'family'} audience
 */
export function allergyView(r, audience) {
  const base = {
    id: String(r._id),
    studentId: String(r.studentId),
    allergenLabel: r.allergenLabel,
    allergenKey: r.allergenKey,
    category: r.category,
    recordedSeverity: {
      asRecorded: r.recordedSeverity?.asRecorded ?? '',
      level: r.recordedSeverity?.level ?? 'unspecified',
    },
    documentedSymptoms: r.documentedSymptoms,
    avoidanceInstructions: r.avoidanceInstructions,
    verificationStatus: r.verificationStatus,
    reviewedAt: r.reviewedAt,
    updatedAt: r.updatedAt,
  };
  if (audience !== 'clinical') return base;
  return {
    ...base,
    exposureNotes: r.exposureNotes,
    source: r.source,
    sourceDocumentIds: (r.sourceDocumentIds ?? []).map(String),
    reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
    reviewNote: r.reviewNote,
    createdAt: r.createdAt,
    history: (r.history ?? []).map((h) => ({
      at: h.at,
      by: h.by ? String(h.by) : null,
      action: h.action,
      previous: h.previous ?? {},
    })),
  };
}

/** @param {'clinical'|'staff'|'family'} audience */
export async function listAllergies(schoolId, studentId, audience) {
  /** @type {Record<string, any>} */
  const filter = { schoolId, studentId };
  if (audience !== 'clinical') filter.verificationStatus = 'verified';
  const rows = await AllergyRecord.find(filter).sort({ allergenLabel: 1 }).lean();
  return rows.map((r) => allergyView(r, audience));
}

function pushHistory(record, action, previous, actorId) {
  record.history.push({ at: new Date(), by: actorId ?? null, action, previous });
  if (record.history.length > HISTORY_LIMIT) record.history.splice(0, record.history.length - HISTORY_LIMIT);
}

function snapshot(record, fields) {
  return Object.fromEntries(
    fields.map((f) => {
      const v = record.get(f);
      return [
        f,
        v && typeof v === 'object' && 'toObject' in v ? v.toObject() : Array.isArray(v) ? v.map(String) : v,
      ];
    }),
  );
}

async function loadRecord(schoolId, studentId, recordId, session) {
  const r = await AllergyRecord.findOne({ schoolId, studentId, _id: recordId }).session(session ?? null);
  if (!r) throw errors.notFound('Allergy record not found.');
  return r;
}

/**
 * Create a record. New records start unverified; a member holding `allergy.verify` verifies them
 * against the source document.
 */
/** @param {{ schoolId: any, studentId: any, body: any, actorId: any, req: any, session?: any }} p */
export async function createAllergy({ schoolId, studentId, body, actorId, req, session }) {
  const sourceDocumentIds = await assertAttachable({
    schoolId,
    studentId,
    ids: body.sourceDocumentIds,
    path: 'sourceDocumentIds',
    session,
  });
  let record;
  try {
    [record] = await AllergyRecord.create(
      [
        {
          ...body,
          sourceDocumentIds,
          allergenKey: allergenKey(body.allergenLabel),
          schoolId,
          studentId,
          verificationStatus: body.verificationStatus ?? 'unverified',
          createdBy: actorId,
          updatedBy: actorId,
        },
      ],
      session ? { session } : {},
    );
  } catch (err) {
    if (err?.code === 11000) throw exists();
    throw err;
  }
  await recordAudit({
    action: 'allergy.created',
    schoolId,
    actorId,
    entity: { type: 'AllergyRecord', id: record._id },
    metadata: { studentId: String(studentId), source: record.source },
    req,
    session,
  });
  return record;
}

/** Edit clinical fields. Prior values go to the record's history; a verified record returns to review. */
/** @param {{ schoolId: any, studentId: any, recordId: any, patch: any, actorId: any, req: any, session?: any, keepVerified?: boolean }} p */
export async function updateAllergy({
  schoolId,
  studentId,
  recordId,
  patch,
  actorId,
  req,
  session,
  keepVerified = false,
}) {
  const record = await loadRecord(schoolId, studentId, recordId, session);
  if (patch.sourceDocumentIds)
    patch.sourceDocumentIds = await assertAttachable({
      schoolId,
      studentId,
      ids: patch.sourceDocumentIds,
      path: 'sourceDocumentIds',
      session,
    });
  const before = snapshot(record, CLINICAL_FIELDS);
  record.set({ ...patch, updatedBy: actorId });
  if (patch.allergenLabel) record.set('allergenKey', allergenKey(patch.allergenLabel));
  const changed = CLINICAL_FIELDS.filter((f) => record.isModified(f));
  if (!changed.length) return record;
  pushHistory(record, 'updated', Object.fromEntries(changed.map((f) => [f, before[f]])), actorId);
  if (record.verificationStatus === 'verified' && !keepVerified) {
    record.set({ verificationStatus: 'pending_review', reviewedBy: null, reviewedAt: null });
  }
  try {
    await record.save({ session });
  } catch (err) {
    if (err?.code === 11000) throw exists();
    throw err;
  }
  await recordAudit({
    action: 'allergy.updated',
    schoolId,
    actorId,
    entity: { type: 'AllergyRecord', id: record._id },
    changes: changed,
    metadata: { studentId: String(studentId), verificationStatus: record.verificationStatus },
    req,
    session,
  });
  return record;
}

export async function verifyAllergy({ schoolId, studentId, recordId, decision, note, actorId, req }) {
  const record = await loadRecord(schoolId, studentId, recordId);
  pushHistory(record, decision, { verificationStatus: record.verificationStatus }, actorId);
  record.set({
    verificationStatus: decision,
    reviewedBy: actorId,
    reviewedAt: new Date(),
    reviewNote: note,
    updatedBy: actorId,
  });
  await record.save();
  await recordAudit({
    action: decision === 'verified' ? 'allergy.verified' : 'allergy.rejected',
    schoolId,
    actorId,
    entity: { type: 'AllergyRecord', id: record._id },
    metadata: { studentId: String(studentId) },
    req,
  });
  return record;
}

/** @param {{ schoolId: any, studentId: any, recordId: any, actorId: any, req: any, session?: any }} p */
export async function removeAllergy({ schoolId, studentId, recordId, actorId, req, session }) {
  const record = await loadRecord(schoolId, studentId, recordId, session);
  pushHistory(record, 'removed', snapshot(record, ['allergenLabel', 'verificationStatus']), actorId);
  record.set({ deletedAt: new Date(), deletedBy: actorId, updatedBy: actorId });
  await record.save({ session });
  await recordAudit({
    action: 'allergy.removed',
    schoolId,
    actorId,
    entity: { type: 'AllergyRecord', id: record._id },
    metadata: { studentId: String(studentId) },
    req,
    session,
  });
}

// ---- Family change requests ---------------------------------------------------------------------

/** @param {any} cr @param {{ audience: 'clinical'|'family', student?: any, submitter?: any, record?: any }} ctx */
export function changeRequestView(cr, ctx) {
  const view = {
    id: String(cr._id),
    studentId: String(cr.studentId),
    kind: cr.kind,
    allergyRecordId: cr.allergyRecordId ? String(cr.allergyRecordId) : null,
    allergenLabel: cr.proposed?.allergenLabel ?? ctx.record?.allergenLabel ?? null,
    proposed: cr.proposed ?? null,
    message: cr.message,
    documentIds: (cr.documentIds ?? []).map(String),
    status: cr.status,
    reviewerNotes: cr.reviewerNotes,
    decidedAt: cr.decidedAt,
    createdAt: cr.createdAt,
  };
  if (ctx.audience !== 'clinical') return view;
  return {
    ...view,
    student: ctx.student
      ? {
          id: String(ctx.student._id),
          firstName: ctx.student.firstName,
          lastName: ctx.student.lastName,
          preferredName: ctx.student.preferredName ?? '',
          studentNumber: ctx.student.studentNumber,
        }
      : null,
    submittedBy: ctx.submitter
      ? {
          id: String(ctx.submitter._id),
          firstName: ctx.submitter.name?.first ?? '',
          lastName: ctx.submitter.name?.last ?? '',
          email: ctx.submitter.email,
        }
      : { id: String(cr.submittedBy) },
    currentRecord: ctx.record ? allergyView(ctx.record, 'clinical') : null,
    decidedBy: cr.decidedBy ? String(cr.decidedBy) : null,
    resultRecordId: cr.resultRecordId ? String(cr.resultRecordId) : null,
  };
}

const MAX_OPEN_PER_FAMILY = 10;

export async function submitChangeRequest({ tenant, userId, student, body, req }) {
  const schoolId = tenant.schoolId;
  if (body.allergyRecordId) {
    // Families can change only what they can see: verified records.
    const r = await AllergyRecord.findOne({
      schoolId,
      studentId: student._id,
      _id: body.allergyRecordId,
      verificationStatus: 'verified',
    }).lean();
    if (!r)
      throw errors.validation([
        { location: 'body', path: 'allergyRecordId', message: 'Choose one of the listed allergies.' },
      ]);
  }
  const open = await AllergyChangeRequest.countDocuments({
    schoolId,
    studentId: student._id,
    submittedBy: userId,
    status: 'submitted',
  });
  if (open >= MAX_OPEN_PER_FAMILY)
    throw new ApiError(429, 'TOO_MANY_OPEN_REQUESTS', 'Wait for the nurse to review your earlier updates.');
  const documentIds = await assertAttachable({
    schoolId,
    studentId: student._id,
    ids: body.documentIds,
    ownerId: userId,
    path: 'documentIds',
  });
  const cr = await AllergyChangeRequest.create({
    schoolId,
    studentId: student._id,
    submittedBy: userId,
    kind: body.kind,
    allergyRecordId: body.allergyRecordId ?? null,
    proposed: body.kind === 'remove' ? null : body.proposed,
    message: body.message,
    documentIds,
  });
  await recordAudit({
    action: 'change_request.submitted',
    schoolId,
    actorId: userId,
    entity: { type: 'AllergyChangeRequest', id: cr._id },
    metadata: { studentId: String(student._id), kind: cr.kind },
    req,
  });
  notify(async () => {
    const reviewers = await membersWithPermission(schoolId, 'allergy.verify');
    const url = `${env().WEB_APP_URL}/s/${schoolId}/reviews`;
    for (const r of reviewers) await emails.reviewWaiting(r.email, tenant.school.name, url);
  });
  return changeRequestView(cr, { audience: 'family' });
}

/** Notifications never fail the request that triggered them. */
function notify(fn) {
  Promise.resolve()
    .then(fn)
    .catch((err) => logger.error({ err: { message: err.message } }, 'Notification failed'));
}

export async function listFamilyChangeRequests(schoolId, studentId, userId) {
  const rows = await AllergyChangeRequest.find({ schoolId, studentId, submittedBy: userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return rows.map((cr) => changeRequestView(cr, { audience: 'family' }));
}

export async function withdrawChangeRequest({ schoolId, studentId, userId, requestId, req }) {
  const cr = await AllergyChangeRequest.findOne({ schoolId, studentId, submittedBy: userId, _id: requestId });
  if (!cr) throw errors.notFound('Request not found.');
  if (cr.status !== 'submitted')
    throw new ApiError(409, 'REQUEST_DECIDED', 'This request was already reviewed.');
  cr.status = 'withdrawn';
  await cr.save();
  await recordAudit({
    action: 'change_request.withdrawn',
    schoolId,
    actorId: userId,
    entity: { type: 'AllergyChangeRequest', id: cr._id },
    req,
  });
  return changeRequestView(cr, { audience: 'family' });
}

async function decorate(schoolId, rows) {
  const [students, users, records] = await Promise.all([
    Student.find({ schoolId, _id: { $in: rows.map((r) => r.studentId) } })
      .setOptions({ withDeleted: true })
      .lean(),
    User.find({ _id: { $in: rows.map((r) => r.submittedBy) } }).lean(),
    AllergyRecord.find({ schoolId, _id: { $in: rows.map((r) => r.allergyRecordId).filter(Boolean) } })
      .setOptions({ withDeleted: true })
      .lean(),
  ]);
  const by = (list) => new Map(list.map((x) => [String(x._id), x]));
  const [s, u, r] = [by(students), by(users), by(records)];
  return rows.map((cr) =>
    changeRequestView(cr, {
      audience: 'clinical',
      student: s.get(String(cr.studentId)),
      submitter: u.get(String(cr.submittedBy)),
      record: cr.allergyRecordId ? r.get(String(cr.allergyRecordId)) : undefined,
    }),
  );
}

export async function listChangeRequests(schoolId, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId };
  if (q.status) filter.status = q.status;
  if (q.studentId) filter.studentId = q.studentId;
  const [rows, total] = await Promise.all([
    AllergyChangeRequest.find(filter)
      .sort({ createdAt: q.status === 'submitted' ? 1 : -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    AllergyChangeRequest.countDocuments(filter),
  ]);
  return { items: await decorate(schoolId, rows), total };
}

export async function getChangeRequest(schoolId, requestId) {
  const cr = await AllergyChangeRequest.findOne({ schoolId, _id: requestId }).lean();
  if (!cr) throw errors.notFound('Request not found.');
  const [view] = await decorate(schoolId, [cr]);
  return view;
}

/**
 * Apply or decline a family's request. Applying writes the (optionally corrected) values through the
 * same code paths as staff edits, inside one transaction, with source `parent_report`.
 */
export async function decideChangeRequest({ tenant, requestId, body, actorId, req }) {
  const schoolId = tenant.schoolId;
  const result = await withTransaction(async (session) => {
    const cr = await AllergyChangeRequest.findOne({ schoolId, _id: requestId }).session(session);
    if (!cr) throw errors.notFound('Request not found.');
    if (cr.status !== 'submitted')
      throw new ApiError(409, 'REQUEST_DECIDED', 'This request was already reviewed or withdrawn.');
    const student = await Student.findOne({ schoolId, _id: cr.studentId }).session(session);
    if (!student) throw errors.notFound('Student not found.');
    if (body.action === 'apply') {
      const values = body.final ?? cr.proposed;
      const verification = body.verify
        ? { verificationStatus: 'verified', reviewedBy: actorId, reviewedAt: new Date() }
        : {};
      if (cr.kind === 'add') {
        const rec = await createAllergy({
          schoolId,
          studentId: student._id,
          body: {
            ...values,
            source: 'parent_report',
            sourceDocumentIds: cr.documentIds.map(String),
            ...verification,
          },
          actorId,
          req,
          session,
        });
        cr.resultRecordId = rec._id;
      } else if (cr.kind === 'update') {
        const rec = await updateAllergy({
          schoolId,
          studentId: student._id,
          recordId: cr.allergyRecordId,
          patch: { ...values },
          actorId,
          req,
          session,
          keepVerified: false,
        });
        if (body.verify) {
          rec.set(verification);
          await rec.save({ session });
        }
        cr.resultRecordId = rec._id;
      } else {
        await removeAllergy({
          schoolId,
          studentId: student._id,
          recordId: cr.allergyRecordId,
          actorId,
          req,
          session,
        });
      }
    }
    cr.set({
      status: body.action === 'apply' ? 'applied' : 'declined',
      reviewerNotes: body.reviewerNotes,
      decidedBy: actorId,
      decidedAt: new Date(),
    });
    await cr.save({ session });
    await recordAudit({
      action: body.action === 'apply' ? 'change_request.applied' : 'change_request.declined',
      schoolId,
      actorId,
      entity: { type: 'AllergyChangeRequest', id: cr._id },
      metadata: { studentId: String(student._id), kind: cr.kind, verified: Boolean(body.verify) },
      req,
      session,
    });
    return cr;
  });
  notify(async () => {
    const family = await User.findById(result.submittedBy).lean();
    if (family)
      await emails.changeRequestDecided(
        family.email,
        tenant.school.name,
        `${env().WEB_APP_URL}/s/${schoolId}/children`,
      );
  });
  return getChangeRequest(schoolId, requestId);
}
