import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GARUDA, PUMPFUN, VENUES } from "../model/venues.js";
import { newGaruda, type VenueFetch } from "./garuda.js";
import { newPhoenix } from "./phoenix.js";
import { garudaAdapter, newVenueAdapterRegistry, phoenixAdapter, plannedAdapters, pumpfunAdapter, VenueAdapterError, venueRegistryFor } from "./venue-adapters.js";

const unusedFetch: VenueFetch = () => Promise.reject(new Error("unused in registry tests"));
const garuda = newGaruda(unusedFetch);
const phoenix = newPhoenix(unusedFetch);

// Invariant: a registry built from the catalogue has one adapter per venue, ready adapters
// implement only declared capabilities, and planned adapters expose nothing callable.
describe("venue adapter registry", () => {
  it("registers the catalogue, every planned venue as metadata only", () => {
    const reg = venueRegistryFor(garuda, phoenix);
    expect(reg.list().map((a) => a.info.id).sort()).toEqual(VENUES.map((v) => v.id).sort());
    expect(reg.ready().map((a) => a.info.id).sort()).toEqual(["garuda", "phoenix", "pumpfun"]);
    expect(reg.get("epicentral")?.info.integration).toBe("planned");
    for (const a of reg.ready()) {
      expect(a.info.integration).toBe("ready");
      if (a.info.capabilities.includes("orders")) expect(typeof a.order).toBe("function");
      else expect(typeof a.order).toBe("undefined");
    }
    expect(garudaAdapter(garuda).info).toBe(GARUDA);
    expect(pumpfunAdapter().info).toBe(PUMPFUN);
    expect(typeof phoenixAdapter(phoenix).depth).toBe("function");
  });

  it("refuses duplicate ids and planned adapters with methods", () => {
    expect(() => newVenueAdapterRegistry([pumpfunAdapter(), pumpfunAdapter()])).toThrow(VenueAdapterError);
    const planned = plannedAdapters()[0];
    if (planned === undefined) throw new Error("no planned adapter");
    expect(() => newVenueAdapterRegistry([{ ...planned, order: () => Promise.reject(new Error("nope")) }])).toThrow("exposes methods");
    expect(() => newVenueAdapterRegistry([{ info: { ...planned.info, integration: "planned", status: "live" } }])).toThrow("cannot be live");
  });

  it("never lets a planned adapter carry a callable method (MN-VA-1)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: VENUES.length - 1 }), (i) => {
        const v = VENUES[i];
        if (v === undefined) return;
        const reg = newVenueAdapterRegistry([...plannedAdapters([v])]);
        const a = reg.get(v.id);
        expect(typeof a?.order).toBe("undefined");
        expect(typeof a?.account).toBe("undefined");
        expect(typeof a?.candles).toBe("undefined");
        expect(reg.ready()).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
