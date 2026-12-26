import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PRESETS, START } from "./hunt.js";
import { movedTo, newStrategy, pumpStanding, pumpWords, venueIn } from "./venue.js";

describe("Pump.fun as a venue", () => {
  // MN-PF-3: live is never offered before a passed trial, whatever else is true of it.
  it("never offers live before the trial has passed", () => {
    fc.assert(
      fc.property(fc.constantFrom("active", "stopping", "stopped"), fc.boolean(), fc.boolean(), (status, passed, live_open) => {
        const s = pumpStanding({ mode: "paper", status, live_open, trial: { ran_ms: 0, needs_ms: 1, trades: 0, needs_trades: 10, needs: [], passed } });
        expect(s.next === "live").toBe(passed);
        expect(s.words === "Take it live").toBe(passed && live_open);
        expect(s.done).not.toContain("live");
      }),
    );
  });
  it("old addresses still lead somewhere, and end there", () => {
    expect(["/app/hunts", "/app/hunts/new", "/app/hunts/hunt_a", "/app/garuda", "/app/venues"].map(movedTo)).toEqual(["/app/venues?venue=pumpfun", "/app/playbooks/new?venue=pumpfun", "/app/playbooks/hunt_a", "/app/venues", null]);
    fc.assert(fc.property(fc.stringMatching(/^[a-z0-9_]{1,20}$/), (id) => movedTo((movedTo(`/app/hunts/${id}`) ?? "").split("?")[0] ?? "") === null));
  });
  it("keeps the venue in the address, and Garuda when it is anything else", () => {
    expect([newStrategy("pumpfun"), newStrategy("garuda", "dip"), "?venue=x", ""].map((u) => venueIn(u.slice(Math.max(0, u.indexOf("?")))))).toEqual(["pumpfun", "garuda", "garuda", "garuda"]);
  });
  it("says what it buys", () => {
    expect(pumpWords(START)).toBe("Buys tokens up to 24 h old with $10K+ liquidity");
    expect(pumpWords(PRESETS[2]?.spec ?? START)).toBe("Buys tokens up to 7 days old with $15K+ liquidity");
  });
});
