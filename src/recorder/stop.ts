import type { FinaliseResult } from "./finalise.js";

// Stopping a recording when D1 may refuse writes (down, or out of the free plan's daily row
// writes). Recording ends first, before anything touches D1; only then are the tape's last
// writes tried. If they fail, the tape is left pending and finished by a later retry, and the
// recorder never resumes recording it.

export interface PendingFinalise {
  tapeId: string;
  attempts: number;
  lastError: string;
}

export interface StopStore {
  /** Forgets the recording (no resume after an eviction) and cancels its alarm. */
  halt(): Promise<void>;
  /** Keeps a tape whose last writes failed, and schedules the next try. */
  pending(p: PendingFinalise): Promise<void>;
  /** The tape was finished on a retry. */
  cleared(): Promise<void>;
}

export type StopResult = { kind: "finalised"; result: FinaliseResult } | { kind: "pending"; pending: PendingFinalise };

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export async function stopRecording(session: { tapeId: string; stop(): Promise<FinaliseResult> }, store: StopStore): Promise<StopResult> {
  await store.halt();
  try {
    return { kind: "finalised", result: await session.stop() };
  } catch (e) {
    const pending = { tapeId: session.tapeId, attempts: 1, lastError: errorText(e) };
    await store.pending(pending);
    return { kind: "pending", pending };
  }
}

export async function retryFinalise(pending: PendingFinalise, finalise: (tapeId: string) => Promise<FinaliseResult>, store: StopStore): Promise<FinaliseResult | null> {
  try {
    const out = await finalise(pending.tapeId);
    await store.cleared();
    return out;
  } catch (e) {
    await store.pending({ ...pending, attempts: pending.attempts + 1, lastError: errorText(e) });
    return null;
  }
}
