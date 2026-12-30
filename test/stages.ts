import type { SqlDb } from "../src/dao/db.js";

/** Puts a saved version where a passed validation leaves it, along the path the database allows. */
export async function pass(db: SqlDb, ref: { id: string; version: number | null } | string, program = "squire"): Promise<void> {
  const [id = "", version = "1"] = typeof ref === "string" ? ref.split("@") : [ref.id, String(ref.version ?? 1)];
  await db.prepare("UPDATE playbooks SET stage = 'validating' WHERE id = ? AND version = ?").bind(id, Number(version)).run();
  await db.prepare("UPDATE playbooks SET stage = 'paper', stage_program = ? WHERE id = ? AND version = ?").bind(program, id, Number(version)).run();
}
