import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { deploysOnMerge, environments } from "../../skills/railcat-github/scripts/on-merge.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPTS = path.join(REPO_ROOT, "skills/railcat-github/scripts");
const skip = spawnSync("jq", ["--version"]).status !== 0 && "jq not installed";
const LINES = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
const DEPLOY = "on:\n  push:\n    branches: [main]\njobs:\n  a:\n    runs-on: x\n    environment: production\n";

// A bare origin with GitHub's side of it: PRs in a JSON file that the gh stub reads through the real --jq filter.
function withGitHub(fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "railcat-pr-")));
  const repo = path.join(root, "repo");
  const at = (name) => path.join(root, name);
  const env = { ...process.env, PATH: `${at("bin")}:${process.env.PATH}`, RAILCAT_STATE_INTERVAL: "0.01", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe", env }).trim();
  const run = (script, ...args) => spawnSync("bash", [path.join(SCRIPTS, script), ...args], { cwd: repo, input: "", encoding: "utf8", env });
  const commit = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
    git("add", "-A");
    git("commit", "-qm", file);
  };
  const prs = () => JSON.parse(fs.readFileSync(at("prs.json"), "utf8"));
  const save = (list) => fs.writeFileSync(at("prs.json"), JSON.stringify(list));
  const open = (number, head, base) => {
    git("push", "-q", "origin", head);
    save([...prs(), { number, state: "OPEN", headRefName: head, headRefOid: "", baseRefName: base, mergeCommit: null, isCrossRepository: false }]);
  };
  // what GitHub does on a squash merge, in a worktree of its own
  const squash = (number) => {
    const list = prs();
    const pr = list.find((p) => p.number === number);
    git("fetch", "-q", "origin");
    pr.headRefOid = git("rev-parse", `origin/${pr.headRefName}`);
    git("push", "-q", "origin", `${pr.headRefOid}:refs/pull/${number}/head`);
    git("worktree", "add", "-q", "--detach", at("github"), `origin/${pr.baseRefName}`);
    git("-C", at("github"), "merge", "-q", "--squash", pr.headRefOid);
    git("-C", at("github"), "commit", "-qm", `PR ${number}`);
    pr.mergeCommit = { oid: git("-C", at("github"), "rev-parse", "HEAD") };
    git("-C", at("github"), "push", "-q", "origin", `HEAD:${pr.baseRefName}`);
    git("worktree", "remove", "--force", at("github"));
    pr.state = "MERGED";
    save(list);
  };
  const reviewed = () => {
    ok(run("review.sh", "begin"));
    ok(run("review.sh", "pass"));
  };
  const merge = (number) => run("pr.sh", "merge", String(number), "--not-runnable", "test", "test");
  try {
    fs.mkdirSync(repo);
    fs.mkdirSync(at("bin"));
    save([]);
    fs.writeFileSync(at("gh.mjs"), GH);
    fs.writeFileSync(at("bin/gh"), `#!/usr/bin/env bash\nexec node "${at("gh.mjs")}" "${root}" "$@"\n`, { mode: 0o755 });
    git("init", "-q", "--bare", "-b", "main", "../origin.git");
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "../origin.git");
    commit("app.txt", LINES);
    git("push", "-q", "origin", "main");
    return fn({ at, repo, git, run, commit, prs, open, squash, reviewed, merge });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const GH = `
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const [root, ...args] = process.argv.slice(2);
const all = args.join(" ");
const file = root + "/prs.json";
const prs = JSON.parse(fs.readFileSync(file, "utf8"));
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const say = (data) => process.stdout.write(execFileSync("jq", ["-r", flag("--jq")], { input: JSON.stringify(data), encoding: "utf8" }));
const fail = (text) => { console.error(text); process.exit(1); };
const setting = (name) => (fs.existsSync(root + "/" + name) ? fs.readFileSync(root + "/" + name, "utf8") : undefined);
fs.appendFileSync(root + "/calls", all + "\\n");
const live = (p) => (p.state === "OPEN" ? { ...p, headRefOid: git("ls-remote", "origin", "refs/heads/" + p.headRefName).split("\\t")[0], mergeStateStatus: "CLEAN", autoMergeRequest: null } : p);
if (all.startsWith("repo view")) say({ defaultBranchRef: { name: "main" } });
else if (all.startsWith("pr view")) say(live(prs.find((p) => p.number === Number(args[2]))));
else if (all.startsWith("pr list")) say(prs.map(live).filter((p) => (!flag("--head") || p.headRefName === flag("--head")) && (!flag("--base") || p.baseRefName === flag("--base")) && (flag("--state") === "all" || p.state === "OPEN")));
else if (all.startsWith("pr checks")) say([{ name: "test", bucket: "pass" }]);
else if (all.startsWith("pr merge")) {
  const pr = prs.find((p) => p.number === Number(args[2]));
  Object.assign(pr, { headRefOid: live(pr).headRefOid, state: "MERGED" });
  fs.writeFileSync(file, JSON.stringify(prs));
} else if (all.includes("isMergeQueueEnabled")) console.log("false");
else if (all.startsWith("api graphql")) process.exit(0); // no comments
else if (args.includes("PATCH")) {
  if (setting("patch-fails")) fail("HTTP 500");
  prs.find((p) => p.number === Number(all.match(/pulls\\/(\\d+)/)[1])).baseRefName = all.match(/base=(\\S+)/)[1];
  fs.writeFileSync(file, JSON.stringify(prs));
} else if (all.includes("/environments/")) {
  const rules = setting("environment");
  rules ? say(JSON.parse(rules)) : fail("HTTP 404");
} else if (all.includes("/deployments")) {
  const list = setting("deployments") ?? "[]";
  list === "down" ? fail("HTTP 502") : say(JSON.parse(list));
} else fail("unexpected: " + all);
`;

