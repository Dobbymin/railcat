// Offline checks of the axum scaffold: no cargo, no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const SCAFFOLD = path.join(REPO_ROOT, "skills/railcat-scaffold/scripts/scaffold-axum.sh");
const TEMPLATES = path.join(REPO_ROOT, "skills/railcat-scaffold/templates/rust/axum");

const scaffold = (...args) => spawnSync("bash", [SCAFFOLD, ...args], { encoding: "utf8" });

describe("scaffold-axum.sh", () => {
  it("rejects bad arguments without creating the target", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-axum-"));
    const target = path.join(tmp, "app");
    try {
      for (const args of [[], ["nuxt", "fsd", target], ["none", "layered", target]]) {
        const result = scaffold(...args);
        assert.equal(result.status, 1, args.join(" "));
        assert.match(result.stderr, /usage:/);
      }
      assert.equal(fs.existsSync(target), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses a non-empty target", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-axum-"));
    try {
      fs.writeFileSync(path.join(tmp, "main.rs"), "");
      const result = scaffold("none", "four-layer", tmp);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /target is not empty/);
      assert.deepEqual(fs.readdirSync(tmp), ["main.rs"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("commits a .sqlx cache entry for the template query", () => {
    const source = fs.readFileSync(path.join(TEMPLATES, "backend/src/modules/health/repository.rs"), "utf8");
    const query = source.match(/query_scalar!\(r#"(.*?)"#\)/)[1];
    const hash = createHash("sha256").update(query).digest("hex");
    const cached = JSON.parse(fs.readFileSync(path.join(TEMPLATES, `root/.sqlx/query-${hash}.json`), "utf8"));
    assert.equal(cached.query, query);
  });

  it("ships an openapi.json that documents both health answers", () => {
    const api = JSON.parse(fs.readFileSync(path.join(TEMPLATES, "backend/openapi.json"), "utf8"));
    assert.deepEqual(Object.keys(api.paths["/api/health"].get.responses), ["200", "503"]);
  });
});
