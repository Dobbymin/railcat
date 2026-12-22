import { type Page, expect, test } from "@playwright/test"

// The UI runs in a plain browser, so `invoke` is mocked. No real window is involved.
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
