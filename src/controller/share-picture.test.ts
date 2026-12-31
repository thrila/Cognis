import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { shareSvg } from "../core/share-card.js";
import { newRaster } from "../platform/raster.js";
import type { Share } from "../service/shares.js";
import { newPictures } from "./share-picture.js";

function setup(of: (page: string) => Promise<Share | null>) {
  const seen = { now: 0, drawn: 0 };
  const pictures = newPictures({ of, draw: () => { seen.drawn += 1; return Promise.resolve(new Uint8Array([seen.drawn])); }, general: () => Promise.resolve(new Response("general", { headers: { "content-type": "image/png" } })), now: () => seen.now });
  return { seen, pictures };
}
const facts = async (r: Response): Promise<unknown> => [r.status, r.headers.get("cache-control"), r.headers.get("content-type"), await r.text()];

describe("GET /og/<page>.png", () => {
  it("draws a picture that may be kept once, until its time is up", async () => {
    const { seen, pictures } = setup(() => Promise.resolve({ svg: "", keep: 300 }));
    const r = await pictures("/docs", "GET");
    expect([r.headers.get("cache-control"), r.headers.get("content-type")]).toEqual(["public, max-age=300", "image/png"]);
    seen.now = 299_999;
    await pictures("/docs", "GET");
    expect(seen.drawn).toBe(1);
    seen.now = 300_000;
    await pictures("/docs", "GET");
    expect(seen.drawn).toBe(2);
  });
  // MN-SH-2: once a profile is private, the next request already gets the general picture.
  it("asks again each time about a profile", async () => {
    let open = true;
    const { pictures } = setup(() => Promise.resolve(open ? { svg: "", keep: 0 } : null));
    expect((await pictures("/u/ada", "GET")).headers.get("cache-control")).toBe("no-store");
    open = false;
    expect(await facts(await pictures("/u/ada", "GET"))).toEqual([200, "no-store", "image/png", "general"]);
  });
  it("answers alike for no page, a private one and a failure", async () => {
    const none = await facts(await setup(() => Promise.resolve(null)).pictures("/u/ada", "GET"));
    expect(await facts(await setup(() => Promise.reject(new Error("down"))).pictures("/u/ada", "GET"))).toEqual(none);
    expect(await facts(await setup(() => Promise.resolve(null)).pictures(null, "GET"))).toEqual(none);
    expect((await setup(() => Promise.resolve(null)).pictures("/docs", "POST")).status).toBe(405);
  });
  it("sends the picture's own bytes, and none when only the headers are asked for", async () => {
    const { pictures } = setup((p) => Promise.resolve(p === "/docs" ? { svg: "", keep: 1 } : null));
    const got = await pictures("/docs", "GET");
    expect([got.headers.get("x-content-type-options"), [...new Uint8Array(await got.arrayBuffer())]]).toEqual(["nosniff", [1]]);
    const head = await pictures("/docs", "HEAD");
    expect([head.status, head.headers.get("cache-control"), await head.text()]).toEqual([200, "public, max-age=1", ""]);
    const none = await pictures("/x", "HEAD");
    expect([none.status, none.headers.get("x-content-type-options"), await none.text()]).toEqual([200, "nosniff", ""]);
    const refused = await pictures("/docs", "PUT");
    expect([refused.status, refused.headers.get("allow"), await refused.text()]).toEqual([405, "GET, HEAD", "method not allowed"]);
  });
  it("asks nothing for an address that is not a picture's", async () => {
    const asked: string[] = [];
    const { pictures } = setup((p) => { asked.push(p); return Promise.resolve(null); });
    await pictures(null, "GET");
    expect(asked).toEqual([]);
  });
  // Memory stays bounded whatever is asked for: the forty newest are kept, and the oldest goes first.
  it("keeps forty pictures", async () => {
    const { seen, pictures } = setup(() => Promise.resolve({ svg: "", keep: 300 }));
    for (let i = 0; i < 40; i += 1) await pictures(`/${String(i)}`, "GET");
    await pictures("/0", "GET");
    expect(seen.drawn).toBe(40);
    await pictures("/40", "GET");
    for (let i = 1; i < 41; i += 1) await pictures(`/${String(i)}`, "GET");
    expect(seen.drawn).toBe(41);
    await pictures("/0", "GET");
    expect(seen.drawn).toBe(42);
  });
  it("is a real PNG of 1200 by 630 with the words in it", async () => {
    const font = (n: string): Uint8Array => readFileSync(`src/wiring/share/${n}.ttf`);
    const draw = newRaster(readFileSync(createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm")), [font("latin"), font("latin-ext"), font("cyrillic")]);
    const logo = readFileSync("src/wiring/share/wordmark.png").toString("base64");
    const card = { over: "@ada", figure: null, note: "", line: [], rows: [], picture: null };
    const [a, b] = [await draw(shareSvg({ ...card, title: "Ada" }, logo)), await draw(shareSvg({ ...card, title: "" }, logo))];
    const png = Buffer.from(a);
    expect([png.toString("latin1", 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(["PNG", 1200, 630]);
    // Words that did not reach the picture would leave the two the same.
    expect(png.equals(Buffer.from(b))).toBe(false);
  });
});
