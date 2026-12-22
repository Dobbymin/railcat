---
type: convention
status: approved
version: 1
related: []
updated: YYYY-MM-DD
---

# Naming

| Kind | File name | Symbol | Example |
|---|---|---|---|
| Component | `PascalCase.tsx` | `PascalCase` | `LoginForm.tsx` → `LoginForm` |
| Screen | `<Name>Page.tsx` | `<Name>Page` | `HomePage.tsx` → `HomePage` |
| Hook | `useCamelCase.ts` | `useCamelCase` | `useLogin.ts` → `useLogin` |
| Pure function / util | `kebab-case.ts` | `camelCase` | `format-date.ts` → `formatDate` |
| API function | `<resource>.api.ts` | verb prefix (`get`, `list`, `create`, `update`, `delete`) | `user.api.ts` → `getUser` |
| Types | `<name>.types.ts` | `PascalCase` | `user.types.ts` → `User` |
| Test | `<file>.test.ts(x)` | — | `format-date.test.ts` |
| Slice / folder | `kebab-case` | — | `src/features/user-profile/` |

## Exports
- Screens `src/{pages,views}/**/<Name>Page.tsx`: `export default function <Name>Page() {}`. Their `index.ts` re-exports by name: `export { default as <Name>Page } from "./<Name>Page"`.
- Next route files in root `app/` default-export (framework requirement).
- Everything else: named export (`export const LoginForm = () => {}`). `bun run lint` fails on other default exports.

## Events vs functions
| Kind | Means | Name | Example |
|---|---|---|---|
| Event prop | Something happened inside the component | `on` + what happened | `onClose`, `onSubmit` |
| Event handler | Reacts to an event | `handle` + event | `handleModalClose` |
| Function | Does work | verb phrase | `closeModal`, `logout` |

- A component calls `on*` props only after the thing happened. MUST NOT name an action prop `on*` (`onClick={onClose}` that closes is a function, name it `close`).
- Pass handlers, not raw actions, when the caller reacts: `<Modal onClose={handleModalClose} />`.
