import { afterAll, expect, it } from "vitest"

import { createClient, db } from "../db/index.ts"
import { databaseUrl } from "../db/url.ts"
import { createMemo, listMemos } from "./index.ts"

expect(databaseUrl).toBe("file:./data/test.db")
afterAll(() => db.$disconnect())

it("trims content and checks its length", async () => {
  for (const content of [" ", "a".repeat(1001), 42]) {
    expect(createMemo({ content })).toBeNull()
  }
  const content = "a".repeat(1000)
  expect(await createMemo({ content: " " + content + " " })).toMatchObject({ content })
})

it("lists newest first, then by id", async () => {
  await db.memo.deleteMany()
  const createdAt = new Date("2000-01-01T00:00:00.000Z")
  for (const id of ["b", "a"]) {
    await db.memo.create({ data: { id, content: id, createdAt } })
  }
  const newest = await createMemo({ content: "new" })
  expect((await listMemos()).slice(0, 3).map((row) => row.id)).toEqual([newest?.id, "a", "b"])
})

it("reads the same row from a new client", async () => {
  const row = await createMemo({ content: "saved" })
  const other = createClient()
  try {
    expect(await other.memo.findUniqueOrThrow({ where: { id: row?.id } })).toEqual(row)
  } finally {
    await other.$disconnect()
  }
})
