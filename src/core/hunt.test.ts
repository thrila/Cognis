import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MINT, token } from "../../test/fake-jupiter.js";
import { LAUNCHPADS } from "../model/launchpads.js";
import { ask, ASK_MS, blocked, BUY_COST, chainFill, declined, decodeHunt, encodeHunt, equityOf, FILTERS, HuntInput, lamports, lossLine, LAND_MS, mayGoLive, LOST_MS, MAX_GAP_MS, newHunt, next, observe, paperBuy, paperSell, refusedBy, roundTripBps, SELL_COST, skipped, stuck, TRIAL_MS, TRIAL_TRADES, trialNeeds, type Ask, type Hunt, type HuntState, type Token, mayCopy, watched, type TokenTrade, entryFor } from "./hunt.js";

const MIN = 60_000;
const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const HUNT: Hunt = HuntInput.parse({ name: "h", filters: {}, entry: {}, exit: {}, guardrails: {} });
const young = (over: Partial<Token> = {}): Token => token({ createdAt: T0 - 30 * MIN, ...over });
const SIZE = lamports(0.1);
const held = (s = newHunt(HUNT, T0), t = young()): HuntState => paperBuy(s, t, SIZE, 1_000_000n, T0);
const at = (s: HuntState, usd: number, now: number): HuntState => observe(s, new Map([[MINT, usd]]), now);
const buyAsk: Ask = { id: "ask_a", kind: "buy", mint: MINT, symbol: "CAT", amount: SIZE, usd: 0.001, exit: null, at: T0, plan: null };

describe("filters", () => {
  it("let a good token through, and each edge is inclusive", () => {
    expect(refusedBy(HUNT, young(), T0)).toBeNull();
    expect(refusedBy(HUNT, young({ createdAt: T0 - 5 * MIN, liquidity: 10_000, mcap: 20_000, holders: 150, traders1h: 50, volume1h: 10_000, devPct: 5, topPct: 30, change5m: 5, buyShare5m: 55 }), T0)).toBeNull();
    expect(refusedBy(HUNT, young({ createdAt: T0 - 1_440 * MIN, mcap: 5_000_000, change5m: 60 }), T0)).toBeNull();
  });
  const curveOnly: Hunt = { ...HUNT, filters: { ...HUNT.filters, stage: "curve" } };
  it.each<[string, Partial<Token>, Hunt]>([
    ["launchpad", { launchpad: "letsbonk.fun" }, HUNT],
    ["launchpad", { launchpad: "pump.fun" }, { ...HUNT, filters: { ...HUNT.filters, launchpads: ["moonshot", "met-dbc"] } }],
    ["stage", {}, curveOnly],
    ["stage", { graduated: false }, { ...HUNT, filters: { ...HUNT.filters, stage: "graduated" } }],
    ["age", { createdAt: T0 - 4 * MIN }, HUNT],
    ["age", { createdAt: T0 - 1_441 * MIN }, HUNT],
    ["liquidity", { liquidity: 9_999 }, HUNT],
    ["mcap", { mcap: 19_999 }, HUNT],
    ["mcap", { mcap: 5_000_001 }, HUNT],
    ["holders", { holders: 149 }, HUNT],
    ["traders", { traders1h: 49 }, HUNT],
    ["volume", { volume1h: 9_999 }, HUNT],
    ["dev", { devPct: 5.1 }, HUNT],
    ["dev", { devPct: null }, HUNT],
    ["top_holders", { topPct: 31 }, HUNT],
    ["top_holders", { topPct: null }, HUNT],
    ["rights", { safeRights: false }, HUNT],
    ["move", { change5m: 4.9 }, HUNT],
    ["move", { change5m: 61 }, HUNT],
    ["buyers", { buyShare5m: 54 }, HUNT],
  ])("%s refuses", (filter, over, h) => {
    expect(refusedBy(h, young(over), T0)).toBe(filter);
    expect(FILTERS).toContain(filter);
  });
  it("a filter that is off refuses nothing, even when the feed is silent", () => {
    const open: Hunt = { ...curveOnly, filters: { ...HUNT.filters, stage: "curve", max_dev_pct: 100, max_top_holders_pct: 100, safe_rights: false } };
    expect(refusedBy(open, young({ graduated: false, devPct: null, topPct: null, safeRights: false }), T0)).toBeNull();
  });
  it("MN-PF-8: only rules that take pump.fun and nothing else may go live, and older rules take pump.fun", () => {
    const of = (launchpads: Hunt["filters"]["launchpads"]): Hunt => ({ ...HUNT, filters: { ...HUNT.filters, launchpads } });
    expect(HUNT.filters.launchpads).toEqual(["pump.fun"]);
    fc.assert(
      fc.property(fc.uniqueArray(fc.constantFrom(...LAUNCHPADS), { minLength: 1 }), (pads) => {
        expect(mayGoLive(of(pads))).toBe(pads.length === 1 && pads[0] === "pump.fun");
        for (const l of LAUNCHPADS) expect(refusedBy(of(pads), young({ launchpad: l }), T0)).toBe(pads.includes(l) ? null : "launchpad");
      }),
    );
    for (const launchpads of [[], ["pump.fun", "pump.fun"], ["pumpfun"]]) expect(HuntInput.safeParse({ name: "h", filters: { launchpads }, entry: {}, exit: {}, guardrails: {} }).success).toBe(false);
  });
  it("settings that contradict each other are refused", () => {
    const bad = (over: object) => HuntInput.safeParse({ name: "h", filters: {}, entry: {}, exit: {}, guardrails: {}, ...over }).error?.issues[0]?.path.join(".");
    expect(bad({ filters: { min_age_min: 10, max_age_min: 10 } })).toBe("filters.max_age_min");
    expect(bad({ filters: { min_mcap_usd: 10, max_mcap_usd: 10 } })).toBe("filters.max_mcap_usd");
    expect(bad({ entry: { min_change_5m_pct: 10, max_change_5m_pct: 10 } })).toBe("entry.max_change_5m_pct");
    expect(bad({ guardrails: { bankroll_sol: 1, total_loss_sol: 1.1 } })).toBe("guardrails.total_loss_sol");
    expect(bad({ guardrails: { daily_loss_sol: 1.1, total_loss_sol: 1 } })).toBe("guardrails.daily_loss_sol");
    expect(bad({ guardrails: { per_trade_sol: 0.5, daily_loss_sol: 0.5 } })).toBe("guardrails.per_trade_sol");
  });
});

