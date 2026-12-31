import { z } from "zod";

// Short readable ids (SPEC.md Agent API: "Ids are short readable strings"). Built from the
// injected Random so runs stay reproducible; never from Math.random.

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const ID_BODY_LENGTH = 10;

export interface IdSource {
  int(min: number, max: number): number;
}

export const ID_PREFIXES = ["usr", "key", "tape", "scn", "strat", "run", "study", "fnd", "ntf", "watch", "play", "proof", "test", "dep", "ord", "conn", "list", "hunt", "ask", "alert", "copy", "hedge"] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

export const newId = (prefix: IdPrefix, random: IdSource): string => {
  let body = "";
  for (let i = 0; i < ID_BODY_LENGTH; i++) body += ALPHABET.charAt(random.int(0, ALPHABET.length - 1));
  return `${prefix}_${body}`;
};

const bodyPattern = `[${ALPHABET}]{${ID_BODY_LENGTH}}`;
export const idSchema = (prefix: IdPrefix) => z.string().regex(new RegExp(`^${prefix}_${bodyPattern}$`), `expected a ${prefix}_ id`);

// "strat_x@3": an id plus a positive version.
export const Version = z.number().int().min(1).max(1_000_000);
export const versionedRef = (prefix: IdPrefix) => {
  const pattern = new RegExp(`^(${prefix}_${bodyPattern})(?:@([1-9][0-9]{0,5}))?$`);
  return z.string().transform((text, ctx) => {
    const m = pattern.exec(text);
    const id = m?.[1];
    if (m === null || id === undefined) {
      ctx.addIssue({ code: "custom", message: `expected ${prefix}_<id> or ${prefix}_<id>@<version>` });
      return z.NEVER;
    }
    const v = m[2];
    return { id, version: v === undefined ? null : Number(v) };
  });
};
