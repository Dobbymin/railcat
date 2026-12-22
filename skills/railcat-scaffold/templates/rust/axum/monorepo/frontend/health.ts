import type { components } from "./schema"

// Generated from apps/backend/openapi.json: `bun run openapi:types`
export type HealthResponse = components["schemas"]["HealthResponse"]

export const getHealth = async (): Promise<HealthResponse> => {
  const response = await fetch("/api/health")
  // 503 carries the same body with status DOWN
  if (!response.ok && response.status !== 503) {
    throw new Error(`health check failed: ${response.status}`)
  }
  return (await response.json()) as HealthResponse
}
