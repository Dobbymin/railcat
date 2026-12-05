import { Module } from "@nestjs/common"

import { AppConfigModule } from "./core/config/config.module.js"
import { DatabaseModule } from "./core/database/database.module.js"
import { HealthModule } from "./modules/health/health.module.js"

@Module({
  imports: [AppConfigModule, DatabaseModule, HealthModule],
})
export class AppModule {}
