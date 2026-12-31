import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { z } from "zod";
import { describe, expect, it } from "vitest";

// The migration files are the production schema. These tests exercise the real files, not a
// copy: every migration runs in order on a fresh database, and a populated 0014 database is
// upgraded through 0019 the way the live D1 database will be.

const MIGRATIONS = join(import.meta.dirname, "..", "migrations");
const FILES = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
const SQL = new Map(FILES.map((f) => [f, readFileSync(join(MIGRATIONS, f), "utf8")]));
const LAST_BEFORE_UPGRADE = "0014_hunts.sql";
const PUBLIC_PROFILES = "0019_public_profiles.sql";
const LAST = "0026_sessions_agents.sql";

function sqlOf(file: string): string {
  const text = SQL.get(file);
  if (text === undefined) throw new Error(`missing migration ${file}`);
  return text;
}

function apply(db: DatabaseSync, files: readonly string[]): void {
  for (const file of files) db.exec(sqlOf(file));
}

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

const NameRow = z.object({ name: z.string() });
const CountRow = z.object({ n: z.number().int() });
const ForeignKeyRow = z.object({ table: z.string() });
const IdentityRow = z.object({
  provider: z.string(),
  subject: z.string(),
  user_id: z.string(),
  handle: z.string().nullable(),
  created_at: z.number().int(),
});

