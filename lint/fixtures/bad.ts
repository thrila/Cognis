// Each line below must be refused by .oxlintrc.json. test/lint-gate.test.ts checks this.
declare const maybe: string | undefined;
export const bang = maybe!.length;
declare const raw: unknown;
export const cast = raw as { id: string };
export const loose: any = 1;
async function work(): Promise<void> {}
export function fire(): void { work(); }
