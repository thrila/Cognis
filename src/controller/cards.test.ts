import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runs } from "../../test/runs.js";
import { LANGUAGE } from "../core/library.js";
import { readScript } from "../core/script/script.js";
import { fitted, halved, pageFor } from "./cards.js";

type Row = [number, number, number, number, number];
const usd = fc.double({ min: 1e-8, max: 1e9, noNaN: true });
const row = fc.tuple(fc.nat(), usd, usd, usd, usd).map(([t, o, h, l, c]): Row => [t, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c]);
const Sent = z.object({ candles: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])) });

describe("prices for a card", () => {
  // Invariant: however long the history, what is sent fits, and still starts, ends, tops and bottoms where the prices did.
  it("fit the room there is without losing an edge", () => {
    let thinned = 0;
    fc.assert(
      fc.property(fc.array(row, { minLength: 1, maxLength: 300, size: "max" }), fc.integer({ min: 0, max: 40_000 }), (candles, room) => {
        const out = fitted({ symbol: "SOL", candles }, room);
        if (out === null) return;
        const got = Sent.parse(out).candles;
        if (got.length < candles.length) thinned += 1;
        expect(JSON.stringify(out).length).toBeLessThanOrEqual(room);
        expect([got[0]?.[0], got[0]?.[1], got.at(-1)?.[4]]).toEqual([candles[0]?.[0], candles[0]?.[1], candles.at(-1)?.[4]]);
        expect(Math.max(...got.map((c) => c[2]))).toBe(Math.max(...candles.map((c) => c[2])));
        expect(Math.min(...got.map((c) => c[3]))).toBe(Math.min(...candles.map((c) => c[3])));
      }),
      // Shrinking hundreds of rows takes minutes and says no more than the first failure does.
      { numRuns: runs(200), endOnFailure: true },
    );
    expect(thinned).toBeGreaterThan(0);
  });
  it("are left alone when they fit, and out when nothing would", () => {
    const candles = Array.from({ length: 40 }, (_, i): Row => [i, 1, 2, 0.5, 1]);
    expect(fitted({ candles }, 10_000)).toEqual({ candles });
    expect(fitted({ candles }, 10)).toBeNull();
    expect(fitted({ candles }, -5)).toBeNull();
    expect(fitted(null, 10)).toBeNull();
    // MN-DL-3: joined bars are sent without levels, which are one a bar.
    const levels = { vwap: candles.map((c) => c[0]) };
    expect(fitted({ candles, levels }, 10_000)).toEqual({ candles, levels });
    const joined = JSON.stringify(fitted({ candles, levels }, 700));
    expect(joined).toContain("candles");
    expect(joined).not.toContain("levels");
    const three: Row[] = [[0, 1, 5, 1, 2], [1, 2, 6, 0.5, 3], [2, 3, 4, 3, 4]];
    expect(halved({ candles: three }).candles).toEqual([[0, 1, 6, 0.5, 3], [2, 3, 4, 3, 4]]);
  });
});

describe("the page that shows a result", () => {
  const page = (tool: string, value: unknown): string | null => pageFor("https://x.dev", tool, value);
  it("is the strategy's, the run's or the market's", () => {
    expect(page("backtest_playbook", { playbook: "pb_1@3" })).toBe("https://x.dev/app/playbooks/pb_1");
    expect(page("get_deployment", { id: "dep_1", playbook: "pb_1@3" })).toBe("https://x.dev/app/desk/dep_1");
    expect(page("start_deployment", { deployment: "dep_2" })).toBe("https://x.dev/app/desk/dep_2");
    expect(page("get_candles", { symbol: "SOL" })).toBe("https://x.dev/app/markets/SOL");
    expect(page("get_portfolio", {})).toBe("https://x.dev/app/portfolio");
  });
  it("is left out when there is none, or what names it is not a name", () => {
    const none: [string, unknown][] = [["create_playbook", { playbook: "pb_1" }], ["backtest_playbook", {}], ["backtest_playbook", { playbook: null }], ["get_deployment", { id: "../../evil" }], ["get_candles", null], ["get_candles", { symbol: "a b" }]];
    for (const [tool, v] of none) expect(page(tool, v), tool).toBeNull();
  });
});

describe("the skill for agents", () => {
  const file = (name: string): string => readFileSync(new URL(`../../plugins/cognis/skills/cognis/${name}`, import.meta.url), "utf8");
  it("carries the language as it is now", () => {
    expect(file("references/language.md")).toContain(LANGUAGE);
  });
  it("shows only files that Cognis reads", () => {
    const files = [...file("SKILL.md").matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readScript(f)).toMatchObject({ ok: true });
  });
});
