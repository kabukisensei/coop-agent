// Dev safety net: the before-definition reader as a process (lib/live-definitions.mjs
// runDefinitionsHelper / boundedSpawn / pythonCandidates). Gate lane: the real
// lib/sql_definitions.py answers through the stdin/stdout frame (an invalid payload
// is refused before any import of pyodbc), a stub helper's answer is parsed, a
// stopped turn starts no helper, and the venv candidates. Extended lane
// (COOP_TEST_EXTENDED=1, POSIX): a helper that outlives its budget, or whose turn
// is stopped, is stopped WITH the processes it started (review SN #8, SN2 #2).
//   node tests/live-definitions-process.test.mjs
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
// A pretend-Linux answer is built with the host's path.join, so a Windows host joins with backslashes: compare with forward slashes.
const slashes = (list) => list.map((p) => p.replace(/\\/g, "/"));
assert.deepEqual(slashes(ld.pythonCandidates({}, "linux", "/home/u")), ["/home/u/.local/pipx/venvs/ms-fabric-cli/bin/python"]);
assert.deepEqual(slashes(ld.pythonCandidates({ PIPX_HOME: "/p" }, "linux", "/home/u")), ["/p/venvs/ms-fabric-cli/bin/python", "/home/u/.local/pipx/venvs/ms-fabric-cli/bin/python"]);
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

// A stub helper under the real Python (a .cmd or shell script standing in for the
// Python would need a shell: Node refuses a .cmd without one on Windows, and the
// product keeps shell false): a coop root of its own with the stub as
// lib/sql_definitions.py. Its answer is parsed; a non-JSON answer is
// helper_output_invalid; no COOP_ROOT is its own state.
function stubRoot(name, body) {
  const dir = join(root, "stubs", name);
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(join(dir, "lib", "sql_definitions.py"), `${body}\n`);
  return dir;
}
const answer = stubRoot("answer", 'import sys; sys.stdin.read(); sys.stdout.write(\'{"ok":true,"state":"ok","definitions":[]}\')');
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: answer }), { ok: true, state: "ok", definitions: [] });
const garble = stubRoot("garble", 'import sys; sys.stdin.read(); print("not json")');
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: garble }), { ok: false, state: "helper_output_invalid" });
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: "" }), { ok: false, state: "coop_root_unavailable" });
// A turn already stopped: aborted, and the helper is not started (its answer would otherwise be parsed).
const stopped = new AbortController();
stopped.abort();
assert.deepEqual(await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: answer, signal: stopped.signal }), { ok: false, state: "aborted" });
process.env.COOP_FABRIC_PYTHON = join(root, "missing", "python");
ld.resetPythonCache();
console.log("  ✓ runDefinitionsHelper: a Python's answer is parsed; non-JSON is helper_output_invalid; no COOP_ROOT is its own state; a stopped turn starts no helper");

// --- extended lane: a stop reaches the helper's own children (review SN #8, SN2 #2) --
if (process.env.COOP_TEST_EXTENDED === "1" && !windows) {
  // A helper that starts a grandchild (as the real one starts node, az and
  // PowerShell) and waits for it; the grandchild's pid goes to a file.
  process.env.COOP_FABRIC_PYTHON = which;
  const pidFile = join(root, "grandchild.pid");
  const linger = stubRoot("linger", `import subprocess, sys\np = subprocess.Popen(["sleep", "300"])\nopen(${JSON.stringify(pidFile)}, "w").write(str(p.pid))\nsys.stdout.flush()\np.wait()`);
  const gone = async (pid) => {
    // Gone within two seconds of the stop (SIGTERMed with its parent's group, then SIGKILLed).
    const deadline = Date.now() + 2000;
    let alive = true;
    while (alive && Date.now() < deadline) {
      try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 50)); } catch { alive = false; }
    }
    if (alive) { try { process.kill(pid, "SIGKILL"); } catch { /* raced */ } }
    return !alive;
  };
  // The person stops the turn while the helper runs: the helper and its grandchild go at once, not at the budget.
  const controller = new AbortController();
  const stopAt = Date.now();
  const stoppedRun = ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 20_000, root: linger, signal: controller.signal });
  while (!existsSync(pidFile) && Date.now() - stopAt < 10_000) await new Promise((r) => setTimeout(r, 50));
  const abortedPid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(abortedPid > 0);
  controller.abort();
  assert.equal((await stoppedRun).state, "aborted");
  assert.ok(Date.now() - stopAt < 5000, "the stop ends the run within a second, not at the 20 s budget");
  assert.equal(await gone(abortedPid), true, "the grandchild (sleep 300) did not survive the turn's stop");
  rmSync(pidFile);
  console.log("  ✓ a turn stopped while the helper runs takes the helper and the processes it started with it");
  const started = Date.now();
  const out = await ld.runDefinitionsHelper({ objects: [] }, { cwd: root, timeoutMs: 400, root: linger });
  assert.equal(out.state, "timeout");
  assert.ok(Date.now() - started < 5000, "the stop is reaped within the budget and a second");
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(pid > 0);
  assert.equal(await gone(pid), true, "the grandchild (sleep 300) did not survive the helper's stop");
  console.log("  ✓ a helper stopped at its budget takes the processes it started with it (no orphaned grandchild)");
}
console.log("  ✓ live-definitions process tests passed");
