import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FinaliseResult } from "./finalise.js";
import { retryFinalise, stopRecording, type PendingFinalise, type StopStore } from "./stop.js";

// Found live on 2026-12-12: D1 ran out of the free plan's daily row writes, the stop's last
// writes threw before the recording was cleared, so the stop failed and the recorder kept
// polling. Recording must end whatever the last writes do.

const D1_FULL = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row write limit.");

const memoryStore = () => {
  const log: string[] = [];
  let pending: PendingFinalise | null = null;
  const store: StopStore = {
    halt: () => {
      log.push("halt");
      return Promise.resolve();
    },
    pending: (p) => {
      log.push("pending");
      pending = p;
      return Promise.resolve();
    },
    cleared: () => {
      log.push("cleared");
      pending = null;
      return Promise.resolve();
    },
  };
  return { store, log, pending: () => pending };
};

const DONE: FinaliseResult = { kind: "done", key: "tapes/t.jsonl", frames: 3 };

describe("stopping a recording", () => {
  it("halts before the last writes, and keeps the tape pending when they fail", async () => {
    const m = memoryStore();
    const out = await stopRecording(
      {
        tapeId: "tape_aaaaaaaaaa",
        stop: () => {
          m.log.push("last writes");
          return Promise.reject(D1_FULL);
        },
      },
      m.store,
    );
    expect(m.log).toEqual(["halt", "last writes", "pending"]);
    expect(out).toEqual({ kind: "pending", pending: { tapeId: "tape_aaaaaaaaaa", attempts: 1, lastError: D1_FULL.message } });
  });

  it("halts and finishes when the last writes work", async () => {
    const m = memoryStore();
    const out = await stopRecording({ tapeId: "tape_aaaaaaaaaa", stop: () => Promise.resolve(DONE) }, m.store);
    expect(m.log).toEqual(["halt"]);
    expect(out).toEqual({ kind: "finalised", result: DONE });
  });

  // However many retries fail, the tape stays pending with a growing count, and the first
  // success clears it.
  it("retries until the database takes writes again", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 6 }), async (failures) => {
        const m = memoryStore();
        let p: PendingFinalise = { tapeId: "tape_aaaaaaaaaa", attempts: 1, lastError: "x" };
        let calls = 0;
        const finalise = () => (calls++ < failures ? Promise.reject(D1_FULL) : Promise.resolve(DONE));
        for (let i = 0; i < failures; i++) {
          expect(await retryFinalise(p, finalise, m.store)).toBeNull();
          const now = m.pending();
          expect(now?.attempts).toBe(i + 2);
          if (now !== null) p = now;
        }
        expect(await retryFinalise(p, finalise, m.store)).toEqual(DONE);
        expect(m.pending()).toBeNull();
      }),
      { numRuns: 30 },
    );
  });
});
