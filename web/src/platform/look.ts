// Tokens set over the ones in styles/tokens.css, on the page's root, until the page is reloaded.

type Tokens = readonly (readonly [name: string, value: string])[];
let set: Tokens = [];

export function overrideTokens(next: Tokens): void {
  const root = document.documentElement.style;
  for (const [name] of set) root.removeProperty(name);
  for (const [name, value] of next) root.setProperty(name, value);
  set = next;
}
