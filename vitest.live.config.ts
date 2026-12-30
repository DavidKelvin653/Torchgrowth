import { defineConfig } from "vitest/config";
import path from "node:path";

/** Tests that ask a real AI model. Never part of `pnpm test`: they need a key, and may cost money. See docs/live-ai-test.md. */
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { include: ["tests/live/**/*.live.ts"], environment: "node", setupFiles: ["tests/setup-env.ts"], fileParallelism: false, testTimeout: 900_000, hookTimeout: 60_000 },
});
