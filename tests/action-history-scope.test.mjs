// Change history (CW2), the recording scope (Aaron, 2026-12-02: "just the file
// edits... the daily log, SQL files, and TMDL and Power BI reports"): run against
// the REAL coop-guardrails handlers (bundled) with real write, edit, shell and
// Warehouse SQL calls through tool_call and tool_result, a real git repository and
// the store (lib/action-history.mjs). By default only an edit whose real path is a
// .sql or .tmdl file, inside a *.Report or *.SemanticModel folder, or under
// docs/agent/logs/daily/ is recorded, plus every live SQL write; `history.paths`
// in ~/.coop/config is "all", a list of globs, or falls back to the default.
//   COOP_TEST_DIST=<bundled extensions> node --test tests/action-history-scope.test.mjs
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-cw2-scope-")));
const HOME = join(root, "home");
const AGENT = join(root, "agent");
Object.assign(process.env, { HOME, USERPROFILE: HOME, COOP_DIR: HOME, PI_CODING_AGENT_DIR: AGENT, COOP_ROOT: ROOT });
delete process.env.COOP_NO_GUARDRAILS;
delete process.env.COOP_MCP_CONFIG;
mkdirSync(join(HOME, ".coop"), { recursive: true });
mkdirSync(AGENT, { recursive: true });
const PROFILE = join(HOME, ".coop");
const HISTORY = join(PROFILE, "history");
const CONFIG = join(PROFILE, "config");
// coop's managed dev Warehouse entry, so a live SQL write runs (asked once) and is recorded.
writeFileSync(join(AGENT, "mcp-adapter.json"), JSON.stringify({ mcpServers: { "fabric-sqlendpoint": { _coop_target: { environment: "dev", item_name: "DevWH" } } }, _coop: { managed_servers: ["fabric-sqlendpoint"] } }));

const lib = await import(pathToFileURL(join(ROOT, "lib", "action-history.mjs")).href);
const cg = await import(pathToFileURL(`${process.env.COOP_TEST_DIST}/coop-guardrails.mjs`).href);

const repo = join(root, "client");
mkdirSync(join(repo, "docs"), { recursive: true });
spawnSync("git", ["init", "-q", repo]);
writeFileSync(join(repo, "README.md"), "# Client\n");

/** ~/.coop/config: the switch on, and history.paths as given (undefined: no history block). */
const setPaths = (paths) => writeFileSync(CONFIG, JSON.stringify(paths === undefined ? { features: { history: true } } : { features: { history: true }, history: { paths } }));

/** A fresh guardrails instance (it reads the switch and the scope at load, as after /new). */
function load() {
  const handlers = {};
  const commands = {};
  const notices = [];
  const pi = {
    on: (ev, h) => { handlers[ev] = h; },
    registerCommand: (name, spec) => { commands[name] = spec; },
    exec: async (bin, args, opts = {}) => {
      const r = spawnSync(bin, args, { cwd: opts.cwd || repo, encoding: "utf8" });
      return { stdout: r.stdout || "", stderr: r.stderr || "", code: r.status ?? 1 };
    },
  };
  cg.default(pi);
  const ui = { confirm: async () => true, select: async (_t, options) => options[0], input: async () => undefined, notify: (m, level) => notices.push({ m, level }) };
  const ctx = { cwd: repo, hasUI: true, ui, sessionManager: { getSessionId: () => "sess-scope" } };
  let n = 0;
  /** One real write or edit: tool_call, the tool itself (the file changes), tool_result. */
  async function fileTool(tool, path, change, { cwd = repo } = {}) {
    const toolCallId = `call-${++n}-${Math.random().toString(16).slice(2, 8)}`;
    const input = tool === "write" ? { path, content: change } : { path, edits: [] };
    const c = { ...ctx, cwd };
    const decision = await handlers.tool_call({ type: "tool_call", toolName: tool, toolCallId, input }, c);
    if (decision && decision.block) return { blocked: true, decision };
    // As Pi's file tools read the path: a leading `@` (the tool's own spelling) is not part of the name.
    const full = resolve(cwd, path.replace(/^@/, ""));
    mkdirSync(resolve(full, ".."), { recursive: true });
    if (tool === "write") writeFileSync(full, change);
    else writeFileSync(full, change(readFileSync(full, "utf8")));
    await handlers.tool_result({ type: "tool_result", toolName: tool, toolCallId, input, content: [], isError: false }, c);
    return { blocked: false, toolCallId };
  }
  async function call(toolName, input) {
    const toolCallId = `call-${++n}`;
    const decision = await handlers.tool_call({ type: "tool_call", toolName, toolCallId, input }, ctx);
    if (decision && decision.block) return { blocked: true, decision, toolCallId };
    await handlers.tool_result({ type: "tool_result", toolName, toolCallId, input, content: [], isError: false }, ctx);
    return { blocked: false, toolCallId };
  }
  const sql = (query) => call("mcp", { server: "fabric-sqlendpoint", tool: "execute_query", args: JSON.stringify({ query }) });
  const command = async (name, args) => commands[name].handler(args, ctx);
  const start = () => handlers.session_start({ type: "session_start" }, ctx);
  return { handlers, commands, notices, ctx, fileTool, call, sql, command, start };
}

