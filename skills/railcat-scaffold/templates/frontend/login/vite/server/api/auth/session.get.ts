import { defineHandler } from "nitro"

import { session } from "../../auth/index.ts"

export default defineHandler(({ req }) => session(req))
