import { expect, test } from "@playwright/test"

test("creates and reads a memo", async ({ request }) => {
  const response = await request.post("/api/memos", { data: { content: " memo " } })
  expect(response.status()).toBe(201)
  const memo = await response.json()
  expect(memo.content).toBe("memo")
  expect(await (await request.get("/api/memos")).json()).toContainEqual(memo)
})

test("rejects invalid input and JSON", async ({ request }) => {
  for (const data of [{ content: " " }, "{"]) {
    const response = await request.post("/api/memos", { data, headers: { "Content-Type": "application/json" } })
    expect(response.status()).toBe(400)
    expect(await response.json()).toHaveProperty("error")
  }
})

test("unknown API path", async ({ request }) => {
  expect((await request.get("/api/missing")).status()).toBe(404)
})
