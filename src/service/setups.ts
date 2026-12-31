import { z } from "zod";
import { beforeSeal } from "../core/proof.js";
import { draftOf, everyTime, levelsFor, nearest, ownLine, reachOf, usualExits, WAYS, wordsOf, type Near, type Time, type Way } from "../core/setup.js";
import { readScript } from "../core/script/script.js";
import { tapeOf } from "../core/script/tape.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { price } from "../model/fixed.js";
import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";
import type { Priced } from "./execution.js";

// Reading the bars a person marked on a chart (SPEC.md "Day levels, and a strategy from a marked
// chart"). It answers and keeps nothing: saving is create_playbook's, after the person agreed.

const LEVELS = levelsFor("1h").map((l) => l.id);
export const ReadSetupInput = z.strictObject({
  symbol: z.string().regex(/^[A-Z0-9]{1,16}$/, "a market symbol, such as SOL"),
  timeframe: z.enum(["5m", "15m", "1h", "4h"]).default("5m"),
  marks: z
    .array(z.strictObject({ time: z.number().int().min(0).max(8_640_000_000_000_000), side: z.enum(["long", "short"]), price: z.number().positive().max(1e12).optional() }))
    .min(1)
    .max(10),
  level: z.enum(LEVELS).optional(),
  /** Any line of the language on this market's own bars. */
  line: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_ .,()[\]+\-*/]+$/, "one line of a strategy file, such as ema(close, 34)")
    .optional(),
  way: z.enum(WAYS).default("bounce"),
  room: z.number().min(0).max(3).optional(),
  reward: z.number().min(0.5).max(5).optional(),
  hold: z.number().int().min(1).max(2_000).optional(),
});

