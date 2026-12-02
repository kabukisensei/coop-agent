// Dev safety net (Change history, live SQL writes): the BEFORE-definitions coop
// saves ahead of a live dev or test write, and the undo script it builds from them.
//
// Capture: for each definable object a CREATE, ALTER or DROP names (a view,
// procedure, function, trigger or table; INSERT/UPDATE/DELETE/MERGE/EXEC targets
// are row data or code runs, never captured), lib/sql_definitions.py reads the
// current definition on the same dev/test target, under the same identity rules
// as any governed read. Bounded (captureSeconds, 8 s by default, at most 25
// objects) and FAIL OPEN: when the read cannot run or times out the write still
// goes ahead and the row says why the before was not captured.
//
// Undo: definitions only, never row data. A changed module comes back as
// CREATE OR ALTER with its before-definition; an object that did not exist before
// is dropped (destructive: the guardrails ask as usual); a table's columns are
// reversed where that cannot lose data that existed before (a dropped column is
// added back, nullable; a column the write added is dropped, which asks); a type
// or nullability change, an identity column and anything coop cannot read back
// are MANUAL: shown with the before-definition, never run. The script runs through
// the governed Warehouse SQL path with its usual approvals, never around them.

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { windowsTaskkillCommand } from "./fabric_request_headers.mjs";
import { readCoopConfig } from "./features.mjs";
import { unifiedDiff } from "./text-diff.mjs";

export const MAX_CAPTURE_OBJECTS = 25;
export const DEFAULT_CAPTURE_SECONDS = 8;
/** The most undo script (every call together) coop hands to the model in one
 *  request; a larger undo is refused and the definitions are put back by hand. */
export const MAX_UNDO_SCRIPT_CHARS = 128_000;
const MIN_CAPTURE_SECONDS = 1;
const MAX_CAPTURE_SECONDS = 120;
export const HELPER = "sql_definitions.py";

/** The statement kinds whose objects have a definition to save, by the kind word
 *  the guardrails' SQL parser reports. */
export const DEFINABLE_KINDS = Object.freeze({ VIEW: "view", PROC: "procedure", PROCEDURE: "procedure", FUNCTION: "function", TRIGGER: "trigger", TABLE: "table" });
const CAPTURE_VERBS = new Set(["CREATE", "ALTER", "DROP"]);
const DROP_WORD = { view: "VIEW", procedure: "PROCEDURE", function: "FUNCTION", trigger: "TRIGGER", table: "TABLE" };

/** A name as one comparable key: brackets off, lower case, spaces around dots
 *  dropped. A dot inside a bracketed part is kept apart from a part separator, so
 *  `[a.b].[c]` and `[a].[b.c]` are two keys; a space inside one stays. */
export function plainName(name) {
  return nameParts(name).map((part) => part.toLowerCase().replace(/\./g, "\u0000")).join(".");
}

/** The parts of a dotted name, brackets read (`[a.b]` is one part, `]]` is `]`)
 *  and bare parts trimmed: "dbo . T" -> ["dbo", "T"], "[a.b].[c]" -> ["a.b", "c"]. */
export function nameParts(name) {
  const text = String(name || "");
  const parts = [];
  let i = 0, bare = "", inner = "", bracketed = false;
  const push = () => { parts.push(bracketed ? inner : bare.trim()); bare = ""; inner = ""; bracketed = false; };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "[") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "]") { if (text[j + 1] === "]") { inner += "]"; j += 2; continue; } break; }
        inner += text[j]; j++;
      }
      bracketed = true; i = j + 1; continue;
    }
    if (ch === ".") { push(); i++; continue; }
    bare += ch; i++;
  }
  push();
  return parts;
}

/**
 * The objects to capture before a write, from the guardrails' parsed write parts
 * ({ verb, kind, object }): CREATE/ALTER/DROP of a definable kind, each once, at
 * most MAX_CAPTURE_OBJECTS. { objects: [{ name, kind }], more } (`more`: how many
 * were left out past the cap). A #temp table (no catalog definition) and a
 * three-part name (another database, never read) are not captured.
 */
