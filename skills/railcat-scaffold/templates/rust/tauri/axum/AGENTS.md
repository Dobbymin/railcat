
## HTTP API (desktop)

| Where | How `/api` reaches the server |
|---|---|
| `bun run dev` | Vite proxy to `localhost:3000`; start the server with `cargo run -p backend` |
| Release build | `VITE_API_URL` (`apps/frontend/.env.production`, or the environment): embedded in the UI and added to the CSP. Set it to the real server; `bun run build` and `scripts/rust.sh build` must see the same value |

- Call the server through `@/shared/api`; prefix new requests with the same base URL as `getHealth()`.
- The server allows only `tauri://localhost` and `http://tauri.localhost` (`apps/backend/src/cors.rs`), for `GET`. Add a method or header there when a route needs it.
