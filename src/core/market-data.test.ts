import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import type { AccountView, Candle, ProgramRules } from "../model/venue.js";
import { GarudaCandles } from "../model/venue.js";
import { measured, runBacktest, unknownVolume, type Market } from "./backtest.js";
import { askFacts, type BookView } from "./book.js";
import { decodeCandles, encodeCandles, encodeVolumes, withVolumes } from "./candle-codec.js";
import { decide, NEW_MEMORY, type MarketView, type StepInput } from "./decide.js";
import { defaultPolicy, type Policy } from "./guardrails.js";
import { awaited, marketsOf, parseFile, tapeFor, untested, usesOf, type ScriptPlaybook } from "./playbook.js";
import { readScript } from "./script/script.js";
import { indexAt } from "./script/tape.js";

// SPEC.md "Wider strategy language": volume, other markets and live facts.

const HOUR = 3_600_000;
const T0 = 20_000 * 86_400_000;
const USD = 1_000_000n;
const RULES: ProgramRules = { id: "phoenix", name: "Phoenix", accountSize: 5_000n * USD, fee: 0n, dailyLossBps: 1_000, maxDrawdownBps: 3_000, profitTargetBps: 1_000_000, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 10_000 };
const POLICY: Policy = { ...defaultPolicy(RULES), max_trades_per_day: 50, max_losses_in_row: 20, daily_profit_cap_bps: null };
const FLAT: AccountView = { starting: 5_000n * USD, startOfDay: 5_000n * USD, balance: 5_000n * USD, equity: 5_000n * USD, status: "active", dailyLocked: false, positions: [] };

const source = (body: string, top = ""): string => `name = "V"\nuniverse = ["SOL"]\ntimeframe = "1h"\ncooldown = 0\nrisk_per_trade = 0.1\n${top}\n\ndef on_bar():\n${body.split("\n").map((l) => `    ${l}`).join("\n")}\n`;
const strategy = (body: string, top = ""): ScriptPlaybook => {
  const r = parseFile({ source: source(body, top) });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.playbook;
};
const issue = (body: string): string => {
  const r = readScript(source(body));
  return r.ok ? "accepted" : r.issue.message;
};
const e8 = (v: number): bigint => BigInt(Math.round(v * 1e8));
const candle = (time: number, close: number, volume?: number): Candle => ({ time, open: e8(close), high: e8(close * 1.01), low: e8(close * 0.99), close: e8(close), ...(volume === undefined ? {} : { volume: e8(volume) }) });
const rising = (n: number, volume?: number): Candle[] => Array.from({ length: n }, (_, i) => candle(T0 + i * HOUR, 100 + i, volume));
const market = (symbol: string, candles: readonly Candle[]): Market => ({ symbol, maxLeverage: 20, candles });
const test = (p: ScriptPlaybook, markets: readonly Market[]) => runBacktest({ playbook: p, rules: RULES, policy: POLICY, markets });
/** What a line is on every bar, as the file's first plot shows it. */
const line = (expr: string, candles: readonly Candle[], others: readonly Market[] = []): (number | null)[] => {
  const p = strategy("go_long(stop=1)", `x = ${expr}\nplot(x)`);
  return [...(p.script.look(tapeFor(p, candles, new Map(others.map((m) => [m.symbol, m.candles]))), 0, candles.length - 1, "SOL").plots[0]?.values ?? [])];
};

const anyVolume = fc.bigInt({ min: 0n, max: 10n ** 24n });
const anyBar = fc.record({ open: fc.double({ min: 0.001, max: 1e6, noNaN: true }), up: fc.double({ min: 0, max: 0.2, noNaN: true }), down: fc.double({ min: 0, max: 0.2, noNaN: true }), at: fc.double({ min: 0, max: 1, noNaN: true }), volume: fc.double({ min: 0, max: 1e9, noNaN: true }) });
const barsOf = (rows: readonly { open: number; up: number; down: number; at: number; volume: number }[]): Candle[] =>
  rows.map((r, i) => {
    const [high, low] = [r.open * (1 + r.up), r.open * (1 - r.down)];
    return { time: T0 + i * HOUR, open: e8(r.open), high: e8(high), low: e8(low), close: e8(low + (high - low) * r.at), volume: e8(r.volume) };
  });
const n8 = (v: bigint | undefined): number => Number(v ?? 0n) / 1e8;

