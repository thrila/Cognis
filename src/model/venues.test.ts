import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GARUDA, isPaperOnly, PHOENIX, PUMPFUN, venueById, VENUES, type VenueInfo } from "./venues.js";

// Invariant: the catalogue is one list with unique ids, every live venue has a ready
// integration, every planned venue is always paper only, and an order-capable ready venue
// is paper only exactly when its live gate is closed (MN-VA-1, MN-VA-2).
describe("venue catalogue", () => {
  it("has unique ids and settled entries", () => {
    const ids = VENUES.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const v of VENUES) {
      expect(v.name.length).toBeGreaterThan(0);
      expect(v.kind.length).toBeGreaterThan(0);
      expect(v.chain.length).toBeGreaterThan(0);
      expect(v.trades.length).toBeGreaterThan(0);
      expect(v.about.length).toBeGreaterThan(0);
      expect(v.capabilities.length).toBeGreaterThan(0);
      expect(new Set(v.capabilities).size).toBe(v.capabilities.length);
    }
    expect(VENUES.filter((v) => v.status === "live")).toEqual([GARUDA, PUMPFUN, PHOENIX]);
    for (const v of VENUES.filter((x) => x.status === "live")) expect(v.integration).toBe("ready");
    expect(venueById("nope")).toBeUndefined();
    expect(venueById("garuda")).toBe(GARUDA);
  });

  it("lists the incoming adapter targets", () => {
    const incoming = VENUES.filter((v) => v.status === "incoming");
    for (const id of ["epicentral", "hyperliquid", "drift", "jupiter-perps", "orca", "kamino"]) {
      const v = venueById(id);
      expect(v?.status).toBe("incoming");
      expect(v?.integration).toBe("planned");
    }
    expect(incoming.length).toBeGreaterThanOrEqual(6);
    expect(venueById("epicentral")?.capabilities).toContain("options");
    expect(venueById("orca")?.capabilities).toContain("lp");
  });

  it("lists prediction markets as coming, not as being built", () => {
    for (const id of ["polymarket", "kalshi"]) expect(venueById(id)).toMatchObject({ status: "soon", kind: "Prediction market", integration: "planned", gate: "none" });
  });

  it("MN-VA-2: planned venues are always paper only, and ready venues follow their gate", () => {
    fc.assert(
      fc.property(fc.constantFrom(...VENUES), fc.boolean(), fc.boolean(), (v: VenueInfo, garudaKey, pumpfunLive) => {
        const paper = isPaperOnly(v, { garudaKey, pumpfunLive });
        if (v.integration === "planned") expect(paper).toBe(true);
        else if (v.gate === "none") expect(paper).toBe(true);
        else if (v.gate === "garuda-key") expect(paper).toBe(!garudaKey);
        else expect(paper).toBe(!pumpfunLive);
      }),
      { numRuns: 100 },
    );
  });
});
