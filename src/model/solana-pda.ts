import { base58Decode, base58Encode } from "./base58.js";

// Program-derived addresses, as Solana's find_program_address makes them: SHA-256 of the seeds,
// a bump byte, the program id and "ProgramDerivedAddress", taking the first bump (from 255 down)
// whose hash is not a point on the ed25519 curve. The hash is passed in, so this stays pure.

const P = 2n ** 255n - 19n;

const power = (base: bigint, exp: bigint): bigint => {
  let result = 1n;
  let b = ((base % P) + P) % P;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return result;
};

const D = (((-121665n * power(121666n, P - 2n)) % P) + P) % P;

/** Whether 32 bytes decode to a point on the ed25519 curve (RFC 8032 section 5.1.3). */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(bytes[i] ?? 0);
  const sign = y >> 255n;
  y &= (1n << 255n) - 1n;
  if (y >= P) return false;
  const y2 = (y * y) % P;
  const x2 = (((y2 - 1n + P) % P) * power((D * y2 + 1n) % P, P - 2n)) % P;
  // x = 0 has no negative: the sign bit must be clear.
  if (x2 === 0n) return sign === 0n;
  // A point exists when x² has a square root: Euler's criterion.
  return power(x2, (P - 1n) / 2n) === 1n;
}

export type Sha256 = (bytes: Uint8Array) => Promise<Uint8Array>;

const MARKER = new TextEncoder().encode("ProgramDerivedAddress");

/** The address and bump, or null if a seed or the program id is not valid base58 of 32 bytes. */
export async function findProgramAddress(seeds: readonly Uint8Array[], programId: string, sha256: Sha256): Promise<string | null> {
  const program = base58Decode(programId);
  if (program?.length !== 32 || seeds.some((s) => s.length > 32)) return null;
  for (let bump = 255; bump >= 0; bump -= 1) {
    const parts = [...seeds, Uint8Array.of(bump), program, MARKER];
    const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      joined.set(p, at);
      at += p.length;
    }
    const hash = await sha256(joined);
    if (!isOnCurve(hash)) return base58Encode(hash);
  }
  return null;
}

/** A public key's 32 bytes, or null. */
export function keyBytes(address: string): Uint8Array | null {
  const bytes = base58Decode(address);
  return bytes?.length === 32 ? bytes : null;
}
