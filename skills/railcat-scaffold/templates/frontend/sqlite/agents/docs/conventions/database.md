---
type: convention
status: approved
version: 1
related: [prisma/schema.prisma, scripts/check-db.mjs]
updated: YYYY-MM-DD
---

# Database

The SQLite file is for this computer only. Before publishing, move the data to hosted Postgres.

## Types
| Use | Replace |
|---|---|
| `String @id @default(uuid())` | Auto-incrementing IDs |
| `String`, `Boolean`, `Int`, `BigInt`, `Float`, `Bytes` | Native types (`@db.*`), `Unsupported` |
| `Int` in the smallest unit (e.g. cents) | `Decimal` or floating-point money |
| `DateTime` | Date strings |
| Separate columns or a `String` validated with zod | `Json` |
| Related rows | Scalar lists |

Use Prisma defaults or set values in server code. Avoid `dbgenerated`.

## Queries
- Use Prisma model methods. Avoid raw SQL, `mode: "insensitive"` and `skipDuplicates`.
- Store a lower-case copy (e.g. `nameNormalized`) on every write. Use it for search and sorting. SQLite LIKE ignores ASCII case. Postgres LIKE respects it. Collation also differs.
- End every `orderBy` with a unique tie-breaker such as `id`. Set `nulls: "first"` or `nulls: "last"` explicitly for nullable fields.
- Compare dates as `DateTime` in UTC with millisecond precision.

## Writes
- Use unique constraints and atomic `increment` for counters. Avoid read-then-write.
- Keep transactions short. SQLite has one writer at a time.
- Run `bun run db:migrate --name <name>` for each schema change. Keep applied migrations intact.

## Remove the Memo sample
Delete `server/memos/`, `e2e/memos.spec.ts` and the memo routes (`server/api/memos/` or `app/api/memos/`). Keep the API fallback. Back up any rows you need, remove `Memo` from the schema and run `bun run db:migrate --name remove_memo`. Run `bunx prisma generate` to refresh the client.
