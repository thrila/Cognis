import type { Found } from "./wallet.js";
import { offerWallet } from "./wallet.js";

// The door between the app and Privy (SPEC.md "Sign-in with Privy"). Privy's code is large, so it
// is fetched only when someone presses its button: `want` asks for it, the component in
// components/privy.tsx loads it and hands over `PrivyParts`, and whoever waited goes on.

export interface PrivyParts {
  /** Opens Privy's window unless already signed in there; null when it was closed. */
  login: () => Promise<string | null>;
  /** The person's own Solana wallet. */
  wallet: () => Promise<{ address: string; signTransaction: (t: Uint8Array) => Promise<Uint8Array>; signMessage: (m: Uint8Array) => Promise<Uint8Array> }>;
  logout: () => Promise<void>;
}
export const PRIVY_WALLET = "Privy";
/** Longer than a slow phone needs to fetch it; after this the site address is probably not allowed. */
const OPEN_MS = 25_000;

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
  /** Signs out of Privy too, if it was used in this tab. */
  logout: async (): Promise<void> => {
    await parts?.logout();
  },
};
