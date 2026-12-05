// Layer boundaries for eslint-plugin-boundaries.
// LAYERS: top → bottom. A layer may import only the layers below it.
// Sliced layers (src/<layer>/<slice>) may not import a different slice of the same layer.
// railcat sets LAYERS per structure:
//   four-layer (Vite): ["app", "pages", "features", "shared"]
//   four-layer (Next): ["app", "views", "features", "shared"]
//   fsd (Vite):        ["app", "pages", "widgets", "features", "entities", "shared"]
//   fsd (Next):        ["app", "views", "widgets", "features", "entities", "shared"]
const LAYERS = ["app", "pages", "features", "shared"]
const UNSLICED = ["app", "shared"]

export const boundariesSettings = {
  "boundaries/elements": LAYERS.map((type) =>
    UNSLICED.includes(type)
      ? { type, pattern: `src/${type}`, partialMatch: false }
      : { type, pattern: `src/${type}/*`, partialMatch: false, capture: ["slice"] }
  ),
}

export const boundariesRules = {
  "boundaries/dependencies": [
    2,
    {
      default: "disallow",
      policies: LAYERS.flatMap((type, i) => [
        {
          from: { element: { type } },
          allow: { to: { element: { types: LAYERS.slice(i + 1) } } },
        },
        {
          from: { element: { type } },
          allow: {
            to: {
              element: UNSLICED.includes(type)
                ? { type }
                : { type, captured: { slice: "{{ from.element.captured.slice }}" } },
            },
          },
        },
      ]),
    },
  ],
}
