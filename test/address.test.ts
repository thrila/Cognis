import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const Config = z.object({
  vars: z.object({ PUBLIC_HOST: z.string() }),
  routes: z.array(z.object({ pattern: z.string(), custom_domain: z.literal(true) })),
});
// The file's comments all start their line.
const config = Config.parse(JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, "")));
const read = (path: string): string => readFileSync(path, "utf8");

describe("the site's address (SPEC.md Address)", () => {
  // MN-AD-1: the old address is never dropped while agents, the Telegram webhook and posted links use it.
  it("serves the new address and the old one", () => {
    expect(config.routes.map((r) => r.pattern)).toEqual(["cognislabs.xyz", "cognis.thrila.dev"]);
  });

  // MN-AD-2: every page, guide and notification names one address: the first one served.
  it("names one address everywhere", () => {
    const main = config.routes[0]?.pattern ?? "";
    expect(config.vars.PUBLIC_HOST).toBe(main);
    expect(read("web/src/platform/site.ts")).toContain(`"https://${main}"`);
    expect(read("web/index.html")).toContain(`<link rel="canonical" href="https://${main}/" />`);
    expect(read("web/public/robots.txt")).toContain(`Sitemap: https://${main}/sitemap.xml`);
    for (const file of ["web/index.html", "README.md", "docs/AGENT-GUIDE.md", "plugins/cognis/skills/cognis/SKILL.md"]) {
      expect(read(file), file).toContain(`https://${main}`);
      expect(read(file), file).not.toContain("cognis.thrila.dev");
    }
  });
});
