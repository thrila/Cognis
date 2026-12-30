// A market pattern being chosen on the alerts page: the kinds there are, what each lets you set,
// and what is sent. The server has the last word on all of it.

export const PATTERNS = [
  { kind: "breakout", label: "Breakout", about: "The price closes outside its recent range.", sides: ["up", "down"], numbers: [{ name: "length", label: "Range, in bars", min: 5, max: 200, step: 1, first: 20 }] },
  { kind: "trend_cross", label: "Trend change", about: "The fast average crosses the slow one.", sides: ["up", "down"], numbers: [{ name: "fast", label: "Fast average", min: 3, max: 60, step: 1, first: 20 }, { name: "slow", label: "Slow average", min: 5, max: 150, step: 1, first: 50 }] },
  { kind: "big_move", label: "Big move", about: "One bar moves far more than usual.", sides: ["either", "up", "down"], numbers: [{ name: "size", label: "Times the usual", min: 1, max: 10, step: 0.5, first: 2.5 }] },
  { kind: "squeeze", label: "Squeeze", about: "The calmest the price has been in a while.", sides: [], numbers: [{ name: "length", label: "Compared with, in bars", min: 30, max: 200, step: 5, first: 100 }] },
  { kind: "stretched", label: "Stretched", about: "The price has run too far, too fast (RSI).", sides: ["up", "down"], numbers: [{ name: "level", label: "RSI level", min: 55, max: 95, step: 1, first: 70 }] },
  { kind: "engulfing", label: "Engulfing", about: "One bar swallows the one before, the other way.", sides: ["up", "down"], numbers: [] },
  { kind: "price", label: "Price level", about: "The price closes past a level you set.", sides: ["up", "down"], numbers: [] },
] as const;
export type PatternKind = (typeof PATTERNS)[number]["kind"];
export type Side = "up" | "down" | "either";
export const SIDE: Readonly<Record<Side, string>> = { up: "Up", down: "Down", either: "Either way" };

export interface PatternDraft {
  readonly kind: PatternKind;
  readonly side: Side;
  readonly numbers: Readonly<Record<string, number>>;
  /** The price level, as typed. */
  readonly level: string;
}
export const partsOf = (kind: PatternKind): (typeof PATTERNS)[number] => PATTERNS.find((p) => p.kind === kind) ?? PATTERNS[0];

export function draftOf(kind: PatternKind): PatternDraft {
  const p = partsOf(kind);
  return { kind, side: p.sides[0] ?? "up", numbers: Object.fromEntries(p.numbers.map((n) => [n.name, n.first])), level: "" };
}

/** What to send, or null while something is missing or cannot be. */
export function patternWire(d: PatternDraft): Record<string, unknown> | null {
  const p = partsOf(d.kind);
  const side = p.sides.length === 0 ? {} : { side: d.side };
  if (d.kind === "price") {
    const level = Number(d.level.replaceAll(",", "").trim() || NaN);
    return Number.isFinite(level) && level > 0 && level <= 1e9 ? { kind: d.kind, ...side, level } : null;
  }
  if (d.kind === "trend_cross" && (d.numbers["fast"] ?? 0) >= (d.numbers["slow"] ?? 0)) return null;
  return { kind: d.kind, ...side, ...d.numbers };
}
