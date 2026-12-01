// Change history (CW2): live SQL writes, run against the real code paths: the
// REAL coop-guardrails handlers (bundled) with Warehouse SQL calls through
// tool_call and tool_result, the store (lib/action-history.mjs), its live day
// folders and their retention, and the window's read path
// (desktop/lib/history-view.mjs).
//   COOP_TEST_DIST=<bundled extensions> node --test tests/action-history-live.test.mjs
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-cw2-live-")));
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
const AUDIT = join(AGENT, "guardrails-audit.jsonl");
const MANAGED = join(AGENT, "mcp-adapter.json");

const lib = await import(pathToFileURL(join(ROOT, "lib", "action-history.mjs")).href);
const view = await import(pathToFileURL(join(ROOT, "desktop", "lib", "history-view.mjs")).href);
const cg = await import(pathToFileURL(`${process.env.COOP_TEST_DIST}/coop-guardrails.mjs`).href);
// The dev safety net's before-definition reader would look for the Fabric Python
// on this machine; these tests are about the rows, so it answers "unavailable"
// at once (tests/action-history-undo.test.mjs drives the capture itself).
cg.definitionReader.run = async () => ({ ok: false, state: "python_unavailable" });

const repo = join(root, "client");
mkdirSync(repo, { recursive: true });
spawnSync("git", ["init", "-q", repo]);

const setConfig = (data) => writeFileSync(CONFIG, JSON.stringify(data));
const setSwitch = (on, extra = {}) => setConfig({ features: { history: on }, ...extra });
/** coop's managed Warehouse entry: dev (or another environment), named DevWH. */
const managed = (environment = "dev") => writeFileSync(MANAGED, JSON.stringify({
  mcpServers: { "fabric-sqlendpoint": { _coop_target: { environment, item_name: "DevWH" } } },
  _coop: { managed_servers: ["fabric-sqlendpoint"] },
}));
const store = () => lib.storeFor(repo).store;
const reset = () => { rmSync(HISTORY, { recursive: true, force: true }); rmSync(AUDIT, { force: true }); };
const all = async () => { await cg.historySettled(); return lib.readEntries(store(), { limit: Infinity }); };
const sqlCall = (query) => ({ server: "fabric-sqlendpoint", tool: "execute_query", args: JSON.stringify({ query }) });

/** A fresh guardrails instance. `pick`: what a select dialog answers ("once", "session", "decline"). */
function load({ pick = "once", confirm = true, hasUI = true } = {}) {
  const handlers = {};
  const commands = {};
  const notices = [];
  let asked = 0;
  const pi = { on: (ev, h) => { handlers[ev] = h; }, registerCommand: (name, spec) => { commands[name] = spec; }, exec: async () => ({ stdout: "", stderr: "", code: 0 }) };
  cg.default(pi);
  const ui = {
    confirm: async () => { asked++; return confirm; },
    select: async (_t, options) => { asked++; return pick === "session" ? options[1] : pick === "decline" ? options[2] : options[0]; },
    input: async () => undefined,
    notify: (m, level) => notices.push({ m, level }),
  };
  const ctx = { cwd: repo, hasUI, ui: hasUI ? ui : { notify: ui.notify }, sessionManager: { getSessionId: () => "sess-live" } };
  let n = 0;
  async function sql(query, { isError = false } = {}) {
    const toolCallId = `live-${++n}-${Math.random().toString(16).slice(2, 8)}`;
    const input = sqlCall(query);
    const decision = await handlers.tool_call({ type: "tool_call", toolName: "mcp", toolCallId, input }, ctx);
    if (decision && decision.block) return { blocked: true, decision };
    await handlers.tool_result({ type: "tool_result", toolName: "mcp", toolCallId, input, content: [], isError }, ctx);
    return { blocked: false, toolCallId };
  }
  return { handlers, commands, notices, ctx, sql, asked: () => asked, start: () => handlers.session_start({ type: "session_start" }, ctx) };
}

test("a dev write that rides a session approval (no prompt) is recorded with every field", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "session" });
  await g.start();
  assert.equal((await g.sql("INSERT INTO dbo.T (a) VALUES (1)")).blocked, false);
  const before = g.asked();
  const r = await g.sql("UPDATE dbo.Customer SET a = 2 WHERE id = 1");
  assert.equal(r.blocked, false);
  assert.equal(g.asked(), before, "the second write asked nothing (auto-allowed)");
  const rows = await all();
  assert.equal(rows.length, 2);
  const e = rows[0];
  assert.equal(e.kind, "live-sql");
  assert.equal(e.toolCallId, r.toolCallId);
  assert.equal(e.session, "sess-live");
  assert.equal(e.tool, "fabric-sqlendpoint/execute_query");
  assert.equal(e.environment, "dev");
  assert.equal(e.target, "DevWH");
  assert.equal(e.class, "UPDATE");
  assert.deepEqual(e.objects, ["dbo.Customer"]);
  assert.equal(e.approval, "session-grant");
  assert.equal(e.result, "ok");
  assert.match(e.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(lib.liveStatement(store(), e), "UPDATE dbo.Customer SET a = 2 WHERE id = 1");
  assert.ok(existsSync(join(store(), "live", e.day, "log.jsonl")), "the row is in today's live day folder");
  assert.equal(readdirSync(store()).filter(lib.validMonth).length, 0, "no month folder: live rows never go in the file-change log");
  assert.match(lib.notRestorable(e), /cannot undo a live database change/);
});

test("a prompted write is recorded once: the live row, not also the old label-only row", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  await g.sql("DELETE FROM dbo.T WHERE id = 1");
  assert.equal(g.asked(), 1);
  const rows = await all();
  assert.equal(rows.length, 1, "one row for one write");
  assert.equal(rows[0].kind, "live-sql");
  assert.equal(rows[0].approval, "asked-once");
  assert.equal(rows[0].class, "DELETE");
});

test("reads are not recorded; ambiguous SQL that ran is recorded as a write", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  await g.sql("SELECT TOP 5 * FROM dbo.T");
  await g.sql("SELECT a FROM dbo.T WHERE id = 1");
  // A read this fixture's target cannot vouch for still asks, and an asked call
  // keeps its label-only row as before; it is never a live SQL row.
  const reads = await all();
  assert.equal(reads.filter((e) => e.kind === "live-sql").length, 0, "reads leave no live SQL row");
  assert.ok(reads.every((e) => e.kind === "record-only" && e.target === "live read"), "only today's label rows for asked reads");
  await g.sql("DBCC CHECKIDENT ('dbo.T')");
  const rows = (await all()).filter((e) => e.kind === "live-sql");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].class, "other");
});

