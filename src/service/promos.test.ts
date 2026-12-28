import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { garudaXmasPromo, PromoView, type PromoEntry } from "../model/promos.js";
import { fixedClock } from "../platform/clock.js";
import { activePromos, parsePromoDate, PromoService, type PromoConfig } from "./promos.js";

const entry = (over: Partial<PromoEntry> = {}): PromoEntry => ({
  id: "garuda-xmas-2026",
  venue: "garuda",
  title: "Garuda Christmas sale",
  body: "On now.",
  cta: "See the offer",
  url: "https://garuda.markets",
  disclosure: null,
  startsAt: Date.parse("2026-12-01T00:00:00Z"),
  endsAt: Date.parse("2027-01-01T00:00:00Z"),
  ...over,
});
const config = (over: Partial<PromoConfig> = {}): PromoConfig => ({ id: "garuda-xmas-2026", enabled: true, startsAt: null, endsAt: null, ...over });

// Invariant: a promo is shown exactly when its flag is on, its window is valid, and now is
// inside [start, end). Any disabled, malformed or out-of-window callout yields nothing.
describe("promo callouts", () => {
  it("keeps the Garuda Christmas callout off by default and names no unconfirmed discount", () => {
    const p = garudaXmasPromo();
    expect(p).toMatchObject({ id: "garuda-xmas-2026", venue: "garuda", disclosure: null, url: "https://garuda.markets" });
    const wire = PromoView.parse({ ...p, starts_at: p.startsAt, ends_at: p.endsAt, active: false });
    expect(wire).not.toHaveProperty("startsAt");
    expect(wire.starts_at).toBe(p.startsAt);
    expect(JSON.stringify(p)).not.toMatch(/50%|half off|deadline|ends on/i);
    expect(new PromoService({ clock: fixedClock(Date.parse("2026-12-28T12:00:00Z")), entries: [p], configs: [config({ enabled: false })] }).list()).toEqual([]);
  });

  it("shows the callout inside its window only, with both ends excluded/included as stated", () => {
    const e = entry();
    const c = config();
    expect(activePromos([e], [c], Date.parse("2026-11-30T23:59:59.999Z"))).toEqual([]);
    expect(activePromos([e], [c], Date.parse("2026-12-01T00:00:00.000Z"))).toHaveLength(1);
    expect(activePromos([e], [c], Date.parse("2026-12-31T23:59:59.999Z"))).toHaveLength(1);
    expect(activePromos([e], [c], Date.parse("2027-01-01T00:00:00.000Z"))).toEqual([]);
    const shown = activePromos([e], [c], Date.parse("2026-12-28T00:00:00Z"))[0];
    expect(shown).toMatchObject({ active: true, starts_at: e.startsAt, ends_at: e.endsAt });
    expect(PromoView.parse(shown)).toEqual(shown);
  });

  it("accepts date-only overrides as UTC midnight and refuses malformed or inverted windows", () => {
    expect(parsePromoDate("2026-12-25")).toBe(Date.parse("2026-12-25T00:00:00Z"));
    expect(parsePromoDate("2026-12-25T10:00Z")).toBe(Date.parse("2026-12-25T10:00:00Z"));
    for (const bad of ["", "tomorrow", "2026-13-01", "25/12/2026", "2026-12-25T10:00:00+01:00"]) expect(parsePromoDate(bad)).toBeNull();
    const now = Date.parse("2026-12-28T00:00:00Z");
    expect(activePromos([entry()], [config({ startsAt: "nope" })], now)).toEqual([]);
    expect(activePromos([entry()], [config({ endsAt: "nope" })], now)).toEqual([]);
    expect(activePromos([entry()], [config({ startsAt: "2026-12-30", endsAt: "2026-12-29" })], now)).toEqual([]);
    expect(activePromos([entry()], [config({ startsAt: "2026-12-30", endsAt: "2026-12-31" })], now)).toEqual([]);
    expect(activePromos([entry()], [config({ startsAt: "2026-12-27", endsAt: "2026-12-29" })], now)).toHaveLength(1);
    expect(activePromos([entry()], [config({ id: "missing" })], now)).toEqual([]);
    expect(activePromos([], [config()], now)).toEqual([]);
  });

  it("MN-PC-1: refuses a non-finite clock reading", () => {
    expect(activePromos([entry()], [config()], Number.NaN)).toEqual([]);
    expect(activePromos([entry()], [config()], Number.POSITIVE_INFINITY)).toEqual([]);
    expect(activePromos([entry()], [config()], Number.NEGATIVE_INFINITY)).toEqual([]);
  });

  it("MN-PC-1: property — a callout is never shown when disabled, outside its window, or when the flag is off", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.date({ min: new Date("2026-01-01T00:00:00Z"), max: new Date("2027-12-31T00:00:00Z") }),
        fc.date({ min: new Date("2026-01-01T00:00:00Z"), max: new Date("2027-12-31T00:00:00Z") }),
        fc.date({ min: new Date("2026-01-01T00:00:00Z"), max: new Date("2027-12-31T00:00:00Z") }),
        (enabled, a, b, n) => {
          const now = n.getTime();
          const e = entry({ startsAt: a.getTime(), endsAt: b.getTime() });
          const result = activePromos([e], [config({ enabled })], now);
          const open = enabled && a.getTime() < b.getTime() && now >= a.getTime() && now < b.getTime();
          expect(result.length).toBe(open ? 1 : 0);
          for (const p of result) {
            expect(p.active).toBe(true);
            expect(now).toBeGreaterThanOrEqual(p.starts_at);
            expect(now).toBeLessThan(p.ends_at);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
