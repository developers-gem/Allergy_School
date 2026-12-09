import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import qrcode from 'qrcode-generator';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import {
  Button,
  FormField,
  InlineAlert,
  Panel,
  QueryState,
  Tag,
  TextInput,
  useToast,
} from '../../components/ui/index.js';

const digitsOnly = (v) => v.replace(/\D/g, '').slice(0, 6);

/** Two-step sign-in (TOTP): set up, recovery codes, turn off. Required for platform administrators. */
export function TwoStepPanel() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api('/me') });
  return (
    <Panel title="Two-step sign-in">
      <QueryState query={me}>{(d) => <TwoStep user={d.user} />}</QueryState>
    </Panel>
  );
}

function TwoStep({ user }) {
  const [codes, setCodes] = useState(/** @type {string[] | null} */ (null));
  if (codes) return <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />;
  return user.mfaEnabled ? (
    <Enabled user={user} onCodes={setCodes} />
  ) : (
    <Setup onCodes={setCodes} required={user.platformRole === 'super_admin'} />
  );
}

function Setup({ onCodes, required }) {
  const { setUser } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState(/** @type {null | { secret: string, otpauthUri: string }} */ (null));
  const [code, setCode] = useState('');
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);

  const start = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSetup(await api('/me/mfa/setup', { method: 'POST', body: { password } }));
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const enable = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api('/me/mfa/enable', { method: 'POST', body: { code } });
      setUser(res.user);
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast('Two-step sign-in is on');
      onCodes(res.recoveryCodes);
    } catch (err) {
      setError(err.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!setup)
    return (
      <form onSubmit={start} className="flex flex-col gap-4" noValidate>
        <p className="text-body-sm text-text-muted">
          After your password, you also enter a code from an authenticator app on your phone. This protects
          student health information if your password is ever exposed.
        </p>
        {required ? (
          <InlineAlert tone="warning">
            Platform administration needs two-step sign-in. Turn it on to continue.
          </InlineAlert>
        ) : null}
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        <FormField label="Your password" required>
          <TextInput
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
        <Button type="submit" loading={busy} disabled={!password} className="self-start">
          Set up two-step sign-in
        </Button>
      </form>
    );

  return (
    <form onSubmit={enable} className="flex flex-col gap-4" noValidate>
      <p className="text-body-sm">
        1. In your authenticator app, add an account by scanning this code, or by typing the key below.
      </p>
      <QrCode text={setup.otpauthUri} />
      <div>
        <p className="text-body-sm text-text-muted">Key (time-based, 6 digits)</p>
        <code
          className="block break-all rounded-md bg-canvas p-2 font-mono text-body-sm"
          data-testid="mfa-secret"
        >
          {setup.secret.match(/.{1,4}/g)?.join(' ')}
        </code>
      </div>
      <p className="text-body-sm">2. Enter the 6-digit code the app shows.</p>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <FormField label="Code" required>
        <TextInput
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(digitsOnly(e.target.value))}
        />
      </FormField>
      <div className="flex gap-2">
        <Button type="submit" loading={busy} disabled={code.length !== 6}>
          Turn on
        </Button>
        <Button type="button" variant="secondary" onClick={() => setSetup(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function QrCode({ text }) {
  const src = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createDataURL(4, 8);
  }, [text]);
  return (
    <img
      src={src}
      alt="QR code for your authenticator app. If you cannot scan it, type the key shown below."
      className="h-44 w-44 rounded-md border border-border bg-white [image-rendering:pixelated]"
    />
  );
}

function RecoveryCodes({ codes, onDone }) {
  return (
    <div className="flex flex-col gap-4">
      <InlineAlert tone="warning" title="Save your recovery codes now">
        Each code signs you in once if you lose your phone. They are not shown again. Keep them somewhere safe
        and private.
      </InlineAlert>
      <ul className="grid grid-cols-2 gap-2 font-mono text-body" data-testid="recovery-codes">
        {codes.map((c) => (
          <li key={c} className="rounded-md bg-canvas px-2 py-1">
            {c}
          </li>
        ))}
      </ul>
      <Button className="self-start" onClick={onDone}>
        I have saved these codes
      </Button>
    </div>
  );
}

function Enabled({ user, onCodes }) {
  const { setUser } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState(/** @type {null | 'codes' | 'off'} */ (null));
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
  const required = user.platformRole === 'super_admin';

  const reset = () => {
    setMode(null);
    setPassword('');
    setCode('');
    setError(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'codes') {
        const res = await api('/me/mfa/recovery-codes', { method: 'POST', body: { code } });
        reset();
        onCodes(res.recoveryCodes);
      } else {
        const res = await api('/me/mfa/disable', { method: 'POST', body: { password, code } });
        setUser(res.user);
        await qc.invalidateQueries({ queryKey: ['me'] });
        reset();
        toast('Two-step sign-in is off');
      }
    } catch (err) {
      setError(err.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-body-sm">
        <Tag tone="teal">On</Tag> You enter a code from your authenticator app each time you sign in.
      </p>
      {mode ? (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          {mode === 'off' ? (
            <FormField label="Your password" required>
              <TextInput
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormField>
          ) : null}
          <FormField label="Current code from your app" required>
            <TextInput
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(digitsOnly(e.target.value))}
            />
          </FormField>
          <div className="flex gap-2">
            <Button
              type="submit"
              variant={mode === 'off' ? 'danger' : 'primary'}
              loading={busy}
              disabled={code.length !== 6 || (mode === 'off' && !password)}
            >
              {mode === 'off' ? 'Turn off two-step sign-in' : 'Get new recovery codes'}
            </Button>
            <Button type="button" variant="secondary" onClick={reset}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setMode('codes')}>
            Get new recovery codes
          </Button>
          {required ? (
            <p className="text-body-sm text-text-muted">
              Platform administrators must keep two-step sign-in on.
            </p>
          ) : (
            <Button variant="secondary" onClick={() => setMode('off')}>
              Turn off
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
