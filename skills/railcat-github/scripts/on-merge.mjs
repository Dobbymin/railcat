#!/usr/bin/env node
// Does merging HEAD into the default branch start a deployment that nobody approved?
//   node on-merge.mjs <default branch>   exit 0: no, or every one waits for an approver. Exit 1: yes, or it cannot be told
// Reads commits, not the working directory. It reads workflows as text, so it errs towards "yes".
// The engine's `railcat review gate` has the same workflow rule (internal/review/deploy.go); scripts/tests/fixtures/on-merge.json binds both.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

// What a deployment looks like, or needs: a word for it, a right to write, a machine of one's own, or a secret.
const SIGN =
  /deploy|publish|environment:|(^|[^-/\w])release|gh-release|create-release|semantic-release|release-please|changesets\/action|docker push|--push\b|push:\s*(true|\$)|self-hosted|(contents|packages|pages|id-token):\s*write|write-all|secrets:\s*inherit|uses:\s*["']?[^.\s"'][^\s]*\/\.github\/workflows\/|kubectl|helm |terraform apply|pulumi up|rsync |scp |ssh[ -]|wrangler|flyctl|vercel|netlify|firebase|gcloud |aws /im;
const SECRET = /\bsecrets\s*(\.\s*|\[\s*["'])(\w+)/g;
// secrets that reporting and caching in CI use
const HARMLESS = /^(GITHUB|CODECOV|CODECLIMATE|COVERALLS|SONAR|SNYK|TURBO|NX_CLOUD_ACCESS|CHROMATIC_PROJECT)_(TOKEN|REPO_TOKEN)$/i;
const signs = (text) => SIGN.test(text) || [...text.matchAll(SECRET)].some((m) => !HARMLESS.test(m[2]));
const code = (text) => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));

// The workflows of this repo that this one calls, directly or not.
function called(text, read, seen = new Set()) {
  for (const [, file] of code(text).join("\n").matchAll(/uses:\s*["']?\.\/(\.github\/workflows\/[\w.-]+)/g)) {
    if (seen.has(file)) continue;
    seen.add(file);
    called(read(file), read, seen);
  }
  return [...seen];
}

// A filter that is not a plain name or a name with * counts as a match.
const matches = (pattern, name) => {
  if (/[?+[\\]/.test(pattern)) return true;
  const star = pattern.indexOf("*");
  return star < 0 ? pattern === name : name.startsWith(pattern.slice(0, star));
};

// The entries of a list in the push filter; null when the key is missing.
function entries(push, key) {
  const found = push.match(new RegExp(`(^|[\\s{,])["']?${key}["']?\\s*:`));
  if (!found) return null;
  const rest = push.slice(found.index + found[0].length);
  const lines = rest.split("\n");
  let list = [];
  if (rest.trimStart().startsWith("[")) list = rest.trimStart().slice(1).split("]")[0].split(",");
  else if (lines[0].trim()) list = [lines[0]];
  else for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    if (!/^\s*-\s/.test(line)) break;
    list.push(line.replace(/^\s*-\s/, ""));
  }
  return list.map((v) => v.trim().replace(/^["']|["']$/g, "")).filter((v) => v && !v.startsWith("!"));
}
const passes = (list, names) => !list || !list.length || list.some((p) => names.some((n) => matches(p, n)));

/** Whether a push of `changed` to `branch` runs this workflow, and it looks like a deployment. `read` returns another workflow. */
export function deploysOnMerge(file, text, branch, changed, read = () => "") {
  const lines = code(text);
  if (![[file, text], ...called(text, read).map((f) => [f, read(f)])].some(([f, t]) => signs([f, ...code(t)].join("\n")))) return false;
  const start = lines.findIndex((l) => /^["']?on["']?\s*:/.test(l));
  if (start < 0) return true; // not readable this way
  const block = [lines[start].replace(/^["']?on["']?\s*:/, "")];
  for (const l of lines.slice(start + 1)) {
    if (!/^([\s\-\]}]|$)/.test(l)) break;
    block.push(l);
  }
  const on = block.map((l) => l.replace(/\s#.*/, ""));
  const all = on.join("\n");
  if (/\b(workflow_run|closed)\b/.test(all)) return true; // after CI on the default branch, or when a PR is closed
  if (!/\bpush\b/.test(all)) return false;
  let push = all.slice(Math.max(all.search(/\bpush\b/), 0));
  const at = on.findIndex((l) => /^\s*["']?push["']?\s*:/.test(l));
  if (at >= 0) {
    const indent = on[at].search(/\S/);
    const body = [on[at].replace(/^\s*["']?push["']?\s*:/, "")];
    for (const l of on.slice(at + 1)) {
      if (l.trim() && l.search(/\S/) <= indent) break;
      body.push(l);
    }
    push = body.join("\n");
  }
  const branches = entries(push, "branches");
  if (!branches && !entries(push, "branches-ignore") && (entries(push, "tags") || entries(push, "tags-ignore"))) return false;
  return passes(branches, [branch]) && passes(entries(push, "paths"), changed);
}

/** The GitHub environments of a workflow, or null unless every job names one. */
export function environments(text) {
  const lines = code(text);
  const jobs = lines.filter((l) => /^\s*runs-on\s*:/.test(l)).map((l) => l.search(/\S/));
  // a job written in another form is not counted above
  if (!jobs.length || lines.join("\n").match(/\bruns-on\b/g).length !== jobs.length || /uses:.*\.github\/workflows\//.test(lines.join("\n"))) return null;
  const names = [];
  lines.forEach((l, i) => {
    const value = l.match(/^\s*environment\s*:(.*)$/);
    if (!value || !jobs.includes(l.search(/\S/))) return;
    const inline = value[1].replace(/\s#.*/, "").trim();
    const name = (inline && !inline.startsWith("{") ? inline : (inline || lines.slice(i + 1, i + 3).join("\n")).match(/\bname\s*:\s*([^\s,}]+)/)?.[1]) ?? "";
    names.push(name.replace(/^["']|["']$/g, ""));
  });
  return names.length === jobs.length && names.every((n) => /^[\w.-]+$/.test(n)) ? [...new Set(names)] : null;
}

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });

function main(branch) {
  const base = `origin/${branch}`;
  const found = [];
  const changed = run("git", "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", `${base}...HEAD`).split("\0").filter(Boolean);
  const files = run("git", "ls-tree", "-r", "--full-tree", "--name-only", "-z", "HEAD", ".github/workflows/").split("\0").filter((f) => /\.ya?ml$/.test(f));
  let workflows = 0;
  for (const file of files) {
    const text = run("git", "show", `HEAD:${file}`);
    // a called workflow that is missing makes the run fail, so it deploys nothing
    const read = (other) => (files.includes(other) ? run("git", "show", `HEAD:${other}`) : "");
    if (!deploysOnMerge(file, text, branch, changed, read)) continue;
    workflows++;
    const names = environments(text);
    if (!names) {
      found.push(`${file}: not every job names a GitHub environment`);
      continue;
    }
    for (const name of names) {
      let reviewers = 0;
      try {
        reviewers = Number(run("gh", "api", `repos/{owner}/{repo}/environments/${name}`, "--jq", '[.protection_rules[]? | select(.type == "required_reviewers")] | length'));
      } catch {
        // missing or unreadable: no approval can be shown
      }
      if (!(reviewers > 0)) found.push(`${file}: environment ${name} has no required reviewers, or they cannot be read`);
    }
  }
  // both sides, so that a PR cannot exempt itself
  const configured = [base, "HEAD"].some((ref) => {
    if (!run("git", "ls-tree", "--full-tree", "--name-only", ref, ".railcat/config.yaml").trim()) return false;
    return /^[^#\n]*\btrigger\s*:\s*["']?on-merge\b/m.test(run("git", "show", `${ref}:.railcat/config.yaml`));
  });
  if (configured && !workflows) found.push(".railcat/config.yaml: deploy.trigger is on-merge, but no workflow shows who approves it");
  // Vercel, Netlify and others deploy without a workflow file, and report it to GitHub. Workflows do too, under the name
  // of whoever started them; those were judged above.
  const mine = new Set(run("git", "rev-list", "-n", "1000", base).split("\n"));
  const outside = ["", "&environment=Production"].map((only) => run("gh", "api", `repos/{owner}/{repo}/deployments?per_page=100${only}`, "--jq",
    '.[] | select(.performed_via_github_app.slug != "github-actions" and .creator.login != "github-actions[bot]") | [.sha, .environment, .creator.login // "unknown"] | @tsv')).join("\n");
  for (const line of outside.split("\n").filter(Boolean)) {
    const [sha, environment, who] = line.split("\t");
    if (mine.has(sha) && !/preview/i.test(environment)) found.push(`${who} deployed ${branch} to ${environment}`);
  }
  return [...new Set(found)];
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) {
    console.error("usage: on-merge.mjs <default branch>");
    process.exit(2);
  }
  try {
    const found = main(process.argv[2]);
    for (const line of found) console.log(line);
    process.exit(found.length ? 1 : 0);
  } catch (e) {
    console.log(`could not tell whether the merge deploys: ${String(e.stderr || e.message).trim()}`);
    process.exit(1);
  }
}
