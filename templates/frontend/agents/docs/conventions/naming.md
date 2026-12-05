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
