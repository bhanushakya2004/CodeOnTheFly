import js from "@eslint/js";
import tseslint from "typescript-eslint";

const sharedTypeScriptRules = {
  "@typescript-eslint/no-unused-vars": [
    "error",
    { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
  ],
  "@typescript-eslint/consistent-type-imports": [
    "error",
    { prefer: "type-imports", fixStyle: "inline-type-imports" },
  ],
  "@typescript-eslint/no-floating-promises": "error",
  "@typescript-eslint/no-misused-promises": "error",
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      "data/**",
      "docs/**",
      ".archify/**",
      "packages/codemode-worker/scripts/**",
    ],
  },
  js.configs.recommended,
  {
    files: [
      "vitest.config.ts",
      "packages/shared/**/*.ts",
      "packages/capability-gateway/**/*.ts",
      "packages/agent-host/**/*.ts",
      "packages/codemode-worker/tests/**/*.ts",
    ],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.eslint.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: sharedTypeScriptRules,
  },
  {
    files: ["packages/codemode-worker/src/**/*.ts"],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: "./packages/codemode-worker/tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: sharedTypeScriptRules,
  },
  {
    files: ["packages/web-ui/**/*.ts", "packages/web-ui/**/*.tsx"],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: "./packages/web-ui/tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: sharedTypeScriptRules,
  },
);
