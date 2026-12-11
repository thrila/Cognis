// The only source of wall-clock time (SPEC.md "Injected dependencies").

export interface Clock {
  /** UTC milliseconds. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const fixedClock = (start: number): Clock & { advance(ms: number): void } => {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
};