const store = () => lib.storeFor(repo).store;
const all = async () => { await cg.historySettled(); return lib.readEntries(store(), { limit: Infinity }); };
const targets = async () => (await all()).filter((e) => e.kind === "file").map((e) => e.target).sort();
const blobCount = () => {
  if (!existsSync(store())) return 0;
  return readdirSync(store()).filter((m) => /^\d{4}-\d{2}$/.test(m)).reduce((n, m) => n + (existsSync(join(store(), m, "blobs")) ? readdirSync(join(store(), m, "blobs")).length : 0), 0);
};
const reset = () => { rmSync(HISTORY, { recursive: true, force: true }); lib.clearGitIgnoredCache(); };

// --- the pure helpers -------------------------------------------------------------

test("historyScope: default, all, a list of globs; garbage and an empty list fall back to the default", () => {
  assert.equal(lib.historyScope({}).mode, "default");
  assert.equal(lib.historyScope(undefined).mode, "default");
  assert.equal(lib.historyScope({ history: {} }).mode, "default");
  assert.equal(lib.historyScope({ history: { paths: "default" } }).mode, "default");
  assert.equal(lib.historyScope({ history: { paths: "ALL" } }).mode, "all");
  assert.equal(lib.historyScope({ history: { paths: " all " } }).mode, "all");
  assert.deepEqual(lib.historyScope({ history: { paths: ["*.md", " docs/** "] } }), { mode: "list", globs: ["*.md", "docs/**"] });
  for (const garbage of [42, "sometimes", "", true, null, {}, [], ["*.md", 7], ["*.md", ""], [" "], "all files"]) {
    assert.equal(lib.historyScope({ history: { paths: garbage } }).mode, "default", `paths: ${JSON.stringify(garbage)} is the default`);
  }
  assert.equal(lib.historyScope({ history: ["all"] }).mode, "default", "a history block that is not an object");
  // From a file, as the recorder reads it: an unreadable config is the default.
  writeFileSync(CONFIG, "{broken");
  assert.equal(lib.configuredHistoryScope(CONFIG).mode, "default");
  rmSync(CONFIG, { force: true });
  assert.equal(lib.configuredHistoryScope(CONFIG).mode, "default");
  setPaths("all");
  assert.equal(lib.configuredHistoryScope(CONFIG).mode, "all");
  assert.equal(lib.scopeText(lib.DEFAULT_SCOPE), lib.DEFAULT_SCOPE_TEXT);
  assert.match(lib.scopeText(lib.historyScope({ history: { paths: ["*.md"] } })), /\*\.md/);
});

test("inHistoryScope, default: .sql, .tmdl, *.Report and *.SemanticModel folders, the daily log; case and both separators", () => {
  const yes = [
    "views/v_customer.sql", "VIEWS\\V_CUSTOMER.SQL", "Model.TMDL", "model/Sales.SemanticModel/definition/tables/Date.tmdl",
    "reports/Sales.Report/definition/report.json", "reports\\Sales.Report\\.platform", "reports/sales.report/StaticResources/x.png",
    "pbi/Sales.SemanticModel/.platform", "pbi/SALES.SEMANTICMODEL/definition/model.tmdl", "x/y/Sales.Report/definition/pages/p1/visuals/v1/visual.json",
    "docs/agent/logs/daily/2026-12-02.md", "docs\\agent\\logs\\daily\\2026-12-02.md", "DOCS/Agent/Logs/Daily/2026-12-02.md", "sub/docs/agent/logs/daily/x.md",
    "./views/v.sql", "C:/Work/client/views/v.sql", "C:\\Work\\client\\Sales.Report\\report.json",
  ];
  const no = [
    "README.md", "config/settings.json", "scripts/x.ps1", "docs/notes.md", "docs/agent/logs/weekly/w1.md", "docs/agent/logs/daily.md",
    "Sales.Report", "Sales.Report.md", "report.json", "model.tmdl.bak", "sqlfile.txt", "x.sql.md", "Sales.SemanticModel.zip/a.json", "",
  ];
  for (const t of yes) assert.equal(lib.inHistoryScope(t), true, `${t} is recorded`);
  for (const t of no) assert.equal(lib.inHistoryScope(t), false, `${t} is not recorded`);
  for (const t of [...yes, ...no]) assert.equal(lib.inHistoryScope(t, lib.historyScope({ history: { paths: "all" } })), true, `all: ${t}`);
});

