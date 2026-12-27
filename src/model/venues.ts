// The venues Cognis knows (SPEC.md "Venues"). Two can be traded; the others are listed so people
// can see what is planned, with nothing to press.

export interface VenueInfo {
  readonly id: string;
  readonly name: string;
  readonly status: "live" | "soon";
  readonly kind: string;
  readonly trades: string;
  readonly about: string;
  /** Where its own site is, for the one that can be joined. */
  readonly site: string | null;
  /** How its API keys begin, so a wrong paste is caught before it is sent anywhere. */
  readonly keyPrefix: string | null;
}

export const GARUDA: VenueInfo = {
  id: "garuda",
  name: "Garuda",
  status: "live",
  kind: "Prop firm",
  trades: "Crypto, stocks, FX and commodity perps",
  about: "Sells trading challenges on its own accounts. Pass one inside its loss limits and it funds you.",
  site: "https://garuda.markets",
  keyPrefix: "gks_",
};

/** Traded from the person's own wallet, so there is no account to open and no key to paste. */
export const PUMPFUN: VenueInfo = {
  id: "pumpfun",
  name: "Pump.fun",
  status: "live",
  kind: "Your Solana wallet",
  trades: "New Solana tokens",
  about: "Set token filters and limits. Tokens that match are traded on paper first, at live quotes.",
  site: null,
  keyPrefix: null,
};

/** Its own exchange, traded on paper with Cognis's outer limits instead of a firm's. */
export const PHOENIX: VenueInfo = {
  id: "phoenix",
  name: "Phoenix",
  status: "live",
  kind: "Perps on Solana",
  trades: "Crypto, stocks, FX and commodity perps",
  about: "The exchange itself, with no challenge to pass. Paper only.",
  // No link to open an account: it is paper only here, and Phoenix is closed in several countries.
  site: null,
  keyPrefix: null,
};

export const VENUES: readonly VenueInfo[] = [
  GARUDA,
  PUMPFUN,
  PHOENIX,
  { id: "hyrotrader", name: "HyroTrader", status: "soon", kind: "Prop firm", trades: "Crypto", about: "Crypto challenges.", site: null, keyPrefix: null },
  { id: "breakout", name: "Breakout", status: "soon", kind: "Prop firm", trades: "Crypto", about: "Crypto challenges.", site: null, keyPrefix: null },
  { id: "ftmo", name: "FTMO", status: "soon", kind: "Prop firm", trades: "FX, indexes and metals", about: "FX, index and metals challenges.", site: null, keyPrefix: null },
  { id: "base", name: "Base", status: "soon", kind: "Chain", trades: "New tokens", about: "New tokens on Base.", site: null, keyPrefix: null },
  { id: "bnb", name: "BNB Chain", status: "soon", kind: "Chain", trades: "New tokens", about: "New tokens on BNB Chain.", site: null, keyPrefix: null },
  { id: "hyperliquid", name: "Hyperliquid", status: "soon", kind: "Perps", trades: "Crypto perps", about: "Perps on their own chain.", site: null, keyPrefix: null },
];
