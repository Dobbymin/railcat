import { defineConfig, type OxlintOverride } from "oxlint"

// NestJS boundaries (railcat), as `no-restricted-imports` overrides. See docs/conventions/nestjs.md.
// modules → core, common, integrations. core/common never import modules.
// deny: folders under src/ this folder must not import. sliced: src/<folder>/<name>/ is one unit;
// another unit of the same folder is reachable only through its `reach` files (DI via exports).
const BOUNDARIES = [
  { folder: "core", deny: ["integrations", "modules"] },
  { folder: "common", deny: ["core", "integrations", "modules"] },
  { folder: "integrations", deny: ["modules"], sliced: true, reach: [] },
  { folder: "modules", deny: [], sliced: true, reach: ["*.module.js", "*.service.js"] },
]
const DEPTH = 8 // folder nesting covered for relative imports; deeper files go unchecked

const boundaries: OxlintOverride[] = BOUNDARIES.flatMap(({ folder, deny, sliced, reach = [] }) =>
  Array.from({ length: DEPTH }, (_, d) => {
    // d = folders between the folder (or unit) root and the file
    const toSrc = "../".repeat(d + (sliced ? 2 : 1))
    const group = deny.map((f) => `${toSrc}${f}/**`)
    if (sliced) {
      const toUnits = "../".repeat(d + 1)
      // [!.]* skips "..": climbing further up is the deny list's job
      group.push(`${toUnits}[!.]*/**`, `${toSrc}${folder}/**`)
      group.push(...reach.flatMap((r) => [`!${toUnits}[!.]*/${r}`, `!${toSrc}${folder}/*/${r}`]))
    }
    return {
      files: [`src/${folder}/${sliced ? "*/" : ""}${"*/".repeat(d)}*.ts`],
      rules: {
        "no-restricted-imports": ["error", { patterns: [{ group, message: "boundaries: see docs/conventions/nestjs.md" }] }],
      },
    }
  }),
)

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import"],
  env: { node: true },
  options: { typeAware: true },
  ignorePatterns: ["dist", "src/core/database/generated"],
  rules: { "typescript/no-floating-promises": "error" },
  overrides: boundaries,
})
