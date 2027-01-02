import type { SignalCheck, Waiting } from "../api/schemas.js";

// How a signal's numbers read on a run's page (SPEC.md "What a run is waiting for").

const digits = [5, 6].map((n) => new Intl.NumberFormat("en-US", { maximumSignificantDigits: n }));
const said = (v: number): string => digits[Math.abs(v) < 1000 ? 0 : 1]?.format(v) ?? String(v);
const shown = (label: string | null, v: number | null): string => [label, v === null ? "no value yet" : said(v)].filter((s) => s !== null).join(" ");
type Part = SignalCheck["parts"][number];
/** "heat 42.5, needs < 38", or "heat 31 < 38" once it holds. */
export const partText = (p: Part): string => `${shown(p.left, p.a)}${p.yes ? "" : ", needs"} ${p.op} ${shown(p.right, p.b)}`;
/** When the bar now forming closes: two bars after the last closed one opened. */
export const nextClose = (markets: readonly Waiting[], barMs: number): number => Math.max(...markets.map((m) => m.bar)) + 2 * barMs;
