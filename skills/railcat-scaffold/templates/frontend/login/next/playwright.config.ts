import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "./e2e",
  retries: 2,
  use: { baseURL: "http://localhost:3100" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    env: { BETTER_AUTH_SECRET: "playwright-only-secret-0123456789abcdef", DATABASE_URL: "file:./data/e2e.db" },
    command: "bun run build && bun run start -p 3100",
    url: "http://localhost:3100",
    reuseExistingServer: false,
  },
})
