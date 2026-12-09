// Change history (CW2), Neon's review B6: with the feature OFF no history code
// runs on the tool path at all. The guardrails are bundled with
// lib/action-history.mjs and lib/live-definitions.mjs (the dev safety net's
// before-definition reader) left as imports (tests/run.sh: --external), and those
// imports resolve to stubs written here which count every call into the real
// modules. Off: real write, edit, read, bash and PowerShell calls (the history
// folder named among them) and live SQL writes, a DDL one among them, through
// tool_call and tool_result make no call. On: the same calls do (the stubs are
// wired, the DDL write reaches the reader), and a glob in ~/.coop that cannot
// match "history" is not blocked.
//   COOP_TEST_HISTORY_STUB_DIST=<dir with x/y/coop-guardrails.mjs> node tests/action-history-off.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIST = process.env.COOP_TEST_HISTORY_STUB_DIST;
assert.ok(DIST, "COOP_TEST_HISTORY_STUB_DIST is set (tests/run.sh)");
const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-cw2-off-")));
const HOME = join(root, "home");
Object.assign(process.env, { HOME, USERPROFILE: HOME, COOP_DIR: HOME, PI_CODING_AGENT_DIR: join(root, "agent"), COOP_ROOT: ROOT });
delete process.env.COOP_NO_GUARDRAILS;
mkdirSync(join(HOME, ".coop", "history", "x"), { recursive: true });
mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
const CONFIG = join(HOME, ".coop", "config");
// coop's managed dev Warehouse entry, so the live SQL write below runs (not blocked).
writeFileSync(join(process.env.PI_CODING_AGENT_DIR, "mcp-adapter.json"), JSON.stringify({ mcpServers: { "fabric-sqlendpoint": { _coop_target: { environment: "dev", item_name: "DevWH" } } }, _coop: { managed_servers: ["fabric-sqlendpoint"] } }));

// The stubs: every function the real modules export, counted.
mkdirSync(join(DIST, "lib"), { recursive: true });
for (const name of ["action-history.mjs", "live-definitions.mjs"]) {
  const real = await import(pathToFileURL(join(ROOT, "lib", name)).href);
  writeFileSync(join(DIST, "lib", name), [
    `import * as real from ${JSON.stringify(pathToFileURL(join(ROOT, "lib", name)).href)};`,
    "globalThis.__historyCalls = globalThis.__historyCalls || [];",
    "const wrap = (name) => (...args) => { globalThis.__historyCalls.push(name); return real[name](...args); };",
    ...Object.keys(real).map((k) => (typeof real[k] === "function" ? `export const ${k} = wrap(${JSON.stringify(k)});` : `export const ${k} = real.${k};`)),
    "",
  ].join("\n"));
}
// The reader would look for the Fabric Python on this machine: it answers "unavailable" at once.
const ld = await import(pathToFileURL(join(ROOT, "lib", "live-definitions.mjs")).href);
ld.definitionReader.run = async () => ({ ok: false, state: "python_unavailable" });
const cg = await import(pathToFileURL(join(DIST, "x", "y", "coop-guardrails.mjs")).href);

const repo = join(root, "client");
mkdirSync(join(repo, "docs"), { recursive: true });
spawnSync("git", ["init", "-q", repo]);
writeFileSync(join(repo, "docs", "a.md"), "a\n");

function load() {
  const handlers = {};
  const commands = {};
  const pi = { on: (ev, h) => { handlers[ev] = h; }, registerCommand: (name, spec) => { commands[name] = spec; }, exec: async () => ({ stdout: "", stderr: "", code: 0 }) };
  cg.default(pi);
  const ui = { confirm: async () => true, select: async () => undefined, input: async () => undefined, notify: () => {} };
  ui.select = async (_title, options) => (Array.isArray(options) ? options[0] : undefined); // approve once: the live SQL write runs
  const ctx = { cwd: repo, hasUI: true, ui, sessionManager: { getSessionId: () => "s" } };
  return { handlers, commands, ctx };
}

