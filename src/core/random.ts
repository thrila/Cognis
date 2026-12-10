// The only source of randomness in core (SPEC.md "Shared representation decisions").
// SplitMix64 on bigint: tiny, well known, and the same sequence on every platform.

export interface Random {
  /** Uniform 64-bit unsigned value. */
  nextU64(): bigint;
  /** Uniform integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
}

const MASK = (1n << 64n) - 1n;

class SplitMix64 implements Random {
  private state: bigint;

  constructor(seed: bigint) {
    this.state = seed & MASK;
  }

  nextU64(): bigint {
    this.state = (this.state + 0x9e3779b97f4a7c15n) & MASK;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
    return z ^ (z >> 31n);
  }

  int(min: number, max: number): number {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max < min) throw new RangeError("int: need safe integers with min <= max");
    const span = BigInt(max - min) + 1n;
    // rejection sampling removes modulo bias
    const limit = (1n << 64n) - ((1n << 64n) % span);
    for (;;) {
      const v = this.nextU64();
      if (v < limit) return min + Number(v % span);
    }
  }
}

export function seededRandom(seed: bigint): Random {
  return new SplitMix64(seed);
}
