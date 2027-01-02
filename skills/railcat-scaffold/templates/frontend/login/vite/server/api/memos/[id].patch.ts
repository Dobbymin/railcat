import { defineHandler } from "nitro"

import { saveMemo } from "../../memos/index.ts"

export default defineHandler(({ req, context }) =>
  saveMemo(req, context.params?.id ?? "")
)
