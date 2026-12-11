import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// The lint gate is evidence only if it fails on the code it exists to refuse
// (AGENTS.md sections 4 and 10). These run oxlint on fixtures outside src/test.
function lint(file: string): { code: number | null; out: string } {
  const r = spawnSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "--type-aware", "--deny-warnings", "--tsconfig", "lint/fixtures/tsconfig.json", file], {
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("lint gate", () => {
  it("refuses !, as, any, a floating promise, eval, new Function and import()", () => {
    const { code, out } = lint("lint/fixtures/bad.ts");
    expect(code).not.toBe(0);
    expect(out).toContain("house(no-bang)");
    expect(out).toContain("house(no-as)");
    expect(out).toContain("no-explicit-any");
    expect(out).toContain("no-floating-promises");
    expect(out).toContain("no-eval");
    expect(out).toContain("no-new-func");
    expect(out).toContain("house(no-dynamic-import)");
  }, 60_000);

  it("accepts as const and narrowing", () => {
    const { code, out } = lint("lint/fixtures/good.ts");
    expect(out).not.toContain("×");
    expect(code).toBe(0);
  }, 60_000);

  it("refuses imports that cross a layer boundary and allows the rest", () => {
    const core = lint("lint/fixtures/layers/src/core/bad.ts");
    expect(core.code).not.toBe(0);
    expect(core.out).toContain("Layer \"core\" may not import \"platform\"");
    const controller = lint("lint/fixtures/layers/src/controller/bad.ts");
    expect(controller.out).toContain("may not import");
    const service = lint("lint/fixtures/layers/src/service/good.ts");
    expect(service.code).toBe(0);
  }, 60_000);
});
