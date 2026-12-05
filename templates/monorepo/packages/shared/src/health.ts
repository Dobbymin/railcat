import { z } from "zod"

// GET /api/health response, shared by apps/backend (producer) and apps/frontend (consumer)
export const healthResponseSchema = z.object({ status: z.enum(["UP", "DOWN"]) })

export type HealthResponse = z.infer<typeof healthResponseSchema>