describe("MN-PF-1: a buy is affordable even if every token goes to zero", () => {
  const sol = fc.integer({ min: 1, max: 100_000 }).map((n) => n / 100);
  const guard = fc.record({ bankroll_sol: sol, per_trade_sol: sol, max_open: fc.integer({ min: 1, max: 5 }), max_trades_per_day: fc.integer({ min: 1, max: 200 }), max_losses_in_row: fc.integer({ min: 1, max: 20 }), daily_loss_sol: sol, total_loss_sol: sol });
  const step = fc.record({ kind: fc.constantFrom("buy", "ask", "zero", "sell", "day"), mult: fc.integer({ min: 0, max: 5_000_000 }) });
  it("cash never falls through the total line, and each buy keeps to the day's limit", () => {
    fc.assert(
      fc.property(guard, fc.array(step, { maxLength: 60 }), (g, steps) => {
        const parsed = HuntInput.safeParse({ name: "h", filters: {}, entry: {}, exit: {}, guardrails: g });
        fc.pre(parsed.success);
        const h = parsed.data;
        let now = T0;
        let s = newHunt(h, now);
        let n = 0;
        for (const x of steps) {
          now += 20_000;
          if (x.kind === "day") now += DAY;
          s = observe(s, new Map(s.held.map((p) => [p.mint, (p.entryUsd * Math.max(1, x.mult)) / 10_000])), now);
          const t = young({ mint: `m${String((n += 1))}`, createdAt: now - 30 * MIN });
          const a = next(h, s, [t], false, now);
          if (a.kind === "buy") s = x.kind === "ask" ? ask(s, { ...buyAsk, id: t.mint, mint: t.mint, at: now, amount: a.size }) : paperBuy(s, t, a.size, 1_000n, now);
          else if (a.kind === "sell") s = paperSell(s, a.held, x.kind === "zero" ? 0n : (a.held.size * BigInt(x.mult)) / 10_000n, a.exit, now).state;
          // A person may sign any open request at its full cost.
          const worst = s.cash - s.asks.reduce((sum, q) => sum + q.amount + BUY_COST, 0n);
          expect(worst >= lossLine(h)).toBe(true);
          if (a.kind === "buy") expect(worst >= s.dayStart - lamports(h.guardrails.daily_loss_sol)).toBe(true);
          expect(s.held.length + s.asks.length).toBeLessThanOrEqual(h.guardrails.max_open);
          expect(s.tradesToday).toBeLessThanOrEqual(h.guardrails.max_trades_per_day);
        }
      }),
      { numRuns: 400 },
    );
  });
  it("allows a trade that lands exactly on each line, and not a lamport more", () => {
    const s = newHunt(HUNT, T0);
    const need = SIZE + BUY_COST;
    const total = lossLine(HUNT) + need;
    expect(blocked(HUNT, { ...s, cash: total, dayStart: 0n })).toBeNull();
    expect(blocked(HUNT, { ...s, cash: total - 1n, dayStart: 0n })).toBe("One more loss could pass the total limit.");
    const day = s.dayStart - lamports(0.5) + need;
    expect(blocked(HUNT, { ...s, cash: day })).toBeNull();
    expect(blocked(HUNT, { ...s, cash: day - 1n })).toBe("One more loss could pass today's limit.");
  });
  it("names what is in the way", () => {
    const s = newHunt(HUNT, T0);
    const p = held().held[0];
    if (p === undefined) throw new Error("held");
    expect(blocked(HUNT, { ...s, held: [p, p], asks: [buyAsk] })).toBe("Every slot is in use.");
    expect(blocked(HUNT, { ...s, held: [p, p] })).toBeNull();
    expect(blocked(HUNT, { ...s, tradesToday: 39, asks: [buyAsk] })).toBe("Trade limit reached for today.");
    expect(blocked(HUNT, { ...s, tradesToday: 39 })).toBeNull();
    expect(blocked(HUNT, { ...s, lossesInRow: 5 })).toContain("losses in a row");
    expect(blocked(HUNT, { ...s, lossesInRow: 4 })).toBeNull();
  });
});