test("globMatcher: gitignore-like globs, both separators, case-insensitive; a bad class throws; no backtracking", () => {
  const scope = (globs) => lib.historyScope({ history: { paths: globs } });
  const ok = (globs, path) => lib.inHistoryScope(path, scope(globs));
  assert.equal(ok(["*.md"], "README.md"), true);
  assert.equal(ok(["*.md"], "docs/deep/x.MD"), true, "no slash: the file name at any depth");
  assert.equal(ok(["*.md"], "docs/x.md.bak"), false);
  assert.equal(ok(["docs/*.md"], "docs/x.md"), true);
  assert.equal(ok(["docs/*.md"], "docs/deep/x.md"), false, "* stays within a folder");
  assert.equal(ok(["docs/**"], "docs/deep/x.md"), true);
  // A trailing `/**` matches what is inside the folder, never the folder itself
  // (gitignore: `docs/**` is everything inside docs).
  assert.equal(ok(["docs/**"], "docs"), false, "a trailing /** never matches a plain file of the folder's name");
  assert.equal(ok(["docs/*/**"], "docs/README.md"), false, "docs/*/** is what is inside a folder under docs");
  assert.equal(ok(["docs/*/**"], "docs/a/README.md"), true);
  assert.equal(ok(["**/*.Report/**"], "reports/Sales.Report"), false);
  assert.equal(ok(["**/*.Report/**"], "reports/Sales.Report/definition/x.json"), true);
  assert.equal(ok(["docs/**"], "other/docs/x.md"), false, "a slash anchors at the root");
  assert.equal(ok(["**/docs/**"], "other/docs/x.md"), true);
  assert.equal(ok(["docs/"], "docs/x.md"), true, "a trailing slash: the folder and everything under it");
  assert.equal(ok(["/README.md"], "README.md"), true);
  assert.equal(ok(["/README.md"], "sub/README.md"), false);
  assert.equal(ok(["./README.md"], "README.md"), true, "a leading ./ anchors like a leading /");
  assert.equal(ok(["./README.md"], "sub/README.md"), false);
  assert.equal(ok([".\\README.md"], "sub/README.md"), false);
  assert.equal(ok(["./docs/"], "sub/docs/x.md"), false, "a leading ./ anchors a folder pattern too");
  assert.equal(ok(["./docs/"], "docs/x.md"), true);
  assert.equal(ok(["config\\*.json"], "config/a.json"), true, "a backslash in the glob");
  assert.equal(ok(["config/*.json"], "config\\a.json"), true, "a backslash in the path");
  assert.equal(ok(["v_?.sql"], "views/v_1.sql"), true);
  assert.equal(ok(["v_?.sql"], "views/v_12.sql"), false);
  assert.equal(ok(["*.[st]ql"], "a.tql"), true);
  assert.equal(ok(["*.[!s]ql"], "a.sql"), false);
  assert.equal(ok(["a+b(c).sql"], "x/a+b(c).sql"), true, "regex characters are literal");
  assert.equal(ok(["a.sql"], "aXsql"), false);
  assert.equal(ok(["*.sql"], "views/v.sql"), true);
  assert.equal(ok(["*.md"], "views/v.sql"), false, "a list replaces the default scope");
  assert.equal(ok(["**/**/**/x"], "a/b/x"), true, "runs of **/ collapse");
  assert.equal(ok(["a**b"], "a/b"), false, "** inside a name is a plain *, as .gitignore reads it");
  assert.equal(ok(["a**b"], "x/axyb"), true);
  assert.equal(ok(["a**/b"], "ab"), false, "** inside a segment is a plain *");
  assert.equal(ok(["a**/b"], "ax/b"), true);
  assert.equal(ok(["**/a/**/b"], "q/a/x/y/b"), true);
  assert.equal(ok(["*"], "a/b"), true, "* alone is any file name at any depth");
  // `**` crosses folders only as a whole segment (`**/`, `/**`, alone); anywhere
  // else it is a plain `*`, as .gitignore reads it.
  assert.equal(ok(["a**"], "a/b/c"), false, "a** is a*");
  assert.equal(ok(["a**"], "abc"), true);
  assert.equal(ok(["docs/a**"], "docs/a/b/c"), false);
  assert.equal(ok(["docs/a**"], "docs/abc"), true);
  assert.equal(ok(["docs/**.sql"], "docs/sub/a.sql"), false, "**.sql is *.sql: one folder");
  assert.equal(ok(["docs/**.sql"], "docs/a.sql"), true);
  assert.equal(ok(["docs/**foo/bar.sql"], "docs/x/y/zfoo/bar.sql"), false);
  assert.equal(ok(["docs/**foo/bar.sql"], "docs/zfoo/bar.sql"), true);
  // Three or more stars are a plain `*`, as .gitignore reads them, never `**`.
  assert.equal(ok(["docs/***"], "docs/a/b"), false, "*** is *: one folder");
  assert.equal(ok(["docs/***"], "docs/a"), true);
  assert.equal(ok(["***/x"], "a/b/x"), false, "***/ is */: one folder, anchored");
  assert.equal(ok(["***/x"], "a/x"), true);
  assert.equal(ok(["***"], "a/b"), true, "*** alone is *: any file name at any depth");
  assert.equal(ok(["**"], "a/b/c"), true, "** alone is everything");
  assert.equal(ok(["/**"], "a/b/c"), true);
  assert.equal(ok(["**/**"], "a/b/c"), true);
  // A trailing `/` names a folder: everything inside it, never a plain file of that
  // name, and it does not anchor (only a slash before the last name does).
  assert.equal(ok(["*.Report/"], "reports/Sales.Report/report.json"), true, "a trailing slash does not anchor");
  assert.equal(ok(["*.Report/"], "reports/Sales.Report"), false, "a folder pattern never matches a plain file of that name");
  assert.equal(ok(["**/*.Report/"], "reports/Sales.Report"), false);
  assert.equal(ok(["docs/"], "sub/docs/x.md"), true);
  assert.equal(ok(["docs/"], "docs"), false);
  assert.equal(ok(["/docs/"], "sub/docs/x.md"), false, "a leading slash still anchors");
  assert.equal(ok(["docs/*/"], "docs/README.md"), false, "a folder under docs, not a file in it");
  assert.equal(ok(["docs/*/"], "docs/a/README.md"), true);
  assert.equal(ok(["docs/**/"], "docs/a/x.md"), true);
  assert.equal(ok(["docs/**/"], "docs/x.md"), false, "docs/**/ is a folder under docs");
  assert.equal(ok(["**/"], "a/b"), true);
  assert.equal(ok(["**/"], "a"), false);
  assert.equal(ok(["[]a]"], "]"), true, "a ] first in a class is literal");
  assert.equal(ok(["[ab"], "[ab"), true, "an unterminated class is a literal [");
  assert.equal(ok(["[z-a"], "[z-a"), true, "an unterminated class is a literal [ even with a reversed range");
  assert.equal(ok(["[!a-c]x"], "dx"), true);
  assert.equal(lib.globMatcher(""), null);
  assert.equal(lib.globMatcher("  "), null);
  assert.equal(lib.globMatcher("./"), null, "names nothing");
  assert.equal(lib.globMatcher(".\\"), null, "names nothing");
  assert.equal(lib.globMatcher("/"), null, "names nothing");
  assert.equal(lib.globMatcher(" ./docs/*.md ").test("docs/x.md"), true, "trimmed, ./ dropped");
  assert.throws(() => lib.globMatcher("[z-a]*.sql"), RangeError, "a class whose range is reversed cannot be read");
  assert.equal(lib.inHistoryScope("README.md", { mode: "list", globs: ["", "  "] }), false, "empty globs match nothing");
  assert.equal(lib.inHistoryScope("views/a.sql", { mode: "list", globs: ["*.md", "[z-a]*.sql"] }), false, "a hand-built scope with a bad glob skips it, never throws");
  // A pattern with many wildcards against a long path is a walk, not a RegExp that
  // backtracks for minutes (the same inputs took 141 s and 2.7 s as RegExps).
  for (const [glob, path] of [["**/".repeat(20) + "**x", "a/".repeat(25) + "y"], ["*a".repeat(20) + "*b", "a".repeat(30) + "c"], ["*a".repeat(8) + "*b", "a".repeat(2000) + "c"]]) {
    const t = Date.now();
    assert.equal(ok([glob], path), false);
    assert.ok(Date.now() - t < 500, `${glob.slice(0, 20)}… against ${path.length} chars took ${Date.now() - t} ms`);
  }
});

