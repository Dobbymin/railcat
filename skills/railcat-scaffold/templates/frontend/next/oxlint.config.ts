import { defineConfig } from "oxlint"

import { boundaries } from "./oxlint.boundaries.js"

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import", "react", "nextjs", "jsx-a11y"],
  env: { browser: true, node: true },
  options: { typeAware: true },
  ignorePatterns: [".next", "out", "build", "next-env.d.ts", "playwright-report", "test-results"],
  overrides: [
    ...boundaries,
    // Named exports only; screens in the pages/views layer are the one default export.
    { files: ["src/**/*.{ts,tsx}"], rules: { "import/no-default-export": "error" } },
    { files: ["src/{pages,views}/**/*Page.tsx"], rules: { "import/no-default-export": "off" } },
  ],
})
