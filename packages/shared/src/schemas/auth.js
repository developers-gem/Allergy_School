// @ts-check
import { z } from 'zod';
import { LANGUAGE_CODES, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../constants.js';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH);
export const personNameSchema = z.string().trim().min(1).max(80);
export const languageSchema = z.enum(/** @type {[string, ...string[]]} */ (LANGUAGE_CODES));
const deviceLabelSchema = z.string().trim().max(100);
const opaqueTokenSchema = z.string().min(20).max(200);

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    deviceLabel: deviceLabelSchema.optional(),
  })
  .strict();
export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    firstName: personNameSchema,
    lastName: personNameSchema,
  })
  .strict();
export const refreshSchema = z.object({ refreshToken: opaqueTokenSchema.optional() }).strict();
export const tokenSchema = z.object({ token: opaqueTokenSchema }).strict();
export const emailOnlySchema = z.object({ email: emailSchema }).strict();
export const resetPasswordSchema = z.object({ token: opaqueTokenSchema, password: passwordSchema }).strict();
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH), newPassword: passwordSchema })
  .strict();
export const acceptInvitationSchema = z
  .object({
    firstName: personNameSchema.optional(),
    lastName: personNameSchema.optional(),
    password: passwordSchema.optional(),
    deviceLabel: deviceLabelSchema.optional(),
  })
  .strict();
export const updateMeSchema = z
  .object({
    firstName: personNameSchema,
    lastName: personNameSchema,
    phone: z.string().trim().max(32).nullable(),
    preferredLanguage: languageSchema,
  })
  .partial()
  .strict();

// ---- Mobile devices (push) ----------------------------------------------------------------------
export const DEVICE_PLATFORMS = ['ios', 'android'];
export const deviceRegisterSchema = z
  .object({
    /** The FCM registration token for this install. */
    token: z.string().trim().min(20).max(4096),
    platform: z.enum(DEVICE_PLATFORMS),
  })
  .strict();
export const deviceUnregisterSchema = z.object({ token: z.string().trim().min(20).max(4096) }).strict();

// ---- Two-step sign-in (TOTP) ---------------------------------------------------------------
export const totpCodeSchema = z
  .string()
  .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.');
export const recoveryCodeSchema = z.string().trim().min(8).max(20);
export const mfaVerifySchema = z
  .object({
    mfaToken: z.string().min(20).max(200),
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
    deviceLabel: deviceLabelSchema.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Enter either a code from your app or a recovery code.',
    path: ['code'],
  });
export const mfaSetupSchema = z.object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }).strict();
export const mfaCodeSchema = z.object({ code: totpCodeSchema }).strict();
export const mfaDisableSchema = z
  .object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH), code: totpCodeSchema })
  .strict();