describe("volume from the venues", () => {
  const read = (over: object): Candle | undefined => GarudaCandles.parse({ candles: [{ time: T0, open: 100, high: 101, low: 99, close: 100, ...over }] })[0];
  it("keeps what traded, and says nothing when it is not known", () => {
    expect(read({ volume: 12.5 })?.volume).toBe(1_250_000_000n);
    // A bar that moved on a volume of 0 came from before the market was listed.
    for (const v of [{ volume: 0 }, {}, { volume: null }, { volume: "many" }, { volume: -1 }]) expect(read(v)).not.toHaveProperty("volume");
    expect(read({ high: 100, low: 100, volume: 0 })?.volume).toBe(0n);
    expect(read({ volume: "many" })?.close).toBe(10_000_000_000n);
  });
  // Invariant: volumes come back exactly, unknown ones as unknown, and the prices beside them are untouched.
  it("is stored beside a page and comes back exactly", () => {
    fc.assert(
      fc.property(fc.array(fc.option(anyVolume, { nil: undefined }), { maxLength: 40 }), (all) => {
        const page = all.map((v, i): Candle => ({ ...candle(T0 + i * HOUR, 100 + i), ...(v === undefined ? {} : { volume: v }) }));
        const bare = decodeCandles(encodeCandles(page, HOUR), T0, HOUR);
        expect(withVolumes(bare, encodeVolumes(page))).toEqual(page);
        expect(withVolumes(bare, null)).toEqual(bare);
        expect(bare.every((c) => c.volume === undefined)).toBe(true);
      }),
      { numRuns: runs(500) },
    );
    expect(() => withVolumes(rising(3), "1;2")).toThrow(/damaged/);
    expect(() => withVolumes(rising(2), "1;x!")).toThrow(/damaged/);
  });
});

describe("volume in a file", () => {
  it("marks a file that reads it, however it does", () => {
    for (const body of ["if volume > 5:\n    go_long(stop=1)", "if close > vwap(3):\n    go_long(stop=1)", "if money_flow(3) > 60:\n    go_long(stop=1)", 'if market("BTC", volume) > 5:\n    go_long(stop=1)']) expect(usesOf(strategy(body)).volume).toBe(true);
    expect(usesOf(strategy("if v > 5:\n    go_long(stop=1)", "v = sma(volume, 3)")).volume).toBe(true);
    expect(usesOf(strategy("if close > 5:\n    go_long(stop=1)")).volume).toBe(false);
    // A file from before keeps its own word.
    const own = strategy("if volume > 5:\n    go_long(stop=1)", "volume = sma(close, 3)");
    expect(usesOf(own).volume).toBe(false);
    expect(test(own, [market("SOL", rising(10))]).trades.length).toBeGreaterThan(0);
  });
  it("counts money flow as worked out by hand", () => {
    // Typical prices 100, 110, 99, 99 with 1, 2, 3, 4 traded: 220 on the way up, 297 on the way down, and the flat bar left out.
    const bars = [[100, 1], [110, 2], [99, 3], [99, 4]].map(([p, v], i): Candle => ({ time: T0 + i * HOUR, open: e8(p ?? 0), high: e8(p ?? 0), low: e8(p ?? 0), close: e8(p ?? 0), volume: e8(v ?? 0) }));
    expect(line("money_flow(3)", bars)[3]).toBeCloseTo((100 * 220) / 517, 9);
    expect(line("vwap(4)", bars)[3]).toBeCloseTo((100 + 220 + 297 + 396) / 10, 9);
  });
  // Reference model: both studies written the long way from their definitions.
  it("works out vwap and money flow as they are defined", () => {
    fc.assert(
      fc.property(fc.array(anyBar, { minLength: 1, maxLength: 25 }), fc.integer({ min: 1, max: 12 }), (rows, n) => {
        const candles = barsOf(rows);
        const typical = candles.map((c) => (n8(c.high) + n8(c.low) + n8(c.close)) / 3);
        const [vwap, flow] = [line(`vwap(${String(n)})`, candles), line(`money_flow(${String(n)})`, candles)];
        for (const i of candles.keys()) {
          const span = candles.map((c, k) => ({ k, v: n8(c.volume), p: typical[k] ?? NaN, before: typical[k - 1] })).filter((x) => x.k > i - n && x.k <= i);
          const traded = span.reduce((s, x) => s + x.v, 0);
          if (i < n - 1 || traded === 0) expect(vwap[i]).toBeNull();
          else expect(Math.abs((vwap[i] ?? NaN) / (span.reduce((s, x) => s + x.v * x.p, 0) / traded) - 1)).toBeLessThan(1e-9);
          if (i < n) expect(flow[i]).toBeNull();
          else {
            const money = (rose: boolean): number => span.filter((x) => (rose ? x.p > (x.before ?? NaN) : x.p < (x.before ?? NaN))).reduce((s, x) => s + x.v * x.p, 0);
            const all = money(true) + money(false);
            expect(Math.abs((flow[i] ?? NaN) - (all === 0 ? 50 : (100 * money(true)) / all))).toBeLessThan(1e-6);
          }
        }
      }),
      { numRuns: runs(300) },
    );
    expect(line("volume", rising(2, 7))).toEqual([7, 7]);
  });
  // MN-WL-1. Invariant: whatever bars lack a volume, a test of a file that reads it refuses them, and
  // `measured` leaves a run of bars that all have one and ends where the market does.
  it("MN-WL-1: is never tested over bars that have none", () => {
    const p = strategy("if volume > 0:\n    go_long(stop=1)");
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 30 }), (known) => {
        const m = market("SOL", known.map((k, i) => candle(T0 + i * HOUR, 100 + i, k ? 5 : undefined)));
        const all = known.every(Boolean);
        expect(unknownVolume([m])).toEqual(all ? null : { symbol: "SOL", time: T0 + known.indexOf(false) * HOUR });
        if (all) expect(() => test(p, [m])).not.toThrow();
        else expect(() => test(p, [m])).toThrow(/no volume is known for SOL at/);
        const { market: kept, from } = measured(m);
        expect(kept.candles).toEqual(m.candles.slice(known.lastIndexOf(false) + 1));
        expect(from === null).toBe(all);
        if (kept.candles.length > 0) expect(from ?? T0).toBe(kept.candles[0]?.time);
        expect(() => test(p, [kept])).not.toThrow();
      }),
      { numRuns: runs(300) },
    );
    // A market it only reads counts too.
    const both = strategy('if market("BTC", volume) > 0:\n    go_long(stop=1)');
    expect(() => test(both, [market("SOL", rising(5, 1)), market("BTC", rising(5))])).toThrow(/BTC/);
    expect(() => test(strategy("go_long(stop=1)"), [market("SOL", rising(5))])).not.toThrow();
  });
});

