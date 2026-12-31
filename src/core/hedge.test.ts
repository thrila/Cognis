import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { bpsOf, notional } from "../model/fixed.js";
import type { AccountView, Policy, ProgramRules } from "./guardrails.js";
import { accrue, atLimit, betaOf, carrying, closeHedge, coveredOf, fundingFor, hedgePnl, limitsOf, MIN_HEDGE, netOf, openHedge, planHedge, refusal, sharesOf, type Covered, type Holding, type Side } from "./hedge.js";

const HOUR = 3_600_000;
const USD = 1_000_000n;
const P = 100_000_000n;
const big = (max: bigint, min = 0n) => fc.bigInt({ min, max });
const side = fc.constantFrom<Side>("long", "short");
const beta = fc.option(fc.integer({ min: -100_000, max: 100_000 }), { nil: null });
const holding: fc.Arbitrary<Holding> = fc.record({ side, value: big(10n ** 15n), betaBps: beta });
const abs = (v: bigint): bigint => (v < 0n ? -v : v);
const bar = (time: number, close: number) => ({ time, open: BigInt(close), high: BigInt(close), low: BigInt(close), close: BigInt(close) });

const cover: fc.Arbitrary<Covered> = fc.record({ value: big(10n ** 14n, 1n), equity: big(10n ** 14n, 1n), room: big(10n ** 13n, -(10n ** 12n)), holdable: big(10n ** 15n) });

describe("a hedge", () => {
  // MN-HG-2: whatever is held, asked and priced, the hedge offered leaves the net no larger and on the
  // same side, in dollars and in BTC terms where those are known. The check reads only the totals.
  it("never makes the net larger or turns it, for any holdings (MN-HG-2)", () => {
    let offered = 0;
    fc.assert(
      fc.property(fc.array(holding, { maxLength: 6 }), beta, fc.integer({ min: 0, max: 9_500 }), big(10n ** 13n, 1n), big(10n ** 16n), (all, betaBps, keep, price, most) => {
        const net = netOf(all);
        const plan = planHedge(net, betaBps, keep, price, most);
        if ("refused" in plan) return;
        offered += 1;
        const h: Holding = { side: plan.side, value: plan.value, betaBps };
        expect(refusal(net, h)).toBeNull();
        const after = netOf([...all, h]);
        expect(abs(after.net)).toBeLessThan(abs(net.net));
        expect(after.net * net.net).toBeGreaterThanOrEqual(0n);
        if (net.btc !== null && after.btc !== null) {
          expect(abs(after.btc)).toBeLessThanOrEqual(abs(net.btc));
          expect(after.btc * net.btc).toBeGreaterThanOrEqual(0n);
        }
        expect(plan.value).toBeLessThanOrEqual(most);
        expect(plan.value).toBeLessThanOrEqual(bpsOf(abs(net.net), 10_000 - keep));
        expect(plan.value).toBe(notional(plan.size, price));
        expect(plan.value).toBeGreaterThanOrEqual(MIN_HEDGE);
      }),
      { numRuns: runs(2_000) },
    );
    expect(offered).toBeGreaterThan(0);
  });

  // The person's yes is judged by the same rule, against a plain reading of it.
  it("is refused exactly when a plain reading of the rule refuses it", () => {
    fc.assert(
      fc.property(fc.array(holding, { minLength: 1, maxLength: 4 }), holding, (all, h) => {
        const [was, now] = [netOf(all), netOf([...all, h])];
        const worse = (a: bigint, b: bigint): boolean => b * a < 0n || abs(b) > abs(a);
        const no = h.value === 0n || worse(was.net, now.net) || now.net === was.net;
        if (no) expect(refusal(was, h)).not.toBeNull();
        if (!no && was.btc !== null && now.btc !== null && worse(was.btc, now.btc)) expect(refusal(was, h)).not.toBeNull();
        if (!no && (was.btc === null || h.betaBps === null)) expect(refusal(was, h)).toBeNull();
      }),
      { numRuns: runs(2_000) },
    );
  });

  it("covers half, and says what held it down", () => {
    const net = netOf([{ side: "long", value: 1_000n * USD, betaBps: 5_000 }]);
    expect(net).toEqual({ long: 1_000n * USD, short: 0n, net: 1_000n * USD, btc: 500n * USD });
    expect(planHedge(net, 10_000, 5_000, 100n * P, 10n ** 12n)).toEqual({ side: "short", size: 5_000_000n, value: 500n * USD, heldBy: null });
    // A full dollar hedge in BTC would leave it short of BTC, so it stops where BTC is flat.
    expect(planHedge(net, 10_000, 0, 100n * P, 10n ** 12n)).toEqual({ side: "short", size: 5_000_000n, value: 500n * USD, heldBy: "btc" });
    expect(planHedge(net, 10_000, 0, 100n * P, 200n * USD)).toEqual({ side: "short", size: 2_000_000n, value: 200n * USD, heldBy: "leverage" });
    expect(planHedge(net, 10_000, 0, 100n * P, 5n * USD)).toEqual({ refused: "your leverage limit leaves no space for it" });
    expect(planHedge(net, 10_000, 9_950, 100n * P, 10n ** 12n)).toEqual({ refused: "it would be under $10" });
    expect(planHedge(net, 10_000, 0, 0n, 10n ** 12n)).toEqual({ refused: "there is no price for it now" });
    expect(planHedge(netOf([]), 10_000, 0, P, 10n ** 12n)).toEqual({ refused: "what you hold already cancels out" });
    // Long in dollars, short against BTC: selling BTC would deepen the second.
    const mixed = netOf([{ side: "long", value: 1_000n * USD, betaBps: 1_000 }, { side: "short", value: 800n * USD, betaBps: 15_000 }]);
    expect(planHedge(mixed, 10_000, 0, 100n * P, 10n ** 12n)).toEqual({ refused: "it would make you move more with BTC, not less" });
    const short = (value: bigint): Holding => ({ side: "short", value, betaBps: 10_000 });
    expect(refusal(net, short(1_001n * USD))).toContain("more than you hold");
    expect(refusal(net, short(501n * USD))).toContain("against BTC");
    expect(refusal(net, short(500n * USD))).toBeNull();
    expect(refusal(net, { ...short(1n), side: "long" })).toContain("add to");
    expect(refusal(net, short(0n))).toContain("nothing");
    expect(refusal(netOf([{ side: "long", value: 0n, betaBps: 0 }]), short(1n))).toContain("cancels");
    expect(refusal(mixed, short(1n))).toContain("move more with BTC");
  });
});