test("blocked and declined writes are not recorded", async () => {
  reset(); setSwitch(true); managed("dev");
  const declined = load({ pick: "decline", confirm: false });
  await declined.start();
  assert.equal((await declined.sql("DROP TABLE dbo.T")).blocked, true);
  const headless = load({ hasUI: false });
  await headless.start();
  assert.equal((await headless.sql("UPDATE dbo.T SET a = 1")).blocked, true);
  // No managed entry: the target is unconfirmed, treated as production, and refused.
  rmSync(MANAGED, { force: true });
  const unconfirmed = load();
  await unconfirmed.start();
  assert.equal((await unconfirmed.sql("UPDATE dbo.T SET a = 1")).blocked, true);
  assert.equal((await all()).length, 0);
  assert.equal(existsSync(HISTORY) && existsSync(join(store(), "live")), false, "no live folder");
});

test("an error result is recorded as an error", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  await g.sql("INSERT INTO dbo.Missing (a) VALUES (1)", { isError: true });
  const [e] = await all();
  assert.equal(e.result, "error");
  assert.equal(e.class, "INSERT");
  assert.match(lib.historyLines([e])[0], /Live SQL dev\s+INSERT dbo\.Missing\s+on DevWH\s+\[asked-once\]\s+error\s+\(coop cannot undo a live change\)/);
});

test("secret-looking statement text is never stored; the row still is", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  const secrets = [
    "UPDATE dbo.Cfg SET conn = 'Server=tcp:x.database.windows.net;Initial Catalog=db;Password=hunter2;' WHERE id = 1",
    "ALTER LOGIN app WITH PASSWORD = 'Sup3r-s3cret!'",
    "INSERT INTO dbo.Tok (v) VALUES ('Bearer abcdefghijklmnopqrstuvwxyz0123')",
  ];
  for (const q of secrets) await g.sql(q);
  const rows = await all();
  assert.equal(rows.length, 3);
  for (const e of rows) {
    assert.equal(e.excluded, "secret-looking text");
    assert.equal(e.statement, null);
    assert.equal(lib.liveStatement(store(), e), null);
  }
  const day = rows[0].day;
  assert.equal(existsSync(join(store(), "live", day, "blobs")), false, "no blob was written");
  const log = readFileSync(join(store(), "live", day, "log.jsonl"), "utf8");
  for (const word of ["hunter2", "Sup3r-s3cret", "abcdefghijklmnopqrstuvwxyz0123"]) assert.ok(!log.includes(word), `${word} is not in the log`);
});

test("a statement over the 1 MB cap is cut with a marker naming its true length; CRLF is kept byte for byte", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  const long = `INSERT INTO dbo.Big (a) VALUES ${Array.from({ length: 200_000 }, (_, i) => `(${i})`).join(", ")}`;
  assert.equal(lib.STATEMENT_CAP_BYTES, 1024 * 1024);
  assert.ok(Buffer.byteLength(long) > lib.STATEMENT_CAP_BYTES);
  await g.sql(long);
  const crlf = "CREATE TABLE dbo.Crlf (\r\n  a int\r\n);\r\n";
  await g.sql(crlf);
  const rows = await all();
  const big = rows.find((e) => e.objects.includes("dbo.Big"));
  assert.equal(big.truncated, true);
  assert.equal(big.statementBytes, Buffer.byteLength(long));
  const text = lib.liveStatement(store(), big);
  assert.ok(text.startsWith(long.slice(0, lib.STATEMENT_CAP_BYTES)));
  assert.match(text, new RegExp(`truncated at 1 MB; its full length was ${Buffer.byteLength(long)} bytes`));
  assert.ok(Buffer.byteLength(text) < lib.STATEMENT_CAP_BYTES + 200);
  const small = rows.find((e) => e.objects.includes("dbo.Crlf"));
  assert.equal(small.class, "CREATE");
  assert.equal(small.truncated, undefined);
  assert.equal(lib.liveStatement(store(), small), crlf, "the blob holds the statement exactly, CRLF included");
});

test("the audit file never contains the statement", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  await g.sql("UPDATE dbo.AuditProbe SET marker = 'zq-live-sql-marker-7731' WHERE id = 1");
  assert.equal((await all()).length, 1);
  const audit = readFileSync(AUDIT, "utf8");
  assert.match(audit, /governed-live-write/, "the write was audited");
  assert.ok(!audit.includes("zq-live-sql-marker-7731"), "raw SQL is never in the audit file");
  assert.ok(!audit.includes("AuditProbe"), "not even the object name");
});

test("history off: a live write records nothing and no live cleanup runs", async () => {
  reset(); setSwitch(false); managed("dev");
  const old = join(store(), "live", lib.dayOf(new Date(Date.now() - 40 * 86_400_000)));
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, "log.jsonl"), "");
  const g = load();
  await g.start();
  assert.equal((await g.sql("UPDATE dbo.T SET a = 1")).blocked, false);
  await cg.historySettled();
  assert.deepEqual(readdirSync(join(store(), "live")), [lib.dayOf(new Date(Date.now() - 40 * 86_400_000))], "nothing written, nothing removed");
  assert.equal(g.commands.history, undefined);
  // On: the same start removes it (so the check above can fail).
  setSwitch(true);
  const on = load();
  await on.start();
  await cg.historySettled();
  assert.equal(existsSync(old), false);
});

test("/history lists live rows with the retention line once; the window's read path shows the statement as a diff, no restore", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  const file = join(repo, "a.sql");
  writeFileSync(file, "x\n");
  const f1 = await lib.recordFileChange({ file, tool: "write", before: null, now: new Date(Date.now() - 3000) });
  await g.sql("MERGE INTO dbo.M AS t USING dbo.S AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = s.a;");
  writeFileSync(file, "y\n");
  const f2 = await lib.recordFileChange({ file, tool: "edit", before: Buffer.from("x\n"), now: new Date(Date.now() + 3000) });
  await g.handlers.session_start({ type: "session_start" }, g.ctx);
  await g.commands.history.handler("", g.ctx);
  const text = g.notices.at(-1).m;
  const lines = text.split("\n");
  assert.match(lines[2], /Live SQL dev\s+MERGE dbo\.M\s+on DevWH .*ok\s+\(coop cannot undo a live change\)/);
  assert.equal(lines.filter((l) => /Live SQL rows are kept for 30 days/.test(l)).length, 1, "said once");
  const rows = view.historyRows(repo, { on: true });
  assert.deepEqual(rows.data.entries.map((e) => e.kind), ["file", "live-sql", "file"]);
  assert.deepEqual([rows.data.entries[0].id, rows.data.entries[2].id], [f2.id, f1.id]);
  const live = rows.data.entries[1];
  assert.equal(live.environment, "dev");
  assert.equal(live.class, "MERGE");
  assert.equal(rows.data.liveNote, "Live SQL rows are kept for 30 days.");
  const d = view.historyDiff(repo, live.id, { on: true });
  assert.equal(d.data.statement, "MERGE INTO dbo.M AS t USING dbo.S AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = s.a;");
  assert.equal(d.data.diff, "@@ -0,0 +1,1 @@\n+MERGE INTO dbo.M AS t USING dbo.S AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = s.a;", "the first change to dbo.M: all new");
  assert.equal(lib.entryDiff(store(), lib.findEntry(store(), live.id)), null);
  // /history restore refuses it.
  await g.commands.history.handler(`restore ${live.id}`, g.ctx);
  assert.match(g.notices.at(-1).m, /cannot undo a live database change/);
});

