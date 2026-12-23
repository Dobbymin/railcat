const LOCAL = ["localhost", "127.0.0.1", "[::1]"]

/** The reset wipes every table, so only a local database named `*_test` is accepted. */
export function assertTestDatabase(url) {
  if (!url) throw new Error("DATABASE_URL is not set")
  const { hostname, pathname, searchParams } = new URL(url)
  // pg lets `?host=` override the host in the URL
  if (!LOCAL.includes(hostname) || searchParams.has("host") || !pathname.endsWith("_test")) {
    throw new Error("refusing: DATABASE_URL must be a local database whose name ends in _test")
  }
  return url
}

export async function connect() {
  const connectionString = assertTestDatabase(process.env.DATABASE_URL)
  const { default: pg } = await import("pg")
  const client = new pg.Client({ connectionString })
  await client.connect()
  return client
}

/** Quoted names of the app's tables, without migration history. */
export async function tables(client) {
  const { rows } = await client.query(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
       AND tablename NOT IN ('_prisma_migrations', '_sqlx_migrations')
     ORDER BY 1`,
  )
  return rows.map((row) => row.name)
}
