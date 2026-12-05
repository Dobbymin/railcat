import { describe, expect, it } from "vitest"

import { parseHealth } from "./health"

describe("parseHealth", () => {
  it("accepts the backend health shape from @PROJECT/shared", () => {
    expect(parseHealth({ status: "UP" })).toEqual({ status: "UP" })
  })

  it("rejects an unknown status", () => {
    expect(() => parseHealth({ status: "OK" })).toThrow()
  })
})