export function captureTargets(parts) {
  const out = [];
  const seen = new Set();
  let more = 0;
  for (const part of Array.isArray(parts) ? parts : []) {
    const verb = String(part?.verb || "").toUpperCase();
    const kind = DEFINABLE_KINDS[String(part?.kind || "").toUpperCase()];
    const name = String(part?.object || "").trim();
    if (!CAPTURE_VERBS.has(verb) || !kind || !name) continue;
    const named = nameParts(name);
    if (named.length > 2 || named[named.length - 1].startsWith("#")) continue;
    const key = plainName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (out.length >= MAX_CAPTURE_OBJECTS) { more++; continue; }
    out.push({ name, kind });
  }
  return { objects: out, more };
}

/** How long the before-capture may take: ~/.coop/config `history.capture_seconds`
 *  (a whole number, 1 to 120), else 8. An unreadable config or an invalid value
 *  keeps the default; `true` or "10" is not a number here, as it is not for the
 *  helper's own timeout_seconds. */
export function captureSeconds(config) {
  try {
    const cfg = config === undefined ? readCoopConfig() : config;
    const raw = cfg && cfg.ok && cfg.data && cfg.data.history && typeof cfg.data.history === "object" ? cfg.data.history.capture_seconds : undefined;
    return typeof raw === "number" && Number.isInteger(raw) && raw >= MIN_CAPTURE_SECONDS && raw <= MAX_CAPTURE_SECONDS ? raw : DEFAULT_CAPTURE_SECONDS;
  } catch { return DEFAULT_CAPTURE_SECONDS; }
}

// --- the helper process ---------------------------------------------------------

/** Where the Fabric Python (the ms-fabric-cli pipx venv, the one with pyodbc) can
 *  be, in lib/common.ps1's Get-CoopFabricPython order; the same list
 *  extensions/coop-tools keeps (fabricPythonCandidates), so a change goes in both. */
export function pythonCandidates(env = process.env, platform = process.platform, home = homedir()) {
  if (env.COOP_FABRIC_PYTHON) return [env.COOP_FABRIC_PYTHON];
  const venvs = [];
  if (env.COOP_PIPX_HOME) venvs.push(join(env.COOP_PIPX_HOME, "venvs"));
  if (env.PIPX_HOME) venvs.push(join(env.PIPX_HOME, "venvs"));
  if (platform === "win32") {
    if (env.LOCALAPPDATA) venvs.push(join(env.LOCALAPPDATA, "pipx", "pipx", "venvs"));
    venvs.push(join(home, "pipx", "venvs"));
  } else {
    venvs.push(join(home, ".local", "pipx", "venvs"));
  }
  const inner = platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"];
  return venvs.map((dir) => join(dir, "ms-fabric-cli", ...inner));
}

function usableExecutable(path) {
  if (!path || path !== path.trim() || /[\r\n]/.test(path) || !isAbsolute(path)) return false;
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch { return false; }
}

/** End a child and everything it started (the helper runs node, az and PowerShell
 *  children of its own): on POSIX the child is its own process group (spawned
 *  detached) and the group is signalled; on Windows `taskkill /T` walks the tree
 *  and the child's own kill follows. The same as coop-tools' killProcessTree. */
function killProcessTree(child, signal) {
  const pid = child.pid;
  const killChild = () => { try { child.kill(signal); } catch { /* already exited */ } };
  if (pid && process.platform === "win32") {
    const spec = windowsTaskkillCommand(process.env.SystemRoot, pid);
    if (spec) {
      try {
        const killer = spawn(spec.command, spec.args, { env: spec.env, cwd: spec.cwd, shell: false, windowsHide: true, stdio: "ignore" });
        let done = false;
        const after = () => { if (!done) { done = true; killChild(); } };
        killer.on("exit", after);
        killer.on("error", after);
        return;
      } catch { /* taskkill could not start: the child's own kill below */ }
    }
  } else if (pid) {
    try { process.kill(-pid, signal); } catch { /* group already gone */ }
  }
  killChild();
}

