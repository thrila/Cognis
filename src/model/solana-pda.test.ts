import { generateKeyPairSync } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sha256Bytes } from "../platform/hash.js";
import { base58Encode } from "./base58.js";
import { findProgramAddress, isOnCurve, keyBytes } from "./solana-pda.js";

describe("program-derived addresses", () => {
  it("a real ed25519 public key is on the curve", () => {
    fc.assert(
      fc.property(fc.integer(), () => {
        const { publicKey } = generateKeyPairSync("ed25519");
        const x = publicKey.export({ format: "jwk" }).x ?? "";
        expect(isOnCurve(Uint8Array.from(Buffer.from(x, "base64url")))).toBe(true);
      }),
      { numRuns: 50 },
    );
  });

  it("an address it derives is never on the curve, and the same seeds give the same address", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.uint8Array({ maxLength: 32 }), { maxLength: 4 }), async (seeds) => {
        const a = await findProgramAddress(seeds, "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", sha256Bytes);
        const bytes = a === null ? null : keyBytes(a);
        expect(bytes === null ? null : isOnCurve(bytes)).toBe(false);
        expect(await findProgramAddress(seeds, "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", sha256Bytes)).toBe(a);
      }),
      { numRuns: 50 },
    );
  });

  it("refuses a seed over 32 bytes or a program id that is not a key", async () => {
    expect(await findProgramAddress([new Uint8Array(33)], "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", sha256Bytes)).toBeNull();
    expect(await findProgramAddress([], "0OIl", sha256Bytes)).toBeNull();
    expect(await findProgramAddress([], base58Encode(new Uint8Array(31).fill(1)), sha256Bytes)).toBeNull();
  });

  it("y = 0 with the sign bit set is not a point (x would be 0, which has no negative)", () => {
    // y = 1 gives x² = 0.
    const one = new Uint8Array(32);
    one[0] = 1;
    expect(isOnCurve(one)).toBe(true);
    const negZero = Uint8Array.from(one);
    negZero[31] = 0x80;
    expect(isOnCurve(negZero)).toBe(false);
  });
});
