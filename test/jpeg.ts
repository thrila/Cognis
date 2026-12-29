// A JPEG built by hand for the picture tests: the segments a decoder needs, with coded data that
// is not a real scan. `meta` plants the kinds of metadata a camera or an editor leaves behind.

const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body];
const text = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

export interface JpegShape {
  readonly width?: number;
  readonly height?: number;
  readonly meta?: boolean;
  readonly data?: readonly number[];
  readonly after?: readonly number[];
}

export function jpeg(s: JpegShape = {}): Uint8Array {
  const { width = 256, height = 256, meta = false, data = [1, 2, 3, 0xff, 0x00, 4, 0xff, 0xd0, 5], after = [] } = s;
  return new Uint8Array([
    0xff, 0xd8,
    ...(meta ? [...seg(0xe0, text("JFIF\0")), ...seg(0xe1, text("Exif\0\0SECRET GPS")), ...seg(0xe2, text("ICC SECRET")), ...seg(0xee, text("SECRET not adobe")), ...seg(0xfe, text("SECRET comment"))] : []),
    ...seg(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    ...seg(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...seg(0xc4, [0, ...Array.from({ length: 16 }, () => 0)]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
    ...data,
    ...(meta ? seg(0xe1, text("SECRET between scans")) : []),
    0xff, 0xd9,
    ...after,
  ]);
}