/** One child, bounded in time and output; stdin is the payload. Resolves
 *  { state, stdout, code }: `state` "" when it exited on its own. A stop (the
 *  budget, too much output, or the turn's `signal` aborted) ends the child's whole
 *  process tree: SIGTERM, then SIGKILL a quarter second on. A signal already
 *  aborted starts nothing. */
function boundedSpawn(bin, args, { cwd, env, input, timeoutMs, signal, maxStdout = 4_000_000 }) {
  return new Promise((done) => {
    if (signal?.aborted) { done({ state: "aborted", stdout: "", code: null }); return; }
    let child;
    try {
      child = spawn(bin, args, { cwd, env, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"], shell: false, windowsHide: true, detached: process.platform !== "win32" });
    } catch { done({ state: "launch_failed", stdout: "", code: null }); return; }
    let stdout = "", finished = false, stopState = "";
    const onAbort = () => stop("aborted");
    const finish = (value) => { if (finished) return; finished = true; clearTimeout(timer); clearTimeout(force); clearTimeout(reap); signal?.removeEventListener("abort", onAbort); done(value); };
    let force, reap;
    const stop = (state) => {
      if (stopState) return;
      stopState = state;
      killProcessTree(child, "SIGTERM");
      force = setTimeout(() => killProcessTree(child, "SIGKILL"), 250);
      reap = setTimeout(() => finish({ state, stdout, code: null }), 1000);
    };
    const timer = setTimeout(() => stop("timeout"), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (data) => {
      if (stopState) return;
      if (data.length > maxStdout - stdout.length) return stop("output_too_large");
      stdout += data;
    });
    child.on("error", () => finish({ state: stopState || "launch_failed", stdout, code: null }));
    child.on("close", (code) => finish({ state: stopState, stdout, code }));
    if (input !== undefined) {
      child.stdin?.on("error", () => { /* exited before reading */ });
      child.stdin?.end(input);
    }
  });
}

// The PowerShell resolver's answer, kept for a while either way: a machine without
// the Fabric Python must not pay a PowerShell start on every dev write.
const RESOLVED_FOR_MS = 10 * 60_000;
let resolved = null;
export function resetPythonCache() { resolved = null; }

/** The Fabric Python: the known venv places, else lib/common.ps1's Get-CoopFabricPython.
 *  The resolver stops with the turn (`signal`); a stopped resolver's answer is
 *  neither an answer nor remembered. */
async function resolvePython(root, timeoutMs, signal) {
  for (const candidate of pythonCandidates()) if (usableExecutable(candidate)) return candidate;
  if (resolved && Date.now() < resolved.until && (!resolved.python || usableExecutable(resolved.python))) return resolved.python;
  const bin = process.platform === "win32" ? "powershell.exe" : "pwsh";
  const out = await boundedSpawn(bin, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ". (Join-Path (Join-Path $env:COOP_ROOT 'lib') 'common.ps1'); $py = Get-CoopFabricPython; if (-not $py) { exit 65 }; [Console]::Out.WriteLine($py)"], { env: { ...process.env, COOP_ROOT: root }, timeoutMs, signal, maxStdout: 4096 });
  const python = out.state || out.code !== 0 ? "" : out.stdout.replace(/\r?\n$/, "");
  const usable = usableExecutable(python) ? python : "";
  // A timeout or a stop is not an answer; anything else is remembered.
  if (out.state !== "timeout" && out.state !== "aborted") resolved = { python: usable, until: Date.now() + RESOLVED_FOR_MS };
  return usable;
}

/**
 * Run lib/sql_definitions.py once with `payload` on stdin: its JSON answer, or
 * { ok: false, state } (python_unavailable, timeout, aborted, helper_output_invalid,
 * ...). The turn's `signal` reaches the resolver and the helper: an abort stops the
 * running one with its process tree, and nothing is started after it.
 */
export async function runDefinitionsHelper(payload, { cwd, timeoutMs, signal, root = process.env.COOP_ROOT } = {}) {
  if (!root) return { ok: false, state: "coop_root_unavailable" };
  if (signal?.aborted) return { ok: false, state: "aborted" };
  const started = Date.now();
  const python = await resolvePython(root, timeoutMs, signal);
  if (signal?.aborted) return { ok: false, state: "aborted" };
  if (!python) return { ok: false, state: "python_unavailable" };
  const left = timeoutMs - (Date.now() - started);
  if (left <= 0) return { ok: false, state: "timeout" };
  const out = await boundedSpawn(python, [join(root, "lib", HELPER)], {
    cwd, input: JSON.stringify(payload), timeoutMs: left, signal,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  if (out.state) return { ok: false, state: out.state };
  try {
    const parsed = JSON.parse(out.stdout);
    return parsed && typeof parsed === "object" ? parsed : { ok: false, state: "helper_output_invalid" };
  } catch { return { ok: false, state: "helper_output_invalid" }; }
}

/** The one reader. Tests put a fake `run` here (and a short `timeoutMs`). */
export const definitionReader = { run: runDefinitionsHelper, timeoutMs: null };

const STATE_TEXT = {
  timeout: "timed out",
  aborted: "the turn was stopped",
  python_unavailable: "the Fabric Python is not installed",
  pyodbc_unavailable: "pyodbc is not installed",
  odbc_driver_unavailable: "no ODBC Driver 18 for SQL Server",
  launch_identity_missing: "no launch sign-in",
  identity_mismatch: "the signed-in account is not the launch account",
  project_unavailable: "no project file",
  target_invalid: "the project file names no ready dev or test target",
  target_not_dev_or_test: "the target is not dev or test",
  connection_failed: "could not connect",
  query_failed: "the catalog read failed",
  helper_output_invalid: "the reader gave no answer",
  launch_failed: "the reader could not start",
  coop_root_unavailable: "COOP_ROOT is not set",
};

/**
 * The current definitions of `objects` ([{ name, kind }]) on the dev/test target,
 * read-only, within `timeoutMs` (the capture budget; past it the answer is
 * { ok: false, reason: "timed out after N s" } and the caller goes on):
 *   { ok: true, definitions: [{ name, kind, exists, definition, note }] }
 *   { ok: false, reason }
 * `exists` false is "did not exist"; `definition` null with `exists` true is a
 * definition coop could not read back (its `note` says why). `target` is the
 * Warehouse or database the write lands in (coop's trusted display name): a
 * reader that reached another one, or another environment, is a failure. The
 * helper's own query timeout is the budget too (`timeout_seconds`), and an
 * aborted `signal` (the turn was stopped) ends the wait at once.
 */
export async function captureDefinitions({ cwd, objects, environment, target = "", timeoutMs, signal, run = definitionReader.run } = {}) {
  const list = (Array.isArray(objects) ? objects : []).slice(0, MAX_CAPTURE_OBJECTS);
  if (!list.length) return { ok: false, reason: "no definable object" };
  if (environment !== "dev" && environment !== "test") return { ok: false, reason: `${environment || "unknown"} is not dev or test` };
  if (signal?.aborted) return { ok: false, reason: STATE_TEXT.aborted };
  const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : captureSeconds() * 1000;
  const timeoutSeconds = Math.min(MAX_CAPTURE_SECONDS, Math.max(MIN_CAPTURE_SECONDS, Math.ceil(budget / 1000)));
  let timer, onAbort;
  const deadline = new Promise((done) => {
    timer = setTimeout(() => done({ ok: false, state: "timeout" }), budget);
    onAbort = () => done({ ok: false, state: "aborted" });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  let answer;
  try {
    answer = await Promise.race([Promise.resolve().then(() => run({ objects: list.map((o) => ({ name: o.name, kind: o.kind })), environment, timeout_seconds: timeoutSeconds }, { cwd, timeoutMs: budget, signal })), deadline]);
  } catch (error) {
    answer = { ok: false, state: "reader_failed", detail: String(error?.code || error?.message || error).slice(0, 80) };
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
  if (!answer || typeof answer !== "object" || answer.ok !== true || !Array.isArray(answer.definitions)) {
    const state = String(answer?.state || "unknown");
    const text = state === "timeout" ? `timed out after ${Math.round(budget / 1000)} s` : STATE_TEXT[state] || `${state}${answer?.detail ? ` (${answer.detail})` : ""}`;
    return { ok: false, reason: text };
  }
  // The reader must have reached the target the write did: a contract whose
  // sql_targets entry names another database than the managed endpoint would
  // otherwise save one database's definitions on another's row (and put them back there).
  const reached = answer.target && typeof answer.target === "object" ? answer.target : {};
  const database = typeof reached.database === "string" ? reached.database.trim() : "";
  const expected = String(target || "").trim();
  if (database && expected && database.toLowerCase() !== expected.toLowerCase()) return { ok: false, reason: `the reader reached ${database}, not ${expected}` };
  const label = typeof reached.environment === "string" ? reached.environment.trim() : "";
  if (label && label !== environment) return { ok: false, reason: `the reader reached ${label}, not ${environment}` };
  const byKey = new Map(answer.definitions.filter((d) => d && typeof d === "object").map((d) => [plainName(d.name), d]));
  const definitions = list.map((o) => {
    const d = byKey.get(plainName(o.name));
    if (!d) return { name: o.name, kind: o.kind, exists: null, definition: null, note: "not answered" };
    const exists = d.exists === true ? true : d.exists === false ? false : null;
    const definition = exists && typeof d.definition === "string" ? d.definition : null;
    return { name: o.name, kind: typeof d.kind === "string" && d.kind ? d.kind : o.kind, exists, definition, note: typeof d.note === "string" ? d.note : exists === null ? "catalog read failed" : "" };
  });
  return { ok: true, definitions };
}

// --- the undo script --------------------------------------------------------------

/** `[schema].[name]` for an object as the statement wrote it (a name with brackets
 *  is kept as written; a bare one-part name is bracketed too, `[name]`, and the
 *  server resolves its schema as it did for the statement). */
export function quotedName(name) {
  const text = String(name || "").trim();
  if (!text || text.includes("[")) return text;
  return text.split(".").map((part) => `[${part.replace(/\]/g, "]]")}]`).join(".");
}

/** Where the leading whitespace and comments of `text` end: a line comment runs
 *  to its line break, a block comment to the first close (one left open runs to
 *  the end, so nothing follows it). One pass over the text: a regex over the same
 *  three alternatives tried a dash banner (every `--` of it a comment) or a run of
 *  block comments ahead of a non-CREATE line in exponential time. */
function leadingEnd(text) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "-" && text[i + 1] === "-") {
      i += 2;
      while (i < text.length && text[i] !== "\r" && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      if (close < 0) return text.length;
      i = close + 2;
      continue;
    }
    break;
  }
  return i;
}

const HEAD_WORD = /^(CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+/i;

/** A stored module definition as a CREATE OR ALTER statement, or null when its
 *  text does not start with CREATE or ALTER (then it is MANUAL). */
export function createOrAlter(definition) {
  const text = String(definition || "").replace(/^﻿/, "");
  const at = leadingEnd(text);
  const m = HEAD_WORD.exec(text.slice(at));
  if (!m) return null;
  return `${text.slice(0, at)}CREATE OR ALTER ${text.slice(at + m[0].length)}`.replace(/\s+$/, "");
}

const COLUMN_LINE = /^\s*\[((?:[^\]]|\]\])+)\]\s+([a-z0-9_]+(?:\([^)]*\))?)\s+(IDENTITY\(\d+,\s*\d+\)\s+)?(NOT NULL|NULL)\s*,?\s*$/i;

/** The columns of a snapshot-shaped CREATE TABLE text ([{ name, type, identity,
 *  nullable }]), or null when the text is not one, or names no column at all (a
 *  table has columns: such a text was not read right, and is never undone to). */
export function parseTableColumns(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  if (!/^\s*CREATE TABLE\b/i.test(lines[0] || "")) return null;
  const columns = [];
  for (const line of lines.slice(1)) {
    if (!line.trim() || /^\s*\)\s*;?\s*$/.test(line)) continue;
    const m = COLUMN_LINE.exec(line);
    if (!m) return null;
    columns.push({ name: m[1].replace(/\]\]/g, "]"), type: m[2].toLowerCase().replace(/\s+/g, ""), identity: Boolean(m[3]), nullable: /^NULL$/i.test(m[4]) });
  }
  return columns.length ? columns : null;
}

