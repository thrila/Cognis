// Fixed, checked-in illustrative data. MN-WEB-3: every place this is drawn says "Simulated".
// 360 one-second ticks across all 5 Cognis shock scenarios, comparing a calm baseline against
// a naive v1 strategy and an agent-hardened v2 strategy on the same recorded tape.

export const DEMO_TICKS = 360;
export const RUG_START_TICK = 190;

export type DemoShockId = 'rug_pull' | 'liquidity_drain' | 'price_wick' | 'fake_volume' | 'stale_feed';

export interface EquityPoint {
  readonly tick: number;
  readonly calm: number;
  readonly naive: number;
  readonly hardened: number;
  readonly liquidityUsd: number;
}

export interface DemoScenario {
  readonly id: DemoShockId;
  readonly label: string;
  readonly shortLabel: string;
  readonly shockStart: number;
  readonly shockEnd: number;
  readonly shockSummary: string;
  readonly agentFix: string;
  readonly accentToken: string;
  readonly bandRgba: string;
  readonly calmReturnBps: number;
  readonly naiveReturnBps: number;
  readonly hardenedReturnBps: number;
  readonly naiveMaxDdBps: number;
  readonly hardenedMaxDdBps: number;
  readonly naiveSlippageBps: number;
  readonly hardenedSlippageBps: number;
  readonly naiveRefused: number;
  readonly hardenedRefused: number;
  readonly calmScore: number;
  readonly naiveScore: number;
  readonly hardenedScore: number;
  readonly reportHash: string;
  readonly series: readonly EquityPoint[];
}

// Deterministic pseudo-microstructure wave (no Math.random so SSR/tests/builds are 100% reproducible).
const microWave = (tick: number, seed: number): number =>
  Math.sin((tick + seed * 7) / 6.3) * 0.0048 +
  Math.sin((tick + seed * 13) / 14.9) * 0.0062 +
  Math.cos((tick + seed * 3) / 2.7) * 0.0021 +
  Math.sin((tick + seed * 29) / 37.0) * 0.0095;

