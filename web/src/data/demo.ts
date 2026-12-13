
// Fixed, checked-in illustrative data. MN-WEB-3: every place this is drawn says "Simulated".
// The shapes match the API so the same table and chart can render live data later.

export const RUG_START_TICK = 72;
export const DEMO_TICKS = 120;

export interface EquityPoint {
  readonly tick: number;
  readonly calm: number;
  readonly rug: number;
}

export const DEMO_EQUITY: readonly EquityPoint[] = Array.from({ length: DEMO_TICKS }, (_, tick) => {
  const calmNoise = Math.sin(tick / 4.7) * 0.003 + Math.sin(tick / 11.3) * 0.002;
  const calm = 10_000 * (1 + 0.00075 * tick + calmNoise);
  let rug = calm;
  if (tick > RUG_START_TICK) {
    const progress = (tick - RUG_START_TICK) / (DEMO_TICKS - 1 - RUG_START_TICK);
    rug = calm * (1 - 0.615 * progress ** 0.72) - Math.sin(tick / 2.1) * 12;
  }
  return { tick, calm: Math.max(0, calm), rug: Math.max(0, rug) };
});

// Stress score: 100 is unshaken (the same scale as a real report).
export const DEMO_SCORES = { calm: 91, rug: 22 } as const;
