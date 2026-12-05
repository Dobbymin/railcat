import { ServiceUnavailableException } from "@nestjs/common"

import type { PrismaService } from "../../core/database/prisma.service.js"
import { HealthService } from "./health.service.js"

const serviceWith = (queryRaw: () => Promise<unknown>) =>
  new HealthService({ $queryRaw: queryRaw } as unknown as PrismaService)

describe("HealthService", () => {
  it("returns UP when the database answers", async () => {
    await expect(serviceWith(async () => 1).check()).resolves.toEqual({ status: "UP" })
  })

  it("throws 503 when the database fails", async () => {
    const failing = serviceWith(async () => {
      throw new Error("down")
    })
    await expect(failing.check()).rejects.toBeInstanceOf(ServiceUnavailableException)
  })
})
