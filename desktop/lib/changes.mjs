// The changes panel's data (master plan D1b2): the working folder's changes
// against the last commit, read with git and never written. The list comes
// first (name-status and numstat); one file's diff is read when the panel
// shows it, so a large change set never crosses IPC at once. Paths are
// relative to the working folder with "/" separators, like Pi's edit paths.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { childRepositories, findGitRoot, projectYamlScalar, proposeContractRoot, repositoryNames } from "../../lib/project-contract.mjs";
import { listDraftFiles } from "../../lib/paths.mjs";

/**
 * The drafts coop wrote for a repository (F2): the files in its drafts folder
 * (`<profile dir>/drafts/<repository>`), newest first, as
 * [{ path, name, mtimeMs, size }] with `path` relative to that folder. Read
 * only; [] when the folder does not exist yet.
 */
export function listDrafts(draftsDir) {
  if (!draftsDir) return [];
  return listDraftFiles(draftsDir);
}

// fsmonitor would run a configured hook; no-optional-locks keeps git from
// refreshing the index file. Output stays plain and paths unquoted.
const GIT = ["-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "-c", "color.ui=false", "--no-optional-locks"];
const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "--relative", "-M"];
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const LIMITS = Object.freeze({ files: 2000, untracked: 500, diffBytes: 4 * 1024 * 1024, newFileBytes: 512 * 1024 });

