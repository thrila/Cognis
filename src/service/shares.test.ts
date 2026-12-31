import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { appError, fail, ok } from "../model/errors.js";
import type { PublicBook, PublicProfile } from "./people.js";
import { ShareService, type Entry, type ShareDeps } from "./shares.js";

const book = (b: Partial<PublicBook> = {}): PublicBook => ({ count: 0, running: 0, starting: "0", pnl: "0", runs: [], curve: [], ...b });
const ada: PublicProfile = { handle: "ada_l", display_name: "Ada <Lovelace> & Co", bio: "Dips & \"breaks\"", picture_at: null, since: "2026-12", usd: book({ count: 3, running: 1, pnl: "-51.16", curve: [[1, "0"], [2, "12.5"], [3, "-51.16"]] }), sol: book(), note: "" };
const entry = (title: string, score: number): Entry => ({ title, symbol: "SOL", score, test: { trades: 40 } });

function service(over: Partial<ShareDeps> = {}): ShareService {
  return new ShareService(
    {
      person: (h) => Promise.resolve(h === "ada_l" ? ok(ada) : fail(appError("not_found", "there is no public profile here"))),
      face: () => Promise.resolve(null),
      board: () => Promise.resolve([]),
      markets: () => Promise.resolve([{ symbol: "BTC", name: "Bitcoin" }, { symbol: "MON", name: "Monad" }]),
      prices: () => Promise.resolve(new Map([["BTC", { usd: 50752, change24hPct: -1.234 }], ["MON", { usd: 0.0083971, change24hPct: null }]])),
      closes: () => Promise.resolve([1, 2, 3]),
      ...over,
    },
    "LOGO",
  );
}
const words = async (path: string, over: Partial<ShareDeps> = {}): Promise<string[]> => [...((await service(over).of(path))?.svg ?? "").matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");

describe("the picture of a shared link", () => {
  it("shows a public profile's paper result, never kept", async () => {
    const share = await service().of("/u/ADA_L");
    expect(share?.keep).toBe(0);
    expect(await words("/u/ada_l")).toEqual(["@ada_l", "Ada &lt;Lovelace&gt; &amp; Co", "−$51.16", "on paper", "Simulated. 3 runs, 1 running now.", "cognislabs.xyz"]);
    expect(share?.svg).toContain("#ff6156");
  });
  it("shows SOL when that is all there is, the words when nothing has run, and the handle for a name we cannot draw", async () => {
    const person = (p: Partial<PublicProfile>): Partial<ShareDeps> => ({ person: () => Promise.resolve(ok({ ...ada, ...p })) });
    expect(await words("/u/ada_l", person({ display_name: "愛", usd: book(), sol: book({ count: 1, pnl: "0.1246" }) }))).toEqual(["@ada_l", "@ada_l", "+0.1246 SOL", "on paper", "Simulated. 1 run, 0 running now.", "cognislabs.xyz"]);
    expect(await words("/u/ada_l", person({ display_name: "Ada", usd: book() }))).toEqual(["@ada_l", "Ada", "Dips &amp; &quot;breaks&quot;", "cognislabs.xyz"]);
  });
  // MN-SH-1: an address that is not a public page never gets a picture of its own.
  it("has nothing for any other address, whatever is asked", async () => {
    for (const p of ["/u/nobody", "/u/x", "/u/ada_l/more", "/app/desk", "/app/desk/dep_1", "/app/playbooks/pb_1", "/app/portfolio", "/app/markets/NOPE", "/app/markets", "/docs/x", "/toString", "/__proto__", "/"]) expect(await service().of(p), p).toBeNull();
    const open = /^\/(u\/ada_l|app\/markets\/(btc|mon)|venues|leaderboard|tapes|docs|paper|roadmap)$/i;
    await fc.assert(fc.asyncProperty(fc.oneof(fc.webPath(), fc.string().map((s) => `/${s}`), fc.webSegment().map((s) => `/app/${s}`)), async (p) => { fc.pre(!open.test(p)); expect(await service().of(p)).toBeNull(); }));
  });
  it("shows a market's price, and is still drawn without its line or its price", async () => {
    expect(await words("/app/markets/btc")).toEqual(["BTC", "Bitcoin", "$50,752.00", "↓ 1.23% today", "The last seven days, by the hour.", "cognislabs.xyz"]);
    expect(await words("/app/markets/MON", { closes: () => Promise.reject(new Error("down")) })).toEqual(["MON", "Monad", "$0.008397", "Price when this picture was made.", "cognislabs.xyz"]);
    expect(await words("/app/markets/BTC", { prices: () => Promise.resolve(new Map()) })).not.toContain("↓ 1.23% today");
  });
  it("shows the first three of the leaderboard, or that first place is open", async () => {
    expect((await words("/leaderboard")).join(" ")).toContain("The first place is open");
    const said = await words("/leaderboard", { board: () => Promise.resolve([entry("Dip", 2.5), entry("Break", 2), entry("Fade", 1.25), entry("Fourth", 1)]) });
    expect(said).toEqual(["Leaderboard, simulated", "Strategies that held up", "1  Dip · SOL", "Score 2.50", "2  Break · SOL", "Score 2.00", "3  Fade · SOL", "Score 1.25", "cognislabs.xyz"]);
  });
  it("draws each kind as it was when it was looked at, and says how long it may be kept", async () => {
    const kept: Record<string, number | undefined> = {};
    for (const p of ["/venues", "/tapes", "/docs", "/paper", "/roadmap", "/leaderboard", "/app/markets/BTC", "/app/markets/MON", "/u/ada_l"]) {
      const share = await service().of(p);
      kept[p] = share?.keep;
      expect(share?.svg.replaceAll("><", ">\n<"), p).toMatchSnapshot(p);
    }
    expect(kept).toEqual({ "/venues": 86400, "/tapes": 86400, "/docs": 86400, "/paper": 86400, "/roadmap": 86400, "/leaderboard": 300, "/app/markets/BTC": 300, "/app/markets/MON": 300, "/u/ada_l": 0 });
  });
  it("puts the face in as it is, and writes prices of any size", async () => {
    expect((await service({ face: () => Promise.resolve(new Uint8Array([255, 216, 0])) }).of("/u/ada_l"))?.svg).toContain("data:image/jpeg;base64,/9gA");
    const priced = async (usd: number): Promise<string | undefined> => (await words("/app/markets/BTC", { prices: () => Promise.resolve(new Map([["BTC", { usd, change24hPct: 0 }]])) }))[2];
    expect([await priced(0), await priced(0.5), await priced(1), await priced(1234567.891), await priced(0.000012345)]).toEqual(["$0.00", "$0.50", "$1.00", "$1,234,567.89", "$0.00001235"]);
    expect(await words("/app/markets/BTC", { prices: () => Promise.resolve(new Map([["BTC", { usd: 1, change24hPct: 0 }]])) })).toContain("↑ 0.00% today");
    expect(await words("/app/markets/BTC", { prices: () => Promise.resolve(new Map()) })).toEqual(["BTC", "Bitcoin", "Prices, funding and depth on Cognis.", "cognislabs.xyz"]);
    expect(await words("/app/markets/BTC", { closes: () => Promise.resolve([1]) })).toContain("Price when this picture was made.");
    expect((await words("/leaderboard", { board: () => Promise.resolve([entry("愛", 1)]) })).slice(2, 4)).toEqual(["1  SOL", "Score 1.00"]);
  });
  it("counts a gain, names what a person said, and takes dollars first", async () => {
    const as = (p: Partial<PublicProfile>): Promise<string[]> => words("/u/ada_l", { person: () => Promise.resolve(ok({ ...ada, display_name: "Ada", ...p })) });
    expect((await as({ usd: book({ count: 1, pnl: "0" }), sol: book({ count: 2, pnl: "5" }) }))[2]).toBe("+$0.00");
    expect(await as({ usd: book(), bio: "愛" })).toContain("Testing strategies on paper on Cognis.");
    expect((await as({ display_name: "   " }))[1]).toBe("@ada_l");
  });
  it("has one for every page the site is built to point at", async () => {
    const pages = readFileSync("web/src/draw/pages.tsx", "utf8").matchAll(/path: "([^"]+)"[^\n]*pictured: true/g);
    const paths = [...pages].map((m) => m[1] ?? "");
    expect(paths).toHaveLength(6);
    for (const p of paths) expect(await service().of(p), p).not.toBeNull();
  });
});
