// Layer boundaries as oxlint `no-restricted-imports` overrides.
// LAYERS: top → bottom. A layer may import only the layers below it.
// Sliced layers (src/<layer>/<slice>) may not import a different slice of the same layer.
// railcat sets LAYERS per structure:
//   four-layer (Vite): ["app", "pages", "features", "shared"]
//   four-layer (Next): ["app", "views", "features", "shared"]
//   fsd (Vite):        ["app", "pages", "widgets", "features", "entities", "shared"]
//   fsd (Next):        ["app", "views", "widgets", "features", "entities", "shared"]
const LAYERS = ["app", "pages", "features", "shared"]
const UNSLICED = ["app", "shared"]
const DEPTH = 8 // folder nesting covered for relative imports; deeper files go unchecked

const up = (n) => "\\.\\./".repeat(n)
const oneOf = (names) => `(${names.join("|")})(/|$)`

/** @type {import("oxlint").OxlintOverride[]} */
export const boundaries = LAYERS.flatMap((layer, i) => {
  const above = LAYERS.slice(0, i)
  const sliced = !UNSLICED.includes(layer)
  if (!above.length && !sliced) return [] // top unsliced layer (app) may import anything
  const message = `boundaries: ${layer} may import only lower layers${sliced ? " and, by relative path, its own slice" : ""}`
  return Array.from({ length: DEPTH }, (_, d) => {
    // d = folders between the layer (or slice) root and the file
    const toSrc = up(d + (sliced ? 2 : 1))
    const regex = above.length ? [`^@/${oneOf(above)}`, `^${toSrc}${oneOf(above)}`] : []
    if (sliced) regex.push(`^@/${layer}/`, `^${toSrc}${layer}/`, `^${up(d + 1)}[^.]`)
    return {
      files: [`src/${layer}/${sliced ? "*/" : ""}${"*/".repeat(d)}*.{ts,tsx}`],
      rules: { "no-restricted-imports": ["error", { patterns: regex.map((r) => ({ regex: r, message })) }] },
    }
  })
})
