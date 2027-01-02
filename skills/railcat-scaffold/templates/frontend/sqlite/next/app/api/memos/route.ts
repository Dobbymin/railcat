import { createMemo, listMemos } from "../../../server/memos/index.ts"

export const dynamic = "force-dynamic"

export async function GET() {
  return Response.json(await listMemos())
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => null)
  const memo = await createMemo(input)
  if (!memo) return Response.json({ error: "내용을 1~1000자로 입력해 주세요." }, { status: 400 })
  return Response.json(memo, { status: 201 })
}
