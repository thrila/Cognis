import type { At } from "./parser.js";
import { ScriptError } from "./lexer.js";
import type { Tape, Values } from "./tape.js";

// What an expression can be once a file is read: known now, worked out each bar, or a whole line.

/** Made only when it is asked for, so a test that is never looked back on costs nothing. */
export type Was = () => Line;

/** One reading of a file at one bar. Reused from bar to bar. */
export interface Run {
  tape: Tape;
  i: number;
  symbol: string;
  side: number;
  held: number;
  profit: number;
  readonly slots: Float64Array;
  act: Act;
  /** Source line of a value that could not be worked out; 0 for none. */
  bad: number;
  /** Which signals were true on this bar, a bit each. */
  signs: number;
  /** What the file said on this bar with note(...). */
  notes: Said[];
  /** Where each signal says how it was worked out, when that was asked for. Null in every run that decides. */
  tell: Told[] | null;
  /** What the feed says about a token, for files that judge tokens; NaN where it says nothing. */
  facts: Float64Array;
  /** The best an open token trade has been, percent. */
  peak: number;
}
/** One comparison a test is made of, as the file spells it. */
export interface Part {
  /** Null for a plain number, which its value already says. */
  readonly left: string | null;
  readonly op: string;
  readonly right: string | null;
  readonly a: (r: Run) => number;
  readonly b: (r: Run) => number;
  readonly yes: (r: Run) => boolean;
}
/** The comparisons a yes or no is made of. */
export interface Why {
  /** One of them is enough. */
  readonly any: boolean;
  /** Made only from lines, so it reads the same wherever in the file it is looked at. */
  readonly fixed: boolean;
  readonly parts: readonly Part[];
}
export interface Told {
  readonly name: string;
  readonly on: boolean;
  readonly any: boolean;
  readonly parts: readonly { readonly left: string | null; readonly op: string; readonly right: string | null; readonly a: number; readonly b: number; readonly yes: boolean }[];
}
/** A line of the file's own log. The value is null when it could not be worked out. */
export interface Said {
  readonly text: string;
  readonly value: number | null;
}
/** Bounds on live facts, checked just before an order (SPEC.md "Wider strategy language"). Each can only refuse it. */
export interface Facts {
  /** The widest spread, bps. */
  readonly spread?: number;
  /** The fewest dollars waiting within 0.25% on the thinner side. */
  readonly depth?: number;
  /** The most the trade may pay in funding, percent per 8 hours. */
  readonly funding?: number;
  /** The least open interest, dollars. */
  readonly interest?: number;
}
export interface Limit {
  readonly bps: number;
  readonly bars: number;
}
export interface Ask {
  readonly side: "long" | "short";
  readonly stopBps: number;
  readonly takeBps: number | null;
  readonly holdBars: number | null;
  /** The stop follows each close at this distance, when that is nearer. */
  readonly trailBps: number | null;
  /** Percent of the file's risk to take, 10 to 100. */
  readonly sizePct: number;
  /** Rest an order this much better than the close for so many bars. Left out: a market order. */
  readonly limit?: Limit;
  /** How far the order book must lean towards the trade. Left out: it is not asked. */
  readonly book?: number;
  /** What must be true of the market at that moment. Left out: nothing is asked. */
  readonly facts?: Facts;
  readonly score: number;
  /** The signals that were true. */
  readonly because: readonly string[];
}
export type Act = { readonly kind: "none"; readonly why: string | null } | { readonly kind: "flat" } | { readonly kind: "go"; readonly ask: Ask };

export interface Line {
  readonly kind: "line";
  /** What it says, in one spelling: equal keys are equal lines. */
  readonly key: string;
  /** Earlier bars its value needs. */
  readonly need: number;
  readonly values: (t: Tape) => Values;
}
export type Val =
  | { readonly kind: "const"; readonly value: number }
  | { readonly kind: "flag"; readonly value: boolean }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "list"; readonly items: readonly Val[] }
  | { readonly kind: "num"; readonly read: (r: Run) => number }
  | {
      readonly kind: "bool";
      readonly read: (r: Run) => boolean;
      /** The same answer at any bar, 1 or 0, for a test made only from lines: what lets a file ask how often it held. */
      readonly was?: Was;
      /** What it compares, when that can be said plainly. */
      readonly why?: Why;
    }
  | Line
  | { readonly kind: "symbol" }
  | { readonly kind: "act"; readonly run: (r: Run) => void }
  | { readonly kind: "none" };

export const SAID: Readonly<Record<Val["kind"], string>> = {
  const: "a number",
  flag: "True or False",
  text: "text",
  list: "a list",
  num: "a number worked out each bar",
  bool: "a yes or no",
  line: "a line of values",
  symbol: "the market's symbol",
  act: "an order",
  none: "nothing",
};

