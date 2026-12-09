// @ts-check
import { withTransaction } from '../../db/connection.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { School } from '../schools/school.model.js';
import { SchoolSubscription } from '../schools/subscription.model.js';
import { createInvitation, invitationView, sendInvitationEmail } from '../invitations/invitations.service.js';
import { revokeAllSessions } from '../auth/auth.service.js';
import { User } from '../users/user.model.js';

/**
 * Onboard a school: create it (status onboarding), its subscription, and an invitation for the first
 * school administrator — atomically. The school becomes active when that administrator accepts.
 */
export async function onboardSchool(input, actor) {
  const existing = await School.findOne({ slug: input.school.slug }).lean();
  if (existing) throw new ApiError(409, 'SLUG_TAKEN', 'A school with this slug already exists.');
  const result = await withTransaction(async (session) => {
    const [school] = await School.create(
      [{ ...input.school, status: 'onboarding', createdBy: actor.userId, updatedBy: actor.userId }],
      { session },
    );
    const [subscription] = await SchoolSubscription.create(
      [
        {
          schoolId: school._id,
          plan: input.subscription?.plan ?? 'trial',
          status: input.subscription?.plan && input.subscription.plan !== 'trial' ? 'active' : 'trialing',
          seats: input.subscription?.seats ?? 50,
        },
      ],
      { session },
    );
    const { invitation, rawToken } = await createInvitation({
      schoolId: school._id,
      email: input.admin.email,
      roles: ['school_admin'],
      title: input.admin.title ?? 'School administrator',
      actorId: actor.userId,
      req: actor.req,
      session,
    });
    await recordAudit({
      action: 'platform.school_onboarded',
      schoolId: school._id,
      actorId: actor.userId,
      entity: { type: 'School', id: school._id },
      metadata: { plan: subscription.plan },
      req: actor.req,
      session,
    });
    return { school, subscription, invitation, rawToken };
  });
  await sendInvitationEmail(result.school._id, input.admin.email, result.rawToken);
  return {
    school: result.school,
    subscription: result.subscription,
    invitation: invitationView(result.invitation),
  };
}

export async function setUserStatus(userId, status, actor) {
  if (String(userId) === actor.userId)
    throw new ApiError(409, 'SELF_DEACTIVATION', 'You cannot change your own account status.');
  const user = await User.findById(userId);
  if (!user) throw errors.notFound('User not found.');
  user.status = status;
  await user.save();
  if (status === 'deactivated') await revokeAllSessions(user._id, 'deactivated');
  await recordAudit({
    action: status === 'active' ? 'platform.user_reactivated' : 'platform.user_deactivated',
    actorId: actor.userId,
    entity: { type: 'User', id: user._id },
    changes: ['status'],
    req: actor.req,
  });
  return user;
}

/**
 * Clears two-step sign-in for someone who lost their authenticator and recovery codes, and signs
 * them out everywhere. Only after support has confirmed who they are; the reason is audited.
 * Platform administrators cannot reset their own.
 */
export async function resetUserMfa(userId, reason, actor) {
  if (String(userId) === actor.userId)
    throw new ApiError(
      409,
      'SELF_MFA_RESET',
      'Ask another platform administrator to reset your two-step sign-in.',
    );
  const user = await User.findById(userId);
  if (!user) throw errors.notFound('User not found.');
  if (!user.mfa?.enabled)
    throw new ApiError(409, 'MFA_NOT_ENABLED', 'Two-step sign-in is not on for this account.');
  user.set('mfa', {
    enabled: false,
    secretEnc: null,
    recoveryCodeHashes: [],
    lastStep: null,
    enabledAt: null,
  });
  await user.save();
  await revokeAllSessions(user._id, 'mfa_reset');
  await recordAudit({
    action: 'platform.user_mfa_reset',
    actorId: actor.userId,
    entity: { type: 'User', id: user._id },
    changes: ['mfa'],
    metadata: { reason },
    req: actor.req,
  });
  return user;
}
