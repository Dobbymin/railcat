/// <reference types="vitest/config" />
import { resolve } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { nitro } from "nitro/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss(), nitro({ serverDir: "./server" })],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts"],
    globalSetup: "./server/test/setup.ts",
    env: { DATABASE_URL: "file:./data/test.db" },
  },
})
