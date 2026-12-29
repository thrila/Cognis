import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MARKET_PRESETS, type MarketScenario } from "../core/market-scenario.js";
import { defaultPolicy } from "../core/guardrails.js";
import { parsePlaybook, type Candle } from "../core/playbook.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { OWN_ACCOUNT } from "../platform/phoenix.js";
import type { Bench } from "./execution.js";
import { marketToShow, play, ScenarioService } from "./scenarios.js";

const HOUR = 3_600_000;
const E8 = 100_000_000n;
// A slow climb with small swings, so a file that buys strength trades now and then.
const candles: Candle[] = Array.from({ length: 400 }, (_, i) => {
  const at = (k: number): bigint => BigInt(Math.round((100 + k * 0.05 + 2 * Math.sin(k / 6)) * 1e8));
  const [open, close] = [at(i - 1), at(i)];
  return { time: i * HOUR, open, close, high: (open > close ? open : close) + E8 / 10n, low: (open > close ? close : open) - E8 / 10n };
});
const source = `name = "Strength"
timeframe = "1h"
universe = ["SOL"]
def on_bar():
    up = signal("up", close > sma(close, 10))
    if position.open and not up:
        go_flat()
    elif up:
        go_long(stop=3)
`;
const parsed = parsePlaybook({ source });
if (!parsed.ok) throw new Error("file");
const bench: Bench = { playbook: parsed.playbook, ref: "play_aaaaaaaaaa@1", rules: OWN_ACCOUNT, policy: defaultPolicy(OWN_ACCOUNT), markets: [{ symbol: "SOL", maxLeverage: 10, candles }], from: candles[0]?.time ?? 0, file: { source }, input: { source } };
const saved: MarketScenario = { name: "Mine", about: "", bars: 100, events: [{ type: "gap", when: { after_first_trade: 1 }, pct: -10 }], prices: [] };
const service = new ScenarioService(
  { bench: (): Promise<Result<Bench>> => Promise.resolve(ok(bench)) },
  { getMarketScenario: (_u, r) => Promise.resolve(r.id === "scn_aaaaaaaaaa" ? ok(saved) : fail(appError("not_found", "no"))), listScenarios: () => Promise.resolve([{ id: "scn_aaaaaaaaaa", version: 1, name: "Mine", kind: "market" as const, spec: saved }, { id: "scn_bbbbbbbbbb", version: 1, name: "Rug", kind: "pool" as const, spec: { name: "Rug", shocks: [] } }]), presets: () => ["calm"] },
);
const base = { playbook: { id: "play_aaaaaaaaaa", version: 1 }, program: "phoenix", steps: 60 };
const Ran = z.object({
  held_up: z.boolean(),
  why: z.string(),
  calm: z.object({ net_pnl: z.string(), trades: z.number() }),
  result: z.object({ net_pnl: z.string(), trades: z.number() }),
  equity: z.array(z.object({ at: z.number(), equity: z.string(), calm: z.string() })),
  events: z.array(z.object({ type: z.string(), text: z.string(), at: z.number().nullable(), in_trade: z.string().nullable(), cost_usd: z.string().nullable() })),
  chart: z.object({ symbol: z.string(), candles: z.array(z.array(z.number())), calm: z.array(z.number()) }),
  steps: z.array(z.object({ kind: z.string() })),
});
const run = async (scenario: string | Record<string, unknown>) => {
  const r = await service.run("usr_aaaaaaaaaa", { ...base, scenario });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return Ran.parse(r.value);
};

describe("the market a result's chart opens on", () => {
  const t = (symbol: string, openedAt: number, closedAt: number) => ({ symbol, openedAt, closedAt });
  const trades = [t("BTC", 0, 1), t("SOL", 5, 8), t("BTC", 10, 12)];
  it("is the one the first event met, or else the one traded most", () => {
    const on = (...at: (number | null)[]) => marketToShow(at.map((x) => ({ at: x })), trades, ["ETH", "SOL", "BTC"]);
    expect([on(6), on(5), on(8), on(null, 6), on(3, 6), on(6, 11)]).toEqual(["SOL", "SOL", "SOL", "SOL", "SOL", "SOL"]);
    expect([on(), on(null), on(3), on(9)]).toEqual(["BTC", "BTC", "BTC", "BTC"]);
    expect(marketToShow([], [], ["ETH", "SOL"])).toBe("ETH");
  });
});

