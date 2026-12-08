import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS, SYSTEM_ROLES, resolvePermissions } from '@allergy-school/shared';

/**
 * Replaces the prototype's role-check tests (canGenerateGuide, canReviewLabel, canDraftIncident,
 * isActivityAdmin, canAnalyzeTaskBlockers, canReviewTaskPriority, canManageTasks, canCompleteTask).
 * Prototype "staff" maps to nurse/teacher/cafeteria, "admin" to school_admin, "parent" to guardian.
 */
const can = (roles, permission) => resolvePermissions(roles).has(permission);
const staffRoles = ['nurse', 'teacher', 'cafeteria'];

describe('permission catalog preserves prototype access rules', () => {
  it('every system-role permission exists in the catalog', () => {
    for (const role of Object.values(SYSTEM_ROLES))
      for (const p of role.permissions) expect(PERMISSION_KEYS).toContain(p);
  });
  it('emergency guides: staff and admins, never families (canGenerateGuide)', () => {
    expect(can(['school_admin'], 'guide.generate')).toBe(true);
    expect(can(['nurse'], 'guide.generate')).toBe(true);
    expect(can(['teacher'], 'guide.generate')).toBe(true);
    expect(can(['guardian'], 'guide.generate')).toBe(false);
    expect(can([], 'guide.generate')).toBe(false);
  });
  it('briefings, translations, plan-answer drafts and staff explanations are never available to families', () => {
    for (const p of [
      'briefing.generate',
      'translation.generate',
      'planQuestion.draft',
      'planQuestion.release',
      'staffPlanQuestion.ask',
    ]) {
      expect(can(['guardian'], p)).toBe(false);
      expect(can(['school_admin'], p)).toBe(true);
    }
  });
  it('ingredient label review: cafeteria staff and admins, not families (canReviewLabel)', () => {
    expect(can(['cafeteria'], 'cafeteria.review')).toBe(true);
    expect(can(['school_admin'], 'cafeteria.review')).toBe(true);
    expect(can(['guardian'], 'cafeteria.review')).toBe(false);
  });
  it('incident reporting: all staff, never families (canDraftIncident)', () => {
    for (const r of [...staffRoles, 'school_admin']) expect(can([r], 'incident.report')).toBe(true);
    expect(can(['guardian'], 'incident.report')).toBe(false);
  });
  it('activity analytics, insights and task analysis: administrators only', () => {
    for (const p of ['analytics.read', 'insights.generate', 'task.manage']) {
      expect(can(['school_admin'], p)).toBe(true);
      for (const r of [...staffRoles, 'guardian']) expect(can([r], p)).toBe(false);
    }
  });
  it('staff update only their own tasks; families cannot (canCompleteTask)', () => {
    for (const r of staffRoles) expect(can([r], 'task.update_own')).toBe(true);
    expect(can(['guardian'], 'task.update_own')).toBe(false);
  });
  it('overrides grant and deny individual permissions', () => {
    expect(resolvePermissions(['teacher'], { grant: ['cafeteria.review'] }).has('cafeteria.review')).toBe(
      true,
    );
    expect(resolvePermissions(['school_admin'], { deny: ['audit.read'] }).has('audit.read')).toBe(false);
    expect(resolvePermissions(['teacher'], { grant: ['not.a.permission'] }).has('not.a.permission')).toBe(
      false,
    );
  });
});