const sameColumn = (a, b) => a.type === b.type && a.nullable === b.nullable && a.identity === b.identity;
const quoteCol = (name) => `[${String(name).replace(/\]/g, "]]")}]`;

/**
 * A table's column-level undo from its before text and the text it has now:
 * { steps: [{ sql, destructive, note }], manual: [note] }. Only what cannot lose
 * data that existed before runs: a dropped column comes back (nullable, so the
 * add succeeds on a table with rows; its rows are not restored), a column the
 * write added is dropped (destructive: it asks). Changed types or nullability and
 * identity columns are MANUAL.
 */
export function tableUndo(name, beforeText, nowText) {
  const target = quotedName(name);
  const before = parseTableColumns(beforeText);
  const now = parseTableColumns(nowText);
  if (!before || !now) return { steps: [], manual: ["the table's columns could not be read back from the saved definition; put them back by hand from the before-definition shown"] };
  const steps = [];
  const manual = [];
  const nowBy = new Map(now.map((c) => [c.name.toLowerCase(), c]));
  const beforeBy = new Map(before.map((c) => [c.name.toLowerCase(), c]));
  for (const col of before) {
    const current = nowBy.get(col.name.toLowerCase());
    if (!current) {
      if (col.identity) { manual.push(`column ${col.name} was an IDENTITY column (${col.type}); an identity column cannot be added back by script`); continue; }
      const note = col.nullable ? "" : "it was NOT NULL; it is added back nullable (row data is never restored)";
      steps.push({ sql: `ALTER TABLE ${target} ADD ${quoteCol(col.name)} ${col.type} NULL;`, destructive: false, note });
    } else if (!sameColumn(col, current)) {
      manual.push(`column ${col.name} was ${col.type}${col.identity ? " IDENTITY" : ""} ${col.nullable ? "NULL" : "NOT NULL"} and is ${current.type}${current.identity ? " IDENTITY" : ""} ${current.nullable ? "NULL" : "NOT NULL"} now; changing it back could lose data, so it is not scripted`);
    }
  }
  for (const col of now) {
    if (!beforeBy.has(col.name.toLowerCase())) steps.push({ sql: `ALTER TABLE ${target} DROP COLUMN ${quoteCol(col.name)};`, destructive: true, note: "the write added this column; dropping it loses what was put in it since" });
  }
  return { steps, manual };
}