describe("exits", () => {
  const act = (s: HuntState, now: number, h = HUNT) => {
    const n = next(h, s, [], false, now);
    return n.kind === "sell" ? n.exit : n.kind;
  };
  it("stop, target, trailing and time, at their exact edges", () => {
    expect(act(at(held(), 0.0008, T0 + 1), T0 + 1)).toBe("stop");
    expect(act(at(held(), 0.00081, T0 + 1), T0 + 1)).toBe("wait");
    expect(act(at(held(), 0.0015, T0 + 1), T0 + 1)).toBe("target");
    expect(act(at(held(), 0.00149, T0 + 1), T0 + 1)).toBe("wait");
    const high = at(held(), 0.0014, T0 + 1);
    expect(act(at(high, 0.00119, T0 + 2), T0 + 2)).toBe("trailing");
    expect(act(at(high, 0.0012, T0 + 2), T0 + 2)).toBe("wait");
    expect(act(at(high, 0.00095, T0 + 2), T0 + 2)).toBe("wait");
    expect(act(at(high, 0.00119, T0 + 2), T0 + 2, { ...HUNT, exit: { ...HUNT.exit, trailing_pct: null } })).toBe("wait");
    expect(act(at(held(), 0.001, T0 + 60 * MIN), T0 + 60 * MIN)).toBe("time");
    expect(act(at(held(), 0.001, T0 + 60 * MIN - 1), T0 + 60 * MIN - 1)).toBe("wait");
  });
  it("MN-PF-4: ten minutes without a price is worth nothing", () => {
    const quiet = observe(held(), new Map(), T0 + 1);
    expect(act(observe(quiet, new Map(), T0 + LOST_MS), T0 + LOST_MS)).toBe("wait");
    expect(act(observe(quiet, new Map(), T0 + 1 + LOST_MS), T0 + 1 + LOST_MS)).toBe("no_price");
    // The feed being down counts the same: nobody knows the price.
    expect(act(observe(observe(held(), null, T0 + 1), null, T0 + 1 + LOST_MS), T0 + 1 + LOST_MS)).toBe("no_price");
    expect(act(at(quiet, 0.001, T0 + 5), T0 + 5)).toBe("wait");
  });
  it("MN-PF-4: a token nobody will buy counts as nothing, whatever price is shown", () => {
    const s = stuck(held(), MINT, T0 + 1);
    expect(equityOf(s)).toBe(s.cash);
    const later = at(stuck(at(s, 0.002, T0 + 500), MINT, T0 + 500), 0.002, T0 + 1 + LOST_MS);
    expect(act(later, T0 + 1 + LOST_MS)).toBe("no_price");
    expect(act(at(s, 0.002, T0 + LOST_MS), T0 + LOST_MS)).toBe("target");
  });
  it("stopping sells, then ends; so does reaching the loss line", () => {
    expect(next(HUNT, held(), [young()], true, T0)).toMatchObject({ kind: "sell", exit: "requested" });
    expect(next(HUNT, newHunt(HUNT, T0), [young()], true, T0)).toEqual({ kind: "end", outcome: "stopped" });
    const broke = { ...held(), cash: lossLine(HUNT) - SIZE };
    expect(next(HUNT, broke, [young()], false, T0)).toMatchObject({ kind: "sell", exit: "loss_limit" });
    expect(next(HUNT, { ...newHunt(HUNT, T0), cash: lossLine(HUNT) }, [young()], false, T0)).toEqual({ kind: "end", outcome: "loss_limit" });
    const quiet = observe(held(), new Map(), T0);
    expect(next(HUNT, quiet, [], true, T0)).toMatchObject({ kind: "wait" });
    expect(next(HUNT, quiet, [], true, T0 + LOST_MS)).toMatchObject({ kind: "sell", exit: "no_price" });
    expect(next(HUNT, ask(held(), { ...buyAsk, kind: "sell" }), [], true, T0)).toMatchObject({ kind: "wait", why: "Closing what is open." });
  });
});

