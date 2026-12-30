// Small copies of the logo and the Pump.fun mark, at three times the size they are drawn at.
// The full-size PNGs stay for icons and social cards. Run after web/scripts/brand.py:
//   node web/scripts/small-images.mjs
import sharp from "sharp"; // comes with wrangler

const pub = new URL("../public/", import.meta.url).pathname;
const small = [
  ["brand/cognis-wordmark-light", 144],
  ["brand/cognis-wordmark-dark", 144],
  ["brand/cognis-mark-light", 264],
  ["brand/cognis-mark-dark", 264],
  ["venues/pumpfun", 144],
];
// The tab's icon: the tile phones get at 180 px, at the size a tab needs.
await sharp(`${pub}brand/apple-touch-icon.png`).resize(64).png({ palette: true, effort: 10 }).toFile(`${pub}brand/tab-64.png`);
for (const [name, height] of small) {
  const { size, width } = await sharp(`${pub}${name}.png`).resize({ height, withoutEnlargement: true }).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toFile(`${pub}${name}.webp`);
  console.log(`${name}.webp ${String(width)}x${String(height)} ${(size / 1024).toFixed(1)} KB`);
}
