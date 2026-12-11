import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { seededRandom } from "../core/random.js";
import { ID_PREFIXES, idSchema, newId, versionedRef } from "./ids.js";

describe("ids", () => {
  // Invariant: every generated id parses with its own prefix's schema and no other.
  it("parses back with its own prefix only", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), fc.constantFrom(...ID_PREFIXES), (seed, prefix) => {
        const id = newId(prefix, seededRandom(seed));
        return ID_PREFIXES.every((p) => idSchema(p).safeParse(id).success === (p === prefix));
      }),
    );
  });

  it("is the same for the same seed", () => {
    expect(newId("run", seededRandom(7n))).toBe(newId("run", seededRandom(7n)));
  });

  it("reads id@version references", () => {
    const id = newId("strat", seededRandom(1n));
    const ref = versionedRef("strat");
    expect(ref.parse(id)).toEqual({ id, version: null });
    expect(ref.parse(`${id}@3`)).toEqual({ id, version: 3 });
    for (const bad of [`${id}@0`, `${id}@`, `${id}@01`, `${id}@1.5`, `${id}@-1`, `${id}@1234567`, "strat_x@1", `run_${id.slice(6)}@1`]) {
      expect(ref.safeParse(bad).success, bad).toBe(false);
    }
  });
});
