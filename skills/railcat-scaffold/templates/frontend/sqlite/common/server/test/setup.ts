import { execFileSync } from "node:child_process"
import { rmSync } from "node:fs"

export default function setup() {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync("data/test.db" + suffix, { force: true })
  }
  execFileSync("bunx", ["--no-install", "prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: "file:./data/test.db" },
  })
}
