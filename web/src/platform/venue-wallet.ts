import { z } from "zod";

// The Solana wallet picked for Pump.fun, kept in this tab: its name and its public address. No key
// and no permission is here; every trade still asks the wallet.

const NAME = "cognis.pumpfun.wallet";
const Kept = z.object({ name: z.string().min(1), address: z.string().min(32).max(44) });
export type VenueWallet = z.output<typeof Kept>;

function read(): VenueWallet | null {
  try {
    const kept = Kept.safeParse(JSON.parse(window.sessionStorage.getItem(NAME) ?? "null"));
    return kept.success ? kept.data : null;
  } catch {
    return null;
  }
}
let current: VenueWallet | null | undefined;
const heard = new Set<() => void>();

export const venueWallet = {
  get: (): VenueWallet | null => (current === undefined ? (current = read()) : current),
  set(w: VenueWallet | null): void {
    current = w;
    try {
      if (w === null) window.sessionStorage.removeItem(NAME);
      else window.sessionStorage.setItem(NAME, JSON.stringify(w));
    } catch {
      // Storage is off: it lasts until the page is reloaded.
    }
    for (const f of heard) f();
  },
  subscribe: (f: () => void): (() => void) => {
    heard.add(f);
    return () => heard.delete(f);
  },
};
