// Change history (FEATURES-DESIGN CW2) in the window: the Changes pane's History
// view, mounted on the live fake DOM, with coop.history / coop.historyDiff
// answered by the main process's own read path (desktop/lib/history-view.mjs)
// over a real store written by lib/action-history.mjs.
//   node tests/history-pane.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-cw2-pane-")));
const HOME = join(root, "home");
const env = { ...process.env, HOME, USERPROFILE: HOME, COOP_DIR: HOME };
Object.assign(process.env, { HOME, USERPROFILE: HOME, COOP_DIR: HOME });
const repo = join(root, "w");
mkdirSync(join(repo, "sql"), { recursive: true });
spawnSync("git", ["init", "-q", repo]);

const lib = await import("../lib/action-history.mjs");
const view = await import("../desktop/lib/history-view.mjs");
const liveDom = await import("./fixtures/fake-dom.mjs");
const { mountChanges, historyOn, commentsOn, restorePrompt, historyRegisteredIn } = await import("../desktop/renderer/pane-changes.mjs");

let n = 0;
let failed = 0;
/** The new-side lines the diff viewer draws, as text. */
const diffLines = (box) => box.querySelectorAll("[data-line]").map((r) => (r.querySelector(".diff-text") || r).textContent);
// Each check reports on its own, so one failure does not hide the next.
const check = async (name, fn) => {
  try { await fn(); n++; console.log(`  ✓ ${name}`); } catch (error) { failed++; console.log(`  ✗ ${name}\n    ${String(error && error.message || error).split("\n")[0]}`); }
};

// A real store: two edits of one file, one data extract (not kept), one record-only line.
const file = join(repo, "sql", "v.sql");
writeFileSync(file, "SELECT 1\nFROM a\n");
let before = readFileSync(file);
writeFileSync(file, "SELECT 1\nFROM b\n");
const e1 = await lib.recordFileChange({ file, tool: "edit", before, approval: "none-needed", session: "s1", env });
before = readFileSync(file);
writeFileSync(file, "SELECT 2\nFROM b\n");
const e2 = await lib.recordFileChange({ file, tool: "edit", before, approval: "asked-once", session: "s1", env });
writeFileSync(join(repo, "out.csv"), "a,b\n");
const e3 = await lib.recordFileChange({ file: join(repo, "out.csv"), tool: "write", before: null, session: "s1", env });
const e4 = await lib.recordCallOnly({ cwd: repo, tool: "bash", approval: "asked-once", label: "rm -rf", env });

await check("the main process's read path: off answers nothing; on lists newest first and gives one change's diff", () => {
  assert.equal(view.historyRows(repo, { on: false, env }).success, false);
  assert.equal(view.historyDiff(repo, e1.id, { on: false, env }).success, false);
  const rows = view.historyRows(repo, { on: true, env });
  assert.deepEqual(rows.data.entries.map((e) => e.id), [e4.id, e3.id, e2.id, e1.id]);
  assert.ok(rows.data.entries.every((e) => !("before" in e) && !("after" in e)), "rows carry no blob names or content");
  assert.equal(view.historyDiff(repo, e1.id, { on: true, env }).data.diff, "@@ -1,2 +1,2 @@\n SELECT 1\n-FROM a\n+FROM b");
  assert.match(view.historyDiff(repo, e3.id, { on: true, env }).data.error, /content was not kept \(data file\)/);
  assert.match(view.historyDiff(repo, e4.id, { on: true, env }).data.error, /not restorable here/);
  assert.equal(view.historyDiff(repo, "ffffffff", { on: true, env }).success, false);
  assert.equal(view.historyOnIn({ ok: true, features: [{ key: "history", on: true }] }), true);
  for (const v of [undefined, {}, { ok: false, features: [{ key: "history", on: true }] }, { ok: true, features: [{ key: "history", on: "true" }] }]) assert.equal(view.historyOnIn(v), false);
});

