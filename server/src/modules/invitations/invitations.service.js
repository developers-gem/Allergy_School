// @ts-check
import { SYSTEM_ROLES } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { withTransaction } from '../../db/connection.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { hashToken, randomToken } from '../../utils/crypto.js';
import { emails } from '../../services/mailer.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { School } from '../schools/school.model.js';
import { SchoolMembership } from '../memberships/membership.model.js';
import { Role } from '../roles/role.model.js';
import { assertValidRoles } from '../roles/roles.service.js';
import { hashPassword } from '../auth/password.service.js';
import { Student } from '../students/student.model.js';
import { createGuardianLink } from '../students/students.service.js';
import { Invitation, invitationStatus } from './invitation.model.js';

const DAY_MS = 86_400_000;
const invalidInvitation = () =>
  new ApiError(404, 'INVITATION_INVALID', 'This invitation is invalid, expired or already used.');

/** @param {any} inv */
export function invitationView(inv) {
  return {
    id: String(inv._id),
    email: inv.email,
    roles: inv.roles,
    title: inv.title,
    studentLinks: (inv.studentLinks ?? []).map((l) => ({
      studentId: String(l.studentId),
      relationship: l.relationship,
    })),
    status: invitationStatus(inv),
    invitedBy: inv.invitedBy ? String(inv.invitedBy) : null,
    expiresAt: inv.expiresAt,
    acceptedAt: inv.acceptedAt,
    createdAt: inv.createdAt,
  };
}

/**
 * Create an invitation (inside an optional outer transaction). Returns the raw token so the caller can
 * email it after commit. Pending invitations for the same email are revoked.
 * @param {{ schoolId: any, email: string, roles: string[], title?: string, studentLinks?: { studentId: any, relationship: string }[], actorId: any, req: any, session?: any }} p
 */
