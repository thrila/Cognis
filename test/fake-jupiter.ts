import { base58Encode } from "../src/model/base58.js";
import type { Token } from "../src/core/hunt.js";
import { FeedError, NoRoute, SOL_MINT, type Moved, type TokenFeed } from "../src/platform/jupiter.js";

// A token market for tests: prices are set by hand, a token can lose every buyer, and the feed
// can go silent.

export const MINT = "Mint1111111111111111111111111111111111111111";
export const token = (over: Partial<Token> = {}): Token => ({ mint: MINT, symbol: "CAT", launchpad: "pump.fun", icon: null, createdAt: 0, graduated: true, usd: 0.001, liquidity: 50_000, mcap: 100_000, holders: 500, traders1h: 200, volume1h: 60_000, volume5m: 9_000, change5m: 12, buyShare5m: 60, devPct: 1, topPct: 15, safeRights: true, ...over });

export class FakeJupiter implements TokenFeed {
  tokensNow: Token[] = [];
  down = false;
  dead = new Set<string>();
  /** Lost to fees and impact each way, bps. */
  costBps = 100n;
  asked = 0;
  swaps: { wallet: string }[] = [];
  /** Runs before each quote, to land something in the middle of a step. */
  midStep: (() => Promise<unknown>) | null = null;

  private up(): void {
    this.asked += 1;
    if (this.down) throw new FeedError("down");
  }
  list = (): Promise<Token[]> => Promise.resolve().then(() => (this.up(), this.tokensNow));
  tokens = (mints: readonly string[]): Promise<Token[]> => Promise.resolve().then(() => (this.up(), this.tokensNow.filter((t) => mints.includes(t.mint))));
  quote = async (from: string, to: string, amount: bigint): Promise<{ out: bigint; raw: unknown }> => {
    this.up();
    const hook = this.midStep;
    this.midStep = null;
    if (hook !== null) await hook();
    const mint = from === SOL_MINT ? to : from;
    const t = this.tokensNow.find((x) => x.mint === mint);
    if (t === undefined || this.dead.has(mint)) throw new NoRoute("no route");
    // One SOL is $100; tokens have 6 decimals.
    const perSol = BigInt(Math.round((100 / t.usd) * 1e6));
    const out = from === SOL_MINT ? (amount * perSol) / 1_000_000_000n : (amount * 1_000_000_000n) / perSol;
    return { out: (out * (10_000n - this.costBps)) / 10_000n, raw: {} };
  };
  swap = (_q: unknown, wallet: string): Promise<string> => (this.swaps.push({ wallet }), Promise.resolve("unsigned"));
}

export class FakeChain {
  readonly seen = new Map<string, Moved>();
  /** What Solana says to a signed trade, and every one it was given. */
  takes: boolean | Error = true;
  readonly relayed: string[] = [];
  relay = (signed: string): Promise<boolean> => {
    this.relayed.push(signed);
    return this.takes instanceof Error ? Promise.reject(this.takes) : Promise.resolve(this.takes);
  };
  moved = (signature: string): Promise<Moved | null> => Promise.resolve(this.seen.get(signature) ?? null);
}

// An unsigned swap Jupiter built on 2026-12-26, for a well-known address, not a
// user's. Its payer is replaced to test signing.
export const SWAP =
  "AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAGCX6MCIdgv94d3c8ywX8gm4JC7lKq8TH6zYjQ6ixtCwbybQ/ffN89KMzS1moKr3xD+eaLjFLD93Uu7/6fCChoRW+HEDv/GCz4q8zvmGhDQI9Lt/1pAdlOpwzy73T+QCYwcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwZGb+UhFzL/7K26csOb57yM5bvF9xJrLEObOkAAAAAEedVb8jHAbu50xW7OaBUH/bGy3qP0jlECsc2iVrwTjwbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+Fm0P/on9df2SnTAmx8pWHneSwmrNt/J3VFLMhqns4zl6M57gbC0MHHlPIfjGrw1rSRGmJ0eztsp1TSwlrbXIwYXBwQABQJsPQEABAAJA90UAAAAAAAAAwIAAQwCAAAAAOH1BQAAAAAGAQEBEQcGAAIAFgMUAQEFHhQAAQIFFgUIBREJDgwNAQIWEw8RABQGEhURCwoQBSflF8uXeuOtKgEAAABLAAAAAGQAAQDh9QUAAAAABZFoXwAAAAAsAQAGAwEAAAEJAeqgJcOx/FC94J02Ed1REuXmAcfJwn/9wAQXKq/j1LOuCPfs+/nw8vTtBiTrDR0i+A==";
export interface Signing {
  readonly wallet: string;
  /** The swap signed by this wallet; `touch` changes the bytes after signing. */
  sign(touch?: (b: Uint8Array) => void): Promise<string>;
}
/** A wallet made for one test, and its signed swap. */
export async function signing(): Promise<Signing> {
  const made = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  if (!("privateKey" in made)) throw new Error("no key pair");
  const raw = await crypto.subtle.exportKey("raw", made.publicKey);
  if (!(raw instanceof ArrayBuffer)) throw new Error("no raw key");
  const key = new Uint8Array(raw);
  return {
    wallet: base58Encode(key),
    sign: async (touch) => {
      const b = Uint8Array.from(atob(SWAP), (c) => c.charCodeAt(0));
      b.set(key, 70);
      b.set(new Uint8Array(await crypto.subtle.sign("Ed25519", made.privateKey, b.slice(65))), 1);
      touch?.(b);
      return btoa(String.fromCharCode(...b));
    },
  };
}
