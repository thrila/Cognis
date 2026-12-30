// Installing Cognis as an app. Browsers that can offer it say so once, early, so this listens from
// the first script; Safari never says, so an iPhone or iPad is told how instead.

export type InstallOffer = "none" | "ready" | "ios";
interface Prompt extends Event {
  prompt(): Promise<unknown>;
}
const isPrompt = (e: Event): e is Prompt => "prompt" in e && typeof e.prompt === "function";
const KEY = "cognis.install";

let prompt: Prompt | null = null;
let dismissed = false;
const heard = new Set<() => void>();
const tell = (): void => {
  for (const f of heard) f();
};

const installed = (): boolean => window.matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
/** iPadOS calls itself a Mac, but no Mac has a touch screen. */
export const onIos = (agent: string, touches: number): boolean => /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touches > 1);

export const install = {
  listen: (): void => {
    try {
      dismissed = localStorage.getItem(KEY) === "no";
    } catch {
      // Storage off: it may be offered again.
    }
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      if (isPrompt(e)) prompt = e;
      tell();
    });
    window.addEventListener("appinstalled", () => {
      prompt = null;
      tell();
    });
  },
  get: (): InstallOffer => (dismissed || installed() ? "none" : prompt !== null ? "ready" : onIos(navigator.userAgent, navigator.maxTouchPoints) ? "ios" : "none"),
  subscribe: (f: () => void): (() => void) => {
    heard.add(f);
    return () => heard.delete(f);
  },
  /** The browser asks the person itself. A prompt can be used once. */
  ask: async (): Promise<void> => {
    const p = prompt;
    prompt = null;
    await p?.prompt().catch(() => undefined);
    tell();
  },
  dismiss: (): void => {
    dismissed = true;
    try {
      localStorage.setItem(KEY, "no");
    } catch {
      // Storage off: it may be offered again.
    }
    tell();
  },
};
