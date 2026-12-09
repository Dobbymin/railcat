import { Button } from "@/shared/ui"

export default function HomePage() {
  return (
    <main className="flex min-h-svh flex-col items-start gap-4 p-6">
      <h1 className="text-xl font-medium">railcat</h1>
      <Button>시작하기</Button>
    </main>
  )
}
