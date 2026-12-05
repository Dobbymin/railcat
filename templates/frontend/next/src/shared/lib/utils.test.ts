import { describe, expect, it } from "vitest"

import { cn } from "./utils"

describe("cn", () => {
  it("skips empty class names", () => {
    expect(cn("a", undefined, "c")).toBe("a c")
  })
})
