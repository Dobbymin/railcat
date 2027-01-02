import { defineHandler } from "nitro"

export default defineHandler(() => Response.json({ error: "요청한 API가 없습니다." }, { status: 404 }))
