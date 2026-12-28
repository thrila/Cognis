import { z } from "zod";
import type { Clock } from "../platform/clock.js";
import { ok, type Result } from "../model/errors.js";
import { applyProfilePatch, DEFAULT_PROFILE_FIELDS, ProfilePatch, profileView, type ProfileFields, type ProfileView } from "../model/profile.js";
import type { ProfileRepository, ProfileRow } from "../repository/profiles.js";

// Profiles (SPEC.md "Profiles and portfolio"): one private row of preferences per account.
// Reading before anything was saved returns the defaults; saving merges the fields sent.

export const ProfileWire = z.strictObject({
  display_name: z.string().optional().describe("at most 60 characters, trimmed, no control characters"),
  timezone: z.string().optional().describe('UTC or an IANA zone name, e.g. "Europe/London"'),
  risk_posture: z.enum(["conservative", "balanced", "aggressive"]).optional().describe("descriptive preference only; it changes no guardrails"),
  default_program: z.string().optional().describe('lowercase program id from list_programs, e.g. "squire"'),
});

export interface ProfileDeps {
  readonly repo: ProfileRepository;
  readonly clock: Clock;
}

const fieldsOf = (row: ProfileRow): ProfileFields => ({ displayName: row.displayName, timezone: row.timezone, riskPosture: row.riskPosture, defaultProgram: row.defaultProgram });

export class ProfileService {
  constructor(private readonly d: ProfileDeps) {}

  async get(userId: string): Promise<ProfileView> {
    const row = await this.d.repo.get(userId);
    return row === null ? profileView(DEFAULT_PROFILE_FIELDS, null) : profileView(fieldsOf(row), row.updatedAt);
  }

  async update(userId: string, patch: z.output<typeof ProfilePatch>): Promise<Result<ProfileView>> {
    const row = await this.d.repo.get(userId);
    const now = this.d.clock.now();
    const next = applyProfilePatch(row === null ? DEFAULT_PROFILE_FIELDS : fieldsOf(row), patch);
    const saved: ProfileRow = { userId, ...next, createdAt: row?.createdAt ?? now, updatedAt: now };
    await this.d.repo.save(saved);
    return ok(profileView(next, saved.updatedAt));
  }
}
