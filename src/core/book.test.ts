import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { askBook, fitsBook, leanOf, MAX_SPREAD_BPS, type BookView } from "./book.js";

const RINGS = [10, 25, 50, 100] as const;
/** A book from the dollars in each ring. */
const bookOf = (rings: readonly (readonly [number, number])[], spreadBps = 1): BookView => {
  let [bidUsd, askUsd] = [0, 0];
  return { spreadBps, bands: rings.map(([b, a], i) => ({ bps: RINGS[i] ?? 0, bidUsd: (bidUsd += b), askUsd: (askUsd += a) })) };
};
const usd = fc.integer({ min: 0, max: 1_000_000_000 });
const rings = fc.array(fc.tuple(usd, usd), { minLength: 4, maxLength: 4 });
const flip = (r: readonly (readonly [number, number])[]) => r.map(([b, a]) => [a, b] as const);

describe("the order-book check", () => {
  it("weighs a dollar near the middle four times one far out", () => {
    expect(leanOf(bookOf([[100, 0], [0, 0], [0, 0], [0, 400]]))).toBe(0);
    expect(leanOf(bookOf([[100, 0], [0, 0], [0, 0], [0, 100]]))).toBeCloseTo(0.6, 12);
    expect(leanOf(bookOf([[300, 100], [0, 0], [0, 0], [0, 0]]))).toBe(0.5);
    // The same bands in another order are the same book.
    const b = bookOf([[10, 20], [30, 5], [7, 9], [1, 2]]);
    expect(leanOf({ ...b, bands: [...b.bands].reverse() })).toBe(leanOf(b));
  });

  // Invariant: the lean is from -1 to 1 and turns its sign when buyers and sellers swap; what is
  // allowed long on a book is allowed short on its mirror, and nothing is allowed both ways at once
  // when a lean is asked for.
  it("treats both sides alike", () => {
    let allowed = 0;
    fc.assert(
      fc.property(rings, fc.double({ min: 0, max: 0.9, noNaN: true }), fc.double({ min: 0, max: 20, noNaN: true }), (r, need, spread) => {
        const [book, mirror] = [bookOf(r, spread), bookOf(flip(r), spread)];
        const lean = leanOf(book);
        if (lean === null) expect(r.every(([b, a]) => b + a === 0)).toBe(true);
        else {
          expect(Math.abs(lean)).toBeLessThanOrEqual(1);
          expect(leanOf(mirror)).toBeCloseTo(-lean, 9);
        }
        const [long, short] = [askBook(book, "long", need), askBook(book, "short", need)];
        expect(askBook(mirror, "short", need).ok).toBe(long.ok);
        if (long.ok) {
          allowed += 1;
          expect(long.lean).toBeGreaterThanOrEqual(need);
          expect(spread).toBeLessThanOrEqual(MAX_SPREAD_BPS);
          if (need > 0) expect(short.ok).toBe(false);
        }
      }),
      { numRuns: runs(1_000) },
    );
    expect(allowed).toBeGreaterThan(runs(20));
  });

  it("MN-LO-5: refuses when there is no book, or nothing in it", () => {
    for (const book of [null, bookOf([]), bookOf([[0, 0], [0, 0], [0, 0], [0, 0]])]) expect(askBook(book, "long", 0)).toEqual({ ok: false, lean: null, why: "The order book could not be read." });
    expect(askBook(bookOf([[NaN, 1]]), "long", 0)).toMatchObject({ ok: false, lean: null });
  });

  it("refuses a wide spread, a wall and too small a lean, and says which", () => {
    const even = [[100, 100], [100, 100], [100, 100], [100, 100]] as const;
    expect(askBook(bookOf(even, 10), "long", 0)).toEqual({ ok: true, lean: 0 });
    expect(askBook(bookOf(even, 10.1), "long", 0)).toMatchObject({ ok: false, why: "The spread is 10.1 bps, wider than 10." });
    expect(askBook(bookOf(even, NaN), "long", 0).ok).toBe(false);
    expect(askBook(bookOf(even), "long", 0.1)).toMatchObject({ ok: false, why: "The order book leans 0.00 towards the trade: the file asks for 0.1." });
    // Buyers lead near the middle, and a wall of sellers stands further out.
    const walled = [[5_000, 1_000], [100, 5_000], [0, 0], [0, 0]] as const;
    expect(askBook(bookOf(walled), "long", 0)).toMatchObject({ ok: false, why: "A wall of $5,000 stands against the trade." });
    expect(askBook(bookOf(flip(walled)), "short", 0)).toMatchObject({ ok: false, why: "A wall of $5,000 stands against the trade." });
    // Three times as much exactly is not a wall, and neither is a small one-sided ring far out.
    expect(askBook(bookOf([[5_000, 1_000], [1_000, 3_000], [0, 0], [0, 0]]), "long", 0).ok).toBe(true);
    expect(askBook(bookOf([[5_000, 1_000], [2_000, 2_000], [0, 0], [0, 900]]), "long", 0).ok).toBe(true);
    // A quarter of all in view is enough to be one.
    expect(askBook(bookOf([[7_500, 0], [0, 2_500], [0, 0], [0, 0]]), "long", 0).ok).toBe(false);
    expect(askBook(bookOf([[7_501, 0], [0, 2_499], [0, 0], [0, 0]]), "long", 0).ok).toBe(true);
  });

  it("lets a market order take a quarter of the nearest ring on its own side, and no more", () => {
    const b = bookOf([[400, 800], [9_999, 9_999], [0, 0], [0, 0]]);
    expect([fitsBook(b, "long", 200), fitsBook(b, "long", 200.01), fitsBook(b, "short", 100), fitsBook(b, "short", 100.01), fitsBook(bookOf([]), "long", 1)]).toEqual([true, false, true, false, false]);
  });
});
