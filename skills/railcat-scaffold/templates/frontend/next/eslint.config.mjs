import boundaries from "eslint-plugin-boundaries"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"
import { defineConfig, globalIgnores } from "eslint/config"

import { boundariesRules, boundariesSettings } from "./eslint.boundaries.js"

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "playwright-report/**", "test-results/**"]),
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      ...boundariesSettings,
      "import/resolver": { typescript: { project: "./tsconfig.json" } },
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
