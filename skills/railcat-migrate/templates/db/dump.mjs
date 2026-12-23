// Prints every row of every table, one JSON object per line: what the replay compares after each request.
import { connect, tables } from "./connect.mjs"

const client = await connect()
try {
  for (const name of await tables(client)) {
    console.log(name)
    const { rows } = await client.query(`SELECT to_jsonb(t)::text AS row FROM ${name} t ORDER BY 1`)
    for (const { row } of rows) console.log(row)
  }
} finally {
  await client.end()
}
