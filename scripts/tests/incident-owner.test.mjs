// Who may change production: the runs come from a stub gh that applies the script's own --jq with the real jq.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/railcat-observability/scripts/incident-owner.sh");
const bin = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-owner-"));
after(() => fs.rmSync(bin, { recursive: true, force: true }));
fs.writeFileSync(
  path.join(bin, "gh"),
  `#!/usr/bin/env bash
if [ "$1 $2" = "repo view" ]; then echo "\${DEFAULT-main}"; exit 0; fi
[ "$1 $2 $3 $4" = "run list --workflow \${WANT:-deploy.yml}" ] || { echo "no such workflow" >&2; exit 1; }
while [ "$1" != --jq ]; do shift; done
jq -r "$2" <<< "$RUNS"
`,
  { mode: 0o755 },
);

const at = (minute) => `2027-01-01T10:${String(minute).padStart(2, "0")}:00Z`;
const run = (minute, conclusion, more = {}) => ({
  databaseId: minute, status: conclusion ? "completed" : "in_progress", conclusion, startedAt: at(minute), headSha: `sha${minute}`, event: "push", headBranch: "main", ...more,
});
const owner = (runs, args = [], env = {}) =>
  spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNS: JSON.stringify(runs), ...env } });

describe("owner of a production problem", () => {
  const cases = [
    ["the last deploy passed", [run(2, "success"), run(1, "failure")], 0, /railcat-observability, run 2 passed \(sha2, push\)/],
    ["the last deploy failed", [run(2, "failure"), run(1, "success")], 1, /railcat-deploy, run 2 ended with failure/],
    ["the last deploy was cancelled", [run(2, "cancelled"), run(1, "success")], 1, /cancelled/],
    ["a deploy runs", [run(2, ""), run(1, "success")], 75, /run 2 is in_progress/],
    ["a deploy waits for approval", [run(2, "", { status: "waiting" }), run(1, "success")], 75, /waiting/],
    ["an older run waits behind a finished one", [run(3, "success"), run(2, "", { status: "queued" })], 75, /run 2 is queued/],
    ["an older run was started again and failed", [run(2, "success"), run(1, "failure", { startedAt: at(9) })], 1, /run 1/],
    ["previews and skipped runs do not count", [run(4, "skipped"), run(3, "failure", { event: "pull_request" }), run(2, "success")], 0, /run 2/],
    ["another branch passed after the deploy failed", [run(3, "success", { headBranch: "feat/x" }), run(2, "failure")], 1, /run 2/],
    ["another branch failed or still runs", [run(4, "", { headBranch: "feat/x" }), run(3, "failure", { headBranch: "feat/x" }), run(2, "success")], 0, /run 2/],
    ["a run started by hand on another branch goes on", [run(3, "", { headBranch: "feat/x", event: "workflow_dispatch" }), run(2, "success")], 75, /run 3/],
    ["a run started by hand on another branch failed", [run(3, "failure", { headBranch: "feat/x", event: "workflow_dispatch" }), run(2, "success")], 2, /^$/],
    ["a run started by hand on another branch passed", [run(3, "success", { headBranch: "feat/x", event: "workflow_dispatch" }), run(2, "success")], 2, /^$/],
    ["the branch that deploys passed after a run by hand", [run(3, "success"), run(2, "failure", { headBranch: "feat/x", event: "workflow_dispatch" })], 0, /run 3/],
    ["there is no run", [], 2, /^$/],
  ];
  for (const [name, runs, status, output] of cases) {
    it(name, () => {
      const result = owner(runs);
      assert.equal(result.status, status, result.stderr);
      assert.match(result.stdout.trim(), output);
    });
  }

  it("takes another workflow, and cannot tell without one", () => {
    assert.equal(owner([run(1, "success")], ["release.yml"], { WANT: "release.yml" }).status, 0);
    const tags = [run(2, "failure", { headBranch: "v2" }), run(1, "success", { headBranch: "v1" })];
    assert.equal(owner(tags, ["deploy.yml", "*"]).status, 1);
    assert.equal(owner(tags).status, 2);
    assert.equal(owner([run(1, "success")], [], { DEFAULT: "" }).status, 2);
    const result = owner([run(1, "success")], ["missing.yml"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /owner: unknown/);
  });
});
