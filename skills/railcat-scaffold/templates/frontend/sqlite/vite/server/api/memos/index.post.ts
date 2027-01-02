import { defineHandler } from "nitro"

import { createMemo } from "../../memos/index.ts"

export default defineHandler(async ({ req: request }) => {
  const input = await request.json().catch(() => null)
  const memo = await createMemo(input)
  if (!memo) return Response.json({ error: "내용을 1~1000자로 입력해 주세요." }, { status: 400 })
  return Response.json(memo, { status: 201 })
})
