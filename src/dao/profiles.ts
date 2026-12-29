import { z } from "zod";
import { DEFAULT_PROFILE_FIELDS, RISK_POSTURES, VISIBILITIES, type ProfileFields, type RiskPosture, type Visibility } from "../model/profile.js";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

// Profiles in D1 (SPEC.md "Profiles and portfolio"): one row per account, and its picture in a
// table of its own. A save writes only the columns it was sent, so saving a name can never put
// back a visibility the owner has just changed (MN-PR-7).

export interface ProfileRow {
  userId: string;
  displayName: string;
  handle: string | null;
  bio: string;
  visibility: Visibility;
  pictureAt: number | null;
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
    handle: z.string().nullable(),
    bio: z.string(),
    visibility: z.enum(VISIBILITIES),
    picture_at: z.number().int().nullable(),
    timezone: z.string(),
    risk_posture: z.enum(RISK_POSTURES),
    default_program: z.string(),
    created_at: z.number().int(),
    updated_at: z.number().int(),
  })
  .transform((r): ProfileRow => ({
    userId: r.user_id,
    displayName: r.display_name,
    handle: r.handle,
    bio: r.bio,
    visibility: r.visibility,
    pictureAt: r.picture_at,
    timezone: r.timezone,
    riskPosture: r.risk_posture,
    defaultProgram: r.default_program,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
const Picture = z.object({ jpeg: z.string() });
const Holder = z.object({ user_id: z.string() });

const SELECT = "SELECT p.*, i.updated_at AS picture_at FROM profiles p LEFT JOIN profile_pictures i ON i.user_id = p.user_id";

export interface ProfileDao {
  get(userId: string): Promise<ProfileRow | null>;
  /** The profile with this handle, only while it is public. */
  getPublic(handle: string): Promise<ProfileRow | null>;
  holderOf(handle: string): Promise<string | null>;
  save(userId: string, first: ProfileFields, sent: Partial<ProfileFields>, now: number): SqlStatement;
  /** The row with its defaults, when there is none yet. */
  ensure(userId: string, now: number): SqlStatement;
  /** Public only when there is a handle: the condition and the write are one statement. */
  setVisibility(userId: string, visibility: Visibility, now: number): SqlStatement;
  picture(userId: string): Promise<string | null>;
  publicPicture(handle: string): Promise<string | null>;
  putPicture(userId: string, jpeg: string, now: number): SqlStatement;
  dropPicture(userId: string): SqlStatement;
}

class Profiles implements ProfileDao {
  constructor(private readonly db: SqlDb) {}

  async get(userId: string): Promise<ProfileRow | null> {
    return parseOptionalRow("profiles", Row, await this.db.prepare(`${SELECT} WHERE p.user_id = ?`).bind(userId).first());
  }

  async getPublic(handle: string): Promise<ProfileRow | null> {
    return parseOptionalRow("profiles", Row, await this.db.prepare(`${SELECT} WHERE p.handle = ? AND p.visibility = 'public'`).bind(handle).first());
  }

  async holderOf(handle: string): Promise<string | null> {
    return parseOptionalRow("profiles", Holder, await this.db.prepare("SELECT user_id FROM profiles WHERE handle = ?").bind(handle).first())?.user_id ?? null;
  }

  save(userId: string, first: ProfileFields, sent: Partial<ProfileFields>, now: number): SqlStatement {
    return this.db
      .prepare(
        "INSERT INTO profiles (user_id, display_name, handle, bio, timezone, risk_posture, default_program, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET display_name = COALESCE(?, display_name), handle = COALESCE(?, handle), bio = COALESCE(?, bio), timezone = COALESCE(?, timezone), risk_posture = COALESCE(?, risk_posture), default_program = COALESCE(?, default_program), updated_at = excluded.updated_at",
      )
      .bind(userId, first.displayName, first.handle, first.bio, first.timezone, first.riskPosture, first.defaultProgram, now, now, sent.displayName ?? null, sent.handle ?? null, sent.bio ?? null, sent.timezone ?? null, sent.riskPosture ?? null, sent.defaultProgram ?? null);
  }

  ensure(userId: string, now: number): SqlStatement {
    const d = DEFAULT_PROFILE_FIELDS;
    return this.db
      .prepare("INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING")
      .bind(userId, d.displayName, d.timezone, d.riskPosture, d.defaultProgram, now, now);
  }

  setVisibility(userId: string, visibility: Visibility, now: number): SqlStatement {
    return this.db.prepare("UPDATE profiles SET visibility = ?, updated_at = ? WHERE user_id = ? AND (? = 'private' OR handle IS NOT NULL)").bind(visibility, now, userId, visibility);
  }

  async picture(userId: string): Promise<string | null> {
    return parseOptionalRow("profile_pictures", Picture, await this.db.prepare("SELECT jpeg FROM profile_pictures WHERE user_id = ?").bind(userId).first())?.jpeg ?? null;
  }

  async publicPicture(handle: string): Promise<string | null> {
    const row = await this.db.prepare("SELECT i.jpeg FROM profile_pictures i JOIN profiles p ON p.user_id = i.user_id WHERE p.handle = ? AND p.visibility = 'public'").bind(handle).first();
    return parseOptionalRow("profile_pictures", Picture, row)?.jpeg ?? null;
  }

  putPicture(userId: string, jpeg: string, now: number): SqlStatement {
    return this.db.prepare("INSERT INTO profile_pictures (user_id, jpeg, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET jpeg = excluded.jpeg, updated_at = excluded.updated_at").bind(userId, jpeg, now);
  }

  dropPicture(userId: string): SqlStatement {
    return this.db.prepare("DELETE FROM profile_pictures WHERE user_id = ?").bind(userId);
  }
}

export const newProfileDao = (db: SqlDb): ProfileDao => new Profiles(db);
