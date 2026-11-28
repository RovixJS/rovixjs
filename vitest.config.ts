import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@rovixjs-internal/core": resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@rovixjs-internal/http": resolve(import.meta.dirname, "packages/http/src/index.ts"),
      "@rovixjs-internal/node": resolve(import.meta.dirname, "packages/node/src/index.ts"),
      "@rovixjs-internal/router": resolve(import.meta.dirname, "packages/router/src/index.ts"),
      "@rovixjs-internal/security": resolve(import.meta.dirname, "packages/security/src/index.ts"),
      "@rovixjs-internal/validation": resolve(
        import.meta.dirname,
        "packages/validation/src/index.ts",
      ),
      "@rovixjs-internal/database": resolve(import.meta.dirname, "packages/database/src/index.ts"),
      "@rovixjs-internal/db-prisma": resolve(
        import.meta.dirname,
        "packages/db-prisma/src/index.ts",
      ),
      "@rovixjs-internal/db-drizzle": resolve(
        import.meta.dirname,
        "packages/db-drizzle/src/index.ts",
      ),
      "@rovixjs-internal/db-mongoose": resolve(
        import.meta.dirname,
        "packages/db-mongoose/src/index.ts",
      ),
      "@rovixjs-internal/logger-pino": resolve(
        import.meta.dirname,
        "packages/logger-pino/src/index.ts",
      ),
      "@rovixjs-internal/observability": resolve(
        import.meta.dirname,
        "packages/observability/src/index.ts",
      ),
      "@rovixjs-internal/testing": resolve(import.meta.dirname, "packages/testing/src/index.ts"),
      "@rovixjs-internal/cli": resolve(import.meta.dirname, "packages/cli/src/index.ts"),
      "create-rovixjs": resolve(import.meta.dirname, "packages/create-rovixjs/src/index.ts"),
      "rovixjs-vscode-extension": resolve(
        import.meta.dirname,
        "apps/vscode-extension/src/index.ts",
      ),
    },
  },
  test: {
    coverage: {
      clean: true,
      exclude: ["**/dist/**", "**/*.d.ts"],
      include: ["packages/*/src/**/*.ts"],
      provider: "v8",
      reporter: ["text", "json-summary", "lcov"],
      reportsDirectory: "coverage",
    },
    environment: "node",
    include: ["tests/**/*.test.ts"],
    passWithNoTests: false,
    restoreMocks: true,
  },
});
