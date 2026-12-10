// Must pass every rule in .oxlintrc.json. test/lint-gate.test.ts checks this.
export const modes = ["replay", "live"] as const;
export function len(s: string | undefined): number { return s === undefined ? 0 : s.length; }
