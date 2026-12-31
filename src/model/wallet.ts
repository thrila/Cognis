// What a wallet did on a perpetuals exchange, as anyone can read it.

/** Where a trade stands on the chain, so any two can be put in order. */
export type Place = readonly [slot: number, tx: number, instruction: number, event: number];
export interface WalletTrade {
  readonly place: Place;
  readonly at: number;
  readonly symbol: string;
  /** Which of the wallet's accounts holds it: one wallet can hold a market more than once. */
  readonly book: string;
  /** What it held before and after: positive is long, negative short. Any one scale. */
  readonly before: bigint;
  readonly after: bigint;
  readonly price: bigint;
}
export const later = (a: Place, b: Place): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
