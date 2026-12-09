// @ts-check
// Two-step sign-in (TOTP) setup for the signed-in person. Required for platform administrators
// (PLATFORM_MFA_REQUIRED) and, when a school turns it on, for its administrators and nurses.
import { ApiError } from '../../utils/api-error.js';
import { decryptField, encryptField } from '../../utils/field-crypto.js';
import { newTotpSecret, otpauthUri, verifyTotp } from '../../utils/totp.js';
import { recordAudit } from '../audit/audit.service.js';
import { User } from '../users/user.model.js';
import { newRecoveryCodes } from './auth.service.js';
import { verifyPassword } from './password.service.js';

const wrongPassword = () => new ApiError(400, 'INVALID_PASSWORD', 'Your current password is not correct.');
const wrongCode = () =>
  new ApiError(400, 'MFA_INVALID', 'The code is not correct. Check your authenticator app and try again.');

async function loadWithSecrets(userId) {
  const user = await User.findById(userId).select(
    '+passwordHash +mfa.secretEnc +mfa.recoveryCodeHashes +mfa.lastStep',
  );
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
  return user;
}

/** Step 1: confirm the password, then create a new secret for the authenticator app. */
export async function startMfaSetup(userId, password, req) {
  const user = await loadWithSecrets(userId);
  if (!(await verifyPassword(user.passwordHash, password))) throw wrongPassword();
  if (user.mfa?.enabled) throw new ApiError(409, 'MFA_ALREADY_ENABLED', 'Two-step sign-in is already on.');
  const secret = newTotpSecret();
  user.set('mfa.secretEnc', encryptField(secret));
  user.set('mfa.lastStep', null);
  await user.save();
  await recordAudit({
    action: 'auth.mfa_setup_started',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  return { secret, otpauthUri: otpauthUri(secret, user.email) };
}

/** Step 2: a code from the app proves it was set up; turn two-step sign-in on. */
export async function enableMfa(userId, code, req) {
  const user = await loadWithSecrets(userId);
  if (user.mfa?.enabled) throw new ApiError(409, 'MFA_ALREADY_ENABLED', 'Two-step sign-in is already on.');
  if (!user.mfa?.secretEnc)
    throw new ApiError(409, 'MFA_SETUP_NOT_STARTED', 'Start the setup again to get a new key.');
  const step = verifyTotp(decryptField(user.mfa.secretEnc), code);
  if (step === null) throw wrongCode();
  const { codes, hashes } = newRecoveryCodes();
  user.set('mfa.enabled', true);
  user.set('mfa.enabledAt', new Date());
  user.set('mfa.lastStep', step);
  user.set('mfa.recoveryCodeHashes', hashes);
  await user.save();
  await recordAudit({
    action: 'auth.mfa_enabled',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  return { user, recoveryCodes: codes };
}

/** Turn two-step sign-in off: needs the password and a current code. Not allowed where it is required. */
export async function disableMfa(userId, password, code, req) {
  const user = await loadWithSecrets(userId);
  if (!user.mfa?.enabled) throw new ApiError(409, 'MFA_NOT_ENABLED', 'Two-step sign-in is not on.');
  if (user.platformRole === 'super_admin')
    throw new ApiError(403, 'MFA_REQUIRED', 'Platform administrators must keep two-step sign-in on.');
  if (!(await verifyPassword(user.passwordHash, password))) throw wrongPassword();
  if (verifyTotp(decryptField(/** @type {string} */ (user.mfa.secretEnc)), code) === null) throw wrongCode();
  user.set('mfa', {
    enabled: false,
    secretEnc: null,
    recoveryCodeHashes: [],
    lastStep: null,
    enabledAt: null,
  });
  await user.save();
  await recordAudit({
    action: 'auth.mfa_disabled',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  return user;
}

/** New recovery codes (the old ones stop working). Needs a current code. */
export async function regenerateRecoveryCodes(userId, code, req) {
  const user = await loadWithSecrets(userId);
  if (!user.mfa?.enabled) throw new ApiError(409, 'MFA_NOT_ENABLED', 'Two-step sign-in is not on.');
  if (verifyTotp(decryptField(/** @type {string} */ (user.mfa.secretEnc)), code) === null) throw wrongCode();
  const { codes, hashes } = newRecoveryCodes();
  user.set('mfa.recoveryCodeHashes', hashes);
  await user.save();
  await recordAudit({
    action: 'auth.mfa_recovery_codes_regenerated',
    actorId: user._id,
    entity: { type: 'User', id: user._id },
    req,
  });
  return { recoveryCodes: codes };
}

/** Roles that a school's "require two-step sign-in for staff" setting applies to. */
export const MFA_STAFF_ROLES = ['school_admin', 'nurse'];

export const mfaSetupRequired = () =>
  new ApiError(
    403,
    'MFA_SETUP_REQUIRED',
    'Turn on two-step sign-in in your account settings on the Allergy School website to continue.',
  );
