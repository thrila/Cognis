import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Portfolio, PublicProfile } from "../api/schemas.js";
import { booksOf, markOf, nearest, percentOf, plotOf, publicBooksOf, RIGHT, sinceText } from "./profile.js";

// Invariants: a percentage is within half a hundredth of the exact ratio, the plot keeps zero and every
// point inside its box, and a book never mixes modes or currencies.

const usd = { count: 0, running: 0, starting_usd: "0.00", equity_usd: "0.00", pnl_usd: "0.00" };
const sol = { count: 0, running: 0, starting_sol: "0.00", equity_sol: "0.00", pnl_sol: "0.00" };
const item = (id: string, mode: string) => ({ id, name: id, mode, status: "active", symbol: "SOL", starting_usd: "100.00", equity_usd: "101.00", pnl_usd: "1.00" });
const portfolio: Portfolio = {
  at: 1,
  deployments: { count: 2, running: 2, by_mode: { paper: { ...usd, count: 1, running: 1, starting_usd: "100.00", pnl_usd: "1.00" }, sandbox: usd, live: { ...usd, count: 1, pnl_usd: "-2.00" } }, by_status: { active: 2, stopping: 0, stopped: 0, passed: 0, breached: 0 }, items: [item("dep_p", "paper"), item("dep_l", "live")] },
  hunts: { count: 1, running: 0, by_mode: { paper: { ...sol, count: 1, pnl_sol: "0.50" }, live: sol }, by_status: { active: 0, stopping: 0, stopped: 1 }, items: [{ id: "hunt_a", name: "h", mode: "paper", status: "stopped", starting_sol: "1.00", equity_sol: "1.50", pnl_sol: "0.50" }] },
  watchlist: { total: 0, perps: 0, tokens: 0 },
  connections: { total: 0, sandbox: 0, live: 0 },
  note: "",
};

describe("books", () => {
  it("one book for each kind that has runs, each with its own runs and line", () => {
    const books = booksOf(portfolio, { usd: { paper: [[1, "1.00"]], sandbox: [], live: [[1, "-2.00"]] }, sol: { paper: [[1, "0.50"]], live: [] } });
    expect(books.map((b) => [b.key, b.unit, b.pnl, b.curve[0]?.[1], b.runs.map((r) => r.to)])).toEqual([
      ["live", "USD", "-2.00", "-2.00", ["/app/desk/dep_l"]],
      ["paper", "USD", "1.00", "1.00", ["/app/desk/dep_p"]],
      ["pumpfun-paper", "SOL", "0.50", "0.50", ["/app/playbooks/hunt_a"]],
    ]);
    expect(booksOf(portfolio, null).every((b) => b.curve.length === 0)).toBe(true);
  });

  it("names every book, live before paper before sandbox, with each run's own figures", () => {
    const one = { by_mode: { paper: { ...usd, count: 1 }, sandbox: { ...usd, count: 1 }, live: { ...usd, count: 1 } } };
    const all: Portfolio = { ...portfolio, deployments: { ...portfolio.deployments, ...one }, hunts: { ...portfolio.hunts, by_mode: { paper: { ...sol, count: 1 }, live: { ...sol, count: 1 } } } };
    expect(booksOf(all, null).map((b) => b.label)).toEqual(["Live", "Pump.fun live", "Paper", "Pump.fun paper", "Sandbox"]);
    expect(booksOf(portfolio, null).at(-1)?.runs).toEqual([{ key: "hunt_a", name: "h", market: "Pump.fun", status: "stopped", pnl: "0.50", starting: "1.00", to: "/app/playbooks/hunt_a" }]);
  });

  it("a public book links nowhere", () => {
    const none = { count: 0, running: 0, starting: "0.00", pnl: "0.00", runs: [], curve: [] };
    const p: PublicProfile = { handle: "ada", display_name: "", bio: "", picture_at: null, since: "2026-12", usd: { ...none, count: 1, runs: [{ name: "a", market: "SOL", status: "running", started_at: 1, pnl: "0.00", starting: "1.00" }] }, sol: none, note: "" };
    expect(publicBooksOf(p).map((b) => [b.key, b.runs.map((r) => r.to)])).toEqual([["paper", [null]]]);
    const both = publicBooksOf({ ...p, sol: { ...none, count: 1 } });
    expect(both.map((b) => [b.key, b.label, b.unit])).toEqual([["paper", "Paper", "USD"], ["pumpfun-paper", "Pump.fun paper", "SOL"]]);
  });
});

