import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromFixed, notional, PRICE_SCALE, SIZE_SCALE, toFixed } from "../model/fixed.js";
import { headroomBps, runBacktest } from "./backtest.js";
import { brackets, decide, NEW_MEMORY, opened, type StepInput } from "./decide.js";
import { defaultPolicy, feeOn, floorsOf, lossAtStop, MIN_NOTIONAL, policyIssues, sizeEntry, type AccountView, type Policy, type ProgramRules } from "./guardrails.js";
import { openPaper, paperClose, paperEquity, paperOpen, rollDay } from "./paper.js";
import { BAR_MS, closedCandles, EXAMPLE_PLAYBOOK, measure, parsePlaybook, parseRules, type Candle, type PlaybookInput, type RulesPlaybook } from "./playbook.js";

const E8 = PRICE_SCALE;
const USD = 1_000_000n;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = 20_000 * DAY;

const RULES: ProgramRules = { id: "squire", name: "Squire", accountSize: 5_000n * USD, fee: 39n * USD, dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 1_000, minTradingDays: 3, bestDayMaxBps: 5_000, profitSplitBps: 8_000 };
const playbook = (over: Partial<PlaybookInput> = {}): RulesPlaybook => {
  const r = parseRules({ ...EXAMPLE_PLAYBOOK, entry: { any: [{ metric: "price", op: ">", value: 0 }] }, ...over });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.playbook;
};
const flat = (over: Partial<AccountView> = {}): AccountView => ({ starting: 5_000n * USD, startOfDay: 5_000n * USD, balance: 5_000n * USD, equity: 5_000n * USD, status: "active", dailyLocked: false, positions: [], ...over });
const bars = (closes: readonly number[], start = T0): Candle[] =>
  closes.map((v, i) => {
    const p = toFixed(v, E8) ?? 0n;
    return { time: start + i * HOUR, open: p, high: p, low: p, close: p };
  });
/** One market, the playbook's own, unless the step says otherwise. */
type OneMarket = Partial<Omit<StepInput, "markets">> & { closed?: readonly Candle[]; price?: bigint; market?: { maxLeverage: number; tradable: boolean } };
const input = ({ closed = bars([100]), price = closed.at(-1)?.close ?? 0n, market = { maxLeverage: 10, tradable: true }, ...over }: OneMarket = {}): StepInput => ({ playbook: playbook(), rules: RULES, policy: defaultPolicy(RULES), markets: [{ symbol: "SOL", ...market, closed, price }], account: flat(), memory: NEW_MEMORY, now: (closed.at(-1)?.time ?? T0) + HOUR, ...over });
const one = (candles: readonly Candle[]) => [{ symbol: "SOL", maxLeverage: 10, candles }];

const policyArb: fc.Arbitrary<Policy> = fc
  .record({
    daily_stop_bps: fc.integer({ min: 10, max: 270 }),
    drawdown_stop_bps: fc.integer({ min: 10, max: 540 }),
    risk_per_trade_bps: fc.integer({ min: 1, max: 200 }),
    max_leverage_x100: fc.integer({ min: 10, max: 2_500 }),
    max_trades_per_day: fc.integer({ min: 1, max: 50 }),
    max_losses_in_row: fc.integer({ min: 1, max: 20 }),
    daily_profit_cap_bps: fc.integer({ min: 10, max: 500 }),
  })
  .filter((p) => policyIssues(p, RULES).length === 0);