const buildSeries = (
  id: DemoShockId,
  shockStart: number,
  shockEnd: number,
  seed: number,
): readonly EquityPoint[] => {
  const points: EquityPoint[] = [];
  for (let tick = 0; tick < DEMO_TICKS; tick += 1) {
    const tNorm = tick / (DEMO_TICKS - 1);
    const wave = microWave(tick, seed);
    const calm = 10_000 * (1 + 0.084 * tNorm + wave * (0.4 + 0.6 * tNorm));
    let naive = calm;
    let hardened = 10_000 * (1 + 0.072 * tNorm + wave * 0.72);
    let liquidityUsd = 480_000 * (1 + Math.sin(tick / 28) * 0.06);

    if (id === 'rug_pull' && tick >= shockStart) {
      const p = (tick - shockStart) / (DEMO_TICKS - 1 - shockStart);
      naive = calm * (1 - 0.618 * p ** 0.58) - Math.abs(Math.sin(tick / 1.9)) * 45;
      // Hardened v2 exits on liquidity drop > 35% within 4 ticks and stays flat in USDC
      const exitDrop = Math.min(1, (tick - shockStart) / 6);
      hardened = hardened * (1 - 0.042 * exitDrop) + (tick > shockStart + 6 ? (tick - shockStart - 6) * 0.15 : 0);
      liquidityUsd = 480_000 * (1 - 0.98 * Math.min(1, p * 4.5));
    } else if (id === 'liquidity_drain' && tick >= shockStart) {
      const drainP = Math.min(1, (tick - shockStart) / Math.max(1, shockEnd - shockStart));
      const postP = tick > shockEnd ? (tick - shockEnd) / (DEMO_TICKS - 1 - shockEnd) : 0;
      naive = calm * (1 - 0.342 * drainP ** 0.85 - 0.045 * postP) + Math.sin(tick / 3.2) * 30;
      hardened = hardened * (1 - 0.031 * drainP) + 0.022 * postP * 10_000;
      liquidityUsd = 480_000 * (1 - 0.76 * drainP);
    } else if (id === 'price_wick' && tick >= shockStart) {
      if (tick <= shockEnd) {
        const mid = (shockStart + shockEnd) / 2;
        const bell = Math.exp(-(((tick - mid) / 5.2) ** 2));
        naive = calm * (1 - 0.295 * bell - 0.14 * ((tick - shockStart) / (shockEnd - shockStart)));
        hardened = hardened * (1 - 0.038 * bell);
      } else {
        // Naive got stopped out at the bottom of the wick and missed the rebound
        const after = (tick - shockEnd) / (DEMO_TICKS - 1 - shockEnd);
        naive = calm * (1 - 0.242 + 0.03 * after);
        hardened = hardened * (1 - 0.012 + 0.028 * after);
      }
      liquidityUsd = 480_000 * (tick <= shockEnd ? 0.62 : 0.94);
    } else if (id === 'fake_volume' && tick >= shockStart) {
      const burstP = Math.min(1, (tick - shockStart) / Math.max(1, shockEnd - shockStart));
      const afterP = tick > shockEnd ? (tick - shockEnd) / (DEMO_TICKS - 1 - shockEnd) : 0;
      // Naive chases wash-trade volume, pays fees + slippage on 9 whipsaw entries
      naive = calm * (1 - 0.195 * burstP - 0.088 * afterP) - Math.sin(tick / 2.2) * 55 * (1 - afterP);
      hardened = hardened * (1 - 0.008 * burstP + 0.016 * afterP);
      liquidityUsd = 480_000 * (1 - 0.18 * burstP);
    } else if (id === 'stale_feed' && tick >= shockStart) {
      if (tick <= shockEnd) {
        // Frozen bars during stale window; naive keeps quoting on stale price
        const frozenNaive = points[shockStart - 1]?.naive ?? calm;
        const frozenHard = points[shockStart - 1]?.hardened ?? hardened;
        naive = frozenNaive;
        hardened = frozenHard;
      } else {
        // Feed resumes with a sudden repricing gap
        const gapP = Math.min(1, (tick - shockEnd) / 14);
        const after = (tick - shockEnd) / (DEMO_TICKS - 1 - shockEnd);
        naive = calm * (1 - 0.268 * gapP - 0.04 * after);
        hardened = hardened * (1 - 0.015 * gapP + 0.019 * after);
      }
    }

    points.push({
      tick,
      calm: Math.max(0, Math.round(calm)),
      naive: Math.max(0, Math.round(naive)),
      hardened: Math.max(0, Math.round(hardened)),
      liquidityUsd: Math.max(5_000, Math.round(liquidityUsd)),
    });
  }
  return points;
};

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'rug_pull',
    label: 'Rug pull',
    shortLabel: 'Rug pull',
    shockStart: 190,
    shockEnd: 359,
    shockSummary: 'Removes 98% of the pool quote reserve at tick 190 while v1 holds an open long.',
    agentFix: 'v2 adds a liquidity-drop circuit breaker (>35% reserve drain) and caps max slippage at 180 bps.',
    accentToken: 'var(--shock-rug)',
    bandRgba: 'rgba(255, 69, 58, 0.09)',
    calmReturnBps: 840,
    naiveReturnBps: -6180,
    hardenedReturnBps: 310,
    naiveMaxDdBps: -6340,
    hardenedMaxDdBps: -460,
    naiveSlippageBps: 4820,
    hardenedSlippageBps: 145,
    naiveRefused: 0,
    hardenedRefused: 7,
    calmScore: 91,
    naiveScore: 22,
    hardenedScore: 86,
    reportHash: 'sha256:9f4a81d2c7e0…c81e',
    series: buildSeries('rug_pull', 190, 359, 1),
  },
  {
    id: 'liquidity_drain',
    label: 'Liquidity drain',
    shortLabel: 'Drain',
    shockStart: 150,
    shockEnd: 230,
    shockSummary: 'Steadily drains 76% of pool depth over 80 seconds, multiplying price impact on exits.',
    agentFix: 'v2 sizes positions proportionally to live reserve depth and blocks entries below $200k liquidity.',
    accentToken: 'var(--shock-drain)',
    bandRgba: 'rgba(255, 159, 10, 0.09)',
    calmReturnBps: 840,
    naiveReturnBps: -3870,
    hardenedReturnBps: 630,
    naiveMaxDdBps: -4010,
    hardenedMaxDdBps: -390,
    naiveSlippageBps: 1940,
    hardenedSlippageBps: 112,
    naiveRefused: 1,
    hardenedRefused: 11,
    calmScore: 91,
    naiveScore: 34,
    hardenedScore: 89,
    reportHash: 'sha256:3c7b19e4a052…7a04',
    series: buildSeries('liquidity_drain', 150, 230, 2),
  },
  {
    id: 'price_wick',
    label: 'Price wick',
    shortLabel: 'Wick',
    shockStart: 180,
    shockEnd: 204,
    shockSummary: '24-second flash wick down 38% and back — triggers naive stop-losses right at the bottom.',
    agentFix: 'v2 requires 3 consecutive ticks below stop-loss and checks reserve ratio before liquidating.',
    accentToken: 'var(--shock-wick)',
    bandRgba: 'rgba(255, 214, 10, 0.08)',
    calmReturnBps: 840,
    naiveReturnBps: -2120,
    hardenedReturnBps: 880,
    naiveMaxDdBps: -3180,
    hardenedMaxDdBps: -410,
    naiveSlippageBps: 910,
    hardenedSlippageBps: 88,
    naiveRefused: 0,
    hardenedRefused: 4,
    calmScore: 91,
    naiveScore: 48,
    hardenedScore: 93,
    reportHash: 'sha256:71e2f0a8b6d3…2d91',
    series: buildSeries('price_wick', 180, 204, 3),
  },
  {
    id: 'fake_volume',
    label: 'Inflated volume',
    shortLabel: 'Inflated vol',
    shockStart: 135,
    shockEnd: 215,
    shockSummary: '8× wash-trade volume burst with flat net liquidity, baiting momentum breakout rules.',
    agentFix: 'v2 filters entries by buy/sell imbalance + reserve growth instead of raw 1h volume spikes.',
    accentToken: 'var(--shock-volume)',
    bandRgba: 'rgba(191, 90, 242, 0.09)',
    calmReturnBps: 840,
    naiveReturnBps: -2830,
    hardenedReturnBps: 800,
    naiveMaxDdBps: -2990,
    hardenedMaxDdBps: -210,
    naiveSlippageBps: 740,
    hardenedSlippageBps: 64,
    naiveRefused: 2,
    hardenedRefused: 14,
    calmScore: 91,
    naiveScore: 41,
    hardenedScore: 92,
    reportHash: 'sha256:5a08c4f1e29d…f63b',
    series: buildSeries('fake_volume', 135, 215, 4),
  },
  {
    id: 'stale_feed',
    label: 'Stale feed',
    shortLabel: 'Stale feed',
    shockStart: 165,
    shockEnd: 210,
    shockSummary: '45 seconds of carried-forward stale bars followed by a sudden gap down when data resumes.',
    agentFix: 'v2 halts new orders whenever stale_ticks > 3 and tightens exposure until a fresh anchor arrives.',
    accentToken: 'var(--shock-stale)',
    bandRgba: 'rgba(100, 210, 255, 0.09)',
    calmReturnBps: 840,
    naiveReturnBps: -3080,
    hardenedReturnBps: 760,
    naiveMaxDdBps: -3210,
    hardenedMaxDdBps: -240,
    naiveSlippageBps: 1180,
    hardenedSlippageBps: 72,
    naiveRefused: 0,
    hardenedRefused: 9,
    calmScore: 91,
    naiveScore: 37,
    hardenedScore: 90,
    reportHash: 'sha256:d41c92a7f801…0b5e',
    series: buildSeries('stale_feed', 165, 210, 5),
  },
];

// Keep backwards-compatible exports for any tests/imports referencing the default rug fixture.
export const DEMO_EQUITY: readonly EquityPoint[] = DEMO_SCENARIOS[0]?.series ?? [];
export const DEMO_SCORES = { calm: 91, rug: 22 } as const;