test("historyScope: a list with a pattern that cannot be read is the default, naming it", () => {
  const scope = lib.historyScope({ history: { paths: ["*.md", "[z-a]*.sql"] } });
  assert.equal(scope.mode, "default");
  assert.equal(scope.invalid, "[z-a]*.sql");
  assert.equal(lib.inHistoryScope("views/v.sql", scope), true, "the default scope");
  assert.equal(lib.inHistoryScope("README.md", scope), false, "not the list");
  assert.match(lib.scopeText(scope), /^SQL files .* \(history\.paths not used: \[z-a\]\*\.sql cannot be read\)$/);
  assert.match(lib.invalidScopeText(scope), /history\.paths .* cannot read \(\[z-a\]\*\.sql\), so the default is recorded/);
  assert.equal(lib.historyScope({ history: { paths: ["*.md", "[a-c]*.sql"] } }).mode, "list", "a readable class is fine");
  // A pattern that names nothing (`./`, `/`) would record nothing and say nothing:
  // it cannot be read either, so the default is recorded and the pattern is named.
  for (const naming of [["./"], [".\\"], ["/"], ["*.md", "./"]]) {
    const s = lib.historyScope({ history: { paths: naming } });
    assert.equal(s.mode, "default", `paths: ${JSON.stringify(naming)} is the default`);
    assert.equal(s.invalid, naming[naming.length - 1]);
    assert.equal(lib.inHistoryScope("views/v.sql", s), true);
    assert.equal(lib.inHistoryScope("README.md", s), false);
  }
});

