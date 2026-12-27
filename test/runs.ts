import process from "node:process";

// How many times a property is tried. Mutation testing repeats the tests hundreds of times, so it
// asks for a share of the runs (FAST_RUNS=10 is a tenth); every other run does all of them.
const share = Number(process.env["FAST_RUNS"] ?? "1");
export const runs = (n: number): number => Math.max(1, Math.ceil(n / (Number.isFinite(share) && share >= 1 ? share : 1)));
