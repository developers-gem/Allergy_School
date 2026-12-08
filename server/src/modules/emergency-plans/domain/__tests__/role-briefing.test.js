import { describe, expect, it } from 'vitest';
import { roleBriefingInputSchema, validateRoleBriefing } from '../role-briefing.js';

const plan =
  'Teacher: notify the nurse immediately.\n\nNurse: follow the prescribed 0.3 mg instructions only if the plan condition applies.';
const input = {
  studentId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  plan,
  staffRole: 'Classroom teacher',
  confirmedApproved: true,
  confirmedNurse: true,
};
describe('role-specific plan briefing (prototype parity)', () => {
  it('requires a supported role and complete-plan and nurse confirmations', () => {
    expect(roleBriefingInputSchema.safeParse(input).success).toBe(true);
    expect(roleBriefingInputSchema.safeParse({ ...input, staffRole: 'Invented role' }).success).toBe(false);
    expect(roleBriefingInputSchema.safeParse({ ...input, confirmedNurse: false }).success).toBe(false);
    expect(roleBriefingInputSchema.safeParse({ ...input, confirmedApproved: false }).success).toBe(false);
    expect(roleBriefingInputSchema.safeParse({ ...input, plan: ' ' }).success).toBe(false);
  });
  it('retains exact plan wording, doses, conditions and order despite model ordering', () => {
    expect(
      validateRoleBriefing(plan, {
        paragraphs: [
          { id: 1, focus: 'Supporting plan context' },
          { id: 0, focus: 'Direct role responsibility' },
        ],
      }),
    ).toEqual([
      { id: 0, focus: 'Direct role responsibility', text: 'Teacher: notify the nurse immediately.' },
      {
        id: 1,
        focus: 'Supporting plan context',
        text: 'Nurse: follow the prescribed 0.3 mg instructions only if the plan condition applies.',
      },
    ]);
  });
  it('rejects omitted, repeated and invented source references', () => {
    const item = { id: 0, focus: 'Shared response awareness' };
    expect(() => validateRoleBriefing(plan, { paragraphs: [item] })).toThrow();
    expect(() => validateRoleBriefing(plan, { paragraphs: [item, item] })).toThrow();
    expect(() => validateRoleBriefing(plan, { paragraphs: [item, { ...item, id: 5 }] })).toThrow();
  });
  it('rejects invented treatment text and supports explicit unclear-role classification', () => {
    expect(() =>
      validateRoleBriefing('Approved instructions', {
        paragraphs: [{ id: 0, focus: 'Direct role responsibility', treatment: 'Give a new dose' }],
      }),
    ).toThrow();
    expect(
      validateRoleBriefing('Responsible role unspecified', {
        paragraphs: [{ id: 0, focus: 'Role assignment unclear' }],
      })[0]?.focus,
    ).toBe('Role assignment unclear');
  });
});