describe("choosing and booking", () => {
  it("buys the busiest match, never one held, asked for or skipped", () => {
    const a = young({ mint: "a", volume5m: 1 });
    const b = young({ mint: "b", volume5m: 2 });
    const s = newHunt(HUNT, T0);
    expect(next(HUNT, s, [a, b], false, T0)).toMatchObject({ kind: "buy", token: { mint: "b" }, size: SIZE });
    expect(next(HUNT, s, [b, a], false, T0)).toMatchObject({ token: { mint: "b" } });
    expect(next(HUNT, skipped(s, "b", T0), [a, b], false, T0)).toMatchObject({ token: { mint: "a" } });
    expect(next(HUNT, held(), [young()], false, T0)).toMatchObject({ kind: "wait", why: "No token matches right now." });
    expect(next(HUNT, ask(s, buyAsk), [young()], false, T0)).toMatchObject({ kind: "wait" });
    expect(next(HUNT, s, [young({ usd: 0 })], false, T0)).toMatchObject({ kind: "wait" });
    // Skips run out.
    expect(next(HUNT, observe(skipped(s, "b", T0), new Map(), T0 + 300_000), [b], false, T0 + 300_000)).toMatchObject({ kind: "buy" });
  });
  it("paper fills pay slippage and network costs, by hand", () => {
    const s = held();
    expect(s.cash).toBe(5_000_000_000n - 100_000_000n - 3_000_000n);
    expect(s.held[0]).toMatchObject({ tokens: 990_000n, cost: 103_000_000n, size: SIZE });
    const p = s.held[0];
    if (p === undefined) throw new Error("held");
    const won = paperSell(s, p, 200_000_000n, "target", T0 + 5);
    expect(won.closed).toMatchObject({ proceeds: 197_000_000n, cost: 103_000_000n, exit: "target", closedAt: T0 + 5 });
    expect(won.state).toMatchObject({ closed: 1, wins: 1, lossesInRow: 0, net: 94_000_000n, held: [], tradesToday: 1 });
    const lost = paperSell({ ...s, lossesInRow: 2 }, p, SELL_COST, "stop", T0 + 5);
    expect(lost.closed.proceeds).toBe(0n);
    expect(lost.state).toMatchObject({ wins: 0, lossesInRow: 3, net: -103_000_000n });
    expect(next(HUNT, won.state, [young()], false, T0 + 5)).toMatchObject({ kind: "wait" });
  });
  it("round trips in bps", () => {
    expect(roundTripBps(10_000n, 9_400n)).toBe(600);
    expect(roundTripBps(10_000n, 10_000n)).toBe(0);
    expect(roundTripBps(10_000n, 12_000n)).toBe(0);
  });
  it("live trades are booked from the chain alone", () => {
    const s = ask(newHunt(HUNT, T0), buyAsk);
    const b = chainFill(s, buyAsk, { lamports: -101_000_000n, tokens: 77n }, T0);
    expect(b?.state).toMatchObject({ asks: [], cash: 4_899_000_000n, held: [{ tokens: 77n, cost: 101_000_000n }] });
    expect(b?.closed).toBeNull();
    expect(chainFill(s, buyAsk, { lamports: -1n, tokens: 0n }, T0)).toBeNull();
    expect(chainFill(s, buyAsk, { lamports: 0n, tokens: 5n }, T0)).toBeNull();
    const sale: Ask = { ...buyAsk, id: "ask_b", kind: "sell", exit: "stop" };
    const sold = chainFill(ask(held(), sale), sale, { lamports: 90_000_000n, tokens: -990_000n }, T0);
    expect(sold?.closed).toMatchObject({ proceeds: 90_000_000n, exit: "stop" });
    expect(sold?.state).toMatchObject({ asks: [], held: [] });
    expect(chainFill(held(), sale, { lamports: -5_000n, tokens: -990_000n }, T0)?.closed?.proceeds).toBe(0n);
    expect(chainFill(held(), sale, { lamports: 1n, tokens: 0n }, T0)).toBeNull();
    expect(chainFill(newHunt(HUNT, T0), sale, { lamports: 1n, tokens: -1n }, T0)).toBeNull();
  });
  it("a refused buy is dropped; a refused sale is counted as lost", () => {
    const no = declined(ask(newHunt(HUNT, T0), buyAsk), buyAsk, T0);
    expect(no).toMatchObject({ state: { asks: [], closed: 0 }, closed: null });
    expect(next(HUNT, no.state, [young()], false, T0)).toMatchObject({ kind: "wait" });
    const sale: Ask = { ...buyAsk, kind: "sell", exit: "stop" };
    expect(declined(ask(held(), sale), sale, T0)).toMatchObject({ state: { asks: [], held: [], closed: 1 }, closed: { exit: "kept", proceeds: 0n } });
  });
  it("MN-PF-7: a request to buy outlives its deadline until it could no longer land; one to sell stays", () => {
    const s = ask(ask(held(), buyAsk), { ...buyAsk, id: "ask_b", kind: "sell" });
    expect(at(s, 0.001, T0 + ASK_MS + LAND_MS - 1).asks).toHaveLength(2);
    expect(at(s, 0.001, T0 + ASK_MS + LAND_MS).asks.map((a) => a.kind)).toEqual(["sell"]);
  });
  it("MN-PF-7: a stop waits while a purchase could still land", () => {
    const s = ask(newHunt(HUNT, T0), buyAsk);
    expect(next(HUNT, s, [], true, T0 + ASK_MS)).toMatchObject({ kind: "wait" });
    expect(next(HUNT, at(s, 0.001, T0 + ASK_MS + LAND_MS), [], true, T0 + ASK_MS + LAND_MS)).toEqual({ kind: "end", outcome: "stopped" });
  });
});