describe("database migrations", () => {
  it("applies every migration in order on an empty database", () => {
    expect(FILES.at(-1)).toBe(LAST);
    const db = freshDb();
    apply(db, FILES);
    const tables = z
      .array(NameRow)
      .parse(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all())
      .map((row) => row.name);
    for (const expected of ["users", "identities", "assets", "strategy_log", "profiles"]) {
      expect(tables).toContain(expected);
    }
    db.close();
  });

  it("upgrades a populated 0014 database through 0020 without losing sign-in rows", () => {
    const db = freshDb();
    apply(
      db,
      FILES.filter((file) => file <= LAST_BEFORE_UPGRADE),
    );
    db.exec("INSERT INTO users (id, wallet_pubkey, created_at) VALUES ('u1', NULL, 1), ('u2', NULL, 2)");
    db.prepare(
      "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run("github", "github-1", "u1", "david", 11);
    db.prepare(
      "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run("google", "google-1", "u2", null, 12);
    db.exec("INSERT INTO login_tickets (ticket_hash, user_id, provider, expires_at, used_at) VALUES ('t1', 'u1', 'github', 100, NULL)");

    const selectIdentities = "SELECT provider, subject, user_id, handle, created_at FROM identities ORDER BY provider, subject";
    const before = z.array(IdentityRow).parse(db.prepare(selectIdentities).all());
    apply(
      db,
      FILES.filter((file) => file > LAST_BEFORE_UPGRADE),
    );
    const afterRows = z.array(IdentityRow).parse(db.prepare(selectIdentities).all());
    expect(afterRows).toEqual(before);
    expect(CountRow.parse(db.prepare("SELECT COUNT(*) AS n FROM login_tickets").get()).n).toBe(1);

    // The rebuilt table keeps its index, its foreign key, and the new provider.
    const indexes = z
      .array(NameRow)
      .parse(db.prepare("PRAGMA index_list(identities)").all())
      .map((row) => row.name);
    expect(indexes).toContain("identities_user");
    const foreignKeys = z.array(ForeignKeyRow).parse(db.prepare("PRAGMA foreign_key_list(identities)").all());
    expect(foreignKeys.some((row) => row.table === "users")).toBe(true);
    db.prepare(
      "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run("privy", "privy-1", "u1", null, 13);
    expect(() =>
      db.exec(
        "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES ('other', 'x', 'u1', NULL, 14)",
      ),
    ).toThrow();
    expect(() =>
      db.exec(
        "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES ('privy', 'x', 'missing', NULL, 14)",
      ),
    ).toThrow();

    // New tables have the expected shape and constraints.
    const profileColumns = z
      .array(NameRow)
      .parse(db.prepare("PRAGMA table_info(profiles)").all())
      .map((row) => row.name);
    expect(profileColumns).toEqual([
      "user_id",
      "display_name",
      "timezone",
      "risk_posture",
      "default_program",
      "created_at",
      "updated_at",
      "handle",
      "bio",
      "visibility",
    ]);
    db.exec(
      "INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES ('u1', 'David', 'UTC', 'balanced', 'squire', 20, 20)",
    );
    db.exec(
      "INSERT INTO users (id, wallet_pubkey, created_at) VALUES ('u-conservative', NULL, 1), ('u-aggressive', NULL, 1), ('u-bad', NULL, 1)",
    );
    for (const risk of ["conservative", "aggressive"]) {
      db.exec(
        `INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES ('u-${risk}', '', 'UTC', '${risk}', 'squire', 20, 20)`,
      );
    }
    expect(() =>
      db.exec(
        "INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES ('u-bad', '', 'UTC', 'reckless', 'squire', 20, 20)",
      ),
    ).toThrow();
    db.exec("INSERT INTO assets (user_id, kind, ref, symbol, name, logo, added_at) VALUES ('u1', 'token', 'mint', 'SYM', 'Symbol', NULL, 21)");
    expect(() =>
      db.exec("INSERT INTO assets (user_id, kind, ref, symbol, name, logo, added_at) VALUES ('u1', 'other', 'x', 'X', 'X', NULL, 21)"),
    ).toThrow();
    db.exec(
      "INSERT INTO strategy_log (run_id, at, kind, name, text, symbol, bar, thread, signals, vals, written_by) VALUES ('r1', 22, 'order', 'buy', 'bought', 'SOL', 1, NULL, '[]', '{}', 'cognis')",
    );
    expect(() =>
      db.exec(
        "INSERT INTO strategy_log (run_id, at, kind, name, text, symbol, bar, thread, signals, vals, written_by) VALUES ('r2', 22, 'order', 'buy', 'bought', 'SOL', 1, NULL, '[]', '{}', 'agent')",
      ),
    ).toThrow();
    db.close();
  });

  it("property — 0015 keeps every valid github or google identity row unchanged", () => {
    const db = freshDb();
    apply(
      db,
      FILES.filter((file) => file <= LAST_BEFORE_UPGRADE),
    );
    db.exec("INSERT INTO users (id, wallet_pubkey, created_at) VALUES ('u1', NULL, 1), ('u2', NULL, 2)");
    const row = fc.record({
      provider: fc.constantFrom("github", "google"),
      subject: fc.string({ minLength: 1, maxLength: 80 }),
      userId: fc.constantFrom("u1", "u2"),
      handle: fc.option(fc.string({ maxLength: 80 }), { nil: null }),
      createdAt: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
    });
    const readAll = (): z.infer<typeof IdentityRow>[] =>
      z
        .array(IdentityRow)
        .parse(
          db
            .prepare("SELECT provider, subject, user_id, handle, created_at FROM identities ORDER BY provider, subject")
            .all(),
        );
    fc.assert(
      fc.property(row, (identity) => {
        db.exec("BEGIN");
        try {
          db.prepare(
            "INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?)",
          ).run(identity.provider, identity.subject, identity.userId, identity.handle, identity.createdAt);
          const before = readAll();
          db.exec(sqlOf("0015_privy.sql"));
          expect(readAll()).toEqual(before);
        } finally {
          db.exec("ROLLBACK");
        }
      }),
      { numRuns: 100 },
    );
    db.close();
  });

  // MN-PR-1, MN-PR-7: profiles saved before 0019 stay private, and the table itself refuses a
  // public profile with no handle and a handle held twice.
  it("keeps every profile private through 0019", () => {
    const db = freshDb();
    apply(db, FILES.filter((file) => file < PUBLIC_PROFILES));
    db.exec("INSERT INTO users (id, wallet_pubkey, created_at) VALUES ('u1', NULL, 1), ('u2', NULL, 1)");
    for (const u of ["u1", "u2"]) db.exec(`INSERT INTO profiles (user_id, display_name, timezone, risk_posture, default_program, created_at, updated_at) VALUES ('${u}', 'Ada', 'UTC', 'balanced', 'squire', 20, 20)`);
    apply(db, FILES.filter((file) => file >= PUBLIC_PROFILES));
    const Shown = z.object({ handle: z.null(), bio: z.literal(""), visibility: z.literal("private"), display_name: z.literal("Ada") });
    expect(z.array(Shown).parse(db.prepare("SELECT handle, bio, visibility, display_name FROM profiles").all())).toHaveLength(2);
    expect(() => db.exec("UPDATE profiles SET visibility = 'public' WHERE user_id = 'u1'")).toThrow();
    db.exec("UPDATE profiles SET handle = 'ada', visibility = 'public' WHERE user_id = 'u1'");
    expect(() => db.exec("UPDATE profiles SET handle = NULL WHERE user_id = 'u1'")).toThrow();
    expect(() => db.exec("UPDATE profiles SET handle = 'ada' WHERE user_id = 'u2'")).toThrow();
    db.close();
  });

  // Invariant: 0020 copies every delivery and channel as it was, with its state, and only then lets
  // push in. A delivery marked sent must not come back as pending (MN-NT-2).
  it("keeps every delivery and channel through 0020, and takes push after it", () => {
    const text = fc.string({ minLength: 1, maxLength: 60 });
    const delivery = fc.record({ channel: fc.constantFrom("telegram", "webhook"), status: fc.constantFrom("pending", "claimed", "sending", "sent", "failed"), attempts: fc.nat(6), token: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), lease: fc.option(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), { nil: null }), next: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), error: fc.option(text, { nil: null }) });
    const db = freshDb();
    apply(db, FILES.filter((file) => file < "0020_alerts_push.sql"));
    db.exec("INSERT INTO users (id, wallet_pubkey, created_at) VALUES ('u1', NULL, 1)");
    db.exec("INSERT INTO notifications (id, user_id, source, severity, title, body, links_json, created_at) VALUES ('n1', 'u1', 'system', 'info', 't', 'b', '{}', 1), ('n2', 'u1', 'system', 'info', 't', 'b', '{}', 1)");
    const all = (): unknown => [db.prepare("SELECT * FROM deliveries ORDER BY notification_id, channel").all(), db.prepare("SELECT * FROM channels ORDER BY user_id, kind").all()];
    fc.assert(
      fc.property(fc.array(delivery, { maxLength: 2 }), text, fc.option(text, { nil: null }), (rows, target, secret) => {
        db.exec("BEGIN");
        try {
          rows.forEach((r, i) => db.prepare("INSERT INTO deliveries (notification_id, channel, status, attempts, token, holder, lease_until, next_at, last_error) VALUES (?, ?, ?, ?, ?, 'w', ?, ?, ?)").run(`n${String(i + 1)}`, r.channel, r.status, r.attempts, r.token, r.lease, r.next, r.error));
          db.prepare("INSERT INTO channels (user_id, kind, target, secret, min_severity, created_at) VALUES ('u1', 'webhook', ?, ?, 'urgent', 7)").run(target, secret);
          expect(() => db.exec("INSERT INTO channels (user_id, kind, target, min_severity, created_at) VALUES ('u1', 'push', 'x', 'info', 1)")).toThrow();
          const before = all();
          db.exec(sqlOf("0020_alerts_push.sql"));
          expect(all()).toEqual(before);
          db.exec("INSERT INTO channels (user_id, kind, target, min_severity, created_at) VALUES ('u1', 'push', 'u1', 'info', 1)");
          db.exec("INSERT INTO notifications (id, user_id, source, severity, title, body, links_json, created_at) VALUES ('n3', 'u1', 'system', 'info', 't', 'b', '{}', 1)");
          db.exec("INSERT INTO deliveries (notification_id, channel, status, next_at) VALUES ('n3', 'push', 'pending', 1)");
          expect(() => db.exec("INSERT INTO deliveries (notification_id, channel, status, next_at) VALUES ('none', 'push', 'pending', 1)")).toThrow();
        } finally {
          db.exec("ROLLBACK");
        }
      }),
      { numRuns: 100 },
    );
    db.close();
  });
});