describe("how a market moves with BTC", () => {
  const btc = Array.from({ length: 300 }, (_, i) => bar(i * HOUR, 1_000_000_000 + ((i * 7_919) % 1_000) * 10_000));
  // A market that is BTC with its moves multiplied has that multiple as its beta.
  it("finds the multiple a market was made with", () => {
    fc.assert(
      fc.property(fc.integer({ min: -30, max: 30 }), (tenths) => {
        let at = 1e13;
        const mine = btc.map((c, i) => {
          const was = btc[i - 1];
          if (was !== undefined) at *= 1 + (tenths / 10) * (Number(c.close) / Number(was.close) - 1);
          return bar(c.time, Math.round(at));
        });
        expect(Math.abs((betaOf(mine, btc) ?? NaN) - tenths * 1_000)).toBeLessThanOrEqual(2);
      }),
      { numRuns: runs(60) },
    );
  });
  it("says nothing on too few hours, on gaps, or when BTC stood still", () => {
    expect(betaOf(btc, btc)).toBe(10_000);
    expect(betaOf(btc.slice(0, 201), btc)).toBe(10_000);
    expect(betaOf(btc.slice(0, 200), btc)).toBeNull();
    expect(betaOf(btc.filter((_, i) => i % 2 === 0), btc)).toBeNull();
    expect(betaOf(btc, btc.map((c) => bar(c.time, 5_000)))).toBeNull();
  });
  it("is held inside ten times BTC", () => {
    const wild = btc.map((c, i) => bar(c.time, i % 2 === 0 ? 1_000 : 900_000_000));
    const calm = btc.map((c, i) => bar(c.time, 1_000_000_000 + (i % 2) * 10_000));
    expect(betaOf(wild, calm)).toBe(100_000 * Math.sign(betaOf(wild, calm) ?? 0));
  });
});

const rules: ProgramRules = { id: "x", name: "X", accountSize: 5_000n * USD, fee: 0n, dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 800, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 8_000 };
const policy: Policy = { daily_stop_bps: 200, drawdown_stop_bps: 500, risk_per_trade_bps: 50, max_leverage_x100: 300, max_trades_per_day: 5, max_losses_in_row: 3, daily_profit_cap_bps: null };
const account = (over: Partial<AccountView> = {}): AccountView => ({ starting: 5_000n * USD, startOfDay: 5_000n * USD, balance: 5_000n * USD, equity: 5_000n * USD, status: "active", dailyLocked: false, positions: [], ...over });

