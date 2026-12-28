import { z } from "zod";
import type { PromoEntry, PromoView } from "../model/promos.js";
import type { Clock } from "../platform/clock.js";

// Promo callouts (SPEC.md "Promo callouts"). Flags and optional date overrides arrive already
// parsed by the wiring; this service only decides which prepared entries are on right now.
// A window with an unparseable date is treated as closed, never open.

export interface PromoConfig {
  readonly id: string;
  readonly enabled: boolean;
  /** ISO 8601 date, or null for the entry's own start. */
  readonly startsAt: string | null;
  /** ISO 8601 date, or null for the entry's own end. */
  readonly endsAt: string | null;
}

export interface PromoServiceDeps {
  readonly clock: Clock;
  readonly entries: readonly PromoEntry[];
  readonly configs: readonly PromoConfig[];
}

export const PromoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/, "an ISO UTC date like 2026-12-25 or 2026-12-25T00:00:00Z");

/** Parses an ISO date (or date-only, read as UTC midnight); null when it is not a date. */
export function parsePromoDate(text: string): number | null {
  if (!PromoDate.safeParse(text).success) return null;
  const ms = Date.parse(text.length === 10 ? `${text}T00:00:00Z` : text);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The prepared catalogue: after stripping entries whose flag is off or whose window is
 * malformed, returns the ones whose window contains `now`, each as its wire view with
 * `active` true. Entries outside their window (or with flag off) are omitted entirely so a
 * disabled callout is never even described to the browser.
 */
export function activePromos(entries: readonly PromoEntry[], configs: readonly PromoConfig[], now: number): PromoView[] {
  // An unusable clock reading is never inside a window: NaN comparisons are all false, so this
  // has to be checked before them (found by the fast-check date generator producing Invalid Date).
  if (!Number.isFinite(now)) return [];
  const out: PromoView[] = [];
  for (const config of configs) {
    if (!config.enabled) continue;
    const entry = entries.find((e) => e.id === config.id);
    if (entry === undefined) continue;
    const startsAt = config.startsAt === null ? entry.startsAt : parsePromoDate(config.startsAt);
    const endsAt = config.endsAt === null ? entry.endsAt : parsePromoDate(config.endsAt);
    if (startsAt === null || endsAt === null || !(startsAt < endsAt)) continue;
    if (now < startsAt || now >= endsAt) continue;
    out.push({
      id: entry.id,
      venue: entry.venue,
      title: entry.title,
      body: entry.body,
      cta: entry.cta,
      url: entry.url,
      disclosure: entry.disclosure,
      starts_at: startsAt,
      ends_at: endsAt,
      active: true,
    });
  }
  return out;
}

export class PromoService {
  constructor(private readonly d: PromoServiceDeps) {}

  list(): PromoView[] {
    return activePromos(this.d.entries, this.d.configs, this.d.clock.now());
  }
}
