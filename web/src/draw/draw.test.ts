import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tallOf } from "../components/landscape.js";
import { DRAWN } from "../components/ui/TokenLogo.js";
import { WEB3_TOKENS } from "../components/ui/token-icons.js";
import { MAP_OWN, MAP_RETURNS, MAP_STOPS, MAP_TAKES } from "../data/map-run.js";
import { gridOf, ridgesOf } from "../domain/terrain.js";
import { draw, DRAWN_PAGES } from "./pages.js";

const src = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
describe("the drawn pages", () => {
  // MN-WEB-1, MN-WEB-8: whole pages in reading order, with nothing left for a script to put in place, and nobody signed in.
  it("are whole before any script runs, and drawn signed out", async () => {
    for (const { path } of DRAWN_PAGES) {
      const html = await draw(path);
      expect(html.match(/<h1/g), path).toHaveLength(1);
      expect(html, path).not.toMatch(/<template|<script|class="boot"/);
      expect(html, path).toContain("Sign in");
      expect(html, path).not.toContain("Open the app");
    }
  });
  it("know every public page's own script", () => {
    const routes = src("pages/routes.tsx");
    for (const { path, script } of DRAWN_PAGES) {
      if (path.startsWith("/app/")) {
        expect(src("Workspace.tsx")).toContain(`import("./${script.replace(/^src\//, "").replace(/\.tsx$/, "")}.js")`);
        continue;
      }
      expect(routes).toContain(`'${path}': () =>`);
      expect(routes).toContain(`import('@/${script.replace(/^src\//, "").replace(/\.tsx$/, "")}')`);
    }
  });
  it("keep the hero's room before its landscape is drawn", () => {
    const own = (stop: number, take: number): boolean => stop === MAP_OWN.stop && take === MAP_OWN.take;
    const grid = gridOf(MAP_STOPS.flatMap((down, r) => MAP_TAKES.map((along, c) => ({ down, along, value: MAP_RETURNS[r]?.[c] ?? 0, trades: 0, own: own(down, along) }))), []);
    // The width never changes the height, so one number in the CSS serves every wide screen.
    for (const w of [900, 1280, 2560]) expect(src("styles/stage.css")).toContain(`--land-h: ${String(tallOf(ridgesOf(grid, w, 620), 620))}px;`);
  });
});

describe("token marks", () => {
  it("are drawn for exactly the symbols that ask for one", () => {
    expect([...DRAWN].sort()).toEqual(Object.keys(WEB3_TOKENS).sort());
  });
});
