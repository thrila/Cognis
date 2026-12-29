// Profile pictures (SPEC.md "Profiles and portfolio", MN-PR-8). A JPEG is read segment by
// segment: only what a decoder needs is copied out, so EXIF, location and comments are left
// behind, and anything malformed, too large or oddly built is refused. Pure bytes in and out.

export const PICTURE_MAX_BYTES = 65_536;
export const PICTURE_MAX_SIDE = 512;

export type PictureProblem = "not_jpeg" | "too_large" | "too_wide" | "broken";
export type CleanPicture = { readonly ok: true; readonly bytes: Uint8Array; readonly width: number; readonly height: number } | { readonly ok: false; readonly problem: PictureProblem };

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const COM = 0xfe;
const ADOBE = [0x41, 0x64, 0x6f, 0x62, 0x65];
/** Huffman tables, quantisation tables, restart interval. */
const TABLES: ReadonlySet<number> = new Set([0xc4, 0xdb, 0xdd]);
/** Baseline, extended and progressive frames: what browsers draw. */
const FRAMES: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2]);
const isApp = (m: number): boolean => m >= 0xe0 && m <= 0xef;
const isRestart = (m: number): boolean => m >= 0xd0 && m <= 0xd7;

const bad = (problem: PictureProblem): CleanPicture => ({ ok: false, problem });

/** Where the coded data that starts at `from` ends: the next marker that is not part of it. */
function endOfScan(b: Uint8Array, from: number): number | null {
  for (let i = from; i + 1 < b.length; i += 1) {
    if (b[i] !== 0xff) continue;
    const next = b[i + 1] ?? 0;
    if (next !== 0 && next !== 0xff && !isRestart(next)) return i;
  }
  return null;
}

export function cleanJpeg(b: Uint8Array): CleanPicture {
  if (b.length > PICTURE_MAX_BYTES) return bad("too_large");
  if (b[0] !== 0xff || b[1] !== SOI) return bad("not_jpeg");
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let scans = 0;
  let at = 2;
  for (;;) {
    if (b[at] !== 0xff) return bad("broken");
    // Any number of 0xff may pad a marker.
    while (b[at + 1] === 0xff) at += 1;
    const marker = b[at + 1];
    if (marker === undefined) return bad("broken");
    if (marker === EOI) break;
    const length = ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0);
    const end = at + 2 + length;
    if (length < 2 || end > b.length) return bad("broken");
    const segment = b.subarray(at, end);
    if (FRAMES.has(marker)) {
      if (size !== null || length < 8) return bad("broken");
      const height = ((segment[5] ?? 0) << 8) | (segment[6] ?? 0);
      const width = ((segment[7] ?? 0) << 8) | (segment[8] ?? 0);
      if (width === 0 || height === 0) return bad("broken");
      if (width > PICTURE_MAX_SIDE || height > PICTURE_MAX_SIDE) return bad("too_wide");
      size = { width, height };
      kept.push(segment);
      at = end;
    } else if (marker === SOS) {
      if (size === null) return bad("broken");
      const stop = endOfScan(b, end);
      if (stop === null || stop === end) return bad("broken");
      kept.push(b.subarray(at, stop));
      scans += 1;
      at = stop;
    } else if (TABLES.has(marker)) {
      kept.push(segment);
      at = end;
    } else if (isApp(marker) || marker === COM) {
      // Adobe's marker says how the colours are stored, so it is copied, at its fixed size.
      if (marker === 0xee && length === 14 && ADOBE.every((c, i) => segment[4 + i] === c)) kept.push(segment);
      at = end;
    } else return bad("broken");
  }
  if (size === null || scans === 0) return bad("broken");
  kept.push(new Uint8Array([0xff, EOI]));
  const bytes = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let to = 0;
  for (const k of kept) {
    bytes.set(k, to);
    to += k.length;
  }
  return { ok: true, bytes, ...size };
}
