import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PoolQuote } from "../core/pool-edge.js";
import { meteoraPoolAdapter, newPoolAdapterRegistry, PLANNED_POOL_ADAPTERS, poolAdaptersFor, PoolAdapterError, raydiumPoolAdapter, type PoolAdapter } from "./pool-adapters.js";
import type { MeteoraClient } from "./meteora.js";
import type { RaydiumClient } from "./raydium.js";

const noPools = (): Promise<PoolQuote[]> => Promise.reject(new Error("unused"));
const meta: MeteoraClient = { pools: noPools };
const ray: RaydiumClient = { pools: noPools };

// Invariant: the registry holds one adapter per id; only ready adapters carry a pools method;
// a planned adapter is never returned by ready(), even if it was passed alongside ready ones.
describe("pool adapter registry", () => {
  it("registers two ready DEXes and lists Orca and Kamino as planned", () => {
    const reg = newPoolAdapterRegistry(poolAdaptersFor(meta, ray));
    expect(reg.ready().map((a) => a.id)).toEqual(["meteora", "raydium"]);
    expect(reg.list().map((a) => a.id)).toEqual(["meteora", "raydium", "orca", "kamino"]);
    expect(reg.get("orca")).toMatchObject({ status: "planned", label: "Orca" });
    expect(typeof reg.get("orca")?.pools).toBe("undefined");
    expect(typeof reg.get("kamino")?.pools).toBe("undefined");
    expect(reg.get("nope")).toBeUndefined();
    expect(meteoraPoolAdapter(meta)).toMatchObject({ id: "meteora", status: "ready", kinds: ["dlmm"] });
    expect(raydiumPoolAdapter(ray)).toMatchObject({ id: "raydium", status: "ready", kinds: ["clmm", "cpmm", "amm"] });
  });

  it("MN-PA-1: refuses duplicate ids, a ready adapter without pools, and a planned adapter that has them", () => {
    expect(() => newPoolAdapterRegistry([meteoraPoolAdapter(meta), meteoraPoolAdapter(meta)])).toThrow(PoolAdapterError);
    expect(() => newPoolAdapterRegistry([{ id: " ", label: "Blank", status: "planned", kinds: ["clmm"] }])).toThrow("empty");
    expect(() => newPoolAdapterRegistry([{ id: "orca", label: "Orca", status: "ready", kinds: ["clmm"] }])).toThrow("no pools method");
    expect(() => newPoolAdapterRegistry([{ id: "orca", label: "Orca", status: "planned", kinds: ["clmm"], pools: noPools }])).toThrow("exposes pools");
    expect(() => newPoolAdapterRegistry([{ id: "orca", label: "Orca", status: "planned", kinds: [] }])).toThrow("no pool kinds");
    expect(() => newPoolAdapterRegistry([...PLANNED_POOL_ADAPTERS, ...PLANNED_POOL_ADAPTERS])).toThrow("duplicate");
  });

  it("MN-PA-1: property — ready() never contains a planned adapter, whatever the mix", () => {
    const ready: PoolAdapter = { id: "custom", label: "Custom DEX", status: "ready", kinds: ["clmm"], pools: noPools };
    fc.assert(
      fc.property(fc.uniqueArray(fc.constantFrom(...PLANNED_POOL_ADAPTERS), { maxLength: 2 }), fc.boolean(), (planned, withReady) => {
        const reg = newPoolAdapterRegistry(withReady ? [ready, ...planned] : planned);
        for (const a of reg.ready()) {
          expect(a.status).toBe("ready");
          expect(typeof a.pools).toBe("function");
        }
        for (const p of planned) expect(reg.ready().map((a) => a.id)).not.toContain(p.id);
        expect(reg.ready().length).toBe(withReady ? 1 : 0);
      }),
      { numRuns: 100 },
    );
  });
});
