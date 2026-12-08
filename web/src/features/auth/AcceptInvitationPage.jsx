import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { acceptInvitationSchema, personNameSchema } from '@allergy-school/shared';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatDate } from '../../lib/format.js';
import { validate } from '../../lib/forms.js';
import {
  Button,
  ErrorState,
  FormField,
  InlineAlert,
  Skeleton,
  Tag,
  TextInput,
} from '../../components/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';
import { PasswordStrength } from './PasswordStrength.jsx';

const newAccountSchema = acceptInvitationSchema.and(
  z.object({
    firstName: personNameSchema,
    lastName: personNameSchema,
    password: z.string().min(1, 'Choose a password.'),
  }),
);

export function AcceptInvitationPage() {
  const { token = '' } = useParams();
  const auth = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api(`/invitations/${token}`),
    retry: false,
  });
  const [form, setForm] = useState({ firstName: '', lastName: '', password: '', confirm: '' });
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);

  const finish = async (result) => {
    await qc.invalidateQueries({ queryKey: ['me'] });
    navigate(`/s/${result.membership.schoolId}`, { replace: true });
  };

  const acceptNew = async (e) => {
    e.preventDefault();
    const { confirm, ...body } = form;
    const v = validate(newAccountSchema, body);
    const errs = v.ok ? {} : { ...v.errors };
    if (form.password !== confirm) errs.confirm = 'The passwords do not match.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const result = await api(`/invitations/${token}/accept`, { method: 'POST', body });
      auth.adoptSession(result);
      await finish(result);
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  const acceptExisting = async () => {
    setBusy(true);
    try {
      await finish(await api(`/invitations/${token}/accept`, { method: 'POST', body: {} }));
    } catch (err) {
      setErrors({ _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  if (preview.isPending) {
    return (
      <AuthLayout title="Your invitation">
        <div role="status" aria-label="Loading invitation" className="flex flex-col gap-3">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      </AuthLayout>
    );
  }
  if (preview.isError) {
    return (
      <AuthLayout title="Your invitation">
        <ErrorState title="This invitation cannot be used" error={preview.error} />
        <p className="text-body-sm text-text-muted">
          Ask your school to send a new invitation. Each link works once and expires after 7 days.
        </p>
      </AuthLayout>
    );
  }

  const inv = preview.data;
  const signedInAs = auth.user?.email;
  const summary = (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
      <p className="text-body-sm text-text-muted">You have been invited to join</p>
      <p className="text-h2 font-semibold">{inv.school.name}</p>
      <div className="flex flex-wrap gap-1.5">
        {inv.roles.map((r) => (
          <Tag key={r.key} tone="navy">
            {r.name}
          </Tag>
        ))}
      </div>
      <p className="text-body-sm text-text-muted">
        For <span className="font-medium text-text">{inv.email}</span> · expires {formatDate(inv.expiresAt)}
        {inv.linkedStudentCount
          ? ` · linked to ${inv.linkedStudentCount} ${inv.linkedStudentCount === 1 ? 'child' : 'children'}`
          : ''}
      </p>
    </div>
  );

  if (inv.accountExists) {
    const rightAccount = signedInAs === inv.email;
    return (
      <AuthLayout title="Accept your invitation" subtitle="You already have an Allergy School account.">
        {summary}
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        {rightAccount ? (
          <Button size="lg" loading={busy} onClick={acceptExisting}>
            Join {inv.school.name}
          </Button>
        ) : signedInAs ? (
          <InlineAlert tone="warning" title={`You are signed in as ${signedInAs}`}>
            This invitation is for {inv.email}. Sign out, then sign in with that account.
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={() => auth.signOut()}>
                Sign out
              </Button>
            </div>
          </InlineAlert>
        ) : (
          <Button size="lg" onClick={() => navigate('/login', { state: { from: `/invite/${token}` } })}>
            Sign in to accept
          </Button>
        )}
      </AuthLayout>
    );
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <AuthLayout title="Create your account" subtitle="Set up your account to accept the invitation.">
      {summary}
      <form onSubmit={acceptNew} className="flex flex-col gap-4" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="First name" required error={errors.firstName}>
            <TextInput autoComplete="given-name" value={form.firstName} onChange={set('firstName')} />
          </FormField>
          <FormField label="Last name" required error={errors.lastName}>
            <TextInput autoComplete="family-name" value={form.lastName} onChange={set('lastName')} />
          </FormField>
        </div>
        <FormField label="Email">
          <TextInput value={inv.email} readOnly disabled />
        </FormField>
        <FormField label="Password" required error={errors.password}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={set('password')}
          />
        </FormField>
        <PasswordStrength password={form.password} />
        <FormField label="Confirm password" required error={errors.confirm}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={set('confirm')}
          />
        </FormField>
        <Button type="submit" size="lg" loading={busy}>
          Create account and join
        </Button>
      </form>
      <Link to="/login" className="text-body-sm font-medium text-navy-800 hover:underline">
        Already have an account? Sign in
      </Link>
    </AuthLayout>
  );
}
