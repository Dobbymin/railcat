import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { PrismaService } from "../src/core/database/prisma.service.js"

describe("GET /api/health (e2e)", () => {
  let app: INestApplication

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: async () => 1 })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix("api")
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it("returns UP", () =>
    request(app.getHttpServer()).get("/api/health").expect(200).expect({ status: "UP" }))
})
