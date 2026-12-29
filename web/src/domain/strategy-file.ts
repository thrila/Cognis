import type { FileInfo, FileParam } from "../api/schemas.js";

// A strategy file as the editor holds it: its text, and the values passed to its variables. The
// server reads files and owns what is allowed; this only colours the text and edits two settings.

export const TIMEFRAMES = [
  { value: "5m", label: "5 minutes" },
  { value: "15m", label: "15 minutes" },
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
] as const;

export type Value = number | boolean;
export interface Draft {
  readonly source: string;
  /** Only values that differ from the file's own. */
  readonly params: Readonly<Record<string, Value>>;
}
/** What the API takes. The same draft always gives the same text, so it can be a key. */
export const bodyOf = (d: Draft): { source: string; params?: Record<string, Value> } => {
  const names = Object.keys(d.params).sort((a, b) => a.localeCompare(b));
  return names.length === 0 ? { source: d.source } : { source: d.source, params: Object.fromEntries(names.map((n) => [n, d.params[n] ?? 0])) };
};

const allowed = (p: FileParam, v: Value): boolean => {
  if (p.min === null || p.max === null) return typeof v === "boolean" && typeof p.default === "boolean";
  return typeof v === "number" && v >= p.min && v <= p.max && (!whole(p) || Number.isInteger(v));
};
const whole = (p: FileParam): boolean => [p.default, p.min, p.max, p.step].every((v) => Number.isInteger(v));

/** Passed values the file still has a place for, less those that say what it says already. */
export function fitParams(params: Draft["params"], file: Pick<FileInfo, "params">): Record<string, Value> {
  return Object.fromEntries(
    Object.entries(params).filter(([name, v]) => {
      const p = file.params.find((x) => x.name === name);
      return p !== undefined && p.default !== v && allowed(p, v);
    }),
  );
}
export const valueOf = (d: Draft, p: FileParam): Value => d.params[p.name] ?? p.default;
export function withParam(d: Draft, p: FileParam, v: Value): Draft {
  const { [p.name]: _, ...rest } = d.params;
  return { ...d, params: v === p.default ? rest : { ...rest, [p.name]: v } };
}

const setting = (source: string, find: RegExp, line: string): string => (find.test(source) ? source.replace(find, () => line) : `${line}\n${source}`);
export const withUniverse = (source: string, markets: readonly string[]): string => setting(source, /^universe[ \t]*=[ \t]*\[[^\]]*\]/m, `universe = [${markets.map((m) => `"${m}"`).join(", ")}]`);
export const withLaunchpads = (source: string, pads: readonly string[]): string => setting(source, /^launchpads[ \t]*=[ \t]*\[[^\]]*\]/m, `launchpads = [${pads.map((p) => `"${p}"`).join(", ")}]`);
export const withTimeframe = (source: string, timeframe: string): string => setting(source, /^timeframe[ \t]*=[ \t]*(?:"[^"\n]*"|'[^'\n]*')/m, `timeframe = "${timeframe}"`);

/** "pullback.cg" from a strategy's name. */
export const fileName = (name: string): string => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "strategy"}.cg`;

export type Tone = "comment" | "text" | "number" | "word" | "order" | "call" | "price" | "plain";
export interface Piece {
  readonly tone: Tone;
  readonly text: string;
}
const WORDS = new Set(["def", "if", "elif", "else", "for", "in", "range", "return", "and", "or", "not", "True", "False", "None", "pass", "break", "continue"]);
const PRICES = new Set(["open", "high", "low", "close", "hl2", "hlc3", "hour", "weekday", "symbol", "position", "age", "price", "liquidity", "market_cap", "holders", "traders_1h", "volume_1h", "volume_5m", "change_5m", "buy_share", "dev_share", "top_share", "safe", "graduated"]);
const PIECE = /("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(#[^\n]*)|((?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)/g;

/** The text in pieces to colour. Joined, they are exactly the text. */
export function coloured(source: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of source.matchAll(PIECE)) {
    if (m.index > at) out.push({ tone: "plain", text: source.slice(at, m.index) });
    const text = m[0];
    at = m.index + text.length;
    const [, quoted, comment, number] = m;
    const after = source[at] === "(";
    const tone: Tone = quoted !== undefined ? "text" : comment !== undefined ? "comment" : number !== undefined ? "number" : WORDS.has(text) ? "word" : text.startsWith("go_") || (text === "buy" && after) ? "order" : PRICES.has(text) ? "price" : after ? "call" : "plain";
    out.push({ tone, text });
  }
  if (at < source.length) out.push({ tone: "plain", text: source.slice(at) });
  return out;
}

/** What Enter types: a new line as far in as this one, one step further after a colon. */
export function newLine(source: string, at: number): string {
  const line = source.slice(source.lastIndexOf("\n", at - 1) + 1, at);
  const deep = /^ */.exec(line)?.[0] ?? "";
  return `\n${deep}${/:\s*(?:#.*)?$/.test(line) ? "    " : ""}`;
}

/** A number as short as its step allows: 2.5, not 2.5000000000000004. */
export const shown = (v: number): string => String(Number(v.toFixed(6)));

export interface Axis {
  readonly name: string;
  readonly label: string;
}
/** "Stop, in ATRs: 2.5. Target, in stops: 3." */
export const atPlace = (axes: readonly Axis[], t: { readonly x: number; readonly y: number | null }): string => [t.x, t.y].flatMap((v, i) => (v === null || axes[i] === undefined ? [] : [`${axes[i].label}: ${shown(v)}`])).join(" · ");
/** The draft with these values passed. */
export const withValues = (d: Draft, values: Readonly<Record<string, Value>>): Draft => ({ ...d, params: { ...d.params, ...values } });
/** The draft with a tested pair's values passed. */
export const withPlace = (d: Draft, axes: readonly Axis[], t: { readonly x: number; readonly y: number | null }): Draft => ({ ...d, params: { ...d.params, ...Object.fromEntries([t.x, t.y].flatMap((v, i) => (v === null || axes[i] === undefined ? [] : [[axes[i].name, v] as const]))) } });
