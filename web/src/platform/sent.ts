// Signatures of live trades already signed, kept in this tab until they are booked, so a reload or
// a lost reply never sends the same trade twice. A signature is public; nothing secret is here.

const PREFIX = "cognis.sent.";
const memory = new Map<string, string>();
/** A trade is good for about 90 seconds after it is prepared. If Solana shows nothing this long after, it never will. */
const LOST_MS = 5 * 60_000;
const read = (kept: string | null): { signature: string; at: number } | null => {
  const [signature = "", at = "0"] = (kept ?? "").split("|");
  return signature === "" ? null : { signature, at: Number(at) };
};

export const sentTrades = {
  get(ask: string): string | null {
    try {
      return read(memory.get(ask) ?? window.sessionStorage.getItem(PREFIX + ask))?.signature ?? null;
    } catch {
      return read(memory.get(ask) ?? null)?.signature ?? null;
    }
  },
  /** True when a trade was signed so long ago that it can no longer land, and may be signed again. */
  lost(ask: string, now: number): boolean {
    try {
      const kept = read(memory.get(ask) ?? window.sessionStorage.getItem(PREFIX + ask));
      // One kept without its time, by an older version, is never called lost.
      return kept !== null && kept.at > 0 && now - kept.at > LOST_MS;
    } catch {
      return false;
    }
  },
  keep(ask: string, signature: string, now: number): void {
    const text = `${signature}|${String(now)}`;
    memory.set(ask, text);
    try {
      window.sessionStorage.setItem(PREFIX + ask, text);
    } catch {
      // Storage is off: memory is the only copy.
    }
  },
  forget(ask: string): void {
    memory.delete(ask);
    try {
      window.sessionStorage.removeItem(PREFIX + ask);
    } catch {
      // Storage is off: memory was the only copy.
    }
  },
};
