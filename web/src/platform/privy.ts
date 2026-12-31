import type { Found } from "./wallet.js";
import { offerWallet } from "./wallet.js";

// The door between the app and Privy (SPEC.md "Sign-in with Privy"). Privy's code is large, so it
// is fetched only when someone presses a sign-in button or comes back from one: `want` asks for it, the
// component in components/privy.tsx loads it and hands over `PrivyParts`, and whoever waited goes on.
// The sign-in screen is ours. Privy's own window is left for a wallet picked while signed out of Privy.

export type Outside = "google" | "twitter";
/** What Privy adds to the address when Google or X sends someone back. All three, or it is not one. */
const BACK = ["privy_oauth_code", "privy_oauth_state", "privy_oauth_provider"] as const;
export const cameBack = (search: string): boolean => {
  const said = new URLSearchParams(search);
  return BACK.every((name) => (said.get(name) ?? "") !== "");
};

export interface PrivyParts {
  /** Opens Privy's window unless already signed in there; null when it was closed. */
  login: () => Promise<string | null>;
  /** Leaves for Google or X. They come back to this same page, where `finish` ends it. */
  leave: (to: Outside) => Promise<void>;
  /** Waits for the sign-in Privy is ending on this page; null when it was refused or took too long. */
  finish: () => Promise<string | null>;
  sendCode: (email: string) => Promise<void>;
  /** Throws when the code is wrong. */
  enterCode: (code: string) => Promise<string | null>;
  /** The person's own Solana wallet, made now if they have none. */
  wallet: () => Promise<{ address: string; signTransaction: (t: Uint8Array) => Promise<Uint8Array>; signMessage: (m: Uint8Array) => Promise<Uint8Array> }>;
  logout: () => Promise<void>;
}
export const PRIVY_WALLET = "Privy";
/** Longer than a slow phone needs to fetch it; after this the site address is probably not allowed. */
const OPEN_MS = 25_000;

/** Read once, as the page opens: Privy takes its part of the address away again. The build has no address. */
let back = typeof window !== "undefined" && cameBack(window.location.search);
let app: string | null = null;
let wanted: string | null = null;
let parts: PrivyParts | null = null;
let waiting: ((p: PrivyParts) => void)[] = [];
const listeners = new Set<() => void>();

const want = async (): Promise<PrivyParts> => {
  if (parts !== null) return parts;
  if (app === null) throw new Error("Privy is not set up here");
  wanted = app;
  for (const l of listeners) l();
  return new Promise((done, stop) => {
    const late = setTimeout(() => stop(new Error("Privy did not open")), OPEN_MS);
    waiting.push((p) => {
      clearTimeout(late);
      done(p);
    });
  });
};

const found: Found = {
  name: PRIVY_WALLET,
  icon: null,
  open: async () => {
    const p = await want();
    if ((await p.login()) === null) throw new Error("closed");
    const w = await p.wallet();
    return { address: w.address, sign: w.signMessage, send: null, signOnly: w.signTransaction };
  },
};

export const privy = {
  /** Says that Privy may be used, and with which app. Fetches nothing. */
  offer(appId: string): void {
    app = appId;
    offerWallet(found);
  },
  /** The app id once someone has asked for Privy, else null. */
  wanted: (): string | null => wanted,
  subscribe: (l: () => void): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Called by the component that holds Privy, once it can be used. */
  ready(p: PrivyParts): void {
    parts = p;
    for (const w of waiting) w(p);
    waiting = [];
  },
  /** A token that proves who the person is to Privy, or null when they closed the window. */
  login: async (): Promise<string | null> => (await want()).login(),
  leave: async (to: Outside): Promise<void> => (await want()).leave(to),
  /** Whether this page was opened by Google or X sending someone back, until that is ended one way or the other. */
  back: (): boolean => back,
  ended(): void {
    back = false;
    for (const l of listeners) l();
  },
  finish: async (): Promise<string | null> => (await want()).finish(),
  sendCode: async (email: string): Promise<void> => (await want()).sendCode(email),
  enterCode: async (code: string): Promise<string | null> => (await want()).enterCode(code),
  /** Has the person's wallet made in the background, so signing in does not wait for it. */
  prepare(): void {
    void parts?.wallet().catch(() => undefined);
  },
  /** Signs out of Privy too, if it was used in this tab. */
  logout: async (): Promise<void> => {
    await parts?.logout();
  },
};