const header = (name, from, to) => `--- ${name} (${from})\n+++ ${name} (${to})`;

/**
 * The undo of one live change, from each object's saved before and after and
 * what it is now (`current`: text, "absent", or null when it could not be read):
 *   steps    [{ object, kind, sql, destructive, note }]  what the script runs
 *   manual   [{ object, kind, note, before }]             shown, never run
 *   skipped  [{ object, note }]                           nothing to do
 *   stale    [object]                                     changed again since (current differs from after)
 *   unknown  [object]                                     whether it changed again since cannot be told: its
 *                                                         state now, or right after the change, was not read
 *   diff     the whole change as unified-diff text (now -> before)
 *   diffed   [object]                                     the objects `diff` shows (a MANUAL item not among
 *                                                         them is shown with its before-definition instead)
 */
export function undoPlan(objects) {
  const plan = { steps: [], manual: [], skipped: [], stale: [], unknown: [], diff: "", diffed: [] };
  const diffs = [];
  for (const o of Array.isArray(objects) ? objects : []) {
    const name = String(o.name || "");
    const kind = String(o.kind || "");
    const before = o.before;
    const after = o.after ?? null;
    const current = o.current ?? null;
    if (current === null || after === null) plan.unknown.push(name);
    else if (current !== after) plan.stale.push(name);
    const now = current ?? after;
    if (before === null || before === undefined) { plan.manual.push({ object: name, kind, note: "its before-definition was not saved", before: null }); continue; }
    if (now === null) { plan.manual.push({ object: name, kind, note: "its state now could not be read, so coop cannot tell what to put back; the before-definition is shown", before: before === "absent" ? null : before }); continue; }
    if (before === "absent") {
      if (now === "absent") { plan.skipped.push({ object: name, note: "did not exist before and does not exist now" }); continue; }
      const word = DROP_WORD[kind] || kind.toUpperCase();
      diffs.push(`${header(name, "now", "before: did not exist")}\n${unifiedDiff(now, "")}`);
      plan.diffed.push(name);
      plan.steps.push({ object: name, kind, sql: `DROP ${word} ${quotedName(name)};`, destructive: true, note: "it did not exist before this change" });
      continue;
    }
    if (now !== "absent" && now.replace(/\r\n?/g, "\n").trimEnd() === before.replace(/\r\n?/g, "\n").trimEnd()) { plan.skipped.push({ object: name, note: "already as it was before" }); continue; }
    diffs.push(`${header(name, now === "absent" ? "now: does not exist" : "now", "before")}\n${unifiedDiff(now === "absent" ? "" : now, before)}`);
    plan.diffed.push(name);
    if (kind === "table") {
      if (now === "absent") { plan.steps.push({ object: name, kind, sql: before.trim(), destructive: false, note: "the table is created again as it was (empty: row data is never restored)" }); continue; }
      const t = tableUndo(name, before, now);
      for (const s of t.steps) plan.steps.push({ object: name, kind, ...s });
      for (const note of t.manual) plan.manual.push({ object: name, kind, note, before });
      continue;
    }
    const sql = createOrAlter(before);
    if (!sql) { plan.manual.push({ object: name, kind, note: "its saved definition does not start with CREATE, so coop will not script it", before }); continue; }
    plan.steps.push({ object: name, kind, sql: /;\s*$/.test(sql) ? sql : `${sql};`, destructive: false, note: "" });
  }
  plan.diff = diffs.join("\n");
  return plan;
}

