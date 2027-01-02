import { z } from "zod";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { DAY_MS, type CohortRow, type GrowthRepository } from "../repository/growth.js";

// Growth numbers (SPEC.md "Growth numbers"): visits as daily totals, and a funnel read from the
// tables that already hold it. Nothing a visitor sends is kept as it came (MN-GR-3).

/** Different sources one day can hold, "direct" and "other" among them. The rest count as "other". */
export const MOST_SOURCES_A_DAY = 200;
export const LONGEST_PERIOD_MS = 366 * DAY_MS;
const DEFAULT_PERIOD_MS = 30 * DAY_MS;

export const PAGE_GROUPS = ["home", "docs", "paper", "roadmap", "venues", "leaderboard", "tapes", "film", "legal", "profile", "sign-in", "app", "other"] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];
const PAGES: Readonly<Record<string, PageGroup>> = { "/": "home", "/docs": "docs", "/paper": "paper", "/roadmap": "roadmap", "/venues": "venues", "/programs": "venues", "/leaderboard": "leaderboard", "/tapes": "tapes", "/film": "film", "/privacy": "legal", "/terms": "legal", "/app/sign-in": "sign-in" };

/** Which group a path belongs to. The path itself is not kept. */
export function pageGroup(path: string): PageGroup {
  const at = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const known = Object.hasOwn(PAGES, at) ? PAGES[at] : undefined;
  if (known !== undefined) return known;
  if (at === "/app" || at.startsWith("/app/")) return "app";
  return at.startsWith("/u/") ? "profile" : "other";
}

// A host name, or a campaign's one word. The last label needs a letter, so an IP address is not one.
const HOST = /^(?=.{1,40}$)(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)*(?=[a-z0-9_-]*[a-z])[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/;
const Host = z
  .string()
  .max(200)
  .transform((s) => s.trim().toLowerCase().replace(/^www\./, ""))
  .pipe(z.string().regex(HOST));

/** What a sent source is counted as: a checked name, or "other". */
export function sourceOf(sent: unknown): string {
  const host = Host.safeParse(sent);
  return host.success ? host.data : "other";
}

/** What to keep on a new account. Nothing sent is nothing kept; it never fails a sign-in. */
export const firstSource = (sent: unknown): string | null => (sent === undefined || sent === null ? null : sourceOf(sent));

const VisitInput = z.object({
  page: z.string().max(200),
  source: z.unknown(),
  device: z.enum(["phone", "tablet", "desktop"]).or(z.literal("other")).catch("other"),
});

/** STAFF_USERS: comma-separated user ids. Anything that is not one is left out. */
export const staffFrom = (list: string | undefined): ReadonlySet<string> =>
  new Set(
    (list ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => idSchema("usr").safeParse(s).success),
  );

const Time = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ReportQuery = z.object({ from: Time.optional(), to: Time.optional() });

export interface Steps {
  signed_up: number;
  agent: number;
  tested: number;
  validated: number;
  paper: number;
  /** Came back in week 2, of those old enough to have had one. */
  week2: number;
  week2_of: number;
  week2_early: number;
}
export interface GrowthReport {
  from: number;
  to: number;
  funnel: Steps;
  sources: (Steps & { source: string; visits: number })[];
  weeks: (Steps & { week: number })[];
  days: { day: number; visits: number }[];
}

const NONE: Steps = { signed_up: 0, agent: 0, tested: 0, validated: 0, paper: 0, week2: 0, week2_of: 0, week2_early: 0 };
const add = (a: Steps, r: CohortRow): Steps => ({
  signed_up: a.signed_up + r.signedUp,
  agent: a.agent + r.agent,
  tested: a.tested + r.tested,
  validated: a.validated + r.validated,
  paper: a.paper + r.paper,
  week2: a.week2 + r.week2,
  week2_of: a.week2_of + r.week2Of,
  week2_early: a.week2_early + r.signedUp - r.week2Of,
});

export class GrowthService {
  constructor(private readonly d: { growth: GrowthRepository; clock: Clock; staff: ReadonlySet<string> }) {}

  isStaff(userId: string): boolean {
    return this.d.staff.has(userId);
  }

  /** Plus one on a total. Something that is not a visit is not counted. */
  async visit(sent: unknown): Promise<void> {
    const v = VisitInput.safeParse(sent);
    if (!v.success) return;
    const { page, source, device } = v.data;
    const day = Math.floor(this.d.clock.now() / DAY_MS);
    // "direct" and "other" are always kept, so the named ones share what is left.
    await this.d.growth.count(day, pageGroup(page), sourceOf(source), device, MOST_SOURCES_A_DAY - 2);
  }

  async report(userId: string, query: unknown): Promise<Result<GrowthReport>> {
    if (!this.isStaff(userId)) return fail(appError("not_found", "not found"));
    const q = ReportQuery.safeParse(query);
    if (!q.success) return fail(appError("invalid_input", "from and to are times in milliseconds", { path: "from" }));
    const now = this.d.clock.now();
    const to = q.data.to ?? now;
    const from = q.data.from ?? Math.max(0, to - DEFAULT_PERIOD_MS);
    if (from > to || to - from > LONGEST_PERIOD_MS) return fail(appError("invalid_input", "ask for a period of up to 366 days, from before to", { path: "from" }));

    const fromDay = Math.floor(from / DAY_MS);
    const toDay = Math.floor(to / DAY_MS);
    const [cohort, visits] = await Promise.all([this.d.growth.cohort(from, to, now), this.d.growth.visits(fromDay, toDay)]);

    let funnel = NONE;
    const sources = new Map<string, Steps & { source: string; visits: number }>();
    const weeks = new Map<number, Steps & { week: number }>();
    const days = new Map<number, number>();
    for (let day = fromDay; day <= toDay; day += 1) days.set(day, 0);
    const of = (source: string) => sources.get(source) ?? { ...NONE, source, visits: 0 };
    for (const r of cohort) {
      funnel = add(funnel, r);
      const source = of(r.source ?? "unknown");
      sources.set(source.source, { ...source, ...add(source, r) });
      const week = r.week * DAY_MS;
      weeks.set(week, { ...add(weeks.get(week) ?? NONE, r), week });
    }
    for (const v of visits) {
      const source = of(v.source);
      sources.set(v.source, { ...source, visits: source.visits + v.count });
      days.set(v.day, (days.get(v.day) ?? 0) + v.count);
    }
    return ok({
      from,
      to,
      funnel,
      sources: [...sources.values()].sort((a, b) => b.signed_up - a.signed_up || b.visits - a.visits || a.source.localeCompare(b.source)),
      weeks: [...weeks.values()].sort((a, b) => a.week - b.week),
      days: [...days].map(([day, count]) => ({ day: day * DAY_MS, visits: count })),
    });
  }
}
