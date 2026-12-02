// Change history (FEATURES-DESIGN, CW2): a private, local log of coop's own file
// edits, with restore. On by default (`coop settings set history off` turns it off).
//
//   <profile dir>/history/<repo-slug>-<hash8>/<YYYY-MM>/log.jsonl
//   <profile dir>/history/<repo-slug>-<hash8>/<YYYY-MM>/blobs/<sha256>.gz
//
// <hash8> is the start of the SHA-256 of the repository's real root path
// (lowercased on Windows), so two repositories with one folder name never share a
// store. No Git repository, no remote, no hooks: nothing here is ever pushed.
//
// The guardrails (extensions/coop-guardrails) record after the fact: the file's
// bytes before a write or edit are held in memory by toolCallId, and once the
// tool's result is back the line and the blobs are written off the critical
// path. A failure to record is reported and never fails or delays the tool call.
// Each line is one append, so two coop tabs on one repository cannot corrupt each
// other; a reader skips a line that does not parse.
//
// Recorded (Aaron, 2026-12-02: "just the file edits... the daily log, SQL files,
// and TMDL and Power BI reports"): a write or edit whose REAL path (links
// followed, `..` resolved) is a .sql or .tmdl file, anything inside a *.Report or
// *.SemanticModel folder, or anything under docs/agent/logs/daily/; and every
// live SQL write (below). Any other edit, every read and every other tool call
// (a shell command, an MCP call) is skipped with no row, no blob and no notice.
// `history.paths` in ~/.coop/config widens it: "all" records every file edit, a
// list of globs replaces the default file scope (live SQL rows are always kept),
// "default", unset or anything else is the scope above. Read at session start.
//
// Never stored (the call is still recorded, without content): secret-looking
// paths (the guardrails' isSecretPath), text that matches a secret pattern
// (lib/secret-text.mjs), data extracts (.csv .tsv .parquet .xlsx .xls .pbix .bak),
// anything under live/, backups/ or drafts/, paths the repository's .gitignore
// excludes, files over 5 MB and binary files.
//
// The model never sees any of this: there is no model-facing tool, /history
// shows its output to the person only, and the guardrails block every model
// read, write or shell command that names the history folder.
//
// Retention: whole month folders only. The daily cleanup (lib/common.ps1
// Get-CoopCleanupTargets) removes month folders older than cleanup.days; the 1 GB
// cap (enforceCap) is checked at session start, oldest months first.
//
// Live SQL writes (kind "live-sql"): every Warehouse SQL write the guardrails let
// run, prompted or not, with its full statement text (literals, comments and line
// breaks kept; capped at 1 MB), never when it looks like it holds a secret. They
// have their own short retention, so they live in DAY folders beside the months:
//
//   <profile dir>/history/<repo-slug>-<hash8>/live/<YYYY-MM-DD>/log.jsonl
//   <profile dir>/history/<repo-slug>-<hash8>/live/<YYYY-MM-DD>/blobs/<sha256>.gz
//
// A whole day folder goes once it is older than liveRetentionDays (30 days, or
// cleanup.days when that is shorter); no log is ever rewritten. The readers merge
// both kinds of row, newest first. Older coop versions only read month folders,
// so they never see these rows.
//
// Dev safety net: a dev or test live write that defines objects (CREATE, ALTER or
// DROP of a view, procedure, function, trigger or table) carries each object's
// BEFORE-definition, read ahead of the write (lib/live-definitions.mjs), and its
// AFTER-definition, read once the write is done, as blobs in the same day folder,
// keyed by object: `definitions: { "<name>": { kind, before, after } }` where each
// is a blob hash, "absent" (did not exist) or null (not captured or withheld by
// the same content rules as a file: secret text, over 5 MB). Such a row is
// `restorable: "definitions"`; /history restore builds an undo script from it.
// Row data is never saved and never restored. A capture that failed leaves the
// row with `capture: "<why>"` and the write stands.
//
// CLI (doctor):  node lib/action-history.mjs status [--json]

import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, readdir, rm, stat } from "node:fs/promises";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { backupPathFor, profileDir, repositoryRootFor } from "./paths.mjs";
import { hasSecretText } from "./secret-text.mjs";
import { unifiedDiff } from "./text-diff.mjs";
import { cleanupDays, isMainModule, readCoopConfig } from "./features.mjs";

export const LINE_VERSION = 1;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const CAP_BYTES = 1024 * 1024 * 1024;
export const LIST_DEFAULT = 20;
export const LIVE_FOLDER = "live";
export const LIVE_RETENTION_DAYS = 30;
export const STATEMENT_CAP_BYTES = 1024 * 1024;
export const LIVE_SQL_CLASSES = Object.freeze(["CREATE", "ALTER", "DROP", "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "EXEC", "GRANT", "other"]);
const DATA_EXTENSIONS = /\.(csv|tsv|parquet|xlsx|xls|pbix|bak)$/i;
const WORK_FOLDERS = new Set(["live", "backups", "drafts"]);
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);
const GIT_IGNORED_MAX = 2000;

/** A month folder's name ("2026-11"): four digits, a dash, a month 01-12, year 1 or later. */
export function validMonth(name) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(name || ""));
  return Boolean(m) && Number(m[1]) >= 1 && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

