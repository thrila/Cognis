import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";
import { brackets } from "./decide.js";
import { paperClose, paperOpen, openPaper } from "./paper.js";
import { DAY_MS, dayLines } from "./script/day.js";
import { readScript, type Script } from "./script/script.js";
import { tapeOf } from "./script/tape.js";

// From bars someone marked on a chart to a rule (SPEC.md "Day levels, and a strategy from a marked
// chart"): which levels stood near each bar as it closed, a file drafted from the one that is
// picked, and every time that file was true. It reads levels only through the language, so what is
// offered, drawn and traded is one number (MN-DL-3). Nothing here saves or starts anything (MN-DL-4).

export type Side = "long" | "short";
export interface Mark {
  readonly time: number;
  readonly side: Side;
}
interface Level {
  readonly id: string;
  /** As it is written in a file. */
  readonly code: string;
  /** As it is said, after "the". */
  readonly name: string;
  /** For a file's name. */
  readonly short: string;
  /** It moves through the day, so the first hours say little. */
  readonly today: boolean;
}
const band = (k: number): Level => {
  const sign = k < 0 ? "−" : "+";
  return k === 0
    ? { id: "vwap", code: "day_vwap()", name: "day's VWAP", short: "VWAP", today: true }
    : { id: `vwap${k < 0 ? "-" : "+"}${String(Math.abs(k))}`, code: `day_vwap(${String(k)})`, name: `${sign}${String(Math.abs(k))}σ band of the day's VWAP`, short: `${sign}${String(Math.abs(k))}σ band`, today: true };
};
/** How many days back an untouched price is looked for: as far as a file on those bars may look. */
const REACH: Readonly<Record<Timeframe, number>> = { "5m": 1, "15m": 5, "1h": 5, "4h": 0 };
export const levelsFor = (timeframe: Timeframe): readonly Level[] =>
  timeframe === "4h"
    ? []
    : [
        ...[-3, -2, -1, 0, 1, 2, 3].map(band),
        { id: "poc", code: "day_poc()", name: "day's most-traded price so far", short: "day's POC", today: true },
        { id: "value_high", code: "day_value_high()", name: "top of the day's value area so far", short: "day's value high", today: true },
        { id: "value_low", code: "day_value_low()", name: "bottom of the day's value area so far", short: "day's value low", today: true },
        { id: "prev_vwap", code: "prev_day(day_vwap())", name: "closing VWAP of the day before", short: "last VWAP", today: false },
        { id: "prev_poc", code: "prev_day(day_poc())", name: "most-traded price of the day before", short: "last POC", today: false },
        { id: "prev_value_high", code: "prev_day(day_value_high())", name: "top of the value area of the day before", short: "last value high", today: false },
        { id: "prev_value_low", code: "prev_day(day_value_low())", name: "bottom of the value area of the day before", short: "last value low", today: false },
        { id: "naked_poc", code: `naked_poc(${String(REACH[timeframe])})`, name: `nearest most-traded price of the last ${REACH[timeframe] === 1 ? "day" : `${String(REACH[timeframe])} days`} not touched since`, short: "untouched POC", today: false },
      ];

const PER_FILE = 8;
const probes = new Map<Timeframe, readonly Script[]>();
/** Files that say nothing but where the levels stand. */
function probe(timeframe: Timeframe): readonly Script[] {
  const kept = probes.get(timeframe);
  if (kept !== undefined) return kept;
  const all = levelsFor(timeframe);
  const made = Array.from({ length: Math.ceil(all.length / PER_FILE) }, (_, k) => {
    const some = all.slice(k * PER_FILE, (k + 1) * PER_FILE);
    const r = readScript(`name = "Levels"\nuniverse = ["ANY"]\ntimeframe = "${timeframe}"\n${some.map((l) => `plot(${l.code}, label="${l.id}")`).join("\n")}\n\ndef on_bar():\n    go_long(stop=1)\n`);
    if (!r.ok) throw new Error(r.issue.message);
    return r.script;
  });
  probes.set(timeframe, made);
  return made;
}

export interface Near {
  readonly level: string;
  readonly name: string;
  readonly price: number;
  /** From the level to the end of the bar's wick, in price: above zero when it stopped short, below when it went through. */
  readonly off: number;
  /** The same in standard deviations of the day so far. */
  readonly sigmas: number;
  /** Whether the bar closed back on the side of the trade. */
  readonly held: boolean;
}
/** Further than this from a level, in deviations, is not near it. */
export const NEAR = 0.5;
/** The levels a marked bar reached, as they stood when it closed (MN-DL-1): nearest first. Null when that day has none (MN-DL-2). */
export function nearest(candles: readonly Candle[], i: number, side: Side, timeframe: Timeframe): readonly Near[] | null {
  const tape = tapeOf(candles);
  const [low, high, close, sigma] = [tape.low[i], tape.high[i], tape.close[i], timeframe === "4h" ? undefined : dayLines(tape, BAR_MS[timeframe]).sigma[i]];
  if (low === undefined || high === undefined || close === undefined || sigma === undefined || !(sigma > 0)) return null;
  const at = new Map(probe(timeframe).flatMap((s) => s.look(tape, i, i, "ANY").plots.map((p) => [p.label, p.values[0] ?? null] as const)));
  return levelsFor(timeframe)
    .flatMap((l): Near[] => {
      const price = at.get(l.id) ?? null;
      if (price === null) return [];
      const off = side === "long" ? low - price : price - high;
      return [{ level: l.id, name: l.name, price, off, sigmas: off / sigma, held: side === "long" ? close > price : close < price }];
    })
    .filter((n) => Math.abs(n.sigmas) <= NEAR)
    .sort((a, b) => Math.abs(a.sigmas) - Math.abs(b.sigmas));
}

