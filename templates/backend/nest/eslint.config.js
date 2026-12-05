import js from "@eslint/js"
import boundaries from "eslint-plugin-boundaries"
import { defineConfig, globalIgnores } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

import { boundariesRules, boundariesSettings } from "./eslint.boundaries.js"

export default defineConfig([
  globalIgnores(["dist", "src/core/database/generated"]),
  {
    files: ["**/*.ts"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.node, ...globals.vitest },
      parserOptions: { projectService: true },
    },
    rules: { "@typescript-eslint/no-floating-promises": "error" },
  },
  {
    files: ["src/**/*.ts"],
    plugins: { boundaries },
    settings: {
      ...boundariesSettings,
      "import/resolver": { typescript: { project: "./tsconfig.json" } },
    },
    rules: boundariesRules,
  },
])