/** A live day folder's name ("2026-11-30"): a real calendar day, year 1 or later. */
export function validDay(name) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(name || ""));
  if (!m || Number(m[1]) < 1) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function dayOf(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** How many days live SQL rows are kept: 30, or cleanup.days when that is shorter
 *  (a person who shortens the cleanup shortens this too). 0 (cleanup off) or an
 *  invalid value keeps the 30 days: live rows always expire. */
export function liveRetentionDays(cleanupDays) {
  const n = Number(cleanupDays);
  return Number.isInteger(n) && n > 0 ? Math.min(n, LIVE_RETENTION_DAYS) : LIVE_RETENTION_DAYS;
}

/** The live retention from ~/.coop/config's cleanup.days (a config that cannot be read: 30). */
export function configuredLiveRetentionDays(file) {
  try {
    const cfg = file === undefined ? readCoopConfig() : readCoopConfig(file);
    return liveRetentionDays(cfg.ok && cfg.data && cfg.data.cleanup !== undefined ? cleanupDays(cfg.data) : LIVE_RETENTION_DAYS);
  } catch { return LIVE_RETENTION_DAYS; }
}

/** The one line /history and the History pane show about it. */
export function liveRetentionText(days = LIVE_RETENTION_DAYS) {
  return `Live SQL rows are kept for ${days} day${days === 1 ? "" : "s"}.`;
}

// --- which file edits are recorded (history.paths) ------------------------------

/** The default scope in plain words (docs, /history). */
export const DEFAULT_SCOPE_TEXT = "SQL files (*.sql), TMDL files (*.tmdl), anything inside a *.Report or *.SemanticModel folder, and the daily log under docs/agent/logs/daily/";
// Matched at any depth: the daily log sits beside the .coop/project.yml that names
// it (logging.daily_log_path), and that project folder may be inside a larger
// repository whose git root is the history's repository root.
const DAILY_LOG_FOLDER = "/docs/agent/logs/daily/";
const DEFINITION_FOLDER = /\.(report|semanticmodel)$/;
const SCOPE_EXTENSION = /\.(sql|tmdl)$/;

/** The default scope: { mode: "default", globs: [] }. */
export const DEFAULT_SCOPE = Object.freeze({ mode: "default", globs: Object.freeze([]) });
const ALL_SCOPE = Object.freeze({ mode: "all", globs: Object.freeze([]) });

/**
 * `history.paths` from a parsed ~/.coop/config object: { mode, globs }. "all" is
 * every file edit; a list of non-empty strings is a custom scope that replaces
 * the default file scope; "default", unset, an empty list, a list with a
 * non-string in it, or anything else is the default. A list with a pattern that
 * cannot be read (a character class whose range is reversed, `[z-a]*.sql`) is
 * the default too, with `invalid` naming the pattern so it can be said once.
 */
export function historyScope(data) {
  const block = data && typeof data === "object" && !Array.isArray(data) ? data.history : undefined;
  const raw = block && typeof block === "object" && !Array.isArray(block) ? block.paths : undefined;
  if (typeof raw === "string") return raw.trim().toLowerCase() === "all" ? ALL_SCOPE : DEFAULT_SCOPE;
  if (Array.isArray(raw) && raw.length && raw.every((g) => typeof g === "string" && g.trim())) {
    const globs = raw.map((g) => g.trim());
    // Unreadable: a class whose range is reversed (throws), or a pattern that names
    // no file (`./`, `/`: null), which would otherwise record nothing and say nothing.
    const bad = globs.find((g) => { try { return !globMatcher(g); } catch { return true; } });
    if (bad !== undefined) return Object.freeze({ mode: "default", globs: Object.freeze([]), invalid: bad });
    return Object.freeze({ mode: "list", globs: Object.freeze(globs) });
  }
  return DEFAULT_SCOPE;
}

/** The scope from ~/.coop/config (or `file`); a config that cannot be read is the default. */
export function configuredHistoryScope(file) {
  try {
    const cfg = file === undefined ? readCoopConfig() : readCoopConfig(file);
    return cfg.ok ? historyScope(cfg.data) : DEFAULT_SCOPE;
  } catch { return DEFAULT_SCOPE; }
}

/** What the scope records, in plain words (the /history header). */
export function scopeText(scope = DEFAULT_SCOPE) {
  if (scope.mode === "all") return "every file edit (history.paths: all)";
  if (scope.mode === "list") return `files matching ${scope.globs.join(", ")} (history.paths)`;
  return scope.invalid ? `${DEFAULT_SCOPE_TEXT} (history.paths not used: ${scope.invalid} cannot be read)` : DEFAULT_SCOPE_TEXT;
}

/** The one notice when history.paths holds a pattern coop cannot read. */
export function invalidScopeText(scope) {
  return `Change history: history.paths in ~/.coop/config has a pattern coop cannot read (${scope.invalid}), so the default is recorded: ${DEFAULT_SCOPE_TEXT}. Fix or remove it, then /new.`;
}

/** `/`-separated, no leading `./`, both separators accepted. */
const slashed = (p) => String(p || "").replace(/\\/g, "/").replace(/^(\.\/)+/, "");

/**
 * One glob as a matcher over a `/`-separated relative path, the way .gitignore
 * reads it: `*` and `?` stay within one folder; `**` crosses folders only as a
 * whole path segment (`**/`, `/**`, alone), anywhere else (`a**`, `**.sql`) it is
 * a plain `*`; `[...]` is a character class (`[!...]` negated; it never matches
 * `/`); a pattern without a `/` matches the file name at any depth; one with a `/`
 * other than a trailing one is anchored at the repository root (a leading `/` or
 * `./` says so explicitly); a trailing `/**` matches what is inside the folder, never
 * the folder itself; a trailing `/` names a folder: everything inside it, at any depth
 * when nothing else anchors it, and never a plain file of that name (`docs/`
 * matches `docs/x.md` and `sub/docs/x.md`, not a file `docs`). Case-insensitive.
 * Returns null for a pattern that names nothing (empty, `./`, `/`); throws
 * RangeError for a character class that cannot be read.
 *
 * Not a RegExp: the match walks the tokens and the path once (O(pattern x path)),
 * so a pattern with many wildcards cannot backtrack for seconds on a long path,
 * which `[^/]*a[^/]*a...` as a RegExp does. Runs of `*` collapse to one token.
 */
export function globMatcher(glob) {
  const raw = String(glob || "").trim().replace(/\\/g, "/");
  let g = slashed(raw).toLowerCase();
  // A trailing `/` is read first: it names a folder and does not anchor.
  const folder = g.endsWith("/");
  if (folder) g = g.replace(/\/+$/, "");
  if (!g) return null;
  // A leading `./` (dropped by slashed) anchors as a leading `/` does.
  let anchored = g.includes("/") || raw.startsWith("./");
  if (g.startsWith("/")) { g = g.replace(/^\/+/, ""); anchored = true; }
  if (!anchored) g = `**/${g}`;
  // Tokens: dirs (`**/`: zero or more folders), any (`**`: anything), star (`*`),
  // one (`?`), class, lit.
  const tokens = [];
  const last = () => tokens[tokens.length - 1];
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      let j = i; while (g[j] === "*") j++;
      // Exactly `**` counts only as a whole segment: `**/`, or `**` at the end after
      // a `/` or alone. `a**/b` is `a*/b`, `docs/**.sql` is `docs/*.sql`, `a**` is
      // `a*`, and three or more stars are a plain `*` (`***/x` is `*/x`).
      const segment = (i === 0 || g[i - 1] === "/") && j - i === 2;
      if (segment && g[j] === "/") {
        while (g[j] === "/" || g.startsWith("**/", j)) j += g[j] === "/" ? 1 : 3;
        if (last()?.t !== "dirs" && last()?.t !== "any") tokens.push({ t: "dirs" });
      } else if (segment && j === g.length) {
        // A trailing `/**` keeps its `/`: what is inside the folder, never the folder.
        if (last()?.t === "dirs") { tokens.pop(); tokens.push({ t: "any" }); }
        else if (last()?.t !== "any") tokens.push({ t: "any" });
      } else if (last()?.t !== "star" && last()?.t !== "any") tokens.push({ t: "star" });
      i = j - 1;
    } else if (c === "?") tokens.push({ t: "one" });
    else if (c === "[") {
      const cls = readClass(g, i);
      if (cls) { tokens.push(cls); i = cls.end; } else tokens.push({ t: "lit", c: "[" });
    } else tokens.push({ t: "lit", c });
  }
  // The folder's contents: a `/` must follow the name. `x/**/` (gitignore: any
  // folder under x) is `x` `/` anything `/` anything: a folder between.
  if (folder) tokens.push({ t: "lit", c: "/" }, { t: "any" });
  return { test: (path) => matchTokens(tokens, slashed(String(path || "")).toLowerCase()) };
}

