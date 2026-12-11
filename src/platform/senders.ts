// Outbound notification channels. Each send carries the notification id so receivers can
// de-duplicate (MN-NT-2), and is cut off at the deadline the worker gives it, which is
// earlier than its lease ends (spec/tla/Outbox.tla).

export interface OutboundMessage {
  /** The notification id; receivers de-duplicate on it. */
  id: string;
  severity: string;
  title: string;
  body: string;
  label: string | null;
  links: unknown;
  created_at: number;
  count: number;
}

export interface Sender {
  /** Resolves once the receiver accepted the message; rejects on any failure or at the deadline. */
  send(target: { target: string; secret: string | null }, message: OutboundMessage, deadline: number): Promise<void>;
}

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 of the exact body bytes, hex. */
export async function signWebhook(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
}

const signalUntil = (deadline: number, now: () => number): AbortSignal => AbortSignal.timeout(Math.max(1, deadline - now()));

/**
 * Webhook: a JSON POST signed with the channel's secret. There is no unsigned path: without a
 * secret the send is refused before any request (MN-NT-5).
 */
export const newWebhookSender = (fetchFn: FetchFn, now: () => number): Sender => ({
  send: async (t, message, deadline) => {
    if (t.secret === null || t.secret === "") throw new Error("webhook has no signing secret; refusing to send unsigned");
    const body = JSON.stringify({ type: "cognis.notification", notification: message });
    const signature = await signWebhook(t.secret, body);
    const res = await fetchFn(t.target, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Cognis-Signature": `sha256=${signature}`, "X-Cognis-Notification-Id": message.id },
      body,
      signal: signalUntil(deadline, now),
    });
    if (!res.ok) throw new Error(`webhook answered ${res.status}`);
  },
});

/** Telegram: plain text through the bot API (no parse_mode, so nothing in it is markup). */
export const newTelegramSender = (botToken: string, fetchFn: FetchFn, now: () => number): Sender => ({
  send: async (t, message, deadline) => {
    const count = message.count > 1 ? ` (x${message.count})` : "";
    const text = [`${message.severity.toUpperCase()}: ${message.title}${count}`, message.body, message.label ?? "", `id ${message.id}`].filter((l) => l !== "").join("\n");
    const res = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: t.target, text, disable_web_page_preview: true }),
      signal: signalUntil(deadline, now),
    });
    if (!res.ok) throw new Error(`telegram answered ${res.status}`);
  },
});
