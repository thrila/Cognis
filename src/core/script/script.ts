import { BAR_MS, TIMEFRAMES, type Timeframe } from "../../model/venue.js";
import { CALLS, combine, earlier, LATER, NAMES, POSITION, wasOf, type Call } from "./builtins.js";
import { ScriptError, type Issue } from "./lexer.js";
import { parse, type Arith, type At, type Compare, type Expr, type Stmt } from "./parser.js";
import { Tape } from "./tape.js";
import { asker, Budget, reader, SAID, type Act, type Line, type Part, type Run, type Said, type Told, type Val, type Was, type Why } from "./values.js";

// A strategy file, SPEC.md "Strategy files": read once into plain functions, then worked out bar
// by bar. Loops are unrolled and functions written out where they are called while it is read, so
// how much a bar can cost, and how far back it looks, are known before anything runs (MN-SF-2).

export type ParamValue = number | boolean;
export interface Param {
  readonly name: string;
  readonly label: string;
  readonly value: ParamValue;
  /** What the file itself says. */
  readonly initial: ParamValue;
  /** Null for a switch. */
  readonly range: { readonly min: number; readonly max: number; readonly step: number } | null;
}
export interface Script {
  readonly name: string;
  readonly about: string;
  readonly universe: readonly string[];
  readonly timeframe: Timeframe;
  readonly riskPct: number;
  readonly leverage: number;
  readonly cooldown: number;
  readonly params: readonly Param[];
  /** Bars before the one being judged that it reads. */
  readonly need: number;
  readonly sides: readonly ("long" | "short")[];
  /** Whether any of its orders can rest at a limit, ask for the order book or for live facts, and whether it reads volume. */
  readonly uses: { readonly limit: boolean; readonly book: boolean; readonly facts: boolean; readonly volume: boolean };
  /** Other markets it reads while it trades its own. */
  readonly markets: readonly string[];
  /** What the file does at bar `i`. */
  readonly judge: (tape: Tape, i: number, symbol: string, position: Position | null) => Act;
  /** The same, with what it saw and said on the way: the signals that were true and its notes. */
  readonly read: (tape: Tape, i: number, symbol: string, position: Position | null) => Reading;
  /** How each signal stands at bar `i` with no trade open. A run of its own, for looking at: it decides nothing (MN-WF-1). */
  readonly checks: (tape: Tape, i: number, symbol: string) => readonly Check[];
  /** What the file says over bars `from` to `to`, for looking at: it decides nothing. */
  readonly look: (tape: Tape, from: number, to: number, symbol: string) => Look;
}
/** One signal as it stood at a bar: whether it was on, and the numbers behind it. */
export interface Check {
  readonly name: string;
  /** Null when the file ended before it got to it. */
  readonly on: boolean | null;
  /** One part is enough; otherwise all must hold. */
  readonly any: boolean;
  /** Values are null where they could not be worked out. */
  readonly parts: readonly { readonly left: string | null; readonly op: string; readonly right: string | null; readonly a: number | null; readonly b: number | null; readonly yes: boolean }[];
}
export interface Reading {
  readonly act: Act;
  readonly signals: readonly string[];
  readonly notes: readonly Said[];
}
export interface Look {
  readonly plots: readonly { readonly label: string; readonly values: readonly (number | null)[] }[];
  /** For each signal, the bars it was true on. */
  readonly signals: readonly { readonly name: string; readonly on: readonly number[] }[];
  /** The bars on which it would ask for a trade if it held none. */
  readonly asks: readonly { readonly i: number; readonly side: "long" | "short"; readonly because: readonly string[] }[];
}
/** An open trade as a file sees it: bars held, and percent gained at this bar's close. */
export interface Position {
  readonly side: "long" | "short";
  readonly bars: number;
  readonly profit: number;
}
export interface Passed {
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly universe?: readonly string[] | undefined;
}
export type ScriptResult = { readonly ok: true; readonly script: Script } | { readonly ok: false; readonly issue: Issue };

export const MAX_UNIVERSE = 6;
const MAX_PARAMS = 20;
const MAX_PLOTS = 8;
const SYMBOL = /^[A-Z0-9]{2,20}$/;