await check("the window's feature view (desktop/lib/features-view.mjs, what desktop/main.mjs sends) and the renderer's helpers agree with Node: no config on, explicit false off, a broken config off", async () => {
  const { featureViewFor } = await import("../desktop/lib/features-view.mjs");
  const { featureEnabled } = await import("../lib/features.mjs");
  const cfgDir = join(root, "features-view", ".coop");
  mkdirSync(cfgDir, { recursive: true });
  const cfg = join(cfgDir, "config");
  const agree = (v, label) => {
    for (const [key, renderer] of [["history", historyOn], ["comments", commentsOn]]) {
      assert.equal(renderer(v), featureEnabled(key, cfg), `${label}: the renderer's ${key} switch matches lib/features.mjs`);
    }
    assert.equal(view.historyOnIn(v), historyOn(v), `${label}: the main process's history switch matches the renderer's`);
  };
  let v = featureViewFor(cfg);
  assert.equal(v.ok, true);
  assert.equal(historyOn(v), true, "no config: Change history on (the default)");
  assert.equal(commentsOn(v), true, "no config: Diff review comments on (the default)");
  assert.equal(v.features.find((f) => f.key === "sql-source").on, false, "no config: SQL source control off (the default)");
  agree(v, "no config");
  writeFileSync(cfg, JSON.stringify({ features: { history: false, comments: false } }));
  v = featureViewFor(cfg);
  assert.equal(historyOn(v), false, "explicit false: Change history off");
  assert.equal(commentsOn(v), false, "explicit false: Diff review comments off");
  agree(v, "explicit false");
  for (const broken of ["{broken", "[{}]"]) {
    writeFileSync(cfg, broken);
    v = featureViewFor(cfg);
    assert.equal(v.ok, false, `${broken}: the view says the config is unreadable`);
    assert.equal(historyOn(v), false, `${broken}: Change history off (fail safe)`);
    assert.equal(commentsOn(v), false, `${broken}: Diff review comments off (fail safe)`);
    agree(v, broken);
  }
  rmSync(cfg);
  mkdirSync(cfg);
  v = featureViewFor(cfg);
  assert.equal(v.ok, false, "a directory at the config path: unreadable");
  assert.equal(historyOn(v) || commentsOn(v), false, "a directory at the config path: off (fail safe)");
});

function pane(on, { registered = true, repos = [{ id: "", label: "w", rel: "" }], current = "" } = {}) {
  const dom = liveDom.installLiveDom();
  const box = new liveDom.FakeElement("div");
  dom.body.append(box);
  const h = { on, registered, prompts: [], asked: [] };
  const coop = {
    changes: async () => ({ success: true, data: { repos, current, repo: true, files: [{ path: "sql/v.sql", status: "modified", added: 1, removed: 1 }], drafts: [], draftsDir: "" } }),
    changeDiff: async () => ({ success: true, data: { diff: "@@ -1 +1 @@\n-a\n+b" } }),
    history: async () => { h.asked.push("history"); return view.historyRows(repo, { on: h.on, env }); },
    historyDiff: async (id) => view.historyDiff(repo, id, { on: h.on, env }),
    openInEditor: async () => ({ success: true, data: {} }),
  };
  h.api = mountChanges(box, {}, { coop, cwd: () => repo, setPrompt: (t) => h.prompts.push(t), getPrompt: () => "", commentsOn: () => true, historyOn: () => h.on, historyRegistered: () => h.registered });
  return Object.assign(h, { dom, box, q: (s) => box.querySelector(s), all: (s) => box.querySelectorAll(s) });
}

await check("off: no History switch, the pane is the Uncommitted list as before, the store is never read", async () => {
  const h = pane(false);
  await h.dom.settle();
  assert.equal(h.q(".change-views"), null);
  assert.equal(h.all(".history-row").length, 0);
  assert.equal(h.all(".change-file").length, 1);
  assert.deepEqual(h.asked, []);
});

