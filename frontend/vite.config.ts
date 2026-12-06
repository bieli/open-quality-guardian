import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": "http://backend:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/test/**",
        "src/vite-env.d.ts",
        // Bootstrap only: mounts <App/> into #root.
        "src/main.tsx",
        // three.js / WebGL scene: cannot render in jsdom; verify visually.
        "src/components/VacuumScene.tsx",
      ],
      reporter: ["text-summary", "text", "json-summary", "json", "lcov"],
      // Ratchet (goal: branches >= 80; actual is ~100%). Keep a little headroom; never lower it.
      thresholds: {
        branches: 98,
        statements: 95,
        lines: 95,
        functions: 90,
      },
    },
  },
});
