import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The script that draws the public pages at build time (src/draw/build.ts), for Node. It is not part of the site.
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { ssr: 'src/draw/build.ts', outDir: 'node_modules/.draw', emptyOutDir: true, target: 'node22' },
});