/**
 * `[...]` at `at`: { t: "class", neg, chars, ranges, end } or null when
 * unterminated (a literal `[`, as .gitignore reads it, whatever is inside); throws
 * RangeError for a terminated class whose range is reversed (`[z-a]`).
 */
function readClass(g, at) {
  let i = at + 1;
  const neg = g[i] === "!" || g[i] === "^";
  if (neg) i++;
  const chars = new Set(); const ranges = [];
  let first = true;
  let reversed = false;
  for (; i < g.length; i++, first = false) {
    const c = g[i];
    if (c === "]" && !first) {
      if (reversed) throw new RangeError(`character class out of order in ${g}`);
      return { t: "class", neg, chars, ranges, end: i };
    }
    if (g[i + 1] === "-" && g[i + 2] !== undefined && g[i + 2] !== "]") {
      const lo = c.charCodeAt(0), hi = g[i + 2].charCodeAt(0);
      if (lo > hi) reversed = true;
      ranges.push([lo, hi]); i += 2;
    } else chars.add(c);
  }
  return null;
}

const inClass = (tok, c) => {
  if (c === "/") return false;
  const code = c.charCodeAt(0);
  const hit = tok.chars.has(c) || tok.ranges.some(([lo, hi]) => code >= lo && code <= hi);
  return tok.neg ? !hit : hit;
};

/** Do the tokens match the whole path? One table row per token, from the last token back. */
function matchTokens(tokens, s) {
  const n = s.length;
  let next = new Array(n + 1).fill(false); next[n] = true;   // no tokens left: the end only
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    const cur = new Array(n + 1).fill(false);
    let seen = false;   // dirs: a later `/` boundary the rest matches from
    for (let j = n; j >= 0; j--) {
      const ch = j < n ? s[j] : "";
      switch (tok.t) {
        case "lit": cur[j] = ch === tok.c && next[j + 1]; break;
        case "one": cur[j] = j < n && ch !== "/" && next[j + 1]; break;
        case "class": cur[j] = j < n && inClass(tok, ch) && next[j + 1]; break;
        case "star": cur[j] = next[j] || (j < n && ch !== "/" && cur[j + 1]); break;
        case "any": cur[j] = next[j] || (j < n && cur[j + 1]); break;
        case "dirs": cur[j] = next[j] || seen; if (j > 0 && s[j - 1] === "/" && next[j]) seen = true; break;
        default: cur[j] = false;
      }
    }
    next = cur;
  }
  return next[0];
}

const scopeMatchers = new WeakMap();

/**
 * The path a scope is judged on: the file's REAL path relative to its
 * repository, `/`-separated (so a link or `..` cannot move a file into or out of
 * the scope); the whole real path when it is outside the repository. A name that
 * merely starts with `..` (`..notes.md`) is inside it.
 */
export function scopeTarget(full, repoRoot) {
  const rel = slashed(relative(repoRoot, full));
  const outside = !rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel);
  return outside ? slashed(full) : rel;
}

/**
 * True when a file edit at `target` (scopeTarget's answer, or any relative path
 * with `/` or `\`) is recorded under `scope`. Case-insensitive everywhere: a
 * .SQL file is a SQL file on every file system.
 */
export function inHistoryScope(target, scope = DEFAULT_SCOPE) {
  if (scope.mode === "all") return true;
  const path = slashed(target).toLowerCase();
  if (!path) return false;
  if (scope.mode === "list") {
    let matchers = scopeMatchers.get(scope);
    if (!matchers) {
      matchers = scope.globs.map((g) => { try { return globMatcher(g); } catch { return null; } }).filter(Boolean);
      scopeMatchers.set(scope, matchers);
    }
    return matchers.some((m) => m.test(path));
  }
  const parts = path.split("/");
  if (SCOPE_EXTENSION.test(parts[parts.length - 1])) return true;
  if (parts.slice(0, -1).some((part) => DEFINITION_FOLDER.test(part))) return true;
  return `/${path}`.includes(DAILY_LOG_FOLDER);
}

/** `<profile dir>/history`. */
export function historyRoot(env = process.env) {
  return join(profileDir(env), "history");
}

const caseKey = (p, platform = process.platform) => (platform === "win32" ? p.toLowerCase() : p);

/** A path as the file system names it: links followed, 8.3 short names made long. */
export function realPath(p) {
  const full = resolve(p);
  try { return realpathSync.native(full); } catch { /* missing */ }
  // Not there yet (a new file, or a new folder under it): the nearest folder
  // above that exists, resolved, plus the rest of the path as written.
  let rest = basename(full);
  for (let dir = dirname(full); ; dir = dirname(dir)) {
    try { return join(realpathSync.native(dir), rest); } catch { /* keep climbing */ }
    if (dirname(dir) === dir) return full;
    rest = join(basename(dir), rest);
  }
}

/** `<repo-slug>-<hash8>` for a repository root. */
export function storeKey(repoRoot, platform = process.platform) {
  const real = realPath(resolve(repoRoot));
  const hash8 = createHash("sha256").update(caseKey(real, platform)).digest("hex").slice(0, 8);
  const slug = basename(real).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 40) || "root";
  return `${slug}-${hash8}`;
}

/** The store folder for the repository that holds `fileOrDir`: { repoRoot, store }. */
export function storeFor(fileOrDir, env = process.env) {
  const full = resolve(fileOrDir || ".");
  let dir = full;
  try { if (!statSync(full).isDirectory()) dir = dirname(full); } catch { dir = dirname(full); }
  const repoRoot = realPath(repositoryRootFor(dir));
  return { repoRoot, store: join(historyRoot(env), storeKey(repoRoot)) };
}

/**
 * The repository stores a session in `cwd` can see, the cwd's own repository
 * first, then each repository directly inside it (a Cooptimize client folder
 * holds several): [{ repoRoot, store, rel }], `rel` being the repository's
 * folder relative to `cwd` ("" for its own). A file's history is kept in its
 * own repository's store, so /history looks in all of them.
 */
export function storesNear(cwd, env = process.env) {
  const base = resolve(cwd || ".");
  const out = [];
  const seen = new Set();
  const add = (dir, rel) => {
    const s = storeFor(dir, env);
    if (seen.has(s.store)) return;
    seen.add(s.store);
    out.push({ ...s, rel });
  };
  add(base, "");
  let names = [];
  try { names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).sort(); } catch { names = []; }
  for (const name of names) if (existsSync(join(base, name, ".git"))) add(join(base, name), name);
  return out;
}