await check("on: History lists coop's changes, a row shows its diff, Restore fills the prompt (the person sends it)", async () => {
  const h = pane(true);
  await h.dom.settle();
  const tabs = h.q(".change-views").querySelectorAll("button");
  assert.deepEqual(tabs.map((b) => b.textContent), ["Uncommitted", "History"]);
  h.dom.click(tabs[1]);
  await h.dom.settle();
  const rows = h.all(".history-row");
  assert.equal(rows.length, 4);
  assert.match(h.q(".pane-summary").textContent, /^4 changes coop made in this repository, newest first/);
  // The newest (record-only) is selected first: no diff, no Restore.
  assert.equal(h.q(".change-restore"), null);
  assert.match(h.q(".change-diff").textContent, /not restorable here/);
  // The second edit: its diff, and Restore.
  h.dom.click(rows[2]);
  await h.dom.settle();
  assert.match(h.q(".change-head").textContent, new RegExp(`sql/v\\.sql \\(change ${e2.id}`));
  assert.ok(h.q("[data-line]"), "the diff is drawn by the existing diff view");
  assert.match(h.q(".change-diff").textContent, /SELECT 2/);
  // A click on a line of a recorded change opens no comment or Fix form.
  h.dom.click(h.q("[data-line]"));
  assert.equal(h.q(".fix-line"), null);
  h.dom.click(h.q(".change-restore"));
  assert.deepEqual(h.prompts, [`/history restore ${e2.id}`]);
  // The data extract: no diff, no Restore.
  h.dom.click(rows[1]);
  await h.dom.settle();
  assert.equal(h.q(".change-restore"), null);
  assert.match(h.q(".change-diff").textContent, /content was not kept/);
  // Back to Uncommitted.
  h.dom.click(h.q(".change-views").querySelectorAll("button")[0]);
  await h.dom.settle();
  assert.equal(h.all(".history-row").length, 0);
  assert.equal(h.all(".change-file").length, 1);
});

await check("turned off in Settings while History shows: the switch goes and the pane returns to Uncommitted", async () => {
  const h = pane(true);
  await h.dom.settle();
  h.dom.click(h.q(".change-views").querySelectorAll("button")[1]);
  await h.dom.settle();
  assert.equal(h.all(".history-row").length, 4);
  h.on = false;
  h.dom.window.dispatchEvent(new CustomEvent("coop:features"));
  await h.dom.settle();
  assert.equal(h.q(".change-views"), null);
  assert.equal(h.all(".history-row").length, 0);
  assert.equal(h.all(".change-file").length, 1);
});

await check("the Restore prompt carries only the id", () => {
  assert.equal(restorePrompt("ab12cd34"), "/history restore ab12cd34");
  assert.equal(restorePrompt("ab12; rm -rf /"), "/history restore ab12f");
  assert.equal(historyOn({ ok: true, features: [{ key: "history", on: true }] }), true);
  assert.equal(historyOn({ ok: true, features: [{ key: "history", on: false }] }), false);
});

// --- Fix round (Neon's review B1, B2) --------------------------------------------

await check("B2: on, but /history not registered in this coop (turned on after it started): no Restore, a note to restart", async () => {
  const h = pane(true, { registered: false });
  await h.dom.settle();
  h.dom.click(h.q(".change-views").querySelectorAll("button")[1]);
  await h.dom.settle();
  h.dom.click(h.all(".history-row")[2]);
  await h.dom.settle();
  assert.equal(h.q(".change-restore"), null, "no Restore: /history would go to the model as a prompt");
  assert.match(h.q(".change-restore-note").textContent, /run \/new or restart coop/);
  assert.deepEqual(h.prompts, []);
  // Pi's command list decides it.
  assert.equal(historyRegisteredIn([{ name: "approvals" }, { name: "history", source: "extension" }]), true);
  for (const c of [undefined, [], [{ name: "approvals" }], [null]]) assert.equal(historyRegisteredIn(c), false);
});

await check("B1: Restore names the repository the pane picked (a file's history is in its own repository)", async () => {
  const h = pane(true, { repos: [{ id: "", label: "w", rel: "" }, { id: "sqlA", label: "sqlA", rel: "sqlA" }], current: "sqlA" });
  await h.dom.settle();
  h.dom.click(h.q(".change-views").querySelectorAll("button")[1]);
  await h.dom.settle();
  h.dom.click(h.all(".history-row")[2]);
  await h.dom.settle();
  h.dom.click(h.q(".change-restore"));
  assert.deepEqual(h.prompts, [`/history restore ${e2.id} sqlA`]);
  assert.equal(restorePrompt("ab12cd34", "../other repo\n"), "/history restore ab12cd34 ../other repo");
});

