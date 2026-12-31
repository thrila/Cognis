import { verifyEd25519 } from "./solana.js";
import { z } from "zod";
import type { Token, TokenTrade } from "../core/hunt.js";
import { isLaunchpad } from "../model/launchpads.js";
import { base58Decode, base58Encode } from "../model/base58.js";

// Jupiter's public API: what pump.fun tokens are doing, what a swap would return, and an
// unsigned swap for the person's own wallet (SPEC.md "Pump.fun"). Nothing here can sign or send
// (MN-PF-2). Its free tier allows a few requests a second, so callers bring a budget.

export const SOL_MINT = "So11111111111111111111111111111111111111112";
const TIMEOUT_MS = 8_000;
/** The most priority fee a swap may pay, lamports: with the base fee and rent it stays under BUY_COST. */
const MAX_PRIORITY = 700_000;

export type SwapFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

export class NoRoute extends Error {}
export class FeedError extends Error {}

const Stats = z.object({ priceChange: z.number().optional(), buyVolume: z.number().optional(), sellVolume: z.number().optional(), numBuys: z.number().optional(), numSells: z.number().optional(), numTraders: z.number().optional() }).optional();
const Listed = z
  .object({
    id: z.string().min(32).max(44),
    symbol: z.string(),
    icon: z.string().optional(),
    launchpad: z.string().optional(),
    graduatedPool: z.string().optional(),
    createdAt: z.string().optional(),
    firstPool: z.object({ createdAt: z.string() }).optional(),
    holderCount: z.number().optional(),
    mcap: z.number().optional(),
    usdPrice: z.number().optional(),
    liquidity: z.number().optional(),
    stats5m: Stats,
    stats1h: Stats,
    audit: z.object({ mintAuthorityDisabled: z.boolean().optional(), freezeAuthorityDisabled: z.boolean().optional(), topHoldersPercentage: z.number().optional(), devBalancePercentage: z.number().optional() }).optional(),
  })
  .transform((t): Token | null => {
    const born = Date.parse(t.firstPool?.createdAt ?? t.createdAt ?? "");
    if (!isLaunchpad(t.launchpad) || t.usdPrice === undefined || !Number.isFinite(born)) return null;
    const buys = t.stats5m?.numBuys ?? 0;
    const sells = t.stats5m?.numSells ?? 0;
    const volume = (s: z.output<typeof Stats>): number => (s?.buyVolume ?? 0) + (s?.sellVolume ?? 0);
    return {
      mint: t.id,
      launchpad: t.launchpad,
      symbol: t.symbol.slice(0, 20),
      icon: t.icon?.startsWith("https://") === true ? t.icon : null,
      createdAt: born,
      graduated: t.graduatedPool !== undefined,
      usd: t.usdPrice,
      liquidity: t.liquidity ?? 0,
      mcap: t.mcap ?? 0,
      holders: t.holderCount ?? 0,
      traders1h: t.stats1h?.numTraders ?? 0,
      volume1h: volume(t.stats1h),
      volume5m: volume(t.stats5m),
      change5m: t.stats5m?.priceChange ?? 0,
      buyShare5m: buys + sells === 0 ? 0 : (buys / (buys + sells)) * 100,
      devPct: t.audit?.devBalancePercentage ?? null,
      topPct: t.audit?.topHoldersPercentage ?? null,
      safeRights: t.audit?.mintAuthorityDisabled === true && t.audit.freezeAuthorityDisabled === true,
    };
  });
// One odd row must not cost the rest.
const Rows = z.array(z.unknown()).transform((rows) =>
  rows.flatMap((r) => {
    const t = Listed.safeParse(r);
    return t.success && t.data !== null ? [t.data] : [];
  }),
);
const QuoteJson = z.looseObject({ inputMint: z.string(), outputMint: z.string(), inAmount: z.string(), outAmount: z.string().regex(/^\d{1,30}$/) });
const Refused = z.object({ errorCode: z.string().optional(), error: z.string().optional() });
const SwapJson = z.object({ swapTransaction: z.string().min(1).max(4_000) });

