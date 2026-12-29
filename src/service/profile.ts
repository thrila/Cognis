import { z } from "zod";
import { cleanJpeg, PICTURE_MAX_BYTES, PICTURE_MAX_SIDE, type PictureProblem } from "../core/picture.js";
import type { Clock } from "../platform/clock.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { applyProfilePatch, DEFAULT_PROFILE_FIELDS, ProfilePatch, profileView, type ProfileFields, type ProfileView, type Visibility } from "../model/profile.js";
import type { ProfileRepository, ProfileRow } from "../repository/profiles.js";

// Profiles (SPEC.md "Profiles and portfolio"): one row per account, private until its owner
// makes it public. Reading before anything was saved returns the defaults.

export const ProfileWire = z.strictObject({
  display_name: z.string().optional().describe("at most 60 characters, trimmed, no control characters"),
  handle: z.string().optional().describe("the address of a public page: 3 to 20 lowercase letters, digits or underscores"),
  bio: z.string().optional().describe("one line of at most 160 characters, shown on a public page"),
  timezone: z.string().optional().describe('UTC or an IANA zone name, e.g. "Europe/London"'),
  risk_posture: z.enum(["conservative", "balanced", "aggressive"]).optional().describe("descriptive preference only; it changes no guardrails"),
  default_program: z.string().optional().describe('lowercase program id from list_programs, e.g. "squire"'),
});

/** Base64 is 4 characters for every 3 bytes. */
export const PictureInput = z.strictObject({ picture: z.base64("a JPEG as base64").min(4).max(Math.ceil(PICTURE_MAX_BYTES / 3) * 4, "at most 64 KB") });

const REFUSED: Readonly<Record<PictureProblem, string>> = {
  not_jpeg: "that is not a JPEG picture",
  too_large: `the picture is over ${String(PICTURE_MAX_BYTES / 1_024)} KB`,
  too_wide: `the picture is over ${String(PICTURE_MAX_SIDE)} pixels on a side`,
  broken: "the picture is damaged",
};

export interface ProfileDeps {
  readonly repo: ProfileRepository;
  readonly clock: Clock;
}

const viewOf = (row: ProfileRow | null): ProfileView => (row === null ? profileView(DEFAULT_PROFILE_FIELDS, null) : profileView(row, row.updatedAt, row));

/** The fields a patch names, under the names the row uses. */
const sentIn = (p: z.output<typeof ProfilePatch>): Partial<ProfileFields> => ({
  ...(p.display_name === undefined ? {} : { displayName: p.display_name }),
  ...(p.handle === undefined ? {} : { handle: p.handle }),
  ...(p.bio === undefined ? {} : { bio: p.bio }),
  ...(p.timezone === undefined ? {} : { timezone: p.timezone }),
  ...(p.risk_posture === undefined ? {} : { riskPosture: p.risk_posture }),
  ...(p.default_program === undefined ? {} : { defaultProgram: p.default_program }),
});

const toBytes = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

export class ProfileService {
  constructor(private readonly d: ProfileDeps) {}

  async get(userId: string): Promise<ProfileView> {
    return viewOf(await this.d.repo.get(userId));
  }

  async update(userId: string, patch: z.output<typeof ProfilePatch>): Promise<Result<ProfileView>> {
    const saved = await this.d.repo.save(userId, applyProfilePatch(DEFAULT_PROFILE_FIELDS, patch), sentIn(patch), this.d.clock.now());
    if (saved === "taken") return fail(appError("conflict", `The handle ${patch.handle ?? ""} is taken`, { path: "handle", fix: "choose another" }));
    return ok(await this.get(userId));
  }

  async setVisibility(userId: string, visibility: Visibility): Promise<Result<ProfileView>> {
    const changed = await this.d.repo.setVisibility(userId, visibility, this.d.clock.now());
    // Going private with no row yet changes nothing, and it already is.
    if (!changed && visibility === "public") return fail(appError("conflict", "a public profile needs a handle", { path: "handle", fix: "choose a handle first" }));
    return ok(await this.get(userId));
  }

  async setPicture(userId: string, base64: string): Promise<Result<ProfileView>> {
    const clean = cleanJpeg(toBytes(base64));
    if (!clean.ok) return fail(appError("invalid_input", REFUSED[clean.problem], { path: "picture", fix: "send a JPEG of at most 512 by 512 pixels and 64 KB" }));
    await this.d.repo.putPicture(userId, toBase64(clean.bytes), this.d.clock.now());
    return ok(await this.get(userId));
  }

  async removePicture(userId: string): Promise<ProfileView> {
    await this.d.repo.dropPicture(userId);
    return this.get(userId);
  }

  /** The owner's own picture, as base64. */
  picture = (userId: string): Promise<string | null> => this.d.repo.picture(userId);

  /** The bytes of a public profile's picture, or null: private and missing look the same. */
  async publicPicture(handle: string): Promise<Uint8Array | null> {
    const jpeg = await this.d.repo.publicPicture(handle);
    return jpeg === null ? null : toBytes(jpeg);
  }

  publicRow = (handle: string): Promise<ProfileRow | null> => this.d.repo.getPublic(handle);
}
