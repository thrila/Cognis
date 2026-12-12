import { z } from "zod";

// A Solana wallet in the browser (Phantom and wallets that copy its API): connect, then sign a
// text message. Never a transaction: Sign-In With Solana only proves who holds the key.

const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function", "not a function");
const PublicKey = z.object({ toBase58: fn });
const Provider = z.object({ connect: fn, signMessage: fn });
const Connected = z.object({ publicKey: PublicKey });
const Signed = z.object({ signature: z.instanceof(Uint8Array) });

interface Wallet {
  connect: () => unknown;
  signMessage: (message: Uint8Array, encoding: string) => unknown;
}

/** The wallet's own methods, bound to the wallet object (zod's parsed copy would lose `this`). */
const providerOf = (): Wallet | null => {
  const w: unknown = window;
  const candidates: unknown[] = [];
  if (typeof w === "object" && w !== null) {
    if ("phantom" in w && typeof w.phantom === "object" && w.phantom !== null && "solana" in w.phantom) candidates.push(w.phantom.solana);
    if ("solana" in w) candidates.push(w.solana);
  }
  for (const c of candidates) {
    const p = Provider.safeParse(c);
    if (p.success) return { connect: () => p.data.connect.call(c), signMessage: (m, e) => p.data.signMessage.call(c, m, e) };
  }
  return null;
};

export const hasWallet = (): boolean => providerOf() !== null;

export type WalletResult<T> = { ok: true; value: T } | { ok: false; message: string };

export async function connectWallet(): Promise<WalletResult<{ address: string; sign: (text: string) => Promise<WalletResult<Uint8Array>> }>> {
  const provider = providerOf();
  if (provider === null) return { ok: false, message: "No Solana wallet found in this browser. Install Phantom, or paste an API key instead." };
  try {
    const raw: unknown = await provider.connect();
    const c = Connected.safeParse(raw);
    if (!c.success || typeof raw !== "object" || raw === null || !("publicKey" in raw)) return { ok: false, message: "The wallet did not share a public key." };
    const address: unknown = c.data.publicKey.toBase58.call(raw.publicKey);
    if (typeof address !== "string") return { ok: false, message: "The wallet's public key was not readable." };
    const sign = async (text: string): Promise<WalletResult<Uint8Array>> => {
      try {
        const out: unknown = await provider.signMessage(new TextEncoder().encode(text), "utf8");
        const s = Signed.safeParse(out);
        return s.success ? { ok: true, value: s.data.signature } : { ok: false, message: "The wallet returned no signature." };
      } catch {
        return { ok: false, message: "Signing was cancelled in the wallet." };
      }
    };
    return { ok: true, value: { address, sign } };
  } catch {
    return { ok: false, message: "Connecting was cancelled in the wallet." };
  }
}
