import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyProfilePatch, DEFAULT_PROFILE_FIELDS, DefaultProgram, DisplayName, isTimeZone, ProfilePatch, profileView, RISK_POSTURES, TimeZone, type ProfileFields } from "./profile.js";

describe("profile schema", () => {
  it("has the documented defaults until something is saved", () => {
    expect(profileView(DEFAULT_PROFILE_FIELDS, null)).toEqual({ display_name: "", timezone: "UTC", risk_posture: "balanced", default_program: "squire", updated_at: null });
    expect(profileView(DEFAULT_PROFILE_FIELDS, 1_700_000_000_000)).toEqual({ display_name: "", timezone: "UTC", risk_posture: "balanced", default_program: "squire", updated_at: 1_700_000_000_000 });
  });

  it("accepts UTC and IANA zones, and refuses abbreviations, offsets, wrong case and junk", () => {
    for (const z of ["UTC", "Europe/London", "Africa/Lagos", "America/New_York", "Asia/Tokyo"]) expect(TimeZone.parse(z)).toBe(z);
    for (const z of ["EST", "PST", "GMT", "GMT+1", "+01:00", "Europe/Lagos", "europe/london", " UTC", "UTC ", "Mars/Olympus", ""]) expect(TimeZone.safeParse(z).success, z).toBe(false);
    expect(isTimeZone("UTC")).toBe(true);
    expect(Intl.supportedValuesOf("timeZone").every((z) => isTimeZone(z) && TimeZone.safeParse(z).success)).toBe(true);
  });

  it("property — only listed IANA zones and UTC pass the time zone check", () => {
    const listed = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (z) => {
        expect(TimeZone.safeParse(z).success).toBe(listed.has(z));
      }),
    );
  });

  it("trims display names, limits them to 60 characters and refuses control characters", () => {
    expect(DisplayName.parse("  Ada  ")).toBe("Ada");
    expect(DisplayName.parse("")).toBe("");
    expect(DisplayName.parse("a".repeat(60))).toBe("a".repeat(60));
    expect(DisplayName.parse(` ${"a".repeat(60)} `)).toBe("a".repeat(60));
    expect(DisplayName.safeParse("a".repeat(61)).success).toBe(false);
    for (const bad of ["a\nb", "a\tb", "a\u0000b", "a\u001fb", "a\u007fb", "a\u0085b", "a\u009fb"]) expect(DisplayName.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("property — printable names pass exactly up to 60 characters after trimming", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-zA-Z0-9 .,'_-]{0,80}$/), (raw) => {
        const trimmed = raw.trim();
        const r = DisplayName.safeParse(raw);
        expect(r.success).toBe(trimmed.length <= 60);
        if (r.success) expect(r.data).toBe(trimmed);
      }),
    );
  });

  it("property — a control character between letters is always refused", () => {
    const ctrl = fc.constantFrom("\u0000", "\n", "\r", "\t", "\u001f", "\u007f", "\u0085", "\u009f");
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{0,20}$/), ctrl, (s, c) => {
        expect(DisplayName.safeParse(`a${c}b${s}`).success).toBe(false);
      }),
    );
  });

  it("accepts lowercase program ids of 2 to 32 characters and refuses anything else", () => {
    for (const p of ["squire", "knight-2", "a1", "ab", "a".repeat(32)]) expect(DefaultProgram.parse(p)).toBe(p);
    for (const p of ["a", "A", "Squire", "a b", "-ab", "_ab", "a".repeat(33), "", "a.b", "a/b"]) expect(DefaultProgram.safeParse(p).success, JSON.stringify(p)).toBe(false);
  });

  it("refuses unknown fields, secret-shaped input and empty patches", () => {
    for (const bad of [{ api_key: "cg_x" }, { wallet: "secret" }, { seed_phrase: "x" }, { display_name: "x", is_admin: true }, { display_name: 5 }]) expect(ProfilePatch.safeParse(bad).success).toBe(false);
    expect(ProfilePatch.safeParse({}).success).toBe(false);
    expect(ProfilePatch.safeParse({ display_name: undefined }).success).toBe(false);
    for (const bad of [{ risk_posture: "reckless" }, { default_program: "Squire" }, { timezone: "EST" }, { display_name: "Ada\nB" }]) expect(ProfilePatch.safeParse(bad).success).toBe(false);
    expect(ProfilePatch.parse({ display_name: "  Ada ", risk_posture: "aggressive" })).toEqual({ display_name: "Ada", risk_posture: "aggressive" });
    expect(RISK_POSTURES).toEqual(["conservative", "balanced", "aggressive"]);
  });

  it("applyProfilePatch changes only the fields sent, and an empty display name clears it", () => {
    const cur: ProfileFields = { displayName: "Ada", timezone: "Europe/London", riskPosture: "conservative", defaultProgram: "knight" };
    expect(applyProfilePatch(cur, ProfilePatch.parse({ timezone: "UTC" }))).toEqual({ ...cur, timezone: "UTC" });
    expect(applyProfilePatch(cur, ProfilePatch.parse({ display_name: "" }))).toEqual({ ...cur, displayName: "" });
    expect(applyProfilePatch(DEFAULT_PROFILE_FIELDS, ProfilePatch.parse({ display_name: "Grace", timezone: "Asia/Tokyo", risk_posture: "aggressive", default_program: "squire" }))).toEqual({
      displayName: "Grace",
      timezone: "Asia/Tokyo",
      riskPosture: "aggressive",
      defaultProgram: "squire",
    });
  });
});
