import { defineHandler } from "nitro"

import { listMemos } from "../../memos/index.ts"

export default defineHandler(() => listMemos())
