import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runBacktest } from "./backtest.js";
import { defaultPolicy } from "./guardrails.js";
import { parsePlaybook, type Candle } from "./playbook.js";
import { AgentStep, step, stepSchema, tally, tidy } from "./step-log.js";
import { STEP_KINDS, type LogStep } from "../model/steps.js";
import { OWN_ACCOUNT } from "../platform/phoenix.js";

const HOUR = 3_600_000;
const T0 = 1_750_000_000_000 - (1_750_000_000_000 % HOUR);
const px = (v: number): bigint => BigInt(Math.round(v * 1e8));
const walk = (moves: readonly number[]): Candle[] => {
  let p = 100;
  return moves.map((m, i) => {
    const open = p;
    p = Math.max(1, p * (1 + m / 1_000));
    return { time: T0 + i * HOUR, open: px(open), high: px(Math.max(open, p) * 1.002), low: px(Math.min(open, p) * 0.998), close: px(p) };
  });
};
const file = (notes: boolean): string => `name = "Log"
timeframe = "1h"
universe = ["SOL", "ETH"]
def on_bar():
    up = signal("up", close > sma(close, 5))
    hot = signal("hot", rsi(close, 6) > 70)
${notes ? '    note("gap", close - sma(close, 5))\n    note("never", close / (close - close))\n    note("long", sma(close, 90))\n' : ""}    if position.open:
        if not up:
            go_flat()
        return
    if up and not hot:
        go_long(stop=1.5, target=3, trail=1, score=change(close, 3))
`;
const run = (sol: readonly number[], eth: readonly number[], notes: boolean, kept: boolean) => {
  const p = parsePlaybook({ source: file(notes) });
  if (!p.ok) throw new Error(p.issues[0]?.message);
  const steps: (LogStep & { at: number })[] = [];
  const market = (symbol: string, moves: readonly number[]) => ({ symbol, maxLeverage: 10, candles: walk(moves) });
  const result = runBacktest({ playbook: p.playbook, rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: [market("SOL", sol), market("ETH", eth)], ...(kept ? { log: (at: number, s: LogStep) => void steps.push({ ...s, at }) } : {}) });
  return { result, steps };
};
const moves = fc.array(fc.integer({ min: -30, max: 30 }), { minLength: 20, maxLength: 120 });