export async function createInvitation(p) {
  const opts = p.session ? { session: p.session } : {};
  const roles = await assertValidRoles(p.schoolId, p.roles, p.session);
  const studentLinks = p.studentLinks ?? [];
  if (studentLinks.length) {
    if (roles.length !== 1 || roles[0] !== 'guardian') {
      throw errors.validation([
        {
          location: 'body',
          path: 'studentLinks',
          message: 'Only family invitations can be linked to students.',
        },
      ]);
    }
    const ids = [...new Set(studentLinks.map((l) => String(l.studentId)))];
    const found = await Student.countDocuments({ schoolId: p.schoolId, _id: { $in: ids } }, opts);
    if (found !== ids.length || ids.length !== studentLinks.length) {
      throw errors.validation([
        { location: 'body', path: 'studentLinks', message: 'Choose each student once, from this school.' },
      ]);
    }
  }
  const existingUser = await User.findOne({ email: p.email }, null, opts).lean();
  if (existingUser) {
    const member = await SchoolMembership.findOne(
      { schoolId: p.schoolId, userId: existingUser._id, status: 'active' },
      null,
      opts,
    ).lean();
    if (member)
      throw new ApiError(409, 'ALREADY_MEMBER', 'This person is already an active member of the school.');
  }
  await Invitation.updateMany(
    { schoolId: p.schoolId, email: p.email, acceptedAt: null, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    opts,
  );
  const raw = randomToken();
  const [inv] = await Invitation.create(
    [
      {
        schoolId: p.schoolId,
        email: p.email,
        roles,
        title: p.title ?? '',
        studentLinks,
        tokenHash: hashToken(raw),
        invitedBy: p.actorId,
        expiresAt: new Date(Date.now() + env().INVITATION_TTL_DAYS * DAY_MS),
      },
    ],
    opts,
  );
  await recordAudit({
    action: 'invitation.created',
    schoolId: p.schoolId,
    actorId: p.actorId,
    entity: { type: 'Invitation', id: inv._id },
    metadata: { roles, linkedStudents: studentLinks.length },
    req: p.req,
    session: p.session,
  });
  return { invitation: inv, rawToken: raw };
}

export async function sendInvitationEmail(schoolId, email, rawToken) {
  const school = await School.findById(schoolId).lean();
  await emails.invitation(email, school?.name ?? 'Your school', `${env().WEB_APP_URL}/invite/${rawToken}`);
}

export async function inviteMember({ schoolId, email, roles, title, studentLinks, actorId, req }) {
  const { invitation, rawToken } = await createInvitation({
    schoolId,
    email,
    roles,
    title,
    studentLinks,
    actorId,
    req,
  });
  await sendInvitationEmail(schoolId, email, rawToken);
  return invitation;
}

export async function revokeInvitation(schoolId, invitationId, actor) {
  const inv = await Invitation.findOne({ schoolId, _id: invitationId });
  if (!inv) throw errors.notFound('Invitation not found.');
  if (invitationStatus(inv) !== 'pending')
    throw new ApiError(409, 'INVITATION_NOT_PENDING', 'Only pending invitations can be revoked.');
  inv.revokedAt = new Date();
  await inv.save();
  await recordAudit({
    action: 'invitation.revoked',
    schoolId,
    actorId: actor.userId,
    entity: { type: 'Invitation', id: inv._id },
    req: actor.req,
  });
  return inv;
}

/** Resend = replace with a fresh token and expiry (old link stops working). */
export async function resendInvitation(schoolId, invitationId, actor) {
  const inv = await Invitation.findOne({ schoolId, _id: invitationId });
  if (!inv || inv.acceptedAt) throw errors.notFound('Invitation not found.');
  return inviteMember({
    schoolId,
    email: inv.email,
    roles: inv.roles,
    title: inv.title,
    studentLinks: (inv.studentLinks ?? []).map((l) => ({
      studentId: l.studentId,
      relationship: l.relationship,
    })),
    actorId: actor.userId,
    req: actor.req,
  });
}

/** Token lookup is the one legitimate cross-tenant read: the token itself identifies the school. */
async function findPendingByToken(raw, session) {
  const inv = await Invitation.findOne({ tokenHash: hashToken(raw) }, null, { session }).setOptions({
    crossTenant: true,
  });
  if (!inv || invitationStatus(inv) !== 'pending') throw invalidInvitation();
  return inv;
}

export async function previewInvitation(raw) {
  const inv = await findPendingByToken(raw);
  const [school, user] = await Promise.all([
    School.findById(inv.schoolId).lean(),
    User.findOne({ email: inv.email }).lean(),
  ]);
  if (!school || school.status === 'closed' || school.status === 'suspended') throw invalidInvitation();
  const custom = await Role.find({ schoolId: inv.schoolId, key: { $in: inv.roles } }).lean();
  return {
    school: { id: String(school._id), name: school.name },
    email: inv.email,
    roles: inv.roles.map((key) => ({
      key,
      name: SYSTEM_ROLES[key]?.name ?? custom.find((r) => r.key === key)?.name ?? key,
    })),
    expiresAt: inv.expiresAt,
    accountExists: Boolean(user),
    linkedStudentCount: (inv.studentLinks ?? []).length,
  };
}

/**
 * Accept an invitation.
 * - New email: creates the account (email counts as verified: the invitee received the link).
 * - Existing account: the caller must be signed in as that account.
 * @returns {Promise<{ user: any, membership: any, school: any, newAccount: boolean }>}
 */
export async function acceptInvitation(raw, body, authUserId, req) {
  return withTransaction(async (session) => {
    const inv = await findPendingByToken(raw, session);
    const school = await School.findById(inv.schoolId, null, { session });
    if (!school || school.status === 'closed' || school.status === 'suspended') throw invalidInvitation();

    let user = await User.findOne({ email: inv.email }, null, { session });
    let newAccount = false;
    if (user) {
      if (!authUserId || String(user._id) !== String(authUserId)) {
        throw new ApiError(
          409,
          'SIGN_IN_REQUIRED',
          'An account already exists for this email. Sign in to accept the invitation.',
        );
      }
      if (user.status !== 'active') throw errors.forbidden('This account is deactivated.');
      user.emailVerifiedAt ??= new Date();
      await user.save({ session });
    } else {
      if (!body.firstName || !body.lastName || !body.password) {
        throw errors.validation(
          ['firstName', 'lastName', 'password']
            .filter((f) => !body[f])
            .map((f) => ({ location: 'body', path: f, message: 'Required to create your account.' })),
        );
      }
      [user] = await User.create(
        [
          {
            email: inv.email,
            passwordHash: await hashPassword(body.password),
            name: { first: body.firstName, last: body.lastName },
            emailVerifiedAt: new Date(),
          },
        ],
        { session },
      );
      newAccount = true;
    }

    let membership = await SchoolMembership.findOne({ schoolId: inv.schoolId, userId: user._id }, null, {
      session,
    });
    if (membership) {
      membership.set({
        roles: inv.roles,
        status: 'active',
        title: inv.title || membership.title,
        deactivatedAt: null,
        updatedBy: inv.invitedBy,
      });
      await membership.save({ session });
    } else {
      [membership] = await SchoolMembership.create(
        [
          {
            schoolId: inv.schoolId,
            userId: user._id,
            roles: inv.roles,
            status: 'active',
            title: inv.title,
            createdBy: inv.invitedBy,
            updatedBy: inv.invitedBy,
          },
        ],
        { session },
      );
    }

    inv.acceptedAt = new Date();
    inv.acceptedBy = user._id;
    await inv.save({ session });

    // Guardian invitations: link the students chosen by staff (skipping any archived since).
    for (const l of inv.studentLinks ?? []) {
      const exists = await Student.exists({ schoolId: inv.schoolId, _id: l.studentId }).session(session);
      if (!exists) continue;
      await createGuardianLink({
        schoolId: inv.schoolId,
        studentId: l.studentId,
        userId: user._id,
        fields: { relationship: l.relationship },
        actorId: inv.invitedBy,
        req,
        session,
      });
    }

    if (school.status === 'onboarding' && inv.roles.includes('school_admin')) {
      school.status = 'active';
      await school.save({ session });
    }
    await recordAudit({
      action: 'invitation.accepted',
      schoolId: inv.schoolId,
      actorId: user._id,
      entity: { type: 'Invitation', id: inv._id },
      metadata: { roles: inv.roles, newAccount },
      req,
      session,
    });
    return { user, membership, school, newAccount };
  });
}
