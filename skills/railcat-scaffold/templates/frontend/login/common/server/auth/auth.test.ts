import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest"

import { db } from "../db/index.ts"
import { getMemos, saveMemo } from "../memos/index.ts"
import { session, signIn, signOut, signUp } from "./index.ts"

const password = "  password-marker-187  "
const credentials = { username: "Sample_1", password }
const origin = "http://localhost:4173"

function request(body?: object, cookie = "", source = origin, ip = "") {
  return new Request(origin, {
    method: body ? "POST" : "GET",
    headers: {
      origin: source,
      cookie,
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  })
}

function cookie(response: Response) {
  return response.headers.getSetCookie()[0].split(";")[0]
}

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "vitest-only-secret-0123456789abcdef")
  vi.stubEnv("BETTER_AUTH_URL", "")
  await db.rateLimit.deleteMany()
  await db.user.deleteMany({
    where: { username: { in: ["sample_1", "second"] } },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
afterAll(() => db.$disconnect())

it("keeps the internal email, password and token private", async () => {
  const logs = (["error", "warn", "info", "log"] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => {})
  )
  const signup = await signUp(
    request({ ...credentials, email: "client@example.org", name: "client" })
  )
  expect(signup.status).toBe(201)
  const user = await db.user.findUniqueOrThrow({
    where: { username: "sample_1" },
  })
  expect(user.name).toBe(credentials.username)
  expect(user.email).toMatch(/^[a-f0-9-]{36}@users\.invalid$/)
  const expected = { id: user.id, username: "sample_1" }
  expect(await signup.json()).toEqual(expected)
  expect(signup.headers.get("set-cookie")).toMatch(/HttpOnly/i)
  expect(signup.headers.get("set-cookie")).toMatch(/SameSite=Lax/i)
  expect(signup.headers.get("set-cookie")).not.toMatch(/Secure/i)
  const login = await signIn(request(credentials))
  expect(login.status).toBe(200)
  expect(await login.json()).toEqual(expected)
  expect(
    await (await session(request(undefined, cookie(login)))).json()
  ).toEqual(expected)
  expect((await signUp(request(credentials))).status).toBe(409)
  expect(
    (await signIn(request({ ...credentials, password: password.trim() })))
      .status
  ).toBe(401)
  const rows = await Promise.all([
    db.user.findMany(),
    db.session.findMany(),
    db.account.findMany(),
    db.verification.findMany(),
    db.rateLimit.findMany(),
    db.memo.findMany(),
  ])
  expect(
    JSON.stringify(rows, (_, value) =>
      typeof value === "bigint" ? String(value) : value
    )
  ).not.toContain(password.trim())
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(
    password.trim()
  )
})

it("rejects case variants and concurrent duplicate signups", async () => {
  const results = await Promise.all([
    signUp(request(credentials)),
    signUp(request(credentials)),
  ])
  expect(
    results.map((response) => response.status).sort((a, b) => a - b)
  ).toEqual([201, 409])
  expect(
    (await signUp(request({ ...credentials, username: "SAMPLE_1" }))).status
  ).toBe(409)
  expect(
    await db.account.count({ where: { user: { username: "sample_1" } } })
  ).toBe(1)
})

it("returns the same error for a wrong password, unknown or malformed username", async () => {
  await signUp(request(credentials))
  const errors = []
  for (const input of [
    { ...credentials, password: "wrong_password" },
    { ...credentials, username: "missing" },
    { ...credentials, username: "!" },
  ]) {
    const response = await signIn(request(input))
    expect(response.status).toBe(401)
    errors.push(await response.text())
  }
  expect(new Set(errors).size).toBe(1)
})

it("invalidates old cookies after logout and expiry", async () => {
  const first = cookie(await signUp(request(credentials)))
  const logout = await signOut(request({}, first))
  expect(logout.status).toBe(204)
  expect(logout.headers.getSetCookie().length).toBeGreaterThan(1)
  expect((await session(request(undefined, first))).status).toBe(401)
  const second = cookie(await signIn(request(credentials)))
  await db.session.updateMany({
    where: { user: { username: "sample_1" } },
    data: { expiresAt: new Date(0) },
  })
  expect((await session(request(undefined, second))).status).toBe(401)
})

it("renews the session cookie after a day", async () => {
  const token = cookie(await signUp(request(credentials)))
  await db.session.updateMany({
    where: { user: { username: "sample_1" } },
    data: { expiresAt: new Date(Date.now() + 5 * 86400000) },
  })
  const response = await session(request(undefined, token))
  expect(response.status).toBe(200)
  expect(response.headers.get("set-cookie")).toContain("Max-Age=604800")
})

it("blocks other origins and invalid signup input", async () => {
  for (const action of [signUp, signIn]) {
    expect(
      (await action(request(credentials, "", "https://other.example"))).status
    ).toBe(403)
  }
  for (const input of [
    { username: "ab", password },
    { ...credentials, password: "short" },
  ]) {
    expect((await signUp(request(input))).status).toBe(400)
  }
})

it("uses the configured HTTPS origin and secure cookies", async () => {
  const https = "https://example.org"
  vi.stubEnv("BETTER_AUTH_URL", https)
  expect((await signUp(request(credentials))).status).toBe(403)
  const response = await signUp(request(credentials, "", https))
  expect(response.status).toBe(201)
  expect(response.headers.get("set-cookie")).toMatch(/Secure/i)
})

it("limits login attempts across forwarded IPs", async () => {
  for (let i = 1; i <= 6; i++) {
    const response = await signIn(
      request(credentials, "", origin, "192.0.2." + i)
    )
    expect(response.status).toBe(i === 6 ? 429 : 401)
  }
})

it("rejects missing and short secrets", async () => {
  for (const secret of [undefined, "short"]) {
    vi.stubEnv("BETTER_AUTH_SECRET", secret)
    expect((await signUp(request(credentials))).status).toBe(500)
  }
})

it("isolates memo requests by session", async () => {
  expect((await getMemos(request())).status).toBe(401)
  expect((await saveMemo(request({ content: "memo" }))).status).toBe(401)
  const first = cookie(await signUp(request(credentials)))
  const second = cookie(
    await signUp(request({ ...credentials, username: "second" }))
  )
  const created = await saveMemo(
    request({ content: "memo", userId: "other" }, first)
  )
  expect(created.status).toBe(201)
  const memo = await db.memo.findFirstOrThrow({
    where: { user: { username: "sample_1" } },
  })
  expect(await (await getMemos(request(undefined, first))).json()).toEqual([
    JSON.parse(JSON.stringify(memo)),
  ])
  expect(await (await getMemos(request(undefined, second))).json()).toEqual([])
  const update = { content: "changed", userId: memo.userId }
  const denied = await saveMemo(request(update, second), memo.id)
  const missing = await saveMemo(request(update, first), "missing")
  expect(denied.status).toBe(404)
  expect(await denied.text()).toBe(await missing.text())
  expect(
    (await saveMemo(request(update, first, "https://other.example"), memo.id))
      .status
  ).toBe(403)
  expect(
    (await db.memo.findUniqueOrThrow({ where: { id: memo.id } })).content
  ).toBe("memo")
  expect((await saveMemo(request(update, first), memo.id)).status).toBe(204)
})