describe("run_scenario", () => {
  it("with nothing in it, is the calm run", async () => {
    const r = await run("calm");
    expect(r.result).toMatchObject(r.calm);
    expect(r.calm.trades).toBeGreaterThan(3);
    expect(r.equity.every((p) => p.equity === p.calm)).toBe(true);
    expect(r.chart.candles).toHaveLength(300);
  });

  it("MN-MS-1: every ready-made one leaves what came before its first event alone", () => {
    for (const [id, s] of Object.entries(MARKET_PRESETS)) {
      const p = play(bench, s);
      const first = Math.min(...p.placed.map((e) => e.at ?? Infinity));
      const early = (r: typeof p.calm) => r.curve.filter((c) => c.at <= first);
      expect([id, early(p.result)]).toEqual([id, early(p.calm)]);
      expect([id, p.result.trades.filter((t) => t.closedAt < first)]).toEqual([id, p.calm.trades.filter((t) => t.closedAt < first)]);
    }
  });

  it("MN-MS-2: never reaches past the bars it was given", async () => {
    const r = await run("flash_crash");
    expect(r.chart.candles.at(-1)?.[0]).toBe(candles.at(-1)?.time);
  });

  it("says what a gap past the stop cost, and which trade it met", async () => {
    const r = await run("gap_down");
    expect(r.events).toMatchObject([{ type: "gap", text: "Gap of -8%", in_trade: "long SOL" }]);
    expect(Number(r.events[0]?.cost_usd)).toBeLessThan(0);
    // Whatever it traded most, the picture is of the market the event met.
    expect(r.chart.symbol).toBe("SOL");
    expect(Number(r.result.net_pnl)).toBeLessThan(Number(r.calm.net_pnl));
    expect(r.steps.some((s) => s.kind === "fill")).toBe(true);
    // Its cost is what the account lost beyond what the same bars did without it: worked out here from the two curves.
    const p = play(bench, MARKET_PRESETS["gap_down"] ?? saved);
    const [e] = p.placed;
    const at = (run: typeof p.calm, t: number): bigint => run.curve.filter((c) => c.at <= t).at(-1)?.equity ?? OWN_ACCOUNT.accountSize;
    const moved = (run: typeof p.calm): bigint => at(run, e?.until ?? 0) - at(run, e?.at ?? 0);
    expect(moved(p.calm)).not.toBe(0n);
    expect(Number(r.events[0]?.cost_usd)).toBeCloseTo(Number(moved(p.result) - moved(p.calm)) / 1e6, 1);
  });

  it("a thin book and silence both cost, or change nothing", async () => {
    const thin = await run({ name: "Thin", events: [{ type: "thin_book", when: { bar: 0 }, bars: 500, near: [{ within_pct: 1, bid_usd: 100, ask_usd: 100 }] }] });
    expect(Number(thin.result.net_pnl)).toBeLessThan(Number(thin.calm.net_pnl));
    const deaf = await run({ name: "Deaf", events: [{ type: "silence", when: { bar: 0 }, bars: 500 }] });
    expect(deaf).toMatchObject({ result: { trades: 0 }, held_up: true, why: "It never traded, so nothing was tested." });
  });

  it("says so when an event waits for a trade that never comes", async () => {
    const r = await run({ name: "Never", bars: 50, events: [{ type: "gap", when: { after_first_trade: 400 }, pct: -5 }] });
    expect(r.events).toMatchObject([{ at: null, in_trade: null, cost_usd: null }]);
  });

  it("finds saved ones, and refuses what it cannot play", async () => {
    expect((await run("scn_aaaaaaaaaa@1")).events[0]?.text).toBe("Gap of -10%");
    const no = async (scenario: string | Record<string, unknown>) => await service.run("usr_aaaaaaaaaa", { ...base, scenario });
    expect(await no("rug_storm")).toMatchObject({ ok: false, error: { path: "scenario" } });
    expect(await no("toString")).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await no({ name: "x", shocks: [] })).toMatchObject({ ok: false, error: { path: "scenario.events" } });
    expect(await no({ name: "x", events: [{ type: "gap", when: { bar: 1 }, pct: 1, symbols: ["DOGE"] }] })).toMatchObject({ ok: false, error: { message: "this strategy does not trade DOGE" } });
  });

  it("compares strategies over scenarios on the same terms", async () => {
    const r = await service.compare("usr_aaaaaaaaaa", { playbooks: [base.playbook, base.playbook], scenarios: ["calm", "gap_down"], program: "phoenix" });
    const Cells = z.object({ rows: z.array(z.object({ cells: z.array(z.object({ scenario: z.string(), net_pnl: z.string(), calm_pnl: z.string() })) })) });
    if (!r.ok) throw new Error("compare");
    const { rows } = Cells.parse(r.value);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(rows[1]);
    expect(rows[0]?.cells[0]?.net_pnl).toBe(rows[0]?.cells[0]?.calm_pnl);
    expect(rows[0]?.cells[1]?.net_pnl).toBe((await run("gap_down")).result.net_pnl);
  });

  it("lists both kinds, and says which is which", async () => {
    const r = await service.list("usr_aaaaaaaaaa");
    if (!r.ok) throw new Error("list");
    expect(r.value).toMatchObject({ saved: [{ kind: "market", events: ["Gap of -10%"] }, { kind: "pool", events: [] }] });
  });
});
