// Notification admission for one API key (SPEC.md "Notifications and watches"). Pure: the
// KeyLimits Durable Object runs it, so every decision for a key is serialised there and the
// limits hold under concurrent calls (MN-NT-3).
// - at most 20 new notifications an hour, and at most 5 urgent ones, over a sliding hour;
// - the same dedupe_key within 30 minutes of the first merges into it and costs nothing;
// - a refused call is dropped: nothing is stored and the caller gets the limit it hit.

export const SEVERITIES = ["info", "notable", "urgent"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const HOUR_MS = 3_600_000;
export const HOURLY_LIMIT = 20;
export const URGENT_HOURLY_LIMIT = 5;
export const DEDUPE_WINDOW_MS = 30 * 60_000;

export interface NotifyState {
  /** New notifications admitted in the last hour. */
  sent: { at: number; urgent: boolean }[];
  /** dedupe_key -> the first notification's id, until its window closes. */
  dedupe: Record<string, { id: string; until: number }>;
}

export const emptyNotify = (): NotifyState => ({ sent: [], dedupe: {} });

export interface AdmitInput {
  id: string;
  dedupeKey: string | null;
  urgent: boolean;
  now: number;
}

export type AdmitOutcome =
  | { kind: "new"; id: string }
  | { kind: "merged"; id: string }
  | { kind: "rate_limit"; limit: "hourly" | "urgent_hourly"; retryAt: number };

const live = (s: NotifyState, now: number): NotifyState => ({
  sent: s.sent.filter((x) => x.at > now - HOUR_MS),
  dedupe: Object.fromEntries(Object.entries(s.dedupe).filter(([, d]) => d.until > now)),
});

/** When the oldest of the counted sends leaves the hour. */
const retryAt = (sent: readonly { at: number }[]): number => Math.min(...sent.map((x) => x.at)) + HOUR_MS;

export function admit(prev: NotifyState, r: AdmitInput): { state: NotifyState; outcome: AdmitOutcome } {
  const s = live(prev, r.now);
  const earlier = r.dedupeKey === null || !Object.hasOwn(s.dedupe, r.dedupeKey) ? undefined : s.dedupe[r.dedupeKey];
  if (earlier !== undefined) return { state: s, outcome: { kind: "merged", id: earlier.id } };
  if (s.sent.length >= HOURLY_LIMIT) return { state: s, outcome: { kind: "rate_limit", limit: "hourly", retryAt: retryAt(s.sent) } };
  const urgent = s.sent.filter((x) => x.urgent);
  if (r.urgent && urgent.length >= URGENT_HOURLY_LIMIT) return { state: s, outcome: { kind: "rate_limit", limit: "urgent_hourly", retryAt: retryAt(urgent) } };
  const dedupe = r.dedupeKey === null ? s.dedupe : { ...s.dedupe, [r.dedupeKey]: { id: r.id, until: r.now + DEDUPE_WINDOW_MS } };
  return { state: { sent: [...s.sent, { at: r.now, urgent: r.urgent }], dedupe }, outcome: { kind: "new", id: r.id } };
}

// MN-NT-4: agent text may only link to Cognis. Anything that a chat client would turn into a
// link (a URL, "www.", or a bare domain) must name Cognis's own host.
const LINKISH = /\b(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(?::[0-9]{1,5})?(?:\/\S*)?/gi;

export function foreignLinks(text: string, ownHost: string): string[] {
  const own = ownHost.toLowerCase();
  const out: string[] = [];
  for (const m of text.matchAll(LINKISH)) {
    const host = (m[1] ?? "").toLowerCase();
    if (host !== own && !host.endsWith(`.${own}`)) out.push(m[0]);
  }
  return out;
}
