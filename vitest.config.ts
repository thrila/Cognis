import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The web app's own shortcut for its folder (web/vite.config.ts).
  resolve: { alias: { "@": fileURLToPath(new URL("./web/src", import.meta.url)) } },
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "web/src/**/*.test.ts"],
    exclude: ["node_modules/**", ".stryker-tmp/**", "web/node_modules/**", "web/dist/**"],
    // Property tests run thousands of cases; 5 s is too short when files run in parallel.
    testTimeout: 120_000,
  },
});
