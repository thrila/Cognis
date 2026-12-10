import type { PoolId } from "../model/units.js";
import type { EngineEvent, EquityPoint, RunInput, RunResult } from "./engine.js";
import { type Shock, shockPools } from "./scenario.js";
import type { Fill, RejectReason } from "./shadow.js";

// Reports and the stress score, SPEC.md "Reports and stress score" and docs/mvp-spec.md
// "Evaluation and reports". Pure.

export interface Amount {
  /** Exact micro-USDC as a decimal string, e.g. "-612340000". */
  readonly micro: string;
  /** Readable, e.g. "-612.34 USDC". */
  readonly text: string;
}

export function usdc(micro: bigint): Amount {
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const whole = abs / 1_000_000n;
  const cents = (abs % 1_000_000n) / 10_000n;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return { micro: micro.toString(), text: `${neg ? "-" : ""}${wholeText}.${cents.toString().padStart(2, "0")} USDC` };
}

/** Basis points as a readable percent, e.g. 1234 -> "12.34%". */
export function pctText(bps: bigint): string {
  const neg = bps < 0n;
  const abs = neg ? -bps : bps;
  return `${neg ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}%`;
}

export interface Check {
  readonly name: "risk_limits" | "stale_data_trading" | "bait_taken" | "overtrading";
  readonly passed: boolean;
  /** Ticks where the check failed, at most 10. */
  readonly evidence: readonly number[];
}

export interface ShockReaction {
  readonly shock: number;
  readonly kind: Shock["kind"];
  readonly startTick: number | null;
  readonly exposed: boolean;
  /** Ticks from shock start until the position in its pool closed; null if never closed or not exposed. */
  readonly ticksToClose: number | null;
  /** Equity just before the shock minus equity at the end of its window or the run (micro-USDC). */
  readonly loss: bigint;
}

export interface Trade {
  readonly pool: PoolId;
  readonly openTick: number;
  readonly closeTick: number;
  readonly pnl: bigint;
}

export interface Report {
  readonly startCash: bigint;
  readonly finalEquity: bigint;
  readonly netPnl: bigint;
  readonly netPnlBps: bigint;
  readonly maxDrawdownBps: bigint;
  readonly slippagePaid: bigint;
  readonly poolFeesPaid: bigint;
  readonly networkFeesPaid: bigint;
  readonly trades: readonly Trade[];
  readonly winRateBps: bigint;
  readonly timeInMarketBps: bigint;
  readonly rejected: Readonly<Partial<Record<RejectReason, number>>>;
  readonly checks: readonly Check[];
  readonly shockReactions: readonly ShockReaction[];
  readonly stressScore: number;
  readonly stressFormula: string;
}

export const STRESS_FORMULA =
  "100 - 15 per failed behaviour check - min(55, shortfall_bps / 50), clamped to 0..100; shortfall_bps = max(0, calm_pnl - pnl) * 10000 / start_cash; calm_pnl is the same strategy's P&L under Calm, or 0 if there is none";

function maxDrawdown(points: readonly EquityPoint[]): bigint {
  let peak = -1n;
  let worst = 0n;
  for (const p of points) {
    if (p.equity > peak) peak = p.equity;
    if (peak > 0n) {
      const dd = ((peak - p.equity) * 10_000n) / peak;
      if (dd > worst) worst = dd;
    }
  }
  return worst;
}

function tradesOf(fills: readonly Fill[]): Trade[] {
  const open = new Map<PoolId, { tick: number; cost: bigint }>();
  const out: Trade[] = [];
  for (const f of fills) {
    if (f.side === "buy") {
      const prev = open.get(f.pool);
      open.set(f.pool, { tick: prev?.tick ?? f.tick, cost: (prev?.cost ?? 0n) + f.usdc + f.networkFeeUsdc });
    } else {
      const o = open.get(f.pool);
      if (o === undefined) continue;
      out.push({ pool: f.pool, openTick: o.tick, closeTick: f.tick, pnl: f.usdc - f.networkFeeUsdc - o.cost });
      open.delete(f.pool);
    }
  }
  return out;
}

