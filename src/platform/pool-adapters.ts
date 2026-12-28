import type { PoolKind, PoolQuote } from "../core/pool-edge.js";
import type { MeteoraClient } from "./meteora.js";
import type { RaydiumClient } from "./raydium.js";

// The pool adapter library (SPEC.md "Pool adapter library"). One contract per pool venue;
// signals iterate the ready adapters and name none of them. Meteora DLMM and Raydium v3 are
// ready; Orca and Kamino are listed as planned and are never queried.

export type PoolAdapterStatus = "ready" | "planned";

export interface PoolAdapter {
  readonly id: string;
  readonly label: string;
  readonly status: PoolAdapterStatus;
  readonly kinds: readonly PoolKind[];
  /** Present only on ready adapters: a planned venue has nothing to call. */
  pools?(base: string, quote: string, limit: number): Promise<PoolQuote[]>;
}

export interface PoolAdapterRegistry {
  list(): readonly PoolAdapter[];
  ready(): readonly PoolAdapter[];
  get(id: string): PoolAdapter | undefined;
}

export class PoolAdapterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PoolAdapterError";
  }
}

export function newPoolAdapterRegistry(adapters: readonly PoolAdapter[]): PoolAdapterRegistry {
  const seen = new Set<string>();
  for (const a of adapters) {
    if (a.id.trim() === "") throw new PoolAdapterError("pool adapter id is empty");
    if (seen.has(a.id)) throw new PoolAdapterError(`duplicate pool adapter: ${a.id}`);
    seen.add(a.id);
    if (a.kinds.length === 0) throw new PoolAdapterError(`pool adapter ${a.id} lists no pool kinds`);
    if (a.status === "ready" && a.pools === undefined) throw new PoolAdapterError(`ready pool adapter ${a.id} has no pools method`);
    if (a.status === "planned" && a.pools !== undefined) throw new PoolAdapterError(`planned pool adapter ${a.id} exposes pools`);
  }
  const all = [...adapters];
  return {
    list: () => all,
    ready: () => all.filter((a) => a.status === "ready" && a.pools !== undefined),
    get: (id) => all.find((a) => a.id === id),
  };
}

export function meteoraPoolAdapter(client: MeteoraClient): PoolAdapter {
  return { id: "meteora", label: "Meteora DLMM", status: "ready", kinds: ["dlmm"], pools: (base, quote, limit) => client.pools(base, quote, limit) };
}

export function raydiumPoolAdapter(client: RaydiumClient): PoolAdapter {
  return { id: "raydium", label: "Raydium v3", status: "ready", kinds: ["clmm", "cpmm", "amm"], pools: (base, quote, limit) => client.pools(base, quote, limit) };
}

/** Venues named next, metadata only until an adapter module ships. */
export const PLANNED_POOL_ADAPTERS: readonly PoolAdapter[] = [
  { id: "orca", label: "Orca", status: "planned", kinds: ["clmm"] },
  { id: "kamino", label: "Kamino", status: "planned", kinds: ["amm"] },
];

export function poolAdaptersFor(meteora: MeteoraClient, raydium: RaydiumClient): PoolAdapter[] {
  return [meteoraPoolAdapter(meteora), raydiumPoolAdapter(raydium), ...PLANNED_POOL_ADAPTERS];
}
