import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Monitor, Smartphone } from 'lucide-react';
import { LANGUAGES, changePasswordSchema, updateMeSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatDateTime } from '../../lib/format.js';
import { validate } from '../../lib/forms.js';
import { AppShell } from '../../components/layout/AppShell.jsx';
import {
  Button,
  ConfirmDialog,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Select,
  Tag,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { PasswordStrength } from '../auth/PasswordStrength.jsx';
import { TwoStepPanel } from './TwoStepPanel.jsx';

export function AccountPage() {
  return (
    <AppShell nav={[]} currentSchool={null}>
      <PageHeader
        title="Account & security"
        description="Your profile, password, two-step sign-in and signed-in devices."
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <ProfilePanel />
        <PasswordPanel />
      </div>
      <TwoStepPanel />
      <SessionsPanel />
    </AppShell>
  );
}

function ProfilePanel() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api('/me') });
  return (
    <Panel title="Profile">
      <QueryState query={me}>{(d) => <ProfileForm user={d.user} />}</QueryState>
    </Panel>
  );
}

function ProfileForm({ user }) {
  const { setUser } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone ?? '',
    preferredLanguage: user.preferredLanguage ?? 'en',
  });
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const body = { ...form, phone: form.phone.trim() || null };
    const v = validate(updateMeSchema, body);
    if (!v.ok) return setErrors(v.errors);
    setBusy(true);
    setErrors({});
    try {
      const updated = await api('/me', { method: 'PATCH', body });
      setUser(updated);
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast('Profile saved');
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
      <FormField label="Email">
        <TextInput value={user.email} readOnly disabled />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="First name" required error={errors.firstName}>
          <TextInput value={form.firstName} onChange={set('firstName')} autoComplete="given-name" />
        </FormField>
        <FormField label="Last name" required error={errors.lastName}>
          <TextInput value={form.lastName} onChange={set('lastName')} autoComplete="family-name" />
        </FormField>
      </div>
      <FormField label="Phone" error={errors.phone}>
        <TextInput type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" />
      </FormField>
      <FormField
        label="Preferred language"
        hint="Used for emails and, later, translated plans."
        error={errors.preferredLanguage}
      >
        <Select value={form.preferredLanguage} onChange={set('preferredLanguage')}>
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </Select>
      </FormField>
      <Button type="submit" loading={busy} className="self-start">
        Save profile
      </Button>
    </form>
  );
}

function PasswordPanel() {
  const { adoptSession } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const body = { currentPassword: form.currentPassword, newPassword: form.newPassword };
    const v = validate(changePasswordSchema, body);
    const errs = v.ok ? {} : { ...v.errors };
    if (form.newPassword !== form.confirm) errs.confirm = 'The passwords do not match.';
    if (Object.keys(errs).length) return setErrors(errs);
    setBusy(true);
    setErrors({});
    try {
      const { accessToken } = await api('/me/change-password', { method: 'POST', body });
      adoptSession({ accessToken });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      toast('Password changed. Other devices were signed out.');
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Change password">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <FormField label="Current password" required error={errors.currentPassword}>
          <TextInput
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={set('currentPassword')}
          />
        </FormField>
        <FormField label="New password" required error={errors.newPassword}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={form.newPassword}
            onChange={set('newPassword')}
          />
        </FormField>
        <PasswordStrength password={form.newPassword} />
        <FormField label="Confirm new password" required error={errors.confirm}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={set('confirm')}
          />
        </FormField>
        <Button type="submit" loading={busy} className="self-start">
          Change password
        </Button>
      </form>
    </Panel>
  );
}

function SessionsPanel() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api('/auth/sessions') });
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const revoke = async (id) => {
    try {
      await api(`/auth/sessions/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      toast('Session signed out');
    } catch (e) {
      toast(e.message, 'danger');
    }
  };
  const logoutAll = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/auth/logout-all', { method: 'POST', body: {} });
      await signOut();
      navigate('/login', { replace: true, state: { notice: 'You were signed out on every device.' } });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Signed-in devices"
      padded={false}
      actions={
        <Button variant="danger" size="sm" icon={LogOut} onClick={() => setConfirmAll(true)}>
          Sign out everywhere
        </Button>
      }
    >
      <QueryState query={sessions} empty={(d) => d.length === 0}>
        {(list) => (
          <ul className="divide-y divide-border">
            {list.map((s) => {
              const Icon = s.client === 'web' ? Monitor : Smartphone;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <Icon aria-hidden="true" className="size-5 text-text-muted" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-2 font-medium">
                      {s.deviceLabel || (s.client === 'web' ? 'Web browser' : s.client)}
                      {s.current ? <Tag tone="teal">This device</Tag> : null}
                    </span>
                    <span className="truncate text-body-sm text-text-muted" title={s.userAgent}>
                      {s.userAgent || 'Unknown browser'}
                    </span>
                    <span className="text-body-sm text-text-muted">
                      Signed in {formatDateTime(s.startedAt)} · Last active {formatDateTime(s.lastUsedAt)}
                    </span>
                  </div>
                  {!s.current ? (
                    <Button variant="secondary" size="sm" onClick={() => revoke(s.id)}>
                      Sign out
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Sign out on every device?"
        confirmLabel="Sign out everywhere"
        tone="danger"
        loading={busy}
        error={error}
        onConfirm={logoutAll}
      >
        Every session ends, including this one. You will need to sign in again.
      </ConfirmDialog>
    </Panel>
  );
}
