import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { expect, it, vi } from 'vitest';

// A chat draws the card from a string, with no network (SPEC.md "Cards in agent chat").
it('builds the card as one page that loads nothing else', async () => {
  vi.stubEnv('NODE_ENV', 'production'); // as shipped: React's development text has sample imports in it
  const web = fileURLToPath(new URL('../../', import.meta.url));
  const built = await build({ root: web, configFile: `${web}vite.card.config.ts`, logLevel: 'silent', build: { write: false } });
  const files = [built].flat().flatMap((b) => ('output' in b ? b.output : []));
  expect(files.map((f) => f.fileName)).toEqual(['card.html']);
  const page = files[0];
  const html = page?.type === 'asset' ? String(page.source) : '';
  expect(html).toContain('<div id="root">');
  expect(html).not.toMatch(/\bimport\s*\(?\s*[`'"]|\bfrom\s*["']\.\/|__VITE_PRELOAD__/);
});
