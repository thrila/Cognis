import { z } from "zod";

// Promo callouts (SPEC.md "Promo callouts"). A callout is data: it is only shown when its
// server flag is on and the clock is inside its window. Off by default.

export interface PromoEntry {
  readonly id: string;
  readonly venue: string;
  readonly title: string;
  readonly body: string;
  readonly cta: string;
  readonly url: string;
  readonly disclosure: string | null;
  /** UTC ms. */
  readonly startsAt: number;
  readonly endsAt: number;
}

/** `active` is worked out on the server from the injected clock. */
export const PromoView = z.object({
  id: z.string(),
  venue: z.string(),
  title: z.string(),
  body: z.string(),
  cta: z.string(),
  url: z.url({ protocol: /^https$/ }),
  disclosure: z.string().nullable(),
  starts_at: z.number(),
  ends_at: z.number(),
  active: z.boolean(),
});
export type PromoView = z.infer<typeof PromoView>;

/** The prepared Garuda Christmas callout. Copy names no discount or deadline beyond its window. */
export function garudaXmasPromo(): PromoEntry {
  return {
    id: "garuda-xmas-2026",
    venue: "garuda",
    title: "Garuda Christmas sale",
    body: "Garuda's Christmas sale is on. See the venue for the current offer and its end date.",
    cta: "See the offer",
    url: "https://garuda.markets",
    disclosure: null,
    startsAt: Date.parse("2026-12-01T00:00:00Z"),
    endsAt: Date.parse("2027-01-01T00:00:00Z"),
  };
}
