// The slice of D1's API that DAOs use. D1Database satisfies it in production; tests use a
// node:sqlite adapter (test/sqlite-db.ts). Keeping DAOs on this interface means a database
// swap changes only this file's implementations, nothing above the DAO layer.
//
// D1 has no interactive transactions. A unit of work is one atomic batch() of statements, so
// DAO write methods that a repository may combine return a bound statement instead of running.

export type SqlValue = string | number | null;

export interface SqlRunResult {
  meta: { changes: number };
}

export interface SqlStatement {
  bind(...values: SqlValue[]): SqlStatement;
  first(): Promise<unknown>;
  all(): Promise<{ results: unknown[] }>;
  run(): Promise<SqlRunResult>;
}

export interface SqlDb {
  prepare(query: string): SqlStatement;
  /** Runs every statement in one transaction: all apply or none do. */
  batch(statements: SqlStatement[]): Promise<SqlRunResult[]>;
}
