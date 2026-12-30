import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The SPA is served by the same Worker as /api and /mcp. In development Vite proxies both to
// `wrangler dev`; in production `wrangler.jsonc` sends those paths to the Worker first and
// every other path to `web/dist`.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    // Read by src/draw/build.ts, which then deletes it.
    manifest: true,
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/mcp': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
});
