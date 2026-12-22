import { type Page, expect, test } from "@playwright/test"
import { loadEnv } from "vite"

// what the production build under test was given (.env.production, or the environment)
const apiOrigin = new URL(loadEnv("production", ".", "VITE_").VITE_API_URL).origin

// The UI runs in a plain browser, so `invoke` and the HTTP API are mocked. No window or server is involved.
const mockGreet = (page: Page, result: { ok: string } | { error: string }) =>
  page.addInitScript((mocked) => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: (command: string) => {
          if (command !== "greet") return Promise.reject(new Error(`not mocked: ${command}`))
          return "ok" in mocked ? Promise.resolve(mocked.ok) : Promise.reject(mocked.error)
        },
      },
    })
  }, result)

test("home shows the command result", async ({ page }) => {
  await mockGreet(page, { ok: "Hello, mock!" })
  await page.goto("/")
  await expect(page.getByRole("status")).toHaveText("Hello, mock!")
})

test("home shows the command error", async ({ page }) => {
  await mockGreet(page, { error: "name must not be empty" })
  await page.goto("/")
  await expect(page.getByRole("alert")).toHaveText("name must not be empty")
})

for (const [name, status, body] of [
  ["UP", 200, { status: "UP" }],
  ["DOWN", 503, { status: "DOWN" }],
  ["DOWN when unreachable", 0, null],
] as const) {
  test(`home shows the server ${name}`, async ({ page }) => {
    await mockGreet(page, { ok: "Hello, mock!" })
    const origins: string[] = []
    await page.route("**/api/health", (route) => {
      origins.push(new URL(route.request().url()).origin)
      return status === 0
        ? route.abort()
        : route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*" } })
    })
    await page.goto("/")
    await expect(page.getByTestId("server")).toHaveText(`서버: ${name.split(" ")[0]}`)
    expect(origins).toContain(apiOrigin)
    expect(origins.every((origin) => origin === apiOrigin)).toBe(true)
  })
}
