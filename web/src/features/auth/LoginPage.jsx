import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Button, FormField, InlineAlert, TextInput } from '../../components/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';

export function LoginPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(/** @type {ApiError | null} */ (null));
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const from = /** @type {any} */ (location.state)?.from ?? '/';

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err
          : new ApiError(0, 'NETWORK', 'We could not reach Allergy School. Check your connection.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await api('/auth/resend-verification', { method: 'POST', body: { email } });
    } catch {
      // The reply is the same whether or not the account exists; a failure shows the same neutral message.
    }
    setResent(true);
  };

  return (
    <AuthLayout title="Sign in" subtitle="Use the email address your school invited.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <InlineAlert
            tone="danger"
            title={error.code === 'EMAIL_NOT_VERIFIED' ? 'Confirm your email first' : 'Sign-in failed'}
          >
            {error.message}
            {error.code === 'EMAIL_NOT_VERIFIED' ? (
              resent ? (
                <p className="mt-1">If this account needs confirmation, a new link has been sent.</p>
              ) : (
                <button type="button" onClick={resend} className="mt-1 font-medium text-navy-800 underline">
                  Send a new confirmation link
                </button>
              )
            ) : null}
          </InlineAlert>
        ) : null}
        {
          /** @type {any} */ (location.state)?.notice ? (
            <InlineAlert tone="success">{/** @type {any} */ (location.state).notice}</InlineAlert>
          ) : null
        }
        <FormField label="Email" required>
          <TextInput
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </FormField>
        <FormField label="Password" required>
          <TextInput
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
        <Button type="submit" size="lg" loading={busy} disabled={!email || !password}>
          Sign in
        </Button>
        <Link
          to="/forgot-password"
          className="self-start text-body-sm font-medium text-navy-800 hover:underline"
        >
          Forgot your password?
        </Link>
      </form>
      <p className="text-body-sm text-text-muted">
        Accounts are created by invitation from your school. If you were invited, use the link in your email.
      </p>
    </AuthLayout>
  );
}
