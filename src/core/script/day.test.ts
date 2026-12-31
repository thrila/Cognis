import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../../test/runs.js";
import { BAR_MS, type Candle, type Timeframe } from "../../model/venue.js";
import { DAY_MS, dayLines, profileAt, rowOf } from "./day.js";
import { readScript, type Script } from "./script.js";
import { Tape } from "./tape.js";

// SPEC.md "Day levels, and a strategy from a marked chart".

const T0 = 20_000 * DAY_MS;
const e8 = (v: number): bigint => BigInt(Math.round(v * 1e8));
const file = (top: string, timeframe = "1h", body = "go_long(stop=1)"): string => `name = "D"\nuniverse = ["SOL"]\n${top}\ntimeframe = "${timeframe}"\n\ndef on_bar():\n    ${body}\n`;
const read = (top: string, timeframe?: string, body?: string): Script => {
  const r = readScript(file(top, timeframe, body));
  if (!r.ok) throw new Error(r.issue.message);
  return r.script;
};
const issue = (top: string, timeframe?: string): string => {
  const r = readScript(file(top, timeframe));
  return r.ok ? "accepted" : r.issue.message;
};
/** A line at every bar, null where the file has no answer, as the chart and the file both read it. */
const line = (expr: string, candles: readonly Candle[], timeframe: Timeframe = "1h"): (number | null)[] => [...(read(`x = ${expr}\nplot(x)`, timeframe).look(new Tape(candles), 0, candles.length - 1, "SOL").plots[0]?.values ?? [])];

interface Bar {
  readonly low: number;
  readonly high: number;
  readonly close: number;
  readonly volume: number | null;
}
const bars = (rows: readonly (Bar | null)[], timeframe: Timeframe = "1h", from = T0): Candle[] =>
  rows.flatMap((r, i): Candle[] => (r === null ? [] : [{ time: from + i * BAR_MS[timeframe], open: e8(r.low), high: e8(r.high), low: e8(r.low), close: e8(r.close), ...(r.volume === null ? {} : { volume: e8(r.volume) }) }]));

/** Days of bars around one price, now and then with a bar or a volume missing. */
const market = (count: number, holes: boolean) =>
  fc
    .tuple(
      fc.constantFrom(0.000012, 0.37, 98, 48_712.5, 3_000_000),
      fc.array(
        fc.record({
          at: fc.double({ min: -0.02, max: 0.02, noNaN: true }),
          wide: fc.double({ min: 0, max: 0.01, noNaN: true }),
          close: fc.double({ min: 0, max: 1, noNaN: true }),
          volume: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 8, arbitrary: fc.double({ min: 0.001, max: 1e6, noNaN: true }) }),
          lost: fc.nat({ max: holes ? 60 : 0 }),
        }),
        { minLength: count, maxLength: count },
      ),
    )
    .map(([base, rows]): (Bar | null)[] =>
      rows.map((r) => {
        const low = base * (1 + r.at);
        const high = low * (1 + r.wide);
        return r.lost === 1 ? null : { low, high, close: low + (high - low) * r.close, volume: r.lost === 2 ? null : r.volume };
      }),
    );

