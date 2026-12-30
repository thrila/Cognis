import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAPER_PDF, SECTIONS } from "./paper.js";
import { NOT_YET, STAGES } from "./roadmap.js";

const html = readFileSync(new URL("../../../design/paper/litepaper.html", import.meta.url), "utf8").replaceAll("&lt;", "<");

describe("the lite paper on the site", () => {
  it("says what the PDF says: every section title, status row and honest limit is in both", () => {
    // The first section has the PDF's cover title in other words.
    for (const s of SECTIONS.slice(1)) expect(html, s.title).toContain(s.title);
    for (const t of NOT_YET) expect(html, t).toContain(t);
    for (const s of STAGES) expect(html, s.gate).toContain(s.gate.replace(/^An outside/, "Outside"));
  });
  it("marks each primitive with the status it has in the PDF", () => {
    const words = { now: "Today", off: "Built, off", next: "Next" } as const;
    const rows = SECTIONS.find((s) => s.id === "system")?.blocks.flatMap((b) => (b.kind === "rows" ? b.rows : [])) ?? [];
    expect(rows).toHaveLength(9);
    for (const [name, , status] of rows) {
      const line = html.split("\n").find((l) => l.includes(`<td>${name}</td>`)) ?? "";
      expect(line, name).toContain(`>${words[status ?? "now"]}</i>`);
    }
  });
  it("links to sections that exist once, and to a PDF that is there", () => {
    const ids = [...SECTIONS, ...STAGES].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(existsSync(new URL(`../../public${PAPER_PDF}`, import.meta.url))).toBe(true);
  });
});
