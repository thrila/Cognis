import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { sameSecret, sha256Hex } from "./hash.js";

describe("sha256Hex", () => {
  it("matches the published test vectors", async () => {
    expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("sameSecret", () => {
  it("accepts exactly the expected secret, and never an empty one", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.string(), async (a, b) => {
        expect(await sameSecret(a, b)).toBe(a === b && b.length > 0);
        expect(await sameSecret(b, b)).toBe(b.length > 0);
      }),
    );
  });
});