/** True when `p` (resolved against `cwd`, links followed) is the history folder or inside it. */
export function isHistoryPath(p, cwd = ".", env = process.env) {
  if (!p) return false;
  const root = caseKey(realPath(historyRoot(env)));
  for (const candidate of [resolve(cwd || ".", p), realPath(resolve(cwd || ".", p))]) {
    const c = caseKey(candidate);
    if (c === root || c.startsWith(root + sep) || c.startsWith(`${root}/`)) return true;
  }
  return false;
}

export function monthOf(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Off the critical path only: try now, and on a lock (an antivirus scan, another
 *  writer's rename) wait 25 ms without holding the thread, up to 20 times. */
async function retry(fn, tries = 20) {
  for (let attempt = 0; ; attempt++) {
    try { return fn(); } catch (e) {
      if (attempt >= tries || !e || !TRANSIENT.has(e.code)) throw e;
      await pause(25);
    }
  }
}

/**
 * Why a file's content is not stored ("" when it may be). Path rules only; the
 * content rules (size, binary, secret text, .gitignore) come at record time.
 * `isSecretPath` is the guardrails' own check, passed in.
 */
export function pathExclusion(file, repoRoot, { isSecretPath = () => false, asWritten = "" } = {}) {
  const rel = relative(repoRoot, file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return "outside the repository";
  // The name the tool was given counts too: a .env that links to docs/cfg.txt is a secret.
  if (isSecretPath(file) || isSecretPath(rel) || (asWritten && isSecretPath(asWritten))) return "secret-looking file";
  if (DATA_EXTENSIONS.test(file)) return "data file";
  if (rel.split(/[\\/]+/).slice(0, -1).some((part) => WORK_FOLDERS.has(part.toLowerCase()))) return "live, backups or drafts folder";
  return "";
}

/** Why these bytes are not stored ("" when they may be). */
export function contentExclusion(buf) {
  if (!buf) return "";
  if (buf.length > MAX_FILE_BYTES) return "over 5 MB";
  if (buf.subarray(0, 8000).includes(0)) return "binary file";
  if (hasSecretText(buf.toString("utf8"))) return "secret text";
  return "";
}

/**
 * The file's bytes now, in ONE try (the tool path never waits): a Buffer, null
 * when it does not exist, "large" past 5 MB (not read), or "unreadable" when it
 * is locked (an antivirus scan, Excel) or cannot be read.
 */
export function readNow(file) {
  let st;
  try { st = statSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_BYTES) return "large";
  try { return readFileSync(file); } catch { return "unreadable"; }
}

/** The same, off the tool path: a lock is retried (async) before it counts as unreadable. */
export async function readCapped(file) {
  let st;
  try { st = statSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_BYTES) return "large";
  try { return await retry(() => readFileSync(file)); } catch { return "unreadable"; }
}

/**
 * Where a write or edit's history goes, and whether its content may be kept by
 * path alone: { file, full, repoRoot, store, excluded }. Synchronous and
 * cheap, so the tool path checks it BEFORE reading anything: an excluded file
 * (a .env, a data extract) is never read or held in memory.
 */
export function prepareFile(file, { isSecretPath, env = process.env } = {}) {
  const { repoRoot, store } = storeFor(file, env);
  const full = realPath(resolve(file));
  return { file, full, repoRoot, store, excluded: pathExclusion(full, repoRoot, { isSecretPath, asWritten: file }) };
}

/** Store `buf` once per month folder: blobs/<sha256>.gz, written by temp file and rename. */
async function putBlob(monthDir, buf) {
  const hash = sha256(buf);
  const dir = join(monthDir, "blobs");
  const file = join(dir, `${hash}.gz`);
  if (existsSync(file)) return hash;
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    // A full disk mid-write leaves no temp file behind.
    writeFileSync(tmp, gzipSync(buf));
    await retry(() => renameSync(tmp, file));
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* gone */ }
    // Another tab stored the same content first.
    if (!existsSync(file)) throw e;
  }
  return hash;
}

/** True when the log ends inside a line (a crash or a full disk cut the last append). */
function endsTorn(log) {
  let fd;
  try {
    fd = openSync(log, "r");
    const size = fstatSync(fd).size;
    if (!size) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch { return false; } finally { if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ } }
}

/** One line, appended in one write; a torn last line is closed first, so this one still parses. */
async function appendLine(monthDir, entry) {
  mkdirSync(monthDir, { recursive: true });
  const log = join(monthDir, "log.jsonl");
  const text = `${endsTorn(log) ? "\n" : ""}${JSON.stringify(entry)}\n`;
  await retry(() => appendFileSync(log, text, "utf8"));
}

function newId() {
  return randomBytes(4).toString("hex");
}

const gitIgnoredCache = new Map();
/**
 * Does the repository's .gitignore exclude `file`? One `git check-ignore`,
 * cached per path (at most 2000 paths; cleared at each session start and when a
 * .gitignore is written). Exit 0 is ignored and 1 is not; anything else (git
 * missing, a timeout) counts as ignored, so the content is not kept, and is not
 * cached, so the next write asks git again.
 */
export function gitIgnored(repoRoot, file, { exec = execFile } = {}) {
  const key = `${repoRoot}\u0000${file}`;
  if (gitIgnoredCache.has(key)) return Promise.resolve(gitIgnoredCache.get(key));
  if (!existsSync(join(repoRoot, ".git"))) return Promise.resolve(false);
  return new Promise((done) => {
    exec("git", ["-C", repoRoot, "check-ignore", "-q", "--", relative(repoRoot, file)], { windowsHide: true, timeout: 5000 }, (error) => {
      if (error && error.code !== 1) { done(true); return; }
      const ignored = !error;
      if (gitIgnoredCache.size >= GIT_IGNORED_MAX) gitIgnoredCache.delete(gitIgnoredCache.keys().next().value);
      gitIgnoredCache.set(key, ignored);
      done(ignored);
    });
  });
}
export function clearGitIgnoredCache() { gitIgnoredCache.clear(); }

/**
 * Record one file change: blobs for the content before and after (when it may be
 * stored) and one line. `before` and `after` are what the tool path captured
 * (readNow): a Buffer, null when the file did not exist, "large" or
 * "unreadable". `after` is read here (with retries) only when it was not
 * captured. `prep` is prepareFile's answer from the tool path. Returns the line.
 */
export async function recordFileChange({ file, prep, tool, toolCallId = "", session = "", approval = "none-needed", isError = false, before = null, after, isSecretPath, env = process.env, now = new Date(), exec } = {}) {
  const p = prep || prepareFile(file, { isSecretPath, env });
  const { repoRoot, store, full } = p;
  const monthDir = join(store, monthOf(now));
  const entry = {
    v: LINE_VERSION, id: newId(), ts: now.toISOString(), session, toolCallId, tool,
    target: relative(repoRoot, full).split(sep).join("/") || basename(full),
    approval, before: null, after: null, result: isError ? "error" : "ok", kind: "file",
  };
  // A .gitignore written by coop changes what is ignored from here on.
  if (basename(full).toLowerCase() === ".gitignore") clearGitIgnoredCache();
  let excluded = p.excluded;
  if (!excluded && await gitIgnored(repoRoot, full, { exec })) excluded = "ignored by .gitignore";
  if (!excluded) {
    if (after === undefined) after = await readCapped(full);
    if (before === "unreadable" || after === "unreadable") excluded = "could not be read (locked?)";
    else if (before === "large" || after === "large") excluded = "over 5 MB";
    else excluded = contentExclusion(before) || contentExclusion(after);
  }
  if (excluded) entry.excluded = excluded;
  else {
    entry.before = before ? await putBlob(monthDir, before) : "absent";
    entry.after = after ? await putBlob(monthDir, after) : "absent";
  }
  await appendLine(monthDir, entry);
  return entry;
}

/** A record-only line: a live write or a shell command the guardrails approved (no content). */
export async function recordCallOnly({ cwd, tool, toolCallId = "", session = "", approval, label = "", isError = false, env = process.env, now = new Date() } = {}) {
  const { store } = storeFor(cwd, env);
  const entry = { v: LINE_VERSION, id: newId(), ts: now.toISOString(), session, toolCallId, tool, target: String(label).slice(0, 200), approval, before: null, after: null, result: isError ? "error" : "ok", kind: "record-only" };
  await appendLine(join(store, monthOf(now)), entry);
  return entry;
}

// The one backstop, the same one file changes use (contentExclusion): secret text
// (lib/secret-text.mjs) plus a connection string, bearer token or jdbc/odbc URL,
// on the raw text. Such a statement's text is never stored (the row, class and
// target still are). Statements are data models (d365 and other source systems),
// so literals, names and dates are kept as written. The value scan stops at a line
// end and 512 characters, so a large statement with many "Server =" and no ";"
// is still read in linear time.
const CONNECTION_TEXT = /\bBearer\s+\S|(?:jdbc|odbc):|\b(?:Server|Data Source|Initial Catalog|User ID|Uid)\s*=[^;\r\n]{0,512};/i;

/** Why a statement's text is not stored ("" when it may be). */
export function statementExclusion(sql) {
  const text = String(sql ?? "");
  return hasSecretText(text) || CONNECTION_TEXT.test(text) ? "secret-looking text" : "";
}

/** The statement as stored: at most 1 MB of UTF-8 (cut on a character boundary)
 *  plus a marker naming the true length. CRLF and every other byte are kept. */
export function cappedStatement(sql) {
  const buf = Buffer.from(String(sql ?? ""), "utf8");
  if (buf.length <= STATEMENT_CAP_BYTES) return { buf, bytes: buf.length, truncated: false };
  let end = STATEMENT_CAP_BYTES;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  const marker = Buffer.from(`\n-- [coop: statement truncated at 1 MB; its full length was ${buf.length} bytes]\n`, "utf8");
  return { buf: Buffer.concat([buf.subarray(0, end), marker]), bytes: buf.length, truncated: true };
}

const oneLine = (v, max = 200) => String(v ?? "").replace(/[\r\n\t]+/g, " ").slice(0, max);

/** A live row's `target` when the write's Warehouse or database was not named. */
export const UNNAMED_LIVE_TARGET = "Warehouse SQL";

/**
 * Record one live SQL write that ran (ok or error), in today's live day folder:
 * the statement text in a blob (capped, never secret-looking text) and one line.
 * `target` is display text the guardrails already validated (a Warehouse or
 * database name, never a connection string). Returns the line.
 */
export async function recordLiveSql({ cwd, tool, toolCallId = "", session = "", approval = "none-needed", environment = "unknown", target = "", statementClass = "other", objects = [], sql = "", isError = false, definitions = null, capture = "", restoreOf = "", env = process.env, now = new Date() } = {}) {
  const { store } = storeFor(cwd, env);
  const day = dayOf(now);
  const dayDir = join(store, LIVE_FOLDER, day);
  const env4 = ["dev", "test", "prod"].includes(environment) ? environment : "unknown";
  const entry = {
    v: LINE_VERSION, id: newId(), ts: now.toISOString(), session, toolCallId, tool: oneLine(tool, 80),
    target: oneLine(target, 160) || UNNAMED_LIVE_TARGET, approval, before: null, after: null, result: isError ? "error" : "ok", kind: "live-sql",
    environment: env4, class: LIVE_SQL_CLASSES.includes(statementClass) ? statementClass : "other",
    objects: (Array.isArray(objects) ? objects : []).map((o) => oneLine(o, 160)).filter(Boolean).slice(0, 20), statement: null,
  };
  const excluded = statementExclusion(sql);
  // Object names come from the same text: with it excluded, none are kept.
  if (excluded) { entry.excluded = excluded; entry.objects = []; }
  else {
    const { buf, bytes, truncated } = cappedStatement(sql);
    entry.statement = await putBlob(dayDir, buf);
    entry.statementBytes = bytes;
    if (truncated) entry.truncated = true;
  }
  if (/^[0-9a-f]{8}$/.test(String(restoreOf || ""))) entry.restoreOf = restoreOf;
  // Dev safety net: the before- and after-definitions, one blob each per object.
  // A definition is content like a file's: the same exclusions (secret text, size).
  if (capture) entry.capture = oneLine(capture, 200);
  if (Array.isArray(definitions) && definitions.length && !excluded) {
    entry.definitions = {};
    let restorable = false;
    for (const d of definitions.slice(0, 25)) {
      const name = oneLine(d?.name, 160);
      if (!name) continue;
      const item = { kind: oneLine(d?.kind, 20) || "object", before: null, after: null };
      for (const side of ["before", "after"]) {
        const value = d?.[side];
        if (value === "absent") item[side] = "absent";
        else if (typeof value === "string") {
          const buf = Buffer.from(value, "utf8");
          // A definition is content like a file's, and SQL text like a statement's:
          // a connection string or bearer token in it is withheld as well.
          const why = contentExclusion(buf) || statementExclusion(value);
          if (why) item[`${side}Excluded`] = why;
          else item[side] = await putBlob(dayDir, buf);
        }
      }
      if (d?.note) item.note = oneLine(d.note, 120);
      if (item.before !== null) restorable = true;
      entry.definitions[name] = item;
    }
    // Only a change that ran can be undone (a failed write changed nothing).
    if (restorable && !isError) entry.restorable = "definitions";
  }
  await appendLine(dayDir, entry);
  return entry;
}

/** A live row's saved definition text for `hash` (a blob in its day folder), or null. */
export function liveDefinition(store, entry, hash) {
  if (!entry || entry.kind !== "live-sql" || !validDay(entry.day) || !/^[0-9a-f]{64}$/.test(String(hash || ""))) return null;
  try { return gunzipSync(readFileSync(join(store, LIVE_FOLDER, entry.day, "blobs", `${hash}.gz`)), { maxOutputLength: MAX_FILE_BYTES + 1024 }).toString("utf8"); } catch { return null; }
}

/** A live row's definitions as texts: [{ name, kind, before, after, note }], each
 *  side the text, "absent" (did not exist) or null (not captured, withheld, or its
 *  blob is gone). [] for a row without any. */
export function liveDefinitionTexts(store, entry) {
  const defs = entry && entry.kind === "live-sql" && entry.definitions && typeof entry.definitions === "object" ? entry.definitions : {};
  const side = (value) => (value === "absent" ? "absent" : typeof value === "string" ? liveDefinition(store, entry, value) : null);
  return Object.entries(defs).map(([name, d]) => ({
    name, kind: String(d?.kind || "object"), before: side(d?.before), after: side(d?.after),
    note: d?.beforeExcluded ? `before withheld: ${d.beforeExcluded}` : String(d?.note || ""),
  }));
}

// Live day folders only (a valid day name), never through a link; newest first.
// A linked live folder itself is not read either.
function liveDayDirs(store) {
  const live = join(store, LIVE_FOLDER);
  try { if (lstatSync(live).isSymbolicLink()) return []; } catch { return []; }
  try { return readdirSync(live, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink() && validDay(d.name)).map((d) => d.name).sort().reverse(); } catch { return []; }
}

// Month folders only (a valid month name), never through a link (a junction on Windows).
function monthDirs(store) {
  try { return readdirSync(store, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink() && validMonth(d.name)).map((d) => d.name).sort().reverse(); } catch { return []; }
}

// One kind of folder's lines, newest folder first and each log read backwards.
function readFolders(store, folders, where, limit, tag) {
  const out = [];
  for (const name of folders) {
    let text = "";
    try { text = readFileSync(join(store, where, name, "log.jsonl"), "utf8"); } catch { continue; }
    const lines = text.split("\n").filter(Boolean).reverse();
    for (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || typeof entry !== "object" || typeof entry.id !== "string") continue;
      out.push(tag(entry, name));
      if (out.length >= limit) return out;
    }
  }
  return out;
}

