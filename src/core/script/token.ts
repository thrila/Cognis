import { CALLS, combine, only, type Call } from "./builtins.js";
import { ScriptError, type Issue } from "./lexer.js";
import { NO_TAPE, NOTHING, runSteps, topOf, TOKEN_VENUE, type Dialect, type Param } from "./script.js";
import { reader, type Ask, type Budget, type Run, type Val, type Said } from "./values.js";
import type { Given } from "./builtins.js";

// A strategy file for new tokens (SPEC.md "Pump.fun"): the same language as a file for markets,
// judged on what the feed says about a token now instead of on bars, since a token minutes old has
// no bars to speak of. on_token() is called for every token seen, and for each one held.

/** What a file can ask about a token, in the order `facts` holds them. */
export const FACTS = ["age", "price", "liquidity", "market_cap", "holders", "traders_1h", "volume_1h", "volume_5m", "change_5m", "buy_share", "dev_share", "top_share", "safe", "graduated"] as const;
const YES_NO: ReadonlySet<string> = new Set(["safe", "graduated"]);

/** Set when a file read something the feed does not say: no source line is to blame. */
const UNSAID = -1;
const fact = (i: number, yesNo: boolean): Val => {
  const read = (r: Run): number => {
    const v = r.facts[i] ?? NaN;
    if (!Number.isFinite(v) && r.bad === 0) r.bad = UNSAID;
    return v;
  };
  return yesNo ? { kind: "bool", read: (r) => read(r) === 1 } : { kind: "num", read };
};

const LIMITS = { stop: [3, 90], target: [3, 5_000], trail: [3, 90], hold: [2, 10_080], size: [0.1, 1] } as const;
type Part = keyof typeof LIMITS;
const PARTS: readonly Part[] = ["stop", "target", "trail", "hold", "size"];
const UNIT: Readonly<Record<Part, string>> = { stop: "%", target: "%", trail: "%", hold: " minutes", size: "" };

function buy(b: Budget, g: Given): Val {
  if (g.args.length > 0) throw new ScriptError(g.at, "name what you give buy, as in buy(stop=20, target=50)");
  for (const key of g.named.keys()) if (key !== "score" && !PARTS.some((p) => p === key)) throw new ScriptError(g.at, `buy takes stop, target, trail, hold, size and score, not \`${key}\``);
  const get = (key: string): Extract<Val, { kind: "const" | "num" }> | null => {
    const v = g.named.get(key);
    return v === undefined || v.kind === "none" ? null : b.number(v, g.at);
  };
  if (get("stop") === null) throw new ScriptError(g.at, "buy needs a stop, in percent: buy(stop=20)");
  const line = `Line ${String(g.at.line)}`;
  // Written the way round that also refuses a value that is not a number.
  const wrong = (part: Part, v: number): string | null => {
    const [least, most] = LIMITS[part];
    return v >= least && v <= most && (part !== "hold" || Number.isInteger(v)) ? null : `${line} asked for a ${part} of ${String(v)}${UNIT[part]}: it must be ${part === "hold" ? "a whole number " : ""}from ${String(least)} to ${String(most)}${UNIT[part]}.`;
  };
  const parts = PARTS.map((part) => ({ part, v: get(part) }));
  for (const { part, v } of parts) {
    const early = v?.kind === "const" ? wrong(part, v.value) : null;
    if (early !== null) throw new ScriptError(g.at, early.slice(line.length + 1));
  }
  const score = get("score");
  const [scored, reads] = [score === null ? null : reader(score), parts.map(({ part, v }) => ({ part, read: v === null ? null : reader(v) }))];
  b.sides.add("long");
  return {
    kind: "act",
    run: (r) => {
      const got: Partial<Record<Part, number>> = {};
      for (const { part, read } of reads) {
        if (read === null) continue;
        const v = read(r);
        const why = wrong(part, v);
        if (why !== null) {
          r.act = { kind: "none", why };
          return;
        }
        got[part] = v;
      }
      const bps = (v: number | undefined): number | null => (v === undefined ? null : Math.round(v * 100));
      const ask: Ask = { side: "long", stopBps: bps(got.stop) ?? 0, takeBps: bps(got.target), trailBps: bps(got.trail), holdBars: got.hold ?? null, sizePct: Math.round((got.size ?? 1) * 100), score: scored === null ? 0 : scored(r), because: [] };
      r.act = { kind: "go", ask };
    },
  };
}

const kept = (name: string): [string, Call] => {
  const call = CALLS.get(name);
  if (call === undefined) throw new Error(`no ${name}`);
  return [name, call];
};
export const TOKENS: Dialect = {
  names: new Map(FACTS.map((n, i): [string, Val] => [n, fact(i, YES_NO.has(n))])),
  calls: new Map<string, Call>([
    ...["abs", "min", "max", "sqrt", "log", "signal", "note", "go_flat"].map(kept),
    ["buy", buy],
    // Percent of one amount in another, such as pct(volume_5m, liquidity).
    [
      "pct",
      (b, g) => {
        only(g, "pct", "two amounts, as in pct(volume_5m, liquidity)", g.args.length === 2);
        return combine(b, g.at, "pct", g.args[0] ?? { kind: "none" }, g.args[1] ?? { kind: "none" }, (x, y) => (x / y) * 100);
      },
    ],
  ]),
  position: new Map<string, Val>([
    ["open", { kind: "bool", read: (r) => r.side !== 0 }],
    ["profit", { kind: "num", read: (r) => r.profit }],
    ["peak", { kind: "num", read: (r) => r.peak }],
    ["minutes", { kind: "num", read: (r) => r.held }],
  ]),
  main: "on_token",
  when: "with each token it is shown",
  given: "facts such as `liquidity` are already there",
};

