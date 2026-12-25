import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPTS = path.join(REPO_ROOT, "skills/railcat-github/scripts");
const hasJq = spawnSync("jq", ["--version"]).status === 0;

// an issue branch with one committed change on top of origin/main
function withRepo(fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "railcat-review-")));
  const repo = path.join(root, "repo");
  const bin = path.join(root, "bin");
  const run = (script, args, input = "") =>
    spawnSync("bash", [path.join(SCRIPTS, script), ...args], {
      cwd: repo,
      input,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
  const git = (...args) =>
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
    git("add", "-A");
    git("commit", "-qm", file);
  };
  try {
    fs.mkdirSync(repo);
    fs.mkdirSync(bin);
    git("init", "-q", "--bare", "-b", "main", "../origin.git");
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "../origin.git");
    commit("app.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n");
    git("push", "-q", "origin", "main");
    git("switch", "-qc", "feat/1-a");
    return fn({ root, repo, bin, git, commit, review: (args, input) => run("review.sh", args, input), pr: (...args) => run("pr.sh", args) });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const ok = (res) => assert.equal(res.status, 0, res.stderr);
const refused = (res, why) => {
  assert.notEqual(res.status, 0, res.stdout);
  assert.match(res.stderr, why);
};

describe("separate review", () => {
  it("binds the result to the change: code, guides and agent rules need a new review, other documents do not", () =>
    withRepo(({ commit, review }) => {
      commit("app.txt", "one\n2\n3\n4\n5\n6\n7\n8\n9\n");
      refused(review(["gate"]), /미실행/);
      refused(review(["pass"]), /no review was started/);
      ok(review(["begin"]));
      ok(review(["pass"]));
      ok(review(["gate"]));
      commit("docs/prd.md", "text\n");
      ok(review(["gate"]));
      for (const file of ["src/a.js", "docs/SECURITY.md", "apps/web/AGENTS.md", ".claude/skills/verify/SKILL.md", "docs/conventions/x.md"]) {
        commit(file, "changed\n");
        refused(review(["gate"]), /미실행/);
        ok(review(["begin"]));
        ok(review(["pass"]));
      }
    }));

  it("needs no review for a change of documents only", () =>
    withRepo(({ commit, review }) => {
      commit("README.md", "text\n");
      ok(review(["gate"]));
    }));

  it("keeps the result when the default branch is merged without touching the change, and drops it otherwise", () =>
    withRepo(({ git, commit, review }) => {
      commit("app.txt", "1\n2\n3\n4\n5\n6\n7\n8\nnine\n");
      ok(review(["begin"]));
      ok(review(["pass"]));
      const mergeMain = (content) => {
        git("switch", "-q", "main");
        commit("app.txt", content);
        git("push", "-q", "origin", "main");
        git("switch", "-q", "feat/1-a");
        git("merge", "-q", "--no-edit", "origin/main");
      };
      mergeMain("0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n"); // moves the changed line
      ok(review(["gate"]));
      // a merge resolved by hand
      assert.throws(() => mergeMain("0\n1\n2\n3\n4\n5\n6\n7\n8\nNINE\n"));
      commit("app.txt", "0\n1\n2\n3\n4\n5\n6\n7\n8\nnine\n");
      refused(review(["gate"]), /미실행/);
    }));

  it("needs a new review when the same edit moves to another place with the same surroundings", () =>
    withRepo(({ git, commit, review }) => {
      const block = "a\nb\nc\ndebug: false\nx\ny\nz\n";
      git("switch", "-q", "main");
      commit("config.yml", `staging\n${block}production\n${block}`);
      git("push", "-q", "origin", "main");
      git("switch", "-qc", "feat/2-b");
      const at = (n) => {
        let i = 0;
        return `staging\n${block}production\n${block}`.replace(/false/g, (m) => (i++ === n ? "true" : m));
      };
      commit("config.yml", at(0));
      ok(review(["begin"]));
      ok(review(["pass"]));
      commit("config.yml", at(1));
      refused(review(["gate"]), /미실행/);
    }));

  it("works with a git that has no merge-tree --write-tree (before 2.38)", () =>
    withRepo(({ bin, git, commit, review }) => {
      const real = execFileSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      fs.writeFileSync(path.join(bin, "git"), `#!/usr/bin/env bash\n[ "$1" != merge-tree ] || exit 129\nexec "${real}" "$@"\n`, { mode: 0o755 });
      commit("app.txt", "changed\n");
      const pass = () => (ok(review(["begin"])), ok(review(["pass"])), ok(review(["gate"])));
      pass();
      git("switch", "-q", "main");
      commit("other.txt", "x\n");
      git("push", "-q", "origin", "main");
      git("switch", "-q", "feat/1-a");
      git("merge", "-q", "--no-edit", "origin/main");
      refused(review(["gate"]), /미실행/);
      pass();
    }));

  it("rejects a result when files or HEAD changed during the review", () =>
    withRepo(({ repo, commit, review }) => {
      commit("app.txt", "bad\n");
      ok(review(["begin"]));
      fs.writeFileSync(path.join(repo, "app.txt"), "good\n");
      refused(review(["pass"]), /does not edit/);
      refused(review(["begin"]), /uncommitted/);
      commit("app.txt", "good\n");
      refused(review(["pass"]), /HEAD moved/);
      refused(review(["gate"]), /미실행/);
    }));

  it("stops after three blocked rounds until the user allows more", () =>
    withRepo(({ commit, review }) => {
      for (let i = 1; i <= 3; i++) {
        commit("app.txt", `try ${i}\n`);
        ok(review(["begin"]));
        refused(review(["block"]), /needs its findings/);
        ok(review(["block"], `차단 1. 문제 ${i}`));
        refused(review(["gate"]), /차단/);
      }
      commit("app.txt", "try 4\n");
      assert.equal(review(["begin"]).status, 3);
      const more = review(["begin", "--more"]);
      ok(more);
      assert.match(more.stdout, /문제 3/, "the reviewer sees the last findings");
      ok(review(["pass"]));
      ok(review(["gate"]));
    }));
});

describe("PR comments before the merge", () => {
  // gh stub: serves a fixture through the real --jq filter; only `owner` can write
  const setup = ({ root, bin, git, commit, review }) => {
    commit("app.txt", "changed\n");
    ok(review(["begin"]));
    ok(review(["pass"]));
    git("push", "-q", "origin", "HEAD");
    const data = path.join(root, "data.json");
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/usr/bin/env bash
for last; do :; done
case "$*" in
  "api graphql "*reviewThreads*) jq -r "$last" "${data}";;
  "api repos/{owner}/{repo}/collaborators/owner/permission"*) echo admin;;
  "api repos/{owner}/{repo}/collaborators/reader/permission"*) echo read;;
  "api repos/{owner}/{repo}/collaborators/down/permission"*) echo "HTTP 500" >&2; exit 1;;
  "api repos/{owner}/{repo}/collaborators/"*) echo "gh: Not Found (HTTP 404)" >&2; exit 1;;
  "pr view "*) git rev-parse HEAD;;
  "pr merge "*) echo merged >> "${root}/merged";;
