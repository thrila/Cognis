import { z } from "zod";
import type { SqlDb } from "../dao/db.js";
import type { CurveRecord } from "../core/pnl-curve.js";

// What a person's runs recorded, one record a step for each run (SPEC.md "Profiles and
// portfolio"). Only their own, only the 50 newest: the same runs the portfolio totals.

const Record = z.object({ run: z.string(), at: z.number().int(), equity: z.string().regex(/^-?\d+$/).transform(BigInt) });

export class CurveRepository {
  constructor(private readonly db: SqlDb) {}

  // SQLite takes the other columns of a group from the row that holds MAX(at).
  private async read(table: "execution_points" | "hunt_points", id: "deployment_id" | "hunt_id", runs: "deployments" | "hunts", userId: string, stepMs: number): Promise<CurveRecord[]> {
    const { results } = await this.db
      .prepare(`SELECT p.${id} AS run, MAX(p.at) AS at, p.equity AS equity FROM ${table} p JOIN (SELECT id FROM ${runs} WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 50) r ON r.id = p.${id} GROUP BY p.${id}, CAST(p.at / ? AS INTEGER) ORDER BY at`)
      .bind(userId, stepMs)
      .all();
    return z.array(Record).parse(results);
  }

  deployments = (userId: string, stepMs: number): Promise<CurveRecord[]> => this.read("execution_points", "deployment_id", "deployments", userId, stepMs);
  hunts = (userId: string, stepMs: number): Promise<CurveRecord[]> => this.read("hunt_points", "hunt_id", "hunts", userId, stepMs);
}
