import { ScriptError } from "./lexer.js";
import type { At } from "./parser.js";
import { DAY_MS, dayLines, lastOfDayBefore, nakedPoc, type DayLines } from "./day.js";
import * as T from "./tape.js";
import { type Ask, asker, type Budget, MAX_NOTES, reader, type Line, type Run, type Val } from "./values.js";

// Everything a strategy file can use without writing it itself (MN-SF-1: nothing else exists).

export interface Given {
  readonly at: At;
  readonly args: readonly Val[];
  readonly named: ReadonlyMap<string, Val>;
}
export const MAX_LENGTH = 300;

const price = (key: string, read: (t: T.Tape) => T.Values): Line => ({ kind: "line", key, need: 0, values: read });
const HOUR = 3_600_000;
const made = (key: string, of: (t: T.Tape) => (i: number) => number): Line => ({ kind: "line", key, need: 0, values: (t) => t.line(key, of) });

export const NAMES: ReadonlyMap<string, Val> = new Map<string, Val>([
  ["open", price("open", (t) => t.open)],
  ["high", price("high", (t) => t.high)],
  ["low", price("low", (t) => t.low)],
  ["close", price("close", (t) => t.close)],
  ["volume", price("volume", (t) => t.volume)],
  ["hl2", made("hl2", (t) => (i) => (T.at(t.high, i) + T.at(t.low, i)) / 2)],
  ["hlc3", made("hlc3", (t) => (i) => (T.at(t.high, i) + T.at(t.low, i) + T.at(t.close, i)) / 3)],
  // UTC, of the bar's opening. The first of January 1970 was a Thursday; Monday is 0.
  ["hour", made("hour", (t) => (i) => Math.floor(T.at(t.time, i) / HOUR) % 24)],
  ["weekday", made("weekday", (t) => (i) => (Math.floor(T.at(t.time, i) / (24 * HOUR)) + 3) % 7)],
  ["symbol", { kind: "symbol" }],
]);
export const POSITION: ReadonlyMap<string, Val> = new Map<string, Val>([
  ["open", { kind: "bool", read: (r) => r.side !== 0 }],
  ["side", { kind: "num", read: (r) => r.side }],
  ["bars", { kind: "num", read: (r) => r.held }],
  ["profit", { kind: "num", read: (r) => r.profit }],
]);

export const only = (g: Given, name: string, count: string, ok: boolean): void => {
  if (!ok) throw new ScriptError(g.at, `${name} takes ${count}`);
  const extra = [...g.named.keys()][0];
  if (extra !== undefined) throw new ScriptError(g.at, `${name} takes no \`${extra}=\``);
};
const whole = (g: Given, v: Val | undefined, least: number): number => {
  if (v?.kind !== "const") throw new ScriptError(g.at, "a length must be a number, or a variable set at the top of the file, so the bars it needs are known");
  if (!Number.isInteger(v.value) || v.value < least || v.value > MAX_LENGTH) throw new ScriptError(g.at, `a length must be a whole number from ${String(least)} to ${String(MAX_LENGTH)}`);
  return v.value;
};

type Study = { readonly least: number; readonly need: (n: number) => number; readonly at: (v: T.Values, i: number, n: number) => number };
const STUDIES: ReadonlyMap<string, Study> = new Map<string, Study>([
  ["sma", { least: 1, need: (n) => n - 1, at: T.mean }],
  ["ema", { least: 1, need: (n) => n * T.EMA_SPAN - 1, at: T.ema }],
  ["rsi", { least: 2, need: (n) => n, at: T.rsi }],
  ["stdev", { least: 2, need: (n) => n - 1, at: T.stdev }],
  ["zscore", { least: 2, need: (n) => n - 1, at: T.zscore }],
  ["highest", { least: 1, need: (n) => n - 1, at: T.highest }],
  ["lowest", { least: 1, need: (n) => n - 1, at: T.lowest }],
  ["change", { least: 1, need: (n) => n, at: T.change }],
  ["slope", { least: 2, need: (n) => n - 1, at: T.slope }],
  ["rank", { least: 2, need: (n) => n, at: T.rank }],
  ["sum", { least: 1, need: (n) => n - 1, at: T.total }],
  ["wma", { least: 1, need: (n) => n - 1, at: T.wma }],
  ["median", { least: 1, need: (n) => n - 1, at: T.median }],
  ["efficiency", { least: 2, need: (n) => n, at: T.efficiency }],
  ["since_high", { least: 2, need: (n) => n - 1, at: T.sinceHigh }],
  ["since_low", { least: 2, need: (n) => n - 1, at: T.sinceLow }],
]);

