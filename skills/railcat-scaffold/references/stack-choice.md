# Stack recommendation

Read the approved idea or PRD first. Derive these answers and ask only when the document does not say:

- `public`: `yes` when search exposure, shared-link previews, or public posts or products matter on the first screen. A public section alongside a tool behind login is also `yes`.
- `storage`: `yes` when the app must retain data on its server after a restart. A browser-only theme or calculator's last input is `no`.
- `login`: `yes` when users log in.

Run `node <this skill dir>/scripts/recommend-stack.mjs --public <yes|no> --storage <yes|no> --login <yes|no>`.

| 아이디어 | public | storage | login | stack | db | auth |
|---|---|---|---|---|---|---|
| 공개 회사 소개 | yes | no | no | next | null | null |
| 공개 상품 카탈로그 | yes | yes | no | next | sqlite-prisma | null |
| 공개 게시판과 회원 도구 | yes | yes | yes | next | sqlite-prisma | username-password |
| 공개 페이지와 로그인 대시보드 | yes | no | yes | next | sqlite-prisma | username-password |
| 개인 계산기 | no | no | no | vite-react | null | null |
| 브라우저 테마 미리보기 | no | no | no | vite-react | null | null |
| 개인 메모장 | no | yes | no | vite-react | sqlite-prisma | null |
| 회원 전용 도구 | no | no | yes | vite-react | sqlite-prisma | username-password |
| 회원 전용 업무 기록 | no | yes | yes | vite-react | sqlite-prisma | username-password |

For developers, show the recommendation and reason first, then the existing options. Accept any other choice.

For non-developers, MUST NOT ask about stack, package manager, structure, CSS, database, or repo layout. Use the recommendation and defaults: `bun`, `tailwind-shadcn`, `four-layer`, no separate backend. Explain the result in one or two plain Korean sentences. When `<railcat skill dir>/references/non-developer.md` exists (`../railcat` next to this skill), it defines what may be asked and when.

This recommendation is for a new app without its own separate server. If a developer chooses NestJS or axum, use its existing PostgreSQL setup, never SQLite.

For a server function without storage, such as a secret API key, use a Next.js route handler. For Vite, add Nitro with `serverDir: "./server"` after the normal scaffold ([Vite with Nitro](https://vercel.com/docs/frameworks/full-stack/vite-with-nitro)). Never put secrets in `VITE_` or `NEXT_PUBLIC_` variables.
