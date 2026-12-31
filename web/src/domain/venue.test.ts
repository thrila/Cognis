import fc from "fast-check";
import { describe, expect, it } from "vitest";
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
    expect(["/app/hunts", "/app/hunts/new", "/app/hunts/hunt_a", "/app/garuda", "/app/assets", "/app/data", "/app/pools", "/app/venues", "/app/agents"].map(movedTo)).toEqual(["/app/venues?venue=pumpfun", "/app/playbooks/new?venue=pumpfun", "/app/playbooks/hunt_a", "/app/venues", "/app/markets", "/app/markets", "/app/markets?show=pools", null, "/app/connect"]);
    fc.assert(fc.property(fc.stringMatching(/^[a-z0-9_]{1,20}$/), (id) => movedTo((movedTo(`/app/hunts/${id}`) ?? "").split("?")[0] ?? "") === null));
  });
  it("keeps the venue in the address, and Garuda when it is anything else", () => {
    expect([newStrategy("pumpfun"), newStrategy("garuda", "dip"), "?venue=x", ""].map((u) => venueIn(u.slice(Math.max(0, u.indexOf("?")))))).toEqual(["pumpfun", "garuda", "garuda", "garuda"]);
  });
  it("says what it buys, in the file's own words when it has any", () => {
    const filters = { stage: "any" as const, launchpads: ["pump.fun"], min_age_min: 5, max_age_min: 1_440, min_liquidity_usd: 10_000, min_mcap_usd: 0, max_mcap_usd: 1, min_holders: 0, min_traders_1h: 0, min_volume_1h_usd: 0, max_dev_pct: 5, max_top_holders_pct: 30, safe_rights: true };
    const old = { about: "Buys new tokens that pass every check below.", older: true };
    expect(pumpWords(old, { filters, follow: { wallet: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", max_delay_s: 60, max_gap_pct: 10 } })).toBe("Copies 9WzD…AWWM");
    expect(pumpWords(old, { filters })).toBe("Buys tokens up to 24 h old with $10K+ liquidity");
    expect(pumpWords(old, { filters: { ...filters, max_age_min: 10_080, min_liquidity_usd: 15_000 } })).toBe("Buys tokens up to 7 days old with $15K+ liquidity");
    expect(pumpWords({ about: "Buys what holds.", older: false }, { filters })).toBe("Buys what holds.");
  });
});
