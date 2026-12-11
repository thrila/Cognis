// a service may use platform adapters (test/lint-gate.test.ts checks this passes)
import { now } from "../platform/clock.js";
export const later = now() + 1;
