import { type HealthResponse, healthResponseSchema } from "@PROJECT/shared"

export const parseHealth = (body: unknown): HealthResponse => healthResponseSchema.parse(body)