export interface Quote {
  readonly out: bigint;
  readonly raw: unknown;
}
export const LISTS = ["toptraded/5m?limit=100", "toptrending/5m?limit=100", "recent"] as const;
export type ListName = (typeof LISTS)[number];
export interface TokenFeed {
  list(name: ListName): Promise<Token[]>;
  /** The latest on these tokens; one the feed no longer knows is missing from the answer. */
  tokens(mints: readonly string[]): Promise<Token[]>;
  quote(from: string, to: string, amount: bigint, slippageBps: number): Promise<Quote>;
  /** An unsigned swap for `wallet`, checked (MN-PF-2). */
  swap(quote: Quote, wallet: string): Promise<string>;
}

/** Any Solana token, as a list to browse: figures are the feed's own, shown and never counted with. */
export interface FoundToken {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly icon: string | null;
  readonly launchpad: string | null;
  readonly verified: boolean;
  readonly usd: number | null;
  readonly mcap: number | null;
  readonly liquidity: number | null;
  readonly change24h: number | null;
}
/** By name, symbol or address; with nothing asked, what trades most now. */
export type TokenSearch = (query: string) => Promise<FoundToken[]>;
const Found = z
  .object({ id: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/), symbol: z.string(), name: z.string(), icon: z.string().nullish(), launchpad: z.string().max(40).nullish(), isVerified: z.boolean().nullish(), usdPrice: z.number().nullish(), mcap: z.number().nullish(), liquidity: z.number().nullish(), stats24h: z.object({ priceChange: z.number().nullish() }).nullish() })
  .transform((t): FoundToken => ({ mint: t.id, symbol: t.symbol.slice(0, 20), name: t.name.slice(0, 60), icon: t.icon?.startsWith("https://") === true ? t.icon : null, launchpad: t.launchpad ?? null, verified: t.isVerified === true, usd: t.usdPrice ?? null, mcap: t.mcap ?? null, liquidity: t.liquidity ?? null, change24h: t.stats24h?.priceChange ?? null }));

export function newTokenSearch(fetchFn: SwapFetch, apiKey: string | null, spend: () => boolean): TokenSearch {
  return async (query) => {
    if (!spend()) throw new FeedError("the token feed's request limit is used up for this minute");
    const path = query === "" ? "/tokens/v2/toptraded/24h?limit=100" : `/tokens/v2/search?query=${encodeURIComponent(query)}`;
    const res = await fetchFn(`${apiKey === null ? "https://lite-api.jup.ag" : "https://api.jup.ag"}${path}`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...(apiKey === null ? {} : { "x-api-key": apiKey }) } });
    const rows = z.array(z.unknown()).safeParse(await res.json().catch(() => null));
    if (res.status !== 200 || !rows.success) throw new FeedError(`the token feed answered ${String(res.status)}`);
    return rows.data.flatMap((r) => {
      const t = Found.safeParse(r);
      return t.success ? [t.data] : [];
    });
  };
}

