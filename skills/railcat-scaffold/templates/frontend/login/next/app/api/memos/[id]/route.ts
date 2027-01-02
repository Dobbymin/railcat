import { saveMemo } from "../../../../../server/memos/index.ts"

export const dynamic = "force-dynamic"

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return saveMemo(request, (await params).id)
}
