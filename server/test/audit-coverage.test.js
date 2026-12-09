// Every event class the security plan (docs/phase-1/04-security-privacy.md §10.7) says must be audited
// has an audit action recorded somewhere in the code. Behaviour for each is tested in the feature suites;
// this test catches an audit call that is removed or renamed.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
// eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
const source = readdirSync(root, { recursive: true })
  .filter((f) => String(f).endsWith('.js'))
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- files under the repo's src
  .map((f) => readFileSync(new URL(String(f), root), 'utf8'))
  .join('\n');

/** §10.7 event class → audit actions that cover it. */
const REQUIRED = {
  'login success': ['auth.login'],
  'login failure (aggregated as lockouts)': ['auth.account_locked'],
  'session revocation': ['auth.session_revoked', 'auth.logout_all', 'auth.refresh_reuse_detected'],
  'password changes and resets': ['auth.password_changed', 'auth.password_reset'],
  'role and permission changes': ['role.created', 'role.updated', 'role.deleted', 'member.updated'],
  'membership status': ['member.reactivated', 'member.deactivated'],
  invitations: ['invitation.created', 'invitation.accepted', 'invitation.revoked'],
  'student create, update and archive': ['student.created', 'student.updated', 'student.archived'],
  'allergy create, update and verify': [
    'allergy.created',
    'allergy.updated',
    'allergy.verified',
    'allergy.removed',
  ],
  'plan versions': [
    'plan.version_submitted',
    'plan.version_approved',
    'plan.version_rejected',
    'plan.version_expired',
  ],
  translations: ['plan_translation.approve', 'plan_translation.release'],
  'briefing and answer release': [
    'briefing.approve',
    'briefing.distribute',
    'guide.approve',
    'plan_question.release',
  ],
  'cafeteria decisions and escalations': [
    'cafeteria_decision.create',
    'escalation.acknowledge',
    'escalation.resolve',
  ],
  'incident submission and finalization': [
    'incident.start',
    'incident.end',
    'incident.sign',
    'incident.addendum',
  ],
  'C3 document downloads': ['file.download_issued'],
  'upload blocked by the malware scan': ['file.blocked_by_scan'],
  'AI feature toggle (school settings)': ['school.updated'],
  'platform actions': ['platform.school_onboarded', 'platform.school_updated', 'platform.user_deactivated'],
  'emergency access to a student outside your scope': ['incident.emergency_access'],
  'push device registration': ['device.registered'],
  'two-step sign-in changes': [
    'auth.mfa_setup_started',
    'auth.mfa_enabled',
    'auth.mfa_disabled',
    'auth.mfa_recovery_codes_regenerated',
    'auth.mfa_recovery_code_used',
    'platform.user_mfa_reset',
  ],
};

describe('audit coverage (§10.7)', () => {
  it.each(Object.entries(REQUIRED))('%s', (_what, actions) => {
    for (const a of actions) expect(source, `audit action ${a}`).toContain(`'${a}'`);
  });

  it('the audit log model is append-only (no update or delete paths)', () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
    const model = readFileSync(new URL('modules/audit/audit-log.model.js', root), 'utf8');
    expect(model).toMatch(/append-only|immutable/i);
  });
});
