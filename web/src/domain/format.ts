// Formatting for the screen. Pure: no React, no API. Amounts arrive as exact micro-USDC strings
// and are formatted with bigint arithmetic; floats appear only for chart plotting
// (docs/ui-spec.md "Numbers on screen").

const MICRO = 1_000_000n;

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "-1116413579" -> "−1,116.41" (2 decimals, rounded toward zero, true minus sign). */
export function formatMicro(micro: string, decimals = 2): string {
  if (!/^-?[0-9]+$/.test(micro)) return "—";
  const negative = micro.startsWith("-");
  const abs = BigInt(negative ? micro.slice(1) : micro);
  const scale = 10n ** BigInt(6 - Math.min(6, Math.max(0, decimals)));
  const cents = abs / scale;
  const unit = MICRO / scale;
  const whole = cents / unit;
  const frac = (cents % unit).toString().padStart(Math.min(6, Math.max(0, decimals)), "0");
  const body = decimals <= 0 ? group(whole.toString()) : `${group(whole.toString())}.${frac}`;
  return negative && cents !== 0n ? `−${body}` : body;
}

export type Direction = "up" | "down" | "flat";

/** Sign of a micro amount or a decimal text such as "-11.16%". */
export function directionOf(value: string): Direction {
  const m = /^(-)?([0-9.,]+)/.exec(value.trim());
  if (m === null) return "flat";
  const digits = (m[2] ?? "").replace(/[^0-9]/g, "");
  if (/^0*$/.test(digits)) return "flat";
  return m[1] === "-" ? "down" : "up";
}

/** A signed value for display: "+1,234.56" / "−1,234.56", never colour alone (WCAG 1.4.1). */
export function signedMicro(micro: string): string {
  const body = formatMicro(micro).replace("−", "");
  // The sign follows what is shown: -0.0009 USDC prints as 0.00, not −0.00.
  const d = /[1-9]/.test(body) ? directionOf(micro) : "flat";
  return d === "down" ? `−${body}` : d === "up" ? `+${body}` : body;
}

/** "-11.16%" -> "−11.16%", "5%" -> "+5%". */
export function signedPct(text: string): string {
  const d = directionOf(text);
  const body = text.trim().replace(/^[-+]/, "");
  return d === "down" ? `−${body}` : d === "up" ? `+${body}` : body;
}

export const arrowOf = (d: Direction): string => (d === "up" ? "↑" : d === "down" ? "↓" : "");

/** "So11111111111111111111111111111111111111112" -> "So11…1112". */
export const shortAddress = (a: string): string => (a.length <= 10 ? a : `${a.slice(0, 4)}…${a.slice(-4)}`);

/** A decimal USD text with grouping and at most `places` decimals, without floats. */
export function formatUsdText(text: string, places = 2): string {
  const m = /^(-)?([0-9]+)(?:\.([0-9]+))?$/.exec(text.trim());
  if (m === null) return text;
  const frac = (m[3] ?? "").slice(0, places).padEnd(places, "0");
  return `${m[1] === "-" ? "−" : ""}$${group(m[2] ?? "0")}${places > 0 ? `.${frac}` : ""}`;
}

/** A price with enough significant digits for long-tail tokens. */
export function formatPrice(text: string): string {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(text.trim());
  if (m === null) return text;
  const whole = m[1] ?? "0";
  const frac = m[2] ?? "";
  if (whole !== "0") return `$${group(whole)}.${frac.slice(0, whole.length > 3 ? 2 : 4).padEnd(2, "0")}`;
  const lead = /^0*/.exec(frac)?.[0].length ?? 0;
  return `$0.${frac.slice(0, Math.min(frac.length, lead + 4)).padEnd(2, "0")}`;
}

/** Tick n of a 1-second tape as a clock offset: 0:00, 4:12, 1:02:03. */
export function tickClock(tick: number): string {
  const t = Math.max(0, Math.floor(tick));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${String(h)}:${String(m).padStart(2, "0")}:${ss}` : `${String(m)}:${ss}`;
}

/** Plot value for a decimal price text (charts only). */
export const plotNumber = (text: string): number => {
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
};

const RELATIVE = [
  { ms: 86_400_000, unit: "d" },
  { ms: 3_600_000, unit: "h" },
  { ms: 60_000, unit: "m" },
] as const;

/** "3h ago" for the last month; older than that, the date ("on 1 Jan 1970", in UTC). */
export function ago(then: number, now: number): string {
  const d = Math.max(0, now - then);
  if (d >= 30 * 86_400_000) return `on ${new Date(then).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
  for (const r of RELATIVE) if (d >= r.ms) return `${String(Math.floor(d / r.ms))}${r.unit} ago`;
  return "just now";
}

/** How long a stretch of time is, in the largest unit that fits: "12 days", "1 day", "5 hours", "40 min". */
export function spanWords(ms: number): string {
  const many = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? "" : "s"}`;
  const hours = ms / 3_600_000;
  if (hours >= 23.5) return many(Math.round(hours / 24), "day");
  if (hours >= 0.995) return many(Math.round(hours), "hour");
  return `${String(Math.max(0, Math.round(ms / 60_000)))} min`;
}
