import { z } from "zod";
import { appError, fail, ok, type Result } from "../model/errors.js";
import type { Clock } from "../platform/clock.js";
import type { TokenSearch } from "../platform/jupiter.js";
import type { Asset, Phoenix, Price } from "../platform/phoenix.js";
import type { AssetRepository, AssetRow } from "../repository/assets.js";

// What can be traded or watched, to browse and to keep a list of (SPEC.md "Assets"): Phoenix's
// markets, and any Solana token the feed knows, by name or by address.

export const MAX_ASSETS = 200;
const KEEP_MS = 10 * 60_000;
const SHOWN = 60;
/** Prices are asked for again after this long, and never shown once they are PRICE_OLD_MS old. */
const PRICE_KEEP_MS = 20_000;
export const PRICE_OLD_MS = 2 * 60_000;
/** The markets most people come for, before the rest. */
const MAJORS: readonly string[] = ["BTC", "ETH", "SOL"];

const Mint = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a Solana token address");
export const BrowseInput = z.strictObject({ kind: z.enum(["perp", "token"]).default("perp"), query: z.string().trim().max(60).default(""), class: z.string().max(40).optional() });
export const AssetInput = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("perp"), ref: z.string().regex(/^[A-Za-z0-9]{1,20}$/, "a market symbol, such as SOL") }), z.strictObject({ kind: z.literal("token"), ref: Mint })]);

export interface AssetDeps {
  readonly repo: AssetRepository;
  readonly phoenix: Pick<Phoenix, "assets" | "depth">;
  readonly tokens: TokenSearch;
  /** The symbols a strategy file can trade now. */
  readonly traded: () => Promise<ReadonlySet<string>>;
  readonly clock: Clock;
}

/** The order markets are listed in: the closest match first, then the majors, then the most traded today. */
export function inOrder<T extends { readonly symbol: string }>(all: readonly T[], query: string, volume: (symbol: string) => number): T[] {
  const q = query.toLowerCase();
  const match = (s: string): number => (s.toLowerCase() === q ? 0 : s.toLowerCase().startsWith(q) ? 1 : 2);
  const major = (s: string): number => (MAJORS.includes(s) ? MAJORS.indexOf(s) : MAJORS.length);
  return [...all].sort((a, b) => match(a.symbol) - match(b.symbol) || major(a.symbol) - major(b.symbol) || volume(b.symbol) - volume(a.symbol) || a.symbol.localeCompare(b.symbol));
}

/** Phoenix's list, kept for every request one server instance serves. */
export class AssetList {
  private kept: { at: number; assets: Asset[] } | null = null;
  private priced: { at: number; prices: ReadonlyMap<string, Price> } | null = null;
  constructor(
    private readonly phoenix: Pick<Phoenix, "assets" | "prices">,
    private readonly clock: Clock,
  ) {}
  /** An old list beats none: symbols change rarely. */
  async get(): Promise<Asset[]> {
    const now = this.clock.now();
    if (this.kept !== null && now - this.kept.at < KEEP_MS) return this.kept.assets;
    try {
      this.kept = { at: now, assets: await this.phoenix.assets() };
    } catch (e) {
      if (this.kept === null) throw e;
    }
    return this.kept.assets;
  }
  /** Prices by symbol: none rather than old ones when Phoenix does not answer (MN-AS-3). */
  async prices(): Promise<ReadonlyMap<string, Price>> {
    const now = this.clock.now();
    if (this.priced !== null && now - this.priced.at < PRICE_KEEP_MS) return this.priced.prices;
    try {
      const prices = new Map((await this.phoenix.prices()).map((p) => [p.symbol, p]));
      // A slow answer never replaces one that was asked for later.
      if (this.priced === null || now >= this.priced.at) this.priced = { at: now, prices };
    } catch (e) {
      console.error("asset prices", e instanceof Error ? e.message : "");
    }
    return this.priced !== null && this.clock.now() - this.priced.at < PRICE_OLD_MS ? this.priced.prices : new Map();
  }
}

const down = (e: unknown): Result<never> => {
  console.error("assets", e instanceof Error ? e.message : "");
  return fail(appError("internal", "the asset list did not answer", { fix: "try again in a minute" }));
};

export class AssetService {
  constructor(
    private readonly d: AssetDeps,
    private readonly list: AssetList,
  ) {}

