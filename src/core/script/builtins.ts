import { ScriptError } from "./lexer.js";
import type { At } from "./parser.js";
import * as T from "./tape.js";
import { type Ask, type Budget, reader, type Line, type Run, type Val } from "./values.js";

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

const only = (g: Given, name: string, count: string, ok: boolean): void => {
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
]);
const EACH: ReadonlyMap<string, { readonly args: 1 | 2; readonly of: (a: number, b: number) => number }> = new Map([
  ["abs", { args: 1, of: (a: number) => Math.abs(a) }],
  ["sqrt", { args: 1, of: (a: number) => Math.sqrt(a) }],
  ["log", { args: 1, of: (a: number) => Math.log(a) }],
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
const ORDER_NAMES = ["stop", "target", "hold", "score"];

function order(b: Budget, g: Given, side: "long" | "short"): Val {
  const name = `go_${side}`;
  if (g.args.length > 0) throw new ScriptError(g.at, `name what you give ${name}, as in ${name}(stop=1.5, target=3)`);
  for (const key of g.named.keys()) if (!ORDER_NAMES.includes(key)) throw new ScriptError(g.at, `${name} takes stop, target, hold and score, not \`${key}\``);
  const get = (key: string): Extract<Val, { kind: "const" | "num" }> | null => {
    const v = g.named.get(key);
    return v === undefined || v.kind === "none" ? null : b.number(v, g.at);
  };
  const [stop, target, hold, score] = [get("stop"), get("target"), get("hold"), get("score")];
  if (stop === null) throw new ScriptError(g.at, `${name} needs a stop, in percent: ${name}(stop=1.5). Your position size is worked out from it`);
  const line = `Line ${String(g.at.line)}`;
  const percent = (v: number, what: string, lim: { least: number; most: number }): string | null => {
    const bps = Math.round(v * 100);
    return bps >= lim.least * 100 && bps <= lim.most * 100 ? null : `${line} asked for a ${what} of ${v.toFixed(2)}%: it must be from ${String(lim.least)}% to ${String(lim.most)}%.`;
  };
  const most = side === "short" ? { ...TARGET, most: 99 } : TARGET;
  const wrong = (s: number, t: number | null, h: number | null): string | null =>
    percent(s, "stop", STOP) ?? (t === null ? null : percent(t, "target", most)) ?? (h === null || (Number.isInteger(h) && h >= 1 && h <= MAX_HOLD) ? null : `${line} asked to hold for ${String(h)} bars: it must be a whole number from 1 to ${String(MAX_HOLD)}.`);
  // What is known already is checked already.
  const known = (v: ReturnType<typeof get>, or: number): number => (v?.kind === "const" ? v.value : or);
  const early = wrong(known(stop, 1), target === null ? null : known(target, 1), hold === null ? null : known(hold, 1));
  if (early !== null) throw new ScriptError(g.at, early.slice(line.length + 1));
  b.sides.add(side);
  const read = { stop: reader(stop), target: target === null ? null : reader(target), hold: hold === null ? null : reader(hold), score: score === null ? null : reader(score) };
  return {
    kind: "act",
    run: (r: Run) => {
      const [s, t, h, w] = [read.stop(r), read.target === null ? null : read.target(r), read.hold === null ? null : read.hold(r), read.score === null ? 0 : read.score(r)];
      const why = wrong(s, t, h);
      const ask: Ask = { side, stopBps: Math.round(s * 100), takeBps: t === null ? null : Math.round(t * 100), holdBars: h, score: w };
      r.act = why === null ? { kind: "go", ask } : { kind: "none", why };
    },
  };
}

type Call = (b: Budget, g: Given) => Val;
const cross =
  (name: string, of: (a: number, b: number) => boolean): Call =>
  (b, g) => {
    only(g, name, "two lines", g.args.length === 2);
    const [x, y] = [b.asLine(g.args[0] ?? { kind: "none" }, g.at), b.asLine(g.args[1] ?? { kind: "none" }, g.at)];
    const gap = combine(b, g.at, "sub", x, y, (p, q) => p - q);
    const now = reader(b.number(gap, g.at));
    const before = reader(b.number(earlier(b, g.at, gap, { kind: "const", value: 1 }), g.at));
    return { kind: "bool", read: (r) => of(before(r), now(r)) };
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
  // An amount of price as a percent of the price now: what stops and targets are given in.
  [
    "pct",
    (b, g) => {
      only(g, "pct", "one amount of price, as in pct(2 * atr(14))", g.args.length === 1);
      return combine(b, g.at, "pct", g.args[0] ?? { kind: "none" }, NAMES.get("close") ?? { kind: "none" }, (a, c) => (a / c) * 100);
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
