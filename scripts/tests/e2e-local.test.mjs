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

  it("selects only the requested projects in both --only forms", () => {
    const keys = (...args) => run("--list", ...args).stdout.trim().split("\n").map((line) => line.split("\t")[0]);
    assert.deepEqual(keys("--only=axum"), ["axum"]);
    assert.deepEqual(keys("--only", "gpui,axum"), ["axum", "gpui"]);
  });

  it("stops on bad arguments instead of running every project", () => {
    for (const args of [
      ["--only", "axum,nope"],
      ["--only=nope"],
      ["--only="],
      ["--only"],
      ["--only", "axum", "--only", "gpui"],
      ["--onyl", "axum"],
      ["axum"],
    ]) {
      const { status, stdout, stderr } = run(...args);
      assert.equal(status, 1, args.join(" "));
      assert.match(stderr, /Usage:/, args.join(" "));
      assert.equal(stdout, "", args.join(" "));
    }
  });

  it("does not load the GitHub and ssh helpers", () => {
    for (const file of [SCRIPT, path.join(REPO_ROOT, "scripts/e2e/common.mjs")]) {
      assert.doesNotMatch(fs.readFileSync(file, "utf8"), /live\.mjs|"(gh|ssh|docker)"/);
    }
  });
});