/** Added after files were first saved: a file that already uses one of these names keeps its own. */
export const LATER: ReadonlySet<string> = new Set(["rank", "stoch", "adx", "macd", "upper_band", "lower_band", "signal", "plot", "note",
  "sum", "wma", "median", "quantile", "efficiency", "since_high", "since_low", "corr", "beta", "pressure", "range_vol", "count", "since", "value_when", "exp", "sign", "floor", "ceil", "round", "sin", "cos", "tanh", "clip", "volume", "vwap", "money_flow", "day_vwap", "day_sigma", "day_poc", "day_value_high", "day_value_low", "prev_day", "naked_poc", "market"]);
/** Python's round: a half goes to the even neighbour. */
const even = (v: number): number => (Math.abs(v % 1) === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));
const EACH: ReadonlyMap<string, { readonly args: 1 | 2; readonly of: (a: number, b: number) => number }> = new Map([
  ["abs", { args: 1, of: (a: number) => Math.abs(a) }],
  ["sqrt", { args: 1, of: (a: number) => Math.sqrt(a) }],
  ["log", { args: 1, of: (a: number) => Math.log(a) }],
  ["exp", { args: 1, of: (a: number) => Math.exp(a) }],
  ["sign", { args: 1, of: (a: number) => Math.sign(a) }],
  ["floor", { args: 1, of: (a: number) => Math.floor(a) }],
  ["ceil", { args: 1, of: (a: number) => Math.ceil(a) }],
  ["round", { args: 1, of: even }],
  ["sin", { args: 1, of: (a: number) => Math.sin(a) }],
  ["cos", { args: 1, of: (a: number) => Math.cos(a) }],
  ["tanh", { args: 1, of: (a: number) => Math.tanh(a) }],
  ["min", { args: 2, of: (a: number, b: number) => Math.min(a, b) }],
  ["max", { args: 2, of: (a: number, b: number) => Math.max(a, b) }],
] as const);

/** `of` on two values: known now, a line, or worked out each bar, whichever is the most that can be said. */
export function combine(b: Budget, at: At, key: string, x: Val, y: Val, of: (a: number, b: number) => number): Val {
  if (x.kind === "const" && y.kind === "const") {
    const value = of(x.value, y.value);
    if (!Number.isFinite(value)) throw new ScriptError(at, "this cannot be worked out: it divides by zero or is too large");
    return { kind: "const", value };
  }
  if ((x.kind === "line" || x.kind === "const") && (y.kind === "line" || y.kind === "const")) {
    const [p, q] = [b.asLine(x, at), b.asLine(y, at)];
    return b.line(at, `${key}(${p.key},${q.key})`, Math.max(p.need, q.need), 1, (t) => {
      const [u, v] = [p.values(t), q.values(t)];
      return (i) => of(T.at(u, i), T.at(v, i));
    });
  }
  const [p, q] = [reader(b.number(x, at)), reader(b.number(y, at))];
  return {
    kind: "num",
    read: (r) => {
      const v = of(p(r), q(r));
      if (!Number.isFinite(v) && r.bad === 0) r.bad = at.line;
      return v;
    },
  };
}

/** Two values compared at every bar, as 1 and 0. A value that is missing gives no answer rather than a no. */
export function wasOf(b: Budget, at: At, key: string, x: Val, y: Val, of: (a: number, b: number) => boolean): Line {
  const [p, q] = [b.asLine(x, at), b.asLine(y, at)];
  return b.line(at, `${key}(${p.key},${q.key})`, Math.max(p.need, q.need), 1, (t) => {
    const [u, v] = [p.values(t), q.values(t)];
    return (i) => {
      const [m, n] = [T.at(u, i), T.at(v, i)];
      return Number.isFinite(m) && Number.isFinite(n) ? Number(of(m, n)) : NaN;
    };
  });
}

