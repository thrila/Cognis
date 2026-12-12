import { createContext, useContext } from 'react';

export interface Identity {
  readonly label: string;
  readonly detail: string;
  readonly kind: 'email' | 'x' | 'wallet' | 'account';
}

export type ActionState = { readonly ok: true; readonly message: string } | { readonly ok: false; readonly message: string; readonly fix?: string | undefined };

/** The subset of Privy state the public shell needs. */
export interface AuthSnapshot {
  readonly ready: boolean;
  readonly authenticated: boolean;
  readonly identity: Identity | null;
  readonly hasWallet: boolean;
}

/** Actions that must run inside the Privy provider. */
export interface PrivyActions {
  readonly logout: () => Promise<void>;
  readonly mintKey: () => Promise<ActionState>;
  readonly createWallet: () => Promise<ActionState>;
}

export interface AuthContextValue {
  /** True when a Privy app id is present and Privy has not failed. */
  readonly configured: boolean;
  /** True when accounts could not load; public browsing and pasted keys still work. */
  readonly unavailable: boolean;
  readonly ready: boolean;
  readonly authenticated: boolean;
  readonly identity: Identity | null;
  readonly apiKey: string | null;
  readonly hasWallet: boolean;
  readonly login: () => void;
  readonly logout: () => Promise<void>;
  readonly setApiKey: (key: string | null) => void;
  readonly mintKey: () => Promise<ActionState>;
  readonly createWallet: () => Promise<ActionState>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
