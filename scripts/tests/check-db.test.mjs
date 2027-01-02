import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../../skills/railcat-scaffold/templates/frontend/sqlite/common/scripts/check-db.mjs", import.meta.url));
const schema = "prisma/schema.prisma";
const server = "server/queries.ts";

function run(t, files) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-check-db-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const [file, text] of Object.entries({
    [schema]: 'datasource db { provider = "postgresql" }\nmodel Item { id String @id name String nameNormalized String }',
    ...files,
  })) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  }
  return spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
}

test("portable queries, comments, server imports and ordinary methods", (t) => {
  const result = run(t, {
    [server]: `// db.$queryRaw
      /* mode: "insensitive" */
      const label = "Prisma.sql"
      list.includes("x")
      label.startsWith("a")
      label.endsWith("b")
      const isUnsafe = ok ? contains : other
      db.item.findMany({
        where: { nameNormalized: { contains: "a", startsWith: "a", endsWith: "a", not: { contains: "b" } } },
        orderBy: [{ nameNormalized: "asc" }, { id: "desc" }]
      })`,
    "app/page.tsx": 'import { db } from "../server/db/index.ts"',
    "server/db/generated/client.ts": "db.$executeRaw",
    "server/test/fixture.ts": "Prisma.raw",
    "src/text.tsx": "const a = <p>don't</p>\nconst b = <p>it's mode</p>",
    "src/filter.ts": 'type Filter = { contains: string }; const sort = { orderBy: { name: "asc" } }; const isUnsafe = 1',
    "src/example.test.ts": 'import "../../server/db"',
    "app/client.tsx": '"use client"; import "./server/db"',
  });
  assert.equal(result.status, 0, result.stderr);
});

for (const [file, code] of [
  ...["name String @db.Text", "n Decimal", "data Json", "tags String[]", "n Int @default(autoincrement())",
    'value String @default(dbgenerated("x"))', 'field Unsupported("text")'].map((field) => [schema, "model X { " + field + " }"]),
  ...["db.$queryRaw", "db.$executeRaw", "db.$queryRawUnsafe", "db.$executeRawUnsafe", "Prisma.sql", "Prisma.raw",
    'mode: "insensitive"', "skipDuplicates: true", 'name: { contains: "x" }', 'name: { startsWith: "x" }',
    'name: { endsWith: "x" }', 'orderBy: [{ name: "asc" }]'].map((query) => [server, query]),
  ["src/ui.ts", 'import { db } from "../server/db"'],
  ["src/nested/ui.ts", 'import("../../server/db")'],
  ["src/ui.ts", 'export * from "../server/db"'],
  ["src/ui.ts", 'import type { Memo } from "../server/memos"'],
  ["src/ui.ts", 'import { db } from "@/../server/db"'],
  [server, 'name: { not: { contains: "x" } }'],
  ["app/client.tsx", "'use client'; import '../server/db'"],
]) {
  test("rejects " + code, (t) => {
    const result = run(t, { [file]: "// comment\n" + code });
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(file + ":2 "), result.stderr);
    assert.match(result.stderr, /[가-힣]/);
  });
}
