import { z } from "zod"

import { db } from "../db/index.ts"

const memo = z.object({ content: z.string().trim().min(1).max(1000) })

export function listMemos() {
  return db.memo.findMany({ orderBy: [{ createdAt: "desc" }, { id: "asc" }] })
}

export function createMemo(input: unknown) {
  const result = memo.safeParse(input)
  return result.success ? db.memo.create({ data: result.data }) : null
}