function git(cwd, args, { execFileImpl = execFile, maxBuffer = LIMITS.diffBytes, env } = {}) {
  return new Promise((resolve) => {
    execFileImpl("git", [...GIT, ...args], { cwd, windowsHide: true, timeout: 20_000, maxBuffer, encoding: "utf8", ...(env ? { env } : {}) }, (error, stdout, stderr) => {
      resolve({ ok: !error, code: error ? error.code : 0, tooLarge: Boolean(error && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"), stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

const STATUS = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "type changed", U: "conflicted" };

/** `git diff --name-status -z` output as [{ status, path, oldPath? }]. */
export function parseNameStatus(text) {
  const parts = String(text).split("\0");
  const out = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const code = parts[i][0];
    if (code === "R" || code === "C") {
      out.push({ status: STATUS[code], oldPath: parts[i + 1], path: parts[i + 2] });
      i += 3;
    } else {
      out.push({ status: STATUS[code] || "modified", path: parts[i + 1] });
      i += 2;
    }
  }
  return out.filter((entry) => typeof entry.path === "string" && entry.path);
}

/** `git diff --numstat -z` output as a Map of path -> { added, removed, binary }. */
export function parseNumstat(text) {
  const parts = String(text).split("\0");
  const out = new Map();
  for (let i = 0; i < parts.length && parts[i]; ) {
    const [added, removed, path] = parts[i].split("\t");
    const binary = added === "-" && removed === "-";
    const counts = { added: binary ? 0 : Number(added) || 0, removed: binary ? 0 : Number(removed) || 0, binary };
    // A rename: an empty path field, then the old and new paths.
    if (path === "") { out.set(parts[i + 2], counts); i += 3; } else { out.set(path, counts); i += 1; }
  }
  return out;
}

async function base(cwd, options) {
  const head = await git(cwd, ["rev-parse", "--verify", "-q", "HEAD"], options);
  if (head.ok && head.stdout.trim()) return "HEAD";
  // Exit 1 is git's answer for "no commit yet". Any other failure is not: the
  // diff against HEAD then works or fails by itself, instead of listing every
  // file as added.
  return head.ok || head.code === 1 ? EMPTY_TREE : "HEAD";
}

// A `-z` read's whole records: a read that failed or overflowed can stop in the
// middle of a path, and that piece is not a file.
function records(read) {
  return read.ok ? read.stdout : read.stdout.slice(0, read.stdout.lastIndexOf("\0") + 1);
}

// Git's own statement that no repository holds the folder. "not a git
// repository: <path>" is a broken link to one (a worktree), so not that.
const NOT_A_REPOSITORY = /not a git repository(?!: )/i;

/**
 * The folder's changes: { repo: false } outside a git repository, otherwise
 * { repo: true, files: [{ path, oldPath?, status, added, removed, binary }],
 * truncated }. Untracked files that git does not ignore are listed as "new".
 *
 * A read that failed or overflowed adds `incomplete`, the parts git did not
 * finish: "tracked" (name-status), "counts" (numstat), "untracked" (ls-files);
 * the rows that were read stay. Without `incomplete` every read finished. Counts
 * git did not give are null (unknown), never 0. When git could not even say
 * whether this is a repository: { repo: null, files: [], truncated: false,
 * incomplete: ["repository"], error } (`error` is git's reason, or "").
 */
export async function listChanges(cwd, options = {}) {
  // Both probes at once (outside a repository base()'s answer is not used). The
  // first in English, whatever the person's language: its words are matched.
  const [top, against] = await Promise.all([git(cwd, ["rev-parse", "--show-toplevel"], { ...options, env: { ...process.env, LC_ALL: "C" } }), base(cwd, options)]);
  if (!top.ok) {
    if (NOT_A_REPOSITORY.test(top.stderr)) return { repo: false, files: [], truncated: false };
    return { repo: null, files: [], truncated: false, incomplete: ["repository"], error: (top.stderr.match(/^fatal: .*$/m) || [""])[0].trim() };
  }
  const [names, counts, others] = await Promise.all([
    git(cwd, ["diff", ...DIFF, "--name-status", "-z", against, "--", "."], options),
    git(cwd, ["diff", ...DIFF, "--numstat", "-z", against, "--", "."], options),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."], options),
  ]);
  const stats = parseNumstat(records(counts));
  const files = parseNameStatus(records(names)).map((entry) => ({ ...entry, ...(stats.get(entry.path) || { added: null, removed: null, binary: null }) }));
  const untracked = records(others).split("\0").filter(Boolean);
  for (const path of untracked.slice(0, LIMITS.untracked)) files.push({ status: "new", path, added: 0, removed: 0, binary: false });
  files.sort((a, b) => a.path.localeCompare(b.path));
  const truncated = files.length > LIMITS.files || untracked.length > LIMITS.untracked || names.tooLarge || counts.tooLarge || others.tooLarge;
  const incomplete = [...(names.ok ? [] : ["tracked"]), ...(counts.ok ? [] : ["counts"]), ...(others.ok ? [] : ["untracked"])];
  return { repo: true, files: files.slice(0, LIMITS.files), truncated, ...(incomplete.length ? { incomplete } : {}) };
}

/**
 * The repositories the project file lists (`repositories.<name>.local_path`),
 * found the way coop finds the file for `cwd`, as [{ name, dir }] for those
 * that are git repositories on this machine.
 */
export function contractRepos(cwd) {
  let where;
  try { where = proposeContractRoot(cwd); } catch { return []; }
  if (!where || where.kind !== "existing") return [];
  let text = "";
  try { text = readFileSync(where.path, "utf8"); } catch { return []; }
  const out = [];
  for (const name of repositoryNames(text)) {
    const localPath = projectYamlScalar(text, ["repositories", name, "local_path"]);
    if (!localPath || /^TODO\b/i.test(localPath)) continue;
    const dir = resolve(where.root, localPath.replace(/^~(?=$|[\\/])/, homedir()));
    if (existsSync(join(dir, ".git"))) out.push({ name, dir });
  }
  return out;
}

/** `dir` relative to `cwd` with "/" separators ("" for cwd itself). */
function relativeTo(cwd, dir) {
  return relative(cwd, dir).replace(/\\/g, "/");
}

/**
 * The repositories the changes panel can show for the folder coop was opened
 * on: the folder's own repository (id "") when it is in one, each repository
 * directly inside it (id = its folder name, the same one level down lookup
 * the project file uses), then each other repository the project file lists
 * (id "project:<name>"). [{ id, label, dir, rel }], `rel` being the
 * repository's folder relative to the open folder; [] when there is none.
 */
export function changeRepos(cwd) {
  const root = resolve(cwd || ".");
  const repos = [];
  const gitRoot = findGitRoot(root);
  if (gitRoot) repos.push({ id: "", label: basename(root) || root, dir: root, rel: "" });
  for (const name of childRepositories(root)) repos.push({ id: name, label: name, dir: join(root, name), rel: name });
  const key = (dir) => (process.platform === "win32" ? dir.toLowerCase() : dir);
  const seen = new Set([...repos.map((r) => key(r.dir)), ...(gitRoot ? [key(gitRoot)] : [])]);
  for (const { name, dir } of contractRepos(root)) {
    if (seen.has(key(dir))) continue;
    seen.add(key(dir));
    repos.push({ id: `project:${name}`, label: name, dir, rel: relativeTo(root, dir) });
  }
  return repos;
}

/**
 * The repository to show when the panel has no choice yet: the open folder's
 * own, else the first repository one level down with changes, else the first
 * that could not be read completely (it may have some), else the first.
 */
export async function defaultChangeRepo(repos, options = {}) {
  return (await pickDefaultChangeRepo(repos, options)).repo;
}

/** defaultChangeRepo plus the listChanges result it already read for that
 * repository ({ repo, result }; result null when none was read), so the panel
 * does not list the same repository twice. */
export async function pickDefaultChangeRepo(repos, options = {}) {
  if (!repos.length) return { repo: null, result: null };
  if (repos[0].id === "") return { repo: repos[0], result: null };
  let first = null;
  let unsure = null;
  for (const repo of repos) {
    const result = await listChanges(repo.dir, options);
    if (!first) first = result;
    if (result.files.length) return { repo, result };
    if (!unsure && result.incomplete) unsure = { repo, result };
  }
  return unsure || { repo: repos[0], result: first };
}

/** A new file's text as a diff that adds every line. */
export function newFileDiff(text) {
  const lines = String(text).split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (!lines.length) return "";
  return [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join("\n");
}

/**
 * One listed file's diff as unified text: { diff, binary?, tooLarge? }.
 * `entry` must come from the last listChanges result (main.mjs checks that).
 */
export async function fileDiff(cwd, entry, options = {}) {
  if (entry.status === "new") {
    const full = join(cwd, entry.path);
    let stat;
    try { stat = await lstat(full); } catch { return { diff: "", gone: true }; }
    if (!stat.isFile()) return { diff: "", binary: true };
    if (stat.size > LIMITS.newFileBytes) return { diff: "", tooLarge: true };
    const bytes = await (options.readFileImpl || readFile)(full);
    if (bytes.includes(0)) return { diff: "", binary: true };
    return { diff: newFileDiff(bytes.toString("utf8")) };
  }
  const against = await base(cwd, options);
  const paths = entry.oldPath ? [entry.oldPath, entry.path] : [entry.path];
  const result = await git(cwd, ["diff", ...DIFF, against, "--", ...paths], options);
  if (result.tooLarge) return { diff: "", tooLarge: true };
  if (!result.ok) return { diff: "", error: result.stderr.trim().split("\n").pop() || "git diff failed" };
  return { diff: result.stdout, binary: /^Binary files .* differ$/m.test(result.stdout) };
}