describe("strategy log", () => {
  it("MN-LG-1: changes no trade, kept or not, with notes or without", () => {
    let traded = 0;
    fc.assert(
      fc.property(moves, moves, (a, b) => {
        const plain = run(a, b, false, false).result;
        traded += plain.trades.length;
        for (const [notes, kept] of [[false, true], [true, false], [true, true]] as const) expect(run(a, b, notes, kept).result).toEqual(plain);
      }),
      { numRuns: 80 },
    );
    expect(traded).toBeGreaterThan(100);
  });

  // Every trade has one thread, with its signals before its decision, its decision before its fill, and one close.
  it("tells each trade from its signal to its close", () => {
    let stops = 0;
    fc.assert(
      fc.property(moves, moves, (a, b) => {
        const { result, steps } = run(a, b, true, true);
        const opened = steps.filter((s) => s.kind === "fill" && s.name === "opened");
        expect(opened).toHaveLength(result.trades.length);
        for (const [k, t] of result.trades.entries()) {
          const mine = steps.filter((s) => s.thread === opened[k]?.thread);
          const at = (kind: string, name: string): number => mine.findIndex((s) => s.kind === kind && s.name === name);
          expect(at("decision", "open long")).toBeGreaterThanOrEqual(0);
          expect(at("fill", "opened")).toBeGreaterThan(at("decision", "open long"));
          const closed = mine.filter((s) => s.kind === "fill" && s.name === "closed");
          expect(closed).toHaveLength(1);
          expect(closed[0]).toMatchObject({ symbol: t.symbol, signals: t.because, values: { pnl: Number(t.pnl) / 1e6 } });
          expect(mine.at(-1)).toBe(closed[0]);
          stops += mine.filter((s) => s.kind === "track").length;
        }
        // A signal never turns on twice without turning off, as the log sees it, in one market.
        for (const symbol of ["SOL", "ETH"]) {
          const on = new Set<string>();
          for (const s of steps.filter((x) => x.kind === "signal" && x.symbol === symbol)) {
            expect(on.has(s.name)).toBe(s.values["on"] === 0);
            if (s.values["on"] === 1) on.add(s.name);
            else on.delete(s.name);
          }
        }
        const got = tally(steps);
        const up = got.find((g) => g.name === "up");
        expect(up?.trades ?? 0).toBe(result.trades.length);
        expect(up?.wins ?? 0).toBe(result.wins);
      }),
      { numRuns: 80 },
    );
    expect(stops).toBeGreaterThan(20);
  });

  it("keeps what a file says, and nothing where it has no number to say", () => {
    const said = run([1, 2, 3, 4, 5, 6, 7, 8], [0, 0, 0, 0, 0, 0, 0, 0], true, true).steps.filter((s) => s.kind === "note" && s.symbol === "SOL");
    expect(said.find((s) => s.name === "gap")?.values["value"]).toBeGreaterThan(0);
    expect(said.find((s) => s.name === "never")).toMatchObject({ text: "never", values: {} });
    expect(said.find((s) => s.name === "long")?.values).toEqual({});
  });

  it("says which market was passed over for another", () => {
    const { steps } = run([0, 0, 0, 0, 0, 0, -4, 8, 9], [0, 0, 0, 0, 0, 0, -4, 6, 7], false, true);
    expect(steps.find((s) => s.name === "passed over")).toMatchObject({ kind: "decision", symbol: "ETH", text: "SOL scored higher." });
    // The same bars in both: neither scored higher, so it must not say so.
    const tie = [0, 0, 0, 0, 0, 0, -4, 8, 9];
    expect(run(tie, tie, false, true).steps.find((s) => s.name === "passed over")).toMatchObject({ symbol: "ETH", text: "SOL came first." });
  });

  it("MN-LG-2: an agent cannot write orders, fills or limits", () => {
    const good = { kind: "decision", name: "kept it", text: "The news is old." };
    expect(AgentStep.safeParse(good).success).toBe(true);
    for (const kind of ["order", "fill", "limit"]) expect(AgentStep.safeParse({ ...good, kind }).success).toBe(false);
    expect(AgentStep.safeParse({ ...good, by: "cognis" }).success).toBe(false);
  });

  it("counts a losing trade, and one still open", () => {
    const fill = (name: string, values: Record<string, number>) => step("fill", name, "", { signals: ["dip"], values });
    expect(tally([step("signal", "dip", "", { values: { on: 1 } }), step("signal", "dip", "", { values: { on: 0 } }), fill("opened", { price: 1 }), fill("closed", { pnl: -5 }), fill("opened", { price: 1 })])).toEqual([{ name: "dip", seen: 1, trades: 2, wins: 0, pnl: -5 }]);
  });

  it("orders signals by trades, then by times seen, then by name, and counts only wins as wins", () => {
    const sig = (name: string, on = 1) => step("signal", name, "", { values: { on } });
    const fill = (signals: string[], pnl?: number) => step("fill", "x", "", { signals, values: pnl === undefined ? {} : { pnl } });
    const got = tally([sig("a"), sig("c"), sig("c"), sig("b"), sig("b"), sig("a", 0), sig("off", 0), fill(["z"]), fill(["z", "z"]), fill(["z"], 0), fill(["z"], 1.00004), fill(["y"]), fill(["y"], -2), step("decision", "open", "", { signals: ["a"], values: { pnl: 9 } })]);
    expect(got).toEqual([
      { name: "z", seen: 0, trades: 2, wins: 1, pnl: 1 },
      { name: "y", seen: 0, trades: 1, wins: 0, pnl: -2 },
      { name: "b", seen: 2, trades: 0, wins: 0, pnl: 0 },
      { name: "c", seen: 2, trades: 0, wins: 0, pnl: 0 },
      { name: "a", seen: 1, trades: 0, wins: 0, pnl: 0 },
    ]);
  });

  it("keeps numbers a log can hold, and cuts what is too long", () => {
    expect(tidy({ a: 1.23456789123, b: null, c: undefined, d: NaN, e: Infinity, f: 0 })).toEqual({ a: 1.2345679, f: 0 });
    expect(step("note", "n", "x".repeat(600))).toEqual({ symbol: null, bar: null, thread: null, signals: [], values: {}, kind: "note", name: "n", text: "x".repeat(500) });
    const values = (n: number) => AgentStep.safeParse({ kind: "note", name: "n", text: "t", values: Object.fromEntries(Array.from({ length: n }, (_, k) => [String(k), k])) }).success;
    expect([values(12), values(13)]).toEqual([true, false]);
  });

  it("explains every kind there is, and gives the input an agent sends", () => {
    const s = stepSchema();
    expect(Object.keys(s.kinds).sort()).toEqual([...STEP_KINDS].sort());
    for (const text of [...Object.values(s.kinds), ...Object.values(s.fields), s.in_a_file]) expect(text.length).toBeGreaterThan(10);
    expect(s.write.tool).toBe("log_step");
    // Only what has no default is required of an agent.
    expect(z.object({ required: z.array(z.string()) }).parse(s.write.input).required).toEqual(["kind", "name", "text"]);
  });
});
