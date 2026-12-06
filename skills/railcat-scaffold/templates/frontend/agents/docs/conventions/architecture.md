---
type: convention
status: approved
version: 1
related: [eslint.boundaries.js]
updated: YYYY-MM-DD
---

# Architecture

Source of truth for layer order: `LAYERS` in `eslint.boundaries.js`.

| Structure | Layers (top → bottom) |
|---|---|
| 4계층 (Vite) | `app` → `pages` → `features` → `shared` |
| 4계층 (Next) | `app` → `views` → `features` → `shared` |
| FSD (Vite) | `app` → `pages` → `widgets` → `features` → `entities` → `shared` |
| FSD (Next) | `app` → `views` → `widgets` → `features` → `entities` → `shared` |

## Rules
1. A layer MUST import only layers below it.
2. `app` and `shared` have no slices. Every other layer is split into slices: `src/<layer>/<slice>/`.
3. A slice MUST NOT import another slice of the same layer. Compose two features in the layer above (`pages` / `views` / `widgets`).
4. Every slice and segment exposes a public API in `index.ts` with `export * from "./file"`. Outside code imports only that `index.ts`.
5. Imports across slices use the `@/` alias (`@/shared/ui`). Imports inside one slice use relative paths.

## Layer roles
| Layer | Holds |
|---|---|
| `app` | Entry, providers, router (`src/app/router.tsx` in Vite), global styles |
| `pages` / `views` | One screen per route. Thin: composes lower layers only |
| `widgets` (FSD) | Large self-contained UI blocks used by screens |
| `features` | User actions with business value: `api/`, `ui/`, `model/`, `index.ts` |
| `entities` (FSD) | Business entities: types, API, display components |
| `shared` | Domain-free code: `ui/` (shadcn), `lib/`, `api/` (HTTP client), `hooks/` |

## Next.js
- Routes live in root `app/` (Next router). Each `page.tsx` only re-exports from `@/views/<slice>`.
- `src/app/` is the railcat `app` layer (providers). Next ignores `src/app` because root `app/` exists.
- `@/*` resolves to `./src/*`.