/** The line `back` bars earlier. */
export function earlier(b: Budget, at: At, base: Val, back: Val): Line {
  const line = b.asLine(base, at);
  if (back.kind !== "const" || !Number.isInteger(back.value) || back.value < 0) throw new ScriptError(at, "the number in [ ] is how many bars back: 0, 1, 2 and so on, known before the file runs");
  const n = back.value;
  return b.line(at, `${line.key}[${String(n)}]`, line.need + n, 1, (t) => {
    const v = line.values(t);
    return (i) => T.at(v, i - n);
  });
}

export const STOP = { least: 0.1, most: 20 };
const TARGET = { least: 0.1, most: 100 };
const MAX_HOLD = 1_000;
const TRAIL = { least: 0.1, most: 20 };
const SIZE = { least: 0.1, most: 1 };
const LIMIT = { least: 0, most: 10 };
const MAX_WAIT = 100;
const MAX_BOOK = 0.9;
const ORDER_NAMES = ["stop", "target", "hold", "score", "trail", "size", "limit", "wait", "book", "max_spread", "min_depth", "max_funding", "min_interest"];
/** What may be asked of the market just before an order: its name in a file, in a plan, and its bounds. */
const FACTS = [
  { name: "max_spread", key: "spread", least: 0, most: 1_000 },
  { name: "min_depth", key: "depth", least: 0, most: 1e12 },
  { name: "max_funding", key: "funding", least: -100, most: 100 },
  { name: "min_interest", key: "interest", least: 0, most: 1e12 },
] as const;
/** Other markets one file may read. */
export const MAX_OTHERS = 4;
const SYMBOL = /^[A-Z0-9]{2,20}$/;

