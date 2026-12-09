import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { emailOnlySchema, resetPasswordSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { validate } from '../../lib/forms.js';
import { Button, FormField, InlineAlert, TextInput } from '../../components/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';
import { PasswordStrength } from './PasswordStrength.jsx';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const v = validate(emailOnlySchema, { email });
    if (!v.ok) return setError(v.errors.email);
    setBusy(true);
    try {
      // The response is identical whether or not the account exists.
      const r = await api('/auth/forgot-password', { method: 'POST', body: v.data });
      setSent(r.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Reset your password" subtitle="We will email you a link that works for one hour.">
      {sent ? (
        <InlineAlert tone="success" title="Check your email">
          {sent}
        </InlineAlert>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormField label="Email" required error={error}>
            <TextInput
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <Button type="submit" size="lg" loading={busy}>
            Send reset link
          </Button>
        </form>
      )}
      <Link to="/login" className="text-body-sm font-medium text-navy-800 hover:underline">
        Back to sign in
      </Link>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const v = validate(resetPasswordSchema, { token, password });
    const errs = v.ok ? {} : { ...v.errors };
    // eslint-disable-next-line security/detect-possible-timing-attacks -- client-side confirmation of the user's own input
    if (password !== confirm) errs.confirm = 'The passwords do not match.'; // nosemgrep: node_timing_attack
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      navigate('/login', {
        replace: true,
        state: {
          notice:
            'Your password was changed and every session was signed out. Sign in with your new password.',
        },
      });
    } catch (err) {
      setErrors({ _form: err.message });
    } finally {
      setBusy(false);
    }
  };
  if (!token) {
    return (
      <AuthLayout title="Reset your password">
        <InlineAlert tone="danger" title="This link is incomplete">
          Open the link from your email again, or request a new one.
        </InlineAlert>
        <Link to="/forgot-password" className="font-medium text-navy-800 hover:underline">
          Request a new link
        </Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Choose a new password" subtitle="This signs you out on every device.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {errors._form || errors.token ? (
          <InlineAlert tone="danger">{errors._form || 'This link is invalid or has expired.'}</InlineAlert>
        ) : null}
        <FormField label="New password" required error={errors.password}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
        <PasswordStrength password={password} />
        <FormField label="Confirm new password" required error={errors.confirm}>
          <TextInput
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </FormField>
        <Button type="submit" size="lg" loading={busy}>
          Set new password
        </Button>
      </form>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState(/** @type {'working'|'done'|'failed'} */ (token ? 'working' : 'failed'));
  const [message, setMessage] = useState('');
  const started = useRef(false);
  useEffect(() => {
    // Tokens are single-use: guard against React StrictMode's double effect.
    if (!token || started.current) return;
    started.current = true;
    api('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setState('done'))
      .catch((err) => {
        setMessage(err.message);
        setState('failed');
      });
  }, [token]);
  return (
    <AuthLayout title="Confirm your email">
      {state === 'working' ? <p role="status">Confirming…</p> : null}
      {state === 'done' ? (
        <InlineAlert tone="success" title="Email confirmed">
          You can now sign in.
        </InlineAlert>
      ) : null}
      {state === 'failed' ? (
        <InlineAlert tone="danger" title="This link did not work">
          {message || 'The link is incomplete.'} You can request a new link from the sign-in page.
        </InlineAlert>
      ) : null}
      <Link to="/login" className="font-medium text-navy-800 hover:underline">
        Go to sign in
      </Link>
    </AuthLayout>
  );
}
