import { canonicalJson } from "./report.js";

// Structural diff of two JSON values (diff_strategies): every path where they differ, with the
// value on each side. A missing side is undefined.

export interface Change {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const join = (path: string, key: string | number): string => (typeof key === "number" ? `${path}[${key}]` : path === "" ? key : `${path}.${key}`);

export function diffJson(before: unknown, after: unknown, path = ""): Change[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const out: Change[] = [];
    for (let i = 0; i < Math.max(before.length, after.length); i += 1) {
      // A missing element is a change even when the other side is null: canonical JSON
      // would print both as null.
      if (i >= before.length || i >= after.length) out.push({ path: join(path, i), before: before[i], after: after[i] });
      else out.push(...diffJson(before[i], after[i], join(path, i)));
    }
    return out;
  }
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    // Own keys only: before["toString"] on a plain object is inherited, not data.
    const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
    return keys.flatMap((k) => {
      const b = own(before, k);
      const a = own(after, k);
      if (b !== undefined && a !== undefined) return diffJson(b, a, join(path, k));
      return b === undefined && a === undefined ? [] : [{ path: join(path, k), before: b, after: a }];
    });
  }
  return [{ path, before, after }];
}
