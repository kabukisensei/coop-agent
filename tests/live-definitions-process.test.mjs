// Dev safety net: the before-definition reader as a process (lib/live-definitions.mjs
// runDefinitionsHelper / boundedSpawn / pythonCandidates). Gate lane: the real
// lib/sql_definitions.py answers through the stdin/stdout frame (an invalid payload
// is refused before any import of pyodbc), a fake Python's answer is parsed, and
// the venv candidates. Extended lane (COOP_TEST_EXTENDED=1, POSIX): a helper that
// outlives its budget is stopped WITH the processes it started (review SN #8).
//   node tests/live-definitions-process.test.mjs
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-defs-proc-")));
const HOME = join(root, "home");
mkdirSync(HOME, { recursive: true });
Object.assign(process.env, { HOME, USERPROFILE: HOME, COOP_DIR: HOME, COOP_ROOT: ROOT });
const ld = await import(pathToFileURL(join(ROOT, "lib", "live-definitions.mjs")).href);
const windows = process.platform === "win32";
const python3 = windows ? "python" : "python3";

// --- the venv candidates ------------------------------------------------------------
assert.deepEqual(ld.pythonCandidates({ COOP_FABRIC_PYTHON: "/x/python" }, "linux", "/home/u"), ["/x/python"]);
assert.deepEqual(ld.pythonCandidates({}, "linux", "/home/u"), ["/home/u/.local/pipx/venvs/ms-fabric-cli/bin/python"]);
assert.deepEqual(ld.pythonCandidates({ PIPX_HOME: "/p" }, "linux", "/home/u"), ["/p/venvs/ms-fabric-cli/bin/python", "/home/u/.local/pipx/venvs/ms-fabric-cli/bin/python"]);
assert.deepEqual(ld.pythonCandidates({ LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32", "C:\\Users\\u").map((p) => p.replace(/\\/g, "/")), [
  "C:/Users/u/AppData/Local/pipx/pipx/venvs/ms-fabric-cli/Scripts/python.exe", "C:/Users/u/pipx/venvs/ms-fabric-cli/Scripts/python.exe",
]);
console.log("  ✓ pythonCandidates: COOP_FABRIC_PYTHON alone, else the pipx venv places in lib/common.ps1's order");

// --- the real helper through the frame ------------------------------------------------
// This machine's python3 stands in for the Fabric Python: an invalid payload is
// answered (ok false, input_invalid, exit 1) before pyodbc or a target is needed.
const which = (await import("node:child_process")).spawnSync(windows ? "where" : "which", [python3], { encoding: "utf8" }).stdout.trim().split(/\r?\n/)[0];
assert.ok(which, `${python3} is on PATH`);
process.env.COOP_FABRIC_PYTHON = which;
const invalid = await ld.runDefinitionsHelper({ objects: "dbo.v" }, { cwd: root, timeoutMs: 20_000 });
assert.equal(invalid.ok, false);
assert.equal(invalid.state, "input_invalid");
console.log("  ✓ runDefinitionsHelper: the real lib/sql_definitions.py answers through stdin/stdout (an invalid payload is input_invalid)");

// A fake Python: its answer is parsed; a non-JSON answer is helper_output_invalid; no COOP_ROOT is its own state.
const fake = join(root, "fake");
mkdirSync(fake);
function script(name, body) {
  const file = join(fake, windows ? `${name}.cmd` : name);
  writeFileSync(file, windows ? `@echo off\r\n${body.windows}\r\n` : `#!/bin/sh\n${body.posix}\n`);
  if (!windows) chmodSync(file, 0o755);
  return file;
}
process.env.COOP_FABRIC_PYTHON = script("answer", { posix: 'cat >/dev/null; printf \'{"ok":true,"state":"ok","definitions":[]}\'', windows: 'echo {"ok":true,"state":"ok","definitions":[]}' });
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000 }), { ok: true, state: "ok", definitions: [] });
process.env.COOP_FABRIC_PYTHON = script("garble", { posix: "cat >/dev/null; echo not json", windows: "echo not json" });
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000 }), { ok: false, state: "helper_output_invalid" });
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: "" }), { ok: false, state: "coop_root_unavailable" });
process.env.COOP_FABRIC_PYTHON = join(root, "missing", "python");
ld.resetPythonCache();
console.log("  ✓ runDefinitionsHelper: a Python's answer is parsed; non-JSON is helper_output_invalid; no COOP_ROOT is its own state");

// --- extended lane: a stop reaches the helper's own children (review SN #8) ----------
if (process.env.COOP_TEST_EXTENDED === "1" && !windows) {
  // A "python" that starts a grandchild (as the helper starts node, az and
  // PowerShell) and waits for it; the grandchild's pid goes to a file.
  const pidFile = join(root, "grandchild.pid");
  process.env.COOP_FABRIC_PYTHON = script("linger", { posix: `sleep 300 &\necho $! > "${pidFile}"\nwait` });
  const started = Date.now();
  const out = await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 400 });
  assert.equal(out.state, "timeout");
  assert.ok(Date.now() - started < 5000, "the stop is reaped within the budget and a second");
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(pid > 0);
  // Gone within two seconds of the stop (it was SIGTERMed with its parent's group, then SIGKILLed).
  const deadline = Date.now() + 2000;
  let alive = true;
  while (alive && Date.now() < deadline) {
    try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 50)); } catch { alive = false; }
  }
  if (alive) { try { process.kill(pid, "SIGKILL"); } catch { /* raced */ } }
  assert.equal(alive, false, "the grandchild (sleep 300) did not survive the helper's stop");
  console.log("  ✓ a helper stopped at its budget takes the processes it started with it (no orphaned grandchild)");
}
console.log("  ✓ live-definitions process tests passed");
