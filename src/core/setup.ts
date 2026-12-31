import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";
import { brackets } from "./decide.js";
import { paperClose, paperOpen, openPaper } from "./paper.js";
import { DAY_MS } from "./script/day.js";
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
  /** What distances from it are counted in. */
  readonly unit: Unit;
}
interface Unit {
  readonly id: string;
  readonly code: string;
  /** As it is written after a number, and said on its own. */
  readonly mark: string;
  readonly name: string;
}
const SIGMA: Unit = { id: "unit_sigma", code: "day_sigma()", mark: "σ", name: "σ" };
const ATR: Unit = { id: "unit_atr", code: "atr(14)", mark: " ATR", name: "ATR" };
const UNITS = [SIGMA, ATR];
const band = (k: number): Level => {
  const sign = k < 0 ? "−" : "+";
  return k === 0
    ? { id: "vwap", code: "day_vwap()", name: "day's VWAP", short: "VWAP", today: true, unit: SIGMA }
    : { id: `vwap${k < 0 ? "-" : "+"}${String(Math.abs(k))}`, code: `day_vwap(${String(k)})`, name: `${sign}${String(Math.abs(k))}σ band of the day's VWAP`, short: `${sign}${String(Math.abs(k))}σ band`, today: true, unit: SIGMA };
};
/** How many days back an untouched price is looked for: as far as a file on those bars may look. */
const REACH: Readonly<Record<Timeframe, number>> = { "5m": 1, "15m": 5, "1h": 5, "4h": 0 };
const dayLevels = (timeframe: Timeframe): readonly Level[] =>
  timeframe === "4h"
    ? []
    : [
        ...[-3, -2, -1, 0, 1, 2, 3].map(band),
        { id: "poc", code: "day_poc()", name: "day's most-traded price so far", short: "day's POC", today: true, unit: SIGMA },
        { id: "value_high", code: "day_value_high()", name: "top of the day's value area so far", short: "day's value high", today: true, unit: SIGMA },
        { id: "value_low", code: "day_value_low()", name: "bottom of the day's value area so far", short: "day's value low", today: true, unit: SIGMA },
        { id: "prev_vwap", code: "prev_day(day_vwap())", name: "closing VWAP of the day before", short: "last VWAP", today: false, unit: SIGMA },
        { id: "prev_poc", code: "prev_day(day_poc())", name: "most-traded price of the day before", short: "last POC", today: false, unit: SIGMA },
        { id: "prev_value_high", code: "prev_day(day_value_high())", name: "top of the value area of the day before", short: "last value high", today: false, unit: SIGMA },
        { id: "prev_value_low", code: "prev_day(day_value_low())", name: "bottom of the value area of the day before", short: "last value low", today: false, unit: SIGMA },
        { id: "naked_poc", code: `naked_poc(${String(REACH[timeframe])})`, name: `nearest most-traded price of the last ${REACH[timeframe] === 1 ? "day" : `${String(REACH[timeframe])} days`} not touched since`, short: "untouched POC", today: false, unit: SIGMA },
      ];

const line = (id: string, code: string, name: string, short: string): Level => ({ id, code, name, short, today: false, unit: ATR });
/** Lines of any chart, on any bars. The high and low are of the bars before, so that a bar can break them. */
const CHART_LINES: readonly Level[] = [
  ...[20, 50, 200].map((n) => line(`ema${String(n)}`, `ema(close, ${String(n)})`, `${String(n)}-bar moving average`, `${String(n)} EMA`)),
  ...[20, 55].flatMap((n) => [line(`high${String(n)}`, `highest(high, ${String(n)})[1]`, `high of the last ${String(n)} bars`, `${String(n)}-bar high`), line(`low${String(n)}`, `lowest(low, ${String(n)})[1]`, `low of the last ${String(n)} bars`, `${String(n)}-bar low`)]),
];
/** The lines that are looked for by themselves. Any other line of the language can be named: ownLine. */
export const levelsFor = (timeframe: Timeframe): readonly Level[] => [...dayLevels(timeframe), ...CHART_LINES];
/** A line someone wrote themselves, in the words of a strategy file. */
export const ownLine = (code: string): Level => line("own", code, `line ${code}`, "chosen line");

const PER_FILE = 6;
const probes = new Map<Timeframe, readonly Script[]>();
/** Files that say nothing but where the lines stand. */
function probe(timeframe: Timeframe, own: Level | null): readonly Script[] {
  const kept = probes.get(timeframe);
  const read = (some: readonly { readonly id: string; readonly code: string }[]): Script => {
    const r = readScript(`name = "Levels"\nuniverse = ["ANY"]\ntimeframe = "${timeframe}"\n${some.map((l) => `plot(${l.code}, label="${l.id}")`).join("\n")}\n\ndef on_bar():\n    go_long(stop=1)\n`);
    if (!r.ok) throw new Error(r.issue.message);
    return r.script;
  };
  // Apart, so that a day with a hole takes only its own levels away.
  const groups = [dayLevels(timeframe), CHART_LINES, UNITS.filter((u) => u !== SIGMA || timeframe !== "4h")];
  const made = kept ?? groups.flatMap((g) => Array.from({ length: Math.ceil(g.length / PER_FILE) }, (_, k) => read(g.slice(k * PER_FILE, (k + 1) * PER_FILE))));
  probes.set(timeframe, made);
  return own === null ? made : [...made, read([own])];
}

