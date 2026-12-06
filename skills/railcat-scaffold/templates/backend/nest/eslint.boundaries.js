// NestJS boundaries (railcat). See docs/conventions/nestjs.md.
// modules → core, common, integrations. core/common never import modules.
// Another module is reachable only through its *.module.ts or *.service.ts (DI via exports).
export const boundariesSettings = {
  "boundaries/elements": [
    { type: "core", pattern: "src/core", partialMatch: false },
    { type: "common", pattern: "src/common", partialMatch: false },
    { type: "integrations", pattern: "src/integrations/*", partialMatch: false, capture: ["name"] },
    { type: "modules", pattern: "src/modules/*", partialMatch: false, capture: ["name"] },
  ],
  "boundaries/files": [
    { pattern: "src/modules/**/*.module.ts", category: "module" },
    { pattern: "src/modules/**/*.service.ts", category: "service" },
  ],
}

const same = (type) => ({
  from: { element: { type } },
  allow: { to: { element: { type, captured: { name: "{{ from.element.captured.name }}" } } } },
})

export const boundariesRules = {
  "boundaries/dependencies": [
    2,
    {
      default: "disallow",
      policies: [
        { from: { element: { type: "core" } }, allow: { to: { element: { types: ["core", "common"] } } } },
        { from: { element: { type: "common" } }, allow: { to: { element: { type: "common" } } } },
        { from: { element: { type: "integrations" } }, allow: { to: { element: { types: ["core", "common"] } } } },
        same("integrations"),
        {
          from: { element: { type: "modules" } },
          allow: { to: { element: { types: ["core", "common", "integrations"] } } },
        },
        same("modules"),
        {
          from: { element: { type: "modules" } },
          allow: { to: { element: { type: "modules" }, file: { categories: { anyOf: ["module", "service"] } } } },
        },
      ],
    },
  ],
}
