import js from "@eslint/js"
import boundaries from "eslint-plugin-boundaries"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import { defineConfig, globalIgnores } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

import { boundariesRules, boundariesSettings } from "./eslint.boundaries.js"

export default defineConfig([
  globalIgnores(["dist", "playwright-report", "test-results"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: { globals: globals.browser },
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      ...boundariesSettings,
      "import/resolver": { typescript: { project: "./tsconfig.app.json" } },
    },
    rules: boundariesRules,
  },
  {
    // Named exports only; screens in the pages/views layer are the one default export.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/{pages,views}/**/*Page.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "ExportDefaultDeclaration", message: "Use a named export. Only src/{pages,views}/**/*Page.tsx default-exports." },
        { selector: "ExportSpecifier[exported.name='default']", message: "Use a named export. Only src/{pages,views}/**/*Page.tsx default-exports." },
      ],
    },
  },
])