test("scopeTarget: the repository-relative real path, slashes only; the whole path when outside", () => {
  assert.equal(lib.scopeTarget(join(repo, "views", "v.sql"), repo), "views/v.sql");
  assert.equal(lib.scopeTarget(join(root, "elsewhere.sql"), repo), `${root}/elsewhere.sql`.replace(/\\/g, "/"));
  assert.equal(lib.scopeTarget(repo, repo), repo.replace(/\\/g, "/"), "the root itself has no relative name");
  assert.equal(lib.scopeTarget(join(repo, "..notes.md"), repo), "..notes.md", "a name that starts with .. is inside the repository");
  assert.equal(lib.scopeTarget(join(repo, "..", "x.sql"), repo), `${root}/x.sql`.replace(/\\/g, "/"), ".. itself is outside");
  assert.equal(lib.scopeTarget(join(repo, "..a", "..b.Report", "r.json"), repo), "..a/..b.Report/r.json");
});

// --- the recorder, through the real guardrails --------------------------------------

test("default scope: in-scope edits are recorded, with content and restorable; variants of case and separator", async () => {
  reset();
  setPaths(undefined);
  const g = load();
  assert.ok(g.commands.history, "/history is registered");
  await g.start();
  const inScope = [
    ["write", "views/v_customer.sql", "SELECT 1\n"],
    // Variants of case live in folders of their own: a case-insensitive file system
    // (Windows, macOS) names a file by the folder that is already there.
    ["write", "UPPER/V_UPPER.SQL", "SELECT 2\n"],
    ["write", "model/Sales.SemanticModel/definition/tables/Date.tmdl", "table Date\n"],
    ["write", "model/Sales.SemanticModel/definition/model.tmdl", "model Model\n"],
    ["write", "model/Sales.SemanticModel/.platform", "{}\n"],
    ["write", "model/Sales.SemanticModel/definition.pbism", "{}\n"],
    ["write", "reports/Sales.Report/definition/report.json", "{}\n"],
    ["write", "reports/Sales.Report/definition.pbir", "{}\n"],
    ["write", "reports/Sales.Report/definition/pages/p1/visuals/v1/visual.json", "{}\n"],
    ["write", "reports/Sales.Report/.platform", "{}\n"],
    ["write", "reports/other.report/StaticResources/RegisteredResources/theme.json", "{}\n"],
    ["write", "docs/agent/logs/daily/2026-12-02.md", "# log\n"],
    ["write", "alt/DOCS/AGENT/LOGS/DAILY/2026-12-03.md", "# log\n"],
    ["write", "Model.TMDL", "x\n"],
  ];
  for (const [tool, path, text] of inScope) {
    const r = await g.fileTool(tool, path, text);
    assert.equal(r.blocked, false, path);
  }
  // An edit (not only a write), a path with `..` that resolves inside the scope, and
  // the tool's `@path` spelling.
  await g.fileTool("edit", "views/v_customer.sql", (t) => t.replace("1", "ONE"));
  await g.fileTool("write", "docs/../views/dotdot.sql", "SELECT 3\n");
  await g.fileTool("write", "@views/at.sql", "SELECT 4\n");
  const rows = await all();
  const want = [...inScope.map(([, p]) => p), "views/v_customer.sql", "views/dotdot.sql", "views/at.sql"].sort();
  assert.deepEqual(rows.map((e) => e.target).sort(), want);
  // Every row holds the content after (a stored blob, never "absent": a watched path
  // the tool did not write would leave an absent/absent row and no blob).
  assert.ok(rows.every((e) => e.kind === "file" && e.before && /^[0-9a-f]{64}$/.test(e.after) && !e.excluded), `every one with its content: ${JSON.stringify(rows.map((e) => [e.target, e.before, e.after]))}`);
  const at = rows.find((e) => e.target === "views/at.sql");
  assert.equal(at.before, "absent", "the @path wrote a new file");
  assert.equal(lib.readBlob(store(), at.month, at.after).toString(), "SELECT 4\n", "its content was read at the real path");
  const edit = rows.find((e) => e.tool === "edit");
  assert.equal(lib.readBlob(store(), edit.month, edit.before).toString(), "SELECT 1\n");
  assert.equal(lib.readBlob(store(), edit.month, edit.after).toString(), "SELECT ONE\n");
  assert.equal(lib.notRestorable(edit), "");
  // /history lists them and says what is recorded.
  await g.command("history", "");
  const text = g.notices.at(-1).m;
  assert.match(text, /edit\s+views\/v_customer\.sql/);
  assert.match(text, /\nRecorded: SQL files \(\*\.sql\), TMDL files \(\*\.tmdl\), anything inside a \*\.Report or \*\.SemanticModel folder, and the daily log under docs\/agent\/logs\/daily\/, and every live SQL write \(a dev or test one with saved definitions can be undone: \/history restore <id>\)\.$/);
});