function order(b: Budget, g: Given, side: "long" | "short"): Val {
  const name = `go_${side}`;
  if (g.args.length > 0) throw new ScriptError(g.at, `name what you give ${name}, as in ${name}(stop=1.5, target=3)`);
  for (const key of g.named.keys()) if (!ORDER_NAMES.includes(key)) throw new ScriptError(g.at, `${name} takes stop, target, trail, hold, size, limit, wait, book, max_spread, min_depth, max_funding, min_interest and score, not \`${key}\``);
  const get = (key: string): Extract<Val, { kind: "const" | "num" }> | null => {
    const v = g.named.get(key);
    return v === undefined || v.kind === "none" ? null : b.number(v, g.at);
  };
  const [stop, target, hold, score, trail, size] = [get("stop"), get("target"), get("hold"), get("score"), get("trail"), get("size")];
  if (stop === null) throw new ScriptError(g.at, `${name} needs a stop, in percent: ${name}(stop=1.5). Your position size is worked out from it`);
  const [limit, wait, book] = [get("limit"), get("wait"), get("book")];
  if (wait !== null && limit === null) throw new ScriptError(g.at, "wait says how long a limit order rests: give it a limit too, as in limit=0.3, wait=4");
  const line = `Line ${String(g.at.line)}`;
  const percent = (v: number, what: string, lim: { least: number; most: number }): string | null => {
    const bps = Math.round(v * 100);
    return bps >= lim.least * 100 && bps <= lim.most * 100 ? null : `${line} asked for a ${what} of ${v.toFixed(2)}%: it must be from ${String(lim.least)}% to ${String(lim.most)}%.`;
  };
  const most = side === "short" ? { ...TARGET, most: 99 } : TARGET;
  const wrong = (s: number, t: number | null, h: number | null, f: number | null, z: number): string | null =>
    percent(s, "stop", STOP) ??
    (f === null ? null : percent(f, "trail", TRAIL)) ??
    // Written the way round that also refuses a value that is not a number.
    (z >= SIZE.least && z <= SIZE.most ? null : `${line} asked for a size of ${String(z)}: it must be from ${String(SIZE.least)} to ${String(SIZE.most)}, a share of risk_per_trade.`) ?? (t === null ? null : percent(t, "target", most)) ?? (h === null || (Number.isInteger(h) && h >= 1 && h <= MAX_HOLD) ? null : `${line} asked to hold for ${String(h)} bars: it must be a whole number from 1 to ${String(MAX_HOLD)}.`);
  /** The same for the entry. */
  const wrongEntry = (l: number, w: number, k: number): string | null =>
    percent(l, "limit", LIMIT) ??
    (Number.isInteger(w) && w >= 1 && w <= MAX_WAIT ? null : `${line} asked to wait for ${String(w)} bars: it must be a whole number from 1 to ${String(MAX_WAIT)}.`) ??
    (k >= 0 && k <= MAX_BOOK ? null : `${line} asked for a book of ${String(k)}: it must be from 0 to ${String(MAX_BOOK)}.`);
  const asked = FACTS.flatMap((f) => {
    const v = get(f.name);
    if (v === null) return [];
    if (v.kind === "const" && !(v.value >= f.least && v.value <= f.most)) throw new ScriptError(g.at, `${f.name} must be from ${String(f.least)} to ${String(f.most)}`);
    return [{ ...f, read: reader(v) }];
  });
  const wrongFacts = (all: readonly { readonly name: string; readonly least: number; readonly most: number; readonly value: number }[]): string | null => {
    const bad = all.find((a) => !(a.value >= a.least && a.value <= a.most));
    return bad === undefined ? null : `${line} asked for a ${bad.name} of ${String(bad.value)}: it must be from ${String(bad.least)} to ${String(bad.most)}.`;
  };
  // What is known already is checked already.
  const known = (v: ReturnType<typeof get>, or: number): number => (v?.kind === "const" ? v.value : or);
  const early = wrong(known(stop, 1), target === null ? null : known(target, 1), hold === null ? null : known(hold, 1), trail === null ? null : known(trail, 1), size === null ? 1 : known(size, 1)) ?? wrongEntry(limit === null ? 0 : known(limit, 0), wait === null ? 1 : known(wait, 1), book === null ? 0 : known(book, 0));
  if (early !== null) throw new ScriptError(g.at, early.slice(line.length + 1));
  b.sides.add(side);
  if (limit !== null) b.uses.add("limit");
  if (book !== null) b.uses.add("book");
  if (asked.length > 0) b.uses.add("facts");
  const entry = { limit: limit === null ? null : reader(limit), wait: wait === null ? null : reader(wait), book: book === null ? null : reader(book) };
  const read = { stop: reader(stop), target: target === null ? null : reader(target), hold: hold === null ? null : reader(hold), score: score === null ? null : reader(score), trail: trail === null ? null : reader(trail), size: size === null ? null : reader(size) };
  return {
    kind: "act",
    run: (r: Run) => {
      const [s, t, h, w] = [read.stop(r), read.target === null ? null : read.target(r), read.hold === null ? null : read.hold(r), read.score === null ? 0 : read.score(r)];
      const [f, z] = [read.trail === null ? null : read.trail(r), read.size === null ? 1 : read.size(r)];
      const [l, n, k] = [entry.limit === null ? 0 : entry.limit(r), entry.wait === null ? 1 : entry.wait(r), entry.book === null ? null : entry.book(r)];
      const facts = asked.map((a) => ({ ...a, value: a.read(r) }));
      const why = wrong(s, t, h, f, z) ?? wrongEntry(l, n, k ?? 0) ?? wrongFacts(facts);
      const bps = Math.round(l * 100);
      const ask: Ask = { side, stopBps: Math.round(s * 100), takeBps: t === null ? null : Math.round(t * 100), holdBars: h, trailBps: f === null ? null : Math.round(f * 100), sizePct: Math.round(z * 100), ...(bps > 0 ? { limit: { bps, bars: n } } : {}), ...(k === null ? {} : { book: k }), ...(facts.length === 0 ? {} : { facts: Object.fromEntries(facts.map((a) => [a.key, a.value])) }), score: w, because: [] };
      r.act = why === null ? { kind: "go", ask } : { kind: "none", why };
    },
  };
}

export type Call = (b: Budget, g: Given) => Val;
const NOT: Val = { kind: "none" };
const cross =
  (name: string, of: (a: number, b: number) => boolean): Call =>
  (b, g) => {
    only(g, name, "two lines", g.args.length === 2);
    const [x, y] = [b.asLine(g.args[0] ?? { kind: "none" }, g.at), b.asLine(g.args[1] ?? { kind: "none" }, g.at)];
    const gap = combine(b, g.at, "sub", x, y, (p, q) => p - q);
    const now = reader(b.number(gap, g.at));
    const before = reader(b.number(earlier(b, g.at, gap, { kind: "const", value: 1 }), g.at));
    return { kind: "bool", read: (r) => of(before(r), now(r)), was: () => wasOf(b, g.at, name, gap, earlier(b, g.at, gap, { kind: "const", value: 1 }), (p, q) => of(q, p)) };
  };

