// @ts-check
import { SUBSCRIPTION_PLANS, SUBSCRIPTION_STATUSES } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';

const subscriptionSchema = createSchema({
  plan: { type: String, enum: SUBSCRIPTION_PLANS, default: 'trial' },
  status: { type: String, enum: SUBSCRIPTION_STATUSES, default: 'trialing' },
  seats: { type: Number, min: 0, default: 50 },
  aiMonthlyQuota: { type: Number, min: 0, default: 1000 },
  periodStart: { type: Date, default: () => new Date() },
  periodEnd: { type: Date, default: null },
  externalRef: { type: String, maxlength: 120, default: null },
});
subscriptionSchema.plugin(tenantScoped, { index: false });
subscriptionSchema.index({ schoolId: 1 }, { unique: true });

export const SchoolSubscription = defineModel('SchoolSubscription', subscriptionSchema);
