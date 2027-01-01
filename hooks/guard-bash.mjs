import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseShell } from "./shell-parse.mjs";

function runGit(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function extractPayload(rawInput) {
  if (!rawInput) return { command: "", cwd: process.cwd(), antigravity: false };
  try {
    const data = JSON.parse(rawInput);
    const antigravity = Boolean(data?.toolCall);
    const input = antigravity ? data.toolCall.args : data?.tool_input;
    const toolInput = input && typeof input === "object" ? input : {};
    const command =
      toolInput.command ??
      toolInput.CommandLine ??
      data?.command ??
      data?.CommandLine ??
      "";
    const candidateCwd = (antigravity ? toolInput.Cwd || data.cwd : data?.cwd ?? toolInput.Cwd ?? toolInput.cwd) ?? "";
    const cwd =
      typeof candidateCwd === "string" && candidateCwd && fs.existsSync(candidateCwd) && fs.statSync(candidateCwd).isDirectory()
        ? candidateCwd
        : process.cwd();
    return { command: String(command), cwd, antigravity };
  } catch {
    // Fall back to the raw payload (stricter) when JSON parsing fails
    return { command: `${splitAtQuotes(String(rawInput))}\n${rawInput}`, cwd: process.cwd(), antigravity: false };
  }
}

// For text that cannot be parsed reliably: cut at every quote so that nothing stays hidden in a string.
function splitAtQuotes(text) {
  return text.replace(/\\n|["'`]/g, "\n");
}

class Blocked extends Error {}

const MAX_WORLDS = 500;
const DEFAULT_BRANCHES = new Set(["main", "master"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
// Commands that run the command given in their arguments
const WRAPPERS = new Set([
  "sudo", "doas", "env", "command", "builtin", "exec", "nohup", "setsid",
  "time", "nice", "ionice", "timeout", "stdbuf", "caffeinate", "xargs", "rtk",
]);
const RESERVED_WORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{"]);

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--attr-source"]);

// short/long: options that take the next word as their value
// attached: short options whose optional value is the rest of the same word
const OPTION_SPECS = {
  commit: {
    short: "mFCct",
    attached: "Su",
    long: ["message", "file", "author", "date", "template", "reuse-message", "reedit-message", "fixup", "squash", "trailer", "cleanup", "pathspec-from-file"],
  },
  push: { short: "o", attached: "", long: ["push-option", "repo", "receive-pack", "exec", "recurse-submodules"] },
  switch: { short: "cC", attached: "", long: ["create", "force-create", "orphan", "conflict"] },
  checkout: { short: "bB", attached: "", long: ["orphan", "conflict", "pathspec-from-file"] },
};
const NO_OPTIONS = { short: "", attached: "", long: [] };
const SSH_VALUE_OPTIONS = "BbcDEeFIiJLlmOoPpQRSWw";

function commandName(text) {
  return path.posix.basename(text).replace(/\.exe$/, "");
}

// Splits arguments into options [{ name, value }] and positionals, before and after `--`.
function parseArgs(words, spec) {
  const options = [];
  const positionals = [];
  let i = 0;
  for (; i < words.length && words[i].text !== "--"; i += 1) {
    const { text } = words[i];
    if (text.startsWith("--")) {
      const eq = text.indexOf("=");
      const name = eq === -1 ? text : text.slice(0, eq);
      let value = eq === -1 ? null : { ...words[i], text: text.slice(eq + 1) };
      if (eq === -1 && spec.long.includes(name.slice(2))) value = words[(i += 1)] ?? null;
      options.push({ name, value });
    } else if (text.length > 1 && text.startsWith("-")) {
      for (let j = 1; j < text.length; j += 1) {
        const letter = text[j];
        const rest = text.slice(j + 1);
        const takesNext = spec.short.includes(letter);
        const takesRest = takesNext || spec.attached.includes(letter);
        let value = takesRest && rest ? { ...words[i], text: rest } : null;
        if (takesNext && !rest) value = words[(i += 1)] ?? null;
        options.push({ name: `-${letter}`, value });
        if (takesRest) break;
      }
    } else {
      positionals.push(words[i]);
    }
  }
  const has = (...names) => options.some(({ name }) => names.includes(name));
  const valueOf = (...names) => options.findLast(({ name }) => names.includes(name))?.value ?? null;
  return { options, has, valueOf, positionals, afterDashes: words.slice(i + 1) };
}

/**
 * Walks the parsed command in order and throws Blocked at the first forbidden one.
 *
 * Nothing is executed, so whether `git switch` succeeds is unknown. Every step therefore maps a
 * "world" (working directory and branches) to the worlds it may leave behind on success (ok) and on failure
 * (fail). `&&` continues from ok, `||` from fail, `;` from both; a commit or push is blocked when
 * any world that reaches it is on the default branch.
 *
 * The world where a `cd` or switch failed equals the one where it never ran, so skipped `if`
 * bodies, background jobs and `cd x | y` (which leaves the parent shell in place) need no
 * modelling of their own: everything after them starts from both.
 */
class Guard {
  constructor() {
    this.gitCache = new Map();
  }

  git(args, cwd) {
    const key = JSON.stringify([cwd, args]);
    if (!this.gitCache.has(key)) this.gitCache.set(key, runGit(args, cwd));
    return this.gitCache.get(key);
  }

  runList(list, worlds) {
    let result = { ok: worlds, fail: [] };
    for (const andOr of list) result = this.runAndOr(andOr, union(result.ok, result.fail));
    return result;
  }

  runAndOr(andOr, worlds) {
    let state = { ok: worlds, fail: worlds };
    for (const { op, pipeline } of andOr) {
      const next = this.runPipeline(pipeline, op === "||" ? state.fail : state.ok);
      if (op === "&&") state = { ok: next.ok, fail: union(state.fail, next.fail) };
      else if (op === "||") state = { ok: union(state.ok, next.ok), fail: next.fail };
      else state = next;
    }
    return state;
  }

  runPipeline(pipeline, worlds) {
    let result = { ok: worlds, fail: [] };
    for (const command of pipeline) {
      const starts = union(result.ok, result.fail);
      // Independent switches multiply; a hook that times out would let the command through
      if (starts.length > MAX_WORLDS) throw new Blocked("명령이 너무 복잡해 판정할 수 없습니다. 나눠서 실행하세요.");
      result = merge(starts.map((world) => this.runCommand(command, world)));
    }
    if (pipeline.length === 1) return result;
    // The status is the last command's, so an earlier switch may have failed either way
    const all = union(result.ok, result.fail);
    return { ok: all, fail: all };
  }

  // A subshell can switch the branch for everyone, but its `cd` ends with it
  runSubshell(list, world) {
    const { ok, fail } = this.runList(list, [world]);
    const { cwd, previousCwd, cdFailed } = world;
    const restore = (worlds) => union(worlds.map((w) => ({ ...w, cwd, previousCwd, cdFailed })), []);
    return { ok: restore(ok), fail: restore(fail) };
  }

  runScript(text, worlds) {
    const { list, incomplete } = parseShell(text);
    const result = this.runList(list, worlds);
    if (incomplete) this.runList(parseShell(splitAtQuotes(text)).list, worlds);
    return result;
  }

  runCommand(command, world) {
    let worlds = [world];
    for (const sub of command.subs) {
      const results = merge(worlds.map((w) => this.runSubshell(sub, w)));
      worlds = union(results.ok, results.fail);
    }
    return merge(
      worlds.map((w) =>
        command.group ? this.runSubshell(command.group, w) : this.runWords(command.words, command.stdin, w),
      ),
    );
  }

  runWords(allWords, stdin, world) {
    let start = 0;
    while (
      start < allWords.length &&
      (RESERVED_WORDS.has(allWords[start].text) || /^[A-Za-z_]\w*\+?=/.test(allWords[start].text))
    ) {
      start += 1;
    }
    const words = allWords.slice(start);
    if (words.length === 0) return unchanged(world);

    const name = commandName(words[0].text);
    const args = words.slice(1);
    if (WRAPPERS.has(name)) {
      const verified = verifiedCommand(words);
      const viaEngine = verified ? this.runWords(verified, stdin, world) : null;
      // the wrapped command is still checked: "verify run --" may just be its arguments
      const target = args.findIndex(({ text }) => isInspected(commandName(text)));
      if (target === -1) return viaEngine ?? unchanged(world);
      const direct = this.runWords(args.slice(target), stdin, world);
      // either reading may be what runs, so a branch switch by either one counts
      return viaEngine ? merge([viaEngine, direct]) : direct;
    }
    if (SHELLS.has(name)) return this.runShell(args, stdin, world);
    if (name === "eval") return this.runScript(args.map(({ text }) => text).join(" "), [world]);
    if (name === "ssh") return this.runSsh(args, world);
    if (name === "cd") return this.runCd(args, world);
    if (name === "git") return this.runGitCommand(args, world);
    if (name === "docker") checkDocker(args.map(({ text }) => text));
    if (name === "docker-compose") checkDocker(["compose", ...args.map(({ text }) => text)]);
    const verified = verifiedCommand(words);
    return verified ? this.runWords(verified, stdin, world) : unchanged(world);
  }

  runShell(args, stdin, world) {
    const flag = args.findIndex(({ text }) => /^-[a-z]*c[a-z]*$/i.test(text));
    let script = null;
    if (flag !== -1) script = args.slice(flag + 1).find(({ text }) => !/^[-+]/.test(text))?.text ?? null;
    else if (args.every(({ text }) => text.startsWith("-"))) script = stdin;
    return script === null ? unchanged(world) : this.runSubshell(parseScript(script), world);
  }

  // The remote side has its own repositories; checking against the local one is only a safe guess
  runSsh(args, world) {
    let i = 0;
    while (i < args.length && args[i].text.startsWith("-")) {
      const { text } = args[i];
      i += text.length === 2 && SSH_VALUE_OPTIONS.includes(text[1]) ? 2 : 1;
    }
    const script = args.slice(i + 1).map(({ text }) => text).join(" ");
    this.runSubshell(parseScript(script), world);
    return unchanged(world);
  }

  // An unresolvable target (a variable, a directory created earlier in the command) stays put
  runCd(args, world) {
    const target = args.find(({ text }) => text === "-" || !text.startsWith("-"))?.text;
    const cwd = target === "-" ? world.previousCwd : target && resolveDirectory(target, world.cwd);
    if (!cwd) return unchanged(world);
    return { ok: [{ ...world, cwd, previousCwd: world.cwd, cdFailed: false }], fail: [{ ...world, cdFailed: true }] };
  }

  runGitCommand(args, world) {
    let cwd = world.cwd;
    const repoArgs = [];
    let i = 0;
    for (; i < args.length && args[i].text.startsWith("-"); i += 1) {
      const { text } = args[i];
      if (/^--(git-dir|work-tree)=/.test(text)) repoArgs.push(text);
      if (!GIT_VALUE_OPTIONS.has(text)) continue;
      i += 1;
      const value = args[i]?.text ?? "";
      if (text === "-C") cwd = resolveDirectory(value, cwd) ?? cwd;
      if (text === "--git-dir" || text === "--work-tree") repoArgs.push(`${text}=${value}`);
    }
    const subcommand = args[i]?.text;
    if (!subcommand) return unchanged(world);

    const parsed = parseArgs(args.slice(i + 1), OPTION_SPECS[subcommand] ?? NO_OPTIONS);
    const noVerify = ["--no-veri", "--no-verif", "--no-verify"]; // git accepts unique prefixes
    if (parsed.has(...noVerify) || (subcommand === "commit" && parsed.has("-n"))) {
      throw new Blocked("--no-verify 금지. git hook 실패 원인을 고친 뒤 다시 커밋하세요.");
    }

    const repo = {
      git: (gitArgs) => this.git([...repoArgs, ...gitArgs], cwd),
    };
    repo.key = repo.git(["rev-parse", "--absolute-git-dir"]) ?? cwd;
    repo.state = world.branches[repo.key] ?? {
      branch: repo.git(["branch", "--show-current"]) ?? "",
      previous: null,
      switchFailed: false,
    };

    repo.uncertain = world.cdFailed || repo.state.switchFailed;

    if (subcommand === "commit") checkCommit(repo);
    if (subcommand === "push") checkPush(parsed, repo);
    if (subcommand === "switch" || subcommand === "checkout") {
      return switchBranch(subcommand, parsed, repo, world);
    }
    return unchanged(world);
  }
}

function isInspected(name) {
  return WRAPPERS.has(name) || SHELLS.has(name) || ["git", "docker", "docker-compose", "eval", "ssh", "railcat"].includes(name);
}

// The command that `railcat verify run ... -- <command>` runs itself, or that `automation add` registers for a
// scheduler, which no hook sees. The engine splits at the first `--` too; one before these words belongs to a
// wrapper. Any program name, since the path to the engine is often a variable. `cd` is left out: it cannot move
// this shell.
function verifiedCommand(words) {
  const texts = words.map(({ text }) => text);
  for (const [group, action] of [["verify", "run"], ["automation", "add"]]) {
    const first = texts.indexOf(group);
    const second = first === -1 ? -1 : texts.indexOf(action, first + 1);
    const dashes = second === -1 ? -1 : texts.indexOf("--", second + 1);
    const target = dashes === -1 ? [] : words.slice(dashes + 1);
    if (target.length > 0 && commandName(target[0].text) !== "cd") return target;
  }
  return null;
}

function parseScript(text) {
  const { list, incomplete } = parseShell(text);
  return incomplete ? [...list, ...parseShell(splitAtQuotes(text)).list] : list;
}

function unchanged(world) {
  return { ok: [world], fail: [world] };
}

function union(a, b) {
  return [...new Map([...a, ...b].map((world) => [JSON.stringify(world), world])).values()];
}

function merge(results) {
  return {
    ok: union(results.flatMap(({ ok }) => ok), []),
    fail: union(results.flatMap(({ fail }) => fail), []),
  };
}

function resolveDirectory(target, cwd) {
  const resolved = path.resolve(cwd, target.replace(/^~(?=\/|$)/, os.homedir()));
  return fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() ? resolved : null;
}

function checkCommit({ git, state, uncertain }) {
  if (!DEFAULT_BRANCHES.has(state.branch)) return;
  // First commit in an empty repo is the only allowed default-branch commit
  if (git(["rev-parse", "--verify", "-q", "HEAD"]) === null) return;
  if (uncertain) {
    throw new Blocked("앞의 브랜치 전환이나 cd가 실패하면 main에 commit됩니다. commit까지 && 로 이으세요.");
  }
  throw new Blocked("main 브랜치에서 commit 금지. /railcat:work 로 이슈 브랜치를 만드세요.");
}

function checkPush(parsed, { git, state, uncertain }) {
  const refspecs = [...parsed.positionals, ...parsed.afterDashes].slice(1).map(({ text }) => text);
  const pushesToDefault = refspecs.some((refspec) => {
    const target = refspec.replace(/^\+/, "").split(":").at(-1).replace(/^(refs\/)?heads\//, "");
    return DEFAULT_BRANCHES.has(target);
  });
  if (parsed.has("--force", "-f") || refspecs.some((refspec) => refspec.startsWith("+"))) {
    throw new Blocked("force push 금지.");
  }
  const onDefault = DEFAULT_BRANCHES.has(state.branch);
  if (!pushesToDefault && !onDefault) return;

  // First push (exactly 1 commit, no origin remote refs yet) is the only allowed default-branch push
  const firstPush =
    git(["rev-list", "--count", "HEAD"]) === "1" && git(["for-each-ref", "refs/remotes/origin"]) === "";
  if (firstPush) return;
  if (pushesToDefault) throw new Blocked("main 직접 push 금지. 이슈 브랜치와 PR을 사용하세요.");
  if (uncertain) {
    throw new Blocked("앞의 브랜치 전환이나 cd가 실패하면 main에서 push됩니다. push까지 && 로 이으세요.");
  }
  throw new Blocked("main 브랜치에서 push 금지. /railcat:work 로 이슈 브랜치를 만드세요.");
}

function switchBranch(subcommand, parsed, repo, world) {
  const { state } = repo;
  const move = (next) => ({ ...world, branches: { ...world.branches, [repo.key]: { ...state, ...next } } });
  const target = switchTarget(subcommand, parsed, repo);
  if (target === null) return unchanged(world);

  const ok = [move({ branch: target.name, previous: state.branch, switchFailed: false })];
  // The real name is only known at run time, so the current branch stays possible
  if (target.dynamic) ok.push(world);
  return { ok, fail: [move({ switchFailed: true })] };
}

// Branch that `git switch`/`git checkout` moves to ("" when detached), or null when it stays.
function switchTarget(subcommand, parsed, { git, state }) {
  // --patch and --pathspec-from-file (and their prefixes) edit files and leave HEAD alone
  if (subcommand === "checkout" && parsed.options.some(({ name }) => name === "-p" || name.startsWith("--pat"))) {
    return null;
  }
  const created = parsed.valueOf("-c", "-C", "-b", "-B", "--create", "--force-create", "--orphan");
  if (created) return { name: created.text, dynamic: created.dynamic };

  const [first, ...others] = parsed.positionals;
  if (!first) return null;
  if (parsed.has("-d", "--detach")) return { name: "", dynamic: false };
  if (first.text === "-") {
    const previous = state.previous ?? git(["rev-parse", "--abbrev-ref", "@{-1}"]);
    return previous === null ? null : { name: previous, dynamic: false };
  }
  if (parsed.has("-t", "--track")) return { name: first.text.replace(/^[^/]+\//, ""), dynamic: first.dynamic };
  if (subcommand === "switch" || first.dynamic) return { name: first.text, dynamic: first.dynamic };

  // `git checkout <x>` is a branch or a path; only a known branch name moves HEAD
  if (others.length > 0 || parsed.afterDashes.length > 0) return null;
  // for-each-ref also matches by directory prefix, so compare the whole name
  const refs = git(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"])?.split("\n") ?? [];
  const known = refs.some((ref) => ref.replace(/^refs\/(heads|remotes\/[^/]+)\//, "") === first.text);
  return known ? { name: first.text, dynamic: false } : null;
}

function checkDocker(args) {
  const after = (...names) => {
    const index = args.findIndex((_, i) => names.every((name, j) => args[i + j] === name));
    return index === -1 ? null : args.slice(index + names.length);
  };
  if (after("volume", "prune")) {
    throw new Blocked("docker volume prune 금지 (DB 볼륨 손실).");
  }
  const removesVolumes = (arg) => arg === "--volumes" || arg === "--volumes=true";
  if (after("system", "prune")?.some(removesVolumes)) {
    throw new Blocked("docker system prune --volumes 금지 (DB 볼륨 손실).");
  }
  const compose = after("compose");
  const down = compose?.includes("down") ? compose.slice(compose.indexOf("down") + 1) : [];
  // `-t` takes a value, so a `v` after it is not the volumes flag
  if (down.some((arg) => removesVolumes(arg) || /^-[a-su-z]*v/.test(arg))) {
    throw new Blocked("docker compose down -v 금지 (DB 볼륨 손실).");
  }
}

export function evaluateGuard({ command, cwd = process.cwd() }) {
  try {
    new Guard().runScript(String(command ?? ""), [{ cwd, previousCwd: null, cdFailed: false, branches: {} }]);
  } catch (error) {
    if (error instanceof Blocked) return { blocked: true, reason: error.message };
    throw error;
  }
  return { blocked: false, reason: null };
}

function main() {
  const raw = fs.readFileSync(0, "utf8");
  const { command, cwd, antigravity } = extractPayload(raw);
  if (antigravity) {
    // Antigravity ignores a hook that fails: only exit 0 with a decision blocks, also when the guard itself breaks
    let result;
    try {
      result = evaluateGuard({ command, cwd });
    } catch (error) {
      result = { blocked: true, reason: `검사 실패 (${error.message})` };
    }
    process.stdout.write(JSON.stringify(result.blocked ? { decision: "deny", reason: `railcat guard: ${result.reason}` } : {}));
    return;
  }
  const result = evaluateGuard({ command, cwd });
  if (result.blocked) {
    process.stderr.write(`railcat guard: ${result.reason}\n`);
    process.exit(2);
  }
}

// node resolves links in import.meta.url but not in argv: without realpath a linked plugin folder blocks nothing
const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
