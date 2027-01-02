import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3"

import { PrismaClient } from "./generated/client.ts"
import { databaseUrl } from "./url.ts"

export const dbProvider = "sqlite" as const

export function createClient() {
  if (process.env.VERCEL) {
    throw new Error("Vercel에서는 SQLite 파일에 데이터를 계속 저장할 수 없습니다. 먼저 호스팅형 데이터베이스로 옮겨 주세요.")
  }
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) })
}

const globalDb = globalThis as typeof globalThis & { db?: PrismaClient }
export const db = globalDb.db ?? createClient()
if (process.env.NODE_ENV !== "production") globalDb.db = db
