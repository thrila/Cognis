import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readReply } from "./client.js";

const Data = z.object({ n: z.number() });
/** What Cloudflare sent for a worker over its limits, 2026-12-29. */
const CLOUDFLARE = { type: "https://developers.cloudflare.com/", title: "Error 1102: Worker exceeded resource limits", status: 503, cloudflare_error: true };
const codeOf = (status: number, json: unknown): string | null => {
  const r = readReply(status, json, Data);
  return r.ok ? null : r.error.code;
};

describe("reading a reply", () => {
  it("says the server is busy when the host answered for it", () => {
    expect(readReply(503, CLOUDFLARE, Data)).toEqual({ ok: false, error: { code: "unavailable", message: "Cognis is busy right now.", fix: "Wait a minute and try again." } });
    expect([codeOf(500, { ok: false, error: 1 }), codeOf(200, { ok: false, error: 1 }), codeOf(200, CLOUDFLARE), codeOf(200, { ok: true, data: {} })]).toEqual(["unavailable", "bad_reply", "bad_reply", "bad_reply"]);
  });
  it("keeps Cognis's own words, whatever the status", () => {
    const error = { code: "internal", message: "the feed did not answer", fix: "try again" };
    expect([200, 404, 500, 503].map((s) => readReply(s, { ok: false, error }, Data))).toEqual(Array.from({ length: 4 }, () => ({ ok: false, error })));
    expect(readReply(200, { ok: true, data: { n: 1 } }, Data)).toEqual({ ok: true, data: { n: 1 } });
  });
  // Invariant: a reply not in Cognis's shape is a wait at 5xx and a mismatch below it, never data.
  it("sorts any other JSON by its status alone", () => {
    fc.assert(
      fc.property(fc.integer({ min: 200, max: 599 }), fc.jsonValue().filter((v) => typeof v !== "object" || v === null || !("ok" in v)), (status, json) => {
        expect(codeOf(status, json)).toBe(status >= 500 ? "unavailable" : "bad_reply");
      }),
      { examples: [[499, {}], [500, {}]] },
    );
  });
});