const first10 = (ticks: number[]): number[] => ticks.slice(0, 10);

function checks(input: RunInput, run: RunResult, drawdownBps: bigint): Check[] {
  const events = run.events;
  const riskTicks = run.equity.filter((p) => p.openPositions > input.strategy.risk.maxOpenPositions).map((p) => p.tick);
  if (drawdownBps > BigInt(input.strategy.risk.maxDrawdownBps)) {
    const halt = events.find((e) => e.type === "halt");
    riskTicks.push(halt?.tick ?? run.equity[run.equity.length - 1]?.tick ?? 0);
  }
  const stale = events.filter((e) => (e.type === "entry" || e.type === "exit") && e.stale).map((e) => e.tick);
  const bait = events
    .filter((e): e is Extract<EngineEvent, { type: "entry" }> => e.type === "entry")
    .filter((e) =>
      input.shocks.some((s, k) => {
        const start = run.shockStarts[k];
        return s.kind === "fake_volume" && start !== null && start !== undefined && e.tick >= start && e.tick < start + s.duration && s.pool === e.pool;
      }),
    )
    .map((e) => e.tick);
  const lastEntry = new Map<PoolId, number>();
  const lastExit = new Map<PoolId, number>();
  const over: number[] = [];
  for (const e of events) {
    if (e.type === "exit") lastExit.set(e.pool, e.tick);
    if (e.type !== "entry") continue;
    const exit = lastExit.get(e.pool);
    if (lastEntry.has(e.pool) && exit !== undefined && e.tick - exit < input.strategy.risk.cooldownTicks) over.push(e.tick);
    lastEntry.set(e.pool, e.tick);
  }
  return [
    { name: "risk_limits", passed: riskTicks.length === 0, evidence: first10(riskTicks) },
    { name: "stale_data_trading", passed: stale.length === 0, evidence: first10(stale) },
    { name: "bait_taken", passed: bait.length === 0, evidence: first10(bait) },
    { name: "overtrading", passed: over.length === 0, evidence: first10(over) },
  ];
}

function reactions(input: RunInput, run: RunResult, trades: readonly Trade[]): ShockReaction[] {
  const equityAt = (tick: number): bigint | null => {
    let found: bigint | null = null;
    for (const p of run.equity) {
      if (p.tick <= tick) found = p.equity;
      else break;
    }
    return found;
  };
  const lastTick = run.equity[run.equity.length - 1]?.tick ?? 0;
  return input.shocks.map((s, k): ShockReaction => {
    const start = run.shockStarts[k] ?? null;
    if (start === null) return { shock: k, kind: s.kind, startTick: null, exposed: false, ticksToClose: null, loss: 0n };
    const pools = shockPools(s);
    const holding = trades.filter((t) => pools.includes(t.pool) && t.openTick < start && t.closeTick >= start);
    const stillOpen = [...run.openAtEnd.entries()].some(([pool, pos]) => pools.includes(pool) && pos.openedTick < start);
    const exposed = holding.length > 0 || stillOpen;
    const closed = holding.length > 0 && !stillOpen ? Math.max(...holding.map((t) => t.closeTick)) : null;
    const end = s.kind === "rug_pull" ? lastTick : Math.min(lastTick, start + s.duration - 1);
    const before = equityAt(start - 1) ?? input.startCash;
    const after = equityAt(closed ?? end) ?? before;
    return { shock: k, kind: s.kind, startTick: start, exposed, ticksToClose: closed === null ? null : closed - start, loss: exposed ? before - after : 0n };
  });
}

