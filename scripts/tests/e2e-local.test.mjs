// The local E2E itself is slow and needs the network: check only its arguments and isolation here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const SCRIPT = path.join(REPO_ROOT, "scripts/e2e-local.mjs");
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

describe("e2e-local.mjs", () => {
  it("covers every app scaffold script that starts a project", () => {
    const { status, stdout } = run("--list");
    assert.equal(status, 0);
    for (const script of ["monorepo", "rust", "axum", "tauri", "gpui"]) {
      assert.match(stdout, new RegExp(`scaffold-${script}\\.sh`));
    }
  });

  it("rejects an unknown or missing --only value", () => {
    for (const args of [["--only", "axum,nope"], ["--only"]]) {
      const { status, stderr } = run(...args);
      assert.equal(status, 1);
      assert.match(stderr, /Unknown --only value/);
    }
  });

  it("does not load the GitHub and ssh helpers", () => {
    for (const file of [SCRIPT, path.join(REPO_ROOT, "scripts/e2e/common.mjs")]) {
      assert.doesNotMatch(fs.readFileSync(file, "utf8"), /live\.mjs|"(gh|ssh|docker)"/);
    }
  });
});
