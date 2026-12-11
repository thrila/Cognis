import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web app is static files the Worker serves (wrangler.jsonc "assets"). In development
// Vite serves them and forwards API and MCP calls to `wrangler dev` on 8787.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/mcp": "http://127.0.0.1:8787",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    target: "es2022",
    // Libraries change far less often than our code: separate files stay cached across deploys.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\/](react|react-dom|scheduler)[\/]/ },
            { name: "charts", test: /node_modules[\/](lightweight-charts|fancy-canvas)[\/]/ },
            { name: "vendor", test: /node_modules[\/]/ },
          ],
        },
      },
    },
  },
});
