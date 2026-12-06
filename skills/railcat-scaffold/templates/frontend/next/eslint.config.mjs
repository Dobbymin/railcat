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
])
