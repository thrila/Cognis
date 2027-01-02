// What a pasted link says about itself (SPEC.md "Shared links"): the words and the picture's address in a page's head.
// Made from the address alone. Nothing is looked up, so the page never tells whether a profile exists (MN-SH-2).

const SITE = "https://cognislabs.xyz";

export interface Tags {
  readonly title: string;
  readonly about: string;
  readonly url: string;
  readonly image: string;
}

const PERSON = /^\/u\/([A-Za-z0-9][A-Za-z0-9_]{1,18}[A-Za-z0-9])\/?$/;
const MARKET = /^\/app\/markets\/([A-Za-z0-9]{1,20})\/?$/;

export function tagsFor(pathname: string): Tags | null {
  const person = PERSON.exec(pathname)?.[1]?.toLowerCase();
  if (person !== undefined) return tags(`/u/${person}`, `@${person} on Cognis`, "Strategies proven on live prices, with every result in the open.");
  const market = MARKET.exec(pathname)?.[1];
  if (market !== undefined) return tags(`/app/markets/${market}`, `${market} on Cognis`, "Price, funding and depth. Test a strategy on it and run it on live prices.");
  return null;
}
const tags = (path: string, title: string, about: string): Tags => ({ title, about, url: SITE + path, image: `${SITE}/og${path}.png` });

const attr = (value: string): string => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** The page with these words in its head. A tag the page does not have is left out. */
export function withTags(html: string, t: Tags): string {
  const by: readonly (readonly [string, string])[] = [
    ['name="description"', t.about],
    ['property="og:url"', t.url],
    ['property="og:title"', t.title],
    ['property="og:description"', t.about],
    ['property="og:image"', t.image],
    ['property="og:image:alt"', t.title],
    ['name="twitter:title"', t.title],
    ['name="twitter:description"', t.about],
    ['name="twitter:image"', t.image],
    ['name="twitter:image:alt"', t.title],
  ];
  return by.reduce((all, [name, value]) => all.replace(new RegExp(`<meta ${name}[^>]*>`), () => `<meta ${name} content="${attr(value)}" />`), html);
}

const PICTURE = /^\/og(\/.+)\.png$/;
export const isPicture = (pathname: string): boolean => pathname.startsWith("/og/");
/** The page a picture's address is for, or null. */
export const picturedPage = (pathname: string): string | null => PICTURE.exec(pathname)?.[1] ?? null;
