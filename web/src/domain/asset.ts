// What to draw for an asset that has no logo of its own: a currency's sign, a metal's symbol, or
// the first letters of its name.

/** Garuda's classes, as people call them, in the order to show them. */
const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["Crypto", ["major_crypto", "other_crypto"]],
  ["Stocks", ["equity"]],
  ["Indices", ["index_sp500_nasdaq", "index_other"]],
  ["Metals and energy", ["commodity_major", "commodity_other"]],
  ["Currencies", ["fx"]],
  ["Compute", ["compute"]],
  ["Before listing", ["pre_ipo"]],
];
/** Markets under their group's name. One of a class not known here is under "Other", never left out. */
export function grouped<T extends { readonly class: string }>(markets: readonly T[]): { name: string; markets: readonly T[] }[] {
  const known = GROUPS.flatMap(([, c]) => c);
  return [...GROUPS.map(([name, c]) => ({ name, markets: markets.filter((m) => c.includes(m.class)) })), { name: "Other", markets: markets.filter((m) => !known.includes(m.class)) }].filter((g) => g.markets.length > 0);
}

const SIGN: Readonly<Record<string, string>> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CHF: "₣", AUD: "A$", CAD: "C$", NZD: "N$", CNH: "¥", CNY: "¥", KRW: "₩", INR: "₹", BRL: "R$", TRY: "₺", NGN: "₦", ZAR: "R", MXN: "M$", SGD: "S$", HKD: "H$", SEK: "kr", NOK: "kr" };
const GOODS: Readonly<Record<string, string>> = { GOLD: "Au", XAU: "Au", SILVER: "Ag", XAG: "Ag", COPPER: "Cu", PLATINUM: "Pt", PALLADIUM: "Pd", WTIOIL: "Oil", BRENTOIL: "Oil", NATGAS: "Gas" };

/** One sign, or two for a currency pair. */
export function signsOf(symbol: string): readonly string[] {
  const s = symbol.trim().toUpperCase();
  const good = GOODS[s];
  if (good !== undefined) return [good];
  const pair = [SIGN[s.slice(0, 3)], SIGN[s.slice(3)]];
  if (s.length === 6 && pair[0] !== undefined && pair[1] !== undefined) return [pair[0], pair[1]];
  return [SIGN[s] ?? (s.replace(/[^A-Z0-9]/g, "").slice(0, 4) || "?")];
}
