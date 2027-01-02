import { z } from "zod"

import { checkMutation, currentUser } from "../auth/index.ts"
import { db } from "../db/index.ts"

const memo = z.object({ content: z.string().trim().min(1).max(1000) })

export function listMemos(userId: string) {
  return db.memo.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  })
}

export function createMemo(userId: string, input: unknown) {
  const result = memo.safeParse(input)
  return result.success
    ? db.memo.create({ data: { ...result.data, userId } })
    : null
}

export function updateMemo(userId: string, id: string, input: unknown) {
  const result = memo.safeParse(input)
  return result.success
    ? db.memo.updateMany({ where: { id, userId }, data: result.data })
    : null
}

export async function getMemos(request: Request) {
  const user = await currentUser(request)
  if (user instanceof Response) return user
  return Response.json(await listMemos(user.id), {
    headers: { "cache-control": "no-store" },
  })
}

export async function saveMemo(request: Request, id?: string) {
  const user = await currentUser(request)
  if (user instanceof Response) return user
  const rejected = checkMutation(request)
  if (rejected) return rejected
  const input = await request.json().catch(() => null)
  if (id !== undefined) {
    const updated = await updateMemo(user.id, id, input)
    if (updated) {
      if (!updated.count)
        return Response.json(
          { error: "메모를 찾을 수 없어요." },
          { status: 404 }
        )
      return new Response(null, { status: 204 })
    }
  } else {
    const created = await createMemo(user.id, input)
    if (created) return Response.json(created, { status: 201 })
  }
  return Response.json(
    { error: "내용을 1~1000자로 입력해 주세요." },
    { status: 400 }
  )
}
