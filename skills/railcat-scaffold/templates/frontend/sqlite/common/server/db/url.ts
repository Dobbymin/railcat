import { existsSync } from "node:fs"

if (existsSync(".env.local")) process.loadEnvFile(".env.local")

export const databaseUrl = process.env.DATABASE_URL ?? "file:./data/app.db"