export function newJupiter(fetchFn: SwapFetch, apiKey: string | null, spend: () => boolean): TokenFeed {
  const base = apiKey === null ? "https://lite-api.jup.ag" : "https://api.jup.ag";
  const send = async (path: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    if (!spend()) throw new FeedError("the token feed's request limit is used up for this minute");
    const res = await fetchFn(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", ...(apiKey === null ? {} : { "x-api-key": apiKey }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const rows = async (path: string): Promise<Token[]> => {
    const r = await send(path);
    const parsed = Rows.safeParse(r.json);
    if (r.status !== 200 || !parsed.success) throw new FeedError(`the token feed answered ${String(r.status)}`);
    return parsed.data;
  };
  return {
    list: (name) => rows(`/tokens/v2/${name}`),
    tokens: async (mints) => {
      const out: Token[] = [];
      for (let i = 0; i < mints.length; i += 100) out.push(...(await rows(`/tokens/v2/search?query=${mints.slice(i, i + 100).join(",")}`)));
      // A search may match by name too: keep only what was asked for.
      return out.filter((t) => mints.includes(t.mint));
    },
    quote: async (from, to, amount, slippageBps) => {
      const r = await send(`/swap/v1/quote?inputMint=${from}&outputMint=${to}&amount=${amount.toString()}&slippageBps=${String(slippageBps)}`);
      if (r.status === 400 || r.status === 404) {
        const e = Refused.safeParse(r.json);
        if (e.success && /ROUTE|TRADABLE|TOKEN/.test(e.data.errorCode ?? "")) throw new NoRoute("nobody will swap this token now");
      }
      const q = QuoteJson.safeParse(r.json);
      if (r.status !== 200 || !q.success) throw new FeedError(`the swap service answered ${String(r.status)}`);
      if (q.data.inputMint !== from || q.data.outputMint !== to || q.data.inAmount !== amount.toString()) throw new FeedError("the swap service quoted something else");
      return { out: BigInt(q.data.outAmount), raw: q.data };
    },
    swap: async (quote, wallet) => {
      const r = await send("/swap/v1/swap", { quoteResponse: quote.raw, userPublicKey: wallet, dynamicComputeUnitLimit: true, prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: MAX_PRIORITY, priorityLevel: "high" } } });
      const s = SwapJson.safeParse(r.json);
      if (r.status !== 200 || !s.success) throw new FeedError(`the swap service answered ${String(r.status)}`);
      const bad = swapProblem(s.data.swapTransaction, wallet);
      if (bad !== null) throw new FeedError(`the swap was refused: ${bad}`);
      return s.data.swapTransaction;
    },
  };
}

/** Everything a plain swap may call. Any other program and it is not shown to a wallet. */
const PROGRAMS: ReadonlySet<string> = new Set([
  "ComputeBudget111111111111111111111111111111",
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
]);

/** What is wrong with a transaction a wallet is about to be asked to sign, or null (MN-PF-2). */
export function swapProblem(base64: string, wallet: string): string | null {
  let b: Uint8Array;
  try {
    b = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return "it is not base64";
  }
  let at = 0;
  const byte = (): number => {
    const v = b[at];
    if (v === undefined) throw new RangeError("it ends too early");
    at += 1;
    return v;
  };
  const count = (): number => {
    let v = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const x = byte();
      v += (x & 0x7f) * 2 ** shift;
      if (x < 0x80) return v;
    }
    throw new RangeError("a length is not valid");
  };
  const skip = (n: number): void => {
    if (at + n > b.length) throw new RangeError("it ends too early");
    at += n;
  };
  try {
    if (count() !== 1) return "it needs more than one signature";
    if (b.slice(at, at + 64).some((v) => v !== 0)) return "it is already signed";
    skip(64);
    if (byte() !== 0x80) return "it is not a version 0 transaction";
    if (byte() !== 1) return "it needs more than one signature";
    skip(2);
    const keys: string[] = [];
    for (let n = count(); n > 0; n -= 1) {
      const from = at;
      skip(32);
      keys.push(base58Encode(b.slice(from, at)));
    }
    if (keys[0] !== wallet || base58Decode(wallet)?.length !== 32) return "someone else would pay for it";
    skip(32);
    const programs: string[] = [];
    for (let n = count(); n > 0; n -= 1) {
      const program = keys[byte()];
      if (program === undefined || !PROGRAMS.has(program)) return `it calls ${program ?? "a hidden program"}`;
      programs.push(program);
      skip(count());
      skip(count());
    }
    return programs.filter((p) => p.startsWith("JUP6")).length === 1 ? null : "it is not one swap";
  } catch (e) {
    return e instanceof RangeError ? e.message : "it could not be read";
  }
}

