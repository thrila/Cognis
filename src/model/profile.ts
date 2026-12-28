import { z } from "zod";

// Profiles (SPEC.md "Profiles and portfolio"). Preferences only: never credentials or keys.

export const RISK_POSTURES = ["conservative", "balanced", "aggressive"] as const;
export type RiskPosture = (typeof RISK_POSTURES)[number];

export const DISPLAY_NAME_MAX = 60;
export const DEFAULT_TIME_ZONE = "UTC";
export const DEFAULT_PROGRAM = "squire";

export interface ProfileFields {
  readonly displayName: string;
  readonly timezone: string;
  readonly riskPosture: RiskPosture;
  readonly defaultProgram: string;
}

export const DEFAULT_PROFILE_FIELDS: ProfileFields = {
  displayName: "",
  timezone: DEFAULT_TIME_ZONE,
  riskPosture: "balanced",
  defaultProgram: DEFAULT_PROGRAM,
};

let zones: Set<string> | null = null;
const knownZones = (): ReadonlySet<string> => {
  zones ??= new Set([DEFAULT_TIME_ZONE, ...Intl.supportedValuesOf("timeZone")]);
  return zones;
};

/** True for UTC or an IANA zone the runtime lists. Abbreviations and fixed offsets are refused. */
export const isTimeZone = (value: string): boolean => knownZones().has(value);

/** C0 controls, DEL and C1 controls: never part of a display name. */
const hasControl = (v: string): boolean => {
  for (const ch of v) {
    const c = ch.codePointAt(0);
    if (c !== undefined && (c < 0x20 || (c >= 0x7f && c <= 0x9f))) return true;
  }
  return false;
};

export const DisplayName = z
  .string()
  .trim()
  .max(DISPLAY_NAME_MAX, `at most ${String(DISPLAY_NAME_MAX)} characters`)
  .refine((v) => !hasControl(v), "no control characters");
export const TimeZone = z.string().refine(isTimeZone, "an IANA time zone such as Europe/London, or UTC");
export const DefaultProgram = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/, "a lowercase program id, 2 to 32 characters");
export const RiskPostureSchema = z.enum(RISK_POSTURES);

/** Only these four fields are accepted; anything else is refused before it reaches the database. */
export const ProfilePatch = z
  .strictObject({
    display_name: DisplayName.optional(),
    timezone: TimeZone.optional(),
    risk_posture: RiskPostureSchema.optional(),
    default_program: DefaultProgram.optional(),
  })
  .refine((p) => p.display_name !== undefined || p.timezone !== undefined || p.risk_posture !== undefined || p.default_program !== undefined, { message: "send at least one field to change" });
export type ProfilePatch = z.output<typeof ProfilePatch>;

export const applyProfilePatch = (current: ProfileFields, patch: ProfilePatch): ProfileFields => ({
  displayName: patch.display_name ?? current.displayName,
  timezone: patch.timezone ?? current.timezone,
  riskPosture: patch.risk_posture ?? current.riskPosture,
  defaultProgram: patch.default_program ?? current.defaultProgram,
});

/** What a caller sees. `updated_at` is null while the defaults have never been saved. */
export interface ProfileView {
  readonly display_name: string;
  readonly timezone: string;
  readonly risk_posture: RiskPosture;
  readonly default_program: string;
  readonly updated_at: number | null;
}

export const profileView = (fields: ProfileFields, updatedAt: number | null): ProfileView => ({
  display_name: fields.displayName,
  timezone: fields.timezone,
  risk_posture: fields.riskPosture,
  default_program: fields.defaultProgram,
  updated_at: updatedAt,
});
