import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// The card for agent chats (src/card): one HTML file with its script and styles inside, because
// a chat shows it from a string with no network.
const oneFile = (): Plugin => ({
  name: 'one-file',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const page = bundle['card.html'];
    if (page === undefined || page.type !== 'asset') throw new Error('card.html was not built');
    let html = String(page.source);
    for (const [name, file] of Object.entries(bundle)) {
      if (file === page) continue;
      // Replacer functions: "$&" in the code must not be read as a pattern.
      if (file.type === 'chunk') {
        const code = file.code.replaceAll('</script', '<\\/script');
        html = html.replace(new RegExp(`<script[^>]*src="/${name}"[^>]*></script>`), '').replace('</body>', () => `<script type="module">${code}</script></body>`);
      } else if (name.endsWith('.css')) {
        const css = String(file.source);
        html = html.replace(new RegExp(`<link[^>]*href="/${name}"[^>]*>`), () => `<style>${css}</style>`);
      }
      Reflect.deleteProperty(bundle, name);
    }
    if (/\s(src|href)="\/assets/.test(html)) throw new Error('the card still points at another file');
    page.source = html;
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), oneFile()],
  publicDir: false,
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rolldownOptions: { input: fileURLToPath(new URL('./card.html', import.meta.url)) },
  },
});
