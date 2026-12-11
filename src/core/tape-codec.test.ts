import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { tapeArb } from "../../test/fixtures.js";
import { decodeFrame, encodeFrame } from "./tape-codec.js";

describe("tape codec", () => {
  // Invariant: decode(encode(frame)) is the same frame, and encoding is canonical.
  it("round-trips every frame exactly", () => {
    fc.assert(
      fc.property(tapeArb, (frames) =>
        frames.every((f) => {
          const text = encodeFrame(f);
          const back = decodeFrame(text);
          return back !== null && encodeFrame(back) === text && JSON.stringify(back, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v)) === JSON.stringify(f, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v));
        }),
      ),
      { numRuns: 50 },
    );
  });

  it("refuses damaged frames", () => {
    fc.assert(
      fc.property(tapeArb, fc.nat(), (frames, cut) => {
        const first = frames[0];
        if (first === undefined) return true;
        const text = encodeFrame(first);
        return decodeFrame(text.slice(0, cut % text.length)) === null;
      }),
      { numRuns: 50 },
    );
    const ok = '{"bars":[],"solUsd":{"den":"5000","num":"1"},"tick":3}';
    expect(decodeFrame(ok)).toEqual({ tick: 3, solUsd: { num: 1n, den: 5_000n }, bars: [] });
    for (const bad of [
      ok.replace('"num":"1"', '"num":"0"'),
      ok.replace('"num":"1"', '"num":1'),
      ok.replace('"num":"1"', '"num":"01"'),
      ok.replace('"tick":3', '"tick":-1'),
      ok.replace('"tick":3', '"tick":3,"extra":1'),
      "not json",
    ]) {
      expect(decodeFrame(bad), bad).toBeNull();
    }
  });
});
