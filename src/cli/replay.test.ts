import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { seededRandom } from "../core/random.js";
import { EXAMPLE_STRATEGY } from "../core/strategy.js";
import { syntheticTape } from "../core/synthetic.js";
import { decodeFrame, encodeFrame } from "../core/tape-codec.js";
import { main } from "./replay.js";

const files = (map: Record<string, string>) => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      readFile: (p: string) => {
        const f = map[p];
        if (f === undefined) throw new Error(`no file ${p}`);
        return f;
      },
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
    },
  };
};

const tapeText = (seed: bigint, ticks: number) => syntheticTape(seededRandom(seed), ticks, 3).map(encodeFrame).join("\n");

describe("synthetic tape", () => {
  // Same seed, same tape; every frame survives the storage codec; ticks run 0..n-1.
  it("is deterministic and valid", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), fc.integer({ min: 1, max: 80 }), fc.integer({ min: 1, max: 6 }), (seed, ticks, pools) => {
        const a = syntheticTape(seededRandom(seed), ticks, pools);
        const b = syntheticTape(seededRandom(seed), ticks, pools);
        return (
          a.map(encodeFrame).join() === b.map(encodeFrame).join() &&
          a.every((f, i) => f.tick === i && f.bars.length === Math.min(pools, 4) && decodeFrame(encodeFrame(f)) !== null)
        );
      }),
      { numRuns: 50 },
    );
  });
});

describe("replay CLI", () => {
  const strategy = JSON.stringify(EXAMPLE_STRATEGY);

  it("replays a tape file and gives the same report hash every time", async () => {
    const hashes: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const f = files({ "s.json": strategy, "t.jsonl": tapeText(5n, 400) });
      expect(await main(["--strategy", "s.json", "--tape", "t.jsonl", "--scenario", "liquidity_crunch", "--json"], f.io)).toBe(0);
      hashes.push(f.out.join(""));
    }
    expect(hashes[0]).toBe(hashes[1]);
    expect(hashes[0]).toContain('"reportHash"');
  });

  it("prints a readable report from a synthetic tape", async () => {
    const f = files({ "s.json": strategy, "sc.json": JSON.stringify({ name: "x", shocks: [] }) });
    expect(await main(["--strategy", "s.json", "--synthetic", "9", "--ticks", "300", "--scenario-file", "sc.json", "--explain"], f.io)).toBe(0);
    expect(f.out.some((l) => l.startsWith("stress score "))).toBe(true);
    expect(f.out.some((l) => l.startsWith("report hash "))).toBe(true);
    expect(f.err).toEqual(["note: synthetic tape (random walk), not market data"]);
  });

  it("refuses bad input with a reason and a non-zero code", async () => {
    const run = async (argv: string[], map: Record<string, string> = {}) => {
      const f = files({ "s.json": strategy, ...map });
      return { code: await main(argv, f.io), err: f.err.join("\n") };
    };
    expect((await run([])).code).toBe(2);
    expect((await run(["--strategy", "s.json"])).code).toBe(2);
    expect((await run(["--strategy", "s.json", "--tape", "t", "--synthetic", "1"])).code).toBe(2);
    expect((await run(["--strategy", "s.json", "--synthetic", "x"])).code).toBe(2);
    expect((await run(["--strategy", "s.json", "--synthetic", "1", "--ticks", "5"])).code).toBe(2);
    expect((await run(["--strategy", "s.json", "--synthetic", "1", "--bogus"])).code).toBe(2);
    expect((await run(["--strategy", "s.json", "--synthetic", "1", "--scenario", "storm"])).err).toContain("unknown preset storm");
    expect(await run(["--strategy", "bad.json", "--synthetic", "1"], { "bad.json": "{}" })).toMatchObject({ code: 1 });
    expect((await run(["--strategy", "s.json", "--tape", "t"], { t: "{}\n" })).err).toContain("line 1 is not a valid frame");
    expect((await run(["--strategy", "s.json", "--tape", "t"], { t: "\n" })).err).toContain("no frames");
    expect((await run(["--strategy", "s.json", "--synthetic", "1", "--scenario-file", "x"], { x: '{"name":"x"}' })).code).toBe(1);
  });
});
