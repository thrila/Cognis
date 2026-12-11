import { describe, expect, it } from "vitest";
import { Bps } from "../model/units.js";
import { runReplay, type RunInput } from "./engine.js";
import { seededRandom } from "./random.js";
import { buildReport, canonicalJson } from "./report.js";
import { presetShocks } from "./scenario.js";
import { EXAMPLE_STRATEGY, parseStrategy } from "./strategy.js";
import { syntheticTape } from "./synthetic.js";

// Golden report hashes. A change that moves any of these changes what a stored run replays
// to, which would break get_report's hash check (MN-RU-1) for every run already stored. Update
// them only on purpose, with a note in RELIABILITY-LOG.md.

const sha256 = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

const parsed = parseStrategy({ ...EXAMPLE_STRATEGY, entry: { any: [{ metric: "liquidity_usd", op: ">", value: 0 }] } });
if (!parsed.ok) throw new Error("example strategy must parse");

const golden = async (preset: "calm" | "rug_storm" | "liquidity_crunch" | "bad_data_day", seed: bigint): Promise<string> => {
  const frames = syntheticTape(seededRandom(seed), 400, 4);
  const input: RunInput = {
    frames,
    shocks: presetShocks(preset, frames),
    strategy: parsed.strategy,
    settings: { delayTicks: 1, decayBps: Bps.parse(5_000), priorityFeeLamports: 10_000n, sandwich: null },
    startCash: 10_000_000_000n,
  };
  const run = runReplay(input);
  const calm = runReplay({ ...input, shocks: [] });
  return sha256(canonicalJson(buildReport(input, run, buildReport({ ...input, shocks: [] }, calm, null).netPnl)));
};

describe("golden report hashes (MN-RU-1)", () => {
  it("replays fixed inputs to the same report hashes", async () => {
    expect({
      calm: await golden("calm", 1n),
      rug_storm: await golden("rug_storm", 2n),
      liquidity_crunch: await golden("liquidity_crunch", 3n),
      bad_data_day: await golden("bad_data_day", 4n),
    }).toMatchInlineSnapshot(`
      {
        "bad_data_day": "6603ea243edd920e64db13325bb132c47065b2734289dfa0d8991abf5d7b55a1",
        "calm": "0e2b7633b5873969500b0e84b2e1ea806caa8fe95c7ab07a7da0b3b70b4d621f",
        "liquidity_crunch": "d92166bdb45514c5a72d8fd4ab4003c364e54bdec379b15870f45e29198f08f0",
        "rug_storm": "ecb6243b50b51f77f3dfbcc642f557857d47e9bc78d74840d7ab6698d1d6dc23",
      }
    `);
  });
});
