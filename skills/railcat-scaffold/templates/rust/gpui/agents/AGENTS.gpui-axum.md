
## Desktop app and server
- The response types both sides use live in `crates/api` (`app-api`). Change them there; `apps/backend` re-exports them in `modules/health/response.rs`.
- MUST call the server from `apps/desktop/src/api.rs` only, and run those blocking calls on `cx.background_executor()`, never on the UI thread.
- The server base URL comes from `api::base_url()` (`API_BASE_URL`, default `http://localhost:3000`).
