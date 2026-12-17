/**
 * The coop window (master plan D1b): its pure modules, a replay of the recorded
 * Pi RPC session (tests/fixtures/desktop-rpc.jsonl, coop's real launch
 * arguments and release extensions), and the window's contract
 * (desktop/PARITY.md) against its own lists and Pi's surface.
 *
 * Gate lane: no Electron, no Pi, no network, no child processes.
 * Re-record the fixture with: node desktop/scripts/record-fixture.mjs
 */
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

import { JsonlSplitter, encodeLine } from "../desktop/lib/jsonl.mjs";
import { SpecError, parseSpec, piArgv, piEnv, freshSessionSpec, launchSessionPath, desktopSessionPath } from "../desktop/lib/spec.mjs";
import { CommandError, IMAGE_LIMITS, buildCommand, buildUiResponse } from "../desktop/lib/rpc-commands.mjs";
import { CSP, isAppUrl, resolveAsset } from "../desktop/lib/serve.mjs";
import { THEMES, fitToScreen, loadSettings, saveSettings } from "../desktop/lib/settings.mjs";
import { describeProject, startFolder, teamWord, windowTitle } from "../desktop/lib/projects.mjs";
import { clientRecord, clientRootFor, contractClientName, saveClientRecord } from "../lib/client-folder.mjs";
import { isSessionPath, listSessions, sessionFolderName } from "../desktop/lib/sessions.mjs";
import { readBranch } from "../desktop/lib/git.mjs";
import { consoleProcess } from "../desktop/lib/terminal.mjs";
import { listFiles, rankFiles } from "../desktop/lib/files.mjs";
import { PiSession, endLeftovers, killTree } from "../desktop/lib/pi-session.mjs";
import { BUILTINS, KEYS, SLASH_ANSWER_MS, TERMINAL_ONLY, completions, describe, noticePlace, parseInput } from "../desktop/renderer/commands.mjs";
import { setupItems, setupItem, setupSummary, noticeNotes, EXAMPLES } from "../desktop/renderer/welcome.mjs";
import { parseConfirm, confirmLabels, parseQuestionSelect, parseQuestionMulti, multiAnswer } from "../desktop/renderer/dialogs.mjs";
import { FakeElement } from "./fixtures/fake-dom.mjs";
import { renderTokyoSend } from "../desktop/renderer/styles/themes.mjs";
import { isTokyo } from "../desktop/renderer/styles/themes.mjs";
import { menuTemplate, notificationFor } from "../desktop/lib/menu.mjs";
import { THEME_LABELS } from "../desktop/lib/menu.mjs";
import { restartOnce } from "../desktop/lib/restart.mjs";
import { markOpenElsewhere, ownerOf, sameSessionPath, SessionArbiter } from "../desktop/lib/session-owners.mjs";
import { stripHeight } from "../desktop/lib/tabs.mjs";
import { MAX_TABS, TAB_STRIP_HEIGHT, afterClose, moveTab, stripRows, tabFor, tabKey, tabLabel } from "../desktop/lib/tabs.mjs";
import { imageBudgetProblem, imageBytes, restoreDraft } from "../desktop/renderer/draft.mjs";
import { activitySummary, applyEvent, codemodeCalls, createTimeline, finishBash, loadMessages, startBash, toolSummary, turnOf, turns } from "../desktop/renderer/timeline.mjs";
import { isSafeLink, parseMarkdown } from "../desktop/renderer/markdown.mjs";
import { diffStats, parseEditDiff } from "../desktop/renderer/diff.mjs";
import { matchOffsets } from "../desktop/renderer/find.mjs";
import { widgetView } from "../desktop/renderer/widgets.mjs";
import { restingTask } from "../desktop/renderer/todos.mjs";
import { workingTask } from "../desktop/renderer/todos.mjs";
import { todoChecklist } from "../desktop/renderer/todos.mjs";
import { COLLAPSE_KEY, MAX_ROWS, applyTodoResult, createTodos, startTurn, todoLines, todosFromMessages } from "../desktop/renderer/todos.mjs";
import { needsTodoTree, todosFromTree } from "../desktop/renderer/todos.mjs";
import { lockProblems, runtimePackageJson } from "../desktop/scripts/runtime-lock.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = readFileSync(join(ROOT, "tests", "fixtures", "desktop-rpc.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const SURFACE = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "desktop-pi-surface.json"), "utf8"));
// A Windows checkout may turn the Markdown into CRLF.
const PARITY = readFileSync(join(ROOT, "desktop", "PARITY.md"), "utf8").replace(/\r\n/g, "\n");
const MANIFEST = JSON.parse(readFileSync(join(ROOT, "config", "release-manifest.json"), "utf8"));

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${String(error && error.stack || error).split("\n").slice(0, 6).join("\n    ")}`);
    failed += 1;
  }
}

const temp = mkdtempSync(join(tmpdir(), "coop-desktop-test-"));
const out = (predicate) => FIXTURE.filter((line) => line.dir === "out" && predicate(line.msg)).map((line) => line.msg);
const response = (command) => out((m) => m.type === "response" && m.command === command);

// --- JSONL --------------------------------------------------------------------

await check("JSONL: splits on LF only, keeps U+2028 inside strings, strips CR", () => {
  const lines = [];
  const splitter = new JsonlSplitter((line) => lines.push(line));
  splitter.push(Buffer.from(`${JSON.stringify({ text: "a\u2028b\u2029c" })}\r\n{"x":`));
  splitter.push(Buffer.from('1}\n'));
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ text: "a\u2028b\u2029c" }, { x: 1 }]);
});

await check("JSONL: a chunk that ends inside a UTF-8 character", () => {
  const lines = [];
  const splitter = new JsonlSplitter((line) => lines.push(line));
  const bytes = Buffer.from(`${JSON.stringify({ t: "Welcome to coop 👋" })}\n`);
  const cut = bytes.indexOf(0xf0) + 2;
  splitter.push(bytes.subarray(0, cut));
  splitter.push(bytes.subarray(cut));
  assert.equal(JSON.parse(lines[0]).t, "Welcome to coop 👋");
});

await check("JSONL: flush emits a last unterminated line; oversized lines throw", () => {
  const lines = [];
  const splitter = new JsonlSplitter((line) => lines.push(line), { maxLine: 16 });
  splitter.push('{"a":1}');
  splitter.flush();
  assert.deepEqual(lines, ['{"a":1}']);
  assert.throws(() => splitter.push("x".repeat(40)), /longer than the desktop accepts/);
  assert.equal(encodeLine({ a: 1 }), '{"a":1}\n');
});

// --- Launch spec --------------------------------------------------------------

const goodSpec = {
  schema: 1, version: "0.27.0", node: "C:\\Program Files\\nodejs\\node.exe",
  entry: "C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js",
  cwd: "C:\\work\\repo", coop: "C:\\Users\\a\\.coop\\coop-agent\\bin\\coop.ps1",
  args: ["--no-extensions", "-e", "C:\\x\\extensions\\coop-tools"], env: { PI_CODING_AGENT_DIR: "C:\\Users\\a\\.coop\\agent", COOP_FIRST_RUN: "1" },
  loginPresent: false, notices: ["Azure sign-in expired", 7, "  ", "x".repeat(900)],
};

await check("spec: a coop desktop spec parses, notices are cleaned", () => {
  const spec = parseSpec(JSON.stringify(goodSpec));
  assert.equal(spec.cwd, goodSpec.cwd);
  assert.deepEqual(spec.args, goodSpec.args);
  assert.equal(spec.loginPresent, false);
  assert.deepEqual(spec.notices, ["Azure sign-in expired", "x".repeat(500)]);
  assert.equal(parseSpec(JSON.stringify({ ...goodSpec, loginPresent: undefined, notices: undefined })).loginPresent, true);
  assert.equal(spec.clientLine, "", "no client line in an older spec");
  assert.equal(parseSpec(JSON.stringify({ ...goodSpec, clientLine: " Client: Contoso · folder C:\\work · project file C:\\work\\coop\\.coop\\project.yml " })).clientLine, "Client: Contoso · folder C:\\work · project file C:\\work\\coop\\.coop\\project.yml", "the launcher's client line (F1) travels with the spec");
});

await check("spec: refuses a missing, foreign or unsafe spec", () => {
  const bad = [
    "", "{", JSON.stringify({ ...goodSpec, schema: 2 }),
    JSON.stringify({ ...goodSpec, node: "node" }),
    JSON.stringify({ ...goodSpec, cwd: "C:\\work\nrepo" }),
    JSON.stringify({ ...goodSpec, args: ["--mode", "json"] }),
    JSON.stringify({ ...goodSpec, args: ["--mode=json"] }),
    JSON.stringify({ ...goodSpec, args: ["-p"] }),
    JSON.stringify({ ...goodSpec, args: [7] }),
    JSON.stringify({ ...goodSpec, env: { PATH: "C:\\evil" } }),
    JSON.stringify({ ...goodSpec, env: { NODE_OPTIONS: "--require x" } }),
    JSON.stringify({ ...goodSpec, env: { COOP_X: "a\u0000b" } }),
  ];
  for (const raw of bad) assert.throws(() => parseSpec(raw), SpecError, raw.slice(0, 60));
});

await check("spec: Pi runs as node <entry> --mode rpc <coop's args>, with coop's env", () => {
  const spec = parseSpec(JSON.stringify(goodSpec));
  assert.deepEqual(piArgv(spec), { command: goodSpec.node, args: [goodSpec.entry, "--mode", "rpc", ...goodSpec.args] });
  const env = piEnv(spec, { PATH: "p", ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--x", COOP_DESKTOP_SPEC: "{}", COOP_FABRIC_MCP_TOKEN: "old" });
  assert.deepEqual(env, { PATH: "p", PI_CODING_AGENT_DIR: goodSpec.env.PI_CODING_AGENT_DIR, COOP_FIRST_RUN: "1", COOP_DESKTOP: "1" });
  assert.equal(piEnv(spec, {}, { fabricToken: "t" }).COOP_FABRIC_MCP_TOKEN, "t");
  assert.ok(!goodSpec.args.includes("-a") && !goodSpec.args.includes("--approve"));
});

// --- RPC commands and dialog answers -------------------------------------------

await check("rpc: every command the recorded session sent passes the allowlist unchanged", () => {
  const sent = FIXTURE.filter((l) => l.dir === "in" && l.msg.type !== "extension_ui_response").map((l) => l.msg);
  assert.ok(sent.length >= 10);
  for (const { id, ...command } of sent) assert.deepEqual(buildCommand(command), command, command.type);
});

await check("rpc: renderer input is rebuilt field by field", () => {
  assert.deepEqual(buildCommand({ type: "prompt", message: "hi", sessionPath: "/x", id: "z" }), { type: "prompt", message: "hi" });
  assert.deepEqual(buildCommand({ type: "get_state", extra: 1 }), { type: "get_state" });
  assert.deepEqual(buildCommand({ type: "bash", command: "ls", excludeFromContext: true }), { type: "bash", command: "ls", excludeFromContext: true });
  const image = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };
  assert.deepEqual(buildCommand({ type: "steer", message: "m", images: [{ ...image, url: "http://x" }] }).images, [image]);
  const refused = [
    { type: "switch_session", sessionPath: "/x.jsonl" }, { type: "export_html", outputPath: "/x" }, { type: "get_entries" },
    { type: "prompt", message: "  " }, { type: "prompt", message: "a\u0000" }, { type: "prompt", message: "m", streamingBehavior: "now" },
    { type: "set_thinking_level", level: "huge" }, { type: "fork", entryId: "../x" }, { type: "set_auto_retry", enabled: "yes" },
    { type: "prompt", message: "m", images: [{ ...image, mimeType: "image/svg+xml" }] },
    { type: "prompt", message: "m", images: Array(IMAGE_LIMITS.maxImages + 1).fill(image) },
    null,
  ];
  for (const input of refused) assert.throws(() => buildCommand(input), CommandError, JSON.stringify(input));
});

await check("rpc: the recorded dialog answers rebuild from their requests", () => {
  const dialogs = out((m) => m.type === "extension_ui_request" && ["select", "confirm", "input", "editor"].includes(m.method));
  const answers = FIXTURE.filter((l) => l.dir === "in" && l.msg.type === "extension_ui_response").map((l) => l.msg);
  assert.equal(dialogs.length, 3);
  const window = [{ cancelled: true }, { value: dialogs[1].options[0] }, { confirmed: false }];
  dialogs.forEach((request, i) => assert.deepEqual(buildUiResponse(request, window[i]), answers[i]));
  assert.throws(() => buildUiResponse(dialogs[1], { value: "not offered" }), CommandError);
  assert.throws(() => buildUiResponse({ id: "n", method: "notify" }, { value: "x" }), CommandError);
  assert.deepEqual(buildUiResponse({ id: "i", method: "input" }, { value: "" }), { type: "extension_ui_response", id: "i", value: "" });
});

// --- Replaying the recorded session ---------------------------------------------

// Every event and extension request Pi sent while recording is one the window
// handles (or ignores on purpose). A Pi upgrade that adds one fails here.
const KNOWN_EVENTS = new Set([
  "response", "extension_ui_request", "agent_start", "agent_end", "agent_settled", "turn_start", "turn_end",
  "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_update", "tool_execution_end",
  "queue_update", "session_info_changed", "thinking_level_changed", "compaction_start", "compaction_end",
  "auto_retry_start", "auto_retry_end", "extension_error", "bash_execution_update",
  // rpiv-todo 2.16 persists a snapshot before the tool result updates the panel.
  "entry_appended",
]);
const UI_METHODS = new Set(["select", "confirm", "input", "editor", "notify", "setStatus", "setWidget", "setTitle", "set_editor_text"]);

await check("replay: every recorded event type and extension request is one the window knows", () => {
  for (const msg of out(() => true)) {
    assert.ok(KNOWN_EVENTS.has(msg.type), `event ${msg.type}`);
    if (msg.type === "entry_appended") assert.equal(msg.entry.customType, "rpiv-todo-state");
    if (msg.type === "extension_ui_request") assert.ok(UI_METHODS.has(msg.method), `extension request ${msg.method}`);
  }
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  const main = readFileSync(join(ROOT, "desktop", "main.mjs"), "utf8");
  for (const method of UI_METHODS) assert.ok(app.includes(`"${method}"`) || main.includes(`"${method}"`), `no handler names ${method}`);
});

await check("theme: the native title bar and menu bar follow the chosen theme", () => {
  const main = readFileSync(join(ROOT, "desktop", "main.mjs"), "utf8");
  assert.match(main, /nativeTheme\.themeSource = theme === "auto" \? "system" : theme\.endsWith\("-dark"\) \? "dark" : "light"/, "themeSource maps auto/dark/light");
  assert.ok(main.includes("applyNativeTheme(settings.theme);"), "applied at start, before any window opens");
  const background = main.match(/function windowBackground\(\) \{[\s\S]*?\n\}/)[0];
  for (const [theme, dark, color] of [
    ["tokyo-dark", false, "#1a1b26"], ["tokyo-light", true, "#e1e2e7"],
    ["auto", true, "#0f1318"], ["auto", false, "#f6f7f9"],
  ]) {
    assert.equal(runInNewContext(`${background}\nwindowBackground()`, {
      isTokyo, settings: { theme }, nativeTheme: { shouldUseDarkColors: dark },
    }), color);
  }
  for (const page of ["index", "tabs", "picker", "setup"]) {
    const html = readFileSync(join(ROOT, "desktop", "renderer", page + ".html"), "utf8");
    assert.match(html, /<html [^>]*data-theme="modern-dark" data-style="modern"/, "first paint can seed " + page);
  }
  // Every place a theme is chosen (the IPC handler and the menu) applies it natively.
  assert.equal((main.match(/applyNativeTheme\(theme\);/g) || []).length, 2, "the IPC theme handler and the menu both apply it");
});

function replay() {
  const tl = createTimeline();
  const bash = new Map();
  for (const { dir, msg } of FIXTURE) {
    if (dir === "in" && msg.type === "bash") bash.set(msg.id, startBash(tl, msg.command, false));
    else if (dir === "out" && msg.type === "response" && bash.has(msg.id)) finishBash(tl, bash.get(msg.id), msg.data);
    else if (dir === "out" && msg.type !== "response" && msg.type !== "extension_ui_request") applyEvent(tl, msg);
  }
  return tl;
}

function shape(tl) {
  const kinds = tl.items.filter((item) => ["user", "assistant", "standards"].includes(item.kind)).map((item) => item.kind);
  const tools = [...tl.tools.values()].map((tool) => `${tool.name}:${tool.status}`);
  return { kinds, tools };
}

await check("replay: the live events build the conversation the terminal shows", () => {
  const tl = replay();
  const { kinds, tools } = shape(tl);
  assert.deepEqual(kinds, ["user", "standards", "assistant", "assistant", "assistant", "assistant", "assistant"]);
  assert.deepEqual(tools, ["ask_user_question:done", "todo:done", "edit:done", "todo:done", "bash:error"]);
  assert.equal(tl.items.find((i) => i.kind === "user").text, "Tidy report.sql and clear the build folder");
  const answers = tl.items.filter((i) => i.kind === "assistant");
  assert.ok(answers.every((item) => !item.streaming));
  assert.ok(answers[0].blocks.some((b) => b.type === "thinking" && b.text.includes("Ask which layout first")));
  assert.match(answers[4].blocks.find((b) => b.type === "text").text, /\| Object \| Change \|/);
  const bashTool = [...tl.tools.values()].find((t) => t.name === "bash");
  assert.match(bashTool.result.text, /blocked the rm -rf command \(you declined\)/);
  assert.equal(toolSummary("bash", bashTool.args), "rm -rf build");
  assert.equal(tl.busy, false);
  assert.equal(tl.sessionName, "Desktop fixture");
  assert.equal(tl.current, null);
});

await check("codemode: the card names the script's first line and lists its nested calls", () => {
  const code = '// @options: {"max_output_tokens": 2000}\nconst rows = await tools.bash({ command: "echo hi" });\nreturn rows.output;';
  assert.equal(toolSummary("codemode", { code }), "const rows = await tools.bash({ command: \"echo hi\" });");
  const tl = createTimeline();
  applyEvent(tl, { type: "tool_execution_start", toolCallId: "cm1", toolName: "codemode", args: { code } });
  applyEvent(tl, { type: "tool_execution_update", toolCallId: "cm1", partialResult: { content: [], details: { calls: [{ id: "a", name: "bash", status: "running" }] } } });
  assert.deepEqual(codemodeCalls(tl.tools.get("cm1").partialDetails), [{ name: "bash", status: "running" }]);
  applyEvent(tl, { type: "tool_execution_end", toolCallId: "cm1", toolName: "codemode", isError: false,
    result: { content: [{ type: "text", text: "Script completed" }], details: { calls: [{ id: "a", name: "bash", status: "ok" }, { id: "b", name: "write", status: "error" }] } } });
  const tool = tl.tools.get("cm1");
  assert.equal(tool.partialDetails, undefined);
  assert.deepEqual(codemodeCalls(tool.result.details), [{ name: "bash", status: "ok" }, { name: "write", status: "error" }]);
  assert.deepEqual(codemodeCalls(undefined), []);
});

await check("replay: the edit's diff, the shell command and the compaction notice", () => {
  const tl = replay();
  const edit = [...tl.tools.values()].find((t) => t.name === "edit");
  const rows = parseEditDiff(edit.result.details.diff);
  assert.deepEqual(diffStats(rows), { added: 4, removed: 1 });
  assert.deepEqual(rows[0], { kind: "del", line: "1", text: "select id,name from customers" });
  const shell = tl.items.find((i) => i.kind === "bash");
  assert.equal(shell.output, "hello from coop\n");
  assert.equal(shell.exitCode, 0);
  assert.equal(shell.running, false);
  const compacted = tl.items.filter((i) => i.kind === "notice");
  assert.equal(compacted.length, 1);
  assert.match(compacted[0].text, /^Compacted the conversation: about \dk tokens down to \d+k\.$/);
});

await check("replay: a saved conversation (get_messages) loads the same as the live one", () => {
  const [before, after] = response("get_messages");
  const live = shape(replay());
  const saved = loadMessages(createTimeline(), before.data.messages);
  assert.deepEqual(shape(saved), live);
  const compacted = loadMessages(createTimeline(), after.data.messages);
  assert.deepEqual(compacted.items.map((i) => i.kind), ["compaction", "bash"]);
  assert.match(compacted.items[0].summary, /^## Goal/);
});

await check("replay: the session tree carries the compaction and the prompt", () => {
  const [tree] = response("get_tree");
  const types = [];
  const walk = (nodes) => { for (const node of nodes) { types.push(node.entry.message ? node.entry.message.role : node.entry.type); walk(node.children || []); } };
  walk(tree.data.tree);
  assert.ok(types.includes("user") && types.includes("compaction"), types.join(","));
  assert.equal(typeof tree.data.leafId, "string");
});

await check("replay: the final answer renders as Markdown, links are checked", () => {
  const text = out((m) => m.type === "message_end" && m.message.role === "assistant").pop().message.content.find((b) => b.type === "text").text;
  const blocks = parseMarkdown(text).map((b) => b.type);
  assert.deepEqual(blocks, ["paragraph", "list", "table", "code"]);
  assert.ok(isSafeLink("https://learn.microsoft.com/x"));
  for (const href of ["javascript:alert(1)", "file:///C:/x", "data:text/html,x", "vbscript:x"]) assert.ok(!isSafeLink(href), href);
});

// --- Composer ------------------------------------------------------------------

await check("composer: shell prefixes, built-ins, terminal-only and prompts", () => {
  assert.deepEqual(parseInput("!ls -la"), { kind: "bash", command: "ls -la", excluded: false });
  assert.deepEqual(parseInput("!!git status"), { kind: "bash", command: "git status", excluded: true });
  assert.equal(parseInput("/tree").command.action, "tree");
  assert.equal(parseInput("/compact keep the plan").arg, "keep the plan");
  assert.equal(parseInput("/mcp-auth fabric").command.action, "terminal");
  assert.deepEqual(parseInput("/start"), { kind: "prompt", text: "/start" });
  assert.deepEqual(parseInput("/skill:coop-workflow do x"), { kind: "prompt", text: "/skill:coop-workflow do x" });
  assert.deepEqual(parseInput("why is /tree slow"), { kind: "prompt", text: "why is /tree slow" });
});

await check("composer: / completion lists built-ins, then Pi's commands from the recording", () => {
  const [commands] = response("get_commands");
  const list = commands.data.commands;
  assert.deepEqual(completions("/tr", list).map((c) => c.name).slice(0, 1), ["tree"]);
  const memory = completions("/memory-sk", list);
  assert.equal(memory[0].name, "memory-skills");
  assert.match(memory[0].description, /\(opens the terminal\)$/);
  assert.ok(completions("/", list, { limit: 500 }).length >= BUILTINS.length + list.length - 1);
  assert.deepEqual(completions("tree", list), []);
  // A prompt template whose only description is its own name says nothing: the lists leave it out.
  assert.equal(describe({ name: "annotate", description: "# /annotate\n\nUse the skill." }), "");
  assert.equal(describe({ name: "annotate", description: "/Annotate" }), "");
  assert.equal(describe({ name: "discovery", description: "# Discovery\nKick off" }), "");
  assert.equal(describe({ name: "deploy-brief", description: "Deployment brief" }), "Deployment brief");
  assert.equal(describe({ name: "x" }), "");
  assert.equal(completions("/annot", [{ name: "annotate", description: "/annotate", source: "prompt" }])[0].description, "");
  // A one-line notice is a toast, unless it answers a slash command just run (dev VM check, 2026-11-25:
  // "/setup-docs refresh" reported its result in a toast that was gone before it could be read).
  const t0 = 1_000_000;
  assert.equal(noticePlace({ text: "Saved." }), "toast");
  assert.equal(noticePlace({ text: "line one\nline two" }), "conversation");
  assert.equal(noticePlace({ text: "x".repeat(201) }), "conversation");
  assert.equal(noticePlace({ text: "Lineage docs refreshed from the dev database (dev: 12 objects).", slashAt: t0, now: t0 + 60_000 }), "conversation");
  assert.equal(noticePlace({ text: "Saved.", slashAt: t0, now: t0 + SLASH_ANSWER_MS }), "toast", "an old command is closed");
  assert.equal(noticePlace({ text: "Saved.", slashAt: t0, now: t0 + 1000, busy: true }), "toast", "while coop works a one-liner stays a toast");
});

// --- Welcome, dialogs and menu (desktop UX review, 2026-10-03) -----------------

await check("welcome: set-up items come from the sign-in flag and the launch notices, with their command", () => {
  const items = setupItems({ loginPresent: false, notices: [
    "COOP onboarding is incomplete (user.json or config missing). Run: coop onboard",
    "live SQL sign-in unavailable: Azure authentication is required; run az login",
    "  ", "Standards wiki offline; using the bundled copy",
  ] });
  assert.deepEqual(items.map((item) => item.id), ["login", "onboard", "azure", "notice:Standards wiki offline; using the bundled copy"]);
  assert.deepEqual(items.map((item) => item.command), ["/login", "coop onboard", "az login", ""]);
  assert.deepEqual(setupItems({ loginPresent: true, notices: [] }), []);
  assert.deepEqual(setupItems({ loginPresent: false, notices: ["No model sign-in yet: run /login"] }).length, 1, "the sign-in notice and the flag are one item");
  assert.match(setupSummary(items), /^4 set-up items, 3 need a terminal\.$/);
  assert.equal(setupSummary(items.slice(0, 1)), items[0].text);
  assert.equal(EXAMPLES.length, 3);
  for (const example of EXAMPLES) { assert.ok(example.label.length <= 40); assert.ok(example.prompt.length > 20); }
  // The empty window's three buttons are the top three Start menu task guides.
  assert.deepEqual(EXAMPLES.map((example) => example.command), ["/new-fact", "/new-dimension", "/clean-model"]);
  for (const example of EXAMPLES) assert.ok(existsSync(join(ROOT, "prompts", `${example.command.slice(1)}.md`)), `${example.command} has its prompt template`);
});

await check("welcome: a cached Azure failure keeps the tenant login command on the set-up card", () => {
  const notice = "Azure sign-in for tenant dev.example was not verified at the last check; not re-checked. — run: az login --tenant dev.example --allow-no-subscriptions";
  const [item] = setupItems({ loginPresent: true, notices: [notice] });
  assert.equal(item.id, "azure");
  assert.equal(item.detail, notice);
  assert.equal(item.command, "az login --tenant dev.example --allow-no-subscriptions");
  assert.equal(item.text, "Azure sign-in needs verification.");
});

await check("welcome: a first failed Azure check gets the same set-up item and command as its repeat", () => {
  // The launch's first line ends "; continuing." where the repeat says "; not re-checked."
  const login = "az login --tenant dev.example --allow-no-subscriptions";
  const token = "az account get-access-token --tenant dev.example --resource https://api.fabric.microsoft.com";
  const tenantFix = "fix the tenant id: run coop onboard --config-only (or fabric.tenant_id in the project's .coop/project.yml)";
  const first = [
    [`Azure: not signed in to tenant dev.example; continuing. — run: ${login}`, "azure", "Azure sign-in needs verification.", login],
    [`Azure sign-in for tenant dev.example is not verified; continuing. — run: ${login}`, "azure", "Azure sign-in needs verification.", login],
    [`Azure token check timed out for tenant dev.example (network or VPN?); continuing. — run: ${token}`, "azure-timeout", "The Azure token check timed out.", token],
    [`Azure token check failed for tenant dev.example (not an auth error): HTTPSConnectionPool: connection reset by proxy; continuing. — run: ${token}`, "azure-token", "The Azure token check failed.", token],
    [`Azure token check failed for tenant dev.example (not an auth error): this tenant id does not exist (AADSTS90002); the configured tenant id is wrong; continuing. — ${tenantFix}`, "azure-tenant", "Check the configured Azure tenant ID.", "coop onboard --config-only"],
  ];
  for (const [notice, id, text, command] of first) assert.deepEqual(setupItem(notice), { id, text, command, detail: notice });
  // A tenant id that is neither a GUID nor a domain name (lib/common.ps1
  // Invoke-CoopAzPreflight) skips the sign-in: the fix is the tenant id, not az login (#664).
  const badTenant = "Azure tenant id is not a GUID or domain name; skipping Azure sign-in. — fix fabric.tenant_id in .coop/project.yml or run: coop onboard --config-only";
  assert.deepEqual(setupItem(badTenant), { id: "azure-tenant", text: "Check the configured Azure tenant ID.", command: "coop onboard --config-only", detail: badTenant });
  // The Warehouse sign-in notice that follows a signed-out launch is the same item: the tenant command stays.
  const items = setupItems({ loginPresent: true, notices: [first[0][0], "live SQL sign-in unavailable: Azure authentication is required; run az login"] });
  assert.deepEqual(items.map((item) => [item.id, item.command]), [["azure", login]]);
  // A timeout says nothing about the sign-in, so the Warehouse notice keeps its own item.
  const both = setupItems({ loginPresent: true, notices: [first[2][0], "live SQL sign-in unavailable: Azure authentication is required; run az login"] });
  assert.deepEqual(both.map((item) => [item.id, item.command]), [["azure-timeout", token], ["azure", "az login"]]);
});

await check("welcome: update, startup and default-profile notices are quiet notes, never set-up items", () => {
  // What a client VM showed after auto-updating (2026-11-12): the update line sat
  // in "Before coop can do everything here" with Restart, though the window
  // already ran the new version.
  const updated = "coop updated to v0.41.0 (this machine): https://github.com/kabukisensei/coop-agent/releases/tag/v0.41.0. Your client's sessions and settings are unchanged.";
  const notices = [
    updated,
    "An update to v0.42.0 is ready; it installs within the hour after coop closes.",
    "coop now opens ready when you sign in to Windows (the newest coop, the Azure sign-in, then the window). To stop that: coop startup off",
    "COOP calls you Sam, your Windows account's name, with the default settings; change them any time with: coop onboard",
    "live SQL sign-in unavailable: Azure authentication is required; run az login",
    updated,
  ];
  assert.deepEqual(setupItems({ loginPresent: true, notices }).map((item) => item.id), ["azure"]);
  assert.deepEqual(noticeNotes(notices).map((note) => note.id), ["updated", "update-ready", "startup", "profile-default"]);
  assert.equal(noticeNotes(notices)[0].text, updated);
  const busy = "coop is updating this account's tools right now; check again in a few minutes";
  assert.deepEqual(noticeNotes([busy]), [{ id: "tools-updating", text: busy }]);
  assert.deepEqual(setupItems({ notices: [busy] }), []);
  assert.deepEqual(setupItems({ loginPresent: true, notices: [updated] }), [], "an update alone shows no set-up card");
  assert.deepEqual(noticeNotes(["Standards wiki offline; using the bundled copy", "  "]), []);
});

await check("welcome: the MCP adapter's 401 report is the Azure sign-in item, and a start notice never hides the welcome", () => {
  // What the window showed on the VM (D1c acceptance, 2026-10-03): the adapter's
  // report when the Warehouse endpoint answers 401 without a token.
  const report = "MCP: Failed to connect to fabric-sqlendpoint: HTTP request headers command timed out after 10000ms — probe: endpoint returned application/json (401) — authentication may be required; MCP endpoint shape could not be determined";
  const item = setupItem(report);
  assert.equal(item.id, "azure");
  assert.equal(item.command, "az login");
  assert.equal(item.detail, report);
  assert.equal(setupItem("   "), null);
  assert.equal(setupItem("Standards wiki offline; using the bundled copy").command, "");
  assert.deepEqual(setupItems({ notices: [report, "live SQL sign-in unavailable: Azure authentication is required; run az login"] }).map((i) => i.id), ["azure"]);
  // The renderer decides "conversation has content" by prompts and answers, not
  // by notices, so a report Pi posts at start leaves the welcome and the
  // first-run Start menu alone.
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  assert.ok(app.includes("function conversationEmpty()"), "app.mjs has conversationEmpty");
  assert.ok(!/tl\.items\.length/.test(app), "app.mjs never gates the welcome on the raw item count");
  assert.ok(/firstRun && app\.running && conversationEmpty\(\)/.test(app), "the first-run Start menu checks conversationEmpty");
});

await check("dialogs: a guardrails confirm becomes blocks, a question and verb buttons", () => {
  const message = "Destructive command (rm -rf):\n  rm -rf build\nRun it?";
  assert.deepEqual(parseConfirm(message), { blocks: [{ kind: "text", text: "Destructive command (rm -rf):" }, { kind: "code", text: "rm -rf build" }], question: "Run it?" });
  const sql = parseConfirm("Warehouse SQL write (one INSERT, UPDATE, CREATE or ALTER):\n  CREATE VIEW dbo.v AS\n  SELECT 1 AS x\nDeletes, drops, merges, EXEC, batches and production always ask. Run it?");
  assert.equal(sql.blocks[1].text, "CREATE VIEW dbo.v AS\nSELECT 1 AS x");
  assert.equal(sql.blocks.length, 2, "the closing sentence is the question");
  assert.equal(sql.question, "Deletes, drops, merges, EXEC, batches and production always ask. Run it?");
  assert.equal(confirmLabels({ title: "coop guardrails", question: sql.question, message: "" }).yes, "Run it");
  assert.deepEqual(confirmLabels({ title: "coop guardrails", question: "Run it?", message }), { yes: "Run it", no: "No", risky: true });
  assert.deepEqual(confirmLabels({ title: "coop", question: "Allow this once?", message: "Allow this once?" }), { yes: "Allow", no: "No", risky: false });
  assert.deepEqual(confirmLabels({ title: "coop", question: "", message: "Save the project contract?" }), { yes: "Save it", no: "No", risky: false });
  assert.deepEqual(parseConfirm("Plain question?"), { blocks: [{ kind: "text", text: "Plain question?" }], question: "" });
});

await check("dialogs: ask_user_question's RPC select and multi-select are read into cards, values unchanged", () => {
  const options = ["1. Keep the view — no change to the SQL", "2. Rewrite it — a new CTE-based view", "3. Type something."];
  const single = parseQuestionSelect("[Approach] How should the view change?\n\n--- 2. Rewrite it preview ---\nWITH x AS (...)", options);
  assert.equal(single.header, "Approach");
  assert.equal(single.question, "How should the view change?");
  assert.deepEqual(single.previews, ["--- 2. Rewrite it preview ---\nWITH x AS (...)"]);
  assert.deepEqual(single.options.map((o) => [o.label, o.description, o.other, o.value]), [
    ["Keep the view", "no change to the SQL", false, options[0]],
    ["Rewrite it", "a new CTE-based view", false, options[1]],
    ["Type something.", "", true, options[2]],
  ]);
  // The Start menu and other selects keep the plain list.
  assert.equal(parseQuestionSelect("Welcome to coop", ["🔎  Check SQL", "🧭  Trace"]), null);
  assert.equal(parseQuestionSelect("Pick", ["1. a", "2. b"]), null, "numbered options without descriptions are a plain list");
  const multi = parseQuestionMulti("[Features] Which features do you want?\n\n1. Search — full text\n2. Export — HTML\n3. Charts — small graphs\n\nEnter the numbers of all that apply, comma-separated (e.g. \"1,3\"), or type a custom answer as plain text.");
  assert.equal(multi.header, "Features");
  assert.equal(multi.question, "Which features do you want?");
  assert.deepEqual(multi.options.map((o) => [o.index, o.label, o.description]), [[1, "Search", "full text"], [2, "Export", "HTML"], [3, "Charts", "small graphs"]]);
  assert.equal(parseQuestionMulti("Name this session"), null);
  assert.equal(multiAnswer(new Set([3, 1]), ""), "1,3");
  assert.equal(multiAnswer(new Set([1]), " my own answer "), "my own answer");
  assert.equal(multiAnswer(new Set(), ""), "");
});

await check("dialogs: ask_user_question 2.16 distinguishes multi-select from the numbered typed-answer prompt", () => {
  const hint = 'Enter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.';
  const multi = parseQuestionMulti(`[Checks] Which checks should run?\n\n1. Lint \u2014 Style rules\n2. Tests \u2014 Unit tests\n3. Docs \u2014 Rebuild docs\n\n${hint}`);
  assert.equal(multi.header, "Checks");
  assert.equal(multi.question, "Which checks should run?");
  assert.deepEqual(multi.options.map((o) => [o.index, o.label, o.description]), [[1, "Lint", "Style rules"], [2, "Tests", "Unit tests"], [3, "Docs", "Rebuild docs"]]);
  assert.equal(multi.hint, hint);
  assert.equal(multiAnswer(new Set(), "1,3; custom answer"), "1,3; custom answer");
  // The typed-answer box lists the options too, but it is not a multi-select.
  const typed = "[Layout] Which layout should report.sql use?\n\n1. House style \u2014 Upper-case keywords\n2. Keep as is \u2014 Fix the spacing only\n\nType your answer:";
  assert.equal(parseQuestionMulti(typed), null);
});

await check("restart: overlapping requests share one restart, a closed window starts nothing (#286)", async () => {
  // Two requests while the old Pi is still stopping: both callers get the same
  // result and exactly one successor starts.
  let release;
  const stopped = new Promise((resolve) => { release = resolve; });
  const started = [];
  const state = { restarting: null, destroyed: false };
  const run = async () => {
    await stopped;
    if (state.destroyed) return { success: false, error: "closed" };
    started.push(Date.now());
    return { success: true };
  };
  const first = restartOnce(state, run);
  const second = restartOnce(state, run);
  assert.equal(second, first, "the second request rides the first restart");
  assert.ok(state.restarting, "an in-flight restart is visible on the state");
  release();
  assert.deepEqual([await first, await second], [{ success: true }, { success: true }]);
  assert.equal(started.length, 1, "one successor");
  assert.equal(state.restarting, null, "cleared once settled");
  // A normal retry after it settled runs again; a window closed during the
  // shutdown gets a refusal instead of a Pi nobody will see.
  await restartOnce(state, run);
  assert.equal(started.length, 2);
  state.destroyed = true;
  assert.deepEqual(await restartOnce(state, run), { success: false, error: "closed" });
  assert.equal(started.length, 2);
  // A failed restart clears the flag too, so the next request is not stuck.
  await assert.rejects(restartOnce(state, async () => { throw new Error("spawn failed"); }), /spawn failed/);
  assert.equal(state.restarting, null);
});

await check("draft: image limits are checked before a send; a refused send keeps text and attachments (#281)", () => {
  const limits = { images: 5, imageBytes: 4 * 1024 * 1024, imageTotalBytes: 8 * 1024 * 1024 };
  const image = (mib, name = "pic.png") => ({ kind: "image", name, data: "A".repeat(Math.ceil(mib * 1024 * 1024 * 4 / 3)), mimeType: "image/png" });
  assert.equal(imageBytes(image(3)) >= 3 * 1024 * 1024, true);
  assert.equal(imageBudgetProblem([image(3), image(3)], limits), null, "two 3 MB images fit");
  // Three individually valid 3 MB images: the count and each size pass, the
  // total does not, and the message says what to do.
  assert.match(imageBudgetProblem([image(3), image(3), image(3)], limits), /add up to 9 MB[\s\S]*8 MB of images at most/);
  assert.match(imageBudgetProblem([image(5, "big.png")], limits), /big\.png is over 4 MB/);
  assert.match(imageBudgetProblem(Array(6).fill(image(0.1)), limits), /5 images at most/);
  assert.equal(imageBudgetProblem([{ kind: "text", name: "a.sql", ref: "a.sql" }], limits), null, "documents are not images");
  // A refused send: the full text and every attachment chip come back, so the
  // person removes one image and sends again; nothing attached meanwhile is lost
  // and nothing is doubled.
  const a = image(3, "a.png"), b = image(3, "b.png"), doc = { kind: "text", name: "notes.md", ref: "notes.md" };
  assert.deepEqual(restoreDraft({ text: "", attachments: [] }, { text: "compare these", attachments: [a, b, doc] }), { text: "compare these", attachments: [a, b, doc] });
  const c = image(1, "c.png");
  const merged = restoreDraft({ text: "typed meanwhile", attachments: [c] }, { text: "compare these", attachments: [a, b] });
  assert.deepEqual(merged, { text: "typed meanwhile", attachments: [a, b, c] });
  assert.deepEqual(restoreDraft({ text: "", attachments: [a] }, { text: "x", attachments: [a, b] }).attachments, [a, b], "an attachment is never doubled");
});

await check("menu: the template runs window actions, themes are radios, notifications name the event", () => {
  const ran = [];
  const themes = ["auto", "modern-dark", "modern-light", "retro-dark", "retro-light"];
  const template = menuTemplate({ run: (id) => ran.push(id), setTheme() {}, theme: "retro-dark", themes, menuBar: true, toggleMenuBar() {}, openExternal() {}, about() {} });
  assert.deepEqual(template.map((menu) => menu.label), ["&File", "&Edit", "&View", "&Session", "&Help"]);
  const view = template[2].submenu;
  const theme = view.find((item) => item.label === "Theme");
  assert.deepEqual(theme.submenu.map((item) => [item.label, item.checked]), [["Match Windows", false], ["Modern dark", false], ["Modern light", false], ["Retro dark", true], ["Retro light", false]]);
  for (const menu of template) for (const item of menu.submenu) if (item.click && item.label && !item.role && !item.submenu && item.type !== "checkbox" && !/Install guide|About/.test(item.label)) item.click();
  const picked = [];
  const full = menuTemplate({ theme: "tokyo-light", themes: THEMES, setTheme: id => picked.push(id) });
  const radios = full[2].submenu.find(item => item.label === "Theme").submenu;
  assert.deepEqual(radios.map(item => item.label), THEMES.map(id => THEME_LABELS[id]));
  assert.deepEqual(radios.filter(item => item.checked).map(item => item.label), ["Tokyo Day"]);
  for (const radio of radios) radio.click();
  assert.deepEqual(picked, THEMES);
  const tabbed = [];
  const withTabs = menuTemplate({ run() {}, setTheme() {}, theme: "auto", themes, menuBar: true, toggleMenuBar() {}, openExternal() {}, about() {}, tabs: { add: () => tabbed.push("add"), close: () => tabbed.push("close"), next() {}, prev() {}, newWindow: () => tabbed.push("window") } });
  const file = withTabs[0].submenu;
  assert.deepEqual(file.slice(0, 3).map((item) => item.label), ["New tab", "New window", "New session"]);
  for (const label of ["New tab", "Close tab", "Next tab"]) assert.equal(file.find((item) => item.label === label).registerAccelerator, false, `${label}: main catches the key before the page`);
  file.find((item) => item.label === "Close tab").click();
  file.find((item) => item.label === "New tab").click();
  file.find((item) => item.label === "New window").click();
  assert.deepEqual(tabbed, ["close", "add", "window"]);
  assert.ok(ran.includes("new") && ran.includes("hotkeys") && ran.includes("start") && ran.includes("pane") && ran.includes("switch"), "File > Switch client runs the question action (F1)");
  assert.equal(notificationFor({ type: "agent_end" }, { folder: "work" }), "coop finished in work.");
  assert.equal(notificationFor({ type: "extension_ui_request", method: "confirm", title: "coop guardrails" }), "coop is waiting for your answer: coop guardrails");
  assert.equal(notificationFor({ type: "extension_ui_request", method: "setStatus" }), "");
  assert.equal(notificationFor({ type: "message_update" }), "");
});

await check("tabs: keys, order after a close, labels and the strip's rows", () => {
  const key = (k, mods = {}) => tabKey({ type: "keyDown", key: k, control: true, ...mods });
  assert.deepEqual(key("n"), { type: "new" });
  assert.deepEqual(key("N"), { type: "new" }, "Caps Lock still opens a tab");
  assert.equal(key("n", { shift: true }), null, "Ctrl+Shift+N stays New session");
  assert.deepEqual(key("w"), { type: "close" });
  assert.deepEqual(key("Tab"), { type: "next" });
  assert.deepEqual(key("Tab", { shift: true }), { type: "prev" });
  assert.deepEqual(key("PageDown"), { type: "next" });
  assert.deepEqual(key("PageUp"), { type: "prev" });
  assert.deepEqual(key("PageDown", { shift: true }), { type: "move", delta: 1 }, "Ctrl+Shift+PageDown moves the tab right");
  assert.deepEqual(key("PageUp", { shift: true }), { type: "move", delta: -1 }, "Ctrl+Shift+PageUp moves the tab left");
  assert.deepEqual(key("3"), { type: "index", index: 2 });
  assert.deepEqual(key("9"), { type: "last" });
  assert.equal(key("t"), null, "Ctrl+T stays Show thinking");
  assert.equal(tabKey({ type: "keyUp", key: "n", control: true }), null);
  assert.equal(tabKey({ type: "keyDown", key: "n" }), null);
  assert.equal(key("n", { alt: true }), null);
  const [a, b, c] = [{ tabId: 1, label: "first task" }, { tabId: 2, label: "", working: true }, { tabId: 3, label: "x".repeat(90), asking: true }];
  const tabs = [a, b, c];
  assert.equal(tabFor({ type: "next" }, tabs, c), a, "next wraps");
  assert.equal(tabFor({ type: "prev" }, tabs, a), c, "previous wraps");
  assert.equal(tabFor({ type: "index", index: 7 }, tabs, a), null);
  assert.equal(tabFor({ type: "last" }, tabs, a), c);
  assert.equal(afterClose(tabs, b, b), c, "closing the tab in front shows the one to its right");
  assert.equal(afterClose(tabs, c, c), b, "else the one to its left");
  assert.equal(afterClose(tabs, a, c), c, "closing a tab behind keeps the one in front");
  assert.equal(afterClose([a], a, a), null);
  assert.deepEqual(moveTab(tabs, a, 2), [b, c, a], "a drag to the end");
  assert.deepEqual(moveTab(tabs, c, 0), [c, a, b], "a drag to the front");
  assert.deepEqual(moveTab(tabs, b, 2), [a, c, b], "one place right");
  assert.deepEqual(moveTab(tabs, a, 9), [b, c, a], "past the end lands last");
  assert.deepEqual(moveTab(tabs, c, -4), [c, a, b], "before the front lands first");
  assert.equal(moveTab(tabs, b, 1), tabs, "the same place changes nothing");
  assert.equal(moveTab(tabs, { tabId: 9 }, 0), tabs, "a tab not on the strip changes nothing");
  assert.deepEqual(tabs, [a, b, c], "the strip's own array is left alone");
  assert.equal(tabLabel(""), "New session");
  assert.equal(tabLabel("line one\nline two"), "line one line two");
  assert.ok(tabLabel("x".repeat(90)).length <= 60);
  assert.deepEqual(stripRows(tabs, b).map((row) => [row.id, row.working, row.asking, row.active]), [[1, false, false, false], [2, true, false, true], [3, false, true, false]]);
  assert.equal(stripHeight("tokyo-dark", 1), 0);
  assert.equal(stripHeight("tokyo-dark", 2), TAB_STRIP_HEIGHT);
  assert.equal(stripHeight("tokyo-light", 1), 0);
  assert.equal(stripHeight("tokyo-light", 2), TAB_STRIP_HEIGHT);
  for (const theme of THEMES) assert.equal(stripHeight(theme, 1), isTokyo(theme) ? 0 : TAB_STRIP_HEIGHT);
  assert.ok(MAX_TABS >= 8 && TAB_STRIP_HEIGHT > 0);
});

await check("tabs: a saved session is open in one tab at most", () => {
  assert.ok(sameSessionPath("C:\\Users\\a\\s.jsonl", "c:/users/A/S.jsonl", "win32"));
  assert.ok(!sameSessionPath("/a/S.jsonl", "/a/s.jsonl", "linux"));
  assert.ok(!sameSessionPath("", "", "linux"));
  const live = { exited: false };
  const self = { pi: live, sessionFile: "/s/one.jsonl" };
  const other = { pi: live, sessionFile: "/s/two.jsonl" };
  const gone = { pi: { exited: true }, sessionFile: "/s/three.jsonl" };
  const states = new Map([[1, self], [2, other], [3, gone]]);
  assert.equal(ownerOf(states.values(), self, "/s/two.jsonl", "linux"), other);
  assert.equal(ownerOf(states.values(), self, "/s/one.jsonl", "linux"), null, "a tab's own session is not elsewhere");
  assert.equal(ownerOf(states.values(), self, "/s/three.jsonl", "linux"), null, "a tab whose coop exited holds nothing");
  const marked = markOpenElsewhere([{ path: "/s/one.jsonl" }, { path: "/s/two.jsonl" }, { path: "/s/three.jsonl" }], states.values(), self, "linux");
  assert.deepEqual(marked.map((session) => Boolean(session.openElsewhere)), [false, true, false], "a Map's values iterator is read for every session");
});

await check("composer: @ file ranking", () => {
  const paths = ["build/", "build/out.txt", "docs/", "docs/report-notes.md", "report.sql", "src/", "src/reports/", "src/reports/daily.sql"];
  assert.deepEqual(rankFiles(paths, "rep").slice(0, 3), ["report.sql", "src/reports/", "docs/report-notes.md"]);
  assert.deepEqual(rankFiles(paths, ""), ["build/", "docs/", "src/", "report.sql"]);
  assert.deepEqual(rankFiles(paths, "bout"), ["build/out.txt"]);
  // A finished mention offers only other matches (here a fuzzy one).
  assert.deepEqual(rankFiles(paths, "report.sql"), ["src/reports/daily.sql"]);
  assert.deepEqual(rankFiles(paths, '"rep').slice(0, 1), ["report.sql"]);
  assert.deepEqual(rankFiles(paths, "zzz"), []);
});

await check("composer: @ file list from git, or a walk that skips .git and node_modules", async () => {
  const fromGit = await listFiles("/x", { execFileImpl: (cmd, args, opts, done) => done(null, "a/b/c.txt\0d.txt\0") });
  assert.deepEqual(fromGit, ["a/", "a/b/", "a/b/c.txt", "d.txt"]);
  const dir = join(temp, "walk");
  for (const sub of [".git", "node_modules/pkg", "src"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, ".git", "HEAD"), "x");
  writeFileSync(join(dir, "node_modules", "pkg", "i.js"), "x");
  writeFileSync(join(dir, "src", "a.sql"), "x");
  writeFileSync(join(dir, "top.md"), "x");
  const walked = await listFiles(dir, { execFileImpl: (cmd, args, opts, done) => done(new Error("not a repo")) });
  assert.deepEqual(walked.sort(), ["src/", "src/a.sql", "top.md"]);
});

await check("find: case-insensitive, non-overlapping match offsets", () => {
  assert.deepEqual(matchOffsets("Report report REPORT", "report"), [0, 7, 14]);
  assert.deepEqual(matchOffsets("aaaa", "aa"), [0, 2]);
  assert.deepEqual(matchOffsets("abc", ""), []);
});

// --- Main process helpers --------------------------------------------------------

await check("serve: only renderer files over coop://app, under a strict CSP", () => {
  const root = join(ROOT, "desktop", "renderer");
  assert.equal(resolveAsset(root, "coop://app/").file, join(root, "index.html"));
  assert.equal(resolveAsset(root, "coop://app/styles/app.css").type, "text/css; charset=utf-8");
  // URL parsing folds "../" away; whatever it leaves never leaves the renderer folder.
  for (const url of ["coop://app/../main.mjs", "coop://app/%2e%2e/main.mjs"]) {
    const asset = resolveAsset(root, url);
    assert.ok(!asset || asset.file.startsWith(join(root, "x").slice(0, -1)), url);
  }
  for (const url of ["coop://app/..%5Cmain.mjs", "coop://app/%2e%2e%2fmain.mjs", "coop://other/index.html",
    "file:///etc/passwd", "coop://app/.hidden.css", "coop://app/readme.txt", "coop://app/%00.html"]) {
    assert.equal(resolveAsset(root, url), null, url);
  }
  assert.ok(!/unsafe-(inline|eval)/.test(CSP) && /default-src 'none'/.test(CSP) && /connect-src 'none'/.test(CSP));
  assert.ok(isAppUrl("coop://app/index.html") && !isAppUrl("coop://application/x") && !isAppUrl("https://example.com"));
});

await check("serve: the page loads only its own files, with no inline script or style", () => {
  const html = readFileSync(join(ROOT, "desktop", "renderer", "index.html"), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 3);
  for (const ref of refs) assert.ok(resolveAsset(join(ROOT, "desktop", "renderer"), `coop://app/${ref}`), ref);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html) && !/\sstyle=/.test(html) && !/\son[a-z]+=/.test(html));
  for (const file of ["app.mjs", "view.mjs", "ui.mjs", "markdown.mjs", "find.mjs"]) {
    const code = readFileSync(join(ROOT, "desktop", "renderer", file), "utf8");
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|new Function|\beval\(/.test(code), file);
  }
});

