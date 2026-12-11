import { readFileSync } from "node:fs";
import { main } from "./replay.js";

// Process entry for `npm run replay`. All logic is in replay.ts so tests can drive it.
const code = await main(process.argv.slice(2), {
  readFile: (path) => readFileSync(path, "utf8"),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
});
process.exitCode = code;