// --- Retention (store level) -------------------------------------------------
const daysAgo = (n, now = new Date()) => lib.dayOf(new Date(now.getTime() - n * 86_400_000));
const makeDay = (s, day) => { const d = join(s, "live", day); mkdirSync(join(d, "blobs"), { recursive: true }); writeFileSync(join(d, "log.jsonl"), ""); return d; };

test("retention: a 31-day-old day folder goes, an 8-day-old one stays, month folders are untouched", async () => {
  reset();
  const s = store();
  const old = makeDay(s, daysAgo(31));
  const recent = makeDay(s, daysAgo(8));
  const month = join(s, "2020-01");
  mkdirSync(month, { recursive: true });
  writeFileSync(join(month, "log.jsonl"), "");
  const removed = await lib.pruneLiveDays(HISTORY, { days: 30 });
  assert.deepEqual(removed.map((r) => r.day), [daysAgo(31)]);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(recent), true);
  assert.equal(existsSync(month), true, "a month folder is the file-change history's, not the live limit's");
  // cleanup.days 7: the 8-day-old one goes too.
  await lib.pruneLiveDays(HISTORY, { days: 7 });
  assert.equal(existsSync(recent), false);
});

test("retention days: 30 by default, min(cleanup.days, 30), cleanup off keeps 30", () => {
  const cfg = join(root, "cfg-test");
  rmSync(cfg, { force: true });
  assert.equal(lib.configuredLiveRetentionDays(cfg), 30, "no config");
  for (const [days, want] of [[7, 7], [45, 30], [30, 30], [0, 30], ["x", 30], [1, 1]]) {
    writeFileSync(cfg, JSON.stringify({ cleanup: { days } }));
    assert.equal(lib.configuredLiveRetentionDays(cfg), want, `cleanup.days ${days}`);
  }
  writeFileSync(cfg, "{broken");
  assert.equal(lib.configuredLiveRetentionDays(cfg), 30);
});

test("retention never follows a link named like a day folder, or a linked live folder", { skip: process.platform === "win32" ? "symlinks need privileges; junctions are covered by Dirent.isSymbolicLink" : false }, async () => {
  reset();
  const s = store();
  const outside = join(root, "outside-day");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "keep.txt"), "keep\n");
  mkdirSync(join(s, "live"), { recursive: true });
  symlinkSync(outside, join(s, "live", daysAgo(60)), "dir");
  await lib.pruneLiveDays(HISTORY, { days: 30 });
  assert.equal(existsSync(join(outside, "keep.txt")), true, "nothing deleted through the link");
  assert.equal(existsSync(join(s, "live", daysAgo(60))), true, "the link itself is left alone");
  // A linked live folder: nothing in it is read or removed.
  const s2 = join(HISTORY, "other-12345678");
  const outsideLive = join(root, "outside-live");
  mkdirSync(join(outsideLive, daysAgo(60)), { recursive: true });
  writeFileSync(join(outsideLive, daysAgo(60), "log.jsonl"), "");
  mkdirSync(s2, { recursive: true });
  symlinkSync(outsideLive, join(s2, "live"), "dir");
  await lib.pruneLiveDays(HISTORY, { days: 30 });
  await lib.enforceCap(HISTORY, 0);
  assert.equal(existsSync(join(outsideLive, daysAgo(60), "log.jsonl")), true);
  assert.equal(lib.readEntries(s2).length, 0);
});

test("the 1 GB cap counts live day folders too, oldest first, never today", async () => {
  reset();
  const s = store();
  const now = new Date();
  const oldDay = makeDay(s, "2001-02-03");
  writeFileSync(join(oldDay, "blobs", "x.gz"), Buffer.alloc(4000));
  const month = join(s, "2001-03");
  mkdirSync(month, { recursive: true });
  writeFileSync(join(month, "log.jsonl"), Buffer.alloc(4000));
  const today = makeDay(s, lib.dayOf(now));
  writeFileSync(join(today, "blobs", "y.gz"), Buffer.alloc(4000));
  const removed = await lib.enforceCap(HISTORY, 6000, { now });
  assert.deepEqual(removed.map((r) => r.day || r.month), ["2001-02-03", "2001-03"]);
  assert.equal(existsSync(today), true);
  const st = await lib.historyStatus(HISTORY);
  assert.equal(st.liveDays, 1);
});

test("two writers appending to one day lose nothing", async () => {
  reset();
  const script = `import { recordLiveSql } from ${JSON.stringify(pathToFileURL(join(ROOT, "lib", "action-history.mjs")).href)};
for (let i = 0; i < 120; i++) await recordLiveSql({ cwd: ${JSON.stringify(repo)}, tool: "t", sql: "UPDATE dbo.T SET a = " + (i % 7) + " -- p" + process.pid, statementClass: "UPDATE", environment: "dev" });`;
  const run = () => new Promise((done) => spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "inherit", env: process.env }).on("exit", done));
  assert.deepEqual(await Promise.all([run(), run()]), [0, 0]);
  const rows = lib.readEntries(store(), { limit: Infinity });
  assert.equal(rows.length, 240);
  for (const e of rows) assert.ok(lib.liveStatement(store(), e), "every statement blob is readable");
});

