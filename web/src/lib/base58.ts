// Solana signatures cross the API as base58 text. Keeping the encoder here avoids pulling a
// wallet SDK into the browser bundle just to turn 64 bytes into a string.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;

  const digits: number[] = [];
  for (let index = zeros; index < bytes.length; index += 1) {
    let carry = bytes[index] ?? 0;
    for (let digit = 0; digit < digits.length; digit += 1) {
      const value = (digits[digit] ?? 0) * 256 + carry;
      digits[digit] = value % 58;
      carry = Math.floor(value / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  let out = '1'.repeat(zeros);
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    out += ALPHABET.charAt(digits[index] ?? 0);
  }
  return out;
}
