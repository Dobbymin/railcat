import { defineConfig } from "prisma/config"

// Prisma does not load env files; .env.local holds local values (never committed)
try {
  process.loadEnvFile(".env.local")
} catch {
  // CI and production pass DATABASE_URL directly
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL },
})
