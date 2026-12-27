import { z } from "zod";
import type { SqlDb } from "../dao/db.js";

const Row = z.object({ kind: z.enum(["perp", "token"]), ref: z.string(), symbol: z.string(), name: z.string(), logo: z.string().nullable(), added_at: z.number() });
export type AssetRow = z.output<typeof Row>;

export class AssetRepository {
  constructor(private readonly db: SqlDb) {}
  /** False when the list is full. One statement, so two adds at once cannot pass the limit. Adding again changes nothing. */
  async add(userId: string, a: AssetRow, max: number): Promise<boolean> {
    await this.db
      .prepare("INSERT OR IGNORE INTO assets (user_id, kind, ref, symbol, name, logo, added_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM assets WHERE user_id = ?) < ?")
      .bind(userId, a.kind, a.ref, a.symbol, a.name, a.logo, a.added_at, userId, max)
      .run();
    return (await this.db.prepare("SELECT ref FROM assets WHERE user_id = ? AND kind = ? AND ref = ?").bind(userId, a.kind, a.ref).first()) !== null;
  }
  async remove(userId: string, kind: string, ref: string): Promise<void> {
    await this.db.prepare("DELETE FROM assets WHERE user_id = ? AND kind = ? AND ref = ?").bind(userId, kind, ref).run();
  }
  async list(userId: string): Promise<AssetRow[]> {
    const r = await this.db.prepare("SELECT kind, ref, symbol, name, logo, added_at FROM assets WHERE user_id = ? ORDER BY added_at DESC, ref").bind(userId).all();
    return z.array(Row).parse(r.results);
  }
}
