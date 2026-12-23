// Empties every table, restarts sequences and loads seed.sql: the known state before each server start.
import { readFileSync } from "node:fs"

import { connect, tables } from "./connect.mjs"

const client = await connect()
try {
  const names = await tables(client)
  if (names.length === 0) throw new Error("no tables: apply the original's schema first")
  await client.query(`TRUNCATE ${names.join(", ")} RESTART IDENTITY CASCADE`)
  await client.query(readFileSync(new URL("./seed.sql", import.meta.url), "utf8"))
} finally {
  await client.end()
}