describe("time", () => {
  it("MN-PF-6: only priced steps at most five minutes apart are trial time", () => {
    const s = newHunt(HUNT, T0);
    expect(observe(s, new Map(), T0 + MAX_GAP_MS).ranMs).toBe(MAX_GAP_MS);
    expect(observe(s, new Map(), T0 + MAX_GAP_MS + 1).ranMs).toBe(0);
    expect(observe(s, null, T0 + 1_000).ranMs).toBe(0);
    expect(observe(s, new Map(), T0 - 5)).toMatchObject({ ranMs: 0, lastAt: T0 });
  });
  it("a new UTC day resets the day's counts from the equity then", () => {
    const s = { ...held(), tradesToday: 7, lossesInRow: 4 };
    const d = at(s, 0.0005, T0 + DAY);
    expect(d).toMatchObject({ tradesToday: 0, lossesInRow: 0, dayStart: s.cash + SIZE / 2n });
    expect(at(s, 0.0005, T0 + 1)).toMatchObject({ tradesToday: 7, lossesInRow: 4, dayStart: 5_000_000_000n });
  });
  it("a trial needs all three", () => {
    const s = newHunt(HUNT, T0);
    expect(trialNeeds(s)).toEqual(["time", "trades", "profit"]);
    expect(trialNeeds({ ...s, ranMs: TRIAL_MS, closed: TRIAL_TRADES, net: 1n })).toEqual([]);
    expect(trialNeeds({ ...s, ranMs: TRIAL_MS - 1, closed: TRIAL_TRADES - 1, net: 0n })).toEqual(["time", "trades", "profit"]);
    expect(TRIAL_MS).toBe(12 * 3_600_000);
  });
  it("state survives being written and read, at any size of number", () => {
    const big = fc.bigInt({ min: 0n, max: 10n ** 29n });
    fc.assert(
      fc.property(big, fc.bigInt({ min: -(10n ** 29n), max: 10n ** 29n }), (cash, net) => {
        const s = ask({ ...held(), cash, net }, { ...buyAsk, kind: "sell", exit: "stop" });
        expect(decodeHunt(encodeHunt(s))).toEqual(s);
      }),
    );
  });
});

