import { z } from "zod";

// Profiles (SPEC.md "Profiles and portfolio"): who someone is and what they prefer, never
// credentials or keys. Private until the owner says otherwise.

export const RISK_POSTURES = ["conservative", "balanced", "aggressive"] as const;
export type RiskPosture = (typeof RISK_POSTURES)[number];

export const VISIBILITIES = ["private", "public"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const DISPLAY_NAME_MAX = 60;
export const BIO_MAX = 160;
export const DEFAULT_TIME_ZONE = "UTC";
export const DEFAULT_PROGRAM = "squire";

export interface ProfileFields {
  readonly displayName: string;
  readonly handle: string | null;
  readonly bio: string;
  readonly timezone: string;
  readonly riskPosture: RiskPosture;
  readonly defaultProgram: string;
}

export const DEFAULT_PROFILE_FIELDS: ProfileFields = {
  displayName: "",
  handle: null,
  bio: "",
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

/** C0 and C1 controls, DEL, line breaks and the marks that turn text around: never shown to others. */
const hasControl = (v: string): boolean => {
  if (/[\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(v)) return true;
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
export const Bio = z
  .string()
  .trim()
  .max(BIO_MAX, `at most ${String(BIO_MAX)} characters`)
  .refine((v) => !hasControl(v), "one line, no control characters");
/** Names people could take for Cognis itself, a venue it trades on, or a page of the site. */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set(["admin", "administrator", "api", "app", "about", "cognis", "docs", "garuda", "help", "me", "mod", "moderator", "null", "official", "phoenix", "pumpfun", "root", "security", "settings", "staff", "support", "system", "team", "undefined"]);
export const Handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_]{1,18}[a-z0-9]$/, "3 to 20 letters, digits or underscores, starting and ending with a letter or digit")
  .refine((v) => !RESERVED_HANDLES.has(v), "that handle is reserved");
export const VisibilityInput = z.strictObject({ visibility: z.enum(VISIBILITIES) });
export const TimeZone = z.string().refine(isTimeZone, "an IANA time zone such as Europe/London, or UTC");
export const DefaultProgram = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,31}$/, "a lowercase program id, 2 to 32 characters");
export const RiskPostureSchema = z.enum(RISK_POSTURES);

/** Only these fields are accepted; anything else is refused before it reaches the database. */
export const ProfilePatch = z
  .strictObject({
    display_name: DisplayName.optional(),
    handle: Handle.optional(),
    bio: Bio.optional(),
    timezone: TimeZone.optional(),
    risk_posture: RiskPostureSchema.optional(),
    default_program: DefaultProgram.optional(),
  })
  .refine((p) => p.display_name !== undefined || p.handle !== undefined || p.bio !== undefined || p.timezone !== undefined || p.risk_posture !== undefined || p.default_program !== undefined, { message: "send at least one field to change" });
export type ProfilePatch = z.output<typeof ProfilePatch>;

export const applyProfilePatch = (current: ProfileFields, patch: ProfilePatch): ProfileFields => ({
  displayName: patch.display_name ?? current.displayName,
  handle: patch.handle ?? current.handle,
  bio: patch.bio ?? current.bio,
  timezone: patch.timezone ?? current.timezone,
  riskPosture: patch.risk_posture ?? current.riskPosture,
  defaultProgram: patch.default_program ?? current.defaultProgram,
});

/** What a caller sees. `updated_at` is null while the defaults have never been saved. */
export interface ProfileView {
  readonly display_name: string;
  readonly handle: string | null;
  readonly bio: string;
  readonly visibility: Visibility;
  /** When the picture was last set, or null when there is none. */
  readonly picture_at: number | null;
  readonly timezone: string;
  readonly risk_posture: RiskPosture;
  readonly default_program: string;
  readonly updated_at: number | null;
}

export const profileView = (fields: ProfileFields, updatedAt: number | null, shown: { readonly visibility: Visibility; readonly pictureAt: number | null } = { visibility: "private", pictureAt: null }): ProfileView => ({
  display_name: fields.displayName,
  handle: fields.handle,
  bio: fields.bio,
  visibility: shown.visibility,
  picture_at: shown.pictureAt,
  timezone: fields.timezone,
  risk_posture: fields.riskPosture,
  default_program: fields.defaultProgram,
  updated_at: updatedAt,
});