/** A swap its wallet has signed: the signature, or what is wrong with it (MN-PV-5). */
export async function signedSwap(base64: string, wallet: string): Promise<{ ok: true; signature: string } | { ok: false; problem: string }> {
  let b: Uint8Array<ArrayBuffer>;
  try {
    b = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return { ok: false, problem: "it is not base64" };
  }
  const signature = b.slice(1, 65);
  // The same swap as it was before signing, held to the same rules.
  const before = Uint8Array.from(b).fill(0, 1, 65);
  const problem = swapProblem(btoa(Array.from(before, (v) => String.fromCharCode(v)).join("")), wallet);
  if (problem !== null) return { ok: false, problem };
  const key = base58Decode(wallet);
  if (key === null || !(await verifyEd25519(Uint8Array.from(key), b.slice(65), signature))) return { ok: false, problem: "its wallet did not sign it" };
  return { ok: true, signature: base58Encode(signature) };
}

const SentReply = z.union([z.object({ result: z.string() }), z.object({ error: z.object({ code: z.number(), message: z.string() }) })]);
/** The simulation failed, or the transaction is too old: it was not taken and changed nothing. */
const NOT_TAKEN = -32002;

const Held = z.object({ accountIndex: z.number().int().min(0).optional(), mint: z.string(), owner: z.string().optional(), uiTokenAmount: z.object({ amount: z.string().regex(/^\d{1,30}$/) }) });
const Lamports = z.array(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER));
const Reply = z.object({
  result: z
    .object({
      blockTime: z.number().nullable(),
      meta: z.object({ err: z.unknown(), fee: z.number().int().min(0).optional(), preBalances: Lamports, postBalances: Lamports, preTokenBalances: z.array(Held).nullish(), postTokenBalances: z.array(Held).nullish() }).nullable(),
      transaction: z.object({ message: z.object({ accountKeys: z.array(z.object({ pubkey: z.string() })) }) }),
    })
    .nullable(),
});
export interface Moved {
  readonly failed: boolean;
  readonly at: number;
  /** What the wallet gained; negative when it paid. */
  readonly lamports: bigint;
  readonly tokens: bigint;
}
export interface ChainReader {
  /** What a confirmed transaction did to this wallet; null while the chain does not show it. */
  moved(signature: string, wallet: string, mint: string): Promise<Moved | null>;
  /** Passes on a transaction its owner signed. False when Solana did not take it. */
  relay(signed: string): Promise<boolean>;
}
export function newChainReader(rpcUrl: string, fetchFn: SwapFetch): ChainReader {
  return {
    relay: async (signed) => {
      const res = await fetchFn(rpcUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [signed, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }] }) });
      const r = SentReply.safeParse(await res.json());
      if (!r.success) throw new FeedError("Solana did not answer as expected");
      if ("result" in r.data) return true;
      if (/already been processed/i.test(r.data.error.message)) return true;
      if (r.data.error.code === NOT_TAKEN) return false;
      throw new FeedError("Solana could not take it just now");
    },
    moved: async (signature, wallet, mint) => {
      const res = await fetchFn(rpcUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }] }) });
      const parsed = Reply.safeParse(await res.json());
      if (!parsed.success) throw new FeedError("Solana did not answer as expected");
      const tx = parsed.data.result;
      if (tx?.meta == null) return null;
      const i = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === wallet);
      const held = (list: z.output<typeof Held>[] | null | undefined): bigint => (list ?? []).filter((h) => h.mint === mint && h.owner === wallet).reduce((sum, h) => sum + BigInt(h.uiTokenAmount.amount), 0n);
      // Only the wallet that pays and signs is first; anyone else's transaction is not this trade.
      if (i !== 0) return { failed: true, at: 0, lamports: 0n, tokens: 0n };
      return { failed: tx.meta.err !== null && tx.meta.err !== undefined, at: (tx.blockTime ?? 0) * 1_000, lamports: BigInt(tx.meta.postBalances[0] ?? 0) - BigInt(tx.meta.preBalances[0] ?? 0), tokens: held(tx.meta.postTokenBalances) - held(tx.meta.preTokenBalances) };
    },
  };
}

