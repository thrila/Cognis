import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "web/src/**/*.test.ts"],
    exclude: ["node_modules/**", ".stryker-tmp/**", "web/node_modules/**", "web/dist/**"],
    // Property tests run thousands of cases; 5 s is too short when files run in parallel.
    testTimeout: 120_000,
  },
});
