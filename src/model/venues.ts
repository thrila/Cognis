// The venues Cognis knows (SPEC.md "Venues" and "Venue adapters"). One catalogue; services
// read it rather than keeping their own lists. Only Garuda and Pump.fun have a live gate.

export type VenueStatus = "live" | "soon" | "incoming";
export type VenueCapability = "markets" | "candles" | "depth" | "account" | "orders" | "options" | "launchpad" | "lp";
export type VenueIntegration = "ready" | "planned";
/** How real orders open on a venue: a sealed account key, the user's own wallet, or never. */
export type VenueGate = "garuda-key" | "pumpfun-live" | "none";

export interface VenueInfo {
  readonly id: string;
  readonly name: string;
  readonly status: VenueStatus;
  readonly kind: string;
  readonly chain: string;
  readonly trades: string;
  readonly about: string;
  readonly capabilities: readonly VenueCapability[];
  readonly integration: VenueIntegration;
  readonly gate: VenueGate;
  /** Where its own site is, for the one that can be joined. */
  readonly site: string | null;
  /** How its API keys begin, so a wrong paste is caught before it is sent anywhere. */
  readonly keyPrefix: string | null;
  /** True when Cognis has a referral link for this venue's sign-up. */
  readonly referral: boolean;
}

export const GARUDA: VenueInfo = {
  id: "garuda",
  name: "Garuda",
  status: "live",
  kind: "Prop firm",
  chain: "Solana",
  trades: "Crypto, stocks, FX and commodity perps",
  about: "Sells trading challenges on its own accounts. Pass one inside its loss limits and it funds you.",
  capabilities: ["markets", "candles", "account", "orders"],
  integration: "ready",
  gate: "garuda-key",
  site: "https://garuda.markets",
  keyPrefix: "gks_",
  referral: true,
};

/** Traded from the person's own wallet, so there is no account to open and no key to paste. */
export const PUMPFUN: VenueInfo = {
  id: "pumpfun",
  name: "Pump.fun",
  status: "live",
  kind: "Your Solana wallet",
  chain: "Solana",
  trades: "New Solana tokens",
  about: "Set token filters and limits. Tokens that match are traded on paper first, at live quotes.",
  capabilities: ["launchpad", "markets"],
  integration: "ready",
  gate: "pumpfun-live",
  site: null,
  keyPrefix: null,
  referral: false,
};

/** Its own exchange, traded on paper with Cognis's outer limits instead of a firm's. */
export const PHOENIX: VenueInfo = {
  id: "phoenix",
  name: "Phoenix",
  status: "live",
  kind: "Perps on Solana",
  chain: "Solana",
  trades: "Crypto, stocks, FX and commodity perps",
  about: "The exchange itself, with no challenge to pass. Paper only.",
  capabilities: ["markets", "candles", "depth"],
  integration: "ready",
  gate: "none",
  // No link to open an account: it is paper only here, and Phoenix is closed in several countries.
  site: null,
  keyPrefix: null,
  referral: false,
};

export const VENUES: readonly VenueInfo[] = [
  GARUDA,
  PUMPFUN,
  PHOENIX,
  { id: "hyrotrader", name: "HyroTrader", status: "soon", kind: "Prop firm", chain: "Off-chain", trades: "Crypto", about: "Crypto challenges.", capabilities: ["account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "breakout", name: "Breakout", status: "soon", kind: "Prop firm", chain: "Off-chain", trades: "Crypto", about: "Crypto challenges.", capabilities: ["account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "ftmo", name: "FTMO", status: "soon", kind: "Prop firm", chain: "Off-chain", trades: "FX, indexes and metals", about: "FX, index and metals challenges.", capabilities: ["account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "base", name: "Base", status: "soon", kind: "Chain", chain: "Base", trades: "New tokens", about: "New tokens on Base.", capabilities: ["launchpad"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "bnb", name: "BNB Chain", status: "soon", kind: "Chain", chain: "BNB Chain", trades: "New tokens", about: "New tokens on BNB Chain.", capabilities: ["launchpad"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "polymarket", name: "Polymarket", status: "soon", kind: "Prediction market", chain: "On-chain", trades: "Event outcomes", about: "Yes or no shares on what happens next.", capabilities: ["markets", "depth", "account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "kalshi", name: "Kalshi", status: "soon", kind: "Prediction market", chain: "Off-chain", trades: "Event outcomes", about: "Regulated event contracts in the US.", capabilities: ["markets", "depth", "account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "hyperliquid", name: "Hyperliquid", status: "incoming", kind: "Perps", chain: "Hyperliquid", trades: "Crypto perps", about: "Perps on their own chain.", capabilities: ["markets", "candles", "depth", "account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "epicentral", name: "Epicentral", status: "incoming", kind: "Options protocol", chain: "Solana", trades: "Solana options", about: "American-style options on Solana, with option market makers and a lend pool.", capabilities: ["options", "markets", "account"], integration: "planned", gate: "none", site: "https://epicentral.markets", keyPrefix: null, referral: false },
  { id: "drift", name: "Drift", status: "incoming", kind: "Perps", chain: "Solana", trades: "Crypto perps", about: "Perps and prediction markets on Solana.", capabilities: ["markets", "candles", "depth", "account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "jupiter-perps", name: "Jupiter Perps", status: "incoming", kind: "Perps", chain: "Solana", trades: "Crypto perps", about: "Perps traded through Jupiter's router and pools.", capabilities: ["markets", "candles", "depth", "account", "orders"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "orca", name: "Orca", status: "incoming", kind: "Liquidity pools", chain: "Solana", trades: "LP markets", about: "Whirlpool concentrated-liquidity pools on Solana.", capabilities: ["lp", "markets"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
  { id: "kamino", name: "Kamino", status: "incoming", kind: "Lending and LP", chain: "Solana", trades: "LP markets", about: "Lending and automated liquidity vaults on Solana.", capabilities: ["lp", "markets"], integration: "planned", gate: "none", site: null, keyPrefix: null, referral: false },
];

export const venueById = (id: string): VenueInfo | undefined => VENUES.find((v) => v.id === id);

/**
 * True when no real order can be placed on this venue on this server. A planned adapter is
 * always paper only; a ready one opens only when its live gate is open.
 */
export function isPaperOnly(v: VenueInfo, gates: { readonly garudaKey: boolean; readonly pumpfunLive: boolean }): boolean {
  if (v.integration !== "ready") return true;
  switch (v.gate) {
    case "garuda-key":
      return !gates.garudaKey;
    case "pumpfun-live":
      return !gates.pumpfunLive;
    case "none":
      return true;
  }
}
