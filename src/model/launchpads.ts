/** Solana launchpads, by the feed's own names. Only pump.fun's tokens may be traded for real (MN-PF-8). */
export const LAUNCHPADS = ["pump.fun", "letsbonk.fun", "raydium-launchlab", "met-dbc", "bags.fun", "moonshot", "jup-studio"] as const;
export type Launchpad = (typeof LAUNCHPADS)[number];
export const isLaunchpad = (v: unknown): v is Launchpad => LAUNCHPADS.some((l) => l === v);
export const LIVE_LAUNCHPAD: Launchpad = "pump.fun";