describe("another market", () => {
  it("is named by a file, and read beside its own", () => {
    const p = strategy('if market("BTC", close) > market("SOL", close) or market("BTC", ema(close, 5)) > 1:\n    go_long(stop=1)');
    expect([p.script.markets, marketsOf(p)]).toEqual([["BTC", "SOL"], ["SOL", "BTC"]]);
    expect(issue('if market("btc", close) > 1:\n    go_long(stop=1)')).toMatch(/in capitals/);
    expect(issue('if market(close, close) > 1:\n    go_long(stop=1)')).toMatch(/in capitals/);
    expect(issue('if market("BTC") > 1:\n    go_long(stop=1)')).toMatch(/a market and a line/);
    expect(issue('if market("BTC", market("ETH", close)) > 1:\n    go_long(stop=1)')).toMatch(/cannot be inside another/);
    const many = (n: number): string => `if ${Array.from({ length: n }, (_, i) => `market("M${String(i)}", close) > 1`).join(" and ")}:\n    go_long(stop=1)`;
    expect(issue(many(4))).toBe("accepted");
    expect(issue(many(5))).toMatch(/at most 4 other markets/);
  });
  it("finds a bar by when it opened", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 60 }), { maxLength: 30 }), fc.integer({ min: -2, max: 62 }), (hours, h) => {
        const list = [...hours].sort((a, b) => a - b).map((x) => ({ time: x }));
        expect(indexAt(list, h)).toBe(list.findIndex((c) => c.time === h));
      }),
    );
  });
  // MN-WL-3. Reference model: the value is worked out from only those bars of the other market that had
  // closed when this one did, and there is none unless its bar for this very hour is among them.
  it("MN-WL-3: is read only at bars that had closed", () => {
    let seen = 0;
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 24 }), fc.array(fc.double({ min: 1, max: 1e6, noNaN: true }), { minLength: 24, maxLength: 24 }), fc.integer({ min: 1, max: 5 }), (there, prices, n) => {
        const own = rising(24);
        const btc = there.flatMap((yes, i) => (yes ? [candle(T0 + i * HOUR, prices[i] ?? 1)] : []));
        const got = line(`market("BTC", sma(close, ${String(n)}))`, own, [market("BTC", btc)]);
        for (const [i, c] of own.entries()) {
          const closed = btc.filter((b) => b.time + HOUR <= c.time + HOUR);
          if (i < n - 1) continue;
          if (closed.at(-1)?.time !== c.time || closed.length < n) expect(got[i]).toBeNull();
          else {
            seen += 1;
            expect(Math.abs((got[i] ?? NaN) / (closed.slice(-n).reduce((s, b) => s + n8(b.close), 0) / n) - 1)).toBeLessThan(1e-9);
          }
        }
      }),
      { numRuns: runs(400) },
    );
    expect(seen).toBeGreaterThan(0);
    // A study whose arithmetic would hide a missing bar as a 0 has no value there either.
    expect(line('market("BTC", adx(2))', rising(8), [market("BTC", rising(8).slice(4))])[5]).toBeNull();
    expect(line('market("BTC", close)', rising(2))).toEqual([null, null]);
  });
  // Invariant: rewriting the other market's future changes no trade that was over before it.
  it("MN-WL-3: a test's past does not change with the other market's future", () => {
    const p = strategy('if position.open:\n    if market("BTC", change(close, 1)) < 0:\n        go_flat()\n    return\nif market("BTC", change(close, 1)) > 0:\n    go_long(stop=5)');
    let traded = 0;
    fc.assert(
      fc.property(fc.array(fc.double({ min: 50, max: 150, noNaN: true }), { minLength: 40, maxLength: 40 }), fc.array(fc.double({ min: 50, max: 150, noNaN: true }), { minLength: 40, maxLength: 40 }), fc.integer({ min: 1, max: 39 }), (a, b, k) => {
        const own = rising(40);
        const btc = (after: readonly number[]): Market => market("BTC", a.map((v, i) => candle(T0 + i * HOUR, i < k ? v : (after[i] ?? v))));
        // A bar decides at its close, so trades that closed before bar k opened knew nothing of it.
        const past = (m: Market) => test(p, [market("SOL", own), m]).trades.filter((t) => t.closedAt < T0 + k * HOUR && t.reason !== "requested");
        const [x, y] = [past(btc(a)), past(btc(b))];
        traded += x.length;
        expect(y).toEqual(x);
      }),
      { numRuns: runs(200) },
    );
    expect(traded).toBeGreaterThan(0);
  });
  const p = strategy('if market("BTC", close) > 1:\n    go_long(stop=1, target=2)');
  const view = (candles: readonly Candle[]): MarketView => ({ symbol: "SOL", maxLeverage: 20, tradable: true, closed: candles, price: candles.at(-1)?.close ?? 1n });
  const step = (own: readonly Candle[], others: ReadonlyMap<string, readonly Candle[]> | undefined, over: Partial<StepInput> = {}) =>
    decide({ playbook: p, rules: RULES, policy: POLICY, markets: [view(own)], account: FLAT, memory: NEW_MEMORY, now: (own.at(-1)?.time ?? 0) + HOUR, ...(others === undefined ? {} : { others }), ...over });
  it("waits for a bar that is late, then judges it", () => {
    const own = rising(3);
    for (const others of [undefined, new Map(), new Map([["BTC", rising(2)]])]) {
      const s = step(own, others);
      expect(s.action).toEqual({ kind: "hold", why: "Waiting for BTC's bar." });
      expect(s.memory.judged).toEqual({});
    }
    const late = step(own, new Map([["BTC", rising(2)]]));
    expect(step(own, new Map([["BTC", rising(3)]]), { memory: late.memory }).action).toMatchObject({ kind: "open", side: "long" });
    expect(awaited(p, T0, undefined)).toBe("BTC");
  });
  it("keeps the stop of an open trade while the other market cannot be read", () => {
    const own = rising(3);
    const open = step(own, new Map([["BTC", rising(3)]]));
    if (open.action.kind !== "open") throw new Error("it did not open");
    const leave = strategy('if position.open and market("BTC", close) > 1:\n    go_flat()\n    return\ngo_long(stop=1)');
    const memory = { ...open.memory, open: { symbol: "SOL", holdBars: null, side: "long" as const, size: open.action.size, entry: e8(102), stop: open.action.stop, take: null, bar: T0 + 2 * HOUR, balanceBefore: 5_000n * USD, trailBps: null, trailedTo: null, because: [], notedTo: null } };
    const more = rising(4);
    const account = { ...FLAT, positions: [{ symbol: "SOL", side: "long" as const, size: open.action.size, entry: e8(102), mark: e8(103) }] };
    const at = (price: number, others: ReadonlyMap<string, readonly Candle[]>) => step(more, others, { playbook: leave, memory, account, markets: [{ ...view(more), price: e8(price) }] }).action;
    expect(at(103, new Map())).toMatchObject({ kind: "hold" });
    expect(at(90, new Map())).toMatchObject({ kind: "close", reason: "stop_loss" });
    expect(at(103, new Map([["BTC", more]]))).toMatchObject({ kind: "close", reason: "signal" });
  });
  it("is missing in a test while a scenario silences it", () => {
    const [own, btc] = [market("SOL", rising(12)), market("BTC", rising(12))];
    const all = { playbook: p, rules: RULES, policy: POLICY, markets: [own, btc] };
    expect(runBacktest(all).trades.length).toBeGreaterThan(0);
    expect(runBacktest({ ...all, silent: (s) => s === "BTC" }).trades).toEqual([]);
  });
});