/** Real calls through tool_call and tool_result; returns the block reasons. */
async function drive(g) {
  const reasons = [];
  let n = 0;
  const calls = [
    ["write", { path: "docs/a.md", content: "b\n" }],
    ["edit", { path: "docs/a.md", edits: [] }],
    ["read", { path: "docs/a.md" }],
    ["read", { path: join(HOME, ".coop", "history", "x", "log.jsonl") }],
    ["bash", { command: "ls ~/.coop/*.json" }],
    ["bash", { command: "cat ~/.coop/history/x/log.jsonl" }],
    ["bash", { command: "ls ~/.coop/*" }],
    ["bash", { command: "rm -rf build" }],
    ["powershell", { command: "Get-ChildItem $env:USERPROFILE\\.coop\\history" }],
    // A live Warehouse SQL write (Change history records these when on), and a
    // DDL one (the dev safety net reads its before-definition when on).
    ["mcp", { server: "fabric-sqlendpoint", tool: "execute_query", args: JSON.stringify({ query: "UPDATE dbo.T SET a = 1" }) }],
    ["mcp", { server: "fabric-sqlendpoint", tool: "execute_query", args: JSON.stringify({ query: "ALTER VIEW dbo.vCustomer AS SELECT 1 AS a" }) }],
  ];
  for (const [toolName, input] of calls) {
    const toolCallId = `c${++n}`;
    const d = await g.handlers.tool_call({ type: "tool_call", toolName, toolCallId, input }, g.ctx);
    reasons.push(d && d.block ? String(d.reason) : "");
    await g.handlers.tool_result({ type: "tool_result", toolName, toolCallId, input, content: [], isError: false }, g.ctx);
  }
  await cg.historySettled();
  return reasons;
}

// Off: not one call into the history module, at load, session start or on the tool path.
writeFileSync(CONFIG, JSON.stringify({ features: { history: false } }));
globalThis.__historyCalls = [];
const off = load();
await off.handlers.session_start({ type: "session_start" }, off.ctx);
const offReasons = await drive(off);
await off.handlers.session_shutdown({ type: "session_shutdown" }, off.ctx);
assert.deepEqual(globalThis.__historyCalls, [], "off: no history code ran");
assert.equal(off.commands.history, undefined);
assert.ok(offReasons.every((r) => !/change history/.test(r)), "off: nothing is blocked as the change history");
console.log("  ✓ off: write, edit, read, bash and PowerShell calls make no call into lib/action-history.mjs");
assert.equal(offReasons[9], "", "off: the live SQL write ran (it was not blocked before history)");
assert.equal(offReasons[10], "", "off: the live DDL write ran");
console.log("  ✓ off: a live SQL write that ran makes no call into lib/action-history.mjs, and a DDL one none into lib/live-definitions.mjs");

// On: the stub is wired (calls are counted), the folder is blocked, and the glob
// false positive is gone.
writeFileSync(CONFIG, JSON.stringify({ features: { history: true } }));
globalThis.__historyCalls = [];
const on = load();
await on.handlers.session_start({ type: "session_start" }, on.ctx);
const onReasons = await drive(on);
assert.ok(globalThis.__historyCalls.length > 0, "on: the history module is called (the stub is wired)");
assert.ok(on.commands.history);
assert.equal(onReasons[4], "", "ls ~/.coop/*.json is not blocked");
assert.match(onReasons[3], /change history/);
assert.match(onReasons[5], /change history/);
assert.match(onReasons[6], /change history/);
assert.match(onReasons[8], /change history/);
assert.equal(onReasons[9], "", "on: the live SQL write ran");
assert.equal(onReasons[10], "", "on: the live DDL write ran (the reader's answer never blocks)");
assert.ok(globalThis.__historyCalls.includes("recordLiveSql"), "on: the live SQL write reached HistoryRecorder.call and was recorded");
assert.ok(globalThis.__historyCalls.includes("captureDefinitions"), "on: the DDL write reached the before-definition reader");
console.log("  ✓ on: the same calls reach the history module; the folder is blocked, ls ~/.coop/*.json is not");
console.log("  ✓ on: a live SQL write that ran is recorded (recordLiveSql); a DDL one reaches the reader (captureDefinitions)");