await check("a CRLF-only change says so instead of an empty diff", async () => {
  const f = join(repo, "sql", "crlf.sql");
  writeFileSync(f, "a\nb\n");
  const b0 = readFileSync(f);
  writeFileSync(f, "a\r\nb\r\n");
  const e = await lib.recordFileChange({ file: f, tool: "write", before: b0, env });
  assert.match(view.historyDiff(repo, e.id, { on: true, env }).data.error, /No lines changed: only line endings \(CRLF\/LF\) changed/);
});

await check("a live SQL row: labelled Live SQL with environment, class, objects and ok/error; its statement with Copy, no Restore", async () => {
  const repo2 = join(root, "live-repo");
  mkdirSync(repo2, { recursive: true });
  spawnSync("git", ["init", "-q", repo2]);
  const sql = "UPDATE dbo.Customer\r\nSET a = 1;\r\n";
  const f = join(repo2, "a.sql");
  writeFileSync(f, "x\n");
  const older = await lib.recordFileChange({ file: f, tool: "write", before: null, env, now: new Date(Date.now() - 5000) });
  const live = await lib.recordLiveSql({ cwd: repo2, tool: "fabric-sqlendpoint/execute_query", approval: "session-grant", environment: "dev", target: "DevWH", statementClass: "UPDATE", objects: ["dbo.Customer"], sql, env });
  const dom = liveDom.installLiveDom();
  const box = new liveDom.FakeElement("div");
  dom.body.append(box);
  const copied = [];
  const prompts = [];
  const coop = {
    changes: async () => ({ success: true, data: { repos: [{ id: "", label: "live-repo", rel: "" }], current: "", repo: true, files: [], drafts: [], draftsDir: "" } }),
    changeDiff: async () => ({ success: true, data: { diff: "" } }),
    history: async () => view.historyRows(repo2, { on: true, env }),
    historyDiff: async (id) => view.historyDiff(repo2, id, { on: true, env }),
    copy: async (text) => { copied.push(text); return { success: true }; },
  };
  mountChanges(box, {}, { coop, cwd: () => repo2, setPrompt: (t) => prompts.push(t), getPrompt: () => "", commentsOn: () => true, historyOn: () => true, historyRegistered: () => true });
  await dom.settle();
  dom.click(box.querySelector(".change-views").querySelectorAll("button")[1]);
  await dom.settle();
  const rows = box.querySelectorAll(".history-row");
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /Live SQL · dev · UPDATE dbo\.Customer on DevWH/);
  assert.match(rows[0].textContent, /ok$/);
  assert.match(box.querySelector(".pane-summary").textContent, /Live SQL rows are kept for 30 days\.$/);
  // The newest (the live row, row data) is selected: its statement, a Copy, no Restore.
  assert.equal(box.querySelector(".change-restore"), null);
  assert.match(box.querySelector(".change-head").textContent, /coop cannot undo this live change/i);
  assert.equal(rows[0].getAttribute("title").includes("cannot undo this live change"), true);
  assert.deepEqual(diffLines(box), ["UPDATE dbo.Customer", "SET a = 1;"], "the statement as an all-new diff in the file diff viewer");
  assert.match(box.querySelector(".live-compared").textContent, /^first recorded live change to these objects$/);
  dom.click(box.querySelector(".change-copy"));
  await dom.settle();
  assert.deepEqual(copied, [sql]);
  assert.deepEqual(prompts, []);
  assert.ok(live.id && older.id);
});

