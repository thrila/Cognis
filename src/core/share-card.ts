// The picture a shared link shows (SPEC.md "Shared links"), as SVG: 1200 by 630, in the site's own look. Pure text; the
// caller turns it into a PNG.

export interface ShareCard {
  /** A few words over the title. */
  readonly over: string;
  readonly title: string;
  /** The one number, and what it did. */
  readonly figure: { readonly text: string; readonly change: string | null; readonly down: boolean } | null;
  readonly note: string;
  /** Drawn across the bottom, oldest first. Fewer than two points draw nothing. */
  readonly line: readonly number[];
  readonly rows: readonly { readonly left: string; readonly right: string }[];
  /** A JPEG as base64, shown round beside the title. */
  readonly picture: string | null;
}

export const WIDTH = 1200;
export const HEIGHT = 630;
const PAD = 72;

/** Onest's own widths for " " to "~", in hundredths of the type size. */
const WIDTHS: readonly number[] = [27,28,38,66,66,83,69,23,32,32,43,56,27,46,26,49,66,37,56,60,63,62,62,51,62,62,26,27,56,56,56,52,99,68,66,71,72,61,60,72,73,27,57,64,58,87,75,76,64,76,67,66,58,73,69,99,62,64,60,33,49,33,56,46,0,56,61,56,61,57,37,61,60,23,26,53,23,83,60,60,61,61,38,51,37,58,54,85,53,60,52,39,27,39,56];
const WIDE = 120;
const OTHERS: Readonly<Record<string, number>> = { "−": 62, "…": 90, "↑": 75, "↓": 75 };
const widthOf = (c: string): number => WIDTHS[c.charCodeAt(0) - 32] ?? OTHERS[c] ?? WIDE;
/** How wide the words come out, never less than drawn. */
export const measure = (text: string, size: number): number => Array.from(text).reduce((sum, c) => sum + widthOf(c), 0) * (size / 100);

/** Cut to the room there is, with an ellipsis. */
export function fitted(text: string, size: number, room: number): string {
  if (measure(text, size) <= room) return text;
  const all = Array.from(text);
  while (all.length > 0 && measure(`${all.join("")}…`, size) > room) all.pop();
  return `${all.join("").trimEnd()}…`;
}

/** At most `most` lines; what does not fit ends in an ellipsis. */
export function wrapped(text: string, size: number, room: number, most: number): string[] {
  const lines: string[] = [];
  let left = text.split(/\s+/).filter((w) => w !== "");
  while (left.length > 0) {
    if (lines.length === most - 1) return [...lines, fitted(left.join(" "), size, room)];
    let n = 1;
    while (n < left.length && measure(left.slice(0, n + 1).join(" "), size) <= room) n += 1;
    lines.push(fitted(left.slice(0, n).join(" "), size, room));
    left = left.slice(n);
  }
  return lines;
}

