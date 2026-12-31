import { z } from "zod";
import { exactUsd, price, size } from "../model/fixed.js";
import { BAR_MS, ProgramJson, TIMEFRAMES, type Candle } from "../model/venue.js";
import type { BacktestResult } from "./backtest.js";
import { PolicyInput } from "./guardrails.js";

// A backtest's record: everything needed to run it again and see whether it says the same
// (SPEC.md "Backtests anyone can check").

/** Raise it when the same inputs give another result: the pinned test in record.test.ts says when (MN-VF-3). */
export const ENGINE = 1;
export const FORMAT = "cognis-backtest/1";
/** The longest record a check will play: a whole history, with room for bars that were missing. */
export const MAX_RECORD_BARS = 3_200;

/** Bars exactly as the CSV download has them, so its SHA-256 can be worked out without Cognis. */
export const CSV_HEAD = "time,open,high,low,close\n";
const CSV_HEAD_VOLUME = "time,open,high,low,close,volume\n";
export const csvHead = (volume: boolean): string => (volume ? CSV_HEAD_VOLUME : CSV_HEAD);
export const csvLine = (c: Candle, text: (v: bigint) => string = price, volume = false): string =>
  `${new Date(c.time).toISOString()},${text(c.open)},${text(c.high)},${text(c.low)},${text(c.close)}${volume ? `,${c.volume === undefined ? "" : text(c.volume)}` : ""}\n`;
/** `volume` for a strategy that reads it: only then is it part of what the test ran on, so older records keep their SHA-256. */
export const csvOf = (candles: readonly Candle[], volume = false): string => csvHead(volume) + candles.map((c) => csvLine(c, price, volume)).join("");

const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Ms = z.number().int().min(0).max(8_640_000_000_000_000);
const Rules = ProgramJson.refine((r) => r.accountSize > 0n && r.accountSize <= 10n ** 15n && r.fee >= 0n && [r.dailyLossBps, r.maxDrawdownBps, r.profitTargetBps].every((v) => v > 0 && v <= 1_000_000), "account rules that could be a real account's");
export const RecordBody = z.strictObject({
  format: z.literal(FORMAT),
  engine: z.number().int().min(1),
  /** The strategy as it was saved or sent: a file with its values and markets. */
  strategy: z.unknown(),
  timeframe: z.enum(TIMEFRAMES),
  program: Rules,
  policy: PolicyInput,
  /** Trades open from `from`; bars up to `to` were read. */
  period: z.strictObject({ from: Ms, to: Ms }),
  bars: z
    .array(z.strictObject({ symbol: z.string().regex(/^[A-Z0-9]{1,16}$/), max_leverage: z.number().min(0).max(1_000), from: Ms, to: Ms, count: z.number().int().min(1).max(MAX_RECORD_BARS), sha256: Hash }))
    .min(1)
    .max(10),
  result: z.strictObject({ verdict: z.string(), net_pnl: z.string(), final_equity: z.string(), wins: z.number().int(), worst_drawdown_bps: z.number(), worst_day_bps: z.number(), trades: z.array(z.strictObject({ symbol: z.string(), side: z.string(), opened_at: Ms, closed_at: Ms, entry: z.string(), exit: z.string(), size: z.string(), pnl: z.string(), reason: z.string() })).max(MAX_RECORD_BARS) }),
});
export type RecordBody = z.output<typeof RecordBody>;
export const BacktestRecord = RecordBody.extend({ fingerprint: Hash });

/** The numbers a check compares: every trade, and what they came to. */
export const resultOf = (r: BacktestResult): RecordBody["result"] => ({
  verdict: r.verdict,
  net_pnl: exactUsd(r.netPnl),
  final_equity: exactUsd(r.finalEquity),
  wins: r.wins,
  worst_drawdown_bps: r.worstDrawdownBps,
  worst_day_bps: r.worstDayBps,
  trades: r.trades.map((t) => ({ symbol: t.symbol, side: t.side, opened_at: t.openedAt, closed_at: t.closedAt, entry: price(t.entry), exit: price(t.exit), size: size(t.size), pnl: exactUsd(t.pnl), reason: t.reason })),
});

/** Where a market's bars start and end, as its CSV download is asked for. */
export function rangeOf(candles: readonly Candle[], timeframe: (typeof TIMEFRAMES)[number]): { from: number; to: number; count: number } | null {
  const [first, last] = [candles[0], candles.at(-1)];
  return first === undefined || last === undefined ? null : { from: first.time, to: last.time + BAR_MS[timeframe], count: candles.length };
}