esac
`,
      { mode: 0o755 }
    );
    const by = (login, rest) => ({ author: login && { login }, url: `https://x/${rest.id ?? "t"}`, ...rest });
    const list = (nodes = []) => ({ totalCount: nodes.length, nodes });
    const serve = ({ threads, opinions, reviews, comments } = {}) =>
      fs.writeFileSync(
        data,
        JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: list(threads),
                latestOpinionatedReviews: list(opinions),
                reviews: list(reviews),
                comments: list(comments),
              },
            },
          },
        })
      );
    return { by, list, serve, merged: () => fs.existsSync(path.join(root, "merged")) };
  };
  const ids = (res) => (ok(res), res.stdout.split("\n").filter(Boolean).map((l) => l.split("\t")[0]));

  it("lists only what people with write access left open", { skip: !hasJq && "jq not installed" }, () =>
    withRepo((ctx) => {
      const { by, list, serve } = setup(ctx);
      serve();
      assert.deepEqual(ids(ctx.pr("comments", "7")), []);
      const thread = (id, login, isResolved) => ({ id, isResolved, comments: list([].concat(login).map((l) => by(l, { id }))) });
      serve({
        threads: [thread("PRRT_1", "owner", false), thread("PRRT_2", "owner", true), thread("PRRT_3", "reader", false), thread("PRRT_4", ["some-bot", "owner", "owner"], false)],
        opinions: [by("owner", { id: "R1", state: "CHANGES_REQUESTED" }), by("owner", { id: "R2", state: "APPROVED" })],
        reviews: [by("owner", { id: "R3", state: "COMMENTED", body: "fix this" }), by("owner", { id: "R4", state: "COMMENTED", body: "" })],
        comments: [
          by("owner", { id: "C1", body: "bug" }),
          by("owner", { id: "C2", body: "bug two" }),
          by("owner", { id: "C3", body: "고쳤습니다\n\n<!-- railcat-answers: C2 -->" }),
          by("reader", { id: "C4", body: "<!-- railcat-answers: C1 -->" }), // cannot close C1
          by("some-bot", { id: "C5", body: "noise" }),
          by(null, { id: "C6", body: "deleted account" }),
        ],
      });
      assert.deepEqual(ids(ctx.pr("comments", "7")), ["PRRT_1", "PRRT_4", "R1", "R3", "C1"]);
      refused(ctx.pr("seen", "7", "PRRT_1"), /answer/);
      ok(ctx.pr("seen", "7", "C1"));
      assert.deepEqual(ids(ctx.pr("comments", "7")), ["PRRT_1", "PRRT_4", "R1", "R3"]);
    })
  );

  it("does not merge without a review, with an open comment, or when comments cannot be read", { skip: !hasJq && "jq not installed" }, () =>
    withRepo((ctx) => {
      const { by, serve, merged } = setup(ctx);
      const merge = () => ctx.pr("merge", "7", "now", "--not-runnable", "test");
      serve({ comments: [by("owner", { id: "C1", body: "bug" })] });
      refused(merge(), /open comments/);
      serve({ comments: [by("down", { id: "C1", body: "bug" })] });
      refused(merge(), /permission/);
      fs.writeFileSync(path.join(ctx.root, "data.json"), "not json");
      refused(merge(), /could not read/);
      serve({ comments: [by("owner", { id: "C1", body: "bug" })] });
      const many = JSON.parse(fs.readFileSync(path.join(ctx.root, "data.json"), "utf8"));
      many.data.repository.pullRequest.comments.totalCount = 101;
      fs.writeFileSync(path.join(ctx.root, "data.json"), JSON.stringify(many));
      refused(merge(), /more than 100/);
      serve();
      assert.equal(merged(), false);
      ok(merge());
      assert.equal(merged(), true);
      ctx.commit("app.txt", "changed again\n");
      refused(merge(), /별도 리뷰 미실행/);
    })
  );
});
