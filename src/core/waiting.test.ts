import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decide, NEW_MEMORY, type Memory } from "./decide.js";
import { decodeState, encodeState, newState } from "./exec-state.js";
import { defaultPolicy } from "./guardrails.js";
import { checksAt, entryAt, EXAMPLE_PLAYBOOK, parsePlaybook, type Candle, type Playbook } from "./playbook.js";
import { OWN_ACCOUNT } from "../platform/phoenix.js";
import type { LogStep } from "../model/steps.js";

// SPEC.md "What a run is waiting for".

const HOUR = 3_600_000;
const T0 = 1_750_000_000_000 - (1_750_000_000_000 % 86_400_000);
const px = (v: number): bigint => BigInt(Math.round(v * 1e8));
const walk = (moves: readonly number[], step = HOUR): Candle[] => {
  let p = 100;
  return moves.map((m, i) => {
    const open = p;
    p = Math.max(1, p * (1 + m / 1_000));
    return { time: T0 + i * step, open: px(open), high: px(Math.max(open, p) * 1.002), low: px(Math.min(open, p) * 0.998), close: px(p) };
  });
};
const made = (body: string, timeframe = "1h"): Playbook => {
  const p = parsePlaybook({ source: `name = "W"\ntimeframe = "${timeframe}"\nuniverse = ["SOL", "ETH"]\n${body}` });
  if (!p.ok) throw new Error(p.issues[0]?.message);
  return p.playbook;
};
const PULLBACK = `dip = param(40, min=10, max=50)
trend = ema(close, 8)
heat = rsi(close, 6)
def far(k):
    note("far", k)
    gap = 0
    gap += close - trend
    return gap > k
def on_bar():
    rising = signal("rising", close > trend and slope(trend, 3) > 0)
    cheap = heat < dip
    edge = signal("edge", heat > 90 or heat < 10)
    wide = signal("wide", far(1))
    if rising and signal("dip", cheap):
        go_long(stop=2, target=4, limit=0.2, wait=2, score=dip - heat)
    if edge and not wide:
        go_short(stop=2)
`;
const moves = fc.array(fc.integer({ min: -60, max: 60 }), { minLength: 25, maxLength: 70 });
const START = 5_000_000_000n;
const account = (equity = START) => ({ status: "active" as const, mode: "connected" as const, stage: "evaluation" as const, starting: START, startOfDay: START, balance: equity, equity, positions: [], dailyLocked: false });

/** Steps a flat account over every bar, as the executor would. What it opens is noted and let go. */
function drive(playbook: Playbook, sol: readonly Candle[], eth: readonly Candle[], look: boolean) {
  let memory: Memory = NEW_MEMORY;
  const acts: unknown[] = [];
  const log: (LogStep & { at: number })[] = [];
  const looks: Memory["looks"][] = [];
  for (let k = 0; k < sol.length; k += 1) {
    const last = sol[k];
    if (last === undefined) break;
    const now = last.time + HOUR + 1_000;
    const view = (symbol: string, c: readonly Candle[]) => ({ symbol, maxLeverage: 10, tradable: true, closed: c.slice(0, k + 1), price: c[k]?.close ?? 1n });
    // Twice a bar: the second has nothing new to judge.
    for (const t of [now, now + 60_000]) {
      const s = decide({ playbook, rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: [view("SOL", sol), view("ETH", eth)], account: account(), memory, now: t, log: true, ...(look ? { look: true } : {}) });
      acts.push(s.action);
      memory = s.memory;
      log.push(...s.log.map((l) => ({ ...l, at: t })));
      looks.push(memory.looks);
    }
  }
  const { looks: _l, toldAt: _t, ...counters } = memory;
  return { acts, counters, log, looks, memory };
}

