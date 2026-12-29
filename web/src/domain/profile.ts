import type { Curve, Curves, Portfolio, PublicProfile } from "../api/schemas.js";

// A profile page as books: one kind of account each (paper, sandbox, live, Pump.fun), in one
// currency, never added together. The owner's page and the public page draw the same books. Pure.

export interface BookRun {
  readonly key: string;
  readonly name: string;
  readonly market: string;
  readonly status: string;
  readonly pnl: string;
  readonly starting: string;
  /** Where the run opens, or null on a public page. */
  readonly to: string | null;
}
export interface Book {
  readonly key: string;
  readonly label: string;
  readonly unit: "USD" | "SOL";
  readonly count: number;
  readonly running: number;
  readonly starting: string;
  readonly pnl: string;
  readonly curve: Curve;
  readonly runs: readonly BookRun[];
}

/** Only accounts with runs; a page opens on the first, so live comes before paper. */
const filled = (books: readonly Book[]): Book[] => books.filter((b) => b.count > 0);

export function booksOf(p: Portfolio, c: Curves | null): Book[] {
  const usd = (key: "paper" | "sandbox" | "live", label: string): Book => {
    const b = p.deployments.by_mode[key];
    return { key, label, unit: "USD", count: b.count, running: b.running, starting: b.starting_usd, pnl: b.pnl_usd, curve: c?.usd[key] ?? [], runs: p.deployments.items.filter((x) => x.mode === key).map((x) => ({ key: x.id, name: x.name, market: x.symbol, status: x.status, pnl: x.pnl_usd, starting: x.starting_usd, to: `/app/desk/${x.id}` })) };
  };
  const sol = (key: "paper" | "live", label: string): Book => {
    const b = p.hunts.by_mode[key];
    return { key: `pumpfun-${key}`, label, unit: "SOL", count: b.count, running: b.running, starting: b.starting_sol, pnl: b.pnl_sol, curve: c?.sol[key] ?? [], runs: p.hunts.items.filter((x) => x.mode === key).map((x) => ({ key: x.id, name: x.name, market: "Pump.fun", status: x.status, pnl: x.pnl_sol, starting: x.starting_sol, to: `/app/playbooks/${x.id}` })) };
  };
  return filled([usd("live", "Live"), sol("live", "Pump.fun live"), usd("paper", "Paper"), sol("paper", "Pump.fun paper"), usd("sandbox", "Sandbox")]);
}

export function publicBooksOf(p: PublicProfile): Book[] {
  const book = (key: string, label: string, unit: "USD" | "SOL", b: PublicProfile["usd"]): Book => ({ key, label, unit, count: b.count, running: b.running, starting: b.starting, pnl: b.pnl, curve: b.curve, runs: b.runs.map((r, i) => ({ key: String(i), name: r.name, market: r.market, status: r.status, pnl: r.pnl, starting: r.starting, to: null })) });
  return filled([book("paper", "Paper", "USD", p.usd), book("pumpfun-paper", "Pump.fun paper", "SOL", p.sol)]);
}

/** A decimal text in millionths, exactly; null when it is not one. */
function millionths(text: string): bigint | null {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (m === null) return null;
  const abs = BigInt((m[2] ?? "0") + (m[3] ?? "").slice(0, 6).padEnd(6, "0"));
  return m[1] === "-" ? -abs : abs;
}

/** "-1.50" on "100.00" is "-1.50%", to the nearest hundredth so a loss never reads smaller than it is; null when there was nothing to start with. */
export function percentOf(pnl: string, starting: string): string | null {
  const [a, b] = [millionths(pnl), millionths(starting)];
  if (a === null || b === null || b <= 0n) return null;
  const size = ((a < 0n ? -a : a) * 20_000n + b) / (2n * b);
  const abs = size.toString().padStart(3, "0");
  return `${a < 0n && size > 0n ? "-" : ""}${abs.slice(0, -2)}.${abs.slice(-2)}%`;
}

export interface Plot {
  readonly points: readonly { readonly at: number; readonly text: string; readonly x: number; readonly y: number }[];
  /** Where nothing was made or lost, from the top. */
  readonly zero: number;
}

/** Where the line ends, so the dot on its end is whole. */
export const RIGHT = 97;

/** The curve in a 100 by 100 box, zero always inside it, with room above for the words. */
export function plotOf(curve: Curve): Plot {
  const values = curve.map(([, v]) => Number(v));
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const span = high - low || 1;
  const from = curve[0]?.[0] ?? 0;
  const wide = (curve.at(-1)?.[0] ?? 0) - from || 1;
  const y = (v: number): number => (high === low ? 70 : 92 - ((v - low) / span) * 52);
  return { zero: y(0), points: curve.map(([at, text], i) => ({ at, text, x: curve.length === 1 ? RIGHT : ((at - from) / wide) * RIGHT, y: y(values[i] ?? 0) })) };
}

/** The point nearest to `x` (0 to 100), or null when there is none. */
export const nearest = (p: Plot, x: number): Plot["points"][number] | null => p.points.reduce<Plot["points"][number] | null>((best, q) => (best === null || Math.abs(q.x - x) < Math.abs(best.x - x) ? q : best), null);

const SIDE = 5;
/** A mark for someone with no picture: a mirrored 5 by 5 pattern, the same each time for a name. */
export function markOf(seed: string): readonly (readonly [number, number])[] {
  let h = 2_166_136_261;
  for (const c of seed) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16_777_619) >>> 0;
  const cells: [number, number][] = [];
  for (let y = 0; y < SIDE; y += 1)
    for (let x = 0; x < 3; x += 1) {
      h = (Math.imul(h, 1_103_515_245) + 12_345) >>> 0;
      if ((h >>> 16) % 100 >= 52) continue;
      cells.push([x, y]);
      if (x < 2) cells.push([SIDE - 1 - x, y]);
    }
  return cells.length === 0 ? [[2, 2]] : cells;
}

/** "2026-12" -> "December 2026". */
export function sinceText(month: string): string {
  const t = Date.parse(`${month}-01T00:00:00Z`);
  return Number.isNaN(t) ? month : new Date(t).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
