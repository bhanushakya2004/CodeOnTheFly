import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@codeonthefly/shared": path.resolve(
        import.meta.dirname,
        "packages/shared/src/index.ts",
      ),
      "@codeonthefly/capability-gateway": path.resolve(
        import.meta.dirname,
        "packages/capability-gateway/src/index.ts",
      ),
      "@codeonthefly/agent-host": path.resolve(
        import.meta.dirname,
        "packages/agent-host/src/index.ts",
      ),
    },
  },
  test: {
    globals: false,
    environment: "node",
    include: ["packages/*/tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json-summary"],
      include: [
        "packages/shared/src/**/*.ts",
        "packages/capability-gateway/src/**/*.ts",
        "packages/agent-host/src/**/*.ts",
      ],
      exclude: [
        "packages/*/src/**/index.ts",
        "packages/*/src/**/types.ts",
        "**/*.d.ts",
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        statements: 80,
      },
    },
  },
});
