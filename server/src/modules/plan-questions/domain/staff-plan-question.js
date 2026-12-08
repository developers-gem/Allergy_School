// @ts-check
import { z } from 'zod';
import { approvedPlanSchema } from '../../emergency-plans/domain/emergency-guide.js';
import { validateAnswerDraft } from './plan-questions.js';

export const staffPlanQuestionSchema = approvedPlanSchema
  .extend({ question: z.string().trim().min(1).max(2000), confirmedNurse: z.literal(true) })
  .strict();
export const validateStaffPlanExplanation = validateAnswerDraft;
