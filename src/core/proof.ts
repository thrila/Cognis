import { runBacktest, timeline, type BacktestInput, type BacktestResult, type Market } from "./backtest.js";
import type { Policy } from "./guardrails.js";
import { edgeOf, rMultiples, sizeByEdge, type Edge, type Sizing } from "./sizing.js";

// The validation loop, SPEC.md "Validation". The tape is cut in time order:
//
//   | block 1 | block 2 | block 3 | block 4 | sealed |
//   round 1: size on 1, test on 2.  round 2: size on 1-2, test on 3.  round 3: size on 1-3, test on 4.
//
// Rules never change between pieces; only the risk per trade is set on the training part. The
// sealed piece is played once, last, and only if the test pieces together made money (MN-VAL-1).

const SEALED_BPS = 2_000;
const BLOCKS = 4;
export const MIN_TEST_TRADES = 10;
export const MIN_SEALED_TRADES = 3;
const CURVE_POINTS = 60;

/** Where the sealed piece starts. Everything a person or agent sees elsewhere stops before it. */
export const sealedFrom = (count: number): number => count - Math.floor((count * SEALED_BPS) / 10_000);
/** The same moment for every market, so none shows what another keeps back (MN-SF-7). */
export function beforeSeal<M extends Pick<Market, "candles">>(markets: readonly M[]): M[] {
  const times = timeline(markets);
  return upTo(markets, times[sealedFrom(times.length)] ?? Infinity);
}
const upTo = <M extends Pick<Market, "candles">>(markets: readonly M[], time: number): M[] => markets.map((m) => ({ ...m, candles: m.candles.filter((c) => c.time < time) }));

export interface Round {
  readonly trainFrom: number;
  readonly testFrom: number;
  readonly testTo: number;
  readonly sizing: Sizing;
  readonly test: Edge;
  readonly returnBps: number;
  readonly breached: boolean;
  /** Equity on the test piece, bps of its start. */
  readonly curve: readonly { readonly at: number; readonly bps: number }[];
}

export type ProofFailure = "test_too_few" | "test_lost" | "test_breached" | "sealed_too_few" | "sealed_lost" | "sealed_breached";

export interface Proof {
  readonly passed: boolean;
  readonly failures: readonly ProofFailure[];
  readonly rounds: readonly Round[];
  /** All test pieces together: every one of these trades came after the bars that sized it. */
  readonly test: Edge;
  /** What a deployment may risk, from the test trades only. */
  readonly sizing: Sizing;
  readonly sealedFrom: number;
  readonly to: number;
  /** Null: the test pieces failed, so the sealed piece was not played. */
  readonly sealed: { readonly edge: Edge; readonly returnBps: number; readonly breached: boolean } | null;
}

const returnOf = (r: BacktestResult): number => Number((r.netPnl * 10_000n) / (r.finalEquity - r.netPnl));

export function prove(input: BacktestInput): Proof {
  const { playbook, policy, markets } = input;
  const times = timeline(markets);
  const cap = Math.min(playbook.riskBps, policy.risk_per_trade_bps);
  const seal = sealedFrom(times.length);
  const cut = (block: number): number => Math.floor((seal * block) / BLOCKS);
  const time = (i: number): number => times[i] ?? 0;
  /** Trades bars [from, to); the bars before `from` only feed the indicators. */
  const play = (from: number, to: number, riskBps: number): { r: BacktestResult; scores: number[] } => {
    const sized: Policy = { ...policy, risk_per_trade_bps: riskBps };
    const r = runBacktest({ ...input, policy: sized, markets: to >= times.length ? markets : upTo(markets, time(to)), from: time(from) });
    return { r, scores: rMultiples(r.trades) };
  };

  const rounds: Round[] = [];
  const pooled: number[] = [];
  for (let k = 1; k < BLOCKS; k += 1) {
    const sizing = sizeByEdge(play(0, cut(k), cap).scores, cap);
    const test = play(cut(k), cut(k + 1), sizing.riskBps);
    pooled.push(...test.scores);
    const start = test.r.finalEquity - test.r.netPnl;
    const every = Math.max(1, Math.ceil(test.r.curve.length / CURVE_POINTS));
    rounds.push({
      trainFrom: time(0),
      testFrom: time(cut(k)),
      testTo: test.r.to,
      sizing,
      test: edgeOf(test.scores),
      returnBps: returnOf(test.r),
      breached: test.r.verdict === "breached",
      curve: test.r.curve.filter((_, i) => i % every === 0 || i === test.r.curve.length - 1).map((c) => ({ at: c.at, bps: Number(((c.equity - start) * 10_000n) / start) })),
    });
  }

  const test = edgeOf(pooled);
  const sizing = sizeByEdge(pooled, cap);
  const failures: ProofFailure[] = [];
  if (test.trades < MIN_TEST_TRADES) failures.push("test_too_few");
  if (test.expectancy <= 0 && test.trades > 0) failures.push("test_lost");
  if (rounds.some((r) => r.breached)) failures.push("test_breached");
  const base = { rounds, test, sizing, sealedFrom: time(seal), to: (rounds.at(-1)?.testTo ?? 0) };
  if (failures.length > 0) return { ...base, passed: false, failures, sealed: null };

  const last = play(seal, times.length, sizing.riskBps);
  const edge = edgeOf(last.scores);
  const breached = last.r.verdict === "breached";
  if (edge.trades < MIN_SEALED_TRADES) failures.push("sealed_too_few");
  if (edge.expectancy <= 0 && edge.trades > 0) failures.push("sealed_lost");
  if (breached) failures.push("sealed_breached");
  return { ...base, to: last.r.to, passed: failures.length === 0, failures, sealed: { edge, returnBps: returnOf(last.r), breached } };
}