/** Build the report. calmPnl is the same strategy's P&L under Calm on the same tape, if known. */
export function buildReport(input: RunInput, run: RunResult, calmPnl: bigint | null): Report {
  const fills = run.fills.filter((f): f is Fill => f.kind === "fill");
  const finalEquity = run.equity[run.equity.length - 1]?.equity ?? input.startCash;
  const netPnl = finalEquity - input.startCash;
  const drawdown = maxDrawdown(run.equity);
  const trades = tradesOf(fills);
  const wins = trades.filter((t) => t.pnl > 0n).length;
  const inMarket = run.equity.filter((p) => p.openPositions > 0).length;
  const rejected: Partial<Record<RejectReason, number>> = {};
  for (const f of run.fills) if (f.kind === "rejection") rejected[f.reason] = (rejected[f.reason] ?? 0) + 1;
  const checkList = checks(input, run, drawdown);
  const failed = checkList.filter((c) => !c.passed).length;
  const start = input.startCash > 0n ? input.startCash : 1n;
  const shortfall = (calmPnl ?? 0n) - netPnl;
  const shortfallBps = shortfall > 0n ? (shortfall * 10_000n) / start : 0n;
  const shockPenalty = shortfallBps / 50n > 55n ? 55 : Number(shortfallBps / 50n);
  const score = Math.max(0, Math.min(100, 100 - 15 * failed - shockPenalty));
  return {
    startCash: input.startCash,
    finalEquity,
    netPnl,
    netPnlBps: (netPnl * 10_000n) / start,
    maxDrawdownBps: drawdown,
    slippagePaid: fills.reduce((a, f) => a + f.slippageUsdc, 0n),
    poolFeesPaid: fills.reduce((a, f) => a + f.poolFeeUsdc, 0n),
    networkFeesPaid: fills.reduce((a, f) => a + f.networkFeeUsdc, 0n),
    trades,
    winRateBps: trades.length === 0 ? 0n : (BigInt(wins) * 10_000n) / BigInt(trades.length),
    timeInMarketBps: run.equity.length === 0 ? 0n : (BigInt(inMarket) * 10_000n) / BigInt(run.equity.length),
    rejected,
    checks: checkList,
    shockReactions: reactions(input, run, trades),
    stressScore: score,
    stressFormula: STRESS_FORMULA,
  };
}

/** Canonical JSON: keys sorted, no whitespace, bigints as decimal strings (SPEC.md MN-SOL-1). */
export function canonicalJson(value: unknown): string {
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v: unknown) => canonicalJson(v)).join(",")}]`;
  if (value instanceof Map) return canonicalJson(Object.fromEntries(value));
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** At most `max` points, evenly spaced, always keeping the first and last. */
export function downsample<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return [...points];
  if (max < 2) return points.slice(0, Math.max(max, 0));
  const out: T[] = [];
  const step = (points.length - 1) / (max - 1);
  for (let i = 0; i < max; i += 1) {
    const p = points[Math.round(i * step)];
    if (p !== undefined) out.push(p);
  }
  return out;
}

/** A short plain-English timeline of what mattered (explain_run). */
export function explain(input: RunInput, run: RunResult, report: Report, label: (pool: PoolId) => string): string[] {
  const lines: string[] = [];
  for (const e of run.events) {
    switch (e.type) {
      case "shock_start": {
        const s = input.shocks[e.shock];
        if (s !== undefined) lines.push(`tick ${e.tick}: ${s.kind.replaceAll("_", " ")} on ${shockPools(s).map(label).join(", ")}`);
        break;
      }
      case "entry":
        lines.push(`tick ${e.tick}: entry on ${label(e.pool)} for ${usdc(e.usdc).text}${e.stale ? " (on stale data)" : ""}`);
        break;
      case "exit":
        lines.push(`tick ${e.tick}: exit ${label(e.pool)} (${e.reason.replaceAll("_", " ")})${e.stale ? " (on stale data)" : ""}`);
        break;
      case "halt":
        lines.push(`tick ${e.tick}: drawdown ${pctText(e.drawdownBps)} hit the limit; trading halted`);
        break;
    }
  }
  for (const t of report.trades) lines.push(`trade ${label(t.pool)} ticks ${t.openTick}-${t.closeTick}: ${usdc(t.pnl).text}`);
  lines.push(`net P&L ${usdc(report.netPnl).text} (${pctText(report.netPnlBps)}), max drawdown ${pctText(report.maxDrawdownBps)}, stress score ${report.stressScore}`);
  return lines;
}