interface Said {
  readonly vwap: number;
  readonly sigma: number;
  readonly poc: number;
  readonly high: number;
  readonly low: number;
}
/** The reference: a day's levels at one bar, the long way from the words of the spec. */
function slow(all: readonly Candle[], i: number, step: number): Said | null {
  const now = all[i];
  if (now === undefined) return null;
  const midnight = Math.floor(now.time / DAY_MS) * DAY_MS;
  const day = all.filter((c) => c.time >= midnight && c.time <= now.time);
  const [first] = day;
  if (first === undefined || day.length !== (now.time - midnight) / step + 1 || day.some((c) => c.volume === undefined)) return null;
  const volume = (c: Candle): number => Number(c.volume ?? 0n) / 1e8;
  const typical = (c: Candle): number => Number(c.high + c.low + c.close) / 3e8;
  const traded = day.reduce((s, c) => s + volume(c), 0);
  if (traded === 0) return null;
  const vwap = day.reduce((s, c) => s + volume(c) * typical(c), 0) / traded;
  const sigma = Math.sqrt(day.reduce((s, c) => s + volume(c) * (typical(c) - vwap) ** 2, 0) / traded);
  const row = BigInt(rowOf(Number(first.open) / 1e8));
  const halves = new Map<bigint, Set<number>>();
  for (const c of day) for (let r = c.low / row; r <= c.high / row; r += 1n) halves.set(r, (halves.get(r) ?? new Set()).add(Math.floor(c.time / 1_800_000)));
  const keys = [...halves.keys()].sort((a, b) => (a < b ? -1 : 1));
  const [bottom, top] = [keys[0] ?? 0n, keys.at(-1) ?? 0n];
  const n = (r: bigint): number => halves.get(r)?.size ?? 0;
  const most = Math.max(...keys.map(n));
  const far = (r: bigint): bigint => (2n * r - bottom - top < 0n ? bottom + top - 2n * r : 2n * r - bottom - top);
  const poc = keys.filter((r) => n(r) === most).reduce((a, b) => (far(b) < far(a) ? b : a));
  const wanted = 0.7 * keys.reduce((s, r) => s + n(r), 0);
  let [low, high] = [poc, poc];
  const held = (): number => keys.filter((r) => r >= low && r <= high).reduce((s, r) => s + n(r), 0);
  while (held() < wanted) {
    const [up, down] = [n(high + 1n) + n(high + 2n), n(low - 1n) + n(low - 2n)];
    if (high < top && (low === bottom || up >= down)) high = high + 2n > top ? top : high + 2n;
    else low = low - 2n < bottom ? bottom : low - 2n;
  }
  const price = (r: number): number => (r * Number(row)) / 1e8;
  return { vwap, sigma, poc: price(Number(poc) + 0.5), high: price(Number(high) + 1), low: price(Number(low)) };
}
const near = (got: number | null | undefined, want: number | undefined, by = 1e-9): void => {
  if (want === undefined) expect(got).toBeNull();
  else expect(Math.abs((got ?? NaN) - want)).toBeLessThanOrEqual(Math.max(Math.abs(want) * by, 1e-12));
};

describe("a row of the profile", () => {
  it("is 0.05% of the price, rounded to 1, 2.5 or 5 times a power of ten", () => {
    const row = (p: number): number => rowOf(p) / 1e8;
    expect([row(48_000), row(100), row(3_000), row(150), row(2_000_000), row(18_000), row(0.000001)]).toEqual([25, 0.05, 1, 0.1, 1_000, 10, 0.00000001]);
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1e7, noNaN: true }), (p) => {
        expect(row(p) / (p * 0.0005)).toBeGreaterThan(0.6);
        expect(row(p) / (p * 0.0005)).toBeLessThan(1.6);
      }),
      { numRuns: runs(500) },
    );
  });
});

