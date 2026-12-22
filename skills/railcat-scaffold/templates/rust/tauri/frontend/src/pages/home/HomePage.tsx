import { useEffect, useState } from "react"

import { commands } from "@/shared/api"

export default function HomePage() {
  const [greeting, setGreeting] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    // rejects on a command error, and in a plain browser where there is no Tauri
    commands.greet("railcat").then(setGreeting, (reason: unknown) => setError(String(reason)))
  }, [])

  return (
    <main className="flex min-h-svh flex-col items-start gap-4 p-6">
      <h1 className="text-xl font-medium">railcat</h1>
      <p role="status">{greeting}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </main>
  )
}
