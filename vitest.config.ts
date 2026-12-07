import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@rovixjs/core": resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@rovixjs/http": resolve(import.meta.dirname, "packages/http/src/index.ts"),
      "@rovixjs/node": resolve(import.meta.dirname, "packages/node/src/index.ts"),
      "@rovixjs/router": resolve(import.meta.dirname, "packages/router/src/index.ts"),
      "@rovixjs/security": resolve(import.meta.dirname, "packages/security/src/index.ts"),
      "@rovixjs/validation": resolve(import.meta.dirname, "packages/validation/src/index.ts"),
      "@rovixjs/database": resolve(import.meta.dirname, "packages/database/src/index.ts"),
      "@rovixjs/db-prisma": resolve(import.meta.dirname, "packages/db-prisma/src/index.ts"),
      "@rovixjs/db-drizzle": resolve(import.meta.dirname, "packages/db-drizzle/src/index.ts"),
      "@rovixjs/db-mongoose": resolve(import.meta.dirname, "packages/db-mongoose/src/index.ts"),
      "@rovixjs/logger-pino": resolve(import.meta.dirname, "packages/logger-pino/src/index.ts"),
      "@rovixjs/observability": resolve(import.meta.dirname, "packages/observability/src/index.ts"),
      "@rovixjs/testing": resolve(import.meta.dirname, "packages/testing/src/index.ts"),
      "@rovixjs/auth": resolve(import.meta.dirname, "packages/auth/src/index.ts"),
      "@rovixjs/auth-jwt": resolve(import.meta.dirname, "packages/auth-jwt/src/index.ts"),
      "@rovixjs/auth-session": resolve(import.meta.dirname, "packages/auth-session/src/index.ts"),
      "@rovixjs/auth-testing": resolve(import.meta.dirname, "packages/auth-testing/src/index.ts"),
      "@rovixjs/cache": resolve(import.meta.dirname, "packages/cache/src/index.ts"),
      "@rovixjs/storage-redis": resolve(import.meta.dirname, "packages/storage-redis/src/index.ts"),
      "@rovixjs/storage-postgres": resolve(
        import.meta.dirname,
        "packages/storage-postgres/src/index.ts",
      ),
      "@rovixjs/telemetry-opentelemetry": resolve(
        import.meta.dirname,
        "packages/telemetry-opentelemetry/src/index.ts",
      ),
      "@rovixjs/jobs": resolve(import.meta.dirname, "packages/jobs/src/index.ts"),
      "@rovixjs/stream": resolve(import.meta.dirname, "packages/stream/src/index.ts"),
      "@rovixjs/websocket": resolve(import.meta.dirname, "packages/websocket/src/index.ts"),
      "@rovixjs/cli": resolve(import.meta.dirname, "packages/cli/src/index.ts"),
      rovixjs: resolve(import.meta.dirname, "packages/rovixjs/src/index.ts"),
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
