import { initWasm, Resvg, type InitInput } from "@resvg/resvg-wasm";

/** Turns an SVG into a PNG with the fonts given, and no others. The program is started once, by the first picture. */
export function newRaster(wasm: InitInput, fonts: readonly Uint8Array[]): (svg: string) => Promise<Uint8Array> {
  let ready: Promise<void> | null = null;
  return async (svg) => {
    ready ??= initWasm(wasm).catch((e: unknown) => {
      ready = null;
      throw e;
    });
    await ready;
    const drawing = new Resvg(svg, { font: { fontBuffers: [...fonts], defaultFontFamily: "Onest", loadSystemFonts: false } });
    const image = drawing.render();
    // Its memory is not the garbage collector's to free.
    try {
      return image.asPng();
    } finally {
      image.free();
      drawing.free();
    }
  };
}
