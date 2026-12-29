// The commit rule at the moment git updates a reference (issue #670).
//
// The guardrails' text gate reads a shell command and asks before it runs. Text
// can always hide a commit, so this is the backstop: git's own
// reference-transaction hook, which sees the real repository and which
// --no-verify does not skip. It is active only where shellEnv() is applied: the
// environment of the agent's own bash calls. A person's terminal, CI and coop's
// own git calls never get it, and nothing is written into any repository.
//
// The rule: an update may not bring in a commit this repository did not have
// that changes source, unless a person approved that commit. Moving to commits
// that are already here or were just fetched (fast-forward, reset, checkout, new
// branch, clone, fetch, pull) always passes. Source versus docs is
// lib/commit-policy.mjs, the same rule the text gate uses.
//
// The environment is a guard against slips, not a sandbox: a command that clears
// it runs git without the hook (docs/guardrails-reference.md names the limits).

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { canonicalRepoPath, commitPolicyFrom, isAllowedCommitPath } from "./commit-policy.mjs";

/** `<profile dir>/commit-approvals`: one file per approved commit, written by the
 *  guardrails and claimed (deleted) by the hook. A session never writes it. */
export const COMMIT_APPROVALS_DIR = "commit-approvals";
export const APPROVAL_MINUTES = 10;
const CALL_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// --- The guardrails' side -------------------------------------------------------

/** `env` for one agent shell call: git reads coop's hooks folder as its last,
 *  winning, environment-supplied setting. `callId` names the call's approvals. */
export function shellEnv(env, { hooksDir, entries, approvalsDir, auditFile, callId = "" }) {
  const count = /^\d+$/.test(env.GIT_CONFIG_COUNT || "") ? Number(env.GIT_CONFIG_COUNT) : 0;
  return {
    ...env,
    GIT_CONFIG_COUNT: String(count + 1),
    [`GIT_CONFIG_KEY_${count}`]: "core.hooksPath",
    [`GIT_CONFIG_VALUE_${count}`]: hooksDir.replace(/\\/g, "/"),
    // For the hooks: the count without coop's entry (it finds the repository's own
    // hooks), the Node that Pi runs on, and the session's policy snapshot.
    COOP_GIT_CONFIG_COUNT: String(count),
    COOP_COMMIT_GATE_NODE: process.execPath,
    COOP_COMMIT_GATE: JSON.stringify({ entries, approvalsDir, auditFile }),
    COOP_COMMIT_CALL: callId,
  };
}

export const newCallId = () => randomUUID();

/** Record the commits a person approved for one shell call: one file per commit.
 *  `dirs` holds the folder each commit runs in, or null when the command does not
 *  name it (the approval then holds for this call alone). */
export function recordApprovals(approvalsDir, callId, dirs, now = Date.now()) {
  mkdirSync(approvalsDir, { recursive: true });
  for (const name of readdirSync(approvalsDir)) { // left by a session that ended mid-call
    const file = join(approvalsDir, name);
    if (!readApproval(file, now)) removeFile(file);
  }
  dirs.forEach((dir, n) => writeFileSync(join(approvalsDir, `${callId}-${n}.json`), JSON.stringify({
    schema_version: 1, dir, created_at: new Date(now).toISOString(), expires_at: new Date(now + APPROVAL_MINUTES * 60_000).toISOString(),
  }) + "\n", { flag: "wx", mode: 0o600 }));
}

/** Drop what is left of a call's approvals (the call ended). */
export function clearApprovals(approvalsDir, callId) {
  for (const file of approvalFiles(approvalsDir, callId)) removeFile(file);
}

function removeFile(file) {
  try { unlinkSync(file); return true; } catch { return false; }
}

function approvalFiles(approvalsDir, callId) {
  if (!approvalsDir || !CALL_ID.test(callId || "")) return [];
  try { return readdirSync(approvalsDir).filter((f) => f.startsWith(`${callId}-`)).sort().map((f) => join(approvalsDir, f)); } catch { return []; }
}

/** One approval, or null when it is malformed, expired or longer than allowed. */
function readApproval(file, now) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const created = Date.parse(raw.created_at), expires = Date.parse(raw.expires_at);
    if (raw.schema_version !== 1 || !(raw.dir === null || typeof raw.dir === "string")) return null;
    if (!(created <= now + 60_000) || !(expires > now) || expires - created > APPROVAL_MINUTES * 60_000) return null;
    return { file, dir: raw.dir };
  } catch { return null; }
}

// --- The hook's side ------------------------------------------------------------

const ZERO = /^0+$/;
const CHECKED_REF = /^(HEAD$|refs\/(heads|tags|remotes)\/)/;
const KNOWN = ["--branches", "--remotes", "--tags"];