const fileRow = (entry, month) => ({ ...entry, month });
// A live line is a live line only from a live folder: its `kind` is fixed here.
const liveRow = (entry, day) => ({ ...entry, kind: "live-sql", day });

/** Two newest-first lists as one, newest first (by `ts`; a tie keeps the file row first). */
function mergeNewest(a, b, limit) {
  const out = [];
  let i = 0, j = 0;
  while (out.length < limit && (i < a.length || j < b.length)) {
    if (j >= b.length || (i < a.length && String(a[i].ts) >= String(b[j].ts))) out.push(a[i++]);
    else out.push(b[j++]);
  }
  return out;
}

/** The store's lines, newest first (a line that does not parse is skipped): file
 *  changes (each with its `month`) and live SQL rows (each with its `day`). */
export function readEntries(store, { limit = LIST_DEFAULT } = {}) {
  const files = readFolders(store, monthDirs(store), "", limit, fileRow);
  const live = readFolders(store, liveDayDirs(store), LIVE_FOLDER, limit, liveRow);
  return live.length ? mergeNewest(files, live, limit) : files;
}

/** The newest entry with this id: readEntries' order, stopping at the first match
 *  and parsing only lines that contain the id. */
export function findEntry(store, id) {
  const want = String(id || "").trim().toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(want)) return null;
  const find = (folders, where, tag) => {
    for (const name of folders) {
      let text = "";
      try { text = readFileSync(join(store, where, name, "log.jsonl"), "utf8"); } catch { continue; }
      const lines = text.split("\n").filter(Boolean).reverse();
      for (const line of lines) {
        if (!line.includes(want)) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        if (!entry || typeof entry !== "object" || typeof entry.id !== "string") continue;
        if (entry.id === want) return tag(entry, name);
      }
    }
    return null;
  };
  const file = find(monthDirs(store), "", fileRow);
  const live = find(liveDayDirs(store), LIVE_FOLDER, liveRow);
  // Both (an id is 8 random hex digits): the newer one, as readEntries lists it.
  if (file && live) return String(file.ts) >= String(live.ts) ? file : live;
  return file || live;
}

