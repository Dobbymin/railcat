import fs from "node:fs"
import path from "node:path"

// shortcut: checks literal keys and paths, matches String fields by name across models, skips computed queries and aliases. Use a type-aware AST check when queries are built dynamically.
function report(file, source, offset, rule, alternative) {
  const line = source.slice(0, offset).split("\n").length
  console.error(`${file}:${line} ${rule}: ${alternative}`)
  process.exitCode = 1
}

const schemaFile = "prisma/schema.prisma"
const schema = fs.readFileSync(schemaFile, "utf8").replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (part) =>
  part.replace(/[^\n]/g, " "),
)
const strings = new Set()
for (const match of schema.matchAll(/\b(\w+)\s+String\b/g)) strings.add(match[1])

for (const [pattern, alternative] of [
  [/@db\.\w+/g, "Prisma 기본 타입을 쓰세요."],
  [/\bDecimal\b/g, "금액은 최소 단위로 환산해 Int에 저장하세요."],
  [/\bJson\b/g, "컬럼을 나누거나 zod로 검증한 String을 쓰세요."],
  [/\b(?:String|Int|BigInt|Float|Boolean|DateTime|Bytes|Decimal|Json)\s*\[\]/g, "별도 모델에 한 행씩 저장하세요."],
  [/\bautoincrement\s*\(/g, "String @id @default(uuid())를 쓰세요."],
  [/\bdbgenerated\s*\(/g, "Prisma 기본값을 쓰거나 서버에서 값을 지정하세요."],
  [/\bUnsupported\b/g, "두 DB가 지원하는 기본 타입을 쓰세요."],
]) {
  for (const match of schema.matchAll(pattern)) report(schemaFile, schema, match.index, match[0], alternative)
}

function check(file) {
  const source = fs.readFileSync(file, "utf8")
  const tokens = Array.from(source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|(["'])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\.|[^\\`])*`|[\w$]+|[^\s]/g))
    .filter(([token]) => !token.startsWith("//") && !token.startsWith("/*"))
  const client = file.startsWith("src/") || (file.startsWith("app/") && /^["']use client["']$/.test(tokens[0]?.[0]))
  const server = path.resolve("server")
  const stack = []
  let ordering = false
  let field
  for (const [i, match] of tokens.entries()) {
    const [token] = match
    const prev = tokens[i - 1]?.[0]
    const next = tokens[i + 1]?.[0]
    const key = token.replace(/^["']|["']$/g, "")
    const fail = (rule, fix) => report(file, source, match.index, rule, fix)

    if (client && /^["'`](\.|@\/)/.test(token) && (prev === "from" || prev === "import" || (prev === "(" && tokens[i - 2]?.[0] === "import"))) {
      const spec = token.slice(1, -1)
      const target = spec.startsWith("@/") ? path.resolve("src", spec.slice(2)) : path.resolve(path.dirname(file), spec)
      if (target === server || target.startsWith(server + path.sep)) fail("server import", "API를 통해 서버에 요청하세요.")
    }
    if (client) continue // queries run only on the server
    if (/^\$(?:queryRaw|executeRaw)(?:Unsafe)?$/.test(token) ||
        (prev === "." && tokens[i - 2]?.[0] === "Prisma" && /^(sql|raw)$/.test(token))) {
      fail(token, "Prisma 모델의 조회와 변경 메서드를 쓰세요.")
    }
    if (token === "{" || token === "[") {
      stack.push({ ordering, field })
      const name = prev === ":" ? tokens[i - 2]?.[0].replace(/^["']|["']$/g, "") : undefined
      if (name !== "not") field = name
      ordering ||= field === "orderBy"
    }
    if (token === "}" || token === "]") ({ ordering, field } = stack.pop() ?? {})
    if (next !== ":" || (prev && !"{,".includes(prev))) continue
    if (key === "mode" && /^["'`]insensitive["'`]$/.test(tokens[i + 2]?.[0])) fail(key, "소문자로 변환한 Normalized 컬럼을 검색하세요.")
    if (key === "skipDuplicates") fail(key, "고유 제약과 upsert를 쓰세요.")
    if (/^(contains|startsWith|endsWith)$/.test(key)) {
      if (!field?.endsWith("Normalized")) fail(key, "소문자로 변환한 Normalized 컬럼을 검색하세요.")
    }
    if (ordering && strings.has(key) && key !== "id" && !key.endsWith("Normalized")) {
      fail("orderBy " + key, "소문자로 변환한 Normalized 컬럼으로 정렬하세요.")
    }
  }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory() && !["generated", "test", "tests", "__tests__"].includes(entry.name)) walk(file)
    if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(file) && !/\.(test|spec)\./.test(file)) check(file)
  }
}

for (const dir of ["server", "app", "src"]) walk(dir)