describe("the levels of a day", () => {
  it("are what they come to by hand", () => {
    // Around 100 a row is 0.05. Three hours: 100 to 100.10, 100.05 to 100.20, 100.05 alone.
    const day = bars([
      { low: 100, high: 100.1, close: 100.05, volume: 1 },
      { low: 100.05, high: 100.2, close: 100.05, volume: 3 },
      { low: 100.05, high: 100.05, close: 100.05, volume: 0 },
    ]);
    // Typical prices 100.05 and 100.10, weighed 1 to 3.
    const d = dayLines(new Tape(day), BAR_MS["1h"]);
    near(d.vwap[2], 100.0875);
    near(d.sigma[2], Math.sqrt(0.75 * 0.25) * 0.05, 1e-6);
    // Rows from 100: 1, 3, 2, 1, 1 half hours. 70% of 8 is 5.6: the busiest row holds 3, and the two above it 3 more.
    expect(profileAt(new Tape(day), 2, BAR_MS["1h"])?.rows.map((r) => r[1])).toEqual([1, 3, 2, 1, 1]);
    near(d.poc[2], 100.075);
    near(d.high[2], 100.2);
    near(d.low[2], 100.05);
    // In a file: 2 deviations under the average.
    const full = bars(Array.from({ length: 24 }, (_, i) => ({ low: 100, high: 100, close: 100, volume: i < 18 ? 1 : 3 })).map((b, i) => (i < 18 ? b : { ...b, low: 101, high: 101, close: 101 })));
    near(line("day_vwap(-2)", full)[23], 100.5 - 2 * 0.5);
  });

  // Reference model, MN-DL-2 included: a bar or a volume missing since midnight means no level.
  it.each(["1h", "15m"] as const)("agree with the long way round on %s bars", (timeframe) => {
    const step = BAR_MS[timeframe];
    fc.assert(
      fc.property(market(timeframe === "1h" ? 60 : 110, true), fc.array(fc.nat({ max: 109 }), { minLength: 8, maxLength: 8 }), (rows, picks) => {
        const candles = bars(rows, timeframe);
        const d = dayLines(new Tape(candles), step);
        for (const i of new Set(picks.map((k) => k % candles.length))) {
          const want = slow(candles, i, step);
          const got = (v: Float64Array): number | null => (Number.isFinite(v[i]) ? (v[i] ?? null) : null);
          near(got(d.vwap), want?.vwap);
          // A spread far below the price's own rounding is no spread.
          if (want === null) expect(got(d.sigma)).toBeNull();
          else expect(Math.abs((got(d.sigma) ?? NaN) - want.sigma)).toBeLessThan(want.vwap * 1e-9);
          near(got(d.poc), want?.poc);
          near(got(d.high), want?.high);
          near(got(d.low), want?.low);
          const p = profileAt(new Tape(candles), i, step);
          expect(p === null ? null : [p.poc, p.high, p.low]).toEqual(want === null ? null : [d.poc[i], d.high[i], d.low[i]]);
        }
      }),
      { numRuns: runs(40) },
    );
  });

  // The same reference on bars a few rows wide, where rows are as busy as each other all the time. The
  // cases are fixed, so they are all tried even when a run asks for a share of the random ones.
  it("agree with the long way round when rows tie", () => {
    const step = BAR_MS["15m"];
    const narrow = fc.array(fc.tuple(fc.nat({ max: 9 }), fc.nat({ max: 3 })), { minLength: 14, maxLength: 14 });
    let ties = 0;
    for (const day of fc.sample(narrow, { numRuns: 250, seed: 7 })) {
      // Around 100 a row is 0.05.
      const candles = bars([{ low: 100, high: 100, close: 100, volume: 1 }, ...day.map(([from, wide]) => ({ low: 100 + from * 0.05, high: 100 + (from + wide) * 0.05, close: 100, volume: 1 }))], "15m");
      const last = candles.length - 1;
      const want = slow(candles, last, step);
      const got = profileAt(new Tape(candles), last, step);
      near(got?.poc, want?.poc);
      near(got?.high, want?.high);
      near(got?.low, want?.low);
      // What is drawn: each row's low edge, and the half hours it traded in, counted by hand.
      const rows = Array.from({ length: 14 }, (_, r): [number, number] => {
        const halves = [[0, 0], ...day].flatMap(([from = 0, wide = 0], k) => (from <= r && r <= from + wide ? [Math.floor(k / 2)] : []));
        return [Math.round((100 + r * 0.05) * 100) / 100, new Set(halves).size];
      }).filter(([, n]) => n > 0);
      expect(got?.row).toBe(0.05);
      expect(got?.rows.map(([price, n]) => [Math.round(price * 100) / 100, n])).toEqual(rows);
      const most = Math.max(...rows.map(([, n]) => n));
      if (rows.filter(([, n]) => n === most).length > 1) ties += 1;
    }
    expect(ties).toBeGreaterThan(50);
  });

  // MN-DL-2: a bar that cannot be a real one ends the day's levels, and the next day starts again.
  it("stop at a price that cannot be", () => {
    const fine: Bar = { low: 100, high: 100.1, close: 100, volume: 1 };
    for (const broken of [{ ...fine, low: 0 }, { ...fine, low: 101 }, { ...fine, high: 301 }]) {
      const d = dayLines(new Tape(bars([fine, broken, ...Array.from({ length: 23 }, () => fine)])), BAR_MS["1h"]);
      expect([d.poc[0], d.poc[1], d.poc[2], d.poc[23], d.poc[24]].map((v) => Number.isFinite(v))).toEqual([true, false, false, false, true]);
    }
    expect(dayLines(new Tape([]), BAR_MS["1h"]).bars).toBe(24);
  });

  const WORDS = ["day_vwap()", "day_vwap(1.5)", "day_sigma()", "day_poc()", "day_value_high()", "day_value_low()", "prev_day(day_poc())", "prev_day(day_vwap(1))", "prev_day(close)", "naked_poc(1)", "naked_poc(2)"];
  // MN-DL-1. Invariant: what a line says at a bar is the same whatever comes after that bar, and
  // whatever history was loaded before the bars it needs.
  it("never use a later bar, nor depend on how much was loaded", () => {
    fc.assert(
      fc.property(market(120, false), market(120, true), fc.integer({ min: 75, max: 118 }), fc.integer({ min: 0, max: 40 }), fc.constantFrom(...WORDS), (rows, other, cut, drop, word) => {
        const whole = bars(rows);
        const changed = bars([...rows.slice(0, cut + 1), ...other.slice(cut + 1)]);
        const script = read(`x = ${word}\nplot(x)`, "1h", "if x > 0:\n        go_long(stop=1)");
        const at = (all: readonly Candle[], i: number): number | null | undefined => script.look(new Tape(all), 0, all.length - 1, "SOL").plots[0]?.values[i];
        expect(at(changed, cut)).toEqual(at(whole, cut));
        const from = Math.min(drop, cut - script.need);
        if (from > 0) expect(at(whole.slice(from), cut - from)).toEqual(at(whole, cut));
      }),
      { numRuns: runs(300) },
    );
  });
});