describe("fixed-point numbers", () => {
  it("read a venue's JSON number as its decimal text and round half away from zero", () => {
    expect(toFixed(48274.99999999999, E8)).toBe(4_827_499_999_999n + 1n);
    expect(toFixed(1.0687200000000001, E8)).toBe(106_872_000n);
    expect(toFixed(-0.000000005, E8)).toBe(-1n);
    expect(toFixed(5e-9, E8)).toBe(1n);
    expect(toFixed(4.9e-9, E8)).toBe(0n);
    expect(toFixed(Number.NaN, E8)).toBeNull();
    expect(toFixed(Infinity, E8)).toBeNull();
  });
  // Invariant: a size survives the trip to the venue and back unchanged.
  it("round-trip every size a trade can have", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), (v) => {
        expect(toFixed(fromFixed(v, SIZE_SCALE), SIZE_SCALE)).toBe(v);
      }),
      { numRuns: 1_000 },
    );
  });
});

describe("playbooks", () => {
  it("accept the example, and name the path of what is wrong", () => {
    expect(parsePlaybook(EXAMPLE_PLAYBOOK).ok).toBe(true);
    const bad = (v: unknown): string[] => {
      const r = parsePlaybook(v);
      return r.ok ? [] : r.issues.map((i) => i.path);
    };
    expect(bad({ ...EXAMPLE_PLAYBOOK, exit: { take_profit_pct: 3 } })).toEqual(["exit.stop_loss_pct"]);
    expect(bad({ ...EXAMPLE_PLAYBOOK, exit: { stop_loss_pct: 1.555 } })).toEqual(["exit.stop_loss_pct"]);
    expect(bad({ ...EXAMPLE_PLAYBOOK, entry: { all: [{ metric: "price", op: ">", value: 1, bars: 5 }] } })).toEqual(["entry.all[0].bars"]);
    expect(bad({ ...EXAMPLE_PLAYBOOK, side: "short", exit: { stop_loss_pct: 1, take_profit_pct: 100 } })).toEqual(["exit.take_profit_pct"]);
    expect(bad({ ...EXAMPLE_PLAYBOOK, code: "process.exit()" })).toEqual(["(root)"]);
  });

  it("measure hand-worked values", () => {
    const c = bars([100, 110, 99, 120]);
    const text = (m: Parameters<typeof measure>[0], n: number, i = 3): number | null => {
      const v = measure(m, n, c, i);
      return v === null ? null : Number((v.num * 1_000n) / v.den) / 1_000;
    };
    expect(text("price", 2)).toBe(120);
    expect(text("change_pct", 2)).toBe(9.09);
    expect(text("vs_sma_pct", 3)).toBe(9.422);
    expect(text("rsi", 3)).toBe(73.809);
    expect(text("vs_high_pct", 3)).toBe(9.09);
    expect(text("vs_low_pct", 3)).toBe(21.212);
    expect(text("rsi", 4)).toBeNull();
    expect(text("change_pct", 4)).toBeNull();
    expect(text("vs_sma_pct", 5)).toBeNull();
    expect(measure("rsi", 2, bars([5, 5, 5]), 2)).toEqual({ num: 50n, den: 1n });
  });

  // MN-EX-4: a metric at bar i is the same whatever comes after bar i.
  it("never read a later bar", () => {
    const price = fc.integer({ min: 1, max: 1_000_000 });
    fc.assert(
      fc.property(fc.array(price, { minLength: 1, maxLength: 60 }), fc.array(price, { maxLength: 20 }), fc.constantFrom("price", "change_pct", "rsi", "vs_sma_pct", "vs_high_pct", "vs_low_pct"), fc.integer({ min: 2, max: 40 }), (past, future, metric, n) => {
        const i = past.length - 1;
        expect(measure(metric, n, bars([...past, ...future]), i)).toEqual(measure(metric, n, bars(past), i));
      }),
      { numRuns: 500 },
    );
  });

  it("drop the bar that is still forming", () => {
    const c = bars([1, 2, 3]);
    expect(closedCandles(c, "1h", T0 + 3 * HOUR - 1)).toHaveLength(2);
    expect(closedCandles(c, "1h", T0 + 3 * HOUR)).toHaveLength(3);
  });
});

