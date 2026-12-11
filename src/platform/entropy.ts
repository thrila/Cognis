// A fresh 64-bit seed from the platform's CSPRNG. The wiring seeds the injected Random with
// it per request, so ids and run seeds are unpredictable in production and fixed in tests.

export const cryptoSeed = (): bigint => {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return (BigInt(words[0] ?? 0) << 32n) | BigInt(words[1] ?? 0);
};

/** A secret of `bytes` random bytes as lowercase hex, for API keys. */
export const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
