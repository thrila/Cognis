import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { base58Encode } from "./base58.js";
import { ago, directionOf, formatMicro, formatPrice, formatUsdText, signedMicro, signedPct, tickClock } from "./format.js";
import { bestIndex, numberOf, parseCompare } from "./runs.js";
import { equitySummary, priceSummary } from "./summaries.js";

// The web app's pure code: what people read as numbers must be exact.

const microArb = fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n });

describe("formatMicro", () => {
  it("prints exact USDC with two decimals, grouped, rounded toward zero", () => {
    expect(formatMicro("-1116413579")).toBe("−1,116.41");
    expect(formatMicro("1000000")).toBe("1.00");
    expect(formatMicro("999")).toBe("0.00");
    expect(formatMicro("1234567890", 0)).toBe("1,234");
    expect(formatMicro("12.5")).toBe("—");
  });

  it("round-trips: removing the grouping gives the amount truncated to cents", () => {
    fc.assert(
      fc.property(microArb, (m) => {
        const text = formatMicro(m.toString()).replace("−", "-").replace(/,/g, "");
        const abs = m < 0n ? -m : m;
        const cents = abs / 10_000n;
        const expected = `${m < 0n && cents !== 0n ? "-" : ""}${(cents / 100n).toString()}.${(cents % 100n).toString().padStart(2, "0")}`;
        expect(text).toBe(expected);
      }),
    );
  });
});

describe("signs", () => {
  it("never leaves a gain or loss without its sign", () => {
    fc.assert(
      fc.property(microArb, (m) => {
        const s = signedMicro(m.toString());
        const shown = formatMicro(m.toString());
        const d = /[1-9]/.test(shown) ? directionOf(m.toString()) : "flat";
        if (d === "up") expect(s.startsWith("+")).toBe(true);
        if (d === "down") expect(s.startsWith("−")).toBe(true);
        if (d === "flat") expect(/^[+−]/.test(s)).toBe(false);
      }),
    );
  });

  it("reads percentages", () => {
    expect(signedPct("-11.16")).toBe("−11.16");
    expect(signedPct("5%")).toBe("+5%");
    expect(signedPct("0.00")).toBe("0.00");
    expect(directionOf("-0.00")).toBe("flat");
  });
});

describe("prices and money text", () => {
  it("keeps four significant digits for tiny prices", () => {
    expect(formatPrice("0.000012345678")).toBe("$0.00001234");
    expect(formatPrice("1.5")).toBe("$1.50");
    expect(formatPrice("12345.678")).toBe("$12,345.67");
    expect(formatPrice("abc")).toBe("abc");
  });

  it("formats USD text without floats", () => {
    expect(formatUsdText("1234567.899")).toBe("$1,234,567.89");
    expect(formatUsdText("-5", 0)).toBe("−$5");
  });
});

describe("tickClock", () => {
  it("prints seconds as a clock and is monotonic", () => {
    expect(tickClock(0)).toBe("0:00");
    expect(tickClock(252)).toBe("4:12");
    expect(tickClock(3723)).toBe("1:02:03");
    fc.assert(
      fc.property(fc.nat(500_000), (t) => {
        const back = tickClock(t)
          .split(":")
          .map(Number)
          .reduce((acc, p) => acc * 60 + p, 0);
        expect(back).toBe(t);
      }),
    );
  });
});

describe("ago", () => {
  it("rounds down to the largest unit", () => {
    expect(ago(0, 59_000)).toBe("just now");
    expect(ago(0, 61_000)).toBe("1m ago");
    expect(ago(0, 3 * 3_600_000 + 5)).toBe("3h ago");
    expect(ago(10, 0)).toBe("just now");
  });
});

describe("compare", () => {
  it("marks the best value, or none when all are equal", () => {
    expect(bestIndex([1, 3, 2], "higher")).toBe(1);
    expect(bestIndex([1, 3, 2], "lower")).toBe(0);
    expect(bestIndex([2, 2], "higher")).toBe(null);
    expect(bestIndex([null, 4, null, 1], "higher")).toBe(1);
  });

  it("the marked value is never beaten", () => {
    fc.assert(
      fc.property(fc.array(fc.option(fc.integer({ min: -1000, max: 1000 }), { nil: null }), { maxLength: 4 }), fc.constantFrom("higher" as const, "lower" as const), (vs, better) => {
        const at = bestIndex(vs, better);
        if (at === null) return;
        const best = vs[at];
        if (best === null || best === undefined) throw new Error("best index points at no value");
        for (const v of vs) if (v !== null) expect(better === "higher" ? v <= best : v >= best).toBe(true);
      }),
    );
  });

  it("parses numbers as shown on screen", () => {
    expect(numberOf("12.76%")).toBe(12.76);
    expect(numberOf("−1,116.41")).toBe(-1116.41);
    expect(numberOf("n/a")).toBe(null);
  });

  it("takes at most four distinct, well-formed run ids", () => {
    expect(parseCompare("?runs=run_aaaaaaaaaa,run_bbbbbbbbbb,run_aaaaaaaaaa,bad,run_cccccccccc,run_dddddddddd,run_eeeeeeeeee")).toEqual([
      "run_aaaaaaaaaa",
      "run_bbbbbbbbbb",
      "run_cccccccccc",
      "run_dddddddddd",
    ]);
    expect(parseCompare("")).toEqual([]);
  });
});

describe("summaries", () => {
  it("describe a chart in one sentence", () => {
    expect(priceSummary([{ tick: 0, price: "2" }, { tick: 599, price: "0.5" }], [{ kind: "rug_pull", from: 252, to: 599 }])).toBe(
      "Price went from $2.00 to $0.50 (down 75%) over 9:59. Shocks: Rug pull from 4:12 to 9:59.",
    );
    expect(equitySummary("Calm", [{ tick: 0, value: 100 }, { tick: 10, value: 90 }, { tick: 20, value: 110 }], [])).toBe(
      "Calm: equity went from 100.00 USDC to 110.00 USDC (up 10%), lowest 90.00 USDC at 0:10. No shocks.",
    );
    expect(priceSummary([], [])).toBe("No price data.");
  });
});

describe("base58", () => {
  it("matches known vectors", () => {
    expect(base58Encode(new Uint8Array([]))).toBe("");
    expect(base58Encode(new Uint8Array([0, 0, 1]))).toBe("112");
    expect(base58Encode(new TextEncoder().encode("hello world"))).toBe("StV1DL6CwTryKyV");
  });

  it("keeps one leading 1 per leading zero byte and uses only the alphabet", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        const s = base58Encode(bytes);
        let zeros = 0;
        while (bytes[zeros] === 0) zeros++;
        expect(s.slice(0, zeros)).toBe("1".repeat(zeros));
        expect(/^[1-9A-HJ-NP-Za-km-z]*$/.test(s)).toBe(true);
      }),
    );
  });
});
