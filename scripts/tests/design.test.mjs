import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const scaffold = path.join(REPO_ROOT, "skills/railcat-scaffold");
const scripts = path.join(scaffold, "scripts");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-design-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("fetch-design.sh", () => {
  const cache = path.join(tmp, "railcat-design");
  const catalog = "https://www.getdesign.kr";
  const entry = catalog + "/services/toss/llms.txt";
  const raw = "https://raw.githubusercontent.com/CaesiumY/ko-design-md/main/services/toss.md";
  const index = catalog + "/llms.txt";
  const api = "https://api.github.com/repos/CaesiumY/ko-design-md/contents/services";
  const doc = "---\nname: toss\n---\n";
  const log = path.join(tmp, "log");
  fs.writeFileSync(path.join(tmp, "curl"), `#!/usr/bin/env bash
while (( $# > 1 )); do
  if [[ $1 == -o ]]; then out=$2; shift; fi
  shift
done
echo "$1" >> log
file=\${1#https://}
if [[ ! -f $file ]]; then printf 000; exit 7; fi
{ read -r status; cat > "$out"; } < "$file"
printf %s "$status"
`, { mode: 0o755 });

  function fetch(args, responses, calls) {
    fs.rmSync(cache, { recursive: true, force: true });
    fs.mkdirSync(cache);
    fs.writeFileSync(path.join(cache, "toss.md"), "old");
    fs.writeFileSync(log, "");
    for (const url of [entry, raw, index, api]) {
      const file = path.join(tmp, url.slice(8));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.rmSync(file, { force: true });
      if (responses[url]) fs.writeFileSync(file, responses[url]);
    }
    const result = spawnSync(path.join(scripts, "fetch-design.sh"), args, {
      cwd: tmp, encoding: "utf8",
      env: { ...process.env, PATH: tmp + ":" + process.env.PATH, XDG_CACHE_HOME: tmp },
    });
    assert.deepEqual(fs.readFileSync(log, "utf8").split("\n").filter(Boolean), calls);
    assert.deepEqual(fs.readdirSync(cache).sort(), args[0] === "index" ? ["index.txt", "toss.md"] : ["toss.md"]);
    return result;
  }

  function checkEntry(primary, github, status, calls) {
    const result = fetch(["entry", "toss"], { [entry]: primary, [raw]: github }, calls);
    const file = path.join(cache, "toss.md");
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, status ? "" : file + "\n");
    assert.equal(fs.readFileSync(file, "utf8"), status ? "old" : doc);
    if (status === 5) assert.match(result.stderr, /받지 못함/);
  }

  it("saves a fresh entry and stops at a catalog 404", () => {
    checkEntry("200\n" + doc, null, 0, [entry]);
    checkEntry("404\n", "200\n" + doc, 4, [entry]);
  });

  it("tries GitHub once on HTTP errors, network errors and invalid bodies", () => {
    for (const response of ["503\n", "403\n", "429\n", null, "200\n", "200\n<html>"]) {
      checkEntry(response, "200\n" + doc, 0, [entry, raw]);
    }
  });

  it("preserves the cache without reporting it after both sources fail", () => {
    for (const response of [null, "404\n", "200\n<html>"]) {
      checkEntry("503\n", response, 5, [entry, raw]);
    }
  });

  it("rejects unsafe slugs before curl", () => {
    for (const slug of ["../toss", "Toss", "-toss", "toss.md", ""]) {
      assert.equal(fetch(["entry", slug], {}, []).status, 2);
    }
  });

  it("keeps the catalog or extracts only markdown names from GitHub", () => {
    const file = path.join(cache, "index.txt");
    const body = "[토스](/services/toss/llms.txt)\n";
    const primary = fetch(["index"], { [index]: "200\n" + body }, [index]);
    assert.equal(primary.stdout, file + "\n");
    assert.equal(fs.readFileSync(file, "utf8"), body);
    const names = ["toss.md", "a-1.md", "README.md", "x.txt", "bad.md.json"];
    const json = JSON.stringify(names.map((name) => ({ name, path: "services/other.md" })));
    const fallback = fetch(["index"], { [index]: "200\n<html>", [api]: "200\n" + json }, [index, api]);
    assert.equal(fallback.status, 0, fallback.stderr);
    assert.match(fallback.stderr, /slug.*설명/);
    assert.equal(fs.readFileSync(file, "utf8"), "toss\na-1\n");
  });
});

describe("check-contrast.mjs", () => {
  function check(css, status) {
    const file = path.join(tmp, "theme.css");
    fs.writeFileSync(file, css);
    const result = spawnSync(process.execPath, [path.join(scripts, "check-contrast.mjs"), file], { encoding: "utf8" });
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
  }

  it("reads :root after @import and @custom-variant statements", () => {
    const css = `
      @import "tailwindcss";
      @custom-variant dark (&:is(.dark *));
      :root { --background: #fff; --foreground: #000 }
    `;
    assert.match(check(css, 0), /light foreground\/background 21.00 pass/);
  });

  it("resolves aliases and checks inherited dark values", () => {
    const css = ":root { --ink: #000; --foreground: var(--ink); --background: oklch(100% 0 none) }";
    assert.match(check(css + ".dark { --ink: #111 }", 0), /light foreground\/background 21.00 pass\ndark .*pass/);
    assert.match(check(css + ".dark { --background: #000 }", 1), /dark .*1.00 fail/);
  });

  it("composites text and card alpha and rejects 4.49", () => {
    const css = ":root { --background: #000; --card: #fff8; --card-foreground: oklch(0 0 none / 100%) }";
    assert.match(check(css, 0), /card-foreground\/card 5.92 pass/);
    assert.match(check(":root { --background: #fff; --foreground: #0008 }", 1), /fail/);
    assert.match(check(":root { --background: #fff; --primary: oklch(.575 .198 259) }", 1), /4.49 fail/);
  });

  it("checks the nova tint in both themes", () => {
    const css = ":root { --background: #fff; --destructive: oklch(.556 .209 24) } .dark { --background: #000 }";
    const output = check(css, 1);
    assert.match(output, /light destructive\/background .*pass/);
    assert.match(output, /light destructive\/bg-destructive\/10 .*fail/);
    assert.match(output, /dark destructive\/bg-destructive\/20 /);
  });

  it("reports invalid colors and distinguishes missing pairs", () => {
    for (const value of ["oklch(0 bad 0)", "var(--missing)", "var(--foreground)"]) {
      assert.match(check(`:root { --background: #fff; --foreground: ${value} }`, 1), /foreground\/background fail/);
    }
    check(":root { --radius: 1rem }", 2);
  });
});

it("removes the design presets and their choices", () => {
  assert.equal(fs.existsSync(path.join(scaffold, "templates/design")), false);
  for (const dir of ["skills", "docs"]) {
    const base = path.join(REPO_ROOT, dir);
    for (const file of fs.readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const text = fs.readFileSync(path.join(file.parentPath, file.name), "utf8");
      assert.doesNotMatch(text.replace('profile = "minimal"', ""), /\b(?:dense-dashboard|editorial|playful|minimal)\b/i, file.name);
    }
  }
});
