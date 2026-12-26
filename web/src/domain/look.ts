// The sizes a look is made of, as styles/tokens.css sets them, and how /app/ui changes them all at
// once. styles/styles.test.ts fails when the two disagree.

export const TYPE = { micro: 11, small: 12, note: 13, body: 14, lead: 15, large: 17, head: 20, sum: 22, big: 24, figure: 28, giant: 32 } as const;
export const CORNERS = { mark: 4, input: 6, item: 8, card: 10, tile: 14, panel: 18, stage: 28, button: 999 } as const;

/** Percent of the look in tokens.css. */
export interface Look {
  readonly type: number;
  readonly corners: number;
  readonly space: number;
}
export const PLAIN: Look = { type: 100, corners: 100, space: 100 };
export const LIMITS = { type: [90, 120], corners: [0, 200], space: [80, 130] } as const;

const px = (n: number, percent: number): string => `${String(Math.round((n * percent) / 50) / 2)}px`;

/** The tokens a look changes. What is at 100% is left to tokens.css. */
export function lookTokens(l: Look): readonly (readonly [name: string, value: string])[] {
  return [
    ...(l.type === 100 ? [] : Object.entries(TYPE).map(([n, v]) => [`--fs-${n}`, px(v, l.type)] as const)),
    ...(l.corners === 100 ? [] : Object.entries(CORNERS).map(([n, v]) => [`--r-${n}`, n === "button" && l.corners > 0 ? `${String(v)}px` : px(v, l.corners)] as const)),
    ...(l.space === 100 ? [] : [["--spacing", `${String((0.25 * l.space) / 100)}rem`] as const]),
  ];
}
/** The same as text, to paste into tokens.css. */
export const lookCss = (l: Look): string => lookTokens(l).map(([n, v]) => `${n}: ${v};`).join("\n");

/** WCAG contrast of two #rrggbb or #rgb colours (a build shortens them), 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function light(given: string): number {
  const hex = given.length === 4 ? given.replace(/[0-9a-f]/gi, "$&$&") : given;
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
