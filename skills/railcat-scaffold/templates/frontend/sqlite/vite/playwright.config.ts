import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "./e2e",
  retries: 2,
  use: { baseURL: "http://localhost:4173" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    env: { DATABASE_URL: "file:./data/e2e.db", PORT: "4173" },
    command: "bun run build && bun run start",
    url: "http://localhost:4173",
    reuseExistingServer: false,
  },
})
