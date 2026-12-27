import { z } from "zod";

// Solana wallets in the browser. Wallets announce themselves by the Wallet Standard (events on
// `window`); Phantom's older injected object is the fallback. Signing in asks for a public key and
// one signed text message. Only a live token hunt asks for a transaction, one at a time, and the
// wallet shows it, signs it and sends it: Cognis never holds a key.

const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function", "not a function");
// Icons are drawn by us, so only pictures carried in the text itself: nothing is fetched.
const Icon = z.string().regex(/^data:image\/(svg\+xml|png|webp|gif|jpeg)[;,]/).max(200_000);
const Standard = z.object({
  name: z.string().min(1).max(40),
  icon: z.string().optional(),
  chains: z.array(z.string()),
  features: z.looseObject({ "standard:connect": z.object({ connect: fn }), "solana:signMessage": z.object({ signMessage: fn }) }),
});
const Accounts = z.object({ accounts: z.array(z.object({ address: z.string() })) });
const SignedList = z.array(z.object({ signature: z.instanceof(Uint8Array) })).min(1);
const Injected = z.object({ connect: fn, signMessage: fn });
const Connected = z.object({ publicKey: z.object({ toBase58: fn }) });
const Sender = z.object({ signAndSendTransaction: fn });
const Signed = z.object({ signature: z.instanceof(Uint8Array) });

export type WalletResult<T> = { ok: true; value: T } | { ok: false; message: string };
export interface Account {
  address: string;
  sign: (text: string) => Promise<WalletResult<Uint8Array>>;
  /** Shows a prepared transaction for signing, and sends it. Gives its signature. */
  send: (transaction: Uint8Array) => Promise<WalletResult<Uint8Array>>;
  /** For a wallet that signs and leaves the sending to us: gives the signed transaction. */
  signOnly: ((transaction: Uint8Array) => Promise<WalletResult<Uint8Array>>) | null;
}
export interface Found {
  name: string;
  icon: string | null;
  /** `send` is null when the wallet cannot send a transaction handed to it as bytes. */
  open: () => Promise<{ address: string; sign: (m: Uint8Array) => Promise<Uint8Array>; send: ((t: Uint8Array) => Promise<Uint8Array>) | null; signOnly?: (t: Uint8Array) => Promise<Uint8Array> }>;
}
export interface WalletInfo {
  name: string;
  icon: string | null;
}

const field = (v: unknown, name: string): unknown => (typeof v === "object" && v !== null ? Reflect.get(v, name) : undefined);

/** A wallet that follows the standard, or null for anything else (another chain, say). */
export function standardWallet(raw: unknown): Found | null {
  const w = Standard.safeParse(raw);
  if (!w.success || !w.data.chains.some((c) => c.startsWith("solana:"))) return null;
  // The wallet's own objects, not zod's copies: its methods may need their `this`.
  const features = field(raw, "features");
  const connector = field(features, "standard:connect");
  const signer = field(features, "solana:signMessage");
  const sender = field(features, "solana:signAndSendTransaction");
  const sends = Sender.safeParse(sender);
  const icon = Icon.safeParse(w.data.icon);
  return {
    name: w.data.name,
    icon: icon.success ? icon.data : null,
    open: async () => {
      const out: unknown = await w.data.features["standard:connect"].connect.call(connector);
      const parsed = Accounts.parse(out);
      const list = field(out, "accounts");
      const account: unknown = Array.isArray(list) ? list[0] : undefined;
      const address = parsed.accounts[0]?.address;
      if (address === undefined) throw new Error("no account");
      return {
        address,
        sign: async (message) => {
          const signed = SignedList.parse(await w.data.features["solana:signMessage"].signMessage.call(signer, { account, message }));
          const first = signed[0];
          if (first === undefined) throw new Error("no signature");
          return first.signature;
        },
        send: !sends.success
          ? null
          : async (transaction) => {
              const sent = SignedList.parse(await sends.data.signAndSendTransaction.call(sender, { account, transaction, chain: "solana:mainnet" }));
              const first = sent[0];
              if (first === undefined) throw new Error("no signature");
              return first.signature;
            },
      };
    },
  };
}

