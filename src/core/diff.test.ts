import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { diffJson } from "./diff.js";
import { canonicalJson } from "./report.js";

describe("diffJson", () => {
  it("is empty exactly when the values are equal, and every change is a real difference", () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.jsonValue(), (a, b) => {
        const d = diffJson(a, b);
        const equal = canonicalJson(a) === canonicalJson(b);
        return (
          (d.length === 0) === equal &&
          diffJson(a, a).length === 0 &&
          // A missing side is a difference even against null, which prints the same.
          d.every((c) => c.before === undefined || c.after === undefined || canonicalJson(c.before) !== canonicalJson(c.after))
        );
      }),
      { numRuns: 5_000 },
    );
  });

  // Found by the property above (counterexample [[], [null]]): a missing element and a null
  // one print the same in canonical JSON, so the diff used to report no change.
  it("reports an added or removed null", () => {
    expect(diffJson([], [null])).toEqual([{ path: "[0]", before: undefined, after: null }]);
    expect(diffJson([null], [])).toEqual([{ path: "[0]", before: null, after: undefined }]);
    expect(diffJson({}, { a: null })).toEqual([{ path: "a", before: undefined, after: null }]);
    expect(diffJson({ a: { b: null } }, { a: {} })).toEqual([{ path: "a.b", before: null, after: undefined }]);
    // Found next: an inherited name such as toString is not a value on the other side.
    expect(diffJson({ toString: null }, {})).toEqual([{ path: "toString", before: null, after: undefined }]);
  });

  it("names the changed paths", () => {
    const a = { size: { value: 10, max_slippage_pct: 2 }, exit: { any: [{ type: "stop_loss_pct", value: 12 }] } };
    const b = { size: { value: 5, max_slippage_pct: 2 }, exit: { any: [{ type: "stop_loss_pct", value: 12 }, { metric: "liquidity_change_pct", op: "<", value: -40 }] }, name: "v2" };
    expect(diffJson(a, b)).toEqual([
      { path: "exit.any[1]", before: undefined, after: { metric: "liquidity_change_pct", op: "<", value: -40 } },
      { path: "name", before: undefined, after: "v2" },
      { path: "size.value", before: 10, after: 5 },
    ]);
  });
});
