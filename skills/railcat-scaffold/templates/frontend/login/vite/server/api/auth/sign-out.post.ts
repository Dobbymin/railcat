import { defineHandler } from "nitro"

import { signOut } from "../../auth/index.ts"

export default defineHandler(({ req }) => signOut(req))
