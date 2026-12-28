import { z } from "zod";
import { RISK_POSTURES, type RiskPosture } from "../model/profile.js";
import type { SqlDb } from "./db.js";
import { parseOptionalRow } from "./rows.js";

// Profiles in D1 (SPEC.md "Profiles and portfolio"): one row per account, preferences only.

export interface ProfileRow {
  userId: string;
  displayName: string;
  timezone: string;
  riskPosture: RiskPosture;
  defaultProgram: string;
  createdAt: number;
  updatedAt: number;
}

const Row = z
  .object({
    user_id: z.string(),
    display_name: z.string(),
    timezone: z.string(),
    risk_posture: z.enum(RISK_POSTURES),
    default_program: z.string(),
    created_at: z.number().int(),
    updated_at: z.number().int(),
  })
  .transform((r): ProfileRow => ({
    userId: r.user_id,
    displayName: r.display_name,
    timezone: r.timezone,
    riskPosture: r.risk_posture,
    defaultProgram: r.default_program,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

export interface ProfileDao {
  get(userId: string): Promise<ProfileRow | null>;
  upsert(row: ProfileRow): Promise<void>;
}

class Profiles implements ProfileDao {
  constructor(private readonly db: SqlDb) {}

  async get(userId: string): Promise<ProfileRow | null> {
    return parseOptionalRow("profiles", Row, await this.db.prepare("SELECT * FROM profiles WHERE user_id = ?").bind(userId).first());
  }

  async upsert(row: ProfileRow): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, timezone = excluded.timezone, risk_posture = excluded.risk_posture, default_program = excluded.default_program, updated_at = excluded.updated_at",
      )
      .bind(row.userId, row.displayName, row.timezone, row.riskPosture, row.defaultProgram, row.createdAt, row.updatedAt)
      .run();
  }
}

export const newProfileDao = (db: SqlDb): ProfileDao => new Profiles(db);