test("default scope: anything else costs nothing: no store, no row, no blob, no notice; live SQL writes are still recorded", async () => {
  reset();
  setPaths("default");
  const g = load();
  await g.start();
  const outside = [
    ["write", "README.md", "# changed\n"],
    ["write", "docs/notes.md", "notes\n"],
    ["write", "config/settings.json", "{}\n"],
    ["write", "reports/report.json", "{}\n"],
    ["write", "scripts/build.ps1", "Write-Host hi\n"],
    ["write", "docs/agent/logs/weekly/w1.md", "w\n"],
    ["write", "docs/agent/logs/daily.md", "d\n"],
    ["write", "model/Sales.SemanticModel.bak/x.tmdl.txt", "x\n"],
    ["write", ".env", "API_KEY=abc\n"],
    ["write", "data/extract.csv", "a,b\n"],
  ];
  for (const [tool, path, text] of outside) {
    const r = await g.fileTool(tool, path, text);
    assert.equal(r.blocked, false, path);
  }
  await g.fileTool("edit", "README.md", (t) => `${t}more\n`);
  // Calls the guardrails asked about that are not file edits: a shell command, an MCP read.
  assert.equal((await g.call("bash", { command: "rm -rf build" })).blocked, false);
  assert.equal((await g.call("powershell", { command: "Remove-Item build -Recurse" })).blocked, false);
  assert.equal((await g.sql("SELECT TOP 5 * FROM dbo.T")).blocked, false, "a live read that asked");
  await cg.historySettled();
  assert.equal(existsSync(HISTORY), false, "nothing recorded: not even the history folder");
  assert.equal(g.notices.filter((x) => /history/i.test(x.m)).length, 0, "no notice");
  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "# changed\nmore\n", "the edits themselves went through");
  // A live SQL write: its own row, as before, with the statement.
  const w = await g.sql("UPDATE dbo.Customer SET a = 2 WHERE id = 1");
  assert.equal(w.blocked, false);
  const rows = await all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "live-sql");
  assert.equal(rows[0].toolCallId, w.toolCallId);
  assert.equal(rows[0].class, "UPDATE");
  assert.deepEqual(rows[0].objects, ["dbo.Customer"]);
  assert.equal(rows[0].approval, "asked-once");
  assert.equal(lib.liveStatement(store(), rows[0]), "UPDATE dbo.Customer SET a = 2 WHERE id = 1");
  assert.equal(blobCount(), 0, "no file blob");
  assert.equal(readdirSync(store()).filter(lib.validMonth).length, 0, "no month folder at all");
});

test("the guard rules still apply on top of the scope: a .sql under live/ or in .gitignore, a secret, a data file, 5 MB", async () => {
  reset();
  setPaths(undefined);
  writeFileSync(join(repo, ".gitignore"), "ignored/\n");
  const g = load();
  await g.start();
  await g.fileTool("write", "live/dev/Views/v.sql", "SELECT 1\n");
  await g.fileTool("write", "ignored/v.sql", "SELECT 1\n");
  await g.fileTool("write", "views/secret.sql", "-- token = ghp_abcdefghijklmnopqrstuvwxyz0123456789\n");
  await g.fileTool("write", "reports/Sales.Report/extract.csv", "a,b\n");
  await g.fileTool("write", "views/big.sql", "x".repeat(lib.MAX_FILE_BYTES + 1));
  const rows = await all();
  const why = Object.fromEntries(rows.map((e) => [e.target, e.excluded]));
  assert.deepEqual(why, {
    "live/dev/Views/v.sql": "live, backups or drafts folder",
    "ignored/v.sql": "ignored by .gitignore",
    "views/secret.sql": "secret text",
    "reports/Sales.Report/extract.csv": "data file",
    "views/big.sql": "over 5 MB",
  });
  assert.equal(blobCount(), 0);
  rmSync(join(repo, ".gitignore"));
});