describe("guardrails", () => {
  // MN-EX-2
  it("start inside every program, and refuse anything looser than 90% of a limit", () => {
    const p = defaultPolicy(RULES);
    expect(p).toMatchObject({ daily_stop_bps: 200, drawdown_stop_bps: 450, daily_profit_cap_bps: 450 });
    expect(policyIssues(p, RULES)).toEqual([]);
    const paths = (over: Partial<Policy>): string[] => policyIssues({ ...p, ...over }, RULES).map((i) => i.path);
    expect(paths({ daily_stop_bps: 270, drawdown_stop_bps: 540, daily_profit_cap_bps: 500 })).toEqual([]);
    expect(paths({ daily_stop_bps: 271 })).toEqual(["daily_stop_bps"]);
    expect(paths({ drawdown_stop_bps: 541 })).toEqual(["drawdown_stop_bps"]);
    expect(paths({ daily_profit_cap_bps: 501 })).toEqual(["daily_profit_cap_bps"]);
    expect(paths({ daily_profit_cap_bps: null })).toEqual(["daily_profit_cap_bps"]);
    expect(paths({ daily_stop_bps: 40, risk_per_trade_bps: 41 })).toEqual(["risk_per_trade_bps"]);
    expect(policyIssues({ ...p, daily_profit_cap_bps: null }, { ...RULES, bestDayMaxBps: null })).toEqual([]);
  });

  // MN-EX-1, over the full range of accounts, policies, prices and stops.
  it("never size an entry whose stop would take equity below the stop floor", () => {
    let accepted = 0;
    fc.assert(
      fc.property(policyArb, fc.bigInt({ min: 4_000n * USD, max: 6_000n * USD }), fc.bigInt({ min: 4_000n * USD, max: 6_000n * USD }), fc.bigInt({ min: 1n, max: 10n ** 14n }), fc.integer({ min: 10, max: 2_000 }), fc.integer({ min: 5, max: 200 }), fc.integer({ min: 1, max: 25 }), (policy, equity, startOfDay, price, stop, risk, maxLeverage) => {
        const a = flat({ equity, balance: equity, startOfDay });
        const p: RulesPlaybook = { ...playbook(), stopBps: stop, riskBps: risk, leverageX100: 2_500 };
        const s = sizeEntry(a, p, RULES, policy, { maxLeverage }, price);
        if (!s.ok) return;
        accepted += 1;
        const f = floorsOf(a, RULES, policy);
        const after = equity - lossAtStop(s.size, price, stop);
        expect(after >= f.daily && after >= f.drawdown).toBe(true);
        expect(f.daily >= f.programDaily && f.drawdown >= f.programDrawdown).toBe(true);
        expect(s.risk * 10_000n <= equity * BigInt(policy.risk_per_trade_bps) + 10_000n).toBe(true);
        // Leverage: never over the policy's cap, nor 95% of the market's.
        expect(s.notional * 100n <= equity * BigInt(Math.min(policy.max_leverage_x100, maxLeverage * 95)) + 100n).toBe(true);
        expect(s.notional >= MIN_NOTIONAL).toBe(true);
      }),
      { numRuns: 5_000 },
    );
    expect(accepted).toBeGreaterThan(500);
  });

  it("size a hand-worked trade, and name what capped it", () => {
    const s = sizeEntry(flat(), { ...playbook(), stopBps: 178 }, RULES, defaultPolicy(RULES), { maxLeverage: 10 }, 100n * E8);
    // 0.5% of $5,000 is $25; over 1.78% + 0.22% that is $1,250 of SOL at $100.
    expect(s).toMatchObject({ ok: true, cappedBy: "risk" });
    if (s.ok) expect(Number(s.size) / 1e6).toBeCloseTo(12.5, 4);
    const lever = sizeEntry(flat(), { ...playbook(), stopBps: 10 }, RULES, defaultPolicy(RULES), { maxLeverage: 1 }, 100n * E8);
    expect(lever).toMatchObject({ ok: true, cappedBy: "leverage" });
    const tight = sizeEntry(flat({ equity: 4_910n * USD, balance: 4_910n * USD }), playbook(), RULES, defaultPolicy(RULES), { maxLeverage: 10 }, 100n * E8);
    expect(tight).toMatchObject({ ok: true, cappedBy: "room" });
    expect(sizeEntry(flat({ equity: 4_900n * USD }), playbook(), RULES, defaultPolicy(RULES), { maxLeverage: 10 }, 100n * E8)).toMatchObject({ ok: false });
  });

  it("charges 3.5 bps a side, rounded to the micro-dollar", () => {
    expect(feeOn(1_000n * USD)).toBe(350_000n);
    expect(feeOn(100_000n)).toBe(35n);
    expect(feeOn(0n)).toBe(0n);
  });
  it("refuses to size without a price, or with only rounding dust above the stop floor", () => {
    const at = (equity: bigint, price: bigint) => sizeEntry(flat({ equity, balance: equity }), playbook(), RULES, defaultPolicy(RULES), { maxLeverage: 10 }, price);
    expect(at(5_000n * USD, 0n)).toEqual({ ok: false, reason: "no price" });
    expect(at(4_900n * USD + 2n, 100n * E8)).toEqual({ ok: false, reason: "no room left above the stop floor" });
    expect(at(4_900n * USD + 1_000n, 100n * E8)).toEqual({ ok: false, reason: "the size the guardrails allow is under $10" });
  });
});