test("support bundles (coop support, --incident, --export) never include the history folder", async () => {
  reset();
  await lib.recordLiveSql({ cwd: repo, tool: "t", sql: "UPDATE dbo.SupportProbe SET v = 'zq-support-marker-5521'", statementClass: "UPDATE", environment: "dev" });
  const out = join(root, "bundle.json");
  const r = spawnSync(process.execPath, [join(ROOT, "lib", "support-center-cli.mjs"), "--json", "--incident", "--export", out], { encoding: "utf8", env: process.env, timeout: 60_000 });
  const texts = [r.stdout || "", r.stderr || "", existsSync(out) ? readFileSync(out, "utf8") : ""];
  const support = join(PROFILE, "support");
  if (existsSync(support)) for (const f of readdirSync(support, { recursive: true })) {
    try { texts.push(readFileSync(join(support, String(f)), "utf8")); } catch { /* a folder */ }
  }
  assert.ok(existsSync(out), `the bundle was written (${r.stderr})`);
  for (const t of texts) {
    assert.ok(!t.includes("zq-support-marker-5521"), "no statement text");
    assert.ok(!t.includes("SupportProbe"), "no object name");
    assert.ok(!/[\\/]history[\\/]/.test(t), "no history folder path");
  }
});

// --- Round 2 (Neon's review) ------------------------------------------------------
const logText = (e) => readFileSync(join(store(), "live", e.day, "log.jsonl"), "utf8");
/** A row as the readers return it (with its day folder). */
const rowOf = (e) => lib.readEntries(store(), { limit: Infinity }).find((r) => r.id === e.id);

test("a [...] in a comment or string never becomes an object name; a secret-looking statement keeps no object names", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  const leaky = [
    "-- [Password=hunter2]\nUPDATE [dbo].[Cfg] SET a = 1",
    "UPDATE dbo.T SET v = '[Bearer eyJabcdefghij.klmnopqrstu.vwxyz012345]' WHERE id = 1; UPDATE [dbo].[T2] SET a = 1",
    "CREATE LOGIN [Password=hunter2] WITH PASSWORD = 'x'",
  ];
  for (const q of leaky) assert.equal((await g.sql(q)).blocked, false, q);
  const rows = await all();
  assert.equal(rows.length, 3);
  for (const e of rows) {
    assert.equal(e.excluded, "secret-looking text");
    assert.deepEqual(e.objects, [], "no object names from excluded text");
  }
  const log = logText(rows[0]);
  for (const word of ["hunter2", "Bearer", "eyJabcdefghij"]) assert.ok(!log.includes(word), `${word} is not in log.jsonl`);
});

test("object names come from real quoted identifiers only, in their own order", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  await g.sql("INSERT INTO [dbo].[T] ([col1]) VALUES (1); UPDATE [dbo].[T2] SET a = 1");
  await g.sql("-- see [ticket 12]\nUPDATE [dbo].[Cfg] SET b = '[x]' WHERE [id] = 1");
  await g.sql("UPDATE [dbo].[odd]]name] SET a = 1");
  const rows = await all();
  const byObj = (o) => rows.find((e) => e.objects.includes(o));
  assert.deepEqual(byObj("[dbo].[T]").objects, ["[dbo].[T]", "[dbo].[T2]"]);
  assert.deepEqual(byObj("[dbo].[Cfg]").objects, ["[dbo].[Cfg]"]);
  assert.deepEqual(byObj("[dbo].[odd]]name]").objects, ["[dbo].[odd]]name]"]);
});

test("ordinary statements are still stored (the secret rules do not catch everyday SQL)", async () => {
  reset(); setSwitch(true);
  for (const sql of ["UPDATE dbo.Users SET PasswordHash = HASHBYTES('SHA2_256', s) WHERE id = 1", "EXEC dbo.Load @Day = '2026-11-30', @Batch = 3", "INSERT INTO dbo.Notes (t) VALUES ('Basic plan')"]) {
    const e = rowOf(await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", sql }));
    assert.equal(e.excluded, undefined, sql);
    assert.equal(lib.liveStatement(store(), e), sql);
  }
});

test("a statement blob that inflates past the cap is not read (bounded gunzip)", async () => {
  reset(); setSwitch(true);
  const row = rowOf(await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", sql: "UPDATE dbo.T SET a = 1" }));
  assert.equal(lib.liveStatement(store(), row), "UPDATE dbo.T SET a = 1");
  writeFileSync(join(store(), "live", row.day, "blobs", `${row.statement}.gz`), gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x41)));
  assert.equal(lib.liveStatement(store(), row), null);
});

/** One call with its own input through tool_call and tool_result. */
async function callWith(g, input, toolName = "mcp") {
  const toolCallId = `w-${Math.random().toString(16).slice(2, 10)}`;
  const d = await g.handlers.tool_call({ type: "tool_call", toolName, toolCallId, input }, g.ctx);
  if (d && d.block) return { blocked: true, reason: String(d.reason) };
  await g.handlers.tool_result({ type: "tool_result", toolName, toolCallId, input, content: [], isError: false }, g.ctx);
  return { blocked: false, toolCallId };
}

test("/history restore refuses a live SQL row before reading its target as a file", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  await g.sql("UPDATE dbo.T SET a = 1");
  const [e] = await all();
  assert.equal(e.target, "DevWH");
  writeFileSync(join(repo, "DevWH"), Buffer.alloc(6 * 1024 * 1024, 0x41)); // a file named like the Warehouse, over 5 MB
  try {
    await g.commands.history.handler(`restore ${e.id}`, g.ctx);
    assert.match(g.notices.at(-1).m, /cannot undo a live database change/);
    assert.doesNotMatch(g.notices.at(-1).m, /over 5 MB/);
  } finally { rmSync(join(repo, "DevWH"), { force: true }); }
});

test("another MCP server's execute_query is not recorded as coop's Warehouse", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  const r = await callWith(g, { server: "other-sql", tool: "execute_query", args: JSON.stringify({ query: "UPDATE dbo.T SET a = 1" }) });
  assert.equal(r.blocked, false, r.reason);
  const [e] = await all();
  assert.equal(e.kind, "live-sql");
  assert.notEqual(e.target, "DevWH", "not named as the managed Warehouse");
  assert.equal(e.environment, "unknown", "not given the managed entry's environment");
  // The Warehouse name needs the same managed checks as the environment.
  const deps = (mcp) => ({ readText: () => JSON.stringify(mcp), agentDir: AGENT, token: () => undefined });
  const ev = { toolName: "mcp", input: sqlCall("UPDATE dbo.T SET a = 1") };
  const entry = { _coop_target: { environment: "dev", item_name: "DevWH" } };
  assert.equal(cg.sqlWriteItem(ev, deps({ mcpServers: { "fabric-sqlendpoint": entry }, _coop: { managed_servers: ["fabric-sqlendpoint"] } }), null), "DevWH");
  assert.equal(cg.sqlWriteItem(ev, deps({ mcpServers: { "fabric-sqlendpoint": entry }, _coop: { managed_servers: [] } }), null), null, "not in managed_servers");
  assert.equal(cg.sqlWriteItem(ev, deps({ mcpServers: { "fabric-sqlendpoint": entry, fabric_sqlendpoint: entry }, _coop: { managed_servers: ["fabric-sqlendpoint"] } }), null), null, "an alias collision");
  assert.equal(cg.sqlWriteItem({ toolName: "mcp", input: { server: "other-sql", tool: "execute_query", args: "{}" } }, deps({ mcpServers: { "fabric-sqlendpoint": entry }, _coop: { managed_servers: ["fabric-sqlendpoint"] } }), null), null, "another server");
});