/** The most bars a file may look back, and the most work its lines may ask for on each bar. */
export const MAX_NEED = 600;
export const MAX_SIGNALS = 12;
export const MAX_NOTES = 8;
const MAX_KEY = 300;
const MAX_WORK = 5_000;
const MAX_NODES = 20_000;
const MAX_DEPTH = 150;

/** Counts what a file asks for while it is read, so nothing it can say runs away (MN-SF-2). */
export class Budget {
  need = 0;
  slots = 0;
  private depth = 0;
  private nodes = 0;
  private work = 0;
  private readonly known = new Set<string>();
  readonly sides = new Set<"long" | "short">();
  readonly signals: string[] = [];
  /** What its orders use beyond a market order. */
  readonly uses = new Set<"limit" | "book" | "facts" | "volume">();
  /** How long the file's bars are, when it says so. */
  barMs: number | null = null;
  /** Other markets it reads, in the order they are named. */
  readonly markets = new Set<string>();

  /** The bit of a signal, by name: used twice, or in a loop, it is the same one. */
  signal(at: At, name: string): number {
    const kept = this.signals.indexOf(name);
    if (kept >= 0) return 1 << kept;
    if (this.signals.length >= MAX_SIGNALS) throw new ScriptError(at, `at most ${String(MAX_SIGNALS)} signals`);
    this.signals.push(name);
    return 1 << (this.signals.length - 1);
  }

  /** Reads one level further in; how deep is bounded, so no file can exhaust the stack. */
  deeper<T>(at: At, read: () => T): T {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new ScriptError(at, "this is too long or too deeply nested: split it into steps");
    const v = read();
    this.depth -= 1;
    return v;
  }
  node(at: At): void {
    this.nodes += 1;
    if (this.nodes > MAX_NODES) throw new ScriptError(at, "this file does too much: shorten its loops or its functions");
  }
  /** A line made from others, worked out once per market. `work`: values read for each bar. */
  line(at: At, key: string, need: number, work: number, reader: (t: Tape) => (i: number) => number): Line {
    if (key.length > MAX_KEY) throw new ScriptError(at, "this line is built from too many others: split it up or simplify it");
    if (need > MAX_NEED) throw new ScriptError(at, `this looks back ${String(need)} bars; the most is ${String(MAX_NEED)}`);
    if (!this.known.has(key)) {
      this.known.add(key);
      this.work += work;
      if (this.work > MAX_WORK) throw new ScriptError(at, "this file has too many long indicators: shorten some, or use fewer");
    }
    let last: Tape | null = null;
    let kept: Values | null = null;
    return {
      kind: "line",
      key,
      need,
      values: (t) => {
        if (kept === null || last !== t) {
          kept = t.line(key, reader);
          last = t;
        }
        return kept;
      },
    };
  }

  /** The value at the bar being read. */
  number(v: Val, at: At): Extract<Val, { kind: "const" | "num" }> {
    if (v.kind === "const" || v.kind === "num") return v;
    if (v.kind !== "line") throw new ScriptError(at, `expected a number here, but this is ${SAID[v.kind]}`);
    this.need = Math.max(this.need, v.need);
    const { values } = v;
    return {
      kind: "num",
      read: (r) => {
        const x = values(r.tape)[r.i] ?? NaN;
        if (!Number.isFinite(x) && r.bad === 0) r.bad = at.line;
        return x;
      },
    };
  }
  bool(v: Val, at: At): Extract<Val, { kind: "flag" | "bool" }> {
    if (v.kind === "flag" || v.kind === "bool") return v;
    throw new ScriptError(at, `expected a yes or no here, but this is ${SAID[v.kind]}: compare it with something, such as \`> 0\``);
  }
  /** A test as a line of 1 and 0. */
  asked(v: Val, at: At): Line {
    const test = this.bool(v, at);
    if (test.kind === "flag") return this.asLine({ kind: "const", value: test.value ? 1 : 0 }, at);
    if (test.was === undefined) throw new ScriptError(at, "only a test made from prices and lines can be looked back on, such as `close > sma(close, 20)`: not one that reads the open trade, the symbol or a value set more than once");
    return test.was();
  }
  asLine(v: Val, at: At): Line {
    if (v.kind === "line") return v;
    if (v.kind === "const") return this.line(at, String(v.value), 0, 1, () => () => v.value);
    throw new ScriptError(at, `expected a line of values here, such as \`close\`, but this is ${SAID[v.kind]}`);
  }
}
export const reader = (v: Extract<Val, { kind: "const" | "num" }>): ((r: Run) => number) => (v.kind === "num" ? v.read : () => v.value);
export const asker = (v: Extract<Val, { kind: "flag" | "bool" }>): ((r: Run) => boolean) => (v.kind === "bool" ? v.read : () => v.value);