export interface WalletReader {
  /**
   * What a wallet bought and sold since transaction `after`, oldest first. `missed`: there was more
   * than could be read. With no `after`, only where to start from.
   */
  trades(wallet: string, after: string | null): Promise<{ trades: TokenTrade[]; missed: boolean; newest: string | null }>;
}
const Signatures = z.object({ result: z.array(z.object({ signature: z.string().min(64).max(100), err: z.unknown() })).max(1_000) });
const LISTED = 50;
/** Transactions read in one look. */
const READ = 10;

/** What one transaction did to a wallet's tokens. */
export function tokenTrades(tx: NonNullable<z.output<typeof Reply>["result"]>, wallet: string): TokenTrade[] {
  const { meta } = tx;
  const me = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === wallet);
  if (meta === null || me === -1 || (meta.err !== null && meta.err !== undefined)) return [];
  const mine = (list: z.output<typeof Held>[] | null | undefined) => (list ?? []).filter((h) => h.owner === wallet);
  const [pre, post] = [mine(meta.preTokenBalances), mine(meta.postTokenBalances)];
  const sum = (list: typeof pre, mint: string): bigint => list.filter((h) => h.mint === mint).reduce((n, h) => n + BigInt(h.uiTokenAmount.amount), 0n);
  const moved = [...new Set([...pre, ...post].map((h) => h.mint))].filter((m) => m !== SOL_MINT && sum(pre, m) !== sum(post, m));
  const change = (i: number): bigint => BigInt(meta.postBalances[i] ?? 0) - BigInt(meta.preBalances[i] ?? 0);
  // SOL is the wallet's own and what its wrapped-SOL accounts hold. Rent put into its token accounts is not a price.
  const accounts = new Set([...pre, ...post].map((h) => h.accountIndex));
  let spent = -change(me) - (me === 0 ? BigInt(meta.fee ?? 0) : 0n);
  for (const i of accounts) if (i !== undefined && i !== me) spent -= change(i);
  return moved.map((mint) => ({ mint, at: (tx.blockTime ?? 0) * 1_000, before: sum(pre, mint), after: sum(post, mint), paid: moved.length === 1 ? spent : null }));
}

export function newWalletReader(rpcUrl: string, fetchFn: SwapFetch): WalletReader {
  const call = async (method: string, params: unknown): Promise<unknown> => {
    const res = await fetchFn(rpcUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (res.status !== 200) throw new FeedError("Solana did not answer");
    return res.json();
  };
  return {
    trades: async (wallet, after) => {
      const list = Signatures.safeParse(await call("getSignaturesForAddress", [wallet, { limit: after === null ? 1 : LISTED, commitment: "confirmed", ...(after === null || after === "" ? {} : { until: after }) }]));
      if (!list.success) throw new FeedError("Solana did not answer as expected");
      const all = list.data.result;
      if (after === null) return { trades: [], missed: false, newest: all[0]?.signature ?? "" };
      // One that failed changed nothing, so it is not worth a read.
      const good = all.filter((s) => s.err === null || s.err === undefined);
      const read = good.slice(0, READ).reverse();
      const missed = all.length >= LISTED || good.length > READ;
      const trades: TokenTrade[] = [];
      let newest: string | null = null;
      for (const s of read) {
        const r = Reply.safeParse(await call("getTransaction", [s.signature, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]));
        if (!r.success) throw new FeedError("Solana did not answer as expected");
        // Listed and not there yet: go on from here next time, so it is not skipped.
        if (r.data.result === null) return { trades, missed, newest };
        trades.push(...tokenTrades(r.data.result, wallet));
        newest = s.signature;
      }
      return { trades, missed, newest: all[0]?.signature ?? null };
    },
  };
}