export interface DraftOf {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly side: Side;
  readonly level: Level;
  /** How far short of the level still counts, in deviations. */
  readonly reach: number;
}
/** The least reach that takes in every mark that held, in steps of 0.05. */
export const reachOf = (near: readonly Near[]): number => Math.min(NEAR, Math.max(0.05, Math.ceil(Math.max(0, ...near.filter((n) => n.held).map((n) => n.sigmas)) * 20 - 1e-9) / 20));

const FROM_HOUR = 2;
export function wordsOf(d: DraftOf): string {
  const long = d.side === "long";
  const when = d.level.today ? ` From 0${String(FROM_HOUR)}:00 UTC, once the day has something behind it.` : "";
  return `${long ? "Buy" : "Sell short"} ${d.symbol} when a ${d.timeframe} bar ${long ? "dips" : "rises"} to within ${String(d.reach)}σ of the ${d.level.name}, or through it, and closes back ${long ? "above" : "below"} it.${when} Stop half a σ past the wick. Target 1.5 times the stop. Out after a day.`;
}
/** A file that says it. Its numbers are variables, so they can be tried and changed. */
export function draftOf(d: DraftOf): string {
  const long = d.side === "long";
  const reaches = long ? "low <= level + near and close > level" : "high >= level - near and close < level";
  return `"""${wordsOf(d)}"""

name = "${d.symbol} ${long ? "off" : "under"} the ${d.level.short}"
universe = ["${d.symbol}"]
timeframe = "${d.timeframe}"

reach = param(${String(d.reach)}, min=0, max=1, step=0.05, label="How near counts, in deviations")
room = param(0.5, min=0, max=3, step=0.1, label="Stop past the wick, in deviations")
reward = param(1.5, min=0.5, max=5, step=0.1, label="Target, times the stop")

level = ${d.level.code}
plot(level, label="The level")


def on_bar():
    near = reach * day_sigma()
    held = signal("held the level", ${reaches})
    if ${d.level.today ? `hour >= ${String(FROM_HOUR)} and ` : ""}held:
        stop = max(0.1, min(15, pct(${long ? "close - low" : "high - close"} + room * day_sigma())))
        ${long ? "go_long" : "go_short"}(stop=stop, target=min(75, stop * reward), hold=${String(DAY_MS / BAR_MS[d.timeframe])})
`;
}

export interface Time {
  /** The bar that made the rule true. */
  readonly time: number;
  readonly side: Side;
  readonly entry: bigint;
  readonly exit: bigint | null;
  /** Percent of the trade after fees and slippage; null while it had not ended. */
  readonly pct: number | null;
}
/** Enough of a trade that rounding to a millionth of a dollar does not show. */
const STAKE = 1_000_000_000_000n;
/**
 * Every bar on which the file would trade if it held nothing, each judged by itself: in at the next
 * open, out at the stop, the target or the end of its hold. A bar that reaches both is a loss.
 * Fees and slippage are the ones a backtest charges.
 */
export function everyTime(script: Script, candles: readonly Candle[], symbol: string): readonly Time[] {
  const tape = tapeOf(candles);
  const out: Time[] = [];
  for (let i = script.need; i < candles.length; i += 1) {
    const act = script.judge(tape, i, symbol, null);
    const [bar, next] = [candles[i], candles[i + 1]];
    if (act.kind !== "go" || bar === undefined || next === undefined) continue;
    const { side, stopBps, takeBps, holdBars } = act.ask;
    const long = side === "long";
    const opened = paperOpen(openPaper(STAKE, next.time), { symbol, side, size: (STAKE * 100_000_000n) / next.open }, next.open, next.time);
    if (opened === null) continue;
    const entry = opened.fill.price;
    const { stop, take } = brackets({ side, stopBps, takeBps }, entry);
    let exit: bigint | null = null;
    let when = next.time;
    for (let k = i + 1; k < candles.length && exit === null; k += 1) {
      const c = candles[k];
      if (c === undefined) break;
      when = c.time;
      if (holdBars !== null && k - i > holdBars) exit = c.open;
      else if (long ? c.low <= stop : c.high >= stop) exit = long ? (c.open < stop ? c.open : stop) : c.open > stop ? c.open : stop;
      else if (take !== null && (long ? c.high >= take : c.low <= take)) exit = take;
    }
    const closed = exit === null ? null : paperClose(opened.account, exit, when);
    const pnl = closed?.fill.pnl ?? null;
    out.push({ time: bar.time, side, entry, exit: closed?.fill.price ?? null, pct: pnl === null ? null : Number((pnl * 1_000_000n) / STAKE) / 10_000 });
  }
  return out;
}
