import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: {
    "@shared": path.resolve(__dirname, "packages/shared/src"),
    "@wdiff-core": path.resolve(__dirname, "packages/wdiff/src/core"),
  } },
  test: { include: ["packages/*/test/**/*.test.ts"], environment: "node" },
});