describe("the day before", () => {
  // Reference: the line's own value on yesterday's last bar, and only when all of yesterday is there.
  it("is where the line stood when that day ended", () => {
    fc.assert(
      fc.property(market(96, true), fc.constantFrom("day_poc()", "day_vwap(-1)", "close"), (rows, word) => {
        const candles = bars(rows);
        const [now, before] = [line(word, candles), line(`prev_day(${word})`, candles)];
        for (const [i, c] of candles.entries()) {
          const midnight = Math.floor(c.time / DAY_MS) * DAY_MS;
          const day = candles.flatMap((x, k) => (x.time >= midnight - DAY_MS && x.time < midnight ? [k] : []));
          const last = day.at(-1);
          expect(before[i]).toEqual(i < 47 || last === undefined || day.length !== 24 ? null : now[last]);
        }
      }),
      { numRuns: runs(150) },
    );
  });
});

describe("a most-traded price not touched since", () => {
  const flat = (price: number, n = 24): Bar[] => Array.from({ length: n }, () => ({ low: price, high: price, close: price, volume: 1 }));
  it("is the nearest one left, and gone once a bar reaches it", () => {
    const today: Bar[] = [...flat(105, 3), { low: 101, high: 105, close: 101, volume: 1 }, ...flat(101, 2)];
    const days = bars([...flat(100), ...flat(110), ...flat(103), ...today]);
    const naked = line("naked_poc(3)", days, "1h");
    // A single price of 110 is in the row from 110, whose middle is 110.025. 100 was never crossed again.
    expect(naked.slice(0, 71).every((v) => v === null)).toBe(true);
    // Only bars that have the whole reach behind them answer.
    expect(naked.slice(72).every((v) => v === null)).toBe(true);
    const longer = bars([...flat(100), ...flat(110), ...flat(103), ...flat(105, 23), { low: 101, high: 105, close: 101, volume: 1 }]);
    const end = line("naked_poc(3)", longer);
    expect(end[95]).toBeCloseTo(100.025, 6);
    const before = bars([...flat(100), ...flat(110), ...flat(103), ...flat(105, 24)]);
    expect(line("naked_poc(3)", before)[95]).toBeCloseTo(103.025, 6);
  });
  // Reference model: every day's price tried against every bar since.
  it("agrees with trying every one", () => {
    let answers = 0;
    fc.assert(
      // Half of them whole: two missing bars in a hundred leave few markets with four full days.
      fc.property(fc.boolean().chain((holes) => market(96, holes)), fc.integer({ min: 1, max: 3 }), (rows, n) => {
        const candles = bars(rows);
        const got = line(`naked_poc(${String(n)})`, candles);
        const step = BAR_MS["1h"];
        const pocs = new Map<number, number | null>();
        const pocOf = (last: number): number | null => {
          const kept = pocs.get(last);
          if (kept !== undefined) return kept;
          const made = slow(candles, last, step)?.poc ?? null;
          pocs.set(last, made);
          return made;
        };
        for (const [i, c] of candles.entries()) {
          const today = Math.floor(c.time / DAY_MS) * DAY_MS;
          const known = Array.from({ length: n }, (_, d) => {
            const last = candles.findIndex((x) => x.time === today - d * DAY_MS - step);
            return last < 0 ? null : { last, poc: pocOf(last) };
          });
          const whole = candles.filter((x) => x.time >= today && x.time <= c.time).length === (c.time - today) / step + 1;
          if (i < (n + 1) * 24 - 1 || !whole || known.some((k) => k === null || k.poc === null)) {
            expect(got[i]).toBeNull();
            continue;
          }
          const price = (v: bigint): number => Number(v) / 1e8;
          const left = known.flatMap((k) => (k?.poc == null || candles.slice(k.last + 1, i + 1).some((x) => price(x.low) <= (k.poc ?? 0) && price(x.high) >= (k.poc ?? 0)) ? [] : [k.poc]));
          answers += 1;
          if (left.length === 0) expect(got[i]).toBeNull();
          else expect(Math.abs((got[i] ?? NaN) - price(c.close))).toBeCloseTo(Math.min(...left.map((p) => Math.abs(p - price(c.close)))), 9);
        }
      }),
      { numRuns: runs(150) },
    );
    expect(answers).toBeGreaterThan(runs(150));
  });
});

