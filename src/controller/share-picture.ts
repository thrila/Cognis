import type { Share } from "../service/shares.js";

// GET /og/<page>.png: the picture a shared link shows (SPEC.md "Shared links").

export interface PictureDeps {
  readonly of: (page: string) => Promise<Share | null>;
  readonly draw: (svg: string) => Promise<Uint8Array>;
  /** The site's general picture, for every page without its own. */
  readonly general: () => Promise<Response>;
  readonly now: () => number;
}

const MOST = 40;

export function newPictures(d: PictureDeps): (page: string | null, method: string) => Promise<Response> {
  /** Drawn pictures that may be kept, so a link many people open is drawn once. */
  const kept = new Map<string, { readonly until: number; readonly png: Uint8Array; readonly keep: number }>();
  const reply = (png: Uint8Array, keep: number, method: string): Response =>
    new Response(method === "HEAD" ? null : new Uint8Array(png).buffer, { headers: { "content-type": "image/png", "cache-control": keep === 0 ? "no-store" : `public, max-age=${String(keep)}`, "x-content-type-options": "nosniff" } });
  /** One answer for a private page, a page that is not there and a failure, so they cannot be told apart. */
  const general = async (method: string): Promise<Response> => {
    const r = await d.general();
    return new Response(method === "HEAD" ? null : await r.arrayBuffer(), { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  };
  return async (page, method) => {
    if (method !== "GET" && method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    if (page === null) return general(method);
    const hit = kept.get(page);
    if (hit !== undefined && d.now() < hit.until) return reply(hit.png, hit.keep, method);
    kept.delete(page);
    try {
      const share = await d.of(page);
      if (share === null) return await general(method);
      const png = await d.draw(share.svg);
      if (share.keep > 0) {
        const oldest = kept.size >= MOST ? kept.keys().next().value : undefined;
        if (oldest !== undefined) kept.delete(oldest);
        kept.set(page, { until: d.now() + share.keep * 1000, png, keep: share.keep });
      }
      return reply(png, share.keep, method);
    } catch (e) {
      console.error("share picture", e instanceof Error ? e.message : "");
      return general(method);
    }
  };
}
