import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, onSessionChange, refreshSession, setSession, signOut } from './api.js';
import { broadcastSignedOut, clearPrivateCaches, onSignedOutElsewhere } from './session-sync.js';

/** @typedef {{ id: string, email: string, firstName: string, lastName: string, preferredLanguage: string, platformRole: string | null, emailVerified: boolean }} User */
/** @typedef {{ status: 'loading' | 'signedIn' | 'signedOut', user: User | null }} AuthState */

const AuthContext = createContext(
  /** @type {null | (AuthState & { signIn: (email: string, password: string) => Promise<null | { mfaToken: string }>, verifyMfa: (mfaToken: string, answer: { code?: string, recoveryCode?: string }) => Promise<void>, signOut: () => Promise<void>, adoptSession: (s: any) => void, setUser: (u: User) => void })} */ (
    null
  ),
);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState(/** @type {AuthState} */ ({ status: 'loading', user: null }));

  useEffect(() => {
    const off = onSessionChange((s) =>
      setState((prev) =>
        s ? { status: 'signedIn', user: s.user ?? prev.user } : { status: 'signedOut', user: null },
      ),
    );
    // Restore the session from the httpOnly refresh cookie on load.
    refreshSession();
    // Another tab signed out: the refresh cookie is gone, so drop this tab's token and data too.
    const offElsewhere = onSignedOutElsewhere(() => {
      setSession(null);
      queryClient.clear();
    });
    return () => {
      off();
      offElsewhere();
    };
  }, [queryClient]);

  /** Returns `{ mfaToken }` when a second step is needed; otherwise the session starts. */
  const signIn = useCallback(async (email, password) => {
    const res = await api('/auth/login', { method: 'POST', body: { email, password } });
    if (res?.mfaRequired) return { mfaToken: res.mfaToken };
    setSession(res);
    return null;
  }, []);

  /** Second sign-in step: `{ code }` from the authenticator app, or `{ recoveryCode }`. */
  const verifyMfa = useCallback(async (mfaToken, answer) => {
    setSession(await api('/auth/mfa/verify', { method: 'POST', body: { mfaToken, ...answer } }));
  }, []);

  const doSignOut = useCallback(async () => {
    await signOut();
    queryClient.clear();
    await clearPrivateCaches().catch(() => {});
    broadcastSignedOut();
  }, [queryClient]);

  const value = useMemo(
    () => ({
      ...state,
      signIn,
      verifyMfa,
      signOut: doSignOut,
      /** Use a session payload returned by another endpoint (invitation acceptance, password change). */
      adoptSession: (s) => setSession(s),
      setUser: (user) => setState((prev) => ({ ...prev, user })),
    }),
    [state, signIn, verifyMfa, doSignOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