test("a .gitignore coop writes outside the scope still changes what is kept: the cached git answers are dropped, with no row for it", async () => {
  reset();
  setPaths(undefined);
  const g = load();
  await g.start();
  await g.fileTool("write", "local/scratch.sql", "SELECT 1\n");
  await cg.historySettled();                       // git's answer (not ignored) is now cached
  await g.fileTool("write", ".gitignore", "local/\n");
  await cg.historySettled();
  await g.fileTool("edit", "local/scratch.sql", (t) => `${t}-- 2\n`);
  const rows = await all();
  assert.deepEqual(rows.map((e) => [e.tool, e.target, e.excluded || ""]), [
    ["edit", "local/scratch.sql", "ignored by .gitignore"],
    ["write", "local/scratch.sql", ""],
  ], "the edit after the .gitignore is recorded without content; the .gitignore itself has no row");
  assert.equal(blobCount(), 1, "the first write's after-blob only (the file was new)");
  // Taken out of .gitignore again: the next edit keeps its content.
  await g.fileTool("edit", ".gitignore", () => "");
  await cg.historySettled();
  await g.fileTool("edit", "local/scratch.sql", (t) => `${t}-- 3\n`);
  assert.equal((await all())[0].excluded, undefined);
  rmSync(join(repo, ".gitignore"), { force: true });
});

test("history.paths: all records every file edit; a list replaces the default file scope; live SQL rows stay either way", async () => {
  reset();
  setPaths("all");
  const g = load();
  await g.start();
  await g.fileTool("write", "README.md", "# all\n");
  await g.fileTool("write", "config/settings.json", "{}\n");
  await g.fileTool("write", "views/v.sql", "SELECT 1\n");
  await g.call("bash", { command: "rm -rf build" });
  await g.sql("INSERT INTO dbo.T (a) VALUES (1)");
  assert.deepEqual(await targets(), ["README.md", "config/settings.json", "views/v.sql"]);
  let rows = await all();
  assert.equal(rows.filter((e) => e.kind === "live-sql").length, 1);
  assert.equal(rows.filter((e) => e.kind === "record-only").length, 0, "all is every file edit, not the old label-only rows");

  reset();
  setPaths(["*.md", "config/**"]);
  const h = load();
  await h.start();
  await h.fileTool("write", "README.md", "# list\n");
  await h.fileTool("write", "docs/deep/notes.md", "n\n");
  await h.fileTool("write", "config/settings.json", "{}\n");
  await h.fileTool("write", "views/v.sql", "SELECT 2\n");
  await h.fileTool("write", "model/Sales.SemanticModel/definition/model.tmdl", "m\n");
  await h.fileTool("write", "docs/agent/logs/daily/2026-12-02.md", "# log\n");
  await h.sql("DELETE FROM dbo.T WHERE id = 1");
  assert.deepEqual(await targets(), ["README.md", "config/settings.json", "docs/agent/logs/daily/2026-12-02.md", "docs/deep/notes.md"], "the list replaces the default: no .sql, no .tmdl");
  rows = await all();
  assert.equal(rows.filter((e) => e.kind === "live-sql").length, 1, "live SQL rows are always kept");
  await h.command("history", "");
  assert.match(h.notices.at(-1).m, /\nRecorded: files matching \*\.md, config\/\*\* \(history\.paths\), and every live SQL write \(a dev or test one with saved definitions can be undone: \/history restore <id>\)\.\nLive SQL rows are kept for /);
});

test("garbage history.paths falls back to the default scope; a pattern that cannot be read too, said once and recording goes on", async () => {
  for (const garbage of [42, "sometimes", ["*.md", 7], {}, [], null]) {
    reset();
    setPaths(garbage);
    const g = load();
    await g.start();
    await g.fileTool("write", "README.md", "# g\n");
    await g.fileTool("write", "views/v.sql", "SELECT 1\n");
    assert.deepEqual(await targets(), ["views/v.sql"], `paths: ${JSON.stringify(garbage)}`);
    assert.equal(g.notices.length, 0, "garbage is quiet, as before");
  }
  reset();
  setPaths(["*.md", "[z-a]*.sql"]);
  const g = load();
  await g.start();
  await g.fileTool("write", "README.md", "# g\n");
  await g.fileTool("write", "views/v.sql", "SELECT 1\n");
  await g.fileTool("write", "views/w.sql", "SELECT 2\n");
  assert.deepEqual(await targets(), ["views/v.sql", "views/w.sql"], "the whole list is dropped for the default; recording never throws");
  const said = g.notices.filter((x) => /cannot read/.test(x.m));
  assert.equal(said.length, 1, "said once, at session start");
  assert.match(said[0].m, /history\.paths .*\(\[z-a\]\*\.sql\), so the default is recorded: SQL files/);
  assert.equal(said[0].level, "warning");
  assert.equal(g.notices.filter((x) => /could not record/.test(x.m)).length, 0, "no recording failure");
  await g.command("history", "");
  assert.match(g.notices.at(-1).m, /\nRecorded: SQL files .* \(history\.paths not used: \[z-a\]\*\.sql cannot be read\), and every live SQL write/);
});

