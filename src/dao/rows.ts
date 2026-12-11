import type { z } from "zod";

// Rows come back from the database as unknown. Each DAO parses them with its row schema; a
// mismatch means the schema and the migration disagree, which is a bug, so it throws.

export class RowShapeError extends Error {
  constructor(table: string, issues: string) {
    super(`row from ${table} does not match its schema: ${issues}`);
    this.name = "RowShapeError";
  }
}

export const parseRow = <T>(table: string, schema: z.ZodType<T>, row: unknown): T => {
  const parsed = schema.safeParse(row);
  if (!parsed.success) throw new RowShapeError(table, parsed.error.message);
  return parsed.data;
};

export const parseOptionalRow = <T>(table: string, schema: z.ZodType<T>, row: unknown): T | null =>
  row === null || row === undefined ? null : parseRow(table, schema, row);

export const parseRows = <T>(table: string, schema: z.ZodType<T>, rows: unknown[]): T[] => rows.map((r) => parseRow(table, schema, r));