// --- Round 2 (Neon's review) ------------------------------------------------------
/** A repository with live rows, and the pane mounted on its History view. */
async function mountLive(name, rows, extra = {}, opts = {}) {
  const r = join(root, name);
  mkdirSync(r, { recursive: true });
  spawnSync("git", ["init", "-q", r]);
  let t = Date.now() - 60_000;
  for (const row of rows) await lib.recordLiveSql({ cwd: r, tool: "fabric-sqlendpoint/execute_query", environment: "dev", target: "DevWH", statementClass: "UPDATE", objects: ["dbo.T"], env, now: new Date(t += 1000), ...row });
  const dom = liveDom.installLiveDom();
  const box = new liveDom.FakeElement("div");
  dom.body.append(box);
  const coop = {
    changes: async () => ({ success: true, data: { repos: [{ id: "", label: name, rel: "" }], current: "", repo: true, files: [], drafts: [], draftsDir: "" } }),
    changeDiff: async () => ({ success: true, data: { diff: "" } }),
    history: async () => view.historyRows(r, { on: true, env }),
    historyDiff: async (id) => view.historyDiff(r, id, { on: true, env }),
    copy: async () => ({ success: true }),
    ...extra,
  };
  const prompts = [];
  const comments = { on: opts.comments !== false };
  const api = mountChanges(box, {}, { coop, cwd: () => r, setPrompt: (t) => prompts.push(t), getPrompt: () => "", commentsOn: () => comments.on, historyOn: () => true, historyRegistered: () => true });
  await dom.settle();
  dom.click(box.querySelector(".change-views").querySelectorAll("button")[1]);
  await dom.settle();
  return { box, dom, api, prompts, comments, repo: r };
}
const byTitle = (box, title) => box.querySelectorAll("button").find((b) => b.getAttribute("title") === title);

await check("typing in Find or switching Side by side never blanks an open live SQL statement; the diff toolbar works on it", async () => {
  const sql = "UPDATE dbo.T SET a = 1;";
  const { box, dom } = await mountLive("live-toolbar", [{ sql }]);
  assert.deepEqual(diffLines(box), [sql]);
  const search = box.querySelectorAll("input").find((i) => i.getAttribute("type") === "search");
  assert.notEqual(search.parentNode.hidden, true, "the find / Side by side toolbar is there, as for a file diff");
  search.value = "dbo";
  dom.fire(search, "input");
  dom.click(byTitle(box, "Show the diff as one column or side by side"));
  await dom.settle();
  assert.ok(box.querySelector("[data-line]"), "the statement is still shown");
  assert.match(box.querySelector(".change-diff").textContent, /UPDATE dbo\.T SET a = 1;/);
});

