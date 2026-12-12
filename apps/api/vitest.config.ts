import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // One test file at a time, in one worker (Vitest 4 replaced poolOptions.forks.singleFork).
    fileParallelism: false,
    pool: "forks",
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Each file starts clear of midnight in Lagos, so "today" stays one day for the whole file.
    setupFiles: ["./src/test-support/clear-of-midnight.setup.ts"],
  },
});
