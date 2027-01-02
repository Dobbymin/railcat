import { resolve } from "node:path"

import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts"],
    globalSetup: "./server/test/setup.ts",
    env: { DATABASE_URL: "file:./data/test.db" },
  },
})
