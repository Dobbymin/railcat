import { useEffect, useState } from "react"

import { commands, getHealth } from "@/shared/api"

export default function HomePage() {
  const [greeting, setGreeting] = useState("")
  const [error, setError] = useState("")
  const [server, setServer] = useState("확인 중")

  useEffect(() => {
    // rejects on a command error, and in a plain browser where there is no Tauri
    commands.greet("railcat").then(setGreeting, (reason: unknown) => setError(String(reason)))
    // an unreachable server is DOWN too
    getHealth().then(
      (health) => setServer(health.status),
      () => setServer("DOWN")
    )
  }, [])

  return (
    <main className="flex min-h-svh flex-col items-start gap-4 p-6">
      <h1 className="text-xl font-medium">railcat</h1>
      <p role="status">{greeting}</p>
      <p data-testid="server">서버: {server}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </main>
  )
}
