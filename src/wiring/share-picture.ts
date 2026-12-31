import wasm from "@resvg/resvg-wasm/index_bg.wasm";
import { newPictures } from "../controller/share-picture.js";
import { systemClock } from "../platform/clock.js";
import type { Files } from "../platform/pages.js";
import { newRaster } from "../platform/raster.js";
import { picturedPage } from "../platform/share-tags.js";
import { sharesFor } from "./services.js";
import cyrillic from "./share/cyrillic.ttf";
import latinExt from "./share/latin-ext.ttf";
import latin from "./share/latin.ttf";
import wordmark from "./share/wordmark.png";

const draw = newRaster(wasm, [latin, latinExt, cyrillic].map((b) => new Uint8Array(b)));
const logo = Buffer.from(wordmark).toString("base64");

let made: { readonly env: unknown; readonly pictures: ReturnType<typeof newPictures> } | null = null;

export async function sharePicture(request: Request, env: unknown, files: Files | undefined): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  if (made === null || made.env !== env) {
    const none = (): Promise<Response> => Promise.resolve(new Response("not found", { status: 404, headers: { "content-type": "text/plain" } }));
    made = {
      env,
      pictures: newPictures({
        of: async (page) => (await sharesFor(env, logo)).of(page),
        draw,
        general: () => files?.fetch(`${origin}/og.png`, { method: "GET", headers: {} }) ?? none(),
        now: () => systemClock.now(),
      }),
    };
  }
  return made.pictures(picturedPage(pathname), request.method);
}
