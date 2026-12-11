import type { Clock } from "../platform/clock.js";
import type { RecordingRepository } from "../repository/recording.js";

// The tape finaliser (checklist section 5): writes a finished tape to R2 as one canonical frame
// JSON per line, the format replay reads (service/runs.ts loadFrames), reads it back to check
// it, and only then marks the tape done with the object's key. A crash before the last step
// leaves the tape "recording"; running again writes the same bytes and finishes it. The D1
// rows stay as they were (MN-TR-1).

export interface BlobStore {
  put(key: string, text: string): Promise<void>;
  get(key: string): Promise<string | null>;
}

export type FinaliseResult = { kind: "done"; key: string; frames: number } | { kind: "already_done" } | { kind: "not_found" } | { kind: "mismatch" };

const PAGE = 5_000;

export const tapeKey = (tapeId: string): string => `tapes/${tapeId}.jsonl`;

export async function finaliseTape(repo: Pick<RecordingRepository, "tape" | "frames" | "lastFrame" | "finish">, blobs: BlobStore, clock: Clock, tapeId: string): Promise<FinaliseResult> {
  const tape = await repo.tape(tapeId);
  if (tape === null) return { kind: "not_found" };
  if (tape.status === "done") return { kind: "already_done" };
  // Page by tick up to the last frame: ticks can have holes (no frame before the first
  // anchor), so a short page does not mean the end.
  const last = (await repo.lastFrame(tapeId))?.tick ?? -1;
  const lines: string[] = [];
  for (let from = 0; from <= last; from += PAGE) {
    const page = await repo.frames(tapeId, from, from + PAGE - 1);
    lines.push(...page.map((f) => f.frameJson));
  }
  const text = lines.join("\n");
  const key = tapeKey(tapeId);
  await blobs.put(key, text);
  if ((await blobs.get(key)) !== text) return { kind: "mismatch" };
  await repo.finish(tapeId, clock.now(), key);
  return { kind: "done", key, frames: lines.length };
}