/** The statements the undo runs, as one script to show (MANUAL items are not in
 *  it). What coop runs is undoBatches: this text is for the person's eyes. */
export function undoScript(plan) {
  return (plan?.steps || []).map((s) => s.sql).join("\n");
}

const MODULE_KINDS = new Set(["view", "procedure", "function", "trigger"]);

/**
 * The undo as the batches coop runs, in order, each one Warehouse SQL call. In
 * T-SQL a CREATE OR ALTER of a view, procedure, function or trigger must be the
 * only statement in its batch (there is no GO over the wire), so each one is a
 * call of its own; the DROP and ALTER TABLE steps between two of them run
 * together, in their order.
 */
export function undoBatches(plan) {
  const batches = [];
  let open = -1;
  for (const s of plan?.steps || []) {
    const sql = String(s.sql || "");
    if (MODULE_KINDS.has(s.kind) && !/^\s*DROP\b/i.test(sql)) { batches.push(sql); open = -1; continue; }
    if (open < 0) { batches.push(sql); open = batches.length - 1; } else batches[open] += `\n${sql}`;
  }
  return batches;
}

/** One statement text as a comparison key: whitespace collapsed, trailing
 *  semicolons and GO off, so the model's copy of the undo script matches it. */
export function scriptKey(sql) {
  return String(sql || "").replace(/^﻿/, "").replace(/^\s*GO\s*$/gim, "").replace(/\s+/g, " ").trim().replace(/[;\s]+$/, "");
}