describe("live facts", () => {
  const usd = fc.double({ min: 0, max: 1e9, noNaN: true });
  const anyBook: fc.Arbitrary<BookView> = fc
    .record({ spreadBps: fc.double({ min: 0, max: 50, noNaN: true }), near: fc.tuple(usd, usd), far: fc.tuple(usd, usd), fundingEightHourPct: fc.option(fc.double({ min: -1, max: 1, noNaN: true }), { nil: undefined }), openInterestUsd: fc.option(usd, { nil: undefined }) })
    .map(({ near, far, fundingEightHourPct: f, openInterestUsd: o, spreadBps }) => ({
      spreadBps,
      bands: [{ bps: 10, bidUsd: near[0] / 2, askUsd: near[1] / 2 }, { bps: 25, bidUsd: near[0], askUsd: near[1] }, { bps: 100, bidUsd: near[0] + far[0], askUsd: near[1] + far[1] }],
      ...(f === undefined ? {} : { fundingEightHourPct: f }),
      ...(o === undefined ? {} : { openInterestUsd: o }),
    }));
  const anyFacts = fc.record({ spread: fc.double({ min: 0, max: 60, noNaN: true }), depth: usd, funding: fc.double({ min: -1, max: 1, noNaN: true }), interest: usd }, { requiredKeys: [] });
  // Reference model: every limit, one line each, from the guide's words.
  it("asks each limit as the guide says", () => {
    fc.assert(
      fc.property(fc.option(anyBook, { nil: null }), anyFacts, fc.constantFrom("long" as const, "short" as const), (book, facts, side) => {
        const fine =
          book !== null &&
          (facts.spread === undefined || book.spreadBps <= facts.spread) &&
          (facts.depth === undefined || Math.min(book.bands[1]?.bidUsd ?? 0, book.bands[1]?.askUsd ?? 0) >= facts.depth) &&
          (facts.funding === undefined || (book.fundingEightHourPct !== undefined && (side === "long" ? book.fundingEightHourPct : -book.fundingEightHourPct) <= facts.funding)) &&
          (facts.interest === undefined || (book.openInterestUsd !== undefined && book.openInterestUsd >= facts.interest));
        expect(askFacts(book, side, facts) === null).toBe(fine);
      }),
      { numRuns: runs(2_000) },
    );
    expect(askFacts({ spreadBps: 1, bands: [] }, "long", { depth: 0 })).toBe("How much waits near the price could not be read.");
    expect(askFacts({ spreadBps: 1, bands: [{ bps: 50, bidUsd: 9, askUsd: 9 }] }, "long", { depth: 1 })).toMatch(/could not be read/);
    // A market that is exactly at a limit is inside it, and every refusal says what it found.
    const now: BookView = { spreadBps: 5, bands: [{ bps: 5, bidUsd: 100, askUsd: 90 }, { bps: 25, bidUsd: 400, askUsd: 300 }], fundingEightHourPct: 0.01, openInterestUsd: 1_000 };
    expect(askFacts(now, "long", { spread: 5, depth: 300, funding: 0.01, interest: 1_000 })).toBeNull();
    expect(askFacts(now, "short", { funding: -0.01 })).toBeNull();
    expect(askFacts(now, "long", { depth: 301 })).toMatch(/300 waits near the price on the thinner side: the file asks for .*301/);
    expect(askFacts(now, "long", { funding: 0.009 })).toBe("The trade would pay 0.0100% funding every 8 hours: the file allows 0.009%.");
    expect(askFacts(now, "long", { interest: 1_001 })).toMatch(/^Open interest is .*1,?000: the file asks for .*1,?001/);
    const bare: BookView = { spreadBps: 5, bands: [] };
    expect(askFacts(bare, "long", { funding: 1 })).toBe("Funding could not be read.");
    expect(askFacts(bare, "long", { interest: 1 })).toBe("Open interest could not be read.");
    expect(askFacts(null, "long", {})).toBe("The market's live numbers could not be read.");
    expect(askFacts({ spreadBps: 6, bands: [] }, "long", { spread: 5 })).toBe("The spread is 6.0 bps: the file allows 5.");
  });
  // MN-WL-2. Invariant: with a fact asked, a step does exactly what it would have done without, or
  // nothing at all. It never opens another trade, a larger one, or one on the other side.
  it("MN-WL-2: a live fact can only stop a trade", () => {
    const names = { spread: "max_spread", depth: "min_depth", funding: "max_funding", interest: "min_interest" } as const;
    const seen = { opened: 0, stopped: 0 };
    fc.assert(
      fc.property(fc.option(anyBook, { nil: null }), anyFacts, fc.constantFrom("long", "short"), fc.boolean(), (book, facts, side, wants) => {
        const extra = [["spread", facts.spread], ["depth", facts.depth], ["funding", facts.funding], ["interest", facts.interest]] as const;
        const args = extra.flatMap(([k, v]) => (v === undefined ? [] : [`, ${names[k]}=${v.toFixed(6)}`])).join("");
        const of = (more: string) => {
          const candles = rising(3);
          const m: MarketView = { symbol: "SOL", maxLeverage: 20, tradable: true, closed: candles, price: candles.at(-1)?.close ?? 1n, book };
          return decide({ playbook: strategy(`if close > ${wants ? "0" : "999999"}:\n    go_${side}(stop=1, target=2${more})`), rules: RULES, policy: POLICY, markets: [m], account: FLAT, memory: NEW_MEMORY, now: T0 + 3 * HOUR }).action;
        };
        const [free, asked] = [of(""), of(args)];
        if (asked.kind === "hold") seen.stopped += 1;
        else {
          seen.opened += 1;
          expect(asked).toEqual(free);
        }
        if (!wants) expect(asked.kind).toBe("hold");
        if (book === null && args !== "") expect(asked.kind).toBe("hold");
      }),
      // One of each to start with, so both sides are tried however few runs there are.
      { numRuns: runs(500), examples: [[{ spreadBps: 1, bands: [{ bps: 25, bidUsd: 9, askUsd: 9 }] }, { spread: 2, depth: 5 }, "long", true], [{ spreadBps: 3, bands: [] }, { spread: 2 }, "long", true]] },
    );
    expect(Math.min(seen.opened, seen.stopped)).toBeGreaterThan(0);
  });
  it("MN-WL-2: a test leaves them out and says so", () => {
    const [plain, asks] = [strategy("go_long(stop=1, target=2)"), strategy("go_long(stop=1, target=2, max_spread=0, min_depth=1000000)")];
    const m = [market("SOL", rising(20))];
    expect(test(asks, m)).toEqual(test(plain, m));
    expect(test(asks, m).trades.length).toBeGreaterThan(0);
    expect(untested(plain)).toEqual({});
    expect(untested(asks).not_tested).toBe("The live limits (spread, depth, funding, open interest) were not part of this test, because no history of them exists. On paper and live they can only refuse trades this test took.");
    expect(untested(strategy("go_long(stop=1, book=0.1, max_spread=3)")).not_tested).toMatch(/^The order-book check and the live limits/);
    expect(untested(strategy("go_long(stop=1, book=0.1)")).not_tested).toMatch(/^The order-book check was not part of this test, because no book history exists/);
  });
  it("refuses a limit that makes no sense, before or while it runs", () => {
    expect(issue("go_long(stop=1, max_spread=-1)")).toBe("max_spread must be from 0 to 1000");
    expect(issue("go_long(stop=1, max_funding=101)")).toBe("max_funding must be from -100 to 100");
    const p = strategy("go_long(stop=1, max_spread=close - 1000)");
    const candles = rising(2);
    const s = decide({ playbook: p, rules: RULES, policy: POLICY, markets: [{ symbol: "SOL", maxLeverage: 20, tradable: true, closed: candles, price: e8(101) }], account: FLAT, memory: NEW_MEMORY, now: T0 + 2 * HOUR });
    expect(JSON.stringify(s.action)).toMatch(/"kind":"hold".*asked for a max_spread of -899/);
  });
});