test("the History view's retention line reads the config of the env its rows come from", async () => {
  reset(); setSwitch(true); // this process's config: no cleanup.days, so 30
  const home2 = join(root, "home2");
  mkdirSync(join(home2, ".coop"), { recursive: true });
  writeFileSync(join(home2, ".coop", "config"), JSON.stringify({ cleanup: { days: 7 } }));
  const env2 = { ...process.env, HOME: home2, USERPROFILE: home2, COOP_DIR: home2 };
  await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", sql: "UPDATE dbo.T SET a = 1", env: env2 });
  const rows = view.historyRows(repo, { on: true, env: env2 });
  assert.equal(rows.data.entries.length, 1);
  assert.equal(rows.data.liveNote, "Live SQL rows are kept for 7 days.");
});

test("executeSQL and the native fabric_sql_query fallback (project file sql_targets) are recorded too", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  const r1 = await callWith(g, { server: "fabric-sqlendpoint", tool: "executeSQL", args: JSON.stringify({ query: "UPDATE dbo.A SET a = 1" }) });
  assert.equal(r1.blocked, false, r1.reason);
  const contractDir = join(repo, ".coop");
  mkdirSync(contractDir, { recursive: true });
  writeFileSync(join(contractDir, "project.yml"), ["profile:", "  client: Contoso", "sql_targets:", "  default_environment: dev", "  dev:", "    kind: azure_sql", '    server: "contoso-dev.database.windows.net"', "    database: ContosoDevDW", ""].join("\n"));
  try {
    const n = load({ pick: "once" });
    await n.start();
    const r2 = await callWith(n, { query: "INSERT INTO dbo.B (a) VALUES (1)" }, "fabric_sql_query");
    assert.equal(r2.blocked, false, r2.reason);
    const rows = await all();
    const a = rows.find((e) => e.objects.includes("dbo.A"));
    assert.equal(a.tool, "fabric-sqlendpoint/executeSQL");
    assert.equal(a.target, "DevWH");
    assert.equal(a.environment, "dev");
    const b = rows.find((e) => e.objects.includes("dbo.B"));
    assert.equal(b.tool, "fabric_sql_query");
    assert.equal(b.target, "ContosoDevDW");
    assert.equal(b.environment, "dev");
    assert.equal(b.class, "INSERT");
  } finally { rmSync(contractDir, { recursive: true, force: true }); }
});

test("a prod write approved under a prod unlock is recorded as prod; a dev write that mentions prod stays dev", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load({ pick: "once" });
  await g.start();
  await g.sql("UPDATE dbo.T SET note = 'copied from prod' WHERE env = 'production'");
  const [dev] = await all();
  assert.equal(dev.environment, "dev");
  managed("production");
  const unlock = join(PROFILE, "prod-unlock.json");
  const now = Date.now();
  writeFileSync(unlock, JSON.stringify({ schema_version: 1, id: "a1b2c3d4", client: "Contoso", minutes: 30, created_at: new Date(now).toISOString(), expires_at: new Date(now + 30 * 60_000).toISOString() }));
  try {
    const p = load({ confirm: true });
    await p.start();
    const r = await p.sql("ALTER VIEW dbo.V AS SELECT 1 AS x");
    assert.equal(r.blocked, false, r.decision && r.decision.reason);
    const e = (await all()).find((x) => x.toolCallId === r.toolCallId);
    assert.equal(e.environment, "prod");
    assert.equal(e.approval, "production-desk");
    assert.equal(e.class, "ALTER");
  } finally { rmSync(unlock, { force: true }); managed("dev"); }
});