export function readBlob(store, month, hash) {
  if (!/^[0-9a-f]{64}$/.test(String(hash || "")) || !validMonth(month)) return null;
  try { return gunzipSync(readFileSync(join(store, month, "blobs", `${hash}.gz`))); } catch { return null; }
}

/** A live SQL row's statement text (exact bytes as stored, CRLF kept), or null
 *  when it was not stored or its day folder has expired. */
export function liveStatement(store, entry) {
  if (!entry || entry.kind !== "live-sql" || !validDay(entry.day) || !/^[0-9a-f]{64}$/.test(String(entry.statement || ""))) return null;
  try { return gunzipSync(readFileSync(join(store, LIVE_FOLDER, entry.day, "blobs", `${entry.statement}.gz`)), { maxOutputLength: STATEMENT_CAP_BYTES + 1024 }).toString("utf8"); } catch { return null; }
}

/** The classes that define an object, so two of them on the same objects compare. */
export const DEFINITION_CLASSES = Object.freeze(["CREATE", "ALTER", "DROP"]);

/** A row's objects as one comparable key: brackets and quotes off, lower case,
 *  sorted, no repeats ("" when it names none). `[dbo].[vCustomer]` and
 *  `dbo.vcustomer` give the same key. */
export function objectsKey(objects) {
  const plain = (name) => String(name || "").replace(/\[((?:[^\]]|\]\])*)\]/g, (_, n) => n.replace(/\]\]/g, "]")).replace(/"((?:[^"]|"")*)"/g, (_, n) => n.replace(/""/g, '"')).trim().toLowerCase();
  return [...new Set((Array.isArray(objects) ? objects : []).map(plain).filter(Boolean))].sort().join("\n");
}

/**
 * The live change to compare `entry` with: the newest EARLIER live SQL row in the
 * same store that defines the same objects (both rows CREATE, ALTER or DROP, the
 * same objectsKey) and ran without error on the same environment and target. A
 * failed row is compared with the last succeeded change too. null when there is
 * none (or `entry` is not such a row). Only the store is read, never the warehouse.
 */
export function earlierLiveChange(store, entry) {
  if (!entry || entry.kind !== "live-sql" || !DEFINITION_CLASSES.includes(entry.class)) return null;
  const key = objectsKey(entry.objects);
  if (!key) return null;
  const rows = readFolders(store, liveDayDirs(store), LIVE_FOLDER, Infinity, liveRow);
  const at = rows.findIndex((r) => r.id === entry.id);
  if (at < 0) return null;
  const env = entry.environment || "unknown";
  const target = entry.target || "";
  return rows.slice(at + 1).find((r) => DEFINITION_CLASSES.includes(r.class)
    && r.result !== "error"
    && (r.environment || "unknown") === env
    && (r.target || "") === target
    && objectsKey(r.objects) === key) || null;
}