/** How a bar may use a line: come back from it, or go through it. */
export const WAYS = ["bounce", "break"] as const;
export type Way = (typeof WAYS)[number];
export interface Near {
  readonly level: string;
  readonly name: string;
  readonly price: number;
  /** From the line to the end of the bar's wick, in price: above zero when it stopped short, below when it went through. */
  readonly off: number;
  /** The same in the line's own unit. */
  readonly units: number;
  readonly unit: string;
  /** What the bar did there, as it closed; empty when it closed on the wrong side. */
  readonly did: readonly Way[];
}
/** Further than this from a line, in its unit, is not near it. */
export const NEAR = 0.5;
/** The lines a marked bar reached or broke, as they stood when it closed (MN-DL-1): nearest first. A day with a hole gives none of its levels (MN-DL-2). */
export function nearest(candles: readonly Candle[], i: number, side: Side, timeframe: Timeframe, own: Level | null = null): readonly Near[] {
  const tape = tapeOf(candles);
  const [low, high, close, was] = [tape.low[i], tape.high[i], tape.close[i], tape.close[i - 1]];
  if (low === undefined || high === undefined || close === undefined || was === undefined) return [];
  const at = new Map(probe(timeframe, own).flatMap((s) => s.look(tape, i - 1, i, "ANY").plots.map((p) => [p.label, p.values] as const)));
  const up = side === "long" ? 1 : -1;
  return [...levelsFor(timeframe), ...(own === null ? [] : [own])]
    .flatMap((l): Near[] => {
      const [before, price] = at.get(l.id) ?? [];
      const unit = at.get(l.unit.id)?.[1] ?? null;
      if (price == null || unit === null || !(unit > 0)) return [];
      const off = side === "long" ? low - price : price - high;
      const units = off / unit;
      const past = up * (close - price) > 0;
      const crossed = past && before != null && up * (was - before) <= 0;
      if (Math.abs(units) > NEAR && !crossed) return [];
      return [{ level: l.id, name: l.name, price, off, units, unit: l.unit.name, did: [...(past && units <= NEAR ? (["bounce"] as const) : []), ...(crossed ? (["break"] as const) : [])] }];
    })
    .sort((a, b) => Math.abs(a.units) - Math.abs(b.units));
}

/** How a trade ends. */
export interface Exits {
  /** How far past the wick the stop sits, in the line's unit. */
  readonly room: number;
  /** Target, in times the stop. */
  readonly reward: number;
  /** Bars before it is closed anyway. */
  readonly hold: number;
}
export const usualExits = (timeframe: Timeframe): Exits => ({ room: 0.5, reward: 1.5, hold: DAY_MS / BAR_MS[timeframe] });
export interface DraftOf {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly side: Side;
  readonly level: Level;
  readonly way: Way;
  /** How far short of the line still counts for a bounce, in its unit. */
  readonly reach: number;
  readonly exits: Exits;
}
/** The least reach that takes in every mark that came back, in steps of 0.05. */
export const reachOf = (near: readonly Near[]): number => Math.min(NEAR, Math.max(0.05, Math.ceil(Math.max(0, ...near.filter((n) => n.did.includes("bounce")).map((n) => n.units)) * 20 - 1e-9) / 20));

const FROM_HOUR = 2;
const heldFor = (d: DraftOf): string => {
  const ms = d.exits.hold * BAR_MS[d.timeframe];
  const [n, unit] = ms % DAY_MS === 0 ? [ms / DAY_MS, "day"] : ms % 3_600_000 === 0 ? [ms / 3_600_000, "hour"] : [ms / 60_000, "minute"];
  return `${String(n)} ${unit}${n === 1 ? "" : "s"}`;
};
export function wordsOf(d: DraftOf): string {
  const long = d.side === "long";
  const { mark } = d.level.unit;
  const when = d.level.today ? ` From 0${String(FROM_HOUR)}:00 UTC, once the day has something behind it.` : "";
  const does =
    d.way === "break"
      ? `closes ${long ? "above" : "below"} the ${d.level.name}, after one that did not`
      : `${long ? "dips" : "rises"} to within ${String(d.reach)}${mark} of the ${d.level.name}, or through it, and closes back ${long ? "above" : "below"} it`;
  return `${long ? "Buy" : "Sell short"} ${d.symbol} when a ${d.timeframe} bar ${does}.${when} Stop ${String(d.exits.room)}${mark} past the wick. Target ${String(d.exits.reward)} times the stop. Out after ${heldFor(d)}.`;
}
/** A file that says it. Its numbers are variables, so they can be tried and changed. */
export function draftOf(d: DraftOf): string {
  const long = d.side === "long";
  const { code: unit, name } = d.level.unit;
  const breaks = d.way === "break";
  const [test, said] = breaks
    ? [long ? "close > level and close[1] <= level[1]" : "close < level and close[1] >= level[1]", "broke the line"]
    : [long ? "low <= level + reach * unit and close > level" : "high >= level - reach * unit and close < level", "held the line"];
  return `"""${wordsOf(d)}"""

name = "${d.symbol} ${breaks ? "through" : long ? "off" : "under"} the ${d.level.short}"
universe = ["${d.symbol}"]
timeframe = "${d.timeframe}"

${breaks ? "" : `reach = param(${String(d.reach)}, min=0, max=1, step=0.05, label="How near counts, in ${name}")\n`}room = param(${String(d.exits.room)}, min=0, max=3, step=0.1, label="Stop past the wick, in ${name}")
reward = param(${String(d.exits.reward)}, min=0.5, max=5, step=0.1, label="Target, times the stop")

level = ${d.level.code}
unit = ${unit}
plot(level, label="The line")


def on_bar():
    ready = signal("${said}", ${test})
    if ${d.level.today ? `hour >= ${String(FROM_HOUR)} and ` : ""}ready:
        stop = max(0.1, min(15, pct(${long ? "close - low" : "high - close"} + room * unit)))
        ${long ? "go_long" : "go_short"}(stop=stop, target=min(75, stop * reward), hold=${String(d.exits.hold)})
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