test("a multibyte statement over the 1 MB cap is cut on a character boundary", async () => {
  reset(); setSwitch(true);
  const sql = `INSERT INTO dbo.U (t) VALUES (N'${"é€😀".repeat(120_000)}')`;
  assert.ok(Buffer.byteLength(sql) > lib.STATEMENT_CAP_BYTES);
  const e = rowOf(await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", sql }));
  assert.equal(e.truncated, true);
  const text = lib.liveStatement(store(), e);
  assert.ok(!text.includes("�"), "no broken character");
  const kept = text.slice(0, text.indexOf("\n-- [coop: statement truncated"));
  assert.ok(sql.startsWith(kept));
  assert.ok(Buffer.byteLength(kept) <= lib.STATEMENT_CAP_BYTES && Buffer.byteLength(kept) > lib.STATEMENT_CAP_BYTES - 4);
});

test("the model is blocked from live/<day>/log.jsonl and its blobs/", async () => {
  reset(); setSwitch(true); managed("dev");
  const g = load();
  await g.start();
  await g.sql("UPDATE dbo.T SET a = 1");
  const [e] = await all();
  const dayDir = join(store(), "live", e.day);
  const tries = [
    ["read", { path: join(dayDir, "log.jsonl") }],
    ["read", { path: join(dayDir, "blobs", `${e.statement}.gz`) }],
    ["bash", { command: `cat ${join(dayDir, "log.jsonl")}` }],
    ["bash", { command: `ls ~/.coop/history/*/live/${e.day}/blobs/` }],
    ["write", { path: join(dayDir, "log.jsonl"), content: "x" }],
  ];
  for (const [tool, input] of tries) {
    const r = await callWith(g, input, tool);
    assert.equal(r.blocked, true, `${tool} ${JSON.stringify(input)}`);
    assert.match(r.reason, /change history/);
  }
});

// --- Round 3: keep the literal values; a live row is a diff that takes comments --

/** A long CASE and CTE body, multi-line with CRLF: an ordinary reporting definition. */
function longDefinition(name = "dbo.vCustomer", extra = "") {
  const cases = Array.from({ length: 400 }, (_, i) => `    WHEN c.StatusCode = ${i} THEN N'Status ${i} (d365 code ${1000 + i})'`).join("\r\n");
  return [
    `CREATE OR ALTER VIEW ${name} AS`,
    "WITH active AS (",
    "  SELECT c.CustomerKey, c.Name, c.Email, c.StartDate",
    "  FROM stg.d365_Customer AS c",
    "  WHERE c.Status <> 'Retired' AND c.StartDate >= '2024-01-01' AND c.Email <> 'a@b.com'",
    ")",
    "SELECT a.CustomerKey, a.Name, -- O'Brien and Zoë stay as written",
    "  CASE",
    cases,
    "    ELSE N'Unknown' END AS StatusName,",
    `  CAST(12.50 AS decimal(9, 2)) AS Fee${extra}`,
    "FROM active AS a;",
    "",
  ].join("\r\n");
}

test("ordinary SQL with literals is stored in full, byte for byte, and comes back identical from the History view", async () => {
  reset(); setSwitch(true);
  const statements = [
    longDefinition(),
    "UPDATE dbo.Employee SET Status = 'Retired', LeftOn = '2026-11-30', Email = 'a@b.com' WHERE Name = N'José O''Brien' AND EmployeeId = 1042;",
    "EXEC dbo.LoadCustomer @CustomerKey = 1001, @SourceKey = 7, @Day = '2026-11-30';",
    "MERGE dbo.DimDate AS t\r\nUSING stg.Date AS s ON t.DateKey = s.DateKey\r\nWHEN NOT MATCHED THEN INSERT (DateKey, Label) VALUES (s.DateKey, 'FY27 Q2');\r\n",
  ];
  assert.ok(Buffer.byteLength(statements[0]) > 8 * 1024, "the definition is past the old 8 KB cap");
  for (const sql of statements) {
    const e = rowOf(await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", target: "DevWH", statementClass: "ALTER", objects: ["dbo.X"], sql }));
    assert.equal(e.excluded, undefined, sql.slice(0, 60));
    assert.equal(e.truncated, undefined);
    assert.equal(e.statementBytes, Buffer.byteLength(sql));
    assert.equal(lib.liveStatement(store(), e), sql, "the blob holds it exactly");
    assert.equal(view.historyDiff(repo, e.id, { on: true }).data.statement, sql, "the History view (and so Copy) gets it exactly");
  }
});

test("the backstop is hasSecretText plus the connection-string test on the raw text, nothing more", async () => {
  reset(); setSwitch(true);
  for (const sql of ["UPDATE dbo.Cfg SET c = 'jdbc:sqlserver://x;user=sa'", "UPDATE dbo.Cfg SET c = 'Data Source=x;Initial Catalog=y;'", "UPDATE dbo.Cfg SET c = 'Authorization: Bearer abc'", "UPDATE dbo.Cfg SET api_key = 'q9Zx7Lm2'", "-- token=ghp_abcdefghijklmnopqrstuvwxyz0123\nUPDATE dbo.T SET a = 1"]) {
    assert.equal(lib.statementExclusion(sql), "secret-looking text", sql);
  }
  // The round-2 SQL denylist is gone: these are stored as written.
  for (const sql of ["EXEC dbo.Load @CustomerKey = 1001", "EXEC sp_addlogin 'app', 'x'", "UPDATE dbo.T SET c = ENCRYPTBYPASSPHRASE('k', c)"]) {
    assert.equal(lib.statementExclusion(sql), "", sql);
  }
});

test("a statement over the cap with secret-looking text past the cut is excluded, not stored cut", async () => {
  reset(); setSwitch(true);
  const sql = `${longDefinition().repeat(Math.ceil(lib.STATEMENT_CAP_BYTES / Buffer.byteLength(longDefinition())) + 1)}\r\n-- conn: Server=tcp:x.database.windows.net;Password=hunter2;`;
  assert.ok(sql.indexOf("hunter2") > lib.STATEMENT_CAP_BYTES, "the secret is past the cut");
  const e = rowOf(await lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", statementClass: "ALTER", objects: ["dbo.vCustomer"], sql }));
  assert.equal(e.excluded, "secret-looking text");
  assert.equal(e.statement, null);
  assert.equal(e.truncated, undefined, "no truncation marker for text that was not stored");
  assert.deepEqual(e.objects, []);
  assert.equal(existsSync(join(store(), "live", e.day, "blobs")), false, "no blob was written");
  assert.ok(!logText(e).includes("hunter2"));
  assert.match(lib.historyLines([e])[0], /statement not kept: secret-looking text/);
});

test("a live row is a diff: against the newest earlier live change to the same objects, else all new", async () => {
  reset(); setSwitch(true);
  let t = Date.now() - 60_000;
  const rec = (statementClass, objects, sql, extra = {}) => lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", target: "DevWH", statementClass, objects, sql, now: new Date(t += 1000), ...extra });
  const v1 = longDefinition();
  const first = await rec("CREATE", ["dbo.vCustomer"], v1);
  await rec("UPDATE", ["dbo.vCustomer"], "UPDATE dbo.vCustomer SET a = 1"); // not a definition: skipped
  await rec("ALTER", ["dbo.vOther"], "ALTER VIEW dbo.vOther AS SELECT 1 AS x"); // other objects: skipped
  const v2 = longDefinition("[dbo].[vCustomer]", ",\r\n  a.Email");
  const second = await rec("ALTER", ["[dbo].[vCustomer]"], v2);
  const v3 = v2.replace("'Retired'", "'Retired', 'Closed'");
  const third = await rec("ALTER", ["DBO.VCUSTOMER"], v3);
  const d1 = view.historyDiff(repo, first.id, { on: true }).data;
  assert.equal(d1.compared, "first recorded live change to these objects");
  assert.match(d1.diff, /^@@ -0,0 \+1,\d+ @@\n\+CREATE OR ALTER VIEW dbo\.vCustomer AS\n/);
  assert.equal(d1.diff.split("\n").slice(1).map((l) => l.slice(1)).join("\n"), v1.replace(/\r\n/g, "\n").replace(/\n$/, ""), "every line, all added");
  const d2 = view.historyDiff(repo, second.id, { on: true }).data;
  assert.match(d2.compared, new RegExp(`^compared with the earlier live change on \\[dbo\\]\\.\\[vCustomer\\] at .+ \\(change ${first.id}\\)$`));
  assert.equal(d2.against, first.id);
  assert.equal(d2.diff, unifiedDiffOf(v1, v2));
  assert.match(d2.diff, /^-CREATE OR ALTER VIEW dbo\.vCustomer AS$/m);
  assert.match(d2.diff, /^\+  a\.Email$/m);
  const d3 = view.historyDiff(repo, third.id, { on: true }).data;
  assert.equal(d3.against, second.id, "the newest earlier row wins");
  assert.equal(d3.diff, unifiedDiffOf(v2, v3));
  assert.equal(d3.diff.split("\n").filter((l) => /^[-+]/.test(l)).length, 2, "only the changed line");
  assert.equal(d3.statement, v3);
  // The audit file still never contains SQL.
  assert.ok(!existsSync(AUDIT) || !readFileSync(AUDIT, "utf8").includes("Retired"));
});

const { unifiedDiff: unifiedDiffOf } = await import(pathToFileURL(join(ROOT, "lib", "text-diff.mjs")).href);

test("an earlier change whose text was not kept says so; a statement past the file diff limit degrades like a file", async () => {
  reset(); setSwitch(true);
  let t = Date.now() - 60_000;
  const rec = (sql, objects = ["dbo.vSecret"]) => lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", statementClass: "ALTER", objects, sql, now: new Date(t += 1000) });
  const hidden = await rec("ALTER VIEW dbo.vSecret AS SELECT 'Password=hunter2' AS c");
  const next = await rec("ALTER VIEW dbo.vSecret AS SELECT 1 AS c");
  assert.equal(hidden.excluded, "secret-looking text");
  // An excluded row keeps no objects, so it is never matched: the next one is first.
  assert.equal(view.historyDiff(repo, next.id, { on: true }).data.compared, "first recorded live change to these objects");
  // The earlier statement's blob is gone (its day expired): said, and all new.
  const gone1 = await rec("ALTER VIEW dbo.vGone AS SELECT 1 AS c", ["dbo.vGone"]);
  const gone2 = await rec("ALTER VIEW dbo.vGone AS SELECT 2 AS c", ["dbo.vGone"]);
  rmSync(join(store(), "live", rowOf(gone1).day, "blobs", `${gone1.statement}.gz`));
  const g2 = view.historyDiff(repo, gone2.id, { on: true }).data;
  assert.match(g2.compared, new RegExp(`earlier live change on dbo\\.vGone at .+ \\(change ${gone1.id}\\) is no longer kept, so the whole statement shows as new$`));
  assert.match(g2.diff, /^@@ -0,0 \+1,1 @@\n\+ALTER VIEW dbo\.vGone AS SELECT 2 AS c$/);
  const big = `CREATE VIEW dbo.vBig AS SELECT ${Array.from({ length: 40_000 }, (_, i) => `${i} AS c${i}`).join(",\n")}`;
  assert.ok(Buffer.byteLength(big) > 512 * 1024 && Buffer.byteLength(big) < lib.STATEMENT_CAP_BYTES);
  const e = await rec(big, ["dbo.vBig"]);
  const d = view.historyDiff(repo, e.id, { on: true }).data;
  assert.equal(d.tooLarge, true, "over the new-file limit: too large, like a file");
  assert.equal(d.diff, "");
  assert.equal(d.statement, big, "Copy still has the whole statement");
});

test("pi-mcp-adapter's server-less prefixed proxy call is coop's managed Warehouse (Neon r2 Minor 3)", async () => {
  reset(); setSwitch(true); managed("dev");
  const deps = { readText: () => readFileSync(MANAGED, "utf8"), agentDir: AGENT, token: () => undefined };
  const ev = { toolName: "mcp", input: { tool: "fabric_sqlendpoint_execute_query", args: JSON.stringify({ query: "UPDATE dbo.T SET a = 1" }) } };
  assert.equal(cg.sqlWriteItem(ev, deps, null), "DevWH");
  const g = load({ pick: "once" });
  await g.start();
  const r = await callWith(g, ev.input);
  assert.equal(r.blocked, false, r.reason);
  const [e] = await all();
  assert.equal(e.target, "DevWH");
  assert.equal(e.environment, "dev");
});

// --- Round 4 (Neon round 3): the diff/comments path ---------------------------

/** A several-thousand-line reporting view (~300 KB), as one live statement. */
function bigView(name = "dbo.vBig") {
  return [`CREATE VIEW ${name} AS SELECT`, ...Array.from({ length: 6000 }, (_, i) => `  CASE WHEN c.StatusCode = ${i} THEN N'Status ${i}' END AS s${i},`), "  1 AS z FROM stg.T;", ""].join("\n");
}

test("an all-new or DROP <-> large CREATE live statement diffs in linear time, all added / all removed (Neon r3 Major 1)", async () => {
  reset(); setSwitch(true);
  let t = Date.now() - 60_000;
  const rec = (statementClass, objects, sql) => lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", target: "DevWH", statementClass, objects, sql, now: new Date(t += 1000) });
  const big = bigView();
  const lines = big.replace(/\n$/, "").split("\n");
  assert.ok(Buffer.byteLength(big) > 300 * 1024 && Buffer.byteLength(big) < 512 * 1024 && lines.length > 5000, "several thousand lines, ~300 KB, under the new-file limit");
  const fresh = await rec("CREATE", ["dbo.vNew"], big.replace("dbo.vBig", "dbo.vNew"));
  const drop1 = await rec("DROP", ["dbo.vBig"], "DROP VIEW dbo.vBig;");
  const created = await rec("CREATE", ["dbo.vBig"], big);
  const dropped = await rec("DROP", ["dbo.vBig"], "DROP VIEW dbo.vBig;");
  const rss0 = process.resourceUsage().maxRSS;
  const start = process.hrtime.bigint();
  const d1 = view.historyDiff(repo, fresh.id, { on: true }).data;
  const d2 = view.historyDiff(repo, created.id, { on: true }).data;
  const d3 = view.historyDiff(repo, dropped.id, { on: true }).data;
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  const grewMb = (process.resourceUsage().maxRSS - rss0) / 1024;
  assert.ok(ms < 2000, `three diffs took ${ms.toFixed(0)} ms (ceiling 2 s)`);
  assert.ok(grewMb < 150, `peak memory grew ${grewMb.toFixed(0)} MB (an O(N^2) edit trace is ~300 MB)`);
  assert.equal(d1.compared, "first recorded live change to these objects");
  assert.equal(d1.diff, [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l.replace("dbo.vBig", "dbo.vNew")}`)].join("\n"));
  assert.equal(d2.against, drop1.id);
  assert.equal(d2.diff, ["@@ -1,1 +1," + lines.length + " @@", "-DROP VIEW dbo.vBig;", ...lines.map((l) => `+${l}`)].join("\n"));
  assert.equal(d2.diff, unifiedDiffOf("DROP VIEW dbo.vBig;", big), "the same text unifiedDiff gives");
  assert.equal(d3.against, created.id);
  assert.equal(d3.diff, [`@@ -1,${lines.length} +1,1 @@`, ...lines.map((l) => `-${l}`), "+DROP VIEW dbo.vBig;"].join("\n"));
});

test("the earlier change is the last SUCCEEDED one on the same environment and target (Neon r3 Major 2)", async () => {
  reset(); setSwitch(true);
  let t = Date.now() - 60_000;
  const rec = (environment, target, sql, extra = {}) => lib.recordLiveSql({ cwd: repo, tool: "t", environment, target, statementClass: "ALTER", objects: ["dbo.vCustomer"], sql, now: new Date(t += 1000), ...extra });
  const prod1 = await rec("prod", "ProdWH", "ALTER VIEW dbo.vCustomer AS SELECT 1 AS a");
  const dev1 = await rec("dev", "DevWH", "ALTER VIEW dbo.vCustomer AS SELECT 2 AS a");
  const prod2 = await rec("prod", "ProdWH", "ALTER VIEW dbo.vCustomer AS SELECT 2 AS a");
  const p2 = view.historyDiff(repo, prod2.id, { on: true }).data;
  assert.equal(p2.against, prod1.id, "prod diffs against prod's previous definition, not the dev run just before");
  assert.match(p2.diff, /^-ALTER VIEW dbo\.vCustomer AS SELECT 1 AS a$/m);
  assert.equal(view.historyDiff(repo, dev1.id, { on: true }).data.compared, "first recorded live change to these objects", "dev's first change is first on dev");
  // Same environment, another warehouse: not the same object.
  const other = await rec("prod", "ProdWH2", "ALTER VIEW dbo.vCustomer AS SELECT 3 AS a");
  assert.equal(view.historyDiff(repo, other.id, { on: true }).data.compared, "first recorded live change to these objects");
  // A failed ALTER, then the fixed one: the fixed one skips the failed attempt.
  const failed = await rec("prod", "ProdWH", "ALTER VIEW dbo.vCustomer AS SELEC 3 AS a", { isError: true });
  const fixed = await rec("prod", "ProdWH", "ALTER VIEW dbo.vCustomer AS SELECT 3 AS a");
  assert.equal(view.historyDiff(repo, fixed.id, { on: true }).data.against, prod2.id, "skips the intervening error row");
  // Opening the failed row still diffs against the last succeeded change.
  const f = view.historyDiff(repo, failed.id, { on: true }).data;
  assert.equal(f.against, prod2.id);
  assert.match(f.diff, /^\+ALTER VIEW dbo\.vCustomer AS SELEC 3 AS a$/m);
  assert.equal(lib.earlierLiveChange(store(), rowOf(fixed)).id, prod2.id);
});

test("the earlier change is found across day folders; an expired day folder simply gives the first recorded change", async () => {
  reset(); setSwitch(true);
  const day = 86_400_000;
  const rec = (sql, ago) => lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", target: "DevWH", statementClass: "ALTER", objects: ["dbo.vDays"], sql, now: new Date(Date.now() - ago) });
  const old = await rec("ALTER VIEW dbo.vDays AS SELECT 1 AS a", 3 * day);
  const now = await rec("ALTER VIEW dbo.vDays AS SELECT 2 AS a", 0);
  assert.notEqual(rowOf(old).day, rowOf(now).day);
  const d = view.historyDiff(repo, now.id, { on: true }).data;
  assert.equal(d.against, old.id, "found in an older day folder");
  assert.match(d.diff, /^-ALTER VIEW dbo\.vDays AS SELECT 1 AS a\n\+ALTER VIEW dbo\.vDays AS SELECT 2 AS a$/m);
  rmSync(join(store(), "live", rowOf(old).day), { recursive: true, force: true });
  const g = view.historyDiff(repo, now.id, { on: true }).data;
  assert.equal(g.compared, "first recorded live change to these objects");
  assert.equal(g.against, "");
  assert.equal(g.diff, "@@ -0,0 +1,1 @@\n+ALTER VIEW dbo.vDays AS SELECT 2 AS a");
});

test("the connection-string test is linear on a large statement without ';', and still excludes a real connection string (Neon r3 Minor 4)", () => {
  const sql = `UPDATE dbo.T SET a = 1 WHERE ${"Server = 1 AND Uid = 2 AND ".repeat(40_000)}1 = 1`;
  assert.ok(sql.length > 1024 * 1024);
  const start = process.hrtime.bigint();
  assert.equal(lib.statementExclusion(sql), "");
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 2000, `took ${ms.toFixed(0)} ms (ceiling 2 s)`);
  for (const conn of ["Server=tcp:x.database.windows.net,1433;Initial Catalog=dw;", "-- conn: Data Source=x;User ID=app;", `UPDATE dbo.Cfg SET c = 'Uid=app;' ${"x".repeat(2_000_000)}`]) {
    assert.equal(lib.statementExclusion(conn), "secret-looking text", conn.slice(0, 60));
  }
});

test("a leading byte-order mark is left out of the live diff; the statement stays byte for byte (Neon r3 Minor 5)", async () => {
  reset(); setSwitch(true);
  let t = Date.now() - 60_000;
  const rec = (sql) => lib.recordLiveSql({ cwd: repo, tool: "t", environment: "dev", target: "DevWH", statementClass: "ALTER", objects: ["dbo.vBom"], sql, now: new Date(t += 1000) });
  const v1 = "ALTER VIEW dbo.vBom AS\r\nSELECT 1 AS a;\r\n";
  const v2 = `\uFEFF${v1}`;
  const first = await rec(v2);
  const second = await rec(v1);
  const v3 = `\uFEFF${v1.replace("1 AS a", "2 AS a")}`;
  const third = await rec(v3);
  assert.equal(lib.liveStatement(store(), rowOf(first)), v2, "stored with its BOM, byte for byte");
  const d1 = view.historyDiff(repo, first.id, { on: true }).data;
  assert.equal(d1.statement, v2, "the statement (and so Copy) keeps the BOM");
  assert.equal(d1.diff, "@@ -0,0 +1,2 @@\n+ALTER VIEW dbo.vBom AS\n+SELECT 1 AS a;", "no BOM in a diff line");
  const d2 = view.historyDiff(repo, second.id, { on: true }).data;
  assert.equal(d2.diff, "", "a BOM-only change is not an invisible -/+ pair");
  assert.match(d2.compared, /: no lines changed$/);
  const d3 = view.historyDiff(repo, third.id, { on: true }).data;
  assert.equal(d3.diff, "@@ -1,2 +1,2 @@\n ALTER VIEW dbo.vBom AS\n-SELECT 1 AS a;\n+SELECT 2 AS a;");
  assert.equal(d3.statement, v3);
});