/** An open token trade as a file sees it. Percent of the entry price, and minutes. */
export interface TokenPosition {
  readonly profit: number;
  readonly peak: number;
  readonly minutes: number;
}
export type TokenAct = { readonly kind: "none"; readonly why: string | null } | { readonly kind: "flat" } | { readonly kind: "go"; readonly ask: Ask };
export interface TokenScript {
  readonly name: string;
  readonly about: string;
  readonly launchpads: readonly string[];
  readonly params: readonly Param[];
  /** Settings by name, as numbers; what is left out is not here. */
  readonly settings: Readonly<Record<string, number>>;
  readonly lineOf: (name: string) => { readonly line: number; readonly column: number };
  readonly signals: readonly string[];
  readonly judge: (facts: Float64Array, position: TokenPosition | null) => TokenAct;
  /** The signals true for a token, whether or not it would be bought. */
  readonly signs: (facts: Float64Array) => readonly string[];
  /** What the file says about it with note(...). */
  readonly notes: (facts: Float64Array, position: TokenPosition | null) => readonly Said[];
}
export type TokenResult = { readonly ok: true; readonly script: TokenScript } | { readonly ok: false; readonly issue: Issue };

export const SETTINGS = ["bankroll", "per_trade", "max_open", "max_trades_per_day", "max_losses_in_row", "daily_loss", "total_loss", "max_round_trip"] as const;

function build(source: string, params: Readonly<Record<string, unknown>>): TokenScript {
  const { r, about, lineOf, text } = topOf(source, params, TOKENS);
  const name = text("name", 'name = "New launches"');
  if (name.length > 60) throw new ScriptError(lineOf("name"), "the name is too long: at most 60 characters");
  if (text("venue", `venue = "${TOKEN_VENUE}"`) !== TOKEN_VENUE) throw new ScriptError(lineOf("venue"), `a file with on_token() says venue = "${TOKEN_VENUE}"`);
  const pads = r.top.get("launchpads");
  if (pads !== undefined && pads.kind !== "list") throw new ScriptError(lineOf("launchpads"), 'launchpads is a list, as in launchpads = ["pump.fun"]');
  const settings: Record<string, number> = {};
  for (const key of SETTINGS) {
    const v = r.top.get(key);
    if (v === undefined) continue;
    if (v.kind !== "const") throw new ScriptError(lineOf(key), `\`${key}\` is a number`);
    settings[key] = v.value;
  }
  const steps = r.main();
  if (r.budget.sides.size === 0) throw new ScriptError({ line: 1, column: 1 }, "the file never buys: call buy(stop=...) in on_token()");
  const { signals } = r.budget;
  const run: Run = { tape: NO_TAPE, i: 0, symbol: "", side: 0, held: 0, profit: 0, slots: new Float64Array(r.budget.slots), act: NOTHING, bad: 0, signs: 0, notes: [], tell: null, facts: new Float64Array(0), peak: 0 };
  const at = (facts: Float64Array, p: TokenPosition | null): string[] => {
    run.facts = facts;
    run.side = p === null ? 0 : 1;
    run.held = p?.minutes ?? 0;
    run.profit = p?.profit ?? 0;
    run.peak = p?.peak ?? 0;
    run.act = NOTHING;
    run.bad = 0;
    run.signs = 0;
    if (run.notes.length > 0) run.notes = [];
    runSteps(steps, run);
    return signals.filter((_, k) => (run.signs & (1 << k)) !== 0);
  };
  return {
    name,
    about,
    launchpads: pads === undefined ? [] : pads.items.map((v) => (v.kind === "text" ? v.value : "")),
    params: r.params,
    settings,
    lineOf,
    signals,
    judge: (facts, position) => {
      const because = at(facts, position);
      if (run.bad !== 0) return { kind: "none", why: run.bad === UNSAID ? "The feed does not say everything this file asks." : `Line ${String(run.bad)} could not be worked out for this token.` };
      return run.act.kind === "go" ? { kind: "go", ask: { ...run.act.ask, because } } : run.act;
    },
    signs: (facts) => at(facts, null),
    notes: (facts, position) => (at(facts, position), run.notes),
  };
}

/** Reads a token file. Whatever the text is, the answer is a script or what is wrong with it. */
export function readTokenScript(source: string, params: Readonly<Record<string, unknown>> = {}): TokenResult {
  try {
    return { ok: true, script: build(source, params) };
  } catch (e) {
    if (e instanceof ScriptError) return { ok: false, issue: { line: e.at.line, column: e.at.column, message: e.message } };
    throw e;
  }
}
