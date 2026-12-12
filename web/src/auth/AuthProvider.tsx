import { Component, lazy, Suspense, type ReactNode } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  AuthContext,
  type ActionState,
  type AuthContextValue,
  type AuthSnapshot,
  type PrivyActions,
} from '@/auth/context';
import { authConfigured } from '@/lib/env';
import { readSessionKey, writeSessionKey } from '@/lib/session';

// oxlint-disable-next-line house/no-dynamic-import -- This is a trusted vendor auth UI chunk, not a strategy loaded as code (MN-ST-1). It loads only after someone asks to sign in, so public pages never ship or wait on Privy.
const PrivyRoot = lazy(() => import('./PrivyBridge'));

const IDLE: AuthSnapshot = {
  ready: true,
  authenticated: false,
  identity: null,
  hasWallet: false,
};

class PrivyBoundary extends Component<{ readonly children: ReactNode; readonly onFailure: () => void }, { readonly failed: boolean }> {
  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override state = { failed: false };

  override componentDidCatch(): void {
    this.props.onFailure();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Public pages render as siblings of the Privy host, never inside it. A bad app id, a blocked
 * vendor script or an offline chunk can therefore only disable accounts; browsing and a pasted
 * session key keep working (MN-WEB-4).
 */
export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const [apiKey, setKeyState] = useState<string | null>(() => readSessionKey());
  const [snapshot, setSnapshot] = useState<AuthSnapshot>(IDLE);
  const [requested, setRequested] = useState(false);
  const [loginSignal, setLoginSignal] = useState(0);
  const [failed, setFailed] = useState(false);
  const actions = useRef<PrivyActions | null>(null);
  const setActions = useCallback((next: PrivyActions | null) => {
    actions.current = next;
  }, []);

  const setApiKey = useCallback((key: string | null) => {
    writeSessionKey(key);
    setKeyState(key);
  }, []);

  const login = useCallback(() => {
    if (!authConfigured || failed) return;
    setRequested(true);
    setLoginSignal((value) => value + 1);
  }, [failed]);

  const logout = useCallback(async () => {
    try {
      await actions.current?.logout();
    } finally {
      setApiKey(null);
    }
  }, [setApiKey]);

  const mintKey = useCallback(async (): Promise<ActionState> => {
    if (!authConfigured) {
      return { ok: false, message: 'Accounts are not configured in this build.', fix: 'Add VITE_PRIVY_APP_ID to web/.env and restart Vite.' };
    }
    if (failed) {
      return { ok: false, message: 'Accounts are unavailable right now.', fix: 'Reload the page to retry, or paste an existing key above.' };
    }
    if (actions.current === null) {
      return { ok: false, message: 'Accounts are still loading.', fix: 'Wait a moment, then try again.' };
    }
    return actions.current.mintKey();
  }, [failed]);

  const createWallet = useCallback(async (): Promise<ActionState> => {
    if (!authConfigured) {
      return { ok: false, message: 'Accounts are not configured in this build.', fix: 'Add VITE_PRIVY_APP_ID to web/.env and restart Vite.' };
    }
    if (failed) {
      return { ok: false, message: 'Accounts are unavailable right now.', fix: 'Reload the page to retry, or paste an existing key above.' };
    }
    if (actions.current === null) {
      return { ok: false, message: 'Accounts are still loading.', fix: 'Wait a moment, then try again.' };
    }
    return actions.current.createWallet();
  }, [failed]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: authConfigured && !failed,
      unavailable: failed,
      ready: snapshot.ready,
      authenticated: snapshot.authenticated,
      identity: snapshot.identity,
      apiKey,
      hasWallet: snapshot.hasWallet,
      login,
      logout,
      setApiKey,
      mintKey,
      createWallet,
    }),
    [apiKey, createWallet, failed, login, logout, mintKey, setApiKey, snapshot],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {authConfigured && requested && !failed ? (
        <PrivyBoundary onFailure={() => setFailed(true)}>
          <Suspense fallback={null}>
            <PrivyRoot
              loginSignal={loginSignal}
              onSnapshot={setSnapshot}
              onActions={setActions}
              onApiKey={setApiKey}
            />
          </Suspense>
        </PrivyBoundary>
      ) : null}
    </AuthContext.Provider>
  );
}

export { useAuth } from './context';
export type { ActionState, AuthContextValue, Identity } from './context';
