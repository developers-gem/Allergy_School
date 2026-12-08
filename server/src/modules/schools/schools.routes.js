// @ts-check
import { z } from 'zod';
import { LANGUAGE_CODES } from '@allergy-school/shared';
import { schoolParams } from '../../http/route.js';
import { recordAudit } from '../audit/audit.service.js';
import { School, isValidTimeZone, publicSchool } from './school.model.js';

export const addressSchema = z
  .object({
    line1: z.string().trim().max(160),
    line2: z.string().trim().max(160),
    city: z.string().trim().max(100),
    region: z.string().trim().max(100),
    postalCode: z.string().trim().max(20),
    country: z.string().trim().length(2).toUpperCase(),
  })
  .partial()
  .strict();
export const timezoneSchema = z.string().refine(isValidTimeZone, 'Choose a valid time zone.');
export const contactSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254).or(z.literal('')),
    phone: z.string().trim().max(32),
  })
  .partial()
  .strict();

const settingsSchema = z
  .object({
    smallCountThreshold: z.number().int().min(1).max(50),
    allowedLanguages: z.array(z.enum(/** @type {[string, ...string[]]} */ (LANGUAGE_CODES))).min(1),
    requireMfaForStaff: z.boolean(),
    requireNurseApproval: z.boolean(),
    aiEnabled: z.boolean(),
  })
  .partial()
  .strict();
const updateSchoolSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    address: addressSchema,
    timezone: timezoneSchema,
    locale: z.string().trim().max(20),
    contact: contactSchema,
    settings: settingsSchema,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field.');

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerSchoolRoutes(route) {
  const tag = 'Schools';
  route({
    method: 'get',
    path: '/schools/:schoolId',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    summary: 'Get the school profile and your permissions in it',
    handler: async ({ tenant }) => ({
      ...publicSchool(tenant.school),
      myRoles: tenant.membership.roles,
      myPermissions: [...tenant.permissions].sort(),
    }),
  });
  route({
    method: 'patch',
    path: '/schools/:schoolId',
    access: 'school',
    permission: 'school.manage',
    tag,
    params: schoolParams,
    body: updateSchoolSchema,
    summary: 'Update the school profile and settings',
    handler: async ({ tenant, auth, body, req }) => {
      const school = await School.findById(tenant.schoolId);
      const { address, contact, settings, ...rest } = body;
      school.set(rest);
      for (const [group, values] of Object.entries({ address, contact, settings })) {
        for (const [k, v] of Object.entries(values ?? {})) school.set(`${group}.${k}`, v);
      }
      school.set('updatedBy', auth.userId);
      const changes = school
        .modifiedPaths({ includeChildren: true })
        .filter((p) => p.includes('.') || !['address', 'contact', 'settings', 'updatedBy'].includes(p));
      await school.save();
      await recordAudit({
        action: 'school.updated',
        schoolId: tenant.schoolId,
        actorId: auth.userId,
        entity: { type: 'School', id: school._id },
        changes,
        req,
      });
      return publicSchool(school);
    },
  });
}