const originalThemes = THEMES.filter(theme => !isTokyo(theme));
await check("settings: unknown values fall back, the four themes and auto are kept", () => {
  const THEMES = originalThemes;
  assert.deepEqual(THEMES, ["auto", "modern-dark", "modern-light", "retro-dark", "retro-light"]);
  const file = join(temp, "legacy-window.json");
  for (const theme of [...THEMES, "unknown"]) {
    writeFileSync(file, JSON.stringify({ theme }));
    assert.equal(loadSettings(file).theme, theme === "unknown" ? "auto" : theme);
  }
});

await check("settings: unknown values fall back, the six themes and auto are kept", () => {
  assert.deepEqual(THEMES, ["auto", "modern-dark", "modern-light", "retro-dark", "retro-light", "tokyo-dark", "tokyo-light"]);
  assert.deepEqual(THEMES.filter(isTokyo), ["tokyo-dark", "tokyo-light"]);
  for (const other of ["tokyo", "tokyo-day", "tokyo-dark-extra", "Tokyo-dark", "", null, undefined]) assert.equal(isTokyo(other), false);
  assert.equal(THEME_LABELS["tokyo-dark"], "Tokyo Night");
  assert.equal(THEME_LABELS["tokyo-light"], "Tokyo Day");
  const css = readFileSync(join(ROOT, "desktop", "renderer", "styles", "themes.css"), "utf8");
  const palettes = new Map([...css.matchAll(/\[data-theme="([^"]+)"\]\s*\{([^}]+)\}/g)].map(([, name, body]) => [name, body]));
  const file = join(temp, "settings", "window.json");
  assert.equal(loadSettings(file).theme, "auto");
  assert.deepEqual(saveSettings(file, { theme: "retro-light", width: 99999, height: 900, maximized: "yes", extra: 1 }), { theme: "retro-light", width: 1280, height: 900, maximized: false, lastFolder: "", notify: true, menuBar: true, daxEditor: "tabular-editor", phoneAccess: false, companionOrigin: "" });
  assert.equal(loadSettings(file).theme, "retro-light");
  const preview = join(temp, "settings", "preview.json");
  saveSettings(preview, { theme: "tokyo-dark" });
  assert.equal(loadSettings(preview).theme, "tokyo-dark");
  for (const theme of THEMES) {
    assert.ok(THEME_LABELS[theme]?.trim(), theme);
    assert.equal(saveSettings(preview, { theme }).theme, theme);
    assert.equal(loadSettings(preview).theme, theme);
    if (theme === "auto") continue; // Match Windows resolves to one of the Modern palettes.
    const block = palettes.get(theme);
    assert.ok(block, theme);
    assert.match(block, /--bg:\s*#[a-f0-9]{6};/, theme);
    assert.ok(block.includes(`color-scheme: ${theme.split("-")[1]};`), theme);
  }
  writeFileSync(preview, JSON.stringify({ theme: "tokyo-garbage" }));
  assert.equal(loadSettings(preview).theme, "auto");
  assert.equal(saveSettings(file, { phoneAccess: true }).phoneAccess, true, "phone access (pair once) is kept across restarts");
  assert.equal(saveSettings(file, { phoneAccess: "yes" }).phoneAccess, false);
  // The picker's old list and "open next time" (D1m) are dropped on read: the client folder record decides (F1).
  const legacy = saveSettings(file, { projects: ["C:\\work\\a"], openNextTime: "C:\\work\\a", lastFolder: "C:\\work\\a" });
  assert.ok(!("projects" in legacy) && !("openNextTime" in legacy) && legacy.lastFolder === "C:\\work\\a", "an old settings file still loads, without the picker's fields");
  writeFileSync(file, "{not json");
  assert.equal(loadSettings(file).theme, "auto");
  // The window fits a small screen (MC4 on a VM display): never larger than the work area, never under the minimums.
  assert.deepEqual(fitToScreen({ width: 1280, height: 860 }, { width: 1366, height: 728 }), { width: 1280, height: 728 });
  assert.deepEqual(fitToScreen({ width: 1280, height: 860 }, { width: 600, height: 400 }), { width: 640, height: 420 });
  assert.deepEqual(fitToScreen({ width: 1000, height: 700 }, undefined), { width: 1000, height: 700 });
});

await check("F1 client folder: the root rule, the record and its carry-over, the folder the icon opens, the title", () => {
  // The same layout as tests/fixtures/client-folder.test.ps1 (Get-CoopClientRootFor): a
  // client folder with a home repository beside two others, a lone repository, and a
  // user folder with a repository two levels down.
  const root = join(temp, "client-folder");
  const client = join(root, "client");
  const home = join(client, "contoso-coop", ".coop", "project.yml");
  mkdirSync(join(client, "contoso-coop", ".coop"), { recursive: true });
  mkdirSync(join(client, "contoso-coop", "src"), { recursive: true });
  mkdirSync(join(client, "analytics", ".git"), { recursive: true });
  mkdirSync(join(client, "analytics", "src"), { recursive: true });
  mkdirSync(join(client, "reports", ".git"), { recursive: true });
  writeFileSync(home, "profile:\n  client: 'Contoso Retail'\nrepositories:\n  analytics:\n    local_path: '../analytics'\n  reports:\n    local_path: \"../reports\"\n");
  const solo = join(root, "solo");
  const acme = join(solo, "acme", ".coop", "project.yml");
  mkdirSync(join(solo, "acme", ".coop"), { recursive: true });
  mkdirSync(join(solo, "acme", ".git"), { recursive: true });
  mkdirSync(join(solo, "acme", "src"), { recursive: true });
  writeFileSync(acme, "profile:\n  client: \"Acme\"   # the client\nrepositories:\n  self:\n    local_path: '.'\n");
  const user = join(root, "user");
  const fabric = join(user, "devops", "fabric", ".coop", "project.yml");
  mkdirSync(join(user, "devops", "fabric", ".coop"), { recursive: true });
  mkdirSync(join(user, "devops", "fabric", ".git"), { recursive: true });
  writeFileSync(fabric, "profile:\n  client: Fabrikam\n");
  // Found at or above the launch folder: the repository, or its parent when the file lists siblings.
  assert.equal(clientRootFor(home, join(client, "contoso-coop", "src")), client, "home repository opened directly: the client folder is its parent");
  assert.equal(clientRootFor(acme, join(solo, "acme", "src")), join(solo, "acme"), "a lone repository is the client folder");
  assert.equal(clientRootFor(acme, join(solo, "acme")), join(solo, "acme"));
  // Found in the home repository beside the launch folder's repository: that parent.
  assert.equal(clientRootFor(home, join(client, "analytics", "src")), client, "a sibling repository: the folder holding both");
  // Found in a repository inside the launch folder: the launch folder.
  assert.equal(clientRootFor(acme, solo), solo, "found one level down: the launch folder");
  assert.equal(clientRootFor(fabric, user), user, "found two levels down: the launch folder");
  // No launch folder (an old record carried over): the siblings rule alone.
  assert.equal(clientRootFor(home), client);
  assert.equal(clientRootFor(acme), join(solo, "acme"));
  assert.equal(clientRootFor(fabric), join(user, "devops", "fabric"));
  // The user folder is never the client folder (a shortcut launch starts there).
  assert.equal(clientRootFor(fabric, user, process.platform, user), join(user, "devops", "fabric"), "found below the user folder itself: the repository");
  assert.equal(clientRootFor(home, join(client, "contoso-coop", "src"), process.platform, client), join(client, "contoso-coop"), "repositories directly in the user folder: the home repository");
  assert.deepEqual([contractClientName(home), contractClientName(acme), contractClientName(fabric), contractClientName(join(root, "none.yml"))], ["Contoso Retail", "Acme", "Fabrikam", ""]);

  // The record: client.json first; only the old home-project.json carries over in memory.
  const profile = join(root, "profile");
  const env = { COOP_DIR: profile };
  assert.deepEqual(clientRecord(env), { client: "", root: "", project_file: "", carried: false, exists: false }, "nothing recorded");
  mkdirSync(join(profile, ".coop"), { recursive: true });
  writeFileSync(join(profile, ".coop", "home-project.json"), JSON.stringify({ schema_version: 1, project_file: home }));
  assert.deepEqual(clientRecord(env), { client: "Contoso Retail", root: client, project_file: home, carried: true, exists: true }, "the old record is carried over with the root the rule gives");
  assert.ok(!existsSync(join(profile, ".coop", "client.json")), "reading writes nothing");
  const written = saveClientRecord({ client: "Contoso Retail", root: client, project_file: home }, env);
  assert.deepEqual(written, { schema_version: 1, client: "Contoso Retail", root: client, project_file: home });
  assert.deepEqual(JSON.parse(readFileSync(join(profile, ".coop", "client.json"), "utf8")), written);
  assert.deepEqual(clientRecord(env), { client: "Contoso Retail", root: client, project_file: home, carried: false, exists: true }, "client.json wins over the old file");
  saveClientRecord({ root: join(root, "plain") }, env);
  assert.deepEqual(clientRecord(env), { client: "", root: join(root, "plain"), project_file: "", carried: false, exists: true }, "a folder without a project file is still a record");
  assert.throws(() => saveClientRecord({ client: "x", root: "" }, env), /client folder is required/);

  // The folder the icon opens: the record's root while it exists, else ask.
  assert.equal(startFolder({ root: client, exists: true }, () => true), client);
  assert.equal(startFolder({ root: client, exists: true }, () => false), "", "a folder that is gone asks again");
  assert.equal(startFolder({ root: "", exists: false }, () => true), "");
  assert.equal(startFolder({ root: "bad\nname", exists: true }, () => true), "");

  assert.equal(teamWord({ state: "not-shared" }), "Not shared yet");
  assert.equal(teamWord({ state: "no-remote", localExists: true }), "Not shared yet");
  assert.equal(teamWord({ state: "no-remote", localExists: false }), "");
  assert.equal(teamWord({ state: "team-newer" }), "The team has a newer file");
  assert.equal(teamWord({ state: "shared" }), "");
  assert.equal(teamWord(null), "");

  const analytics = join(client, "analytics");
  const homeRepo = join(client, "contoso-coop");
  const readers = {
    contractFor: (folder) => (folder === analytics || folder === homeRepo ? home : null),
    branch: (folder) => (folder === analytics ? "main" : ""),
    team: (dir) => ({ state: dir === homeRepo ? "not-shared" : "shared", localExists: true }),
  };
  const fromSource = describeProject(analytics, readers);
  assert.deepEqual(fromSource, { path: analytics, name: "analytics", exists: true, contract: home, root: homeRepo, client: "Contoso Retail", home: true, branch: "main", team: "Not shared yet" }, "a source repository shows the client from the home repository beside it");
  const fromHome = describeProject(homeRepo, readers);
  assert.deepEqual([fromHome.client, fromHome.home, fromHome.branch], ["Contoso Retail", false, ""]);
  assert.equal(describeProject(join(root, "gone"), readers).exists, false);
  mkdirSync(join(root, "plain"), { recursive: true });
  assert.deepEqual([describeProject(join(root, "plain"), readers).client, describeProject(join(root, "plain"), readers).contract], ["", ""], "a folder with no project file is described without a client");
  assert.equal(windowTitle(fromSource), "coop - Contoso Retail · analytics");
  assert.equal(windowTitle(describeProject(join(root, "plain"), readers)), "coop - plain");
  // The window's own description (OPT-3): no team word and no branch read, the rest the same.
  let teamReads = 0, branchReads = 0;
  const counted = { ...readers, team: (dir) => { teamReads += 1; return readers.team(dir); }, branch: (folder) => { branchReads += 1; return readers.branch(folder); } };
  const windowOwn = describeProject(analytics, counted, { team: false, branch: false });
  assert.deepEqual(windowOwn, { ...fromSource, branch: "", team: "" });
  assert.deepEqual([teamReads, branchReads], [0, 0], "the window never reads the team word or the branch through describeProject");
  assert.deepEqual(describeProject(analytics, counted), fromSource, "without the flags, as before");
  assert.equal(resolveAsset(join(ROOT, "desktop", "renderer"), "coop://app/picker.html").type, "text/html; charset=utf-8", "the question's page is served like the main one");
  const page = readFileSync(join(ROOT, "desktop", "renderer", "picker.html"), "utf8");
  assert.ok(page.includes("Where is this client's code?") && page.includes("Choose folder...") && !page.includes("openNextTime"), "one question, one button, no list and no checkbox");
  const preload = readFileSync(join(ROOT, "desktop", "preload.cjs"), "utf8");
  for (const name of ["switchProject", "pickerInfo", "pickerChoose", "pickerCancel", "pickerTheme"]) assert.ok(preload.includes(`${name}:`), `preload exposes ${name}`);
  for (const name of ["pickerList", "pickerOpen", "pickerBrowse", "pickerForget"]) assert.ok(!preload.includes(`${name}:`), `preload no longer exposes ${name}`);
  const menu = menuTemplate({ run() {}, setTheme() {}, theme: "auto", themes: THEMES, menuBar: true, toggleMenuBar() {}, openExternal() {}, about() {} });
  assert.ok(menu[0].submenu.some((item) => item.label === "Switch client...") && !menu[0].submenu.some((item) => item.label === "Switch project..."), "File > Switch client");
});

await check("sessions: Pi's folder naming, listing and the switch guard", () => {
  assert.equal(sessionFolderName("/tmp/x/work"), "--tmp-x-work--");
  assert.equal(sessionFolderName("C:\\Users\\a\\repo"), "--C--Users-a-repo--");
  const agent = join(temp, "agent");
  const cwd = join(temp, "repo");
  const folder = join(agent, "sessions", sessionFolderName(cwd));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "2026-10-02T00-00-00-000Z_abc.jsonl");
  writeFileSync(file, [
    { type: "session", id: "abc", cwd, timestamp: "2026-10-02T00:00:00.000Z" },
    { type: "message", message: { role: "user", content: [{ type: "text", text: "Tidy report.sql\nmore" }] } },
    { type: "session_info", name: "Desktop fixture" },
  ].map((e) => JSON.stringify(e)).join("\n"));
  writeFileSync(join(folder, "not-a-session.jsonl"), '{"type":"message"}\n');
  const env = { PI_CODING_AGENT_DIR: agent };
  const listed = listSessions(env, cwd);
  assert.equal(listed.length, 1);
  assert.deepEqual([listed[0].title, listed[0].name, listed[0].messages], ["Tidy report.sql", "Desktop fixture", 1]);
  // A long session: the name and later prompts sit past the first megabytes, and
  // the file grows between listings (auto-naming appends after a few turns).
  const long = join(folder, "2026-10-03T00-00-00-000Z_def.jsonl");
  const bulky = { type: "message", message: { role: "toolResult", content: [{ type: "text", text: "x".repeat(700 * 1024) }] } };
  const prompt = (text) => ({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
  writeFileSync(long, [{ type: "session", id: "def", cwd, timestamp: "2026-10-03T00:00:00.000Z" }, prompt("First ask"), bulky, bulky, prompt("Second ask")]
    .map((e) => JSON.stringify(e) + "\n").join(""));
  let summary = listSessions(env, cwd).find((s) => s.id === "def");
  assert.deepEqual([summary.title, summary.name, summary.messages], ["First ask", "", 2]);
  appendFileSync(long, [bulky, prompt("Third ask"), { type: "session_info", name: "Fiscal period label" }].map((e) => JSON.stringify(e) + "\n").join(""));
  summary = listSessions(env, cwd).find((s) => s.id === "def");
  assert.deepEqual([summary.title, summary.name, summary.messages], ["First ask", "Fiscal period label", 3]);
  assert.equal(listSessions(env, cwd).find((s) => s.id === "def").messages, 3, "a second listing does not count twice");
  rmSync(long);
  assert.ok(isSessionPath(env, file));
  const outside = join(temp, "outside.jsonl");
  writeFileSync(outside, "{}");
  assert.ok(!isSessionPath(env, outside));
  assert.ok(!isSessionPath(env, join(folder, "..", "..", "..", "outside.jsonl")));
  assert.ok(!isSessionPath(env, "relative.jsonl"));
  assert.ok(!isSessionPath({}, file));
  try {
    symlinkSync(outside, join(folder, "link.jsonl"));
    assert.ok(!isSessionPath(env, join(folder, "link.jsonl")));
  } catch (error) {
    if (error.code !== "EPERM") throw error; // Windows without symlink rights
  }
});

await check("git: the branch, a detached commit and a worktree", () => {
  const repo = join(temp, "git", "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(repo, "sub"), { recursive: true });
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/d1b/desktop\n");
  assert.equal(readBranch(join(repo, "sub")), "d1b/desktop");
  writeFileSync(join(repo, ".git", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
  assert.equal(readBranch(repo), "0123456");
  const tree = join(temp, "git", "tree");
  mkdirSync(join(temp, "git", "meta"), { recursive: true });
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(temp, "git", "meta", "HEAD"), "ref: refs/heads/feature\n");
  writeFileSync(join(tree, ".git"), "gitdir: ../meta\n");
  assert.equal(readBranch(tree), "feature");
});

await check("terminal: Open in terminal passes paths only through the environment", () => {
  const proc = consoleProcess({ coop: "C:\\Users\\O'Neil\\.coop\\coop-agent\\bin\\coop.ps1", cwd: "C:\\work\\a b", session: "C:\\Users\\O'Neil\\.coop\\agent\\sessions\\x.jsonl", env: { PATH: "p" }, systemRoot: "C:\\Windows" });
  assert.equal(proc.command, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  const outer = Buffer.from(proc.args[proc.args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
  const inner = Buffer.from(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(outer)[1], "base64").toString("utf16le");
  assert.ok(!outer.includes("O'Neil") && !inner.includes("O'Neil") && !inner.includes("a b"));
  assert.match(inner, /--session \$env:COOP_TERMINAL_SESSION/);
  assert.equal(proc.options.env.COOP_TERMINAL_CWD, "C:\\work\\a b");
  assert.equal(proc.options.shell, false);
  // A detached Windows PowerShell gets no console and exits 0 without running its command.
  assert.ok(!proc.options.detached);
  assert.throws(() => consoleProcess({ coop: "coop.ps1", cwd: "C:\\w", env: {}, systemRoot: "C:\\Windows" }));
  assert.throws(() => consoleProcess({ mode: "cmd", coop: "C:\\c.ps1", cwd: "C:\\w", env: {}, systemRoot: "C:\\Windows" }));
});

await check("pi-session: requests correlate by id, dialogs wait for an answer", async () => {
  const child = new EventEmitter();
  Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242 });
  const written = [];
  child.stdin.on("data", (chunk) => { for (const line of String(chunk).split("\n").filter(Boolean)) written.push(JSON.parse(line)); });
  let spawned;
  const pi = new PiSession({ command: "node", args: ["cli.js", "--mode", "rpc"], cwd: "/w", env: {}, platform: "linux", spawnImpl: (cmd, args, opts) => { spawned = { cmd, args, opts }; return child; } });
  pi.start();
  assert.equal(spawned.opts.shell, false);
  assert.equal(spawned.opts.detached, true);
  const events = [];
  pi.on("event", (e) => events.push(e));
  const pending = pi.request({ type: "get_state" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(written[0], { type: "get_state", id: "d1" });
  child.stdout.write(`${JSON.stringify({ type: "extension_ui_request", id: "q1", method: "confirm", title: "coop guardrails" })}\n`);
  child.stdout.write(`${JSON.stringify({ id: "d1", type: "response", command: "get_state", success: true, data: { ok: 1 } })}\n`);
  assert.deepEqual((await pending).data, { ok: 1 });
  assert.equal(pi.openDialogs().length, 1);
  assert.ok(pi.answer({ type: "extension_ui_response", id: "q1", confirmed: true }));
  assert.ok(!pi.answer({ type: "extension_ui_response", id: "q1", confirmed: true }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(written[1], { type: "extension_ui_response", id: "q1", confirmed: true });
  assert.deepEqual(events.map((e) => e.type), ["extension_ui_request"]);
  const orphan = pi.request({ type: "get_tree" });
  child.emit("exit", 1, null);
  await assert.rejects(orphan, /Pi exited/);
  await assert.rejects(pi.request({ type: "get_state" }), /not running/);
});

await check("pi-session: killTree ends the whole tree (taskkill /T on Windows)", () => {
  const calls = [];
  killTree(123, "win32", { execFileImpl: (file, args) => calls.push([file, args]), systemRoot: "C:\\Windows" });
  assert.deepEqual(calls, [["C:\\Windows\\System32\\taskkill.exe", ["/PID", "123", "/T", "/F"]]]);
  killTree(0, "win32", { execFileImpl: (file, args) => calls.push([file, args]), systemRoot: "C:\\Windows" });
  const killed = [];
  killTree(5, "win32", { execFileImpl: (file, args) => calls.push([file, args]), systemRoot: "Windows", killImpl: (pid) => killed.push(pid) });
  // "" stands for an unset SystemRoot: `undefined` would take the default, the host's own.
  killTree(6, "win32", { execFileImpl: (file, args) => calls.push([file, args]), systemRoot: "", killImpl: () => { throw new Error("gone"); } });
  assert.equal(calls.length, 1, "no SystemRoot, no taskkill");
  assert.deepEqual(killed, [5], "the process itself is still ended (child.kill())");
});

await check("attachments: the renderer attaches only picked paths or dropped File objects, never a path of its own", () => {
  const main = readFileSync(join(ROOT, "desktop", "main.mjs"), "utf8");
  const preload = readFileSync(join(ROOT, "desktop", "preload.cjs"), "utf8");
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  assert.match(main, /handle\("coop:attach-file", async \(state, path\) => \{\s*const file = String\(path \|\| ""\);\s*if \(!state\.pickedPaths \|\| !state\.pickedPaths\.has\(file\)\) return \{ success: false/, "a path not from the picker is refused");
  assert.match(main, /for \(const path of picked\) state\.pickedPaths\.add\(path\);/, "the picker's paths are remembered per window");
  assert.match(main, /if \(command\.type === "prompt" && state\.pickedPaths\) state\.pickedPaths\.clear\(\);/, "cleared when the prompt goes");
  assert.match(preload, /path = webUtils\.getPathForFile\(file\);[\s\S]{0,200}ipcRenderer\.invoke\("coop:attach-dropped", path\)/, "a dropped File's path is resolved in the preload");
  assert.equal(/ipcRenderer\.invoke\("coop:attach-dropped", (?!path\))/.test(preload), false, "attach-dropped takes only the preload's own path");
  assert.equal(app.includes("coop:attach"), false, "the renderer has no channel of its own");
  assert.match(app, /coop\.attachFile\(typeof entry === "string" \? entry : entry\.file\)/, "dropped files go by their File object");
});

await check("pi-session: on Windows, what a dead Pi left is found by its id and start time", async () => {
  let call;
  await endLeftovers(4242, "win32", 1_790_000_000_000, { execFileImpl: (file, args, options, done) => { call = { file, args, options }; done(null); }, systemRoot: "C:\\Windows", env: { PATH: "p" } });
  assert.equal(call.file, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.deepEqual(call.options.env, { PATH: "p", COOP_PI_PID: "4242", COOP_PI_STARTED: "1790000000000" });
  const script = Buffer.from(call.args[call.args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
  assert.ok(!script.includes("4242") && /ParentProcessId/.test(script) && /CreationDate/.test(script) && /Stop-Process/.test(script));
  call = undefined;
  await endLeftovers(4242, "win32", 0, { execFileImpl: () => { call = 1; }, systemRoot: "C:\\Windows" });
  assert.equal(call, undefined, "no start time, no cleanup");
});

// --- Runtime pin ---------------------------------------------------------------

await check("runtime: config/desktop-lock.json matches the manifest's Electron and pdf.js pins", () => {
  const lock = JSON.parse(readFileSync(join(ROOT, "config", "desktop-lock.json"), "utf8"));
  assert.match(MANIFEST.desktop.electron, /^\d+\.\d+\.\d+$/);
  assert.match(MANIFEST.desktop.pdfjs, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(runtimePackageJson(MANIFEST).dependencies, { electron: MANIFEST.desktop.electron, "pdfjs-dist": MANIFEST.desktop.pdfjs });
  assert.deepEqual(lockProblems(MANIFEST, lock), []);
  const drifted = { ...MANIFEST, desktop: { electron: "1.0.0", pdfjs: MANIFEST.desktop.pdfjs } };
  assert.equal(lockProblems(drifted, lock).length, 2);
  assert.match(lockProblems({ ...MANIFEST, desktop: { electron: MANIFEST.desktop.electron, pdfjs: "1.0.0" } }, lock).join("\n"), /node_modules\/pdfjs-dist is 6\.\d+\.\d+, the manifest pins 1\.0\.0/);
  assert.throws(() => runtimePackageJson({ ...MANIFEST, desktop: { electron: "44.0.0" } }), /no desktop\.pdfjs/);
  // pdf.js's canvas is optional in the lock (rendering only) and never installed: --omit=optional.
  assert.equal(lock.packages["node_modules/@napi-rs/canvas"].optional, true);
  assert.match(readFileSync(join(ROOT, "lib", "common.ps1"), "utf8"), /npm ci --ignore-scripts --omit=optional/);
  const tampered = structuredClone(lock);
  tampered.packages["node_modules/electron"].resolved = "https://example.com/electron.tgz";
  assert.match(lockProblems(MANIFEST, tampered).join("\n"), /registry\.npmjs\.org/);
});

await check("activity: one line for a run of tool calls, the live step while one runs", () => {
  const tools = new Map([
    ["t1", { name: "read", args: { path: "sql/vSales.sql" }, status: "done" }],
    ["t2", { name: "bash", args: { command: "git status\n" }, status: "done" }],
    ["t3", { name: "edit", args: { path: "C:\\work\\report.sql" }, status: "error" }],
    ["t4", { name: "data_doc", args: {}, status: "running" }],
  ]);
  const block = (id, name) => ({ type: "tool", toolCallId: id, name });
  assert.equal(activitySummary([block("t1", "read")], tools), "Read vSales.sql");
  assert.equal(activitySummary([{ type: "thinking", text: "hmm" }, block("t1", "read"), block("t2", "bash"), block("t3", "edit")], tools), "Read vSales.sql, ran git status, edited report.sql (1 step failed)");
  assert.equal(activitySummary([block("t1", "read"), block("t1", "read"), block("t2", "bash"), block("t2", "bash"), block("t2", "bash")], tools), "Read 2 files, ran 3 commands");
  assert.equal(activitySummary([{ type: "thinking", text: "hmm" }], tools), "Thought it through");
  assert.equal(activitySummary([{ type: "tool", toolCallId: "", name: "grep" }, { type: "tool", toolCallId: "", name: "ls" }], tools), "Searched 2 times");
  assert.equal(activitySummary([block("t4", "data_doc")], tools, { live: true }), "Using data_doc...");
  assert.equal(activitySummary([block("t1", "read"), { type: "thinking", text: "" }], tools, { live: true }), "Thinking...");
  assert.equal(activitySummary([block("t4", "data_doc")], tools, { live: false }), "Used data_doc");
  // coop's own bookkeeping reads as what it did, once however often it ran.
  const plainSteps = [{ type: "tool", toolCallId: "", name: "todo" }, { type: "tool", toolCallId: "", name: "todo" }, { type: "tool", toolCallId: "", name: "ask_user_question" }];
  assert.equal(activitySummary(plainSteps, tools), "Updated the todo list, asked you a question");
  assert.equal(activitySummary([block("t1", "read"), block("t4", "data_doc"), plainSteps[0]], tools), "Read vSales.sql, used data_doc, updated the todo list");
  assert.equal(activitySummary([plainSteps[0]], tools, { live: true }), "Updating the todo list...");
  assert.equal(activitySummary([plainSteps[2]], tools, { live: true }), "Asking you a question...");
  assert.equal(activitySummary([plainSteps[2]], tools, { live: true, waiting: true }), "Waiting for your answer...");
  assert.equal(activitySummary([{ type: "tool", toolCallId: "x", name: "bash" }], new Map([["x", { status: "running", args: { command: "pwsh -File build.ps1" } }]]), { live: true }), "Running pwsh -File build.ps1...");
  // A step the guardrails stopped never ran, and a step behind an open card has not started.
  const blockedTools = new Map([
    ["b1", { name: "bash", args: { command: "rm -rf data-docs-site" }, status: "error", result: { text: "coop guardrails: blocked the rm -rf command (you declined). Propose a safer approach." } }],
    ["b2", { name: "edit", args: { path: "sql/vSales.sql" }, status: "done" }],
    ["b3", { name: "bash", args: { command: "false" }, status: "error", result: { text: "exit 1" } }],
    ["b4", { name: "bash", args: { command: "rm -rf out" }, status: "running" }],
  ]);
  assert.equal(activitySummary([block("b1", "bash"), block("b2", "edit")], blockedTools), "Blocked rm -rf data-docs-site, edited vSales.sql");
  assert.equal(activitySummary([block("b1", "bash"), block("b1", "bash")], blockedTools), "Blocked 2 steps");
  assert.equal(activitySummary([block("b3", "bash")], blockedTools), "Ran false (1 step failed)", "a command that ran and failed still ran");
  assert.equal(activitySummary([block("b4", "bash")], blockedTools, { live: true, waiting: true }), "Waiting for your answer...");
  assert.equal(activitySummary([block("b4", "bash")], blockedTools, { live: true }), "Running rm -rf out...");
});

await check("turns: consecutive assistant messages are one turn, anything else breaks it", () => {
  const items = [
    { id: "u1", kind: "user" }, { id: "a1", kind: "assistant" }, { id: "a2", kind: "assistant" }, { id: "a3", kind: "assistant" },
    { id: "u2", kind: "user" }, { id: "a4", kind: "assistant" }, { id: "b1", kind: "bash" }, { id: "a5", kind: "assistant" },
  ];
  const ids = (list) => list.map((item) => item.id);
  assert.deepEqual(ids(turnOf(items, "a2")), ["a1", "a2", "a3"]);
  assert.deepEqual(ids(turnOf(items, "a1")), ["a1", "a2", "a3"]);
  assert.deepEqual(ids(turnOf(items, "a3")), ["a1", "a2", "a3"]);
  assert.deepEqual(ids(turnOf(items, "a4")), ["a4"]);
  assert.deepEqual(ids(turnOf(items, "u2")), ["u2"]);
  assert.deepEqual(ids(turnOf(items, "nope")), []);
  assert.deepEqual(turns(items).map(ids), [["u1"], ["a1", "a2", "a3"], ["u2"], ["a4"], ["b1"], ["a5"]]);
  // The recorded session: every turn is one or more assistant items and nothing else.
  const tl = createTimeline();
  for (const line of out((m) => typeof m.type === "string")) applyEvent(tl, line);
  for (const turn of turns(tl.items).filter((t) => t[0].kind === "assistant")) assert.ok(turn.every((item) => item.kind === "assistant") && turnOf(tl.items, turn[0].id).length === turn.length);
});

// --- The todo panel (desktop/renderer/todos.mjs) -------------------------------
// rpiv-todo draws its panel as a TUI component, which Pi's RPC mode drops (the
// recording carries only its setWidget removal), so the window rebuilds the
// panel from the `todo` tool results, live and on load.
await check("todos: the recording carries the todo tool's results, not a widget, and the live events build the panel", () => {
  const widgets = out((m) => m.type === "extension_ui_request" && m.method === "setWidget" && m.widgetKey === "rpiv-todos");
  assert.ok(widgets.every((m) => m.widgetLines === undefined), "RPC now forwards rpiv-todo's panel: render it from setWidget instead");
  const state = createTodos();
  const lines = [];
  for (const { dir, msg } of FIXTURE) {
    if (dir !== "out") continue;
    if (msg.type === "agent_start") startTurn(state);
    if (msg.type === "tool_execution_end" && msg.toolName === "todo" && applyTodoResult(state, msg.result)) lines.push(todoLines(state));
  }
  assert.deepEqual(lines, [
    ["● Todos (0/1)", "└─ ○ Format report.sql"],
    ["○ Todos (1/1)", "└─ ✓ Format report.sql"],
  ]);
  // The completed row leaves the panel when the next turn starts.
  startTurn(state);
  assert.deepEqual(todoLines(state), []);
});

await check("todos: a saved conversation (get_messages) loads the list; after a compaction the same session keeps it", () => {
  const [before, after] = response("get_messages");
  const loaded = todosFromMessages(before.data.messages);
  assert.equal(loaded.found, true);
  assert.deepEqual(loaded.tasks.map((t) => [t.id, t.status]), [[1, "completed"]]);
  assert.deepEqual(todoLines(loaded), [], "rows completed in an earlier turn stay out of the way on a resume");
  const compacted = todosFromMessages(after.data.messages);
  assert.equal(compacted.found, false);
  assert.deepEqual(compacted.tasks, []);
  assert.deepEqual(todosFromMessages(undefined).tasks, []);
});

await check("Tokyo Send keeps one trailing decorative plane and names mid-task delivery", () => {
  const previous = globalThis.document;
  globalThis.document = { createElementNS: (_, tag) => new FakeElement(tag) };
  try {
    const button = new FakeElement("button");
    for (const busy of [false, true, false]) {
      renderTokyoSend(button, busy);
      assert.equal(button.textContent, "Send");
      assert.equal(button.childNodes.length, 2);
      assert.equal(button.childNodes[0].textContent, "Send");
      const plane = button.childNodes[1];
      assert.ok(plane.matches("svg.icon-plane"));
      assert.equal(plane.getAttribute("aria-hidden"), "true");
      assert.equal(button.title, busy ? "Send now, while coop works (Enter)" : "Send (Enter)");
      assert.equal(button.getAttribute("aria-label"), button.title);
    }
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

await check("Tokyo at rest names the next available task without the active phrase", () => {
  const state = createTodos();
  applyTodoResult(state, { details: { nextId: 5, tasks: [
    { id: 1, status: "deleted", subject: "Old step" },
    { id: 2, status: "pending", subject: "Publish results", blockedBy: [3] },
    { id: 3, status: "pending", subject: " Compare row counts\nwith yesterday " },
    { id: 4, status: "in_progress", subject: "Check the input", activeForm: "checking the input" },
  ] } });
  assert.equal(restingTask(state), "Compare row counts with yesterday");
  assert.equal(todoChecklist(state).rows.length, 3);
});

await check("Tokyo strips terminal text before choosing a task caption or naming a dependency", () => {
  const state = createTodos();
  const codes = "\x1b[31m\x1b[0m";
  state.tasks = [{ id: 1, status: "in_progress", subject: codes, activeForm: codes }];
  assert.equal(workingTask(state, true), "Working");
  assert.equal(restingTask(state), "");
  assert.equal(todoChecklist(state).next, "");
  state.tasks[0].subject = "\x1b]0;title\x07Read\tfiles";
  state.tasks.push({ id: 2, status: "pending", subject: "Check files", blockedBy: [1] });
  assert.equal(workingTask(state, true), "Read files");
  assert.equal(todoChecklist(state).current, "Read files");
  assert.deepEqual(todoChecklist(state).rows[1].after, ["Read files"]);
  state.tasks[0].activeForm = "\x1b[32mreading files\x1b[0m";
  assert.equal(workingTask(state, true), "Reading files");
});

await check("Tokyo uses the active phrase while working and the subject when paused", () => {
  const state = createTodos();
  state.tasks = [{ id: 1, status: "in_progress", subject: "Run the refresh", activeForm: "running the refresh" }];
  assert.equal(workingTask(state, true), "Running the refresh");
  assert.equal(restingTask(state), "Run the refresh");
});

await check("Tokyo counts completed rows once and retires them on the next turn", () => {
  const state = createTodos();
  state.tasks = Array.from({ length: 4 }, (_, id) => ({ id, status: "completed", subject: `Step ${id}` }));
  assert.equal(workingTask(state, true), "Finishing up");
  assert.equal(restingTask(state), "All 4 done");
  state.tasks = state.tasks.slice(0, 1);
  assert.equal(restingTask(state), "1 task done");
  startTurn(state);
  assert.equal(restingTask(state), "");
});

await check("Tokyo has no resting caption for an empty or cleared list", () => {
  const state = createTodos();
  assert.equal(workingTask(state, true), "Working");
  assert.equal(restingTask(state), "");
  state.tasks = [{ id: 1, status: "pending", subject: "Old step" }];
  applyTodoResult(state, { details: { nextId: 1, tasks: [] } });
  assert.equal(restingTask(state), "");
});

await check("Tokyo counts concurrent work only while busy", () => {
  const state = createTodos();
  state.tasks = [
    { id: 1, status: "in_progress", subject: "Check files", activeForm: "checking files" },
    { id: 2, status: "in_progress", subject: "Check rows" },
  ];
  assert.equal(workingTask(state, true), "Checking files +1");
  assert.equal(restingTask(state), "Check files");
});

await check("todos: look up the branch only when a script or compaction can hide the last result", () => {
  const direct = { role: "toolResult", toolName: "todo", details: { tasks: [], nextId: 1 } };
  const script = { role: "toolResult", toolName: "codemode", details: { calls: [{ name: "todo", status: "ok" }] } };
  const summary = { role: "compactionSummary" };
  assert.equal(needsTodoTree([direct, script]), true);
  assert.equal(needsTodoTree([summary]), true);
  assert.equal(needsTodoTree([summary, script, direct]), false);
  assert.equal(needsTodoTree([{ ...script, details: { calls: [{ name: "read" }] } }]), false);
  assert.equal(needsTodoTree(undefined), false);
});

await check("todos: replay only valid 2.16 snapshots on the path to the current leaf", () => {
  const saved = (id, tasks, children = []) => ({
    entry: { id, type: "custom", customType: "rpiv-todo-state", data: { tasks, nextId: tasks.length + 1 } }, children,
  });
  const task = { id: 1, subject: "Review", status: "pending" };
  const active = { ...task, status: "in_progress", activeForm: "checking" };
  const tree = [saved("first", [task], [
    saved("script", [active], [saved("bad", ["truncated"], [saved("clear", [])])]),
    saved("other", [{ ...task, subject: "Other branch" }]),
  ])];
  assert.deepEqual(todosFromTree({ tree, leafId: "first" }).tasks, [task]);
  assert.deepEqual(todosFromTree({ tree, leafId: "bad" }).tasks, [active]);
  const cleared = todosFromTree({ tree, leafId: "clear" });
  assert.equal(cleared.found, true);
  assert.deepEqual(cleared.tasks, []);
  assert.equal(todosFromTree({ tree, leafId: "missing" }), undefined);
  assert.equal(todosFromTree({ tree: [{ entry: { id: "old", type: "message" } }], leafId: "old" }), undefined);
  const done = saved("done", [{ ...task, status: "completed" }]);
  assert.deepEqual(todoLines(todosFromTree({ tree: [done], leafId: "done" })), []);
});

await check("todos: a 2.16 batch builds the same panel live and on resume, without a duplicate from the session entry", () => {
  const tasks = [
    { id: 1, subject: "Batch A", status: "pending", activeForm: "doing A" },
    { id: 2, subject: "Batch B", status: "pending" },
  ];
  const params = { action: "create", tasks: [{ subject: "Batch A", activeForm: "doing A" }, { subject: "Batch B" }] };
  const details = { action: "create", params, tasks, nextId: 3 };
  const entry = { type: "custom", customType: "rpiv-todo-state", data: details };
  const { changed, status } = applyEvent(createTimeline(), { type: "entry_appended", entry });
  assert.deepEqual(changed, []);
  assert.equal(status, false);
  assert.equal(todosFromMessages([entry]).found, false);

  const state = createTodos();
  assert.equal(applyTodoResult(state, { details }), true);
  assert.deepEqual(todoLines(state), ["● Todos (0/2)", "├─ ○ Batch A", "└─ ○ Batch B"]);
  const loaded = todosFromMessages([{ role: "toolResult", toolName: "todo", details }]);
  assert.deepEqual(loaded, state);
  assert.deepEqual(loaded.tasks, tasks);
});

await check("todos: the panel's lines follow the terminal overlay (glyphs, activeForm, dependencies, ids, budget, collapse)", () => {
  const state = createTodos();
  const task = (id, status, extra = {}) => ({ id, subject: `Task ${id}`, status, ...extra });
  applyTodoResult(state, { details: { nextId: 4, tasks: [task(1, "completed"), task(2, "in_progress", { activeForm: "doing two" }), task(3, "pending")] } });
  assert.deepEqual(todoLines(state), ["● Todos (1/3)", "├─ ✓ Task 1", "├─ ◐ Task 2 (doing two)", "└─ ○ Task 3"]);
  // The working caption follows the same snapshots even without a busy-state change.
  assert.equal(workingTask(state, true), "Doing two");
  assert.equal(workingTask(state, false), "", "a settled turn has no task caption");
  assert.equal(workingTask(createTodos(), true), "Working");
  assert.equal(todoChecklist(state).done, 1);
  assert.equal(todoChecklist(state).current, "Task 2");
  // Folded, the panel keeps the task being worked on in sight.
  assert.deepEqual(todoLines(state, { collapsed: true }), ["● Todos (1/3)", "└─ ◐ Task 2 (doing two)"]);
  applyTodoResult(state, { details: { nextId: 4, tasks: [task(1, "completed"), task(2, "pending"), task(3, "pending")] } });
  assert.equal(workingTask(state, true), "Working", "do not guess the next pending task");
  assert.deepEqual(todoLines(state, { collapsed: true }), ["● Todos (1/3)", "└─ ○ Task 2"], "nothing in progress: the next one waiting");
  applyTodoResult(state, { details: { nextId: 4, tasks: [task(1, "in_progress"), task(2, "in_progress"), task(3, "pending")] } });
  assert.equal(workingTask(state, true), "Task 1 +1");
  assert.deepEqual(todoLines(state, { collapsed: true }), ["● Todos (0/3)", "├─ ◐ Task 1", "└─ ◐ Task 2"]);
  applyTodoResult(state, { details: { nextId: 4, tasks: [task(1, "completed"), task(2, "completed")] } });
  assert.equal(workingTask(state, true), "Finishing up");
  assert.deepEqual(todoLines(state, { collapsed: true }), ["○ Todos (2/2)", `└─ collapsed, ${COLLAPSE_KEY} expands`]);
  // Ids show only when a dependency points at them; deleted tasks never show.
  applyTodoResult(state, { details: { nextId: 5, tasks: [task(1, "deleted"), task(2, "in_progress"), task(3, "pending", { blockedBy: [2] }), task(4, "pending")] } });
  assert.deepEqual(todoLines(state), ["● Todos (0/3)", "├─ ◐ #2 Task 2", "├─ ○ #3 Task 3 ⛓ #2", "└─ ○ #4 Task 4"]);
  const list = todoChecklist(state);
  assert.deepEqual(list.rows.map((r) => r.after), [[], ["Task 2"], []]);
  assert.equal(list.current, "Task 2");
  assert.equal(workingTask(state, true), "Task 2", "use the subject without an active form");
  assert.equal(todoChecklist(createTodos()), null);
  // A result without the snapshot changes nothing; a `clear` resets the hidden set.
  assert.equal(applyTodoResult(state, { details: { error: "nope" } }), false);
  assert.equal(applyTodoResult(state, undefined), false);
  assert.equal(todoLines(state).length, 4);
  // Budget: completed rows drop first, then the tail of the unfinished ones.
  const many = Array.from({ length: 15 }, (_, i) => task(i + 1, i < 5 ? "completed" : "pending"));
  applyTodoResult(state, { details: { nextId: 16, tasks: many } });
  assert.equal(todoChecklist(state).rows.length, 15, "the scrollable checklist keeps every row");
  const full = todoLines(state);
  assert.equal(full.length, MAX_ROWS);
  assert.equal(full[0], "○ Todos (5/15)".replace("○", "●"));
  // Eleven body rows, one of them the summary: the ten unfinished rows fill it and every completed row drops.
  assert.equal(full[full.length - 1], "└─ +5 more (5 completed)");
  assert.equal(todoLines(state, { rows: Infinity }).length, 16);
  const unfinished = Array.from({ length: 15 }, (_, i) => task(i + 1, "pending"));
  applyTodoResult(state, { details: { nextId: 16, tasks: unfinished } });
  assert.equal(todoLines(state)[MAX_ROWS - 1], "└─ +5 more (5 pending)");
  assert.equal(COLLAPSE_KEY, "Alt+T");
  assert.match(PARITY, /Alt\+T collapses/);
});

await check("todos: the panel's heading is a keyboard button that folds it, like the phone's panel", () => {
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  const css = readFileSync(join(ROOT, "desktop", "renderer", "styles", "app.css"), "utf8");
  const panel = app.slice(app.indexOf("function todoPanel("), app.indexOf("function showBanner("));
  assert.match(panel, /el\("button", \{ type: "button", class: "todos-head", "aria-expanded"/, "the heading is a real button with aria-expanded");
  assert.match(panel, /"aria-controls": "todosBody"/);
  assert.match(panel, /app\.widgetsCollapsed = !app\.widgetsCollapsed; renderWidgets\(\)/, "a click folds it as Alt+T does");
  assert.match(app, /matches\("\.todos-head"\)/, "a redraw keeps the keyboard on the heading");
  assert.match(css, /\.todos-head:focus-visible \{ outline:/);
  assert.match(css, /\.todos-head\[aria-expanded="false"\] \.todos-fold::before/);
  assert.match(PARITY, /heading is a button \(click, Enter or Space\)/);
});

await check("widgets: Alt+T collapses a widget to its heading and a count; a one-line widget stays as it is", () => {
  const panel = { lines: ["● Todos (0/1)", "└─ ○ Format report.sql", ""] };
  assert.deepEqual(widgetView(panel, false), panel.lines);
  assert.deepEqual(widgetView(panel, true), ["● Todos (0/1)", "  … 1 more line (Alt+T expands)"]);
  assert.deepEqual(widgetView({ lines: ["heading", "a", "b", "c"] }, true)[1], "  … 3 more lines (Alt+T expands)");
  assert.deepEqual(widgetView({ lines: ["only a heading"] }, true), ["only a heading"]);
  assert.deepEqual(widgetView({ lines: ["heading", "", " "] }, true), ["heading"]);
  assert.deepEqual(widgetView({}, true), []);
});

// --- Terminal parity (desktop/PARITY.md) -------------------------------------------

function paritySection(heading) {
  const start = PARITY.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `PARITY.md has no "## ${heading}" section`);
  const end = PARITY.indexOf("\n## ", start + 4);
  const rows = new Map();
  for (const line of PARITY.slice(start, end < 0 ? undefined : end).split("\n")) {
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    const key = /^`([^`]+)`$/.exec(cells[0] || "");
    if (key) rows.set(key[1], cells.slice(1));
  }
  return rows;
}
const MAPPINGS = new Set(["rpc", "window", "Pi", "terminal", "native"]);

await check("parity: every Pi built-in command is a window built-in or terminal-only, and each built-in has a row", () => {
  const rows = paritySection("Pi built-in commands");
  assert.equal(SURFACE.pi, MANIFEST.pi.version, "record the surface with the pinned Pi");
  const piCommands = new Set(SURFACE.slashCommands);
  // Pi's built-in MCP extension is off in every coop session (`--no-mcp`, and `-builtin:mcp` in the
  // settings coop sync writes), so its /mcp (Pi 1.5.2) never exists there: the /mcp the window sends
  // to Pi as typed is pi-mcp-adapter's, recorded as an extension command (PARITY.md, the /mcp-auth row).
  // A Pi command an extension serves under the same name is that extension's, never a built-in.
  const [recorded] = response("get_commands");
  const extensionCommandNames = new Set(recorded.data.commands.filter((c) => c.source === "extension").map((c) => c.name));
  // The one obligation a Pi upgrade creates: decide, in commands.mjs, whether the window runs the new command or opens the terminal for it.
  for (const name of piCommands) if (!extensionCommandNames.has(name)) assert.ok(BUILTINS.some((c) => c.name === name) || Object.hasOwn(TERMINAL_ONLY, name), `Pi ${SURFACE.pi}'s /${name} is neither in BUILTINS nor in TERMINAL_ONLY (desktop/renderer/commands.mjs)`);
  for (const command of BUILTINS) {
    assert.ok(piCommands.has(command.name), `/${command.name} is not a Pi ${SURFACE.pi} command`);
    const row = rows.get(`/${command.name}`);
    assert.ok(row, `PARITY.md has no row for /${command.name}`);
    assert.equal(row[0] === "terminal", command.action === "terminal", `/${command.name}: PARITY says ${row[0]}, the window does ${command.action}`);
    assert.ok(row[1].length > 5);
  }
  assert.equal(rows.size, BUILTINS.length, "PARITY.md lists a built-in the window does not have");
});

await check("parity: the window's shortcuts each stand for a Pi keybinding action and have a row", () => {
  const rows = paritySection("Keyboard shortcuts");
  const actions = new Set(SURFACE.keybindings);
  for (const [id, key] of Object.entries(KEYS)) {
    assert.ok(actions.has(id), `KEYS.${id} is not a Pi ${SURFACE.pi} keybinding action`);
    assert.ok(key.keys && !["native", "terminal"].includes(key.keys), `KEYS.${id} has no window key`);
    const row = rows.get(id);
    assert.ok(row, `PARITY.md has no row for ${id}`);
    assert.ok(["rpc", "window"].includes(row[0]), `${id}: a window key maps to rpc or window, not ${row[0]}`);
  }
  assert.equal(rows.size, Object.keys(KEYS).length, "PARITY.md lists a shortcut the window does not have");
});

await check("parity: extension commands go to Pi as typed; only TERMINAL_ONLY opens the terminal, with a row each", () => {
  const rows = paritySection("Extension commands");
  const [commands] = response("get_commands");
  const sources = new Set(commands.data.commands.map((c) => c.source));
  // Prompt templates and skills are covered by the category rule; any other source needs one.
  for (const source of sources) assert.ok(["extension", "prompt", "skill"].includes(source), `new command source ${source}: add a PARITY.md rule`);
  assert.match(PARITY, /## Prompt templates and skills/);
  const extensionCommands = commands.data.commands.filter((c) => c.source === "extension").map((c) => c.name);
  assert.ok(extensionCommands.length >= 30);
  for (const name of extensionCommands) assert.ok(!BUILTINS.some((c) => c.name === name), `/${name} is shadowed by a window built-in`);
  const known = new Set([...extensionCommands, ...SURFACE.slashCommands]);
  for (const name of Object.keys(TERMINAL_ONLY)) {
    assert.ok(known.has(name), `TERMINAL_ONLY /${name} is neither a recorded extension command nor a Pi command`);
    const row = rows.get(`/${name}`);
    assert.ok(row, `PARITY.md has no row for the terminal-only /${name}`);
    assert.equal(row[1], "terminal", `/${name}`);
  }
  assert.equal(rows.size, Object.keys(TERMINAL_ONLY).length, "PARITY.md lists a terminal-only command the window does not have");
  // The window never sends a terminal-only command to Pi, and lists it in completion even when Pi did not return it.
  assert.equal(parseInput("/llama").command.action, "terminal");
  assert.ok(completions("/", [], { limit: 500 }).some((c) => c.name === "llama" && c.source === "terminal"));
});

await check("parity: every extension UI request has a row", () => {
  const rows = paritySection("Extension UI");
  for (const method of UI_METHODS) assert.ok(rows.has(method), method);
  for (const [name, row] of rows) assert.ok(MAPPINGS.has(row[0]), `${name}: ${row[0]}`);
});

await check("parity: the recorded launch adds nothing to coop's arguments", () => {
  // The recorder ran Pi with `coop launch-spec --json` plus --mode rpc only.
  assert.ok(!/"--approve"|"-a"/.test(readFileSync(join(ROOT, "desktop", "lib", "spec.mjs"), "utf8")));
  assert.match(PARITY, /never `--approve`/);
});

await check("effective launch reserves inherited session arguments and rejects duplicate workers", async () => {
  const source = readFileSync(join(ROOT, "desktop/main.mjs"), "utf8");
  class Worker extends EventEmitter {
    constructor(options) { super(); this.options = options; this.exited = false; }
    start() { if (this.options.cwd === "/fail") throw new Error("spawn refused"); }
  }
  const arbiter = new SessionArbiter();
  let raised = 0;
  const windows = new Map();
  const context = { windows, sessionOwner: async (state, path) => ownerOf(arbiter.states, state, path), PiSession: Worker, piArgv, piEnv: () => ({}), desktopSessionPath, process,
    sessionArbiter: arbiter, ownerOf, runningPis: new Set(), send() {}, raise() { raised++; } };
  runInNewContext(source.slice(source.indexOf("function startPi("), source.indexOf("// A finished turn")), context);
  const spec = { node: "/node", entry: "/pi", cwd: "/synthetic", args: ["--session", "/saved.jsonl"] };
  let counter = 0;
  const make = (launch = spec) => { const state = { contents: { id: ++counter }, spec: launch, sessionFile: "", hub: { attach() {} } }; windows.set(counter, state); return state; };
  const a = make(); const b = make();
  await Promise.all([context.startPi(a), context.startPi(b)]);
  assert.equal(a.sessionFile, resolve("/saved.jsonl")); assert.equal(a.sessionPending, true);
  assert.equal(b.pi, undefined); assert.equal(raised, 1);
  a.pi.exited = true; a.pi.emit("exit", {});
  assert.equal(arbiter.states.has(a), false);
  await context.startPi(b); assert.ok(b.pi);
  const failed = make({ ...spec, cwd: "/fail", args: ["--session=/failed.jsonl"] });
  await context.startPi(failed); assert.equal(arbiter.states.has(failed), false);
  assert.equal(ownerOf(arbiter.states, null, resolve("/failed.jsonl")), null);
  const fresh = freshSessionSpec({ ...spec, args: ["--model", "test", "--session=/saved.jsonl", "-c", "--resume", "--session", "/saved2.jsonl", "--session-id", "abc"] });
  assert.deepEqual(fresh.args, ["--model", "test"]);
  assert.equal(launchSessionPath([...piArgv(fresh).args, "--session", "/override.jsonl"]), "/override.jsonl");
  assert.equal(desktopSessionPath(["--session", "./saved.jsonl"], "/synthetic"), resolve("/synthetic", "saved.jsonl"));
  for (const selector of [["-c"], ["--resume"], ["--session-id", "abc"], ["--session", "abc"]]) {
    const unsupported = make({ ...spec, args: selector });
    await context.startPi(unsupported); assert.equal(unsupported.pi, undefined);
    assert.throws(() => desktopSessionPath(selector, "/synthetic"), /desktop Sessions/);
  }
});

await check("actual initial launch waits behind a pending switch and never starts a second writer", async () => {
  const source = readFileSync(join(ROOT, "desktop/main.mjs"), "utf8");
  const arbiter = new SessionArbiter(), windows = new Map();
  let release, entered, starts = 0;
  const blocked = new Promise((r) => { release = r; }), switching = new Promise((r) => { entered = r; });
  const target = resolve("/synthetic", "saved.jsonl");
  const a = { contents: { id: 1 }, spec: { cwd: "/synthetic", env: {} }, sessionFile: "/synthetic/old.jsonl", hub: { renew() {} } };
  a.pi = { exited: false, request: async (command) => {
    if (command.type === "get_state") return { success: true, data: { sessionFile: a.sessionFile } };
    entered(); await blocked; return { success: true };
  } };
  const b = { contents: { id: 2 }, spec: { node: "/node", entry: "/pi", cwd: "/synthetic", env: {}, args: ["--session", target] }, sessionFile: "", hub: { attach() {} } };
  windows.set(1, a); windows.set(2, b); arbiter.add(a);
  class Worker extends EventEmitter { constructor() { super(); this.exited = false; } start() { starts++; } }
  const context = { windows, sessionArbiter: arbiter, ownerOf, process, isSessionPath: () => true, raise() {}, send() {},
    PiSession: Worker, piArgv, piEnv: () => ({}), desktopSessionPath, runningPis: new Set() };
  runInNewContext(source.slice(source.indexOf("async function currentSessionFile("), source.indexOf("function isDialog(")), context);
  runInNewContext(source.slice(source.indexOf("async function sessionOwner("), source.indexOf("/** Bring a tab")), context);
  runInNewContext(source.slice(source.indexOf("// A session change claims its target"), source.indexOf('handle("coop:switch-session"')), context);
  runInNewContext(source.slice(source.indexOf("function startPi("), source.indexOf("// A finished turn")), context);
  const transition = context.sessionCommand(a, { type: "switch_session", sessionPath: target }); await switching;
  const launch = context.startPi(b); assert.equal(starts, 0);
  release(); assert.equal((await transition).success, true); await launch;
  assert.equal(starts, 0); assert.equal(b.pi, undefined); assert.equal(ownerOf(arbiter.states, null, target), a);
});

await check("session ownership compares existing symlink aliases by real path", () => {
  const path = join(temp, "owner-target.jsonl");
  const alias = join(temp, "owner-alias.jsonl");
  writeFileSync(path, "synthetic"); symlinkSync(path, alias);
  assert.equal(sameSessionPath(path, alias), true);
});

await check("actual desktop handlers reject overlapping resumes, including pending tabs and phone", async () => {
  const source = readFileSync(join(ROOT, "desktop/main.mjs"), "utf8");
  const arbiter = new SessionArbiter();
  const handlers = new Map();
  const windows = new Map();
  let release;
  let barrier = new Promise((resolve) => { release = resolve; });
  let switches = 0;
  const renewals = [];
  const frame = { tabs: [] };
  const make = (id, file) => {
    const state = { contents: { id }, spec: { env: {} }, frame, sessionFile: file, hub: { renew(options) { renewals.push({ id, options }); } } };
    state.pi = { exited: false, request: async (command) => {
      if (command.type === "get_state") return { success: true, data: { sessionFile: state.sessionPending ? "" : state.sessionFile } };
      switches++; await barrier; return { success: true, data: {} };
    } };
    windows.set(id, state); arbiter.add(state); frame.tabs.push(state);
    return state;
  };
  const a = make(1, "/old-a"); const b = make(2, "/old-b");
  let nextId = 3;
  const context = { process, Promise, windows, sessionArbiter: arbiter, ownerOf,
    isSessionPath: () => true, raise() {}, piResult: (r) => r,
    handle: (name, fn) => handlers.set(name, fn),
    newTab: (_frame, path) => { const tab = make(nextId++, path); tab.sessionPending = true; return { success: true }; },
  };
  const section = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  runInNewContext(section("async function currentSessionFile", "function isDialog") +
    section("async function sessionOwner", "/** Bring a tab") +
    section('handle("coop:new-tab"', 'handle("coop:close-tab"') +
    section("// A session change claims its target", 'handle("coop:export"'), context);
  const first = handlers.get("coop:switch-session")(a, "/saved");
  // The phone host calls exactly this same sessionCommand entry point.
  const phone = context.sessionCommand(b, { type: "switch_session", sessionPath: "/saved" });
  await new Promise(setImmediate);
  assert.equal(switches, 1);
  release();
  const results = await Promise.all([first, phone]);
  assert.equal(results[0].success, true); assert.equal(results[1].openElsewhere, true);
  assert.equal(a.sessionFile, "/saved", "successful switch updates ownership before releasing the arbiter");
  assert.deepEqual(renewals.map((row) => row.id), [1]);
  a.pi.request = async () => ({ success: true, data: { sessionFile: "/stale-old" } });
  await context.currentSessionFile(a);
  assert.equal(a.sessionFile, "/saved", "a stale worker report cannot undo an explicit successful switch");
  const phoneRenew = await context.sessionCommand(b, { type: "new_session" }, undefined, { keepAccess: true });
  assert.equal(phoneRenew.success, true);
  assert.equal(renewals.at(-1).options.keepAccess, true);
  const starts = await Promise.all([handlers.get("coop:new-tab")(b, "/pending"), handlers.get("coop:new-tab")(b, "/pending")]);
  assert.equal(starts[0].success, true); assert.equal(starts[1].openElsewhere, true);
  assert.equal(frame.tabs.filter((tab) => tab.sessionFile === "/pending").length, 1);
  const callsBeforeRevocation = switches;
  await assert.rejects(context.sessionCommand(b, { type: "switch_session", sessionPath: "/revoked" }, () => { throw new Error("revoked while queued"); }), /revoked while queued/);
  assert.equal(switches, callsBeforeRevocation);
  a.pi.request = async () => { throw new Error("switch failed"); };
  await assert.rejects(handlers.get("coop:switch-session")(a, "/retry"), /switch failed/);
  b.pi.request = async (command) => command.type === "get_state" ? { success: true, data: { sessionFile: b.sessionFile } } : { success: true };
  assert.equal((await handlers.get("coop:switch-session")(b, "/retry")).success, true);
  const same = await handlers.get("coop:switch-session")(b, "/retry");
  assert.equal(same.success, true, "same-worker transitions remain valid");
  // Close while a lookup waits: queued transition must not touch the closed worker.
  windows.delete(b.contents.id);
  assert.equal((await handlers.get("coop:switch-session")(b, "/closed")).success, false);
});

await check("a session change waiting on a question never blocks another tab", async () => {
  const source = readFileSync(join(ROOT, "desktop/main.mjs"), "utf8");
  const arbiter = new SessionArbiter();
  const handlers = new Map();
  const windows = new Map();
  let answer;
  const question = new Promise((resolve) => { answer = resolve; });
  const make = (id, file, onChange) => {
    const state = { contents: { id }, spec: { env: {} }, sessionFile: file, hub: { renew() {}, incarnation: `i${id}` } };
    state.pi = { exited: false, request: async (command) => command.type === "get_state" ? { success: true, data: { sessionFile: state.sessionFile } } : onChange(command) };
    windows.set(id, state); arbiter.add(state);
    return state;
  };
  // Tab A's switch stops on an extension's question nobody has answered yet.
  const a = make(1, "/old-a", async () => { await question; return { success: true, data: {} }; });
  const b = make(2, "/old-b", async () => ({ success: true, data: {} }));
  const context = { process, Promise, windows, sessionArbiter: arbiter, ownerOf, isSessionPath: () => true, raise() {},
    piResult: (r) => r, handle: (name, fn) => handlers.set(name, fn), buildCommand: (input) => input,
    SESSION_CHANGES: new Set(["new_session", "switch_session", "fork", "clone"]), WAITS_ON_WORK: new Set() };
  const section = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  runInNewContext(section("async function currentSessionFile", "function isDialog") +
    section("async function sessionOwner", "/** Bring a tab") +
    section('handle("coop:command"', 'handle("coop:answer"') +
    section("// A session change claims its target", 'handle("coop:export"'), context);
  const waiting = handlers.get("coop:switch-session")(a, "/target");
  await new Promise(setImmediate);
  const settled = (p) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 200))]);
  assert.ok(await settled(handlers.get("coop:command")(b, { type: "get_state" })), "another tab's status read answers at once");
  const other = handlers.get("coop:switch-session")(b, "/elsewhere");
  assert.ok(await settled(other), "another tab's switch to a free session goes ahead");
  assert.equal((await other).success, true);
  const clash = await handlers.get("coop:switch-session")(b, "/target");
  assert.equal(clash.openElsewhere, true, "the waiting switch still owns its target");
  answer();
  assert.equal((await waiting).success, true);
  assert.equal(a.sessionFile, "/target"); assert.equal(a.claimFile, "");
});

await check("session transitions serialize before lookup and retain pending startup ownership", async () => {
  const arbiter = new SessionArbiter();
  const states = arbiter.states;
  const a = { pi: { exited: false }, sessionFile: "/old-a" };
  const b = { pi: { exited: false }, sessionFile: "/old-b" };
  arbiter.add(a); arbiter.add(b);
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let switches = 0;
  const resume = (state) => arbiter.run(async () => {
    if (ownerOf(states, state, "/saved")) return false;
    switches++;
    await wait;
    state.sessionFile = "/saved";
    return true;
  });
  const first = resume(a); const second = resume(b);
  await new Promise(setImmediate);
  assert.equal(switches, 1);
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, false]);
  // Pending startup owns its argument before Pi's first get_state response.
  const pending = { pi: null, sessionPending: true, sessionFile: "C:\\Saved\\One.jsonl" };
  arbiter.add(pending);
  assert.equal(ownerOf(states, b, "c:/saved/ONE.jsonl", "win32"), pending);
  // Shutdown continues to own the file until explicitly released.
  pending.pi = { exited: true };
  assert.equal(ownerOf(states, b, "c:/saved/one.jsonl", "win32"), pending);
  arbiter.remove(pending);
  assert.equal(ownerOf(states, b, "c:/saved/one.jsonl", "win32"), null);
  await assert.rejects(arbiter.run(() => { throw new Error("startup failed"); }), /startup failed/);
  assert.equal(await arbiter.run(() => "next request"), "next request");
});

rmSync(temp, { recursive: true, force: true });
console.log(`\n${passed} desktop tests passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