await check("Copy says Copy failed when the copy is refused, and a second click does not leave the first reset timer running", async () => {
  const timers = [];
  const cleared = [];
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const { box, dom } = await mountLive("live-copy", [{ sql: "UPDATE dbo.T SET a = 2;" }], { copy: async () => { throw new Error("IPC gone"); } });
  globalThis.setTimeout = (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; };
  globalThis.clearTimeout = (h) => { cleared.push(h); };
  try {
    const copy = box.querySelector(".change-copy");
    dom.click(copy);
    await dom.settle();
    assert.equal(copy.textContent, "Copy failed");
    dom.click(copy);
    await dom.settle();
    assert.ok(cleared.includes(timers[0]), "the first reset timer was cleared");
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
});

await check("HTML-like characters in a statement and its objects stay text; excluded and error live rows say so", async () => {
  const sql = "UPDATE [dbo].[<img src=x onerror=alert(1)>] SET a = '</pre><script>x()</script>';";
  const { box, dom } = await mountLive("live-html", [
    { sql: "ALTER LOGIN app WITH PASSWORD = 'Sup3r-s3cret!'", isError: true },
    { sql, objects: ["[dbo].[<img src=x onerror=alert(1)>]"] },
  ]);
  const rows = box.querySelectorAll(".history-row");
  assert.match(rows[0].textContent, /\[dbo\]\.\[<img src=x onerror=alert\(1\)>\]/);
  assert.equal(box.querySelectorAll("img").length + box.querySelectorAll("script").length, 0, "no element made from the text");
  assert.deepEqual(diffLines(box), [sql]);
  assert.match(rows[1].textContent, /error$/);
  dom.click(rows[1]);
  await dom.settle();
  assert.equal(box.querySelector("[data-line]"), null);
  assert.match(box.querySelector(".change-diff").textContent, /statement was not kept \(secret-looking text\)/);
  assert.equal(box.querySelector(".change-copy"), null, "nothing to copy");
  assert.ok(!box.textContent.includes("Sup3r"));
});

// --- Round 3: a live SQL row is a diff of its statement and takes review comments --

await check("a live ALTER shows as a diff against the earlier live change to the same object, with a line saying so", async () => {
  const v1 = "CREATE VIEW dbo.vCustomer AS\r\nSELECT CustomerKey, Name\r\nFROM stg.Customer\r\nWHERE Status <> 'Retired';\r\n";
  const v2 = "ALTER VIEW [dbo].[vCustomer] AS\r\nSELECT CustomerKey, Name, Email\r\nFROM stg.Customer\r\nWHERE Status <> 'Retired';\r\n";
  const { box, dom } = await mountLive("live-compare", [{ sql: v1, statementClass: "CREATE", objects: ["dbo.vCustomer"] }, { sql: v2, statementClass: "ALTER", objects: ["[dbo].[vCustomer]"] }]);
  assert.match(box.querySelector(".live-compared").textContent, /^compared with the earlier live change on \[dbo\]\.\[vCustomer\] at \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(change [0-9a-f]{8}\)$/);
  assert.match(box.querySelector(".change-head").textContent, /Live SQL · dev · ALTER \[dbo\]\.\[vCustomer\] on DevWH/);
  const removed = box.querySelectorAll("[data-old-line]").map((r) => r.textContent).join("\n");
  assert.match(removed, /CREATE VIEW dbo\.vCustomer AS/);
  assert.match(removed, /SELECT CustomerKey, Name$/m);
  assert.ok(diffLines(box).includes("SELECT CustomerKey, Name, Email"));
  assert.ok(diffLines(box).includes("WHERE Status <> 'Retired';"), "context lines are drawn as in a file diff");
  assert.equal(box.querySelector(".change-restore"), null, "still no Restore");
  assert.ok(box.querySelector(".change-copy"));
});

await check("comments on a live SQL row: added like a file diff's, sent naming the live change, kept through a refresh", async () => {
  const { box, dom, api, prompts } = await mountLive("live-comment", [{ sql: "ALTER VIEW dbo.vCustomer AS\nSELECT CustomerKey,\n  Name\nFROM stg.Customer;", statementClass: "ALTER", objects: ["dbo.vCustomer"] }]);
  const id = (box.querySelector(".change-head").textContent.match(/change ([0-9a-f]{8})/) || [])[1];
  assert.ok(id);
  dom.click(box.querySelector('[data-line="3"]'));
  const form = box.querySelector(".review-form");
  assert.ok(form, "a click on a statement line opens the comment form");
  form.querySelector("input").value = "use the display name";
  dom.click(form.querySelector(".primary"));
  assert.equal(box.querySelectorAll(".review-marker").length, 1);
  api.refresh();
  await dom.settle();
  assert.equal(box.querySelectorAll(".review-marker").length, 1, "the comment survives a refresh (keyed by the history entry id)");
  dom.click(box.querySelector(".review-bar").querySelector(".primary"));
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0], `Review comments on the Changes pane (repo live-comment):\n1. live SQL change ${id} (dev ALTER dbo.vCustomer on DevWH) line 3 (new) \`Name\`: use the display name\nRevise under the usual rules; answer each by number.`);
});

await check("comments off: a live SQL row is just a diff (no comment form, no Fix this line); turning them on applies at once", async () => {
  const { box, dom, comments } = await mountLive("live-nocomment", [{ sql: "UPDATE dbo.T SET a = 1;" }], {}, { comments: false });
  assert.deepEqual(diffLines(box), ["UPDATE dbo.T SET a = 1;"]);
  dom.click(box.querySelector('[data-line="1"]'));
  assert.equal(box.querySelector(".fix-line"), null);
  assert.equal(box.querySelector(".review-bar"), null);
  comments.on = true;
  dom.window.dispatchEvent(new CustomEvent("coop:features"));
  dom.click(box.querySelector('[data-line="1"]'));
  assert.ok(box.querySelector(".review-form"), "turned on in Settings: it applies at once");
});

