import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseFile } from "../playbook.js";
import type { Param } from "./script.js";
import { rewriteVariables } from "./variables.js";

const FILE = `"""A test file."""
name = "Dips"  # the name
timeframe = "1h"
universe = ["SOL"]
length = param(14, min=2, max=50)  # keep: param(1, 2, 3)
stop_at = param(
    2.5, min=0.5, max=10,
    step=0.5, label="Stop, %",
)
fast = param(True)

def on_bar():
    if fast and rsi(close, length) < 30 and close > stop_at:
        go_long(stop=2)
`;
const paramsOf = (source: string, params: Record<string, unknown> = {}): readonly Param[] => {
  const r = parseFile({ source, params });
  if (!r.ok) throw new Error(r.issues[0]?.message);
  return r.playbook.script.params;
};
const done = (r: ReturnType<typeof rewriteVariables>): string => {
  if (!r.ok) throw new Error(r.issue.message);
  return r.source;
};
const why = (changes: Parameters<typeof rewriteVariables>[2]): string => {
  const r = rewriteVariables(FILE, paramsOf(FILE), changes);
  return r.ok ? "" : r.issue.message;
};

describe("changing a file's variables", () => {
  it("writes only the variables named, on one line or several", () => {
    const next = done(rewriteVariables(FILE, paramsOf(FILE), { stop_at: { value: 3, max: 20 }, fast: { value: false } }));
    expect(next).toBe(FILE.replace(/param\(\n[^)]*\)/, 'param(3, min=0.5, max=20, step=0.5, label="Stop, %")').replace("param(True)", "param(False)"));
    expect(done(rewriteVariables(FILE, paramsOf(FILE), { length: { label: 'The "slow" one' } }))).toContain(`length = param(14, min=2, max=50, step=1, label='The "slow" one')  # keep`);
    expect(done(rewriteVariables(FILE.replaceAll("\n", "\r\n"), paramsOf(FILE), { fast: { label: "Quick" } }))).toBe(FILE.replace("param(True)", 'param(True, label="Quick")'));
  });
  it("starts from the value the strategy was saved with", () => {
    expect(done(rewriteVariables(FILE, paramsOf(FILE, { length: 21 }), { length: { max: 80 } }))).toContain("length = param(21, min=2, max=80, step=1)");
  });
  it("says why it will not", () => {
    expect(why({ nope: { value: 1 } })).toBe("the file has no variable called `nope`: it has length, stop_at, fast");
    expect(why({ fast: { value: 3 } })).toContain("is a switch");
    expect(why({ fast: { max: 3 } })).toContain("is a switch");
    expect(why({ length: { value: true } })).toContain("must be a number");
    expect(why({ length: { value: Infinity } })).toContain("finite");
    expect(why({ length: { label: "a\\b" } })).toContain("backslash");
  });

  // Invariant (MN-LC-3): the changed variables read back as asked, the others as they were, and
  // every character outside the calls that were named is untouched.
  it("changes what it is told and nothing else", () => {
    const n = fc.double({ min: -1e9, max: 1e9, noNaN: true });
    fc.assert(
      fc.property(n, n, n, fc.double({ min: 0.001, max: 1, noNaN: true }), fc.string({ maxLength: 40 }), fc.boolean(), (a, b, c, share, label, both) => {
        const [min = 0, value = 0, max = 0] = [a, b, c].sort((x, y) => x - y);
        fc.pre(min < max && !label.includes("\\") && (max - min) * share > 0);
        const step = (max - min) * share;
        const was = paramsOf(FILE);
        const r = rewriteVariables(FILE, was, { stop_at: { value, min, max, step, label }, ...(both ? { fast: { value: false } } : {}) });
        const next = done(r);
        const now = paramsOf(next);
        // Adding 0 turns -0 into 0, which is how it is written.
        expect(now.find((p) => p.name === "stop_at")).toMatchObject({ value: value + 0, range: { min: min + 0, max: max + 0, step } });
        expect(now.find((p) => p.name === "length")).toEqual(was.find((p) => p.name === "length"));
        expect(now.find((p) => p.name === "fast")?.value).toBe(!both);
        const cut = (s: string): string[] => [s.slice(0, s.indexOf("stop_at = ")), s.slice(s.indexOf("\ndef on_bar"))];
        expect(cut(next)).toEqual(cut(FILE));
      }),
      { numRuns: 500 },
    );
  });
});
