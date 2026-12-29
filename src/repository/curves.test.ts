import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sqliteDb } from "../../test/sqlite-db.js";
import { CurveRepository } from "./curves.js";

// Invariant (MN-PO-3): the last record of each step, for each of the caller's own runs, and no
// one else's. The reference groups the same rows in plain code.
describe("CurveRepository", () => {
  it("property — takes the last record of each step of the caller's own runs", async () => {
    const point = fc.record({ run: fc.constantFrom("h1", "h2", "other"), at: fc.integer({ min: 0, max: 2_000_000 }), equity: fc.bigInt({ min: -(10n ** 20n), max: 10n ** 20n }) });
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(point, { selector: (p) => `${p.run} ${String(p.at)}`, maxLength: 40 }), fc.integer({ min: 1_000, max: 900_000 }), async (points, step) => {
        const db = sqliteDb();
        try {
          for (const u of ["u1", "u2"]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
          for (const [id, u] of [["h1", "u1"], ["h2", "u1"], ["other", "u2"]] as const) await db.prepare("INSERT INTO hunts (id, user_id, name, spec_json, mode, status, state_json, next_at, created_at) VALUES (?, ?, 'n', '{}', 'paper', 'active', '{}', 0, 0)").bind(id, u).run();
          for (const p of points) await db.prepare("INSERT INTO hunt_points (hunt_id, at, equity) VALUES (?, ?, ?)").bind(p.run, p.at, p.equity.toString()).run();
          const last = new Map<string, (typeof points)[number]>();
          for (const p of points) {
            const k = `${p.run} ${String(Math.floor(p.at / step))}`;
            if (p.run !== "other" && p.at >= (last.get(k)?.at ?? -1)) last.set(k, p);
          }
          const order = (a: { at: number; run: string }, b: { at: number; run: string }): number => a.at - b.at || a.run.localeCompare(b.run);
          expect([...(await new CurveRepository(db).hunts("u1", step))].sort(order)).toEqual([...last.values()].sort(order));
          expect(await new CurveRepository(db).deployments("u1", step)).toEqual([]);
        } finally {
          db.close();
        }
      }),
      { numRuns: 60 },
    );
  }, 60_000);
});
