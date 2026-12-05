import { Injectable, ServiceUnavailableException } from "@nestjs/common"

import { PrismaService } from "../../core/database/prisma.service.js"

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch {
      throw new ServiceUnavailableException({ status: "DOWN" })
    }
    return { status: "UP" as const }
  }
}
