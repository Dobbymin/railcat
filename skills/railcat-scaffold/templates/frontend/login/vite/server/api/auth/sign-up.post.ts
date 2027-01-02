import { defineHandler } from "nitro"

import { signUp } from "../../auth/index.ts"

export default defineHandler(({ req }) => signUp(req))
