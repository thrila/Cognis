import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { base58Decode, base58Encode } from "./base58.js";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("base58", () => {
  it("round-trips any bytes, leading zeros included", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 80 }), (b) => Buffer.from(base58Decode(base58Encode(b)) ?? []).equals(Buffer.from(b))));
  });

  it("matches known vectors", () => {
    expect(base58Encode(bytes("Hello World!"))).toBe("2NEpo7TZRRrLZSi2U");
    expect(base58Encode(bytes("The quick brown fox jumps over the lazy dog."))).toBe("USm3fpXnKG5EUBx2ndxBDMPVciP5hGey2Jh4NDv6gmeo1LkMeiKrLJUUBk6Z");
    expect(base58Encode(Uint8Array.from([0, 0, 0x28, 0x7f, 0xb4, 0xcd]))).toBe("11233QC4");
    expect(base58Encode(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    expect(base58Encode(new Uint8Array())).toBe("");
    expect(base58Decode("0OIl")).toBeNull();
  });
});