describe("the limits a hedge shares", () => {
  // MN-HG-3: at the largest value and loss allowed, no run's part passes its own space or room.
  it("leaves every covered run inside its own leverage and stops (MN-HG-3)", () => {
    fc.assert(
      fc.property(fc.array(cover, { minLength: 1, maxLength: 5 }), (covers) => {
        const shares = sharesOf(covers);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(10_000);
        const most = limitsOf(covers);
        covers.forEach((c, i) => {
          const part = (v: bigint): bigint => (v * BigInt(shares[i] ?? 0)) / 10_000n;
          if ((shares[i] ?? 0) === 0) return;
          expect(part(most.value)).toBeLessThanOrEqual(c.holdable > c.value ? c.holdable - c.value : 0n);
          expect(part(most.loss)).toBeLessThanOrEqual(c.room > 0n ? c.room : 0n);
        });
      }),
      { numRuns: runs(1_000) },
    );
    expect(limitsOf([])).toEqual({ value: 0n, loss: 0n });
    expect(sharesOf([{ value: 0n }])).toEqual([0]);
    expect(sharesOf([{ value: 1n }, { value: 2n }])).toEqual([3_334, 6_666]);
  });
  it("reads a run's room from the nearer stop", () => {
    // Daily stop 4,900; drawdown stop 4,750.
    expect(coveredOf(7n, account(), rules, policy)).toEqual({ value: 7n, equity: 5_000n * USD, room: 100n * USD, holdable: 15_000n * USD });
    expect(coveredOf(7n, account({ startOfDay: 4_800n * USD, equity: 4_800n * USD }), rules, policy).room).toBe(50n * USD);
  });
  // MN-HG-3: whatever its hedges did, a run is never held to looser limits than its own.
  it("only ever tightens a run (MN-HG-3)", () => {
    const carried = fc.record({ shareBps: fc.integer({ min: 0, max: 10_000 }), pnl: big(10n ** 12n, -(10n ** 12n)), value: big(10n ** 13n), before: fc.boolean() });
    fc.assert(
      fc.property(fc.array(carried, { maxLength: 4 }), big(10n ** 13n), (hedges, equity) => {
        const was = account({ equity });
        const now = carrying(was, policy, hedges);
        const [a, b] = [coveredOf(0n, was, rules, policy), coveredOf(0n, now.account, rules, now.policy)];
        // Worked out the plain way: its own part of every loss, on the day's stop and on the final one.
        const lost = (some: typeof hedges): bigint => some.reduce((s, h) => s + (h.pnl < 0n ? (-h.pnl * BigInt(h.shareBps) + 9_999n) / 10_000n : 0n), 0n);
        expect(was.equity - now.account.equity).toBe(lost(hedges));
        expect(was.startOfDay - now.account.startOfDay).toBe(lost(hedges.filter((h) => h.before)));
        expect(now.account.balance - now.account.startOfDay).toBe(was.balance - was.startOfDay);
        expect(now.policy.max_leverage_x100).toBeLessThanOrEqual(policy.max_leverage_x100);
        if (now.account.equity > 0n) expect(b.holdable).toBeLessThanOrEqual(a.holdable);
        const held = hedges.reduce((s, h) => s + (h.value * BigInt(h.shareBps)) / 10_000n, 0n);
        if (now.account.equity > 0n && now.policy.max_leverage_x100 > 0) expect(b.holdable + held).toBeLessThanOrEqual((now.account.equity * 300n) / 100n);
      }),
      { numRuns: runs(1_000) },
    );
    expect(carrying(account(), policy, [])).toEqual({ account: account(), policy });
  });
});

describe("what a hedge costs", () => {
  it("pays or is paid funding by its side", () => {
    // 0.01% per eight hours on $1,000, for a day: 30 cents.
    expect(fundingFor("long", 1_000n * USD, 1_000_000n, 24 * HOUR)).toBe(300_000n);
    expect(fundingFor("short", 1_000n * USD, 1_000_000n, 24 * HOUR)).toBe(-300_000n);
  });
  // MN-HG-4: at an unmoved price a hedge has cost its fees and funding, never less.
  it("counts every cost, and catches up on funding it could not read (MN-HG-4)", () => {
    fc.assert(
      fc.property(side, big(10n ** 12n, 1_000_000n), big(10n ** 11n, 100_000n), fc.integer({ min: 0, max: 10 ** 7 }), fc.integer({ min: 0, max: 30 * 24 * HOUR }), (way, size, mark, rate, ms) => {
        const h = openHedge(way, size, mark, 1n, 1_000);
        const blind = accrue(h, mark, null, 1_000 + ms);
        expect(blind).toEqual(h);
        const paid = accrue(blind, mark, BigInt(rate), 1_000 + ms * 2);
        expect(paid.funding).toBe(fundingFor(way, notional(size, mark), BigInt(rate), ms * 2));
        expect(hedgePnl(h, mark)).toBeLessThanOrEqual(0n);
        expect(closeHedge(paid, mark).pnl).toBeLessThanOrEqual(-paid.funding);
      }),
      { numRuns: runs(500) },
    );
  });
  it("opens and closes at the worse price, with both fees, and ends at its limit", () => {
    const h = openHedge("short", 10n * 1_000_000n, 100n * P, 50n * USD, 0);
    expect(h.entry).toBeLessThan(100n * P);
    expect(accrue(h, 100n * P, 1n, 0)).toBe(h);
    const flat = closeHedge(h, 100n * P);
    expect(flat.exit).toBeGreaterThan(100n * P);
    expect(closeHedge(h, 90n * P).pnl).toBeGreaterThan(98n * USD);
    expect(closeHedge(openHedge("long", 10n * 1_000_000n, 100n * P, 1n, 0), 90n * P).pnl).toBeLessThan(-100n * USD);
    expect([atLimit(h, 104n * P), atLimit(h, 105n * P)]).toEqual([false, true]);
    expect(atLimit({ ...h, lossLimit: -flat.pnl }, 100n * P)).toBe(true);
    expect(atLimit({ ...h, lossLimit: -flat.pnl + 1n }, 100n * P)).toBe(false);
  });
});

