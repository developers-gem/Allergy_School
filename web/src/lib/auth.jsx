import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, onSessionChange, refreshSession, setSession, signOut } from './api.js';

/** @typedef {{ id: string, email: string, firstName: string, lastName: string, preferredLanguage: string, platformRole: string | null, emailVerified: boolean }} User */
/** @typedef {{ status: 'loading' | 'signedIn' | 'signedOut', user: User | null }} AuthState */

const AuthContext = createContext(
  /** @type {null | (AuthState & { signIn: (email: string, password: string) => Promise<void>, signOut: () => Promise<void>, adoptSession: (s: any) => void, setUser: (u: User) => void })} */ (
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
    return () => {
      off();
    };
  }, []);

  const signIn = useCallback(async (email, password) => {
    const session = await api('/auth/login', { method: 'POST', body: { email, password } });
    setSession(session);
  }, []);

  const doSignOut = useCallback(async () => {
    await signOut();
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo(
    () => ({
      ...state,
      signIn,
      signOut: doSignOut,
      /** Use a session payload returned by another endpoint (invitation acceptance, password change). */
      adoptSession: (s) => setSession(s),
      setUser: (user) => setState((prev) => ({ ...prev, user })),
    }),
    [state, signIn, doSignOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