describe("the day's words in a file", () => {
  it("say what is wrong", () => {
    expect(issue("x = day_poc()", "4h")).toMatch(/needs bars of 1h or shorter/);
    expect(issue("x = prev_day(close)", "4h")).toMatch(/needs bars of 1h or shorter/);
    expect(issue("x = day_vwap(11)")).toMatch(/from -10 to 10/);
    expect(issue("x = day_vwap(close)")).toMatch(/known before the file runs/);
    expect(issue("x = day_poc(3)")).toMatch(/takes nothing/);
    expect(issue("x = naked_poc(0)")).toMatch(/whole number from 1/);
    // How far back a file may look is bounded: two days of 5m bars, and no more.
    expect(issue("x = naked_poc(1)", "5m")).toBe("accepted");
    expect(issue("x = prev_day(day_poc())", "5m")).toBe("accepted");
    expect(issue("x = naked_poc(2)", "5m")).toMatch(/looks back 863 bars/);
  });
  it("mark the file as one that reads volume, and leave a file's own names alone", () => {
    for (const w of ["day_vwap()", "day_sigma()", "day_poc()", "day_value_high()", "day_value_low()", "prev_day(day_poc())", "naked_poc(1)"]) expect(read(`x = ${w}`).uses.volume).toBe(true);
    expect(read("x = prev_day(close)").uses.volume).toBe(false);
    expect(read("day_poc = sma(close, 3)", "1h", "if day_poc > 1:\n        go_long(stop=1)").uses.volume).toBe(false);
  });
  it("wait on a day with a hole, and open nothing", () => {
    const rows: (Bar | null)[] = Array.from({ length: 48 }, () => ({ low: 100, high: 101, close: 100.5, volume: 1 }));
    const script = read("", "1h", "if close > day_vwap(-9):\n        go_long(stop=1)");
    const asks = (r: readonly (Bar | null)[]): number => script.look(new Tape(bars(r)), 24, 47, "SOL").asks.length;
    // The spread is nothing here, so the close stands level with the price or above it.
    expect(asks(rows.map((r) => (r === null ? null : { ...r, close: 100.9 })))).toBe(24);
    expect(asks(rows.map((r, i) => (i === 30 || r === null ? null : { ...r, close: 100.9 })))).toBe(6);
  });
});
