import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixedClock } from "../platform/clock.js";
import { ProfileRepository } from "../repository/profiles.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { jpeg } from "../../test/jpeg.js";
import { ProfilePatch } from "../model/profile.js";
import { ProfileService } from "./profile.js";

const T0 = 1_700_000_000_000;
const U = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let repo: ProfileRepository;
let svc: ProfileService;

beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(T0);
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  repo = new ProfileRepository(db);
  svc = new ProfileService({ repo, clock });
});
afterEach(() => db.close());

const patch = (input: unknown) => ProfilePatch.parse(input);
const Count = z.object({ n: z.number().int() });
const count = async (): Promise<number> => Count.parse(await db.prepare("SELECT COUNT(*) AS n FROM profiles").first()).n;

describe("profile service", () => {
  it("returns the defaults without writing a row before anything is saved", async () => {
    expect(await svc.get(U)).toEqual({ display_name: "", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "UTC", risk_posture: "balanced", default_program: "squire", updated_at: null });
    expect(await repo.get(U)).toBeNull();
    expect(await count()).toBe(0);
  });

  it("saves the first profile with trimmed fields, created_at and updated_at from the clock", async () => {
    const r = await svc.update(U, patch({ display_name: "  Ada  ", timezone: "Europe/London", risk_posture: "aggressive", default_program: "knight-2" }));
    expect(r).toEqual({ ok: true, value: { display_name: "Ada", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "Europe/London", risk_posture: "aggressive", default_program: "knight-2", updated_at: T0 } });
    expect(await repo.get(U)).toEqual({ userId: U, displayName: "Ada", handle: null, bio: "", visibility: "private", pictureAt: null, timezone: "Europe/London", riskPosture: "aggressive", defaultProgram: "knight-2", createdAt: T0, updatedAt: T0 });
    expect(await svc.get(U)).toEqual(r.ok ? r.value : null);
  });

  it("merges a partial save, keeps the other fields and created_at, and advances updated_at", async () => {
    await svc.update(U, patch({ display_name: "Ada", timezone: "Europe/London", risk_posture: "conservative", default_program: "knight" }));
    clock.advance(5_000);
    const r = await svc.update(U, patch({ display_name: "Grace" }));
    expect(r).toEqual({ ok: true, value: { display_name: "Grace", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "Europe/London", risk_posture: "conservative", default_program: "knight", updated_at: T0 + 5_000 } });
    const row = await repo.get(U);
    expect(row).toMatchObject({ createdAt: T0, updatedAt: T0 + 5_000, displayName: "Grace", timezone: "Europe/London", riskPosture: "conservative", defaultProgram: "knight" });
    // An empty display name clears it rather than being treated as missing.
    const cleared = await svc.update(U, patch({ display_name: "" }));
    expect(cleared.ok && cleared.value.display_name).toBe("");
    expect((await repo.get(U))?.displayName).toBe("");
  });

  it("keeps each user's profile separate (MN-PR-1)", async () => {
    await svc.update(U, patch({ display_name: "Ada", default_program: "knight" }));
    expect(await svc.get(OTHER)).toEqual({ display_name: "", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "UTC", risk_posture: "balanced", default_program: "squire", updated_at: null });
    await svc.update(OTHER, patch({ display_name: "Mallory", risk_posture: "aggressive" }));
    expect(await svc.get(U)).toMatchObject({ display_name: "Ada", risk_posture: "balanced", default_program: "knight" });
    expect(await svc.get(OTHER)).toMatchObject({ display_name: "Mallory", risk_posture: "aggressive", default_program: "squire" });
    expect(await count()).toBe(2);
  });

  it("reads back through a fresh service instance (the row is in the database, not memory)", async () => {
    await svc.update(U, patch({ timezone: "Africa/Lagos" }));
    const again = new ProfileService({ repo: new ProfileRepository(db), clock });
    expect(await again.get(U)).toEqual({ display_name: "", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "Africa/Lagos", risk_posture: "balanced", default_program: "squire", updated_at: T0 });
  });

  it("never writes a row for input the strict schema refuses (MN-PR-2)", async () => {
    for (const bad of [{ api_key: "cg_" + "0".repeat(48) }, { seed_phrase: "x" }, { display_name: "Ada", secret: "s" }, {}]) {
      expect(ProfilePatch.safeParse(bad).success).toBe(false);
    }
    expect(await count()).toBe(0);
    expect(await svc.get(U)).toMatchObject({ updated_at: null });
  });

  it("a later save changes the one field it names and no other", async () => {
    const start = { display_name: "Ada", handle: "ada_l", bio: "First.", timezone: "Europe/London", risk_posture: "conservative", default_program: "knight" };
    const next = { display_name: "Grace", handle: "grace_h", bio: "Second.", timezone: "Africa/Lagos", risk_posture: "aggressive", default_program: "squire" };
    let want: Record<string, string> = { ...start };
    await svc.update(U, patch(start));
    for (const [field, value] of Object.entries(next)) {
      want = { ...want, [field]: value };
      expect(await svc.update(U, patch({ [field]: value }))).toMatchObject({ ok: true, value: want });
    }
  });

  it("says what is wrong and what to do: a taken handle, no handle, a refused picture", async () => {
    await svc.update(U, patch({ handle: "ada_l" }));
    expect(await svc.update(OTHER, patch({ handle: "ada_l" }))).toEqual({ ok: false, error: { code: "conflict", message: "The handle ada_l is taken", path: "handle", fix: "choose another" } });
    expect(await svc.setVisibility(OTHER, "public")).toEqual({ ok: false, error: { code: "conflict", message: "a public profile needs a handle", path: "handle", fix: "choose a handle first" } });
    expect(await svc.setVisibility(OTHER, "private")).toMatchObject({ ok: true, value: { visibility: "private" } });
    const refused = async (b: Uint8Array): Promise<unknown> => svc.setPicture(U, Buffer.from(b).toString("base64"));
    const error = { code: "invalid_input", path: "picture", fix: "send a JPEG of at most 512 by 512 pixels and 64 KB" };
    expect(await refused(new Uint8Array([1, 2, 3]))).toEqual({ ok: false, error: { ...error, message: "that is not a JPEG picture" } });
    expect(await refused(jpeg({ width: 513 }))).toEqual({ ok: false, error: { ...error, message: "the picture is over 512 pixels on a side" } });
    expect(await refused(jpeg().subarray(0, 40))).toEqual({ ok: false, error: { ...error, message: "the picture is damaged" } });
    expect(await refused(jpeg({ data: Array.from({ length: 65_536 }, () => 7) }))).toEqual({ ok: false, error: { ...error, message: "the picture is over 64 KB" } });
  });

  it("serves a picture only while the profile is public (MN-PR-1)", async () => {
    await svc.update(U, patch({ handle: "ada_l" }));
    await svc.setPicture(U, Buffer.from(jpeg({ meta: true })).toString("base64"));
    expect(await svc.publicPicture("ada_l")).toBeNull();
    await svc.setVisibility(U, "public");
    expect(await svc.publicPicture("ada_l")).toEqual(jpeg());
    await svc.setVisibility(U, "private");
    expect(await svc.publicPicture("ada_l")).toBeNull();
  });
});
