import { parseArgs } from "node:util";
import { runReplay, type RunInput } from "../core/engine.js";
import { seededRandom } from "../core/random.js";
import { buildReport, canonicalJson, explain, pctText, usdc } from "../core/report.js";
import { parseScenario, presetShocks, PRESETS, type Shock } from "../core/scenario.js";
import { parseStrategy } from "../core/strategy.js";
import { syntheticTape } from "../core/synthetic.js";
import { decodeFrame } from "../core/tape-codec.js";
import type { TapeFrame } from "../core/tape.js";
import { Bps } from "../model/units.js";
import { sha256Hex } from "../platform/hash.js";

// cognis replay: run one strategy against one tape from the command line, no server needed.
//   npm run replay -- --strategy s.json [--tape t.jsonl | --synthetic 42] [--scenario rug_storm | --scenario-file x.json] [--explain] [--json]
// A tape file holds one canonical TapeFrame JSON per line, the format finished tapes use in R2.

export interface Io {
  readFile(path: string): string;
  out(line: string): void;
  err(line: string): void;
}

const USAGE = `usage: replay --strategy <file.json> (--tape <file.jsonl> | --synthetic <seed>) [--scenario <preset> | --scenario-file <file.json>] [--ticks N] [--explain] [--json]
presets: ${PRESETS.join(", ")}`;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isPreset = (s: string): s is (typeof PRESETS)[number] => PRESETS.some((p) => p === s);

export async function main(argv: string[], io: Io): Promise<number> {
  let args;
  try {
    args = parseArgs({
      args: argv,
      options: {
        strategy: { type: "string" },
        tape: { type: "string" },
        synthetic: { type: "string" },
        ticks: { type: "string", default: "3600" },
        scenario: { type: "string", default: "calm" },
        "scenario-file": { type: "string" },
        explain: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
      strict: true,
    }).values;
  } catch (e) {
    io.err(e instanceof Error ? e.message : String(e));
    io.err(USAGE);
    return 2;
  }
  if (args.strategy === undefined || (args.tape === undefined) === (args.synthetic === undefined)) {
    io.err(USAGE);
    return 2;
  }

  const strategy = parseStrategy(parseJson(io.readFile(args.strategy)));
  if (!strategy.ok) {
    for (const i of strategy.issues) io.err(`strategy: ${i.message}`);
    return 1;
  }

  let frames: TapeFrame[];
  if (args.tape !== undefined) {
    frames = [];
    const lines = io.readFile(args.tape).split("\n").filter((l) => l.trim().length > 0);
    for (const [n, line] of lines.entries()) {
      const f = decodeFrame(line);
      if (f === null) {
        io.err(`tape: line ${n + 1} is not a valid frame`);
        return 1;
      }
      frames.push(f);
    }
  } else {
    const seed = /^[0-9]{1,20}$/.test(args.synthetic ?? "") ? BigInt(args.synthetic ?? "0") : null;
    const ticks = Number(args.ticks);
    if (seed === null || !Number.isInteger(ticks) || ticks < 10 || ticks > 86_400) {
      io.err("--synthetic needs a decimal seed and --ticks 10..86400");
      return 2;
    }
    frames = syntheticTape(seededRandom(seed), ticks, 4);
    io.err("note: synthetic tape (random walk), not market data");
  }
  if (frames.length === 0) {
    io.err("tape: no frames");
    return 1;
  }

  let shocks: Shock[];
  if (args["scenario-file"] !== undefined) {
    const s = parseScenario(parseJson(io.readFile(args["scenario-file"])));
    if (!s.ok) {
      for (const i of s.issues) io.err(`scenario: ${i.message}`);
      return 1;
    }
    shocks = s.shocks;
  } else if (isPreset(args.scenario)) {
    shocks = presetShocks(args.scenario, frames);
  } else {
    io.err(`unknown preset ${args.scenario}; presets: ${PRESETS.join(", ")}`);
    return 2;
  }

  const settings = { delayTicks: 1, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };
  const input: RunInput = { frames, shocks, strategy: strategy.strategy, settings, startCash: 10_000_000_000n };
  const run = runReplay(input);
  const calm = runReplay({ ...input, shocks: [] });
  const calmPnl = buildReport({ ...input, shocks: [] }, calm, null).netPnl;
  const report = buildReport(input, run, calmPnl);
  const hash = await sha256Hex(canonicalJson(report));

  if (args.json) {
    io.out(canonicalJson({ report, reportHash: hash }));
    return 0;
  }
  io.out(`strategy ${strategy.strategy.name} | ${frames.length} ticks | scenario ${args["scenario-file"] ?? args.scenario}`);
  io.out(`net P&L ${usdc(report.netPnl).text} (${pctText(report.netPnlBps)}), max drawdown ${pctText(report.maxDrawdownBps)}, trades ${report.trades.length}`);
  io.out(`stress score ${report.stressScore}/100`);
  for (const c of report.checks) io.out(`  ${c.passed ? "pass" : "FAIL"} ${c.name}`);
  io.out(`report hash ${hash}`);
  if (args.explain) for (const line of explain(input, run, report, (p) => `${p.slice(0, 4)}…${p.slice(-4)}`)) io.out(`  ${line}`);
  return 0;
}
