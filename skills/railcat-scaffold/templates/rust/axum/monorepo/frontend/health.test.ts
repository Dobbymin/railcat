import { afterEach, describe, expect, it, vi } from "vitest"

import { getHealth } from "./health"

const respond = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))
  )

describe("getHealth", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns DOWN from a 503", async () => {
    respond(503, { status: "DOWN" })
    await expect(getHealth()).resolves.toEqual({ status: "DOWN" })
  })

  it("rejects other errors", async () => {
    respond(502, {})
    await expect(getHealth()).rejects.toThrow("502")
  })
})