test("the scope is re-read at session start (/new), like the switch", async () => {
  reset();
  setPaths(undefined);
  const g = load();
  await g.start();
  await g.fileTool("write", "README.md", "# before\n");
  await cg.historySettled();
  assert.equal(existsSync(HISTORY), false);
  setPaths("all");
  await g.start();
  await g.fileTool("write", "README.md", "# after\n");
  assert.deepEqual(await targets(), ["README.md"]);
});

test("`..` in the path cannot move a file into or out of the scope (every platform)", async () => {
  reset();
  setPaths(undefined);
  const g = load();
  await g.start();
  writeFileSync(join(repo, "views", "real.sql"), "SELECT 1\n");
  // Out by name only: `..` through a *.Report folder lands on a plain .md.
  await g.fileTool("write", "views/../README.md", "# dotdot\n");
  await g.fileTool("write", "reports/Sales.Report/../../docs/other.md", "o\n");
  await cg.historySettled();
  assert.equal(existsSync(HISTORY), false, "a name that only looks in scope records nothing");
  // In by its real name: `..` out of docs/ onto a .sql.
  await g.fileTool("write", "docs/../views/real.sql", "SELECT 3\n");
  assert.deepEqual(await targets(), ["views/real.sql"], "recorded under its real, `/`-separated name");
});

test("the real path decides: a link cannot move a file into or out of the scope", { skip: process.platform === "win32" ? "symlinks need rights on Windows" : false }, async () => {
  reset();
  setPaths(undefined);
  const g = load();
  await g.start();
  writeFileSync(join(repo, "views", "real.sql"), "SELECT 1\n");
  writeFileSync(join(repo, "docs", "plain.md"), "plain\n");
  mkdirSync(join(repo, "docs", "folder"), { recursive: true });
  // Into the scope by name only: a .sql link to a .md, a *.Report link to a plain folder.
  symlinkSync(join(repo, "docs", "plain.md"), join(repo, "views", "looks.sql"));
  symlinkSync(join(repo, "docs", "folder"), join(repo, "Fake.Report"));
  // Out of the scope by name only: a .md link to a .sql, a plain folder link to a *.SemanticModel folder.
  symlinkSync(join(repo, "views", "real.sql"), join(repo, "docs", "looks.md"));
  mkdirSync(join(repo, "model", "Sales.SemanticModel"), { recursive: true });
  symlinkSync(join(repo, "model", "Sales.SemanticModel"), join(repo, "shortcut"));
  try {
    await g.fileTool("write", "views/looks.sql", "not sql\n");
    await g.fileTool("write", "Fake.Report/x.json", "{}\n");
    await cg.historySettled();
    assert.equal(existsSync(HISTORY), false, "a name that only looks in scope records nothing");
    await g.fileTool("write", "docs/looks.md", "SELECT 2\n");
    await g.fileTool("write", "shortcut/model.tmdl", "m\n");
    assert.deepEqual(await targets(), ["model/Sales.SemanticModel/model.tmdl", "views/real.sql"], "recorded under their real names");
  } finally {
    for (const link of ["views/looks.sql", "Fake.Report", "docs/looks.md", "shortcut"]) rmSync(join(repo, link), { force: true });
  }
});

test("restore of an in-scope edit works as before, and the restore's own line is recorded", async () => {
  reset();
  setPaths(undefined);
  const g = load();
  await g.start();
  const file = join(repo, "views", "r.sql");
  writeFileSync(file, "SELECT 1\n");
  await g.fileTool("edit", "views/r.sql", (t) => t.replace("1", "2"));
  const [edit] = await all();
  await g.command("history", `restore ${edit.id}`);
  assert.equal(readFileSync(file, "utf8"), "SELECT 1\n");
  assert.match(g.notices.at(-1).m, /restored views\/r\.sql .*Backup: /);
  const rows = await all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tool, "restore");
  assert.equal(rows[0].approval, "restore-approved");
  assert.equal(rows[0].target, "views/r.sql");
});

test("an older log with rows outside today's scope is still read and restorable", async () => {
  reset();
  setPaths(undefined);
  // Written by an older coop (every edit recorded): a .md change with its content.
  writeFileSync(join(repo, "docs", "old.md"), "v1\n");
  const before = Buffer.from("v1\n");
  writeFileSync(join(repo, "docs", "old.md"), "v2\n");
  const old = await lib.recordFileChange({ file: join(repo, "docs", "old.md"), tool: "write", before, approval: "none-needed" });
  const g = load();
  await g.start();
  await g.command("history", "");
  assert.match(g.notices.at(-1).m, new RegExp(`${old.id}.*docs/old\\.md`));
  await g.command("history", `restore ${old.id}`);
  assert.equal(readFileSync(join(repo, "docs", "old.md"), "utf8"), "v1\n", "restored, though .md is outside today's default scope");
});
