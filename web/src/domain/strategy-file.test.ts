import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../../src/core/library.js";
import { parseFile } from "../../../src/core/playbook.js";
import type { FileParam } from "../api/schemas.js";
import { atPlace, bodyOf, coloured, fileName, fitParams, newLine, shown, valueOf, withParam, withPlace, withTimeframe, withUniverse } from "./strategy-file.js";

const SAMPLE = EXAMPLES[0]?.source ?? "";
const param = (over: Partial<FileParam> = {}): FileParam => ({ name: "n", label: "N", value: 5, default: 5, min: 1, max: 9, step: 1, ...over });

describe("a strategy file in the editor", () => {
  it("is coloured without changing a character of it", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 200, unit: "binary" }), fc.array(fc.constantFrom('"', "'", '"""', "#", "\n", "\\", "1.5", "go_long", "(", "x", "if", " "), { maxLength: 60 }).map((p) => p.join(""))), (text) => {
        expect(coloured(text).map((p) => p.text).join("")).toBe(text);
        expect(coloured(text).every((p) => p.text !== "")).toBe(true);
      }),
      { numRuns: 2_000 },
    );
    expect(coloured('if close > sma(x, 1.5):  # up "no"\n go_long(stop="a")').filter((p) => p.tone !== "plain").map((p) => `${p.tone} ${p.text}`)).toEqual(["word if", "price close", "call sma", "number 1.5", 'comment # up "no"', "order go_long", 'text "a"']);
  });
  it("takes a universe and bar length that the server then reads back", () => {
    fc.assert(
      fc.property(fc.constantFrom(...EXAMPLES.map((e) => e.source)), fc.uniqueArray(fc.constantFrom("BTC", "ETH", "SOL", "SPY", "EURUSD", "GOLD", "XRP"), { minLength: 1, maxLength: 6 }), fc.constantFrom("5m", "15m", "1h", "4h"), (source, universe, timeframe) => {
        const next = withTimeframe(withUniverse(source, universe), timeframe);
        const r = parseFile({ source: next });
        expect(r.ok && [r.playbook.universe, r.playbook.timeframe]).toEqual([universe, timeframe]);
        // Nothing else moved.
        expect(next.split("\n").filter((l) => !/^(universe|timeframe) =/.test(l))).toEqual(source.split("\n").filter((l) => !/^(universe|timeframe) =/.test(l)));
      }),
    );
    expect(withUniverse('universe = [\n  "A",\n  "B",\n]\nx = [1]', ["SOL"])).toBe('universe = ["SOL"]\nx = [1]');
    expect(withTimeframe("x = 1", "4h")).toBe('timeframe = "4h"\nx = 1');
    // A dollar sign in the new text is only a dollar sign.
    expect(withTimeframe("timeframe = '1h'", "$&")).toBe('timeframe = "$&"');
  });
  it("sends only the values that differ, in one order", () => {
    const d = { source: SAMPLE, params: {} };
    expect(bodyOf(d)).toEqual({ source: SAMPLE });
    const a = bodyOf({ source: "", params: { b: 1, a: true } });
    expect(JSON.stringify(a)).toBe(JSON.stringify(bodyOf({ source: "", params: { a: true, b: 1 } })));
    const moved = withParam(d, param(), 7);
    expect([moved.params, valueOf(moved, param()), valueOf(d, param())]).toEqual([{ n: 7 }, 7, 5]);
    expect(withParam(moved, param(), 5).params).toEqual({});
  });
  it("drops values the file has no place for any more", () => {
    const params = [param(), param({ name: "on", default: true, value: true, min: null, max: null, step: null }), param({ name: "f", default: 1.5, min: 1, max: 2, step: 0.1 })];
    expect(fitParams({ n: 7, on: false, f: 1.25, gone: 1 }, { params })).toEqual({ n: 7, on: false, f: 1.25 });
    expect(fitParams({ n: 5, on: true, f: 1.5 }, { params })).toEqual({});
    expect(fitParams({ n: 10, on: 1, f: 0.9 }, { params })).toEqual({});
    expect(fitParams({ n: 2.5, f: true }, { params })).toEqual({});
  });
  it("indents a new line as the one before, and after a colon", () => {
    expect(newLine("if x:", 5)).toBe("\n    ");
    expect(newLine("    if x:  # why", 16)).toBe("\n        ");
    expect(newLine("a\n    b = 1", 11)).toBe("\n    ");
    expect(newLine("a", 1)).toBe("\n");
  });
  it("names the file and a place on the map", () => {
    expect([fileName("Trend pullback"), fileName("  $$ "), fileName("A/B: 2")]).toEqual(["trend_pullback.cg", "strategy.cg", "a_b_2.cg"]);
    const axes = [{ name: "s", label: "Stop, in ATRs" }, { name: "t", label: "Target" }];
    expect(atPlace(axes, { x: 2.5000000000000004, y: 3 })).toBe("Stop, in ATRs: 2.5 · Target: 3");
    expect(atPlace(axes.slice(0, 1), { x: 2, y: null })).toBe("Stop, in ATRs: 2");
    expect(withPlace({ source: "", params: { s: 1, k: 4 } }, axes, { x: 2, y: 3 }).params).toEqual({ s: 2, k: 4, t: 3 });
    expect(shown(0.1 + 0.2)).toBe("0.3");
  });
});