/** One line about two others over n bars. */
const pair =
  (name: string, of: (x: T.Values, y: T.Values, i: number, n: number) => number): Call =>
  (b, g) => {
    only(g, name, `two lines and a length, as in ${name}(change(close, 1), change(open, 1), 50)`, g.args.length === 3);
    const [x, y] = [b.asLine(g.args[0] ?? NOT, g.at), b.asLine(g.args[1] ?? NOT, g.at)];
    const n = whole(g, g.args[2], 3);
    return b.line(g.at, `${name}(${x.key},${y.key},${String(n)})`, Math.max(x.need, y.need) + n - 1, n * 2, (t) => {
      const [u, v] = [x.values(t), y.values(t)];
      return (i) => of(u, v, i, n);
    });
  };
/** One line about whole bars, over n of them. */
const barsOver =
  (name: string, of: (t: T.Tape, i: number, n: number) => number): Call =>
  (b, g) => {
    only(g, name, `a length, as in ${name}(14)`, g.args.length === 1);
    const n = whole(g, g.args[0], 1);
    return b.line(g.at, `${name}(${String(n)})`, n - 1, n * 2, (t) => (i) => of(t, i, n));
  };
/** A call that reads volume, so a test of its file refuses bars that have none (MN-WL-1). */
const traded =
  (call: Call): Call =>
  (b, g) => {
    b.uses.add("volume");
    return call(b, g);
  };
/** Bars in a UTC day of this file, for a line that starts again at midnight. */
const perDay = (b: Budget, g: Given, name: string): number => {
  if (b.barMs === null || b.barMs > MOST_DAY_BAR) throw new ScriptError(g.at, `${name} needs bars of 1h or shorter: set timeframe to "5m", "15m" or "1h"`);
  return DAY_MS / b.barMs;
};
const MOST_DAY_BAR = 3_600_000;
/** A line of the day so far (SPEC.md "Day levels"). */
const ofDay =
  (name: string, pick: (d: DayLines) => T.Values): Call =>
  (b, g) => {
    only(g, name, "nothing", g.args.length === 0);
    const bars = perDay(b, g, name);
    return b.line(g.at, `${name}()`, bars - 1, DAY_WORK, (t) => {
      const v = pick(dayLines(t, DAY_MS / bars));
      return (i) => T.at(v, i);
    });
  };
const DAY_WORK = 50;
/** A line about how a test went over n bars. */
const lookBack =
  (name: string, of: (v: T.Values, i: number, n: number) => number): Call =>
  (b, g) => {
    only(g, name, `a test and a length, as in ${name}(close > open, 10)`, g.args.length === 2);
    const test = b.asked(g.args[0] ?? NOT, g.at);
    const n = whole(g, g.args[1], 1);
    return b.line(g.at, `${name}(${test.key},${String(n)})`, test.need + n - 1, n, (t) => {
      const v = test.values(t);
      return (i) => of(v, i, n);
    });
  };

/** The average of n values, plus or minus some of their standard deviations. */
const band =
  (name: string, sign: 1 | -1): Call =>
  (b, g) => {
    only(g, name, `a line, a length and how many deviations, as in ${name}(close, 20, 2)`, g.args.length === 3);
    const line = b.asLine(g.args[0] ?? { kind: "none" }, g.at);
    const n = whole(g, g.args[1], 2);
    const wide = g.args[2];
    if (wide?.kind !== "const" || !(wide.value > 0 && wide.value <= 10)) throw new ScriptError(g.at, "the deviations are a number above 0, at most 10, known before the file runs");
    const k = wide.value;
    return b.line(g.at, `${name}(${line.key},${String(n)},${String(k)})`, line.need + n - 1, n * 3, (t) => {
      const v = line.values(t);
      return (i) => T.mean(v, i, n) + sign * k * T.stdev(v, i, n);
    });
  };