const ok = (res) => assert.equal(res.status, 0, res.stderr + res.stdout);
const refused = (res, why, status) => {
  assert.notEqual(res.status, 0, res.stdout);
  if (status) assert.equal(res.status, status, res.stderr);
  assert.match(res.stderr + res.stdout, why);
};

describe("a merge that deploys", () => {
  it("is recognized the same way as in the engine", () => {
    for (const c of JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "scripts/tests/fixtures/on-merge.json"), "utf8")))
      assert.equal(deploysOnMerge(c.file ?? ".github/workflows/x.yml", c.text, "main", c.changed ?? ["src/a.ts"], (f) => c.workflows?.[f] ?? ""), c.deploys, c.name);
  });

  it("judges the workflows railcat ships", () => {
    const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
    const deploy = read("skills/railcat-deploy/templates/deploy/github/deploy.yml");
    const judge = (name, text) => deploysOnMerge(`.github/workflows/${name}`, text, "main", ["src/a.ts"]);
    assert.equal(judge("deploy.yml", deploy), true);
    assert.deepEqual(environments(deploy), ["production"]);
    assert.equal(judge("deploy.yml", deploy.replace(/^  push:\n.*\n/m, "")), false); // trigger: manual
    assert.equal(judge("ci.yml", read("skills/railcat-github/templates/github/workflows/ci.yml")), false);
    assert.equal(judge("desktop-release.yml", read("skills/railcat-deploy/templates/release/desktop-release.yml")), false);
    assert.equal(judge("release.yml", read(".github/workflows/release.yml")), false);
  });

  it("knows the approver only when every job names an environment", () => {
    assert.deepEqual(environments(DEPLOY), ["production"]);
    assert.deepEqual(environments("jobs:\n  a:\n    runs-on: x\n    environment:\n      name: live # x\n      url: y\n"), ["live"]);
    assert.deepEqual(environments("jobs:\n  a:\n    runs-on: x\n    environment: {name: live, url: y}\n"), ["live"]);
    for (const text of [
      `${DEPLOY}  b:\n    runs-on: x\n`, // a second job without one
      "jobs:\n  a:\n    runs-on: x\n    steps:\n      - with:\n          environment: production\n", // an input of an action
      "jobs:\n  a:\n    runs-on: x\n    environment: ${{ inputs.env }}\n",
      `${DEPLOY}  b: {runs-on: x}\n`,
      `${DEPLOY}  b:\n    "runs-on": x\n`,
      `${DEPLOY}  b:\n    uses: ./.github/workflows/other.yml\n`,
    ])
      assert.equal(environments(text), null, text);
  });

  it("stays open without a confirmed approver, and leaves nothing else to check", { skip }, () =>
    withGitHub(({ at, git, run, commit, open, prs, reviewed, merge }) => {
      const state = () => prs()[0].state;
      git("switch", "-qc", "feat/1-a");
      commit("src/a.js", "1\n");
      ok(run("pr.sh", "deploys"));
      // the PR itself turns the setting off, which must not exempt it
      git("switch", "-q", "main");
      commit(".railcat/config.yaml", "deploy: { mode: x, trigger: on-merge }\n");
      git("push", "-q", "origin", "main");
      git("switch", "-q", "feat/1-a");
      git("merge", "-q", "--no-edit", "main");
      commit(".railcat/config.yaml", "deploy: { mode: x, trigger: manual }\n");
      reviewed();
      open(1, "feat/1-a", "main");
      refused(run("pr.sh", "deploys"), /trigger is on-merge/, 1);

      commit(".github/workflows/deploy.yml", DEPLOY);
      git("push", "-q", "origin", "HEAD");
      refused(merge(1), /별도 리뷰 미실행/, 1); // other gates are reported first
      reviewed();
      refused(merge(1), /environment production has no required reviewers/, 4);
      fs.writeFileSync(at("environment"), JSON.stringify({ protection_rules: [{ type: "wait_timer" }] }));
      refused(run("pr.sh", "deploys"), /no required reviewers/, 1);
      fs.writeFileSync(at("environment"), JSON.stringify({ protection_rules: [{ type: "required_reviewers" }] }));
      fs.writeFileSync(at("deployments"), "down");
      refused(run("pr.sh", "deploys"), /could not tell.*HTTP 502/, 1);

      const by = (login, sha, environment, app = null) =>
        fs.writeFileSync(at("deployments"), JSON.stringify([{ sha, environment, creator: { login }, performed_via_github_app: app && { slug: app } }]));
      const main = git("rev-parse", "origin/main");
      by("vercel[bot]", main, "Production");
      refused(run("pr.sh", "deploys"), /vercel\[bot\] deployed main to Production/, 1);
      assert.equal(state(), "OPEN");
      for (const other of [["vercel[bot]", main, "Preview"], ["vercel[bot]", git("rev-parse", "HEAD"), "Production"], ["a-person", main, "production", "github-actions"]]) {
        by(...other);
        ok(run("pr.sh", "deploys"));
      }
      ok(merge(1));
      assert.equal(state(), "MERGED");
    })
  );
});