/** Why an entry cannot be restored, or "". */
export function notRestorable(entry) {
  if (!entry) return "no such change in this repository's history";
  if (entry.kind === "live-sql") {
    if (entry.restorable === "definitions") return "";
    return `not restorable: coop cannot undo a live database change to row data, and this change has no saved before-definitions${liveUndoNote(entry) ? ` (${liveUndoNote(entry)})` : ""}. Ask coop for a reverse script if you need one (dev only, the usual rules apply)`;
  }
  if (entry.kind !== "file") return "not restorable here: it was not a file edit (a live database change or a command). Ask coop for a reverse script if you need one (dev only, the usual rules apply)";
  if (entry.excluded) return `not restorable: its content was not stored (${entry.excluded})`;
  if (entry.before === "absent") return "not restorable: that change created the file; delete it yourself if you no longer want it";
  if (!entry.before || !entry.after) return "not restorable: its content was not stored";
  return "";
}

/**
 * What restoring `entry` would do to the file as it is now (`current`: Buffer or
 * null when the file is gone):
 *   { mode: "clean", content }      the file is that change's result: write back the before
 *   { mode: "recreate", content }   the file was deleted since: write it back as it was before
 *   { mode: "merged", content }     the file changed since: only that change's hunks removed
 *   { mode: "conflict", merged, content }  later edits overlap; `content` is the whole before
 *   { mode: "same" }                the file already has the before content
 *   { mode: "refused", reason }
 */
export function planRestore(store, entry, current, { git = "git" } = {}) {
  const why = notRestorable(entry);
  if (why) return { mode: "refused", reason: why };
  const before = readBlob(store, entry.month, entry.before);
  const after = entry.after === "absent" ? Buffer.alloc(0) : readBlob(store, entry.month, entry.after);
  if (!before || !after) return { mode: "refused", reason: "not restorable: its stored content is missing (removed by the cleanup?)" };
  // Deleted since: there is nothing to merge with; it comes back as it was before.
  if (current === null || current === undefined) return { mode: "recreate", content: before };
  if (!Buffer.isBuffer(current)) return { mode: "refused", reason: "not restorable: the file cannot be read now" };
  if (current.equals(before)) return { mode: "same" };
  if (current.equals(after)) return { mode: "clean", content: before };
  if (current.subarray(0, 8000).includes(0)) return { mode: "refused", reason: "not restorable: the file is binary now, so coop cannot take out only that change" };
  // Only now: git merge-file takes that change's hunks out of the file as it is.
  const tmp = mkdtempSync(join(tmpdir(), "coop-history-"));
  try {
    const cur = join(tmp, "current"), base = join(tmp, "after"), other = join(tmp, "before");
    writeFileSync(cur, current); writeFileSync(base, after); writeFileSync(other, before);
    const r = spawnSync(git, ["merge-file", "-p", "-L", "now", "-L", "that change", "-L", "before that change", cur, base, other], { windowsHide: true, timeout: 20_000, maxBuffer: 4 * MAX_FILE_BYTES });
    // 0: merged; 1-127: that many conflicts; 255 (binary), 128 (fatal) or a signal: it did not merge.
    if (r.error || r.status === null || r.status < 0 || r.status > 127) return { mode: "refused", reason: "git merge-file could not take out only that change (a binary file, or git failed)" };
    const merged = Buffer.from(r.stdout || "");
    return r.status === 0 ? { mode: "merged", content: merged } : { mode: "conflict", merged, content: before };
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
}

const asText = (buf) => (buf ? buf.toString("utf8") : "");
const noBom = (text) => text.replace(/^\uFEFF/, "");

/** Unified-diff text from `a` to `b` (Buffers or null). A byte-order mark is left
 *  out of the lines (it would show as an invisible -/+ pair); changeNote names it. */
export function diffText(a, b) {
  return unifiedDiff(noBom(asText(a)), noBom(asText(b)));
}

/** What changed that a line diff cannot show: "line endings (CRLF/LF)", "the
 *  byte-order mark", both, or "" (nothing of the kind, or the bytes are equal). */
export function changeNote(a, b) {
  const x = asText(a), y = asText(b);
  if (x === y) return "";
  const notes = [];
  if (x.startsWith("\uFEFF") !== y.startsWith("\uFEFF")) notes.push("the byte-order mark");
  const bx = noBom(x), by = noBom(y);
  if (bx !== by && bx.replace(/\r\n/g, "\n") === by.replace(/\r\n/g, "\n")) notes.push("line endings (CRLF/LF)");
  return notes.join(" and ");
}

/** One entry's own diff (before -> after) as text; { diff: "", note } when only the
 *  line endings or the byte-order mark changed; null when its content was not stored. */
export function entryDiff(store, entry) {
  if (entry && entry.kind === "live-sql") return null;
  if (!entry || notRestorable(entry) && entry.before !== "absent") return null;
  if (!entry.after) return null;
  const before = entry.before === "absent" ? Buffer.alloc(0) : readBlob(store, entry.month, entry.before);
  const after = entry.after === "absent" ? Buffer.alloc(0) : readBlob(store, entry.month, entry.after);
  if (!before || !after) return null;
  const diff = diffText(before, after);
  const note = diff ? "" : changeNote(before, after);
  return note ? { diff: "", note } : diff;
}

/**
 * Write the restored content: a backup of the file as it is goes into the usual
 * backups folder first, then the file is replaced (temp file, rename). Returns
 * the backup path ("" when the file did not exist).
 */
export async function writeRestore(file, content, { env = process.env, now = new Date() } = {}) {
  let backup = "";
  if (existsSync(file)) {
    const bytes = await retry(() => readFileSync(file));
    const base = backupPathFor(file, env, now);
    mkdirSync(dirname(base), { recursive: true });
    // Two restores within one second: the next free name, never an overwrite.
    for (let n = 0; ; n++) {
      backup = n ? base.replace(/\.bak$/, `.${n}.bak`) : base;
      try { await retry(() => writeFileSync(backup, bytes, { flag: "wx" })); break; } catch (e) {
        if (!e || e.code !== "EEXIST" || n >= 50) throw e;
      }
    }
  }
  // A deleted file's folder may be gone too.
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.coop-restore-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    // A full disk mid-write leaves no temp file in the repository.
    writeFileSync(tmp, content);
    await retry(() => renameSync(tmp, file));
  } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
  return backup;
}

