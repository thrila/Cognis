// core must stay pure: importing platform is refused (test/lint-gate.test.ts checks this)
import { now } from "../platform/clock.js";
export const t = now();
