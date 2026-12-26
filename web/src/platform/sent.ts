// Signatures of live trades already sent, kept in this tab until they are booked, so a reload or
// a lost reply never sends the same trade twice. A signature is public; nothing secret is here.

const PREFIX = "cognis.sent.";
const memory = new Map<string, string>();

export const sentTrades = {
  get(ask: string): string | null {
    try {
      return memory.get(ask) ?? window.sessionStorage.getItem(PREFIX + ask);
    } catch {
      return memory.get(ask) ?? null;
    }
  },
  keep(ask: string, signature: string): void {
    memory.set(ask, signature);
    try {
      window.sessionStorage.setItem(PREFIX + ask, signature);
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
