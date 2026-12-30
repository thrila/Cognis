import { z } from "zod";

// Notifications from outside the page, on this device. The server gets the address the browser was
// given and its two keys; nothing else about the device but a name to tell it apart by.

export type PushHere = "unsupported" | "blocked" | "off" | "on";
const Address = z.object({ endpoint: z.url(), keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }) });
export interface Device {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly label: string;
}

const able = (): boolean => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** "Chrome on Mac": enough to know which device a row is. */
export function deviceName(agent: string): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\/|FxiOS/.test(agent) ? "Firefox" : /Chrome\/|CriOS/.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const on = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android" : /Mac OS X|Macintosh/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux|CrOS/.test(agent) ? "Linux" : "";
  return on === "" ? browser : `${browser} on ${on}`;
}
/** A key pair's public half, as a browser takes it. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

const subscription = async (): Promise<PushSubscription | null> => {
  if (!able()) return null;
  try {
    return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
};
const read = (s: PushSubscription): Device | null => {
  const r = Address.safeParse(s.toJSON());
  return r.success ? { endpoint: r.data.endpoint, ...r.data.keys, label: deviceName(navigator.userAgent) } : null;
};

export const push = {
  async state(): Promise<PushHere> {
    if (!able() || (await navigator.serviceWorker.getRegistration()) === undefined) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    return (await subscription()) === null ? "off" : "on";
  },
  async current(): Promise<Device | null> {
    const s = await subscription();
    return s === null ? null : read(s);
  },
  /** Asks the person, then the browser's push service. */
  async on(key: string): Promise<{ ok: true; device: Device } | { ok: false; message: string }> {
    if (!able()) return { ok: false, message: "This browser cannot show notifications here." };
    if ((await Notification.requestPermission()) !== "granted") return { ok: false, message: "Notifications are blocked for Cognis. Allow them in the browser's settings for this site." };
    try {
      const reg = await navigator.serviceWorker.ready;
      // One made for another key pair would never be heard from again.
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      const device = read(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      return device === null ? { ok: false, message: "The browser gave no address to send to." } : { ok: true, device };
    } catch {
      return { ok: false, message: "The browser could not turn notifications on. Try again, or use Telegram." };
    }
  },
  async off(): Promise<void> {
    await (await subscription())?.unsubscribe().catch(() => false);
  },
};