export const CALLS: ReadonlyMap<string, Call> = new Map<string, Call>([
  ...[...STUDIES].map(([name, s]): [string, Call] => [
    name,
    (b, g) => {
      only(g, name, `a line and a length, as in ${name}(close, 20)`, g.args.length === 2);
      const line = b.asLine(g.args[0] ?? { kind: "none" }, g.at);
      const n = whole(g, g.args[1], s.least);
      return b.line(g.at, `${name}(${line.key},${String(n)})`, line.need + s.need(n), s.need(n) + 1, (t) => {
        const v = line.values(t);
        return (i) => s.at(v, i, n);
      });
    },
  ]),
  ...[...EACH].map(([name, e]): [string, Call] => [
    name,
    (b, g) => {
      only(g, name, e.args === 1 ? "one value" : "two values", g.args.length === e.args);
      return combine(b, g.at, name, g.args[0] ?? { kind: "none" }, e.args === 1 ? { kind: "const", value: 0 } : (g.args[1] ?? { kind: "none" }), e.of);
    },
  ]),
  [
    "atr",
    (b, g) => {
      only(g, "atr", "a length, as in atr(14)", g.args.length === 1);
      const n = whole(g, g.args[0], 1);
      return b.line(g.at, `atr(${String(n)})`, n, n * 2, (t) => (i) => T.atr(t, i, n));
    },
  ],
  [
    "stoch",
    (b, g) => {
      only(g, "stoch", "a length, as in stoch(14)", g.args.length === 1);
      const n = whole(g, g.args[0], 2);
      return b.line(g.at, `stoch(${String(n)})`, n - 1, n * 2, (t) => (i) => T.stoch(t, i, n));
    },
  ],
  [
    "adx",
    (b, g) => {
      only(g, "adx", "a length, as in adx(14)", g.args.length === 1);
      const n = whole(g, g.args[0], 2);
      const pushes = b.line(g.at, `dx(${String(n)})`, n, n * 2, (t) => (i) => T.dx(t, i, n));
      return b.line(g.at, `adx(${String(n)})`, n * 2 - 1, n, (t) => {
        const v = pushes.values(t);
        return (i) => T.mean(v, i, n);
      });
    },
  ],
  [
    "macd",
    (b, g) => {
      only(g, "macd", "a line and two lengths, as in macd(close, 12, 26)", g.args.length === 3);
      const [fast, slow] = [whole(g, g.args[1], 1), whole(g, g.args[2], 2)];
      if (fast >= slow) throw new ScriptError(g.at, "macd takes the shorter length first, as in macd(close, 12, 26)");
      const ema = CALLS.get("ema");
      const of = (n: number): Val => ema?.(b, { at: g.at, args: [g.args[0] ?? { kind: "none" }, { kind: "const", value: n }], named: new Map() }) ?? { kind: "none" };
      return combine(b, g.at, "sub", of(fast), of(slow), (x, y) => x - y);
    },
  ],
  ["upper_band", band("upper_band", 1)],
  ["lower_band", band("lower_band", -1)],
  // Names a reason. What it gives back is what it was given, so it changes no trade (MN-SF-9).
  [
    "signal",
    (b, g) => {
      only(g, "signal", 'a name and a yes or no, as in signal("dip", rsi(close, 14) < 30)', g.args.length === 2);
      const [name, test] = g.args;
      const said = name?.kind === "text" ? name.value.trim() : "";
      if (said === "" || said.length > 40) throw new ScriptError(g.at, 'a signal starts with its name, 1 to 40 letters: signal("dip", ...)');
      const asked = b.bool(test ?? { kind: "none" }, g.at);
      const ask = asker(asked);
      const bit = b.signal(g.at, said);
      const why = asked.kind === "bool" ? asked.why : undefined;
      return {
        kind: "bool",
        read: (r) => {
          const yes = ask(r);
          if (yes) r.signs |= bit;
          r.tell?.push({ name: said, on: yes, any: why?.any ?? false, parts: (why?.parts ?? []).map((p) => ({ left: p.left, op: p.op, right: p.right, a: p.a(r), b: p.b(r), yes: p.yes(r) })) });
          return yes;
        },
        // Looking back on it names no reason: it was true then, not now.
        ...(asked.kind === "bool" && asked.was !== undefined ? { was: asked.was } : {}),
        ...(why === undefined ? {} : { why }),
      };
    },
  ],
  // A line of the log. It decides nothing, and a value it cannot work out does not skip the bar (MN-LG-1).
  [
    "note",
    (b, g) => {
      only(g, "note", 'some text, and a value if you like, as in note("heat", rsi(close, 14))', g.args.length === 1 || g.args.length === 2);
      const [first, second] = g.args;
      const said = first?.kind === "text" ? first.value.trim() : "";
      if (said === "" || said.length > 80) throw new ScriptError(g.at, 'a note starts with its text, 1 to 80 letters: note("heat", ...)');
      const { need } = b;
      const value = second === undefined ? null : second.kind === "flag" || second.kind === "bool" ? asker(second) : reader(b.number(second, g.at));
      b.need = need;
      return {
        kind: "act",
        run: (r) => {
          if (r.notes.length >= MAX_NOTES) return;
          const { bad, signs } = r;
          const v = value === null ? null : Number(value(r));
          r.bad = bad;
          r.signs = signs;
          r.notes.push({ text: said, value: v === null || !Number.isFinite(v) ? null : v });
        },
      };
    },
  ],
  [
    "plot",
    (_b, g) => {
      throw new ScriptError(g.at, 'plot goes at the top of the file, on a line of its own: plot(trend, label="Trend")');
    },
  ],
  // An amount of price as a percent of the price now: what stops and targets are given in.
  [
    "pct",
    (b, g) => {
      only(g, "pct", "one amount of price, as in pct(2 * atr(14))", g.args.length === 1);
      return combine(b, g.at, "pct", g.args[0] ?? { kind: "none" }, NAMES.get("close") ?? { kind: "none" }, (a, c) => (a / c) * 100);
    },
  ],
  ["corr", pair("corr", T.corr)],
  ["beta", pair("beta", T.beta)],
  ["vwap", traded(barsOver("vwap", T.vwap))],
  [
    "money_flow",
    traded((b, g) => {
      only(g, "money_flow", "a length, as in money_flow(14)", g.args.length === 1);
      const n = whole(g, g.args[0], 1);
      return b.line(g.at, `money_flow(${String(n)})`, n, n * 3, (t) => (i) => T.moneyFlow(t, i, n));
    }),
  ],
  [
    "day_vwap",
    traded((b, g) => {
      only(g, "day_vwap", "how many deviations away, or nothing, as in day_vwap(-1)", g.args.length <= 1);
      const bars = perDay(b, g, "day_vwap");
      const away = g.args[0] ?? { kind: "const", value: 0 };
      if (away.kind !== "const" || !(Math.abs(away.value) <= 10)) throw new ScriptError(g.at, "the deviations are a number from -10 to 10, known before the file runs");
      const k = away.value;
      return b.line(g.at, `day_vwap(${String(k)})`, bars - 1, DAY_WORK, (t) => {
        const d = dayLines(t, DAY_MS / bars);
        return (i) => T.at(d.vwap, i) + k * T.at(d.sigma, i);
      });
    }),
  ],
  ["day_sigma", traded(ofDay("day_sigma", (d) => d.sigma))],
  ["day_poc", traded(ofDay("day_poc", (d) => d.poc))],
  ["day_value_high", traded(ofDay("day_value_high", (d) => d.high))],
  ["day_value_low", traded(ofDay("day_value_low", (d) => d.low))],
  // Where a line stood when the day before ended. That day is over, so it says the same all day.
  [
    "prev_day",
    (b, g) => {
      only(g, "prev_day", "one line, as in prev_day(day_poc())", g.args.length === 1);
      const line = b.asLine(g.args[0] ?? NOT, g.at);
      const bars = perDay(b, g, "prev_day");
      return b.line(g.at, `prev_day(${line.key})`, Math.max(line.need + bars, 2 * bars - 1), 2, (t) => {
        const v = line.values(t);
        return (i) => {
          const last = lastOfDayBefore(t, i, DAY_MS / bars);
          return last < line.need ? NaN : T.at(v, last);
        };
      });
    },
  ],
  [
    "naked_poc",
    traded((b, g) => {
      only(g, "naked_poc", "how many days back, as in naked_poc(3)", g.args.length === 1);
      const n = whole(g, g.args[0], 1);
      const bars = perDay(b, g, "naked_poc");
      return b.line(g.at, `naked_poc(${String(n)})`, (n + 1) * bars - 1, DAY_WORK, (t) => nakedPoc(t, n, DAY_MS / bars));
    }),
  ],
  // Another market's line, at its bar that opened, and so closed, with this one (MN-WL-3).
  [
    "market",
    (b, g) => {
      only(g, "market", 'a market and a line, as in market("BTC", ema(close, 50))', g.args.length === 2);
      const [name, what] = g.args;
      const symbol = name?.kind === "text" ? name.value : "";
      if (!SYMBOL.test(symbol)) throw new ScriptError(g.at, 'market starts with a market symbol in capitals, as in market("BTC", close)');
      const line = b.asLine(what ?? NOT, g.at);
      if (line.key.includes("market(")) throw new ScriptError(g.at, "one market(...) cannot be inside another");
      b.markets.add(symbol);
      if (b.markets.size > MAX_OTHERS) throw new ScriptError(g.at, `a file reads at most ${String(MAX_OTHERS)} other markets`);
      return b.line(g.at, `market(${symbol},${line.key})`, line.need, 1, (t) => {
        const other = t.other(symbol);
        if (other === null) return () => NaN;
        const v = line.values(other);
        const at = new Map(Array.from(other.time, (time, k) => [time, k]));
        return (i) => {
          const k = at.get(T.at(t.time, i));
          // Its own first bars have too little behind them, whatever this market has.
          return k === undefined || k < line.need ? NaN : T.at(v, k);
        };
      });
    },
  ],
  ["pressure", barsOver("pressure", T.pressure)],
  ["range_vol", barsOver("range_vol", T.rangeVol)],
  ["count", lookBack("count", T.total)],
  ["since", lookBack("since", T.since)],
  [
    "value_when",
    (b, g) => {
      only(g, "value_when", "a test, a line, a length and a value for when it never held, as in value_when(close > open, low, 20, low)", g.args.length === 4);
      const [test, x, other] = [b.asked(g.args[0] ?? NOT, g.at), b.asLine(g.args[1] ?? NOT, g.at), b.asLine(g.args[3] ?? NOT, g.at)];
      const n = whole(g, g.args[2], 1);
      return b.line(g.at, `value_when(${test.key},${x.key},${String(n)},${other.key})`, Math.max(Math.max(test.need, x.need) + n - 1, other.need), n, (t) => {
        const [v, u, o] = [test.values(t), x.values(t), other.values(t)];
        return (i) => {
          const back = T.since(v, i, n);
          return back === n ? T.at(o, i) : T.at(u, i - back);
        };
      });
    },
  ],
  [
    "quantile",
    (b, g) => {
      only(g, "quantile", "a line, a length and a percent, as in quantile(close, 50, 90)", g.args.length === 3);
      const line = b.asLine(g.args[0] ?? NOT, g.at);
      const n = whole(g, g.args[1], 2);
      const share = g.args[2];
      if (share?.kind !== "const" || !(share.value >= 0 && share.value <= 100)) throw new ScriptError(g.at, "the percent is a number from 0 to 100, known before the file runs");
      const q = share.value;
      return b.line(g.at, `quantile(${line.key},${String(n)},${String(q)})`, line.need + n - 1, n * 3, (t) => {
        const v = line.values(t);
        return (i) => T.quantile(v, i, n, q);
      });
    },
  ],
  // Kept inside two bounds.
  [
    "clip",
    (b, g) => {
      only(g, "clip", "a value, the least and the most, as in clip(x, -1, 1)", g.args.length === 3);
      const [x, low, high] = [g.args[0] ?? NOT, g.args[1] ?? NOT, g.args[2] ?? NOT];
      return combine(b, g.at, "min", combine(b, g.at, "max", x, low, (p, q) => Math.max(p, q)), high, (p, q) => Math.min(p, q));
    },
  ],
  ["crossed_above", cross("crossed_above", (before, now) => before <= 0 && now > 0)],
  ["crossed_below", cross("crossed_below", (before, now) => before >= 0 && now < 0)],
  ["go_long", (b, g) => order(b, g, "long")],
  ["go_short", (b, g) => order(b, g, "short")],
  [
    "go_flat",
    (_b, g) => {
      only(g, "go_flat", "nothing", g.args.length === 0);
      return { kind: "act", run: (r) => (r.act = { kind: "flat" }) };
    },
  ],
]);
