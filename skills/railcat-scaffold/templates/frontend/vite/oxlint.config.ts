import { defineConfig } from "oxlint"

import { boundaries } from "./oxlint.boundaries.js"

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import", "react"],
  env: { browser: true },
  options: { typeAware: true },
  ignorePatterns: ["dist", "playwright-report", "test-results"],
  overrides: [
    ...boundaries,
    // Named exports only; screens in the pages/views layer are the one default export.
    { files: ["src/**/*.{ts,tsx}"], rules: { "import/no-default-export": "error" } },
    { files: ["src/{pages,views}/**/*Page.tsx"], rules: { "import/no-default-export": "off" } },
  ],
})
