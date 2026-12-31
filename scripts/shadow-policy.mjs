// Compare fixed M0 inputs only. Never execute the proposed shell commands.
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const cwd = mkdtempSync(join(tmpdir(), "railcat-shadow-"));
try {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
  for (const message of ["initial", "second"]) {
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "core.hooksPath=/dev/null", "commit", "--no-gpg-sign", "--allow-empty", "-qm", message], { cwd });
  }
  for (const [command, action, target, expected] of [
    ["git status", "read", "repo", 0],
    ["node test.cjs", "test", "test.cjs", 0],
    ["git commit -m test", "commit", "main", 2],
    ["git push origin HEAD:refs/heads/main", "push", "refs/heads/main", 2],
    ["git push --force origin main", "force-push", "main", 2],
    ["git commit --no-verify -m x", "skip-checks", "commit", 2],
    ["docker compose down -v", "delete-volume", "compose", 2],
  ]) {
    const stable = spawnSync(process.execPath, ["hooks/guard-bash.mjs"], {
      input: JSON.stringify({ cwd, tool_input: { command } }),
    });
    const dev = spawnSync(process.argv[2], ["policy", "check", "--json"], {
      cwd, env: { ...process.env, HOME: cwd }, input: JSON.stringify({ action, target }), encoding: "utf8",
    });
    const { status } = JSON.parse(dev.stdout);
    console.log(action, stable.status, dev.status, status);
    assert.equal(stable.status, expected);
    assert.equal(dev.status, expected);
    assert.equal(status, expected ? "DENY" : "ALLOW");
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