const n = (v: bigint): number => Number(price(v));
const short = (v: number): number => Number(v.toPrecision(8));
const at = (time: number): string => `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
/** A price read off a picture may be this far outside its bar. */
const SLACK = 0.002;

type Read = { readonly time: number; readonly side: "long" | "short"; readonly i: number; readonly bar: Candle; readonly near: readonly Near[] } | { readonly time: number; readonly side: "long" | "short"; readonly unclear: string };

const nearView = (x: Near) => ({ level: x.level, name: x.name, price: short(x.price), off: short(x.off), distance: Number(x.units.toFixed(2)), unit: x.unit, did: x.did });

/** Won and lost, and the percents added up, one equal stake a time. */
const tally = (all: readonly Time[]) => {
  const ended = all.flatMap((t) => (t.pct === null ? [] : [t.pct]));
  const won = ended.filter((p) => p > 0).length;
  return { times: all.length, won, lost: ended.length - won, not_ended: all.length - ended.length, added_up_pct: Number(ended.reduce((s, p) => s + p, 0).toFixed(2)) };
};

export interface SetupDeps {
  bars: (symbol: string, timeframe: Timeframe) => Promise<Result<Priced[]>>;
}
export class SetupService {
  constructor(private readonly d: SetupDeps) {}

  async read(i: z.output<typeof ReadSetupInput>): Promise<Result<unknown>> {
    const h = await this.d.bars(i.symbol, i.timeframe);
    if (!h.ok) return h;
    const candles = h.value[0]?.candles ?? [];
    const step = BAR_MS[i.timeframe];
    const index = new Map(candles.map((c, k) => [c.time, k]));
    const own = i.line === undefined ? null : ownLine(i.line);
    if (own !== null) {
      if (i.level !== undefined) return fail(appError("invalid_input", "either a level or a line, not both", { path: "line", fix: "send one of them" }));
      const reads = readScript(draftOf({ symbol: i.symbol, timeframe: i.timeframe, side: "long", level: own, way: i.way, reach: 0.5, exits: usualExits(i.timeframe) }));
      if (!reads.ok) return fail(appError("invalid_input", `that line does not read: ${reads.issue.message}`, { path: "line", fix: "get_playbook_schema lists the lines there are" }));
    }
    const marks = i.marks.map((m): Read => {
      const time = m.time - (m.time % step);
      const k = index.get(time);
      const bar = k === undefined ? undefined : candles[k];
      if (k === undefined || bar === undefined) return { time, side: m.side, unclear: `there is no closed ${i.timeframe} bar of ${i.symbol} at ${at(time)}: Cognis has them from ${at(candles[0]?.time ?? 0)} to ${at(candles.at(-1)?.time ?? 0)}` };
      if (m.price !== undefined && (m.price < n(bar.low) * (1 - SLACK) || m.price > n(bar.high) * (1 + SLACK))) return { time, side: m.side, unclear: `${i.symbol} traded from ${String(n(bar.low))} to ${String(n(bar.high))} at ${at(time)}, not at ${String(m.price)}: check the market, the date and the chart's time zone` };
      const near = nearest(candles, k, m.side, i.timeframe, own);
      return { time, side: m.side, i: k, bar, near };
    });
    const clear = marks.flatMap((m) => ("near" in m ? [m] : []));
    const views = marks.map((m) =>
      "near" in m
        ? { time: m.time, side: m.side, bar: { open: n(m.bar.open), high: n(m.bar.high), low: n(m.bar.low), close: n(m.bar.close) }, near: m.near.map(nearView), says: m.near[0] === undefined ? "No line was near this bar." : `Nearest: the ${m.near[0].name}, ${Math.abs(m.near[0].units).toFixed(2)} ${m.near[0].unit} from the wick.` }
        : { time: m.time, side: m.side, unclear: m.unclear },
    );
    // A level several marks share says more than the nearest one of any.
    const candidates = own === null ? levelsFor(i.timeframe) : [own];
    const did = (way: Way) => (x: Near): boolean => x.did.includes(way);
    const shared = candidates
      .flatMap((l) => {
        const hits = clear.flatMap((m) => m.near.filter((x) => x.level === l.id && did(i.way)(x)));
        return hits.length === 0 ? [] : [{ level: l.id, name: l.name, marks: hits.length, distance: Number((hits.reduce((s, x) => s + Math.abs(x.units), 0) / hits.length).toFixed(2)), unit: l.unit.name }];
      })
      .sort((a, b) => b.marks - a.marks || a.distance - b.distance);
    const read = { symbol: i.symbol, timeframe: i.timeframe, way: i.way, marks: views, levels: shared };
    const unclear = marks.length - clear.length;
    if (i.level === undefined && own === null)
      return ok({
        ...read,
        next:
          unclear > 0
            ? "Ask the person about the marks that are unclear, then send them again. Do not guess."
            : shared.length === 0
              ? `No line was found that these bars ${i.way === "bounce" ? "came back from" : "broke through"}. Say so, and ask what they saw: way can be "${i.way === "bounce" ? "break" : "bounce"}", and line takes any line of the language, such as ema(close, 34). A rule from here would be a guess.`
              : "Tell the person which lines these are and ask which one they meant. Then call again with that level, and with the stop, target and hold they want, if they said.",
      });
    if (unclear > 0) return fail(appError("conflict", marks.flatMap((m) => ("unclear" in m ? [m.unclear] : [])).join("; "), { path: "marks", fix: "ask the person, and send the marks again" }));
    const side = i.marks[0]?.side ?? "long";
    if (i.marks.some((m) => m.side !== side)) return fail(appError("invalid_input", "one rule trades one way", { path: "marks", fix: "send the longs and the shorts in two calls" }));
    const level = own ?? levelsFor(i.timeframe).find((l) => l.id === i.level);
    const chosen = clear.flatMap((m) => m.near.filter((x) => x.level === level?.id));
    if (level === undefined || !chosen.some(did(i.way))) return fail(appError("conflict", `none of the marked bars ${i.way === "bounce" ? "reached that line and closed back" : "closed through that line"}`, { path: own === null ? "level" : "line", fix: shared.length === 0 ? "no level fits these marks" : `one of ${shared.map((s) => s.level).join(", ")}` }));

    const usual = usualExits(i.timeframe);
    const exits = { room: i.room ?? usual.room, reward: i.reward ?? usual.reward, hold: i.hold ?? usual.hold };
    const d = { symbol: i.symbol, timeframe: i.timeframe, side, level, way: i.way, reach: reachOf(chosen), exits };
    const source = draftOf(d);
    const file = readScript(source);
    if (!file.ok) throw new Error(`a drafted file does not read: ${file.issue.message}`);
    // MN-DL-5: every time, on the bars a test may use, with the marked days named as already seen.
    const open = beforeSeal(h.value)[0]?.candles ?? [];
    const seen = [...new Set(clear.map((m) => dayOf(m.time)))].sort();
    const all = everyTime(file.script, open, i.symbol);
    const lostFirst = (t: Time): number => (t.pct === null ? 2 : t.pct > 0 ? 1 : 0);
    const whole = tally(all);
    const order = whole.lost > whole.won ? lostFirst : (t: Time): number => [1, 0, 2][lostFirst(t)] ?? 2;
    const sealed = open.length === candles.length ? null : (candles[open.length]?.time ?? null);
    const fired = new Set(all.map((t) => t.time));
    return ok({
      ...read,
      level: level.id,
      exits: { ...exits, unit: level.unit.name },
      rule: wordsOf(d),
      draft: { source },
      true_on_marks: clear.map((m) => ({ time: m.time, true: file.script.judge(tapeOf(candles), m.i, i.symbol, null).kind === "go", counted: fired.has(m.time) })),
      every_time: {
        label: "Simulated",
        from: open[0]?.time ?? 0,
        to: (open.at(-1)?.time ?? 0) + step,
        ...whole,
        outside_marked_days: tally(all.filter((t) => !seen.includes(dayOf(t.time)))),
        columns: ["time", "entry", "exit", "pct"],
        rows: [...all].sort((a, b) => order(a) - order(b) || a.time - b.time).map((t) => [t.time, n(t.entry), t.exit === null ? null : n(t.exit), t.pct]),
      },
      seen_days: seen,
      sealed_from: sealed,
      note: `Each time is judged by itself, in at the next bar's open, after fees and slippage. The marked days (${seen.join(", ")}) were picked by looking at them, so they are not evidence.${sealed === null ? "" : ` Bars from ${at(sealed)} on are kept for the final test and are not counted here.`}`,
      next: "Show the person the rule in words and how often it won and lost, losses included. Save it with create_playbook only after they say yes.",
    });
  }
}
