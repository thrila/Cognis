import type { Token } from "../src/core/hunt.js";
import { FeedError, NoRoute, SOL_MINT, type Moved, type TokenFeed } from "../src/platform/jupiter.js";

// A token market for tests: prices are set by hand, a token can lose every buyer, and the feed
// can go silent.

export const MINT = "Mint1111111111111111111111111111111111111111";
export const token = (over: Partial<Token> = {}): Token => ({ mint: MINT, symbol: "CAT", icon: null, createdAt: 0, graduated: true, usd: 0.001, liquidity: 50_000, mcap: 100_000, holders: 500, traders1h: 200, volume1h: 60_000, volume5m: 9_000, change5m: 12, buyShare5m: 60, devPct: 1, topPct: 15, safeRights: true, ...over });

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
  moved = (signature: string): Promise<Moved | null> => Promise.resolve(this.seen.get(signature) ?? null);
}
