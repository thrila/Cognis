import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { jpeg } from "../../test/jpeg.js";
import { cleanJpeg, PICTURE_MAX_BYTES } from "./picture.js";

// Invariant (MN-PR-8): what comes out is a JPEG within the limits holding no byte of any
// metadata segment, and cleaning it again changes nothing. Whatever goes in, nothing throws.

const has = (bytes: Uint8Array, word: string): boolean => Buffer.from(bytes).includes(word);
const problem = (b: Uint8Array): string => {
  const r = cleanJpeg(b);
  return r.ok ? "ok" : r.problem;
};

describe("cleanJpeg", () => {
  it("keeps a plain JPEG byte for byte, with its size", () => {
    const b = jpeg({ width: 512, height: 300 });
    expect(cleanJpeg(b)).toEqual({ ok: true, bytes: b, width: 512, height: 300 });
  });

  it("leaves out EXIF, colour profiles, comments and anything after the end", () => {
    const r = cleanJpeg(jpeg({ meta: true, after: Array.from("SECRET tail", (c) => c.charCodeAt(0)) }));
    expect(r).toEqual({ ok: true, bytes: jpeg(), width: 256, height: 256 });
    expect(r.ok && has(r.bytes, "SECRET")).toBe(false);
  });

  it("keeps Adobe's colour marker only at its own size", () => {
    const adobe = [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 1];
    const long = [0xff, 0xee, 0, 15, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 1, 77];
    const other = [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x66, 0, 100, 0, 0, 0, 0, 1];
    const put = (s: readonly number[]): Uint8Array => new Uint8Array([0xff, 0xd8, ...s, ...jpeg().subarray(2)]);
    expect(cleanJpeg(put(adobe))).toMatchObject({ bytes: put(adobe) });
    for (const s of [long, other]) expect(cleanJpeg(put(s))).toMatchObject({ bytes: jpeg() });
  });

  it("accepts padding before a marker and several scans", () => {
    const b = jpeg();
    expect(problem(new Uint8Array([0xff, 0xd8, 0xff, 0xff, ...b.subarray(2)]))).toBe("ok");
    const scan = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 9, 9];
    const two = new Uint8Array([...b.subarray(0, -2), ...scan, 0xff, 0xd9]);
    expect(cleanJpeg(two)).toMatchObject({ ok: true, bytes: two });
  });

  it("holds the limits exactly", () => {
    expect(problem(jpeg({ width: 513 }))).toBe("too_wide");
    expect(problem(jpeg({ height: 513 }))).toBe("too_wide");
    expect(problem(jpeg({ width: 512, height: 512 }))).toBe("ok");
    expect(problem(jpeg({ width: 0 }))).toBe("broken");
    expect(problem(jpeg({ height: 0 }))).toBe("broken");
    const room = PICTURE_MAX_BYTES - jpeg({ data: [] }).length;
    expect(problem(jpeg({ data: Array.from({ length: room }, () => 7) }))).toBe("ok");
    expect(problem(jpeg({ data: Array.from({ length: room + 1 }, () => 7) }))).toBe("too_large");
  });

  it("refuses other files and broken ones", () => {
    const b = [...jpeg()];
    const sof = b.findIndex((x, i) => x === 0xff && b[i + 1] === 0xc0);
    const sos = b.findIndex((x, i) => x === 0xff && b[i + 1] === 0xda);
    const without = (from: number, to: number): Uint8Array => new Uint8Array([...b.slice(0, from), ...b.slice(to)]);
    for (const other of [[], [0xff], [0xff, 0xd9], [0x89, 0x50, 0x4e, 0x47], Array.from("<svg onload=x>", (c) => c.charCodeAt(0))]) expect(problem(new Uint8Array(other))).toBe("not_jpeg");
    expect(problem(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe("broken");
    expect(problem(new Uint8Array(b.slice(0, -2)))).toBe("broken");
    expect(problem(without(sof, sof + 13))).toBe("broken");
    expect(problem(without(sos, b.length - 2))).toBe("broken");
    expect(problem(new Uint8Array([...b.slice(0, sof), ...b.slice(sof, sof + 13), ...b.slice(sof)]))).toBe("broken");
    // A frame kind browsers do not draw, a zero length, and a scan with nothing in it.
    expect(problem(new Uint8Array(b.map((x, i) => (i === sof + 1 ? 0xc3 : x))))).toBe("broken");
    expect(problem(new Uint8Array(b.map((x, i) => (i === sof + 3 ? 1 : x))))).toBe("broken");
    expect(problem(new Uint8Array(b.map((x, i) => (i === sof + 3 ? 7 : x))))).toBe("broken");
    expect(problem(jpeg({ data: [] }))).toBe("broken");
  });

  it("refuses every segment it does not know, and drops every metadata one", () => {
    const b = jpeg();
    const put = (s: readonly number[]): Uint8Array => new Uint8Array([0xff, 0xd8, ...s, ...b.subarray(2)]);
    // Exhaustive over all 256 markers, each with a harmless body.
    for (let m = 0; m <= 0xff; m += 1) {
      const got = cleanJpeg(put([0xff, m, 0, 4, 0x53, 0x45]));
      if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) expect(got).toMatchObject({ ok: true, bytes: b });
      else if ([0xc4, 0xdb, 0xdd].includes(m)) expect(got.ok).toBe(true);
      else expect(got).toEqual({ ok: false, problem: "broken" });
    }
    // An application segment of another kind that says Adobe is dropped too.
    expect(cleanJpeg(put([0xff, 0xed, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 1]))).toMatchObject({ bytes: b });
  });

  it("ends a scan at the first real marker: restarts, stuffed bytes and padding are part of it", () => {
    for (let m = 0; m <= 0xff; m += 1) {
      const got = cleanJpeg(jpeg({ data: [1, 0xff, m, 0, 4, 2, 2] }));
      const inside = m === 0 || m === 0xff || (m >= 0xd0 && m <= 0xd7);
      if (inside) expect(got).toMatchObject({ ok: true, bytes: jpeg({ data: [1, 0xff, m, 0, 4, 2, 2] }) });
      else if (m === 0xd9 || (m >= 0xe0 && m <= 0xef) || m === 0xfe) expect(got).toMatchObject({ ok: true, bytes: jpeg({ data: [1] }) });
      else if (![0xc4, 0xdb, 0xdd].includes(m)) expect(got).toEqual({ ok: false, problem: "broken" });
    }
  });

  it("refuses a picture cut off anywhere, and segments that lie about their length", () => {
    const b = jpeg();
    for (let n = 2; n < b.length; n += 1) expect(cleanJpeg(b.subarray(0, n))).toEqual({ ok: false, problem: "broken" });
    const put = (s: readonly number[]): Uint8Array => new Uint8Array([0xff, 0xd8, ...s, ...b.subarray(2)]);
    expect(cleanJpeg(put([0x00, 0xe1, 0, 2]))).toEqual({ ok: false, problem: "broken" });
    expect(cleanJpeg(put([0xff, 0xe1, 0, 1]))).toEqual({ ok: false, problem: "broken" });
    expect(cleanJpeg(put([0xff, 0xe1, 0, 0]))).toEqual({ ok: false, problem: "broken" });
    expect(cleanJpeg(put([0xff, 0xe1, 0, 2]))).toMatchObject({ ok: true, bytes: b });
    expect(cleanJpeg(put([0xff, 0xe1, 0xff, 0xff]))).toEqual({ ok: false, problem: "broken" });
    // The first byte alone is wrong.
    expect(problem(new Uint8Array([0xfe, ...b.subarray(1)]))).toBe("not_jpeg");
    // A scan before its frame.
    expect(problem(put([0xff, 0xda, 0, 4, 1, 1, 9]))).toBe("broken");
  });

  it("property — any bytes, and any damage to a real picture, are refused or come out clean and stable", () => {
    const base = jpeg({ meta: true });
    const damaged = fc.array(fc.tuple(fc.nat({ max: base.length - 1 }), fc.nat({ max: 255 })), { maxLength: 6 }).map((edits) => {
      const b = new Uint8Array(base);
      for (const [i, v] of edits) b[i] = v;
      return b;
    });
    const anything = fc.uint8Array({ maxLength: 400 }).map((b) => new Uint8Array([0xff, 0xd8, ...b]));
    fc.assert(
      fc.property(fc.oneof(damaged, anything, fc.uint8Array({ maxLength: 400 })), (b) => {
        const r = cleanJpeg(b);
        if (!r.ok) return;
        expect(r.bytes.length).toBeLessThanOrEqual(b.length);
        expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(512);
        expect(cleanJpeg(r.bytes)).toEqual(r);
      }),
      { numRuns: 5_000 },
    );
  });
});
