import type { InboxItem } from "../api/schemas.js";

// Which things in the inbox are news to someone with the app open.

/** At most this many at once: more is a wall, and the inbox has them all. */
export const MOST = 3;

/**
 * What to show and what has now been seen. The first look (`seen` null) shows nothing: those were there before the
 * page was. A thing is news once, and again only when its count goes up.
 */
export function news(seen: ReadonlyMap<string, number> | null, inbox: readonly InboxItem[]): { show: InboxItem[]; seen: Map<string, number> } {
  const next = new Map(seen ?? []);
  const show: InboxItem[] = [];
  for (const n of inbox) {
    if (seen !== null && !n.read && n.count > (seen.get(n.id) ?? 0)) show.push(n);
    next.set(n.id, Math.max(n.count, next.get(n.id) ?? 0));
  }
  return { show: show.sort((a, b) => b.created_at - a.created_at).slice(0, MOST), seen: next };
}

/** Where a notification leads. */
export const leadsTo = (n: InboxItem): string | null =>
  n.links === null ? null : n.links.run !== undefined ? `/app/runs/${n.links.run}` : n.links.market !== undefined ? `/app/markets/${n.links.market}` : null;
