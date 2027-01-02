import { defineHandler } from "nitro"

import { getMemos } from "../../memos/index.ts"

export default defineHandler(({ req }) => getMemos(req))