function git(args, { input, env } = {}) {
  const r = spawnSync("git", args, { input, encoding: "utf8", maxBuffer: 1 << 30, windowsHide: true, env: { ...(env || process.env), GIT_NO_REPLACE_OBJECTS: "1" } });
  return { ok: !r.error && r.status === 0, out: r.stdout || "" };
}
function gitOrThrow(args, options) {
  const r = git(args, options);
  if (!r.ok) throw new Error(`git ${args[0]} failed`);
  return r.out;
}
const lines = (text) => text.split("\n").filter(Boolean);

/** Git in another folder: the variables that point this process at its repository must go. */
function gitDirOf(dir) {
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY"]) delete env[name];
  const r = git(["-C", dir, "rev-parse", "--absolute-git-dir", "--git-common-dir"], { env });
  if (!r.ok) return null;
  const [gitDir, common] = lines(r.out);
  return { gitDir: canonicalRepoPath(gitDir), common: canonicalRepoPath(resolve(dir, common)) };
}

/** The new values worth checking: [object or `ref:` target]. */
export function checkedTips(input, prePush = false) {
  const tips = [];
  for (const line of lines(input)) {
    const f = line.split(" ");
    if (prePush) { if (f[1] && !ZERO.test(f[1]) && !/^refs\/notes\//.test(f[2])) tips.push(f[1]); continue; }
    const [, value, ref] = f;
    if (!value || !ref || ZERO.test(value)) continue;
    if (value.startsWith("ref:")) { // git 2.46+ reports a symbolic ref's target
      if (CHECKED_REF.test(ref) && !CHECKED_REF.test(value.slice(4))) tips.push(value.slice(4));
    } else if (CHECKED_REF.test(ref)) tips.push(value);
  }
  return [...new Set(tips)];
}

/** Where this repository lives, as git reports it to the hook. */
function repository() {
  const out = lines(git(["rev-parse", "--absolute-git-dir", "--git-common-dir", "--git-path", "FETCH_HEAD", "--git-path", "index", "--show-toplevel"]).out);
  if (out.length < 4) throw new Error("git named no repository");
  const [gitDir, common, fetchHead, index] = out.slice(0, 4).map((p) => resolve(p));
  const top = out[4] ? resolve(out[4]) : "";
  return { gitDir: canonicalRepoPath(gitDir), common: canonicalRepoPath(common), fetchHead, index, top };
}

/** Commits the last fetch brought from another repository (FETCH_HEAD, which git
 *  writes before it moves the refs). A fetch from this same repository is no
 *  fetch: it would turn any loose commit into a branch. */
function fetchedTips(repo) {
  let text = "";
  try { text = readFileSync(repo.fetchHead, "utf8"); } catch { return []; }
  const own = new Map();
  const isOwn = (url) => {
    if (!own.has(url)) {
      const path = resolve(url.replace(/^file:\/\/(?=\/)/, ""));
      const there = [path, `${path}.git`, join(path, ".git")].filter(existsSync).map(gitDirOf).find(Boolean);
      own.set(url, !!there && there.common === repo.common);
    }
    return own.get(url);
  };
  return lines(text).map((l) => l.split("\t")).filter((f) => f.length >= 3 && !isOwn(f[2].slice(f[2].lastIndexOf(" of ") + 1).replace(/^of /, ""))).map((f) => f[0]);
}

/** `git clone` sets its first refs before any ref exists (git 2.46+), with GIT_DIR
 *  set for its hooks. A new repository a commit is made in has an index, and no
 *  remote. */
function isClone(repo, env) {
  return !!env.GIT_DIR && !existsSync(repo.index) && !git(["for-each-ref", "--count=1"]).out.trim() && !!git(["config", "--get-regexp", "^remote\\..*\\.url$"]).out.trim();
}

/** The paths the new commits change, as committed (-z: no quoting). */
function changedPaths(commits, fetched) {
  const files = new Set();
  const add = (out) => out.split("\0").forEach((f) => { if (f) files.add(f); });
  const diff = ["diff-tree", "-r", "--root", "--no-commit-id", "--name-only", "--no-renames", "--ignore-submodules=none", "-z"];
  const plain = commits.filter((c) => c.parents.length < 2);
  if (plain.length) add(gitOrThrow([...diff, "--stdin"], { input: plain.map((c) => `${c.id}\n`).join("") }));
  for (const { id, parents } of commits.filter((c) => c.parents.length > 1)) {
    // A merge counts for all it brings to its first parent, as in the text gate.
    // Merging what the remote already has (`git pull`) counts only for what the
    // merge itself wrote: nothing when git merged it alone.
    const others = [...parents.slice(1), "^" + parents[0], ...fetched.map((t) => "^" + t)].join("\n") + "\n";
    if (!gitOrThrow(["rev-list", "-n1", "--ignore-missing", "--stdin", "--not", "--remotes"], { input: others }).trim()) {
      const own = git(["show", "--remerge-diff", "--format=", "--name-only", "--no-renames", "-z", id]);
      add(own.ok ? own.out : gitOrThrow([...diff, "-c", id]));
    } else add(gitOrThrow([...diff, parents[0], id]));
  }
  return [...files];
}

/** Claim one approval of this call for this repository. Deleting the file is the
 *  claim, so two updates never share one. */
function claimApproval(gate, callId, repo, now) {
  const open = approvalFiles(gate.approvalsDir, callId).map((f) => readApproval(f, now)).filter(Boolean);
  open.sort((a, b) => Number(a.dir === null) - Number(b.dir === null));
  for (const { file, dir } of open) {
    if (dir !== null && gitDirOf(dir)?.gitDir !== repo.gitDir) continue;
    if (removeFile(file)) return true;
  }
  return false;
}

function audit(gate, repo, decision, files) {
  try {
    if (gate.auditFile) appendFileSync(gate.auditFile, JSON.stringify({ ts: new Date().toISOString(), cwd: repo.top || repo.gitDir, kind: "commit-block", tool: "git-hook", decision, label: "source commit at the ref update", detail: files.slice(0, 8).join(", "), pid: process.pid }) + "\n");
  } catch { /* logging never changes the decision */ }
}

/** Null when the update may go on, else the reason it may not. `kind` is
 *  "ref-update" (reference-transaction, `prepared`) or "push" (pre-push: git does
 *  not run the hook in the repository a push writes to, so a push may only send
 *  commits this one already has). */
export function checkUpdate(kind, input, env = process.env, now = Date.now()) {
  const wanted = checkedTips(input, kind === "push");
  if (!wanted.length) return null;
  // Only commits (a tag may name any object); a tag object reads as its commit.
  const tips = lines(gitOrThrow(["cat-file", "--batch-check"], { input: wanted.map((t) => `${t}^{commit}\n`).join("") }))
    .map((l) => l.split(" ")).filter((f) => f[1] === "commit").map((f) => f[0]);
  if (!tips.length) return null;
  const stdin = (more) => ({ input: [...tips, ...more.map((t) => `^${t}`)].join("\n") + "\n" });
  if (!gitOrThrow(["rev-list", "-n1", "--stdin", "--not", ...KNOWN], stdin([])).trim()) return null;

  const repo = repository();
  if (kind !== "push" && isClone(repo, env)) return null;
  const fetched = fetchedTips(repo);
  // HEAD's own history covers a detached HEAD and undoing a reset or a deleted branch.
  // An entry with no message is `git symbolic-ref`, which older git runs no hook for.
  const seen = lines(git(["log", "-g", "--no-show-signature", "--format=%H %gs", "HEAD", "--"]).out).map((l) => l.split(" ")).filter((f) => f[1]).map((f) => f[0]);
  const commits = lines(gitOrThrow(["rev-list", "--ignore-missing", "--parents", "--stdin", "--not", ...KNOWN], stdin([...fetched, ...seen])))
    .map((l) => { const [id, ...parents] = l.split(" "); return { id, parents }; });
  if (!commits.length) return null;

  let gate = {};
  try { gate = JSON.parse(env.COOP_COMMIT_GATE || "{}") || {}; } catch { /* built-in defaults, no approval */ }
  const entries = Array.isArray(gate.entries) ? gate.entries : [];
  // The work tree git names, or the main one (a linked worktree, filter-branch).
  const roots = [repo.top, basename(repo.common).toLowerCase() === ".git" ? dirname(repo.common) : ""].filter(Boolean);
  const known = new Set(entries.map((e) => canonicalRepoPath(e.path)));
  const { allowed, denied } = commitPolicyFrom(entries, roots.find((r) => known.has(canonicalRepoPath(r))) || roots[0] || repo.gitDir);
  const source = changedPaths(commits, fetched).filter((f) => !isAllowedCommitPath(f, allowed, denied));
  if (!source.length) return null;
  if (kind !== "push" && claimApproval(gate, env.COOP_COMMIT_CALL, repo, now)) { audit(gate, repo, "allowed", source); return null; }
  audit(gate, repo, "blocked", source);
  const list = source.slice(0, 8).join(", ") + (source.length > 8 ? ` (+${source.length - 8} more)` : "");
  return kind === "push"
    ? `coop guardrails: blocked this push. It sends a commit that is on no branch here and changes source: ${list}. Ask the user to commit and push source themselves.`
    : `coop guardrails: never commit source. git was about to commit source in ${repo.top || repo.gitDir} without a person's approval: ${list}. That commit was not made. Ask the user to commit source themselves. (If a rebase, merge or cherry-pick stopped part-way, its --abort puts the branch back.)`;
}