// --- Round 4 (Neon round 3) ------------------------------------------------------

await check("the review bar goes away when going from a commented live SQL row to a recorded file row (Neon r3 Minor 3)", async () => {
  const r = join(root, "live-to-file");
  mkdirSync(r, { recursive: true });
  spawnSync("git", ["init", "-q", r]);
  const f = join(r, "a.sql");
  writeFileSync(f, "SELECT 1;\n");
  await lib.recordFileChange({ file: f, tool: "write", before: null, env, now: new Date(Date.now() - 600_000) });
  const { box, dom } = await mountLive("live-to-file", [{ sql: "ALTER VIEW dbo.vCustomer AS\nSELECT 1 AS a;", statementClass: "ALTER", objects: ["dbo.vCustomer"] }]);
  const rows = box.querySelectorAll(".history-row");
  assert.equal(rows.length, 2);
  dom.click(box.querySelector('[data-line="2"]'));
  const form = box.querySelector(".review-form");
  form.querySelector("input").value = "alias it";
  dom.click(form.querySelector(".primary"));
  assert.ok(box.querySelector(".review-bar"), "the live row's comment shows the review bar");
  dom.click(rows[1]);
  await dom.settle();
  assert.deepEqual(diffLines(box), ["SELECT 1;"], "the recorded file change is shown");
  assert.equal(box.querySelector(".review-bar"), null, "no review bar over a read-only recorded file diff");
  dom.click(rows[0]);
  await dom.settle();
  assert.ok(box.querySelector(".review-bar"), "back on the live row, its comment and bar are there again");
});

// --- Dev safety net: a live row with saved before-definitions has Restore -----------

await check("a live DDL row with saved before-definitions offers Restore (/history restore <id>); one without says why not", async () => {
  const defs = [{ name: "dbo.vCustomer", kind: "view", before: "CREATE VIEW dbo.vCustomer AS\nSELECT 1 AS a;", after: "CREATE VIEW dbo.vCustomer AS\nSELECT 2 AS a;" }];
  const { box, dom, prompts, repo: r } = await mountLive("live-undo", [
    { sql: "ALTER VIEW dbo.vCustomer AS\nSELECT 2 AS a;", statementClass: "ALTER", objects: ["dbo.vCustomer"], definitions: defs },
    { sql: "ALTER VIEW dbo.vOther AS\nSELECT 1 AS a;", statementClass: "ALTER", objects: ["dbo.vOther"], capture: "timed out after 8 s" },
  ]);
  const rows = view.historyRows(r, { on: true, env }).data.entries;
  assert.equal(rows[0].restorable, false, "the newest (capture failed) has no undo");
  assert.match(rows[0].undoNote, /before not captured: timed out after 8 s/);
  assert.equal(rows[1].restorable, true);
  assert.deepEqual(rows[1].defined, ["dbo.vCustomer"]);
  assert.ok(rows.every((e) => !("definitions" in e)), "blob names stay in the main process");
  const items = box.querySelectorAll(".history-row");
  assert.match(items[0].getAttribute("title"), /cannot undo this live change \(before not captured: timed out after 8 s\)/);
  assert.match(items[1].getAttribute("title"), /Restore undoes its definitions \(never row data\)/);
  // The failed-capture row is selected first: no Restore, the reason shown.
  assert.equal(box.querySelector(".change-restore"), null);
  assert.match(box.querySelector(".change-head").textContent, /before not captured: timed out after 8 s/);
  dom.click(items[1]);
  await dom.settle();
  const restore = box.querySelector(".change-restore");
  assert.ok(restore, "the row with saved definitions has Restore");
  assert.match(box.querySelector(".change-head").textContent, /before-definitions saved for dbo\.vCustomer/);
  dom.click(restore);
  assert.deepEqual(prompts, [`/history restore ${rows[1].id}`]);
});

if (failed) { console.log(`  ✗ ${failed} change history pane test(s) FAILED`); process.exit(1); }
console.log(`  ${n} change history pane tests passed`);