describe("what a run is waiting for", () => {
  it("MN-WF-1: looking changes no order, no counter and no other line of the log", () => {
    let asked = 0;
    fc.assert(
      fc.property(moves, moves, (a, b) => {
        const n = Math.min(a.length, b.length);
        const [sol, eth] = [walk(a.slice(0, n)), walk(b.slice(0, n))];
        const p = made(PULLBACK);
        const [plain, seen] = [drive(p, sol, eth, false), drive(p, sol, eth, true)];
        expect(seen.acts).toEqual(plain.acts);
        expect(seen.counters).toEqual(plain.counters);
        expect(seen.log.filter((l) => l.name !== "looked")).toEqual(plain.log);
        expect(plain.looks.at(-1)).toEqual({});
        asked += plain.log.filter((l) => l.name.startsWith("open ")).length;
      }),
      { numRuns: 120 },
    );
    expect(asked).toBeGreaterThan(50);
  });

  // Each signal shown on is one the deciding run saw, and its numbers say the same as its answer. The
  // numbers themselves are checked against sums written out here.
  it("says what the deciding run saw, with the numbers that made it so", () => {
    const seen = { on: 0, off: 0, skipped: 0 };
    fc.assert(
      fc.property(moves, (a) => {
        const p = made(PULLBACK);
        const c = walk(a);
        for (let i = 0; i < c.length; i += 1) {
          const checks = checksAt(p, "SOL", c, i);
          const said = entryAt(p, "SOL", c, i).signals;
          expect(checks.filter((k) => k.on === true).map((k) => k.name)).toEqual(said);
          for (const k of checks) {
            if (k.on === null) seen.skipped += 1;
            else if (k.on) seen.on += 1;
            else seen.off += 1;
            if (k.parts.length > 0) expect(k.any ? k.parts.some((x) => x.yes) : k.parts.every((x) => x.yes)).toBe(k.on);
          }
          const dip = checks.find((k) => k.name === "dip");
          if (dip === undefined || dip.on === null) continue;
          const close = c.slice(i - 6, i + 1).map((x) => Number(x.close) / 1e8);
          const steps = close.slice(1).map((v, k) => v - (close[k] ?? 0));
          const up = steps.filter((v) => v > 0).reduce((x, y) => x + y, 0);
          const all = steps.reduce((x, y) => x + Math.abs(y), 0);
          expect(dip.parts).toMatchObject([{ left: "heat", op: "<", right: null, b: 40 }]);
          expect(dip.parts[0]?.a ?? NaN).toBeCloseTo(all === 0 ? 50 : (100 * up) / all, 4);
        }
      }),
      { numRuns: 80 },
    );
    expect(Math.min(seen.on, seen.off, seen.skipped)).toBeGreaterThan(100);
  });

  it("spells each comparison as the file does, and leaves out what it cannot say plainly", () => {
    const p = made(`def on_bar():
    a = signal("both", close > sma(close, 3) and close < 500)
    b = signal("either", close < 1 or close > 50)
    c = signal("mixed", close > 50 and (close < 1 or close > 2))
    d = signal("turned", not (close > 50))
    e = signal("chain", 50 < close < 500)
    n = 1
    n += 1
    moved = close * n > 1
    n += 5
    f = signal("moved", moved)
    g = signal("here", symbol == "SOL")
    if a and b and c and d and e and f and g:
        go_long(stop=1)
`);
    const by = new Map(checksAt(p, "SOL", walk([1, 2, 3, 4, 5, 6]), 5).map((k) => [k.name, k]));
    const parts = (name: string) => by.get(name)?.parts.map((x) => `${x.left ?? "#"} ${x.op} ${x.right ?? "#"}`);
    expect([parts("both"), by.get("both")?.any]).toEqual([["close > sma(close, 3)", "close < #"], false]);
    expect([parts("either"), by.get("either")?.any]).toEqual([["close < #", "close > #"], true]);
    expect(parts("chain")).toEqual(["# < close", "close < #"]);
    for (const name of ["mixed", "turned", "moved", "here"]) expect([name, parts(name)]).toEqual([name, []]);
    expect([by.get("mixed")?.on, by.get("turned")?.on, by.get("here")?.on]).toEqual([true, false, true]);
  });

  it("MN-WF-4: a value that does not exist is null, and nothing is said before there are enough bars", () => {
    const p = made(`def on_bar():\n    if signal("odd", close / (close - close) > 1) or signal("old", sma(close, 4) > 0):\n        go_long(stop=1)\n`);
    const c = walk([1, 2, 3, 4, 5]);
    expect(checksAt(p, "SOL", c, 2)).toEqual([]);
    expect(checksAt(p, "SOL", c, 4)[0]?.parts[0]?.a).toBeNull();
  });

  it("keeps each market's last closed bar, and comes back whole from the database", () => {
    const c = walk(Array.from({ length: 30 }, (_, k) => (k % 3) * 4 - 3));
    const { looks, memory } = drive(made(PULLBACK), c, c, true);
    expect(Object.entries(looks.at(-1) ?? {}).map(([s, l]) => [s, l.bar])).toEqual([["SOL", c.at(-1)?.time], ["ETH", c.at(-1)?.time]]);
    const state = { ...newState(null), memory };
    expect(decodeState(encodeState(state))).toEqual(state);
  });

  it("MN-WF-3: writes at most one line an hour, whatever the bar, and says which signals are on", () => {
    const step = 300_000;
    const file = made(`def on_bar():\n    signal("up", close > 1)\n    signal("sol", symbol == "SOL")\n    if close < 0:\n        go_long(stop=1)\n`, "5m");
    const c = walk(Array.from({ length: 60 }, () => 1), step);
    let memory: Memory = NEW_MEMORY;
    const told: { at: number; text: string }[] = [];
    for (let k = 0; k < c.length; k += 1) {
      const now = T0 + (k + 1) * step + 1_000;
      const view = (symbol: string) => ({ symbol, maxLeverage: 10, tradable: true, closed: c.slice(0, k + 1), price: c[k]?.close ?? 1n });
      const s = decide({ playbook: file, rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: [view("SOL"), view("ETH")], account: account(), memory, now, log: true, look: true });
      memory = s.memory;
      told.push(...s.log.filter((l) => l.name === "looked").map((l) => ({ at: now, text: l.text })));
      // Both wait for the same thing, so it is said once.
      expect(s.action).toEqual({ kind: "hold", why: "No entry on the last bar." });
    }
    expect(told).toHaveLength(5);
    for (const [k, t] of told.entries()) if (k > 0) expect(t.at - (told[k - 1]?.at ?? 0)).toBeGreaterThanOrEqual(HOUR);
    expect(told[0]?.text).toBe("No trade asked for. On now: SOL: up, sol; ETH: up.");
  });

  it("spells every kind of expression, cuts a long one, and shows at most four comparisons", () => {
    const p = made(`fast = True
def on_bar():
    a = signal("bar", position.profit < 1 and close[1] > 2 and -close < 3)
    b = signal("sum", close + open > 4)
    c = signal("long", close + open + high + low + close + open + high > 5)
    d = signal("forty", close + open + high + low + close + hlc3 > 5)
    e = signal("four", close > 1 and close > 2 and close > 3 and close > 4)
    f = signal("five", close > 1 and close > 2 and close > 3 and close > 4 and close > 5)
    g = signal("pick", (close if close > 1 else open) > 6)
    if a and b and c and d and e and f and g:
        go_long(stop=1)
`);
    const by = new Map(checksAt(p, "SOL", walk([1, 2, 3, 4]), 3).map((k) => [k.name, k.parts.map((x) => `${x.left ?? "#"} ${x.op} ${x.right ?? "#"}`)]));
    expect(by.get("bar")).toEqual(["position.profit < #", "close[1] > #", "-close < #"]);
    expect(by.get("sum")).toEqual(["close + open > #"]);
    expect(by.get("long")).toEqual(["close + open + high + low + close + o... > #"]);
    expect(by.get("forty")).toEqual(["close + open + high + low + close + hlc3 > #"]);
    expect([by.get("four")?.length, by.get("five")?.length]).toEqual([4, 0]);
    expect(by.get("pick")).toEqual(["... > #"]);
  });

  // A number that is set again between the test and the signal would show a value the test never saw.
  it("leaves out a named test when any part of it may have moved on since", () => {
    const p = made(`def on_bar():
    n = 1
    n += 1
    mixed = close > 2 and close * n > 3
    still = close > 2 and close > 3
    n += 90
    a = signal("moved", mixed)
    b = signal("still", still)
    c = signal("still", close < 0)
    if a and b and c:
        go_long(stop=1)
`);
    const checks = checksAt(p, "SOL", walk([1, 2, 3, 4]), 3);
    expect(checks.map((k) => [k.name, k.on, k.parts.length, k.any])).toEqual([["moved", true, 0, false], ["still", true, 2, false]]);
  });

  it("names the markets with nothing on, and says each reason for waiting once", () => {
    const file = made(`def on_bar():\n    signal("sol", symbol == "SOL")\n    if close < 0:\n        go_long(stop=1)\n`);
    const dark = made(`def on_bar():\n    if signal("never", close < 0):\n        go_long(stop=1)\n`);
    const c = walk([1, 2, 3]);
    const now = (c.at(-1)?.time ?? 0) + HOUR + 1_000;
    const view = (symbol: string) => ({ symbol, maxLeverage: 10, tradable: true, closed: c, price: c.at(-1)?.close ?? 1n });
    const at = (playbook: Playbook, symbols: readonly string[], memory: Memory = NEW_MEMORY) => decide({ playbook, rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: symbols.map(view), account: account(), memory, now, log: true, look: true });
    const told = (s: ReturnType<typeof decide>) => s.log.filter((l) => l.name === "looked");
    expect(told(at(file, ["SOL", "ETH"]))).toMatchObject([{ kind: "decision", bar: c.at(-1)?.time, text: "No trade asked for. On now: SOL: sol. Nothing on: ETH." }]);
    expect(told(at(dark, ["SOL", "ETH"]))[0]?.text).toBe("No trade asked for. Nothing on: SOL, ETH.");
    // One market missing: it is among those with nothing on, and has a reason of its own.
    const one = at(file, ["SOL"]);
    expect(told(one)[0]?.text).toBe("No trade asked for. On now: SOL: sol. Nothing on: ETH.");
    expect(one.action).toEqual({ kind: "hold", why: "SOL: No entry on the last bar. ETH: Waiting for prices." });
    // Nothing new to judge: no second line, even hours later.
    expect(told(at(file, ["SOL", "ETH"], { ...at(file, ["SOL", "ETH"]).memory, toldAt: 0 }))).toEqual([]);
  });

  it("does not look for a strategy saved as rules, nor while a trade is open", () => {
    const rules = parsePlaybook({ ...EXAMPLE_PLAYBOOK, symbol: "SOL", timeframe: "1h" });
    if (!rules.ok) throw new Error(rules.issues[0]?.message);
    const c = walk([1, 2, 3]);
    expect(checksAt(rules.playbook, "SOL", c, 2)).toEqual([]);
    const file = made(`def on_bar():\n    if signal("up", close > 1):\n        go_long(stop=1)\n`);
    const price = c.at(-1)?.close ?? 1n;
    const position = { symbol: "SOL", side: "long" as const, size: 1_000_000n, entry: price, mark: price };
    const open = { symbol: "SOL", holdBars: null, side: "long" as const, size: 1_000_000n, entry: price, stop: 1n, take: null, bar: c[1]?.time ?? 0, balanceBefore: START, trailBps: null, trailedTo: null, because: [], notedTo: null };
    const s = decide({ playbook: file, rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: [{ symbol: "SOL", maxLeverage: 10, tradable: true, closed: c, price }], account: { ...account(), positions: [position] }, memory: { ...NEW_MEMORY, open }, now: (c.at(-1)?.time ?? 0) + HOUR + 1_000, log: true, look: true });
    expect([s.action.kind, s.memory.looks]).toEqual(["hold", {}]);
  });
});