function injected(): Found | null {
  for (const c of [field(field(window, "phantom"), "solana"), field(window, "solana")]) {
    const p = Injected.safeParse(c);
    if (!p.success) continue;
    return {
      name: "Phantom",
      icon: null,
      open: async () => {
        const raw: unknown = await p.data.connect.call(c);
        const address: unknown = Connected.parse(raw).publicKey.toBase58.call(field(raw, "publicKey"));
        return {
          address: z.string().parse(address),
          sign: async (m) => Signed.parse(await p.data.signMessage.call(c, m, "utf8")).signature,
          send: null,
        };
      },
    };
  }
  return null;
}

let found: readonly Found[] = [];
let shown: readonly WalletInfo[] = [];
const listeners = new Set<() => void>();
const refresh = (): void => {
  const old = found.length === 0 ? injected() : null;
  shown = [...found, ...(old === null ? [] : [old])].map(({ name, icon }) => ({ name, icon }));
  for (const l of listeners) l();
};
/** The standard's `register`: a wallet hands itself over, before or after this page loads. */
const register = (...wallets: unknown[]): (() => void) => {
  const added = wallets.flatMap((w) => standardWallet(w) ?? []).filter((w) => !found.some((f) => f.name === w.name));
  found = [...found, ...added];
  refresh();
  return () => {
    found = found.filter((f) => !added.includes(f));
    refresh();
  };
};

/** Adds a wallet of our own making to the list, once. */
export const offerWallet = (w: Found): void => {
  if (found.some((f) => f.name === w.name)) return;
  found = [...found, w];
  refresh();
};

let listening = false;
export const wallets = {
  get: (): readonly WalletInfo[] => shown,
  subscribe: (l: () => void): (() => void) => {
    listeners.add(l);
    if (!listening) {
      listening = true;
      window.addEventListener("wallet-standard:register-wallet", (e) => {
        const callback = fn.safeParse(e instanceof CustomEvent ? e.detail : undefined);
        if (callback.success) callback.data({ register });
      });
      window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: { register } }));
      refresh();
    }
    return () => listeners.delete(l);
  },
};

export async function connectWallet(name: string): Promise<WalletResult<Account>> {
  const wallet = found.find((w) => w.name === name) ?? injected();
  if (wallet === null) return { ok: false, message: "That wallet is no longer available. Reload the page." };
  try {
    const a = await wallet.open();
    const { signOnly } = a;
    return {
      ok: true,
      value: {
        address: a.address,
        sign: async (text) => {
          try {
            return { ok: true, value: await a.sign(new TextEncoder().encode(text)) };
          } catch {
            return { ok: false, message: "Signing was cancelled in the wallet." };
          }
        },
        signOnly:
          signOnly === undefined
            ? null
            : async (transaction) => {
                try {
                  return { ok: true, value: await signOnly(transaction) };
                } catch {
                  // Nothing was sent: this wallet only signs.
                  return { ok: false, message: "Signing was cancelled. Nothing was sent." };
                }
              },
        send: async (transaction) => {
          if (a.send === null) return { ok: false, message: "This wallet cannot send a prepared trade. Update it, or use another." };
          try {
            return { ok: true, value: await a.send(transaction) };
          } catch {
            // The wallet does not always say which: it may have been sent and then failed to answer.
            return { ok: false, message: "The wallet did not confirm it was sent. Check the wallet before trying again." };
          }
        },
      },
    };
  } catch {
    return { ok: false, message: "Connecting was cancelled in the wallet." };
  }
}

/** On a phone a wallet is an app: this opens the page inside Phantom's own browser. */
export const openInPhantom = (): string => `https://phantom.app/ul/browse/${encodeURIComponent(`${window.location.origin}/app/sign-in`)}?ref=${encodeURIComponent(window.location.origin)}`;
export const onPhone = (): boolean => /Android|iPhone|iPad/i.test(navigator.userAgent);