describe("stacked and parallel PRs", () => {
  // feat/1-a changes line 5; feat/2-b is stacked on it and changes the same line again
  const stack = (ctx) => {
    const { git, run, commit, open } = ctx;
    git("switch", "-qc", "feat/1-a");
    commit("app.txt", LINES.replace("5", "five"));
    open(1, "feat/1-a", "main");
    git("switch", "-qc", "feat/2-b");
    commit("app.txt", LINES.replace("5", "five and more"));
    ok(run("pr.sh", "stack", "feat/1-a"));
    open(2, "feat/2-b", "feat/1-a");
  };
  const mine = (git) => git("diff", "origin/main...HEAD").split("\n").filter((l) => /^[-+][^-+]/.test(l));

  it("reviews a stacked branch against the one below, and never merges it into that", { skip }, () =>
    withGitHub((ctx) => {
      stack(ctx);
      const { git, run, reviewed, merge, prs } = ctx;
      assert.match(run("review.sh", "begin").stdout, new RegExp(`git diff ${git("rev-parse", "feat/1-a")} HEAD`));
      reviewed();
      refused(merge(2), /goes into feat\/1-a, not main/);
      refused(run("review.sh", "gate"), /stacked on feat\/1-a/);
      refused(run("pr.sh", "stack", "main"), /another issue branch/);
      assert.equal(prs()[1].state, "OPEN");
    })
  );

  it("follows the branch below while it is open, and drops its changes once it is squashed", { skip }, () =>
    withGitHub((ctx) => {
      stack(ctx);
      const { git, run, commit, squash, reviewed, merge, prs, open } = ctx;
      // the branch below gets a fix after a review
      git("switch", "-q", "feat/1-a");
      commit("fix.txt", "fix\n");
      git("push", "-q", "origin", "feat/1-a");
      git("switch", "-q", "feat/2-b");
      ok(run("pr.sh", "sync"));
      assert.equal(git("show", "HEAD:fix.txt"), "fix");
      reviewed();
      git("push", "-q", "origin", "feat/2-b");

      // another PR is merged first, then the one below
      git("switch", "-qc", "feat/3-c", "main");
      commit("app.txt", LINES.replace("1", "one"));
      open(3, "feat/3-c", "main");
      squash(3);
      squash(1);
      git("switch", "-q", "feat/2-b");
      git("fetch", "-q", "origin");
      assert.throws(() => git("merge", "origin/main"), "a plain merge conflicts");
      git("merge", "--abort");

      const before = git("rev-parse", "HEAD");
      const res = run("pr.sh", "sync");
      ok(res);
      assert.match(res.stdout, /app\.txt/);
      assert.deepEqual(mine(git), ["-five", "+five and more"]);
      assert.equal(git("show", "HEAD:app.txt") + "\n", LINES.replace("1", "one").replace("5", "five and more"));
      git("merge-base", "--is-ancestor", before, "HEAD"); // no force push needed
      assert.equal(prs()[1].baseRefName, "main");
      git("push", "-q", "origin", "feat/2-b");
      refused(merge(2), /별도 리뷰 미실행/); // the review was against the branch below
      reviewed();
      ok(merge(2));
      ok(run("pr.sh", "sync")); // repeating it changes nothing
    })
  );

  it("does not carry a review against the branch below over a clean sync", { skip }, () =>
    withGitHub((ctx) => {
      const { git, run, commit, open, squash, reviewed } = ctx;
      git("switch", "-qc", "feat/1-a");
      commit("a.js", "a\n");
      open(1, "feat/1-a", "main");
      git("switch", "-qc", "feat/2-b");
      commit("b.js", "b\n");
      ok(run("pr.sh", "stack", "feat/1-a"));
      reviewed();
      squash(1);
      ok(run("pr.sh", "sync"));
      assert.equal(git("diff", "--name-only", "origin/main...HEAD"), "b.js");
      refused(run("review.sh", "gate"), /미실행/);
      reviewed();
      ok(run("review.sh", "gate"));
    })
  );

  it("moves the PRs above to the default branch before it deletes the merged branch", { skip }, () =>
    withGitHub((ctx) => {
      stack(ctx);
      const { at, git, reviewed, merge, prs } = ctx;
      git("switch", "-q", "feat/1-a");
      reviewed();
      fs.writeFileSync(at("patch-fails"), "1");
      ok(merge(1));
      assert.equal(prs()[1].baseRefName, "feat/1-a");
      assert.notEqual(git("ls-remote", "origin", "feat/1-a"), "", "deleting it would close the PR above");
      fs.rmSync(at("patch-fails"));
      ok(merge(1)); // run again after the merge
      assert.equal(prs()[1].baseRefName, "main");
      assert.equal(git("ls-remote", "origin", "feat/1-a"), "");
    })
  );

  it("needs the newest default branch, and a conflict stops only its own branch", { skip }, () =>
    withGitHub(({ git, run, commit, open, squash, reviewed, merge, prs }) => {
      for (const [n, name, file, content] of [[1, "feat/1-a", "app.txt", LINES.replace("5", "a")], [2, "feat/2-b", "app.txt", LINES.replace("5", "b")], [3, "feat/3-c", "c.js", "c\n"]]) {
        git("switch", "-qc", name, "main");
        commit(file, content);
        open(n, name, "main");
        reviewed();
      }
      squash(1);
      refused(merge(3), /does not hold the newest main/);
      git("switch", "-q", "feat/2-b");
      const before = git("rev-parse", "HEAD");
      refused(run("pr.sh", "sync"), /Conflicts:\napp\.txt/, 3);
      assert.equal(git("rev-parse", "HEAD"), before);
      assert.equal(git("status", "--porcelain"), "");
      git("switch", "-q", "feat/3-c");
      ok(run("pr.sh", "sync"));
      assert.match(git("log", "-1", "--format=%s"), /^chore: main 병합 \(#3\)$/);
      git("push", "-q", "origin", "HEAD");
      ok(merge(3));
      assert.deepEqual(prs().map((p) => p.state), ["MERGED", "OPEN", "MERGED"]);
    })
  );

  it("asks when the branch below was closed without a merge", { skip }, () =>
    withGitHub((ctx) => {
      stack(ctx);
      const list = ctx.prs();
      list[0].state = "CLOSED";
      fs.writeFileSync(ctx.at("prs.json"), JSON.stringify(list));
      refused(ctx.run("pr.sh", "sync"), /no open or merged PR/);
    })
  );
});
