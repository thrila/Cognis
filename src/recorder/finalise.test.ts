import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { fixedClock } from "../platform/clock.js";
import { newRecordingRepository, type RecordingRepository } from "../repository/recording.js";
import { finaliseTape, tapeKey, type BlobStore } from "./finalise.js";

const TAPE = "tape_aaaaaaaaaa";
let db: TestDb;
let repo: RecordingRepository;
const memoryBlobs = (): BlobStore & { objects: Map<string, string> } => {
  const objects = new Map<string, string>();
  return { objects, put: (k, t) => Promise.resolve(void objects.set(k, t)), get: (k) => Promise.resolve(objects.get(k) ?? null) };
};

beforeEach(async () => {
  db = sqliteDb();
  repo = newRecordingRepository(db);
  await repo.start({ id: TAPE, name: "t", poolAddresses: [], tickSeconds: 1, startedAt: 0, endedAt: null, status: "recording", r2Key: null });
});
afterEach(() => db.close());

describe("tape finaliser", () => {
  it("writes every frame in tick order, holes included, then marks the tape done", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(fc.integer({ min: 0, max: 12_000 }), { minLength: 1, maxLength: 60 }), async (ticks) => {
        await db.batch([db.prepare("DELETE FROM tape_frames"), db.prepare("UPDATE tapes SET status = 'recording', r2_key = NULL, ended_at = NULL")]);
        for (const t of ticks) await repo.appendSecond(TAPE, [], { tick: t, ts: t, frameJson: `frame ${t}` });
        const blobs = memoryBlobs();
        const r = await finaliseTape(repo, blobs, fixedClock(99), TAPE);
        const sorted = [...ticks].sort((a, b) => a - b);
        expect(r).toEqual({ kind: "done", key: tapeKey(TAPE), frames: ticks.length });
        expect(blobs.objects.get(tapeKey(TAPE))).toBe(sorted.map((t) => `frame ${t}`).join("\n"));
        const tape = await repo.tape(TAPE);
        expect([tape?.status, tape?.r2Key, tape?.endedAt]).toEqual(["done", tapeKey(TAPE), 99]);
        expect(await finaliseTape(repo, blobs, fixedClock(100), TAPE)).toEqual({ kind: "already_done" });
      }),
      { numRuns: 60 },
    );
  });

  it("leaves the tape recording if the stored object does not read back the same", async () => {
    await repo.appendSecond(TAPE, [], { tick: 0, ts: 0, frameJson: "f" });
    const broken: BlobStore = { put: () => Promise.resolve(), get: () => Promise.resolve("other") };
    expect(await finaliseTape(repo, broken, fixedClock(1), TAPE)).toEqual({ kind: "mismatch" });
    expect((await repo.tape(TAPE))?.status).toBe("recording");
    expect(await finaliseTape(repo, memoryBlobs(), fixedClock(1), "tape_zzzzzzzzzz")).toEqual({ kind: "not_found" });
  });
});