describe("copying a wallet's buys", () => {
  const OTHER = `${MINT.slice(0, -1)}${MINT.endsWith("Z") ? "Y" : "Z"}`;
  const COPY: Hunt = HuntInput.parse({ name: "c", filters: {}, entry: {}, exit: {}, guardrails: {}, follow: { wallet: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", max_delay_s: 60, max_gap_pct: 10 } });
  const buy = (over: Partial<TokenTrade> = {}): TokenTrade => ({ mint: MINT, at: T0, before: 0n, after: 1_000n, paid: 5_000n, ...over });
  const see = (s: HuntState, trades: readonly TokenTrade[], now = T0, missed = false): HuntState => watched(COPY, s, { trades, missed, newest: "n" }, now);
  const ready = (): HuntState => see(newHunt(COPY, T0), []);
  const buys = (s: HuntState): string[] => (s.follow?.buys ?? []).map((b) => b.mint);
  it("copies nothing it finds on its first look, and leaves a run that follows nobody alone", () => {
    expect(ready().follow).toEqual({ newest: "n", buys: [], sold: [], blind: false });
    expect(buys(see(newHunt(COPY, T0), [buy()]))).toEqual([]);
    const own = newHunt(HUNT, T0);
    expect(watched(HUNT, own, { trades: [buy()], missed: true, newest: "n" }, T0)).toBe(own);
    expect(mayCopy(HUNT, own, MINT, 1n, 1n, T0)).toBe(true);
  });
  it("takes in a first buy with a known price, and nothing else", () => {
    expect(ready().follow?.newest).toBe("n");
    expect(see(ready(), [buy()]).follow?.buys).toEqual([{ mint: MINT, at: T0, paid: 5_000n, got: 1_000n }]);
    for (const no of [buy({ before: 1n }), buy({ paid: null }), buy({ paid: 0n }), buy({ after: 0n }), buy({ at: T0 - 60_001 }), buy({ at: T0 + 5_001 })]) expect(buys(see(ready(), [no]))).toEqual([]);
    for (const yes of [buy({ at: T0 - 60_000 }), buy({ at: T0 + 5_000 })]) expect(buys(see(ready(), [yes]))).toEqual([MINT]);
    expect(see(ready(), [buy(), buy({ mint: OTHER }), buy({ paid: 7_000n })]).follow?.buys.map((b) => [b.mint, b.paid])).toEqual([[OTHER, 5_000n], [MINT, 7_000n]]);
  });
  it("forgets a buy once half of it is sold, and leaves only what it holds itself", () => {
    const two = see(ready(), [buy(), buy({ mint: OTHER })]);
    expect(buys(see(two, [buy({ before: 1_000n, after: 501n })]))).toEqual([MINT, OTHER]);
    const sold = see(two, [buy({ before: 1_000n, after: 500n })]);
    expect([buys(sold), sold.follow?.sold]).toEqual([[OTHER], []]);
    const in_ = paperBuy(ready(), young(), SIZE, 1_000_000n, T0);
    expect(see(in_, [buy({ before: 9n, after: 0n })]).follow?.sold).toEqual([MINT]);
    expect(see(in_, [buy({ mint: OTHER, before: 9n, after: 0n })]).follow?.sold).toEqual([]);
    expect([see(in_, []).follow?.sold, see(in_, [], T0, true).follow?.sold]).toEqual([[], [MINT]]);
  });
  it("MN-WL-5: buys only what the wallet bought, inside the delay and the gap, to the edge", () => {
    // The wallet paid 5 a token. A tenth either way is 4.5 to 5.5, on what is left after the fee on what comes out.
    const s = see(ready(), [buy({ paid: 5_000_000n, after: 1_000_000n })]);
    const near = (size: bigint, now = T0, mint = MINT): boolean => mayCopy(COPY, s, mint, size, 1_000_000n, now);
    const kept = Number(paperBuy(ready(), young(), SIZE, 1_000_000n, T0).held[0]?.tokens);
    const edge = (k: number): bigint => BigInt(Math.floor(kept * 5 * k));
    expect([near(edge(1)), near(edge(1.0999)), near(edge(1.1001)), near(edge(0.9001)), near(edge(0.8999))]).toEqual([true, true, false, true, false]);
    expect([near(edge(1), T0 + 60_000), near(edge(1), T0 + 60_001), near(edge(1), T0, OTHER)]).toEqual([true, false, false]);
    expect(mayCopy(COPY, ready(), MINT, edge(1), 1_000_000n, T0)).toBe(false);
  });
  it("MN-WL-4: can never go live, whatever its filters", () => {
    expect([mayGoLive(HUNT), mayGoLive(COPY)]).toEqual([true, false]);
  });
  it("sells once the wallet has sold, remembers it no longer, and buys with the exits it was given", () => {
    const set: Hunt = { ...COPY, exit: { ...COPY.exit, stop_loss_pct: 20, take_profit_pct: 40, trailing_pct: 15, max_hold_min: 90 } };
    expect(entryFor(set, young(), T0)?.plan).toEqual({ stopBps: 2_000, takeBps: 4_000, trailBps: 1_500, holdMin: 90, because: ["wallet"] });
    expect(entryFor({ ...set, exit: { ...set.exit, trailing_pct: null } }, young(), T0)?.plan?.trailBps).toBeNull();
    expect(entryFor(HUNT, young(), T0)?.plan).toBeNull();
    const in_ = paperBuy(paperBuy(ready(), young(), SIZE, 1_000_000n, T0), young({ mint: OTHER }), SIZE, 1_000_000n, T0);
    expect(next(COPY, in_, [], false, T0).kind).toBe("wait");
    const both = see(in_, [buy({ before: 9n, after: 0n }), buy({ mint: OTHER, before: 9n, after: 0n })]);
    const first = both.held[0];
    if (first === undefined) throw new Error("nothing held");
    expect(next(COPY, both, [], false, T0)).toMatchObject({ kind: "sell", held: { mint: MINT }, exit: "signal" });
    const after = paperSell(both, first, SIZE, "signal", T0).state;
    expect([after.follow?.sold, after.held.map((h) => h.mint)]).toEqual([[OTHER], [OTHER]]);
  });
  it("chooses among the wallet's buys only, and says what it waits for", () => {
    const cat = young(), dog = young({ mint: OTHER, volume5m: cat.volume5m * 10 });
    const pick = (s: HuntState, now = T0) => next(COPY, s, [cat, dog], false, now);
    expect(pick(see(ready(), [buy()]))).toMatchObject({ kind: "buy", token: { mint: MINT } });
    expect(pick(ready())).toEqual({ kind: "wait", why: "Waiting for the wallet to buy." });
    expect(pick(see(ready(), [buy()]), T0 + 60_001)).toEqual({ kind: "wait", why: "Waiting for the wallet to buy." });
    const blind = watched(COPY, see(ready(), [buy()]), null, T0);
    expect([buys(blind), pick(blind)]).toEqual([[], { kind: "wait", why: "The wallet's trades cannot be read now. Trying again." }]);
    expect(see(blind, []).follow?.blind).toBe(false);
  });
});
