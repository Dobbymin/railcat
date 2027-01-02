import { getMemos, saveMemo } from "../../../server/memos/index.ts"

export const dynamic = "force-dynamic"

export const GET = getMemos
export function POST(request: Request) {
  return saveMemo(request)
}