async function folderBytes(dir) {
  let total = 0;
  let names = [];
  try { names = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  const files = [];
  for (const d of names) {
    const p = join(dir, d.name);
    if (d.isSymbolicLink()) continue;
    if (d.isDirectory()) total += await folderBytes(p);
    else files.push(p);
  }
  // 32 stats at a time, not one by one (a month can hold thousands of blobs).
  for (let i = 0; i < files.length; i += 32) {
    const sizes = await Promise.all(files.slice(i, i + 32).map((p) => stat(p).then((s) => s.size, () => 0)));
    for (const size of sizes) total += size;
  }
  return total;
}

/** True when the history root itself is a link or junction: then nothing in it is
 *  measured or removed (it could point at folders outside coop's own). */
async function rootIsLink(root) {
  try { return (await lstat(root)).isSymbolicLink(); } catch { return false; }
}

/** Every month folder of every store: [{ store, month, dir, bytes }], oldest first.
 *  Asynchronous, so a large store never holds up the session that measures it. */
export async function listMonths(root = historyRoot()) {
  const out = [];
  if (await rootIsLink(root)) return out;
  let stores = [];
  try { stores = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => d.name); } catch { return out; }
  for (const store of stores) {
    for (const month of monthDirs(join(root, store))) out.push({ store, month, dir: join(root, store, month), bytes: await folderBytes(join(root, store, month)) });
  }
  return out.sort((a, b) => (a.month === b.month ? a.store.localeCompare(b.store) : a.month < b.month ? -1 : 1));
}

/** Every live day folder of every store: [{ store, day, dir, bytes }], oldest
 *  first. Links are never followed: the root, a store, its live folder or a day. */
export async function listLiveDays(root = historyRoot()) {
  const out = [];
  if (await rootIsLink(root)) return out;
  let stores = [];
  try { stores = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => d.name); } catch { return out; }
  for (const store of stores) {
    for (const day of liveDayDirs(join(root, store))) out.push({ store, day, dir: join(root, store, LIVE_FOLDER, day), bytes: await folderBytes(join(root, store, LIVE_FOLDER, day)) });
  }
  return out.sort((a, b) => (a.day === b.day ? a.store.localeCompare(b.store) : a.day < b.day ? -1 : 1));
}

/** Live SQL retention: every live day folder older than `days` days goes whole
 *  (a day folder named for `days` days ago or later stays). No log is rewritten.
 *  Returns the folders removed. */
export async function pruneLiveDays(root = historyRoot(), { days = LIVE_RETENTION_DAYS, now = new Date() } = {}) {
  const keep = Number.isInteger(days) && days > 0 ? days : LIVE_RETENTION_DAYS;
  const cutoff = dayOf(new Date(now.getTime() - keep * 86_400_000));
  const removed = [];
  for (const d of await listLiveDays(root)) {
    if (d.day >= cutoff) continue;
    try { await rm(d.dir, { recursive: true, force: true }); removed.push(d); } catch { /* locked: next time */ }
  }
  return removed;
}

/** Keep the whole history under `cap` bytes: the oldest month folders and live
 *  day folders go first, never the current month or today. Returns the folders removed. */
export async function enforceCap(root = historyRoot(), cap = CAP_BYTES, { now = new Date() } = {}) {
  const months = await listMonths(root);
  const days = await listLiveDays(root);
  const current = monthOf(now);
  const today = dayOf(now);
  // One oldest-first order: a month counts from its first day.
  const units = [
    ...months.map((m) => ({ ...m, key: `${m.month}-01`, keep: m.month >= current })),
    ...days.map((d) => ({ ...d, key: d.day, keep: d.day >= today })),
  ].sort((a, b) => (a.key === b.key ? 0 : a.key < b.key ? -1 : 1));
  let total = units.reduce((n, m) => n + m.bytes, 0);
  const removed = [];
  for (const m of units) {
    if (total <= cap) break;
    if (m.keep) continue;
    const { key, keep, ...folder } = m;
    try { await rm(m.dir, { recursive: true, force: true }); total -= m.bytes; removed.push(folder); } catch { /* locked: next time */ }
  }
  return removed;
}

/** For doctor: { root, stores, months, liveDays, bytes, cap, linked }. */
export async function historyStatus(root = historyRoot()) {
  const linked = await rootIsLink(root);
  const months = await listMonths(root);
  const days = await listLiveDays(root);
  return { root, stores: new Set([...months, ...days].map((m) => m.store)).size, months: months.length, liveDays: days.length, bytes: [...months, ...days].reduce((n, m) => n + m.bytes, 0), cap: CAP_BYTES, linked };
}

/** "12 KB", "3.4 MB", "1.0 GB". */
export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** Why a live row has no undo, in a few words ("" when it has one or there is
 *  nothing to say): the capture failure, or that a failed write changed nothing. */
export function liveUndoNote(entry) {
  if (!entry || entry.kind !== "live-sql" || entry.restorable === "definitions") return "";
  if (entry.capture) return `before not captured: ${entry.capture}`;
  if (entry.definitions && entry.result === "error") return "the write failed, so nothing changed";
  if (entry.definitions) return "no before-definition could be saved";
  return "";
}

/** What a live row says about undo in a list: an undo it has (and what the capture
 *  left out, when it says so), or why not. */
export function liveUndoText(entry) {
  if (entry && entry.restorable === "definitions") return `(undo: /history restore ${entry.id}; definitions only${entry.capture ? `; ${entry.capture}` : ""})`;
  const note = liveUndoNote(entry);
  return note ? `(coop cannot undo a live change; ${note})` : "(coop cannot undo a live change)";
}

/** The /history list's lines for a store (newest first). */
export function historyLines(entries) {
  if (!entries.length) return ["No changes recorded for this repository yet."];
  return entries.map((e) => {
    const when = String(e.ts || "").replace("T", " ").slice(0, 16);
    if (e.kind === "live-sql") {
      const what = `${e.class || "other"}${Array.isArray(e.objects) && e.objects.length ? ` ${e.objects.join(", ")}` : ""}`;
      const kept = e.excluded ? `  (statement not kept: ${e.excluded})` : e.truncated ? "  (statement cut at 1 MB)" : "";
      const undoOf = e.restoreOf ? `  undo of ${e.restoreOf}` : "";
      return `  ${e.id}  ${when}  Live SQL ${e.environment || "unknown"}  ${what}  on ${e.target}  [${e.approval}]  ${e.result === "error" ? "error" : "ok"}${undoOf}  ${liveUndoText(e)}${kept}`;
    }
    const note = e.kind !== "file" ? "  (not restorable here)" : e.excluded ? `  (content not kept: ${e.excluded})` : "";
    return `  ${e.id}  ${when}  ${String(e.tool || "").padEnd(6)} ${e.target}  [${e.approval}]${e.result === "error" ? "  (failed)" : ""}${note}`;
  });
}

async function cli(argv) {
  const json = argv.includes("--json");
  const verb = argv.filter((a) => a !== "--json")[0] || "status";
  if (verb !== "status") { process.stderr.write("usage: node lib/action-history.mjs status [--json]\n"); return 2; }
  const s = await historyStatus();
  if (json) process.stdout.write(`${JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`);
  else process.stdout.write(`Change history: ${s.months} month folder(s)${s.liveDays ? ` and ${s.liveDays} live SQL day folder(s)` : ""} in ${s.stores} repository store(s), ${sizeText(s.bytes)} of ${sizeText(s.cap)} (${s.root})\n`);
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  cli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
