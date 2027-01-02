import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { username } from "better-auth/plugins"
import { randomUUID } from "node:crypto"
import { z } from "zod"

import { db, dbProvider } from "../db/index.ts"

const credentials = z.object({
  username: z.string().regex(/^[a-zA-Z0-9_.]{3,30}$/),
  password: z.string().min(8).max(128),
})
const publicUser = z.object({ id: z.string(), username: z.string() })
const authResult = z.object({
  user: publicUser.optional(),
  code: z.string().optional(),
})
const limit = { window: 60, max: 5 }

function createAuth(baseURL: string, secret: string) {
  return betterAuth({
    baseURL,
    secret,
    database: prismaAdapter(db, { provider: dbProvider, transaction: true }),
    emailAndPassword: { enabled: true },
    disabledPaths: ["/sign-in/email"],
    plugins: [username({ displayUsername: false })],
    session: {
      expiresIn: 7 * 86400,
      updateAge: 86400,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: { "/sign-up/email": limit, "/sign-in/username": limit },
    },
    advanced: {
      useSecureCookies: baseURL.startsWith("https://"),
      // shortcut: 호스팅할 때는 프록시가 검증한 IP 헤더를 지정하세요.
      ipAddress: { ipAddressHeaders: [] },
    },
    logger: {
      level: "error",
      log(level, message) {
        if (level === "error") console.error(message.split(":")[0])
      },
    },
  })
}

let cached:
  | { baseURL: string; secret: string; auth: ReturnType<typeof createAuth> }
  | undefined

function origin(request: Request) {
  const host = request.headers.get("host") ?? new URL(request.url).host
  return new URL(process.env.BETTER_AUTH_URL || "http://" + host).origin
}

export function checkMutation(request: Request, json = true) {
  const source = request.headers.get("origin")
  const site = request.headers.get("sec-fetch-site")
  if (
    (source && source !== origin(request)) ||
    (site && site !== "same-origin")
  ) {
    return error(403, "다른 출처에서 보낸 요청은 허용하지 않아요.")
  }
  if (
    json &&
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  ) {
    return error(400, "JSON 형식으로 보내 주세요.")
  }
}

function error(status: number, message: string, headers?: Headers) {
  return Response.json({ error: message }, { status, headers })
}

async function handle(request: Request, path: string, body?: object) {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret || secret.length < 32) {
    console.error(
      "openssl rand -hex 32로 비밀값을 만들어 .env.local의 BETTER_AUTH_SECRET에 넣어 주세요."
    )
    return error(500, "서버에서 인증 설정을 확인해 주세요.")
  }
  const baseURL = origin(request)
  if (cached?.baseURL !== baseURL || cached.secret !== secret) {
    cached = { baseURL, secret, auth: createAuth(baseURL, secret) }
  }
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.set("content-type", "application/json")
  const response = await cached.auth.handler(
    new Request(baseURL + "/api/auth" + path, {
      method: body ? "POST" : "GET",
      headers,
      body: JSON.stringify(body),
    })
  )
  const cookies = new Headers({ "cache-control": "no-store" })
  for (const cookie of response.headers.getSetCookie())
    cookies.append("set-cookie", cookie)
  if (response.status === 429)
    return error(
      429,
      "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.",
      cookies
    )
  if (response.status === 403)
    return error(403, "다른 출처에서 보낸 요청은 허용하지 않아요.", cookies)
  if (response.ok && path === "/sign-out")
    return new Response(null, { status: 204, headers: cookies })

  const result = authResult.parse(
    (await response.json().catch(() => null)) ?? {}
  )
  if (response.ok && result?.user) {
    return Response.json(result.user, {
      status: path === "/sign-up/email" ? 201 : 200,
      headers: cookies,
    })
  }
  if (
    path === "/sign-up/email" &&
    (result.code === "USERNAME_IS_ALREADY_TAKEN" ||
      (result.code === "FAILED_TO_CREATE_USER" &&
        (await db.user.findUnique({
          where: { username: credentials.parse(body).username.toLowerCase() },
        }))))
  ) {
    return error(409, "이미 사용 중인 아이디예요.", cookies)
  }
  if (path === "/sign-in/username" && response.status < 500) {
    return error(401, "아이디 또는 비밀번호가 올바르지 않아요.", cookies)
  }
  if (
    (response.ok || response.status === 401) &&
    path.startsWith("/get-session")
  ) {
    return error(401, "로그인해 주세요.", cookies)
  }
  return error(500, "인증 요청을 처리하지 못했어요.", cookies)
}

async function authenticate(request: Request, signup: boolean) {
  const rejected = checkMutation(request)
  if (rejected) return rejected
  const data = await request.json().catch(() => null)
  const input = credentials.safeParse(data)
  if (!input.success) {
    if (
      !signup &&
      input.error.issues.some(
        (issue) =>
          issue.path[0] === "username" && issue.code === "invalid_format"
      )
    ) {
      return handle(request, "/sign-in/username", {
        username: "",
        password: "",
      })
    }
    return error(
      400,
      "아이디는 영문, 숫자, _, .로 3~30자, 비밀번호는 8~128자로 입력해 주세요."
    )
  }
  const { username, password } = input.data
  if (signup) {
    return handle(request, "/sign-up/email", {
      username,
      password,
      name: username,
      email: randomUUID() + "@users.invalid",
    })
  }
  return handle(request, "/sign-in/username", input.data)
}

export function signUp(request: Request) {
  return authenticate(request, true)
}

export function signIn(request: Request) {
  return authenticate(request, false)
}

export function signOut(request: Request) {
  return checkMutation(request, false) ?? handle(request, "/sign-out", {})
}

export function session(request: Request) {
  return handle(request, "/get-session")
}

export async function currentUser(request: Request) {
  const response = await handle(request, "/get-session?disableRefresh=true")
  return response.ok ? publicUser.parse(await response.json()) : response
}