  async browse(userId: string, i: z.output<typeof BrowseInput>): Promise<Result<unknown>> {
    try {
      const mine = new Set((await this.d.repo.list(userId)).map((a) => `${a.kind} ${a.ref}`));
      if (i.kind === "token") {
        const found = await this.d.tokens(i.query);
        return ok({ kind: "token", total: found.length, assets: found.slice(0, SHOWN).map((t) => ({ kind: "token", ref: t.mint, symbol: t.symbol, name: t.name, logo: t.icon, class: t.launchpad ?? "token", mine: mine.has(`token ${t.mint}`), in_strategies: false, verified: t.verified, price_usd: t.usd, market_cap_usd: t.mcap, liquidity_usd: t.liquidity, change_24h_pct: t.change24h })) });
      }
      const [all, traded, prices] = await Promise.all([this.list.get(), this.d.traded().catch((): ReadonlySet<string> => new Set()), this.list.prices()]);
      const q = i.query.toLowerCase();
      const found = all.filter((a) => (i.class === undefined || a.class === i.class) && (q === "" || a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)));
      const hits = inOrder(found, q, (s) => prices.get(s)?.dayVolumeUsd ?? 0);
      return ok({ kind: "perp", total: hits.length, classes: [...new Set(all.map((a) => a.class))].sort(), assets: hits.map((a) => ({ kind: "perp", ref: a.symbol, symbol: a.symbol, name: a.name, logo: a.logo, class: a.class, mine: mine.has(`perp ${a.symbol}`), in_strategies: traded.has(a.symbol), verified: true, max_leverage: a.maxLeverage, open: a.open, price_usd: prices.get(a.symbol)?.usd ?? null, change_24h_pct: prices.get(a.symbol)?.change24hPct ?? null })) });
    } catch (e) {
      return down(e);
    }
  }

  /** Adds what the feeds say the asset is, never what the caller says (MN-AS-1). */
  async add(userId: string, i: z.output<typeof AssetInput>): Promise<Result<unknown>> {
    let row: AssetRow | null = null;
    try {
      if (i.kind === "perp") {
        const a = (await this.list.get()).find((x) => x.symbol === i.ref);
        if (a !== undefined) row = { kind: "perp", ref: a.symbol, symbol: a.symbol, name: a.name, logo: a.logo, added_at: this.d.clock.now() };
      } else {
        const t = (await this.d.tokens(i.ref)).find((x) => x.mint === i.ref);
        if (t !== undefined) row = { kind: "token", ref: t.mint, symbol: t.symbol, name: t.name, logo: t.icon, added_at: this.d.clock.now() };
      }
    } catch (e) {
      return down(e);
    }
    if (row === null) return fail(appError("not_found", `no ${i.kind === "perp" ? "market" : "token"} ${i.ref}`, { path: "ref", fix: "browse_assets finds one by name" }));
    if (!(await this.d.repo.add(userId, row, MAX_ASSETS))) return fail(appError("limit_reached", `at most ${String(MAX_ASSETS)} assets`, { fix: "remove one first" }));
    return ok({ added: row.symbol, kind: row.kind, ref: row.ref });
  }

  /** The order book of one market now, as sums (MN-PX-3). */
  async depth(symbol: string): Promise<Result<unknown>> {
    try {
      if (!(await this.list.get()).some((a) => a.symbol === symbol)) return fail(appError("not_found", `no market ${symbol}`, { path: "symbol", fix: "browse_assets finds one by name" }));
      const d = await this.d.phoenix.depth(symbol);
      const usd = (v: number): number => Math.round(v);
      return ok({
        symbol,
        at: this.d.clock.now(),
        mid: d.mid,
        spread_bps: Number(d.spreadBps.toFixed(2)),
        near: d.bands.map((b) => ({ within_pct: b.bps / 100, bid_usd: usd(b.bidUsd), ask_usd: usd(b.askUsd), imbalance: b.imbalance === null ? null : Number(b.imbalance.toFixed(3)) })),
        open_interest_usd: usd(d.openInterestUsd),
        funding_8h_pct: Number(d.fundingEightHourPct.toFixed(5)),
        volume_24h_usd: usd(d.dayVolumeUsd),
        note: "One moment on Phoenix. Imbalance runs from -1, all sellers, to 1, all buyers. Orders can be pulled in an instant, and there is no history of this to test on: use it to form an idea, then test the idea on prices.",
      });
    } catch (e) {
      return down(e);
    }
  }

  async remove(userId: string, i: z.output<typeof AssetInput>): Promise<Result<unknown>> {
    await this.d.repo.remove(userId, i.kind, i.ref);
    return ok({ removed: i.ref });
  }

  async mine(userId: string): Promise<Result<unknown>> {
    return ok({ assets: await this.d.repo.list(userId) });
  }
}