const ARITH: Readonly<Record<Arith, (a: number, b: number) => number>> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "//": (a, b) => Math.floor(a / b),
  // Python's: the answer takes the sign of what it is divided by.
  "%": (a, b) => a - Math.floor(a / b) * b,
  "**": (a, b) => a ** b,
};
const COMPARES: Readonly<Record<Compare, (a: number, b: number) => boolean>> = {
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

const MAX_SPELT = 40;
/** The comparisons a signal may show. More than these says little. */
const MAX_PARTS = 4;
/** An expression in few words, as the file has it. */
function spell(e: Expr): string {
  switch (e.kind) {
    case "number":
      return String(e.value);
    case "name":
      return e.name;
    case "field":
      return `${e.base}.${e.name}`;
    case "unary":
      return `${e.op === "not" ? "not " : e.op}${spell(e.value)}`;
    case "binary":
      return `${spell(e.left)} ${e.op} ${spell(e.right)}`;
    case "index":
      return `${spell(e.base)}[${spell(e.back)}]`;
    case "call":
      return `${e.name}(${e.args.map(spell).join(", ")})`;
    case "text":
      return e.value;
    case "flag":
      return e.value ? "True" : "False";
    case "none":
    case "list":
    case "compare":
    case "logic":
    case "choose":
      return "...";
  }
}
const short = (s: string): string => (s.length > MAX_SPELT ? `${s.slice(0, MAX_SPELT - 3)}...` : s);
/** Two tests joined. Told only while one word, all or any, covers every part. */
function joined(any: boolean, all: readonly (Why | undefined)[]): Why | undefined {
  const parts: Part[] = [];
  let fixed = true;
  for (const w of all) {
    if (w === undefined || (w.parts.length > 1 && w.any !== any)) return undefined;
    parts.push(...w.parts);
    fixed &&= w.fixed;
  }
  return parts.length > MAX_PARTS ? undefined : { any, fixed, parts };
}
const whyOf = (v: Val): Why | undefined => (v.kind === "bool" ? v.why : undefined);
const withWhy = (why: Why | undefined): { why?: Why } => (why === undefined ? {} : { why });
const finite = (v: number): number | null => (Number.isFinite(v) ? Number(v.toPrecision(8)) : null);

/** Runs one statement; true when it returned. */
export type Step = (r: Run) => boolean;
interface Block {
  readonly steps: readonly Step[];
  /** Every way through it returns. */
  readonly ends: boolean;
}
type Func = Extract<Stmt, { kind: "def" }>;

/** One function being read, at one place it is called from. */
interface Frame {
  /** How often each name is set in it. */
  readonly sets: ReadonlyMap<string, number>;
  readonly slots: Map<string, { readonly at: number; readonly bool: boolean }>;
  readonly loops: Set<string>;
  returns: { readonly at: number; readonly bool: boolean } | null;
  readonly gives: boolean;
  /** Named tests that can be looked back on: set once, and made only from lines. */
  readonly tests: Map<string, Was>;
  /** What those compare. */
  readonly whys: Map<string, Why>;
}
/** What is known at one point in it. Copied for each side of an `if`. */
interface Scope {
  readonly known: Map<string, Val>;
  /** Names that certainly have a value here. */
  readonly sure: Set<string>;
}
const copy = (s: Scope): Scope => ({ known: new Map(s.known), sure: new Set(s.sure) });

function countSets(body: readonly Stmt[], into = new Map<string, number>()): Map<string, number> {
  for (const s of body) {
    if (s.kind === "set") into.set(s.name, (into.get(s.name) ?? 0) + 1);
    if (s.kind === "for") {
      into.set(s.name, (into.get(s.name) ?? 0) + 1);
      countSets(s.body, into);
    }
    if (s.kind === "if") {
      countSets(s.yes, into);
      countSets(s.no, into);
    }
  }
  return into;
}
const runAll = (steps: readonly Step[], r: Run): boolean => {
  for (const s of steps) if (s(r)) return true;
  return false;
};

/** The words one kind of file has. The grammar, the limits and everything else are shared. */
export interface Dialect {
  readonly names: ReadonlyMap<string, Val>;
  readonly calls: ReadonlyMap<string, Call>;
  readonly position: ReadonlyMap<string, Val>;
  /** The function it is judged by, and when. */
  readonly main: string;
  readonly when: string;
  readonly given: string;
}
const BARS: Dialect = { names: NAMES, calls: CALLS, position: POSITION, main: "on_bar", when: "when each bar closes", given: "prices such as `close` are already there" };

export class Reader {
  readonly budget = new Budget();
  readonly params: Param[] = [];
  readonly plots: { readonly label: string; readonly line: Line }[] = [];
  readonly top = new Map<string, Val>();
  private readonly functions = new Map<string, Func>();
  private readonly calling: string[] = [];
  private readonly left: Map<string, unknown>;

  constructor(
    passed: Readonly<Record<string, unknown>>,
    private readonly d: Dialect,
  ) {
    this.left = new Map(Object.entries(passed));
  }

  /** Values that were passed for variables the file does not have. */
  strangers = (): string[] => [...this.left.keys()];

  taken(name: string, at: At): void {
    if (LATER.has(name)) return;
    if (this.d.names.has(name) || this.d.calls.has(name) || name === "position" || name === "param" || name === "range") throw new ScriptError(at, `\`${name}\` is built in: use another name`);
  }

  /** The settings, variables and functions above and around on_bar(). */
  file(body: readonly Stmt[]): void {
    const frame: Frame = { sets: new Map(), slots: new Map(), loops: new Set(), returns: null, gives: false, tests: new Map(), whys: new Map() };
    for (const [i, s] of body.entries()) {
      if (s.kind === "pass" || (i === 0 && s.kind === "do" && s.value.kind === "text")) continue;
      if (s.kind === "def") {
        this.taken(s.name, s);
        if (this.functions.has(s.name) || this.top.has(s.name)) throw new ScriptError(s, `\`${s.name}\` is there twice`);
        this.functions.set(s.name, s);
        continue;
      }
      if (s.kind === "do" && s.value.kind === "call" && s.value.name === "plot" && this.d.calls.has("plot") && !this.functions.has("plot")) {
        this.plot(s.value, frame);
        continue;
      }
      if (s.kind !== "set") throw new ScriptError(s, `only settings, variables and functions go at the top level: put this inside ${this.d.main}()`);
      this.taken(s.name, s);
      if (this.top.has(s.name) || this.functions.has(s.name)) throw new ScriptError(s, `\`${s.name}\` is set twice: values at the top are set once`);
      if (s.op !== null) throw new ScriptError(s, "values at the top are set once, with `=`");
      const v = s.value.kind === "call" && s.value.name === "param" ? this.param(s.name, s.value) : this.expr(s.value, frame, { known: new Map(), sure: new Set() });
      if (v.kind !== "const" && v.kind !== "flag" && v.kind !== "text" && v.kind !== "list" && v.kind !== "line") throw new ScriptError(s, `this is ${SAID[v.kind]}: work it out inside ${this.d.main}()`);
      this.top.set(s.name, v);
    }
  }

  private plot(e: Extract<Expr, { kind: "call" }>, frame: Frame): void {
    const scope: Scope = { known: new Map(), sure: new Set() };
    const [first] = e.args;
    const label = e.named[0];
    if (first === undefined || e.args.length > 1 || e.named.length > 1 || (label !== undefined && label.name !== "label")) throw new ScriptError(e, 'plot takes one line and a label, as in plot(trend, label="Trend")');
    const said = label === undefined ? null : this.expr(label.value, frame, scope);
    if (said !== null && said.kind !== "text") throw new ScriptError(e, "a label is text");
    if (this.plots.length >= MAX_PLOTS) throw new ScriptError(e, `at most ${String(MAX_PLOTS)} plots`);
    const line = this.budget.asLine(this.expr(first, frame, scope), first);
    const own = said?.value.trim() ?? "";
    this.plots.push({ label: (own === "" ? (first.kind === "name" ? first.name.replaceAll("_", " ") : `Line ${String(e.line)}`) : own).slice(0, 40), line });
  }

  private param(name: string, e: Extract<Expr, { kind: "call" }>): Val {
    const scope: Scope = { known: new Map(), sure: new Set() };
    const frame: Frame = { sets: new Map(), slots: new Map(), loops: new Set(), returns: null, gives: false, tests: new Map(), whys: new Map() };
    const names = ["default", "min", "max", "step"];
    const given = new Map<string, Val>();
    e.args.forEach((a, i) => given.set(names[i] ?? "", this.expr(a, frame, scope)));
    if (e.args.length > names.length) throw new ScriptError(e, "param takes a default, a min, a max and a step");
    for (const n of e.named) {
      if (![...names, "label"].includes(n.name)) throw new ScriptError(n.value, `param takes min, max, step and label, not \`${n.name}\``);
      if (given.has(n.name)) throw new ScriptError(n.value, `\`${n.name}\` is given twice`);
      given.set(n.name, this.expr(n.value, frame, scope));
    }
    if (this.params.length >= MAX_PARAMS) throw new ScriptError(e, `at most ${String(MAX_PARAMS)} variables`);
    const said = given.get("label");
    if (said !== undefined && said.kind !== "text") throw new ScriptError(e, "a label is text");
    const label = (said?.value.trim() ?? "") === "" ? name.replaceAll("_", " ") : (said?.value.trim().slice(0, 60) ?? "");
    const initial = given.get("default");
    const passed = this.left.get(name);
    this.left.delete(name);
    if (initial?.kind === "flag") {
      if (["min", "max", "step"].some((k) => given.has(k))) throw new ScriptError(e, "a True or False variable has no min, max or step");
      if (passed !== undefined && typeof passed !== "boolean") throw new ScriptError(e, `\`${name}\` is True or False`);
      const value = passed ?? initial.value;
      this.params.push({ name, label, value, initial: initial.value, range: null });
      return { kind: "flag", value };
    }
    const number = (key: string): number | null => {
      const v = given.get(key);
      if (v === undefined) return null;
      if (v.kind !== "const") throw new ScriptError(e, `${key} must be a number`);
      return v.value;
    };
    const [first, min, max] = [number("default"), number("min"), number("max")];
    if (first === null || min === null || max === null) throw new ScriptError(e, "a variable needs a default and its bounds, as in param(14, min=2, max=50)");
    const isWhole = [first, min, max].every(Number.isInteger);
    const step = number("step") ?? (isWhole ? 1 : 0.1);
    if (!(min < max)) throw new ScriptError(e, "min must be below max");
    if (!(step > 0 && step <= max - min)) throw new ScriptError(e, "step must be above 0 and no wider than the bounds");
    if (first < min || first > max) throw new ScriptError(e, "the default is outside its own bounds");
    if (passed !== undefined && (typeof passed !== "number" || !Number.isFinite(passed))) throw new ScriptError(e, `\`${name}\` must be a number`);
    const value = passed ?? first;
    // MN-SF-4
    if (value < min || value > max) throw new ScriptError(e, `\`${name}\` is ${String(value)}: it must be from ${String(min)} to ${String(max)}`);
    if (isWhole && Number.isInteger(step) && !Number.isInteger(value)) throw new ScriptError(e, `\`${name}\` must be a whole number`);
    this.params.push({ name, label, value, initial: first, range: { min, max, step } });
    return { kind: "const", value };
  }

  /** on_bar() as steps. */
  main(): readonly Step[] {
    const f = this.functions.get(this.d.main);
    if (f === undefined) throw new ScriptError({ line: 1, column: 1 }, `the file needs an ${this.d.main}() function: it says what to do ${this.d.when}`);
    if (f.args.length > 0) throw new ScriptError(f, `${this.d.main} takes no arguments: ${this.d.given}`);
    const frame: Frame = { sets: countSets(f.body), slots: new Map(), loops: new Set(), returns: null, gives: false, tests: new Map(), whys: new Map() };
    this.calling.push(this.d.main);
    return this.block(f.body, frame, { known: new Map(), sure: new Set() }, false).steps;
  }

  private slot(frame: Frame, name: string, bool: boolean, at: At): number {
    const kept = frame.slots.get(name);
    if (kept !== undefined) {
      if (kept.bool !== bool) throw new ScriptError(at, `\`${name}\` was ${kept.bool ? "a yes or no" : "a number"} above and is ${bool ? "a yes or no" : "a number"} here: use two names`);
      return kept.at;
    }
    const n = this.budget.slots;
    this.budget.slots += 1;
    frame.slots.set(name, { at: n, bool });
    return n;
  }
  private remember(frame: Frame, name: string, v: Val | null): void {
    if (v?.kind === "bool" && v.was !== undefined) frame.tests.set(name, v.was);
    else frame.tests.delete(name);
    const why = v === null ? undefined : whyOf(v);
    // A number that is set again could have moved on by the time it is shown.
    if (why?.fixed === true) frame.whys.set(name, why);
    else frame.whys.delete(name);
  }
  /** A step that keeps a value worked out each bar. */
  private keep(slot: number, v: Val, at: At): Step {
    if (v.kind === "flag" || v.kind === "bool") {
      const read = asker(v);
      return (r) => {
        r.slots[slot] = read(r) ? 1 : 0;
        return false;
      };
    }
    const read = reader(this.budget.number(v, at));
    return (r) => {
      r.slots[slot] = read(r);
      return false;
    };
  }

  private block(body: readonly Stmt[], frame: Frame, scope: Scope, inIf: boolean): Block {
    const steps: Step[] = [];
    for (const s of body) {
      const b = this.statement(s, frame, scope, inIf);
      steps.push(...b.steps);
      if (b.ends) return { steps, ends: true };
    }
    return { steps, ends: false };
  }

  private statement = (s: Stmt, frame: Frame, scope: Scope, inIf: boolean): Block => this.budget.deeper(s, () => this.step(s, frame, scope, inIf));
  private step(s: Stmt, frame: Frame, scope: Scope, inIf: boolean): Block {
    this.budget.node(s);
    const one = (step: Step | null): Block => ({ steps: step === null ? [] : [step], ends: false });
    switch (s.kind) {
      case "pass":
        return one(null);
      case "def":
        throw new ScriptError(s, "write functions at the top level of the file");
      case "do": {
        const v = this.expr(s.value, frame, scope);
        if (v.kind === "none" || v.kind === "text") return one(null);
        // A signal on a line of its own only names a reason.
        if (v.kind === "bool" && s.value.kind === "call" && s.value.name === "signal") return one((r) => (v.read(r), false));
        if (v.kind !== "act") throw new ScriptError(s, "this line works something out and then drops it: give it a name, or remove it");
        return one((r) => (v.run(r), false));
      }
      case "set":
        return one(this.set(s, frame, scope, inIf));
      case "return": {
        if (s.value === null) {
          if (frame.gives) throw new ScriptError(s, "this function gives a value elsewhere: give one here too");
          return { steps: [() => true], ends: true };
        }
        if (!frame.gives) throw new ScriptError(s, `${this.d.main} gives nothing back: use a plain return`);
        const v = this.expr(s.value, frame, scope);
        const bool = v.kind === "flag" || v.kind === "bool";
        if (frame.returns !== null && frame.returns.bool !== bool) throw new ScriptError(s, "this function gives a number in one place and a yes or no in another");
        const at = frame.returns?.at ?? this.budget.slots;
        if (frame.returns === null) this.budget.slots += 1;
        frame.returns = { at, bool };
        const step = this.keep(at, v, s);
        return { steps: [(r) => (step(r), true)], ends: true };
      }
      case "for": {
        const range = s.range.map((e) => {
          const v = this.expr(e, frame, scope);
          if (v.kind !== "const" || !Number.isInteger(v.value)) throw new ScriptError(e, "range takes whole numbers that are known before the file runs");
          return v.value;
        });
        const [from, to, by] = range.length === 1 ? [0, range[0] ?? 0, 1] : [range[0] ?? 0, range[1] ?? 0, range[2] ?? 1];
        if (by === 0) throw new ScriptError(s, "range cannot step by 0");
        this.taken(s.name, s);
        if ((frame.sets.get(s.name) ?? 0) > 1) throw new ScriptError(s, `\`${s.name}\` is used for this loop: give each loop a name of its own, and do not set it inside`);
        frame.loops.add(s.name);
        const steps: Step[] = [];
        for (let k = from; by > 0 ? k < to : k > to; k += by) {
          this.budget.node(s);
          scope.known.set(s.name, { kind: "const", value: k });
          scope.sure.add(s.name);
          const b = this.block(s.body, frame, scope, inIf);
          steps.push(...b.steps);
          if (b.ends) return { steps, ends: true };
        }
        return { steps, ends: false };
      }
      case "if":
        return this.branch(s, frame, scope);
    }
  }

  private branch(s: Extract<Stmt, { kind: "if" }>, frame: Frame, scope: Scope): Block {
    const test = this.budget.bool(this.expr(s.test, frame, scope), s.test);
    const [yes, no] = [copy(scope), copy(scope)];
    const settled = test.kind === "flag";
    const a = this.block(s.yes, frame, yes, !settled);
    const b = this.block(s.no, frame, no, !settled);
    const adopt = (from: Scope): void => {
      for (const [k, v] of from.known) scope.known.set(k, v);
      for (const k of from.sure) scope.sure.add(k);
    };
    if (test.kind === "flag") {
      // Known before the file runs: only the side that applies is kept. Both were checked.
      adopt(test.value ? yes : no);
      return test.value ? a : b;
    }
    if (a.ends) adopt(no);
    else if (b.ends) adopt(yes);
    else {
      for (const k of yes.sure) if (no.sure.has(k)) scope.sure.add(k);
      for (const side of [yes, no])
        for (const [k, v] of side.known) {
          const other = (side === yes ? no : yes).known.get(k);
          if (other !== undefined && other !== v && scope.sure.has(k)) throw new ScriptError(s, `\`${k}\` would be a different line depending on the bar: use two names, or choose with a True or False variable set at the top`);
          scope.known.set(k, v);
        }
    }
    const ask = asker(test);
    return { steps: [(r) => runAll(ask(r) ? a.steps : b.steps, r)], ends: a.ends && b.ends };
  }

  private set(s: Extract<Stmt, { kind: "set" }>, frame: Frame, scope: Scope, inIf: boolean): Step | null {
    this.taken(s.name, s);
    if (frame.loops.has(s.name)) throw new ScriptError(s, `\`${s.name}\` counts a loop: use another name`);
    const right = this.expr(s.value, frame, scope);
    const v = s.op === null ? right : combine(this.budget, s, s.op, this.lookup(s.name, s, frame, scope), right, ARITH[s.op]);
    const once = (frame.sets.get(s.name) ?? 0) <= 1;
    if (v.kind === "line" || ((v.kind === "const" || v.kind === "flag" || v.kind === "text") && once)) {
      if (frame.slots.has(s.name)) throw new ScriptError(s, `\`${s.name}\` was a number above and is a line of values here: use two names`);
      if (inIf && scope.sure.has(s.name)) throw new ScriptError(s, `\`${s.name}\` is a line of values, so it cannot change from bar to bar: use two names`);
      scope.known.set(s.name, v);
      scope.sure.add(s.name);
      return null;
    }
    if (v.kind !== "const" && v.kind !== "flag" && v.kind !== "num" && v.kind !== "bool") throw new ScriptError(s, `\`${s.name}\` cannot hold ${SAID[v.kind]}`);
    if (scope.known.has(s.name)) throw new ScriptError(s, `\`${s.name}\` was a line of values above and is a number here: use two names`);
    const step = this.keep(this.slot(frame, s.name, v.kind === "flag" || v.kind === "bool", s), v, s);
    this.remember(frame, s.name, once ? v : null);
    scope.sure.add(s.name);
    return step;
  }

  private lookup(name: string, at: At, frame: Frame, scope: Scope): Val {
    if (scope.sure.has(name)) {
      const known = scope.known.get(name);
      if (known !== undefined) return known;
      const slot = frame.slots.get(name);
      if (slot !== undefined) {
        const n = slot.at;
        const was = frame.tests.get(name);
        return slot.bool ? { kind: "bool", read: (r) => r.slots[n] === 1, ...(was === undefined ? {} : { was }), ...withWhy(frame.whys.get(name)) } : { kind: "num", read: (r) => r.slots[n] ?? NaN };
      }
    }
    if (frame.sets.has(name)) throw new ScriptError(at, `\`${name}\` may have no value here: set it first, on every path`);
    const outer = this.top.get(name) ?? this.d.names.get(name);
    if (name === "volume" && outer === this.d.names.get(name)) this.budget.uses.add("volume");
    if (outer !== undefined) return outer;
    if (this.functions.has(name) || this.d.calls.has(name)) throw new ScriptError(at, `\`${name}\` is a function: call it, as in ${name}(...)`);
    throw new ScriptError(at, name === "position" ? `use ${[...this.d.position.keys()].map((k) => `position.${k}`).join(", ")}` : `\`${name}\` is not set anywhere`);
  }

  private expr = (e: Expr, frame: Frame, scope: Scope): Val => this.budget.deeper(e, () => this.read(e, frame, scope));
  private read(e: Expr, frame: Frame, scope: Scope): Val {
    this.budget.node(e);
    const of = (x: Expr): Val => this.expr(x, frame, scope);
    switch (e.kind) {
      case "number":
        return { kind: "const", value: e.value };
      case "text":
        return { kind: "text", value: e.value };
      case "flag":
        return { kind: "flag", value: e.value };
      case "none":
        return { kind: "none" };
      case "list":
        return { kind: "list", items: e.items.map(of) };
      case "name":
        return this.lookup(e.name, e, frame, scope);
      case "field": {
        const v = e.base === "position" ? this.d.position.get(e.name) : undefined;
        if (v === undefined) throw new ScriptError(e, e.base === "position" ? `a position has ${[...this.d.position.keys()].join(", ")}` : `\`${e.base}.${e.name}\` is not used in a strategy file`);
        return v;
      }
      case "unary": {
        if (e.op === "not") {
          const v = this.budget.bool(of(e.value), e.value);
          if (v.kind === "flag") return { kind: "flag", value: !v.value };
          const { was } = v;
          return { kind: "bool", read: (r) => !v.read(r), ...(was === undefined ? {} : { was: () => wasOf(this.budget, e, "not", was(), was(), (x) => x === 0) }) };
        }
        return combine(this.budget, e, e.op, { kind: "const", value: 0 }, of(e.value), ARITH[e.op]);
      }
      case "binary":
        return combine(this.budget, e, e.op, of(e.left), of(e.right), ARITH[e.op]);
      case "compare":
        return this.compare(e, frame, scope);
      case "logic": {
        const [a, b] = [this.budget.bool(of(e.left), e.left), this.budget.bool(of(e.right), e.right)];
        if (a.kind === "flag" && b.kind === "flag") return { kind: "flag", value: e.op === "and" ? a.value && b.value : a.value || b.value };
        const [p, q] = [asker(a), asker(b)];
        const both = [a, b].every((v) => v.kind === "flag" || v.was !== undefined);
        const was = (): Line => wasOf(this.budget, e, e.op, this.budget.asked(a, e.left), this.budget.asked(b, e.right), e.op === "and" ? (x, y) => x === 1 && y === 1 : (x, y) => x === 1 || y === 1);
        return { kind: "bool", read: e.op === "and" ? (r) => p(r) && q(r) : (r) => p(r) || q(r), ...(both ? { was } : {}), ...withWhy(joined(e.op === "or", [whyOf(a), whyOf(b)])) };
      }
      case "choose": {
        const test = this.budget.bool(of(e.test), e.test);
        const [yes, no] = [of(e.yes), of(e.no)];
        if (test.kind === "flag") return test.value ? yes : no;
        if (yes.kind === "flag" || yes.kind === "bool") {
          const [a, b] = [asker(yes), asker(this.budget.bool(no, e.no))];
          return { kind: "bool", read: (r) => (test.read(r) ? a(r) : b(r)) };
        }
        const [a, b] = [reader(this.budget.number(yes, e.yes)), reader(this.budget.number(no, e.no))];
        return { kind: "num", read: (r) => (test.read(r) ? a(r) : b(r)) };
      }
      case "index":
        return earlier(this.budget, e, of(e.base), of(e.back));
      case "call":
        return this.call(e, frame, scope);
    }
  }

  private compare(e: Extract<Expr, { kind: "compare" }>, frame: Frame, scope: Scope): Val {
    const values = [this.expr(e.first, frame, scope), ...e.rest.map((r) => this.expr(r.value, frame, scope))];
    const tests = e.rest.map((r, i): Extract<Val, { kind: "flag" | "bool" }> => {
      const [a, b] = [values[i] ?? { kind: "none" as const }, values[i + 1] ?? { kind: "none" as const }];
      const market = a.kind === "symbol" ? b : b.kind === "symbol" ? a : null;
      if (market !== null) {
        if (market.kind !== "text" || (r.op !== "==" && r.op !== "!=")) throw new ScriptError(e, 'compare symbol with a market\'s name, as in symbol == "SOL"');
        const same = r.op === "==";
        return { kind: "bool", read: (x) => (x.symbol === market.value) === same };
      }
      const of = COMPARES[r.op];
      const [p, q] = [this.budget.number(a, e), this.budget.number(b, e)];
      if (p.kind === "const" && q.kind === "const") return { kind: "flag", value: of(p.value, q.value) };
      const [x, y] = [reader(p), reader(q)];
      const whole = [a, b].every((v) => v.kind === "line" || v.kind === "const");
      const yes = (run: Run): boolean => of(x(run), y(run));
      const spelt = (v: Val, by: Expr | undefined): string | null => (v.kind === "const" || by === undefined ? null : short(spell(by)));
      const why: Why = { any: false, fixed: whole, parts: [{ left: spelt(a, i === 0 ? e.first : e.rest[i - 1]?.value), op: r.op, right: spelt(b, r.value), a: x, b: y, yes }] };
      return { kind: "bool", read: yes, why, ...(whole ? { was: () => wasOf(this.budget, e, r.op, a, b, of) } : {}) };
    });
    if (tests.every((t) => t.kind === "flag")) return { kind: "flag", value: tests.every((t) => t.kind === "flag" && t.value) };
    const all = tests.map(asker);
    const [only, one] = [all[0], tests[0]];
    if (all.length === 1 && only !== undefined && one?.kind === "bool") return one;
    const whole = tests.every((t) => t.kind === "flag" || t.was !== undefined);
    const was = (): Line => tests.map((t) => this.budget.asked(t, e)).reduce((x, y) => wasOf(this.budget, e, "and", x, y, (p, q) => p === 1 && q === 1));
    return { kind: "bool", read: (r) => all.every((t) => t(r)), ...(whole ? { was } : {}), ...withWhy(joined(false, tests.map(whyOf))) };
  }

  private call(e: Extract<Expr, { kind: "call" }>, frame: Frame, scope: Scope): Val {
    const args = e.args.map((a) => this.expr(a, frame, scope));
    const named = new Map(e.named.map((n) => [n.name, this.expr(n.value, frame, scope)]));
    const f = this.functions.get(e.name);
    if (f === undefined) {
      if (e.name === "param") throw new ScriptError(e, "param(...) is used at the top of the file, on a line of its own: `length = param(14, min=2, max=50)`");
      const built = this.d.calls.get(e.name);
      if (built === undefined) throw new ScriptError(e, `there is no \`${e.name}\` here. Built in: ${[...this.d.calls.keys()].join(", ")}`);
      return built(this.budget, { at: e, args, named });
    }
    if (this.calling.includes(e.name)) throw new ScriptError(e, `\`${e.name}\` calls itself, which could go on for ever`);
    this.calling.push(e.name);
    const v = this.inline(f, e, args, named);
    this.calling.pop();
    return v;
  }

  /** A function of the file's own, written out where it is called. */
  private inline(f: Func, e: At, args: readonly Val[], named: ReadonlyMap<string, Val>): Val {
    if (args.length > f.args.length) throw new ScriptError(e, `${f.name} takes ${String(f.args.length)} values`);
    for (const n of named.keys()) if (!f.args.includes(n) || f.args.indexOf(n) < args.length) throw new ScriptError(e, `${f.name} has no other \`${n}\` to give`);
    const sets = countSets(f.body);
    const inner: Frame = { sets, slots: new Map(), loops: new Set(), returns: null, gives: givesValue(f.body), tests: new Map(), whys: new Map() };
    const scope: Scope = { known: new Map(), sure: new Set(f.args) };
    const before: Step[] = [];
    f.args.forEach((name, i) => {
      this.taken(name, f);
      const v = args[i] ?? named.get(name);
      if (v === undefined) throw new ScriptError(e, `${f.name} needs a value for \`${name}\``);
      if (v.kind === "num" || v.kind === "bool" || ((v.kind === "const" || v.kind === "flag") && sets.has(name))) {
        before.push(this.keep(this.slot(inner, name, v.kind === "flag" || v.kind === "bool", e), v, e));
        this.remember(inner, name, sets.has(name) ? null : v);
      } else scope.known.set(name, v);
    });
    const last = f.body.at(-1);
    const lead = f.body.slice(0, -1);
    if (last?.kind === "return" && last.value !== null && !givesValue(lead)) {
      // One way out: what it gives can stay a line, or a number known now.
      const steps = [...before, ...this.block(lead, inner, scope, false).steps];
      const v = this.expr(last.value, inner, scope);
      if (steps.length === 0 || v.kind === "const" || v.kind === "flag" || (v.kind === "line" && steps.length === before.length)) return v;
      if (v.kind === "bool") return { kind: "bool", read: (r) => (runAll(steps, r), v.read(r)) };
      const read = reader(this.budget.number(v, last));
      return { kind: "num", read: (r) => (runAll(steps, r), read(r)) };
    }
    const body = this.block(f.body, inner, scope, false);
    const steps = [...before, ...body.steps];
    if (!inner.gives) return { kind: "act", run: (r) => void runAll(steps, r) };
    if (!body.ends || inner.returns === null) throw new ScriptError(f, `${f.name} may end without giving a value: finish it with a \`return\``);
    const { at, bool } = inner.returns;
    return bool ? { kind: "bool", read: (r) => (runAll(steps, r), r.slots[at] === 1) } : { kind: "num", read: (r) => (runAll(steps, r), r.slots[at] ?? NaN) };
  }
}
const givesValue = (body: readonly Stmt[]): boolean => body.some((s) => (s.kind === "return" ? s.value !== null : s.kind === "if" ? givesValue(s.yes) || givesValue(s.no) : s.kind === "for" ? givesValue(s.body) : false));

export const NOTHING: Act = { kind: "none", why: null };
const NONE: readonly never[] = [];
const NO_FACTS = new Float64Array(0);
export const NO_TAPE = new Tape([]);
export const runSteps = (steps: readonly Step[], r: Run): void => void runAll(steps, r);

/** A file read down to its settings: everything above and around its main function. */
export interface Top {
  readonly r: Reader;
  readonly about: string;
  readonly lineOf: (name: string) => At;
  readonly text: (name: string, example: string) => string;
  readonly number: (name: string, or: number, min: number, max: number, places: number) => number;
}
/** The venue a file names, before it is known what kind it is. Null when it names none, or cannot be read. */
export function venueOf(source: string): string | null {
  try {
    const v = parse(source).find((s) => s.kind === "set" && s.name === "venue");
    return v?.kind === "set" && v.value.kind === "text" ? v.value.value.trim() : null;
  } catch (e) {
    if (e instanceof ScriptError) return /^venue[ \t]*=[ \t]*["']([^"'\n]*)["']/m.exec(source)?.[1]?.trim() ?? null;
    throw e;
  }
}
export const TOKEN_VENUE = "pumpfun";

export function topOf(source: string, params: Readonly<Record<string, unknown>>, dialect: Dialect): Top {
  const body = parse(source);
  const lineOf = (name: string): At => body.find((s) => s.kind === "set" && s.name === name) ?? { line: 1, column: 1 };
  const r = new Reader(params, dialect);
  // Lines of the day need it before the settings are read, wherever in the file it stands.
  const said = body.find((s) => s.kind === "set" && s.name === "timeframe");
  const frame = said?.kind === "set" && said.value.kind === "text" ? said.value.value.trim() : "";
  const known = TIMEFRAMES.find((t) => t === frame);
  if (known !== undefined) r.budget.barMs = BAR_MS[known];
  r.file(body);
  const stranger = r.strangers()[0];
  if (stranger !== undefined) throw new ScriptError({ line: 1, column: 1 }, `the file has no variable called \`${stranger.slice(0, 40)}\``);

  const missing = (name: string, example: string): never => {
    throw new ScriptError(lineOf(name), `set \`${name}\` at the top of the file, as in ${example}`);
  };
  const text = (name: string, example: string): string => {
    const v = r.top.get(name);
    return v?.kind === "text" && v.value.trim() !== "" ? v.value.trim() : missing(name, example);
  };
  const number = (name: string, or: number, min: number, max: number, places: number): number => {
    const v = r.top.get(name);
    if (v === undefined) return or;
    if (v.kind !== "const" || v.value < min || v.value > max || Math.abs(v.value * 10 ** places - Math.round(v.value * 10 ** places)) > 1e-6) throw new ScriptError(lineOf(name), `\`${name}\` is a ${places === 0 ? "whole " : ""}number from ${String(min)} to ${String(max)}${places === 0 ? "" : ", with at most 2 decimals"}`);
    return v.value;
  };
  const first = body[0];
  return { r, lineOf, text, number, about: first?.kind === "do" && first.value.kind === "text" ? first.value.value.trim().replace(/\s+/g, " ").slice(0, 400) : "" };
}

function build(source: string, passed: Passed): Script {
  if (venueOf(source) === TOKEN_VENUE) throw new ScriptError({ line: 1, column: 1 }, "this file trades new tokens, which have no price history to test on: run it on paper with start_token_hunt instead");
  const { r, lineOf, text, number, about } = topOf(source, passed.params ?? {}, BARS);
  const name = text("name", 'name = "Dip buyer"');
  if (name.length > 80) throw new ScriptError(lineOf("name"), "the name is too long: at most 80 characters");
  const said = text("timeframe", 'timeframe = "1h"');
  const timeframe = TIMEFRAMES.find((t) => t === said);
  if (timeframe === undefined) throw new ScriptError(lineOf("timeframe"), `timeframe is one of ${TIMEFRAMES.join(", ")}`);
  const own = r.top.get("universe");
  const listed = own?.kind === "list" ? own.items.map((v) => (v.kind === "text" ? v.value : "")) : [text("universe", 'universe = ["SOL", "ETH"]')];
  const universe = [...new Set(passed.universe ?? listed)];
  if (universe.length === 0 || universe.length > MAX_UNIVERSE || !universe.every((s) => SYMBOL.test(s))) throw new ScriptError(lineOf("universe"), `the universe is 1 to ${String(MAX_UNIVERSE)} market symbols in capitals, such as "SOL" or "EURUSD"`);
  const riskPct = number("risk_per_trade", 0.5, 0.05, 2, 2);
  const leverage = number("max_leverage", 3, 0.1, 25, 2);
  const cooldown = number("cooldown", 1, 0, 500, 0);

  const steps = r.main();
  if (r.budget.sides.size === 0) throw new ScriptError({ line: 1, column: 1 }, "the file never opens a trade: call go_long(stop=...) or go_short(stop=...) in on_bar()");
  const { need, signals } = r.budget;
  const slots = new Float64Array(r.budget.slots);
  let run: Run | null = null;
  const blank = (tape: Tape, symbol: string, own: Float64Array): Run => ({ tape, i: 0, symbol, side: 0, held: 0, profit: 0, slots: own, act: NOTHING, bad: 0, signs: 0, notes: [], tell: null, facts: NO_FACTS, peak: 0 });
  const named = (signs: number): string[] => signals.filter((_, k) => (signs & (1 << k)) !== 0);
  const at = (tape: Tape, i: number, symbol: string, position: Position | null): Run => {
    run ??= blank(tape, symbol, slots);
    run.tape = tape;
    run.i = i;
    run.symbol = symbol;
    run.side = position === null ? 0 : position.side === "long" ? 1 : -1;
    run.held = position?.bars ?? 0;
    run.profit = position?.profit ?? 0;
    run.act = NOTHING;
    run.bad = 0;
    run.signs = 0;
    if (run.notes.length > 0) run.notes = [];
    runAll(steps, run);
    return run;
  };
  const read = (tape: Tape, i: number, symbol: string, position: Position | null): Reading => {
    if (i < need) return { act: { kind: "none", why: `Waiting for ${String(need + 1)} closed bars.` }, signals: NONE, notes: NONE };
    const { act, bad, signs, notes } = at(tape, i, symbol, position);
    const signals_ = signs === 0 ? NONE : named(signs);
    // MN-SF-5: a bar with a value that does not exist gives no answer, not a guess.
    if (bad !== 0) return { act: { kind: "none", why: `Line ${String(bad)} could not be worked out on this bar, so it was skipped.` }, signals: signals_, notes };
    return { act: act.kind === "go" && signs !== 0 ? { kind: "go", ask: { ...act.ask, because: signals_ } } : act, signals: signals_, notes };
  };
  return {
    name,
    about,
    universe,
    timeframe,
    riskPct,
    leverage,
    cooldown,
    params: r.params,
    need,
    sides: [...r.budget.sides].sort(),
    uses: { limit: r.budget.uses.has("limit"), book: r.budget.uses.has("book"), facts: r.budget.uses.has("facts"), volume: r.budget.uses.has("volume") },
    markets: [...r.budget.markets],
    read,
    judge: (tape, i, symbol, position) => read(tape, i, symbol, position).act,
    checks: (tape, i, symbol) => {
      if (i < need) return [];
      const told: Told[] = [];
      // Its own memory, so nothing it works out can reach a run that decides.
      runAll(steps, { ...blank(tape, symbol, new Float64Array(r.budget.slots)), i, tell: told });
      return signals.map((name): Check => {
        const mine = told.filter((t) => t.name === name);
        const t = mine.find((x) => x.on) ?? mine[0];
        return t === undefined ? { name, on: null, any: false, parts: [] } : { ...t, parts: t.parts.map((p) => ({ ...p, a: finite(p.a), b: finite(p.b) })) };
      });
    },
    look: (tape, from, to, symbol) => {
      const on = signals.map((): number[] => []);
      const asks: { i: number; side: "long" | "short"; because: string[] }[] = [];
      for (let i = Math.max(from, need); i <= to; i += 1) {
        const { act, bad, signs } = at(tape, i, symbol, null);
        if (bad !== 0) continue;
        for (const [k, bars] of on.entries()) if ((signs & (1 << k)) !== 0) bars.push(i);
        if (act.kind === "go") asks.push({ i, side: act.ask.side, because: named(signs) });
      }
      const plots = r.plots.map(({ label, line }) => {
        const v = line.values(tape);
        return { label, values: Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => (from + k < line.need || !Number.isFinite(v[from + k]) ? null : (v[from + k] ?? null))) };
      });
      return { plots, signals: signals.map((name, k) => ({ name, on: on[k] ?? [] })), asks };
    },
  };
}

/** Reads a file. Whatever the text is, the answer is a script or what is wrong with it. */
export function readScript(source: string, passed: Passed = {}): ScriptResult {
  try {
    return { ok: true, script: build(source, passed) };
  } catch (e) {
    if (e instanceof ScriptError) return { ok: false, issue: { line: e.at.line, column: e.at.column, message: e.message } };
    throw e;
  }
}
