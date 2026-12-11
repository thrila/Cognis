import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqlDb, SqlRunResult, SqlStatement, SqlValue } from "../src/dao/db.js";

// An in-memory SQLite database behind the SqlDb interface, for DAO and repository tests.
// D1 is SQLite, so the SQL is the same; batch() runs in one transaction like D1's.

const MIGRATIONS = join(import.meta.dirname, "..", "migrations");

export interface TestDb extends SqlDb {
  /** Throws inside the next batch() after `afterStatements` statements, to test atomicity. */
  failNextBatchAfter(afterStatements: number): void;
  close(): void;
}

export function sqliteDb(): TestDb {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  const runners = new WeakMap<SqlStatement, () => SqlRunResult>();
  let failAfter: number | null = null;

  // D1 reports SQL errors as rejected promises, never as synchronous throws.
  const attempt = <T>(f: () => T): Promise<T> => {
    try {
      return Promise.resolve(f());
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  };

  const statement = (query: string, params: SqlValue[]): SqlStatement => {
    const runSync = (): SqlRunResult => ({ meta: { changes: Number(db.prepare(query).run(...params).changes) } });
    const s: SqlStatement = {
      bind: (...values) => statement(query, values),
      first: () => attempt(() => db.prepare(query).get(...params) ?? null),
      all: () => attempt(() => ({ results: db.prepare(query).all(...params) })),
      run: () => attempt(runSync),
    };
    runners.set(s, runSync);
    return s;
  };

  return {
    prepare: (query) => statement(query, []),
    batch: (statements) => {
      const limit = failAfter;
      failAfter = null;
      db.exec("BEGIN");
      try {
        const out = statements.map((s, i) => {
          if (limit !== null && i >= limit) throw new Error("injected crash inside batch");
          const run = runners.get(s);
          if (run === undefined) throw new Error("statement from another database");
          return run();
        });
        db.exec("COMMIT");
        return Promise.resolve(out);
      } catch (e) {
        db.exec("ROLLBACK");
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
    failNextBatchAfter: (n) => {
      failAfter = n;
    },
    close: () => db.close(),
  };
}
