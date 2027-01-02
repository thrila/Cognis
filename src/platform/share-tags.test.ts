import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pageFor } from "./pages.js";
import { isPicture, picturedPage, tagsFor, withTags } from "./share-tags.js";

const html = readFileSync("web/index.html", "utf8");
const said = (page: string, name: string): string | undefined => new RegExp(`<meta ${name} content="([^"]*)"`).exec(page)?.[1];

describe("what a pasted link says", () => {
  it("names the person or the market, and points at its picture", () => {
    const page = withTags(html, tagsFor("/u/Ada_L") ?? { title: "", about: "", url: "", image: "" });
    expect(said(page, 'property="og:title"')).toBe("@ada_l on Cognis");
    for (const n of ['property="og:image"', 'name="twitter:image"']) expect(said(page, n)).toBe("https://cognislabs.xyz/og/u/ada_l.png");
    expect(said(page, 'property="og:url"')).toBe("https://cognislabs.xyz/u/ada_l");
    expect(tagsFor("/app/markets/BTC")?.image).toBe("https://cognislabs.xyz/og/app/markets/BTC.png");
  });
  it("says it in every tag there is, and nowhere else", () => {
    const names = ['name="description"', 'property="og:url"', 'property="og:title"', 'property="og:description"', 'property="og:image"', 'property="og:image:alt"', 'name="twitter:title"', 'name="twitter:description"', 'name="twitter:image"', 'name="twitter:image:alt"'];
    const old = names.map((n) => `<meta ${n} content="old" />`).join("");
    const about = "Price, funding and depth. Test a strategy on it and run it on live prices.";
    const [url, image] = ["https://cognislabs.xyz/app/markets/SOL", "https://cognislabs.xyz/og/app/markets/SOL.png"];
    const said = [about, url, "SOL on Cognis", about, image, "SOL on Cognis", "SOL on Cognis", about, image, "SOL on Cognis"];
    const t = tagsFor("/app/markets/SOL/");
    expect(t).toEqual({ title: "SOL on Cognis", about, url, image });
    if (t !== null) expect(withTags(old, t)).toBe(names.map((n, i) => `<meta ${n} content="${said[i] ?? ""}" />`).join(""));
    expect(tagsFor("/u/abc/")).toEqual({ title: "@abc on Cognis", about: "Strategies proven on live prices, with every result in the open.", url: "https://cognislabs.xyz/u/abc", image: "https://cognislabs.xyz/og/u/abc.png" });
    expect(withTags('<meta property="og:title" content="old" />', { title: `a&"<$&`, about: "", url: "", image: "" })).toBe('<meta property="og:title" content="a&amp;&quot;&lt;$&amp;" />');
  });
  it("takes a name or a market only as long as they can be", () => {
    const at = (p: string): boolean => tagsFor(p) !== null;
    expect(["/u/ab", "/u/abc", `/u/${"a".repeat(20)}`, `/u/${"a".repeat(21)}`, "/u/_ab", "/u/ab_", "/x/u/abc", `/app/markets/${"A".repeat(20)}`, `/app/markets/${"A".repeat(21)}`, "/x/app/markets/A", "/app/markets/A/b"].map(at)).toEqual([false, true, true, false, false, false, false, true, false, false, false]);
    expect([picturedPage("/x/og/a.png"), picturedPage("/og/a.png/b"), isPicture("/x/og/")]).toEqual([null, null, false]);
  });
  // MN-SH-1: a private page's link says only what every link says.
  it("leaves every other address alone, and lets no address write markup", () => {
    for (const p of ["/", "/app/desk", "/app/desk/dep_1", "/app/playbooks/pb_1", "/app/portfolio", "/u/a", "/u/ada/x", "/app/markets/a<b"]) expect(tagsFor(p), p).toBeNull();
    const seg = fc.oneof(fc.string(), fc.webSegment());
    fc.assert(fc.property(fc.constantFrom("/u/", "/app/markets/"), seg, (dir, s) => {
      const t = tagsFor(dir + s);
      if (t !== null) expect(`${t.title}${t.url}`).not.toMatch(/[<>"&\s]{2}|[<>"&]/);
    }));
  });
  it("gives a picture's address back as its page's", () => {
    fc.assert(fc.property(fc.stringMatching(/^[a-z0-9_]{3,20}$/), (h) => {
      const at = new URL(tagsFor(`/u/${h}`)?.image ?? "https://x/").pathname;
      if (!/^_|_$/.test(h)) expect([isPicture(at), picturedPage(at)]).toEqual([true, `/u/${h}`]);
    }));
    expect([isPicture("/og.png"), picturedPage("/og/x.jpg"), picturedPage("/og/.png")]).toEqual([false, null, null]);
  });
  it("is sent in the shell, without the file's own tag for unchanged", async () => {
    const asked: Record<string, string>[] = [];
    const files = { fetch: (_: string, init: { headers: Record<string, string> }): Promise<Response> => { asked.push(init.headers); return Promise.resolve(new Response(html, { headers: { etag: '"s"', "content-length": "5", "content-type": "text/html" } })); } };
    const get = (method: string): Promise<Response | null> => pageFor(new Request("https://cognis.test/u/ada", { method, headers: { "if-none-match": '"s"' } }), files);
    const r = await get("GET");
    expect([r?.headers.get("etag"), r?.headers.get("content-length"), r?.headers.get("content-type")]).toEqual([null, null, "text/html"]);
    expect(said((await r?.text()) ?? "", 'property="og:title"')).toBe("@ada on Cognis");
    expect(asked).toEqual([{}]);
    expect(await (await get("HEAD"))?.text()).toBe("");
  });
});
