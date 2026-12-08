// @ts-check
import { ApiError, errors } from '../../utils/api-error.js';
import { containsRegex, pageMeta } from '../../utils/pagination.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { School } from '../schools/school.model.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { Classroom, StudentGroup, assertAllInSchool } from '../structure/structure.models.js';
import { Student } from './student.model.js';
import { StudentGuardian } from './student-guardian.model.js';
import { canAccessStudent, studentAccess, studentScopeFilter } from './students.policy.js';

/** @param {any} s @param {{ canSeeNotes: boolean }} access @param {Map<string, any>} [classrooms] */
export function studentView(s, access, classrooms) {
  const classroom = s.classroomId ? classrooms?.get(String(s.classroomId)) : null;
  return {
    id: String(s._id),
    studentNumber: s.studentNumber,
    firstName: s.firstName,
    lastName: s.lastName,
    preferredName: s.preferredName ?? '',
    dateOfBirth: s.dateOfBirth ?? null,
    grade: s.grade ?? null,
    classroomId: s.classroomId ? String(s.classroomId) : null,
    classroomName: classroom?.name ?? null,
    groupIds: (s.groupIds ?? []).map(String),
    enrollmentStatus: s.enrollmentStatus,
    emergencyContacts: (s.emergencyContacts ?? []).map((c) => ({
      name: c.name,
      relationship: c.relationship,
      phone: c.phone,
      priority: c.priority,
    })),
    ...(access.canSeeNotes ? { notes: s.notes ?? '' } : {}),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

async function classroomMap(schoolId, students) {
  const ids = [
    ...new Set(
      students
        .map((s) => s.classroomId)
        .filter(Boolean)
        .map(String),
    ),
  ];
  if (!ids.length) return new Map();
  const rooms = await Classroom.find({ schoolId, _id: { $in: ids } }).lean();
  return new Map(rooms.map((r) => [String(r._id), r]));
}

const numberTaken = () =>
  new ApiError(409, 'STUDENT_NUMBER_TAKEN', 'Another student in this school already has this number.');

async function assertPlacement(schoolId, body) {
  if (body.classroomId) await assertAllInSchool(Classroom, schoolId, [body.classroomId], 'classroomId');
  if (body.groupIds?.length) await assertAllInSchool(StudentGroup, schoolId, body.groupIds, 'groupIds');
}

/** Load a student the caller may see, or 404 (out-of-scope students are indistinguishable from missing). */
export async function loadStudent(tenant, studentId) {
  const s = await Student.findOne({ schoolId: tenant.schoolId, _id: studentId });
  if (!s || !canAccessStudent(tenant, s)) throw errors.notFound('Student not found.');
  return s;
}

export async function listStudents(tenant, q) {
  const access = studentAccess(tenant);
  /** @type {any[]} */
  const and = [studentScopeFilter(tenant)];
  if (q.q) {
    const rx = containsRegex(q.q);
    and.push({ $or: [{ firstName: rx }, { lastName: rx }, { preferredName: rx }, { studentNumber: rx }] });
  }
  if (q.classroomId) and.push({ classroomId: q.classroomId });
  if (q.groupId) and.push({ groupIds: q.groupId });
  if (q.grade) and.push({ grade: q.grade });
  if (q.enrollmentStatus) and.push({ enrollmentStatus: q.enrollmentStatus });
  const filter = { schoolId: tenant.schoolId, $and: and };
  const [items, total] = await Promise.all([
    Student.find(filter)
      .sort({ lastName: 1, firstName: 1, _id: 1 })
      .collation({ locale: 'en', strength: 2 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Student.countDocuments(filter),
  ]);
  const rooms = await classroomMap(tenant.schoolId, items);
  return {
    items: items.map((s) => studentView(s, access, rooms)),
    meta: { ...pageMeta(q, total), scope: access.scope },
  };
}

export async function getStudent(tenant, studentId) {
  const s = await loadStudent(tenant, studentId);
  const access = studentAccess(tenant);
  return { ...studentView(s, access, await classroomMap(tenant.schoolId, [s])), access };
}

export async function createStudent(tenant, body, actor) {
  await assertPlacement(tenant.schoolId, body);
  let s;
  try {
    s = await Student.create({
      ...body,
      schoolId: tenant.schoolId,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    });
  } catch (err) {
    if (err?.code === 11000) throw numberTaken();
    throw err;
  }
  await recordAudit({
    action: 'student.created',
    schoolId: tenant.schoolId,
    actorId: actor.userId,
    entity: { type: 'Student', id: s._id },
    req: actor.req,
  });
  return studentView(s, studentAccess(tenant), await classroomMap(tenant.schoolId, [s]));
}

export async function updateStudent(tenant, studentId, patch, actor) {
  const s = await loadStudent(tenant, studentId);
  await assertPlacement(tenant.schoolId, patch);
  s.set({ ...patch, updatedBy: actor.userId });
  const changes = s.modifiedPaths({ includeChildren: false }).filter((p) => p !== 'updatedBy');
  try {
    await s.save();
  } catch (err) {
    if (err?.code === 11000) throw numberTaken();
    throw err;
  }
  if (changes.length) {
    // Field names only: values (names, contacts, notes) never enter the audit log.
    await recordAudit({
      action: 'student.updated',
      schoolId: tenant.schoolId,
      actorId: actor.userId,
      entity: { type: 'Student', id: s._id },
      changes,
      req: actor.req,
    });
  }
  return studentView(s, studentAccess(tenant), await classroomMap(tenant.schoolId, [s]));
}

export async function archiveStudent(tenant, studentId, actor) {
  const s = await loadStudent(tenant, studentId);
  await s.softDelete(actor.userId);
  await recordAudit({
    action: 'student.archived',
    schoolId: tenant.schoolId,
    actorId: actor.userId,
    entity: { type: 'Student', id: s._id },
    req: actor.req,
  });
}

// ---- Guardian links -----------------------------------------------------------------------------

/** @param {any} link @param {any} [user] */
export function guardianLinkView(link, user) {
  return {
    id: String(link._id),
    studentId: String(link.studentId),
    userId: String(link.userId),
    firstName: user?.name?.first ?? '',
    lastName: user?.name?.last ?? '',
    email: user?.email ?? null,
    relationship: link.relationship,
    isPrimary: link.isPrimary,
    receivesNotifications: link.receivesNotifications,
    canSubmitUpdates: link.canSubmitUpdates,
    verifiedAt: link.verifiedAt ?? null,
    createdAt: link.createdAt,
  };
}

export async function listGuardians(tenant, studentId) {
  const s = await loadStudent(tenant, studentId);
  const links = await StudentGuardian.find({ schoolId: tenant.schoolId, studentId: s._id })
    .sort({ isPrimary: -1, createdAt: 1 })
    .lean();
  const users = await User.find({ _id: { $in: links.map((l) => l.userId) } }).lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return links.map((l) => guardianLinkView(l, byId.get(String(l.userId))));
}

/**
 * Create a guardian link (used by staff and by guardian invitation acceptance).
 * Idempotent: an existing link for the same student and user is returned unchanged.
 * @param {{ schoolId: any, studentId: any, userId: any, fields: any, actorId: any, req: any, session?: any }} p
 */
export async function createGuardianLink({ schoolId, studentId, userId, fields, actorId, req, session }) {
  const opts = session ? { session } : {};
  const existing = await StudentGuardian.findOne({ schoolId, studentId, userId }, null, opts);
  if (existing) return { link: existing, created: false };
  if (fields.isPrimary) {
    await StudentGuardian.updateMany(
      { schoolId, studentId, isPrimary: true },
      { $set: { isPrimary: false } },
      opts,
    );
  }
  const [link] = await StudentGuardian.create(
    [
      {
        schoolId,
        studentId,
        userId,
        ...fields,
        verifiedBy: actorId,
        verifiedAt: new Date(),
        createdBy: actorId,
        updatedBy: actorId,
      },
    ],
    opts,
  );
  await recordAudit({
    action: 'guardian.linked',
    schoolId,
    actorId,
    entity: { type: 'Student', id: studentId },
    metadata: { linkId: String(link._id) },
    req,
    session,
  });
  return { link, created: true };
}

export async function linkGuardian(tenant, studentId, body, actor) {
  const s = await loadStudent(tenant, studentId);
  const m = await SchoolMembership.findOne({ schoolId: tenant.schoolId, _id: body.membershipId }).lean();
  if (!m || m.status !== 'active' || !m.roles.includes('guardian')) {
    throw errors.validation([
      { location: 'body', path: 'membershipId', message: 'Choose an active family member of this school.' },
    ]);
  }
  const { membershipId: _ignored, ...fields } = body;
  const { link, created } = await createGuardianLink({
    schoolId: tenant.schoolId,
    studentId: s._id,
    userId: m.userId,
    fields,
    actorId: actor.userId,
    req: actor.req,
  });
  if (!created)
    throw new ApiError(409, 'ALREADY_LINKED', 'This family member is already linked to the student.');
  return guardianLinkView(link, await User.findById(m.userId).lean());
}

export async function updateGuardianLink(tenant, studentId, linkId, patch, actor) {
  const s = await loadStudent(tenant, studentId);
  const link = await StudentGuardian.findOne({ schoolId: tenant.schoolId, studentId: s._id, _id: linkId });
  if (!link) throw errors.notFound('Link not found.');
  if (patch.isPrimary) {
    await StudentGuardian.updateMany(
      { schoolId: tenant.schoolId, studentId: s._id, _id: { $ne: link._id }, isPrimary: true },
      { $set: { isPrimary: false } },
    );
  }
  link.set({ ...patch, updatedBy: actor.userId });
  const changes = link.modifiedPaths({ includeChildren: false }).filter((p) => p !== 'updatedBy');
  await link.save();
  if (changes.length) {
    await recordAudit({
      action: 'guardian.link_updated',
      schoolId: tenant.schoolId,
      actorId: actor.userId,
      entity: { type: 'Student', id: s._id },
      changes,
      metadata: { linkId: String(link._id) },
      req: actor.req,
    });
  }
  return guardianLinkView(link, await User.findById(link.userId).lean());
}

export async function unlinkGuardian(tenant, studentId, linkId, actor) {
  const s = await loadStudent(tenant, studentId);
  const link = await StudentGuardian.findOne({ schoolId: tenant.schoolId, studentId: s._id, _id: linkId });
  if (!link) throw errors.notFound('Link not found.');
  await link.softDelete(actor.userId);
  await recordAudit({
    action: 'guardian.unlinked',
    schoolId: tenant.schoolId,
    actorId: actor.userId,
    entity: { type: 'Student', id: s._id },
    metadata: { linkId: String(link._id) },
    req: actor.req,
  });
}

/** Students in the caller's scope that are linked to a family member (guardian membership). */
export async function studentsForGuardian(tenant, membershipId) {
  const m = await SchoolMembership.findOne({ schoolId: tenant.schoolId, _id: membershipId }).lean();
  if (!m) throw errors.notFound('Member not found.');
  const links = await StudentGuardian.find({ schoolId: tenant.schoolId, userId: m.userId }).lean();
  if (!links.length) return [];
  const list = await Student.find({
    schoolId: tenant.schoolId,
    $and: [{ _id: { $in: links.map((l) => l.studentId) } }, studentScopeFilter(tenant)],
  })
    .sort({ lastName: 1, firstName: 1 })
    .lean();
  const linkByStudent = new Map(links.map((l) => [String(l.studentId), l]));
  return list.map((s) => {
    const l = linkByStudent.get(String(s._id));
    return {
      linkId: String(l._id),
      relationship: l.relationship,
      isPrimary: l.isPrimary,
      student: {
        id: String(s._id),
        firstName: s.firstName,
        lastName: s.lastName,
        preferredName: s.preferredName ?? '',
        grade: s.grade ?? null,
      },
    };
  });
}

/** A guardian's linked children across schools where their guardian membership is active. */
export async function myChildren(userId) {
  const memberships = await SchoolMembership.find({ userId, status: 'active', roles: 'guardian' })
    .setOptions({ crossTenant: true })
    .lean();
  if (!memberships.length) return [];
  const schoolIds = memberships.map((m) => m.schoolId);
  const schools = await School.find({ _id: { $in: schoolIds }, status: 'active' }).lean();
  const activeSchoolIds = schools.map((s) => s._id);
  const links = await StudentGuardian.find({ userId, schoolId: { $in: activeSchoolIds } })
    .setOptions({ crossTenant: true })
    .lean();
  const students = await Student.find({
    _id: { $in: links.map((l) => l.studentId) },
    schoolId: { $in: activeSchoolIds },
  })
    .setOptions({ crossTenant: true })
    .lean();
  const studentById = new Map(students.map((s) => [String(s._id), s]));
  const schoolById = new Map(schools.map((s) => [String(s._id), s]));
  return links
    .filter((l) => studentById.has(String(l.studentId)))
    .map((l) => {
      const s = studentById.get(String(l.studentId));
      return {
        linkId: String(l._id),
        schoolId: String(l.schoolId),
        schoolName: schoolById.get(String(l.schoolId))?.name ?? '',
        relationship: l.relationship,
        isPrimary: l.isPrimary,
        student: {
          id: String(s._id),
          firstName: s.firstName,
          lastName: s.lastName,
          preferredName: s.preferredName ?? '',
          grade: s.grade ?? null,
          enrollmentStatus: s.enrollmentStatus,
        },
      };
    });
}