describe("worked by hand", () => {
  it("takes the opening fee and the funding off, for each side", () => {
    const h = { side: "long" as const, size: 1_000_000n, entry: 100n * P, feeOpen: 3n * USD, funding: 2n * USD, fundedAt: 0, lossLimit: 50n * USD };
    expect(hedgePnl(h, 110n * P)).toBe(5n * USD);
    expect(hedgePnl({ ...h, side: "short" }, 110n * P)).toBe(-15n * USD);
    expect(hedgePnl({ ...h, funding: -2n * USD }, 100n * P)).toBe(-1n * USD);
  });

  // MN-HG-3: runs holding $300 and $100 carry three quarters and one quarter. Space of $750 and $100 for
  // leverage allows 750/0.75 = 1,000 and 100/0.25 = 400; room of $30 and $20 allows 40 and 80.
  it("stops at the first run with no space left, for size and for loss", () => {
    const a: Covered = { value: 300n * USD, equity: 1_000n * USD, room: 30n * USD, holdable: 1_050n * USD };
    const b: Covered = { value: 100n * USD, equity: 1_000n * USD, room: 20n * USD, holdable: 200n * USD };
    expect(limitsOf([a, b])).toEqual({ value: 400n * USD, loss: 40n * USD });
    expect(limitsOf([b, a])).toEqual({ value: 400n * USD, loss: 40n * USD });
    expect(limitsOf([a])).toEqual({ value: 750n * USD, loss: 30n * USD });
    expect(limitsOf([{ ...a, room: -1n, holdable: 0n }])).toEqual({ value: 0n, loss: 0n });
  });

  it("allows exactly flat and exactly $10, and nothing against a book BTC does not move", () => {
    const held = netOf([{ side: "long", value: 10n * USD, betaBps: null }]);
    expect(refusal(held, { side: "short", value: 10n * USD, betaBps: 10_000 })).toBeNull();
    expect(planHedge(held, 10_000, 0, 100n * P, 10n * USD)).toMatchObject({ value: 10n * USD });
    const even = netOf([{ side: "long", value: 300n * USD, betaBps: 10_000 }, { side: "short", value: 100n * USD, betaBps: 30_000 }]);
    expect(even).toMatchObject({ net: 200n * USD, btc: 0n });
    expect(refusal(even, { side: "short", value: USD, betaBps: 10_000 })).toBe("it would make you move more with BTC, not less");
    expect(refusal(even, { side: "short", value: USD, betaBps: -10_000 })).toBe("it would make you move more with BTC, not less");
    expect(refusal(even, { side: "short", value: USD, betaBps: 0 })).toBeNull();
  });

  // Both markets climb steadily, one of them for no reason of BTC's. Only the moves around each average count.
  it("does not take a shared climb for moving together", () => {
    let [x, y] = [1e12, 1e12];
    const [btc, own] = [[bar(0, x)], [bar(0, y)]];
    for (let i = 1; i <= 400; i++) {
      x *= 1 + 0.01 + (i % 2 === 0 ? 0.002 : -0.002);
      y *= 1 + 0.01 + (i % 2 === 0 ? 0.001 : -0.001);
      btc.push(bar(i * HOUR, Math.round(x)));
      own.push(bar(i * HOUR, Math.round(y)));
    }
    expect(betaOf(own, btc)).toBe(5_000);
  });

  it("skips an hour with a price of zero", () => {
    const wave = Array.from({ length: 300 }, (_, i) => bar(i * HOUR, 1_000_000 + (i % 2) * 10_000));
    const hole = wave.map((b, i) => (i === 150 ? bar(b.time, 0) : b));
    expect(betaOf(wave, wave)).toBe(10_000);
    expect(Number.isFinite(betaOf(hole, wave))).toBe(true);
    expect(Number.isFinite(betaOf(wave, hole))).toBe(true);
  });
});