describe("percentOf", () => {
  it("handles signs, small shares and nothing to divide by", () => {
    expect([percentOf("-1.50", "100.00"), percentOf("0.01", "100000.00"), percentOf("5.00", "3.00"), percentOf("0.123456", "1.00")]).toEqual(["-1.50%", "0.00%", "166.67%", "12.35%"]);
    expect([percentOf("-4.97", "5000.00"), percentOf("-0.01", "100000.00")]).toEqual(["-0.10%", "0.00%"]);
    for (const [a, b] of [["1.00", "0.00"], ["x", "1.00"], ["1.00", ""], ["1.00", "-1.00"]] as const) expect(percentOf(a, b)).toBeNull();
  });
  it("property — is within half a hundredth of a percent of the ratio, on the same side of zero", () => {
    const cents = (v: bigint): string => {
      const a = (v < 0n ? -v : v).toString().padStart(3, "0");
      return `${v < 0n ? "-" : ""}${a.slice(0, -2)}.${a.slice(-2)}`;
    };
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 20n), max: 10n ** 20n }), fc.bigInt({ min: 1n, max: 10n ** 20n }), (pnl, start) => {
        const shown = BigInt((percentOf(cents(pnl), cents(start)) ?? "x").replace(/[.%]/g, ""));
        const off = shown * start - pnl * 10_000n;
        expect(2n * (off < 0n ? -off : off) <= start).toBe(true);
        expect(shown * pnl >= 0n).toBe(true);
      }),
    );
  });
});

describe("plotOf", () => {
  it("draws a line worked out by hand: the best at 40, the worst at 92, the rest in between", () => {
    const p = plotOf([[0, "0.00"], [50, "30.00"], [75, "-10.00"], [100, "10.00"]]);
    expect(p.points.map((q) => [q.x, q.y])).toEqual([[0, 79], [48.5, 40], [72.75, 92], [97, 66]]);
    expect(p.zero).toBe(79);
    expect([nearest(p, 60)?.at, nearest(p, 61)?.at, nearest(p, 100)?.at]).toEqual([50, 75, 100]);
    // Only gains: zero is the floor. Only losses: zero is the ceiling. Nothing yet: a flat line.
    expect([plotOf([[0, "5.00"]]).zero, plotOf([[0, "-5.00"]]).zero, plotOf([[0, "0.00"]]).zero]).toEqual([92, 40, 70]);
  });
  it("property — every point and zero stay in the box, more money is never lower, and it runs from edge to end", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: -1e9, max: 1e9 })), { minLength: 1, maxLength: 30 }), (steps) => {
        let at = 0;
        const plot = plotOf(steps.map(([gap, v]) => [(at += gap), (v / 100).toFixed(2)]));
        for (const y of [plot.zero, ...plot.points.map((p) => p.y)]) expect(y >= 39.99 && y <= 92.01).toBe(true);
        for (const a of plot.points) for (const b of plot.points) if (Number(a.text) > Number(b.text)) expect(a.y).toBeLessThanOrEqual(b.y);
        expect(plot.points.at(-1)?.x).toBe(RIGHT);
        if (plot.points.length > 1) expect(plot.points[0]?.x).toBe(0);
        for (const p of plot.points) expect(Math.abs((nearest(plot, p.x)?.x ?? -1) - p.x)).toBeLessThan(1e-9);
      }),
    );
    expect(plotOf([]).points).toEqual([]);
    expect(nearest(plotOf([]), 5)).toBeNull();
  });
});

describe("marks and months", () => {
  it("property — a mark is mirrored, never empty, and the same for the same name", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary" }), (s) => {
        const cells = markOf(s);
        const set = new Set(cells.map(([x, y]) => `${String(x)} ${String(y)}`));
        expect(cells.length).toBeGreaterThan(0);
        for (const [x, y] of cells) expect(set.has(`${String(4 - x)} ${String(y)}`) && x >= 0 && y < 5).toBe(true);
        expect(markOf(s)).toEqual(cells);
      }),
    );
    expect(markOf("ada")).not.toEqual(markOf("bob"));
  });
  it("names a month", () => {
    expect([sinceText("2026-12"), sinceText("soon")]).toEqual(["December 2026", "soon"]);
  });
});
