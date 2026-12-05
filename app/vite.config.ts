import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";

export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,svelte}"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "html", "json-summary", "lcov"],
      // Ratchet: raise these as coverage improves; CI fails if it drops below.
      thresholds: { lines: 99, statements: 97, functions: 97, branches: 88 },
    },
  },
});