describe("decide", () => {
  const own = (over: Partial<AccountView> = {}, mark = 100): OneMarket => {
    const entry = 100n * E8;
    const m = toFixed(mark, E8) ?? 0n;
    const equity = 5_000n * USD + notional(10n * SIZE_SCALE, m) - notional(10n * SIZE_SCALE, entry);
    return {
      price: m,
      account: flat({ equity, positions: [{ symbol: "SOL", side: "long", size: 10n * SIZE_SCALE, entry, mark: m }], ...over }),
      memory: opened(NEW_MEMORY, playbook(), { size: 10n * SIZE_SCALE, entry }, T0, 5_000n * USD, T0),
    };
  };
  const kind = (over: OneMarket): string => {
    const a = decide(input(over)).action;
    return a.kind === "close" ? `close:${a.reason}` : a.kind === "halt" ? `halt:${a.outcome}` : a.kind;
  };

  it("opens on a matching bar with a stop below and a target above, once per bar", () => {
    const s = decide(input());
    expect(s.action).toMatchObject({ kind: "open", side: "long", stop: 9_850_000_000n, take: 10_300_000_000n });
    expect(kind({ memory: s.memory })).toBe("hold");
    const short = decide(input({ playbook: playbook({ side: "short" }) }));
    expect(short.action).toMatchObject({ kind: "open", side: "short", stop: 10_150_000_000n, take: 9_700_000_000n });
  });

  it("closes on stop, target, time and rule, and holds otherwise", () => {
    expect(kind(own({}, 99))).toBe("hold");
    expect(kind(own({}, 98.5))).toBe("close:stop_loss");
    expect(kind(own({}, 103))).toBe("close:take_profit");
    expect(kind({ ...own(), closed: bars(Array.from({ length: 25 }, () => 100)) })).toBe("close:max_hold");
    expect(kind({ ...own(), closed: bars(Array.from({ length: 24 }, () => 100)) })).toBe("hold");
    const rule = playbook({ exit: { stop_loss_pct: 1.5, any: [{ metric: "price", op: ">", value: 1 }] } });
    expect(kind({ ...own(), playbook: rule, closed: bars([100, 100]) })).toBe("close:signal");
    // The entry bar itself never closes the trade.
    expect(kind({ ...own(), playbook: rule })).toBe("hold");
  });

  it("closes a short on the mirrored stop and target", () => {
    const p = playbook({ side: "short" });
    const at = (mark: number): string => {
      const m = toFixed(mark, E8) ?? 0n;
      return kind({ playbook: p, price: m, account: flat({ positions: [{ symbol: "SOL", side: "short", size: SIZE_SCALE, entry: 100n * E8, mark: m }] }), memory: opened(NEW_MEMORY, p, { size: SIZE_SCALE, entry: 100n * E8 }, T0, 5_000n * USD, T0) });
    };
    expect([at(101.4), at(101.5), at(97.1), at(97)]).toEqual(["hold", "close:stop_loss", "hold", "close:take_profit"]);
  });

  it("stops the day at the daily floor and halts at the drawdown floor", () => {
    expect(kind(own({ equity: 4_900n * USD }))).toBe("close:daily_stop");
    expect(kind(own({ equity: 4_900n * USD + 1n }))).toBe("hold");
    expect(kind(own({ equity: 4_775n * USD }))).toBe("close:drawdown_stop");
    const paused = decide(input({ account: flat({ equity: 4_900n * USD, balance: 4_900n * USD }) }));
    expect(paused.paused).toMatch(/today's stop/);
    // Paused all day even if equity recovers, and told only once; open again the next day.
    const later = decide(input({ memory: paused.memory }));
    expect([later.action.kind, later.paused]).toEqual(["hold", null]);
    const next = bars([100], T0 + DAY);
    expect(kind({ memory: paused.memory, closed: next })).toBe("open");
    expect(kind({ account: flat({ equity: 4_775n * USD, balance: 4_775n * USD, startOfDay: 4_800n * USD }) })).toBe("halt:stopped");
    expect(kind({ account: flat({ dailyLocked: true }) })).toBe("hold");
  });

  it("banks the target, and halts once it is banked", () => {
    expect(kind(own({ equity: 5_510n * USD }))).toBe("close:target");
    expect(kind(own({ equity: 5_500n * USD }))).toBe("hold");
    const done = decide(input({ account: flat({ balance: 5_500n * USD, equity: 5_500n * USD }) }));
    expect(done.action).toMatchObject({ kind: "halt", outcome: "passed" });
    expect(done.action.why).toContain("3 more trading days");
    expect(kind({ account: flat({ status: "breached" }) })).toBe("halt:breached");
    expect(kind({ account: flat({ status: "passed" }) })).toBe("halt:passed");
  });

  // MN-EX-9
  it("halts without touching a position it did not open", () => {
    const pos = { symbol: "BTC", side: "long", size: 1n, entry: 1n, mark: 1n } as const;
    expect(kind({ account: flat({ positions: [pos] }) })).toBe("halt:stopped");
    expect(kind({ account: flat({ positions: [{ ...pos, symbol: "SOL" }] }) })).toBe("halt:stopped");
    const mine = own();
    expect(kind({ ...mine, account: flat({ positions: [{ ...pos, symbol: "SOL", side: "short" }] }) })).toBe("halt:stopped");
  });

  it("does not open when paused, capped, cooling down, stale or shut", () => {
    const m = { ...NEW_MEMORY, day: T0 / DAY };
    expect(kind({ memory: { ...m, tradesToday: 6 } })).toBe("hold");
    expect(kind({ memory: { ...m, tradesToday: 5 } })).toBe("open");
    expect(kind({ memory: { ...m, lossesInRow: 3 } })).toBe("hold");
    expect(kind({ memory: { ...m, lossesInRow: 2 } })).toBe("open");
    expect(kind({ memory: { ...m, waitUntil: T0 + 1 } })).toBe("hold");
    expect(kind({ market: { maxLeverage: 10, tradable: false } })).toBe("hold");
    expect(kind({ now: T0 + HOUR * 4 })).toBe("open");
    expect(kind({ now: T0 + HOUR * 4 + 1 })).toBe("hold");
    expect(kind({ closed: [], price: 100n * E8, now: T0 })).toBe("hold");
    expect(kind({ account: flat({ balance: 5_225n * USD, equity: 5_225n * USD }) })).toBe("hold");
    expect(kind({ account: flat({ balance: 5_224n * USD, equity: 5_224n * USD }) })).toBe("open");
  });

  it("books a trade the venue closed: its result, the streak and the cooldown", () => {
    const m = opened(NEW_MEMORY, playbook(), { size: SIZE_SCALE, entry: 100n * E8 }, T0, 5_000n * USD, T0);
    const lost = decide(input({ memory: m, account: flat({ balance: 4_990n * USD, equity: 4_990n * USD }) }));
    expect(lost.ended).toEqual({ pnl: -10n * USD });
    expect(lost.memory).toMatchObject({ open: null, lossesInRow: 1, waitUntil: T0 + 2 * HOUR, tradesToday: 1 });
    expect(lost.action.kind).toBe("hold");
    // Decided before midnight, filled after it: the trade counts on the new day.
    expect(opened({ ...NEW_MEMORY, day: T0 / DAY - 1, tradesToday: 6 }, playbook(), { size: 1n, entry: 1n }, T0, 0n, T0)).toMatchObject({ day: T0 / DAY, tradesToday: 1 });
    const won = decide(input({ memory: { ...m, lossesInRow: 2 }, account: flat({ balance: 5_010n * USD, equity: 5_010n * USD }) }));
    expect([won.ended?.pnl, won.memory.lossesInRow]).toEqual([10n * USD, 0]);
  });
});

describe("paper broker", () => {
  // Reference model: balance is starting plus every trade's own result, worked out separately.
  it("keeps balance equal to the sum of its trades, and never holds two positions", () => {
    const op = fc.record({ open: fc.boolean(), long: fc.boolean(), size: fc.bigInt({ min: 1n, max: 10n ** 9n }), price: fc.bigInt({ min: 10n ** 4n, max: 10n ** 13n }), wait: fc.integer({ min: 0, max: 2 * DAY }) });
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        let a = openPaper(5_000n * USD, T0);
        let now = T0;
        let sum = 0n;
        let entryFee = 0n;
        let entry = 0n;
        for (const o of ops) {
          now += o.wait;
          a = rollDay(a, now);
          const before = a;
          if (o.open) {
            const r = paperOpen(a, { symbol: "SOL", side: o.long ? "long" : "short", size: o.size }, o.price, now);
            expect(r === null).toBe(before.position !== null);
            if (r === null) continue;
            // The fill is never better than the price asked for.
            expect(o.long ? r.fill.price >= o.price : r.fill.price <= o.price).toBe(true);
            entryFee = r.fill.fee;
            entry = r.fill.price;
            a = r.account;
          } else {
            const r = paperClose(a, o.price, now);
            expect(r === null).toBe(before.position === null);
            if (r === null) continue;
            // Worked out from the prices and fees alone, not from what the broker says it made.
            const p = before.position;
            const move = notional(p?.size ?? 0n, r.fill.price) - notional(p?.size ?? 0n, entry);
            const own = (p?.side === "long" ? move : -move) - entryFee - r.fill.fee;
            expect(r.fill.pnl).toBe(own);
            sum += own;
            entryFee = 0n;
            a = r.account;
          }
          expect(a.balance).toBe(5_000n * USD + sum - entryFee);
          expect(a.days.reduce((t, d) => t + d.pnl, 0n)).toBe(a.balance - a.starting);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("backtest", () => {
  const policy = defaultPolicy(RULES);

  // Prices that move less than the stop between bars, so no gap jumps the stop.
  const walk = fc.array(fc.integer({ min: -90, max: 90 }), { minLength: 100, maxLength: 300, size: "max" }).map((moves) => {
    let p = 10_000_000n * 10_000n;
    return moves.map((m, i): Candle => {
      const open = p;
      const close = (p * BigInt(10_000 + m)) / 10_000n;
      p = close;
      return { time: T0 + i * HOUR, open, close, high: open > close ? open : close, low: open < close ? open : close };
    });
  });

  it("never breaches the program on any path without gaps, whichever side it trades", () => {
    let traded = 0;
    fc.assert(
      fc.property(walk, policyArb, fc.constantFrom("long", "short"), (candles, pol, side) => {
        const r = runBacktest({ playbook: playbook({ side }), rules: RULES, policy: pol, markets: one(candles) });
        traded += r.trades.length;
        expect(r.verdict).not.toBe("breached");
        expect(r.worstDrawdownBps).toBeLessThan(RULES.maxDrawdownBps);
        expect(r.worstDayBps).toBeLessThan(RULES.dailyLossBps);
        expect(r.trades.reduce((s, t) => s + t.pnl, 0n)).toBe(r.netPnl);
        expect(r.finalEquity).toBe(RULES.accountSize + r.netPnl);
      }),
      { numRuns: 400 },
    );
    expect(traded).toBeGreaterThan(1_000);
  });

  it("gives the same result for the same input, and no trade changes when later bars are added", () => {
    fc.assert(
      fc.property(walk, fc.integer({ min: 2, max: 299 }), (candles, cut) => {
        const run = (c: readonly Candle[]) => runBacktest({ playbook: playbook(), rules: RULES, policy, markets: one(c) });
        const full = run(candles);
        expect(run(candles)).toEqual(full);
        const part = run(candles.slice(0, cut)).trades.filter((t) => t.reason !== "requested");
        expect(full.trades.slice(0, part.length)).toEqual(part);
      }),
      { numRuns: 200 },
    );
  });

  it("shows a breach when price jumps far past the stop", () => {
    const c = bars([100, 100, 40, 40]).map((b, i) => (i === 2 ? { ...b, open: 40n * E8 } : b));
    const r = runBacktest({ playbook: playbook({ exit: { stop_loss_pct: 0.3 } }), rules: RULES, policy, markets: one(c) });
    expect(r.verdict).toBe("breached");
    expect(headroomBps(r, RULES)).toEqual({ daily: 0, drawdown: 0 });
  });

  it("passes only with the target, enough days and no single day over the best-day share", () => {
    const steady = bars(Array.from({ length: 24 * 40 }, (_, i) => 100 * 1.002 ** i));
    const r = runBacktest({ playbook: playbook({ risk: { risk_per_trade_pct: 0.5, max_leverage: 3 } }), rules: RULES, policy, markets: one(steady) });
    expect(r.verdict).toBe("passed");
    expect(r.tradingDays).toBeGreaterThanOrEqual(3);
    expect(r.bestDayShareBps).toBeLessThanOrEqual(5_000);
    expect(r.wins).toBe(r.trades.length);
    const none = runBacktest({ playbook: playbook({ entry: { all: [{ metric: "price", op: "<", value: 0 }] } }), rules: RULES, policy, markets: one(steady) });
    expect([none.verdict, none.netPnl, none.curve.length <= 241]).toEqual(["no_trades", 0n, true]);
  });

  it("fills an order at the next open, and the stop before the target inside one bar", () => {
    const c = bars([100, 100, 100]);
    const wide = c.map((b, i) => (i === 1 ? { ...b, high: 110n * E8, low: 90n * E8 } : b));
    const r = runBacktest({ playbook: playbook(), rules: RULES, policy, markets: one(wide) });
    expect(r.trades[0]).toMatchObject({ openedAt: T0 + HOUR, reason: "stop_loss", entry: 10_005_000_000n });
    expect(r.trades[0]?.exit).toBe((brackets(playbook(), 10_005_000_000n).stop * 9_995n + 5_000n) / 10_000n);
    expect(paperEquity(openPaper(1n, 0), 5n)).toBe(1n);
    expect(BAR_MS["1h"]).toBe(HOUR);
  });
});
