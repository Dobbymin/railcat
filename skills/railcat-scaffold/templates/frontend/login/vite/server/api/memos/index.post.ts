import { defineHandler } from "nitro"

import { saveMemo } from "../../memos/index.ts"

export default defineHandler(({ req }) => saveMemo(req))