/** Text for XML: no markup, and none of the characters XML forbids. */
export const plain = (text: string): string =>
  text
    .replace(/[^\u0020-\uD7FF\uE000-\uFFFD]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const n = (v: number): string => v.toFixed(1);
const words = (text: string, x: number, y: number, size: number, fill: string, more = ""): string =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${String(size)}" fill="${fill}" ${more}>${plain(text)}</text>`;

const TEXT = "#ffffff";
const QUIET = "#b4c0bb";
const LIME = "#b4ff39";
const RED = "#ff6156";
const TIGHT = 'letter-spacing="-0.035em"';

/** The site's ribbon, for a page with nothing of its own to draw. */
const ribbon = (): string =>
  ["#e6e4b4", LIME, "#7fb42a", "#4a6b1b", "#25380f"]
    .map((c, i) => {
      const d = i * 44;
      return `<path d="M ${String(690 + d * 1.1)} 690 L ${String(812 + d)} ${String(470 + d * 0.35)} Q ${String(900 + d * 0.72)} ${String(306 + d)} ${String(1070 + d * 0.3)} ${String(306 + d)} L 1260 ${String(306 + d)}" fill="none" stroke="${c}" stroke-width="50"/>`;
    })
    // Outer ones last, so each lies over the edge of the next.
    .reverse()
    .join("");

function chart(values: readonly number[], color: string): string {
  const [top, bottom] = [410, 566];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const at = values.map((v, i) => `${n((i / (values.length - 1)) * WIDTH)} ${n(high === low ? (top + bottom) / 2 : bottom - ((v - low) / (high - low)) * (bottom - top))}`);
  const line = `M ${at.join(" L ")}`;
  return `<path d="${line} L ${String(WIDTH)} ${String(HEIGHT)} L 0 ${String(HEIGHT)} Z" fill="url(#under)"/><path d="${line}" fill="none" stroke="${color}" stroke-width="5" stroke-linejoin="round"/>`;
}

/** `wordmark` is the logo with its name, a PNG as base64. */
export function shareSvg(card: ShareCard, wordmark: string): string {
  const down = card.figure?.down === true;
  const color = down ? RED : LIME;
  const line = card.line.filter((v) => Number.isFinite(v));
  const drawn = line.length > 1;
  const parts: string[] = [];
  if (drawn) parts.push(chart(line, color));
  else if (card.rows.length === 0) parts.push(ribbon());
  const beside = card.picture === null ? 0 : 120;
  const full = WIDTH - 2 * PAD;
  if (card.picture !== null) parts.push(`<clipPath id="round"><circle cx="${String(PAD + 46)}" cy="218" r="46"/></clipPath><image x="${String(PAD)}" y="172" width="92" height="92" preserveAspectRatio="xMidYMid slice" clip-path="url(#round)" href="data:image/jpeg;base64,${card.picture}"/>`);
  parts.push(words(fitted(card.over, 28, full - beside), PAD + beside, 196, 28, QUIET));
  if (card.rows.length > 0) {
    parts.push(words(fitted(card.title, 72, full), PAD, 274, 72, TEXT, TIGHT));
    card.rows.slice(0, 3).forEach((r, i) => {
      const y = 366 + i * 82;
      const right = fitted(r.right, 34, 380);
      parts.push(`<path d="M ${String(PAD)} ${String(y - 52)} H ${String(WIDTH - PAD)}" stroke="#26302b" stroke-width="2"/>`);
      parts.push(words(fitted(r.left, 34, full - measure(right, 34) - 40), PAD, y, 34, TEXT), words(right, WIDTH - PAD, y, 34, LIME, 'text-anchor="end"'));
    });
  } else if (card.figure === null) {
    // Beside the ribbon there is room for about half the width.
    const title = wrapped(card.title, 88, 640, 3);
    title.forEach((t, i) => parts.push(words(t, PAD, (card.picture === null ? 292 : 350) + i * 92, 88, TEXT, TIGHT)));
    const under = (card.picture === null ? 292 : 350) + (title.length - 1) * 92 + 64;
    wrapped(card.note, 30, 590, title.length > 2 ? 2 : 3).forEach((t, i) => parts.push(words(t, PAD, under + i * 42, 30, QUIET)));
  } else {
    parts.push(words(fitted(card.title, 44, full - beside), PAD + beside, 250, 44, TEXT, 'letter-spacing="-0.02em"'));
    const figure = fitted(card.figure.text, 104, full);
    parts.push(words(figure, PAD, 366, 104, TEXT, TIGHT));
    const after = PAD + measure(figure, 104) + 12;
    if (card.figure.change !== null && after + measure(card.figure.change, 38) <= WIDTH - PAD) parts.push(words(card.figure.change, after, 364, 38, color));
    parts.push(`<rect y="586" width="${String(WIDTH)}" height="44" fill="#050705"/>`);
    parts.push(words(fitted(card.note, 22, full), PAD, 615, 22, QUIET));
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(WIDTH)}" height="${String(HEIGHT)}" viewBox="0 0 ${String(WIDTH)} ${String(HEIGHT)}" font-family="Onest" font-weight="500">`,
    `<defs><linearGradient id="under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`,
    `<rect width="${String(WIDTH)}" height="${String(HEIGHT)}" fill="#050705"/>`,
    ...parts,
    `<image x="${String(PAD - 6)}" y="52" width="192" height="58" href="data:image/png;base64,${wordmark}"/>`,
    words("cognislabs.xyz", WIDTH - PAD, 92, 26, QUIET, 'text-anchor="end"'),
    "</svg>",
  ].join("");
}
