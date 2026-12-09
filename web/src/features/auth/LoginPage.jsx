import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Button, FormField, InlineAlert, TextInput } from '../../components/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';

export function LoginPage() {
  const { signIn, verifyMfa } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(/** @type {ApiError | null} */ (null));
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const [mfaToken, setMfaToken] = useState(/** @type {string | null} */ (null));
  const from = /** @type {any} */ (location.state)?.from ?? '/';

  const asApiError = (err) =>
    err instanceof ApiError
      ? err
      : new ApiError(0, 'NETWORK', 'We could not reach Allergy School. Check your connection.');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await signIn(email, password);
      if (next) {
        setMfaToken(next.mfaToken);
        setPassword('');
      } else navigate(from, { replace: true });
    } catch (err) {
      setError(asApiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (mfaToken)
    return (
      <SecondStep
        onVerify={async (answer) => {
          await verifyMfa(mfaToken, answer);
          navigate(from, { replace: true });
        }}
        onRestart={(notice) => {
          setMfaToken(null);
          setError(notice ? new ApiError(401, 'MFA_CHALLENGE_EXPIRED', notice) : null);
        }}
        asApiError={asApiError}
      />
    );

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

/** The second sign-in step: a code from the authenticator app, or a single-use recovery code. */
function SecondStep({ onVerify, onRestart, asApiError }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState(/** @type {ApiError | null} */ (null));
  const [busy, setBusy] = useState(false);
  const valid = useRecovery ? value.replace(/[^A-Za-z0-9]/g, '').length >= 8 : /^\d{6}$/.test(value);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onVerify(useRecovery ? { recoveryCode: value } : { code: value });
    } catch (err) {
      const apiErr = asApiError(err);
      if (apiErr.code === 'MFA_CHALLENGE_EXPIRED' || apiErr.code === 'INVALID_CREDENTIALS')
        return onRestart(apiErr.message);
      setError(apiErr);
      setValue('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Two-step sign-in"
      subtitle={
        useRecovery
          ? 'Enter one of the recovery codes you saved. Each code works once.'
          : 'Enter the 6-digit code from your authenticator app.'
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <InlineAlert tone="danger" title="Not signed in">
            {error.message}
          </InlineAlert>
        ) : null}
        <FormField label={useRecovery ? 'Recovery code' : 'Code'} required>
          <TextInput
            key={useRecovery ? 'recovery' : 'code'}
            autoFocus
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            maxLength={useRecovery ? 20 : 6}
            value={value}
            onChange={(e) => setValue(useRecovery ? e.target.value : e.target.value.replace(/\D/g, ''))}
          />
        </FormField>
        <Button type="submit" size="lg" loading={busy} disabled={!valid}>
          Verify and sign in
        </Button>
        <div className="flex flex-wrap gap-4 text-body-sm">
          <button
            type="button"
            className="font-medium text-navy-800 hover:underline"
            onClick={() => {
              setUseRecovery((r) => !r);
              setValue('');
              setError(null);
            }}
          >
            {useRecovery ? 'Use a code from the app instead' : 'Use a recovery code'}
          </button>
          <button
            type="button"
            className="font-medium text-navy-800 hover:underline"
            onClick={() => onRestart(null)}
          >
            Start again
          </button>
        </div>
      </form>
      <p className="text-body-sm text-text-muted">
        Lost your phone and your recovery codes? Ask Allergy School support to reset two-step sign-in after
        they confirm who you are.
      </p>
    </AuthLayout>
  );
}
