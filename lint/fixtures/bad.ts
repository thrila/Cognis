// Each line below must be refused by .oxlintrc.json. test/lint-gate.test.ts checks this.
declare const maybe: string | undefined;
export const bang = maybe!.length;
declare const raw: unknown;
export const cast = raw as { id: string };
export const loose: any = 1;
async function work(): Promise<void> {}
export function fire(): void { work(); }
export const evil = eval("1 + 1");
export const made = new Function("return 1");
export async function load(name: string): Promise<unknown> { return import(name); }
