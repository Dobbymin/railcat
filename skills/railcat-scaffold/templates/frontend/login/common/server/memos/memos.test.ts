import { afterAll, beforeAll, expect, it, vi } from "vitest"

import { createClient, db } from "../db/index.ts"
import { databaseUrl } from "../db/url.ts"
import { createMemo, listMemos, updateMemo } from "./index.ts"

expect(databaseUrl).toBe("file:./data/test.db")
const userId = "memo-owner"
beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "vitest-only-secret-0123456789abcdef")
  await db.user.create({
    data: {
      id: userId,
      name: userId,
      username: "memo_owner",
      email: "memo@users.invalid",
    },
  })
})
afterAll(async () => {
  await db.user.delete({ where: { id: userId } })
  await db.$disconnect()
  vi.unstubAllEnvs()
})

it("trims content and checks its length", async () => {
  for (const content of [" ", "a".repeat(1001), 42]) {
    expect(createMemo(userId, { content })).toBeNull()
  }
  const content = "a".repeat(1000)
  expect(
    await createMemo(userId, { content: " " + content + " " })
  ).toMatchObject({ content })
})

it("lists newest first, then by id", async () => {
  await db.memo.deleteMany({ where: { userId } })
  const createdAt = new Date("2000-01-01T00:00:00.000Z")
  for (const id of ["b", "a"]) {
    await db.memo.create({ data: { id, userId, content: id, createdAt } })
  }
  const newest = await createMemo(userId, { content: "new" })
  expect((await listMemos(userId)).slice(0, 3).map((row) => row.id)).toEqual([
    newest?.id,
    "a",
    "b",
  ])
})

it("reads the same row from a new client", async () => {
  const row = await createMemo(userId, { content: "saved" })
  const other = createClient()
  try {
    expect(
      await other.memo.findUniqueOrThrow({ where: { id: row?.id } })
    ).toEqual(row)
  } finally {
    await other.$disconnect()
  }
})

it("scopes updates to the owner", async () => {
  const row = await createMemo(userId, { content: "old" })
  expect(await updateMemo("other", row!.id, { content: "new" })).toEqual({
    count: 0,
  })
  expect(await updateMemo(userId, row!.id, { content: "  new  " })).toEqual({
    count: 1,
  })
  expect(await listMemos(userId)).toContainEqual({ ...row, content: "new" })
})
