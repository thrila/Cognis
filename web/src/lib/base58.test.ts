import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { base58Encode } from './base58';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

// A deliberately simple decoder, used only to check the encoder's round trip.
function decode(text: string): Uint8Array {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === '1') zeros += 1;
  let value = 0n;
  for (const character of text.slice(zeros)) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) throw new Error(`bad base58 character ${character}`);
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value % 256n));
    value /= 256n;
  }
  return Uint8Array.from([...Array.from({ length: zeros }, () => 0), ...bytes]);
}

describe('base58Encode', () => {
  it('matches the standard vectors', () => {
    expect(base58Encode(new Uint8Array())).toBe('');
    expect(base58Encode(Uint8Array.from([0]))).toBe('1');
    expect(base58Encode(Uint8Array.from([0, 0]))).toBe('11');
    expect(base58Encode(new TextEncoder().encode('hello world'))).toBe('StV1DL6CwTryKyV');
    expect(base58Encode(new Uint8Array(64))).toBe('1'.repeat(64));
  });

  // Property: for every byte array, decoding the encoded text returns the same bytes. This is
  // the invariant a Solana signature depends on.
  it('round-trips arbitrary byte arrays', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 96 }), (bytes) => {
        const encoded = base58Encode(bytes);
        expect(Array.from(decode(encoded))).toEqual(Array.from(bytes));
        return true;
      }),
      { numRuns: 2_000 },
    );
  });
});
