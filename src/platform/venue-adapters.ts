import type { Candle, Market, ProgramRules, Timeframe, VenueAccount, VenueOrder } from "../model/venue.js";
import { GARUDA, PHOENIX, PUMPFUN, VENUES, type VenueInfo } from "../model/venues.js";
import type { OrderResult, Venue, VenueKey } from "./garuda.js";
import type { Phoenix } from "./phoenix.js";

// The venue adapter library (SPEC.md "Venue adapters"). Each venue is one module with the same
// shape; ExecutionService reads the catalogue and registry instead of branching on venue ids.
// Adapting a venue means adding a factory here and its catalogue entry, nothing else.

export interface VenueAdapter {
  readonly info: VenueInfo;
  rules?(): Promise<ProgramRules[]>;
  markets?(): Promise<Market[]>;
  candles?(symbol: string, timeframe: Timeframe, from: number, to: number): Promise<Candle[]>;
  depth?(symbol: string): Promise<unknown>;
  account?(k: VenueKey): Promise<VenueAccount>;
  order?(k: VenueKey, o: VenueOrder, idempotencyKey: string): Promise<OrderResult>;
}

export interface VenueAdapterRegistry {
  list(): readonly VenueAdapter[];
  ready(): readonly VenueAdapter[];
  get(id: string): VenueAdapter | undefined;
}

export class VenueAdapterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VenueAdapterError";
  }
}

const hasMethods = (a: VenueAdapter): boolean =>
  a.rules !== undefined || a.markets !== undefined || a.candles !== undefined || a.depth !== undefined || a.account !== undefined || a.order !== undefined;

/** Adds one adapter per venue, failing loudly on duplicate ids or an adapter that lies about its integration. */
export function newVenueAdapterRegistry(adapters: readonly VenueAdapter[]): VenueAdapterRegistry {
  const seen = new Set<string>();
  for (const a of adapters) {
    if (seen.has(a.info.id)) throw new VenueAdapterError(`duplicate venue adapter: ${a.info.id}`);
    seen.add(a.info.id);
    const orders = a.info.capabilities.includes("orders");
    if (a.info.integration === "planned") {
      if (hasMethods(a)) throw new VenueAdapterError(`planned venue ${a.info.id} exposes methods`);
      if (a.info.status === "live") throw new VenueAdapterError(`planned venue ${a.info.id} cannot be live`);
    } else if (orders && a.order === undefined) {
      throw new VenueAdapterError(`venue ${a.info.id} declares orders but has no order method`);
    } else if (!orders && a.order !== undefined) {
      throw new VenueAdapterError(`venue ${a.info.id} has an order method but does not declare orders`);
    }
  }
  const all = [...adapters];
  return {
    list: () => all,
    ready: () => all.filter((a) => a.info.integration === "ready"),
    get: (id) => all.find((a) => a.info.id === id),
  };
}

/** Garuda's key-backed adapter. It is paper until VENUE_KEY_SECRET is set (the caller gates it). */
export function garudaAdapter(v: Venue): VenueAdapter {
  return {
    info: GARUDA,
    rules: () => v.rules(),
    markets: () => v.markets(),
    candles: (symbol, timeframe, from, to) => v.candles(symbol, timeframe, from, to),
    account: (k) => v.account(k),
    order: (k, o, idempotencyKey) => v.order(k, o, idempotencyKey),
  };
}

/** Phoenix's read-only adapter: live prices and depth, no account and no orders. */
export function phoenixAdapter(p: Phoenix): VenueAdapter {
  return {
    info: PHOENIX,
    markets: async () => (await p.assets()).map((a) => ({ symbol: a.symbol, class: a.class, maxLeverage: a.maxLeverage, tradable: a.open })),
    candles: (symbol, timeframe, from, to) => p.candles(symbol, timeframe, from, to),
    depth: (symbol) => p.depth(symbol),
  };
}

/** Pump.fun's adapter metadata: its trades run through the token-hunt service, not this interface. */
export function pumpfunAdapter(): VenueAdapter {
  return { info: PUMPFUN };
}

/** Every venue whose integration is planned: metadata only, no methods, never queried. */
export function plannedAdapters(venues: readonly VenueInfo[] = VENUES): VenueAdapter[] {
  return venues.filter((v) => v.integration === "planned").map((info) => ({ info }));
}

/** The ready adapters built from what the Worker already has, plus metadata for the rest. */
export function venueRegistryFor(garuda: Venue, phoenix: Phoenix): VenueAdapterRegistry {
  return newVenueAdapterRegistry([garudaAdapter(garuda), pumpfunAdapter(), phoenixAdapter(phoenix), ...plannedAdapters()]);
}
