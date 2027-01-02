import { defineHandler } from "nitro"

import { signIn } from "../../auth/index.ts"

export default defineHandler(({ req }) => signIn(req))
