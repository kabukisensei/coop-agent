// SQL source control (master plan SQ12): the sql_source tool's argv and text
// (lib/sqlsc.mjs), the tool itself over a stubbed coop-sqlsc, and the
// guardrails: sqlsc's commit verbs are hard-blocked from the shell, database
// changes ask, and the tool's get_latest apply asks.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const AUDIT_DIR = mkdtempSync(join(tmpdir(), "coop-sqlsrc-audit-"));
process.env.PI_CODING_AGENT_DIR = AUDIT_DIR;
// The per-user switch lives in <COOP_DIR>/.coop/config: a fresh one per run.
const USER_DIR = mkdtempSync(join(tmpdir(), "coop-sqlsrc-user-"));
process.env.COOP_DIR = USER_DIR;

const lib = await import(new URL("../lib/sqlsc.mjs", import.meta.url).href);
const dist = process.env.COOP_TEST_DIST;
const tools = dist ? await import(pathToFileURL(`${dist}/coop-tools.mjs`).href) : null;
const guards = dist ? await import(pathToFileURL(`${dist}/coop-guardrails.mjs`).href) : null;

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

// --- lib: input, argv, finding sqlsc.yml -----------------------------------------
await t("input defaults to status and rejects unknown commands and flags in the wrong place", async () => {
  assert.equal(lib.sqlSourceInput({}).command, "status");
  assert.ok(lib.sqlSourceInput({ command: "commit" }).error);
  assert.ok(lib.sqlSourceInput({ command: "checkin" }).error);
  assert.ok(lib.sqlSourceInput({ command: "deploy" }).error, "deploy needs dev or test");
  assert.ok(lib.sqlSourceInput({ command: "deploy", environment: "prod" }).error, "production is a person's release");
  assert.ok(lib.sqlSourceInput({ command: "deploy", environment: "test", objects: ["dbo.v"] }).error, "a deploy takes no objects");
  assert.ok(lib.sqlSourceInput({ command: "deploy", environment: "test", ref: "--allow-drops" }).error, "a ref is never an option");
  assert.equal(lib.sqlSourceInput({ command: "deploy", environment: "test" }).ref, "HEAD");
  assert.ok(lib.sqlSourceInput({ command: "status", ref: "v1" }).error, "ref is deploy only");
  assert.ok(lib.sqlSourceInput({ command: "checkout" }).error, "checkout needs objects");
  assert.ok(lib.sqlSourceInput({ command: "status", apply: true }).error, "apply is get_latest/deploy only");
  assert.ok(lib.sqlSourceInput({ command: "script", environment: "prod" }).error, "writes never take an environment");
  assert.ok(lib.sqlSourceInput({ command: "diff", objects: ["--force"] }).error, "an option is not an object name");
  assert.equal(lib.sqlSourceInput({ command: "diff", environment: "prod" }).environment, "prod");
});

await t("the per-user switch: off by default, /sql-source on writes ~/.coop/config and keeps other keys", async () => {
  const file = join(USER_DIR, ".coop", "config");
  assert.equal(lib.sqlSourceEnabled(file), false, "no config: off");
  mkdirSync(join(USER_DIR, ".coop"), { recursive: true });
  writeFileSync(file, JSON.stringify({ client: { platform: "fabric" } }));
  assert.equal(lib.sqlSourceEnabled(file), false, "no key: off");
  assert.equal(lib.setSqlSourceEnabled(true, file, new Date("2026-10-20T22:00:00Z")), true);
  assert.equal(lib.sqlSourceEnabled(file), true);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(raw.client.platform, "fabric", "other keys stay");
  assert.equal(raw.sql_source_control.changed_at, "2026-10-20T22:00:00.000Z");
  assert.equal(lib.setSqlSourceEnabled(false, file), false);
  assert.equal(lib.sqlSourceEnabled(file), false);
  writeFileSync(file, "{not json");
  assert.equal(lib.sqlSourceEnabled(file), false, "unreadable: off");
  // The one config writer (lib/features.mjs, FEATURES-DESIGN): a file that does
  // not parse is reported and never overwritten (it was replaced before).
  assert.throws(() => lib.setSqlSourceEnabled(true, file), /not valid JSON/, "unreadable is reported");
  assert.equal(readFileSync(file, "utf8"), "{not json", "unreadable is left as it is");
  writeFileSync(file, "﻿" + JSON.stringify({ client: { platform: "fabric" } }));
  assert.equal(lib.setSqlSourceEnabled(true, file), true, "a BOM-prefixed file is read and written");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).client.platform, "fabric");
  assert.equal(lib.setSqlSourceEnabled(false, file), false);
  assert.match(lib.sqlSourceSwitchText(true), /ON for this Windows user/);
  assert.match(lib.sqlSourceSwitchText(false), /OFF for this Windows user/);
});

await t("a write is classified by the project file, never by the target's name alone", async () => {
  const entries = { dev: { kind: "azure_sql", server: "contoso-dev.database.windows.net", database: "Sales" }, test: { kind: "fabric_warehouse", server: "", database: "WH_Test" } };
  const none = () => false;
  const dev = { name: "dev", kind: "azure_sql", server: "contoso-dev.database.windows.net", database: "sales", protected: false, source: "coop project.yml" };
  assert.equal(lib.classifySqlscWrite({ environment: "dev", targets: [dev], entries, namesProduction: none }).ok, true);
  assert.match(lib.classifySqlscWrite({ environment: "prod", targets: [dev], entries, namesProduction: none }).reason, /person/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [], entries, namesProduction: none }).reason, /no target named dev/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [{ ...dev, protected: true }], entries, namesProduction: none }).reason, /protected/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [{ ...dev, server: "contoso-prod.database.windows.net" }], entries, namesProduction: none }).reason, /named like production/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [{ ...dev, server: "contoso-live.database.windows.net" }], entries, namesProduction: none }).reason, /named like production/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [dev], entries, namesProduction: () => true }).reason, /production server or database in the project file/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [dev], entries: {}, namesProduction: none }).reason, /unlabelled/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [{ ...dev, server: "other.database.windows.net" }], entries, namesProduction: none }).reason, /conflicting/);
  assert.match(lib.classifySqlscWrite({ environment: "dev", targets: [{ ...dev, database: "Other" }], entries, namesProduction: none }).reason, /conflicting/);
  const test = { name: "test", kind: "fabric_warehouse", server: "abc.datawarehouse.fabric.microsoft.com", database: "WH_Test", protected: false, source: "coop project.yml" };
  assert.equal(lib.classifySqlscWrite({ environment: "test", targets: [test], entries, namesProduction: none }).ok, true, "a Fabric target taken from the contract's ids");
  assert.match(lib.classifySqlscWrite({ environment: "test", targets: [{ ...test, source: "coop project.yml + sqlsc.yml" }], entries, namesProduction: none }).reason, /sqlsc\.yml/, "an sqlsc.yml override of a Fabric target is not vouched for");
  assert.match(lib.classifySqlscWrite({ environment: "test", targets: [{ name: "test", problem: "no database" }], entries, namesProduction: none }).reason, /not ready/);
});

await t("commit: needs a one-line message; script refuses objects changed on both sides", async () => {
  assert.match(lib.sqlSourceInput({ command: "commit" }).error, /needs a message/);
  assert.match(lib.sqlSourceInput({ command: "commit", message: "--amend" }).error, /dash/);
  assert.match(lib.sqlSourceInput({ command: "status", message: "x" }).error, /only for commit/);
  assert.equal(lib.sqlSourceInput({ command: "commit", message: " add\n Region  column " }).message, "add Region column");
  const status = { ok: true, changes: [
    { action: "changed", origin: "both", type: "view", object: "[dbo].[v]" },
    { action: "changed", origin: "database", type: "procedure", object: "[dbo].[p]" },
    { action: "new", origin: "unknown", type: "table", object: "[dbo].[t]" },
  ] };
  assert.deepEqual(lib.scriptConflicts(status).map((c) => c.object), ["[dbo].[v]"]);
  assert.deepEqual(lib.scriptConflicts(status, ["dbo.p"]), [], "an object named by the user that changed in dev only scripts");
  assert.equal(lib.scriptConflicts(status, ["dbo.V"]).length, 1);
  assert.equal(lib.scriptConflicts({ ok: true, changes: [] }).length, 0);
  const text = lib.scriptConflictText(lib.scriptConflicts(status));
  assert.match(text.head, /STOP.*both sides.*cannot apply either side/);
  assert.match(text.head, /sqlsc get-latest -t dev --force <object>` keeps the file's version.*sqlsc script -t dev <object>` keeps the database's/);
  assert.doesNotMatch(text.head, /get_latest \(apply\) keeps/, "get_latest never forces, so it cannot keep the file's version");
  // #414: a failed, refused, killed or malformed status never lets script run.
  const ok = { code: 0, stdout: JSON.stringify({ ok: true, changes: [] }) };
  assert.equal(lib.scriptPreflight(ok).ok, true);
  for (const [res, why] of [
    [{ code: 1, stdout: JSON.stringify({ ok: false, error: { kind: "connect", message: "transient failure" } }) }, /exited 1: transient failure/],
    [{ code: 1, stdout: JSON.stringify({ ok: true, changes: [] }) }, /exited 1/],
    [{ code: 0, stdout: "Traceback" }, /did not answer with JSON/],
    [{ code: 0, stdout: JSON.stringify({ ok: false, error: { kind: "connect", message: "x" } }) }, /did not succeed: x/],
    [{ code: 0, stdout: JSON.stringify({ command: "status", changes: [] }) }, /did not succeed/],
    [{ code: 0, stdout: JSON.stringify({ ok: true }) }, /no list of changes/],
    [{ code: 0, stdout: "[]" }, /did not answer with JSON/],
    [{ code: null, killed: true, stdout: "" }, /stopped/],
  ]) {
    const pre = lib.scriptPreflight(res);
    assert.equal(pre.ok, false, JSON.stringify(res));
    assert.match(pre.reason, why);
  }
  assert.match(lib.scriptPreflightText("status exited 1"), /STOP.*did not complete \(status exited 1\).*did not script anything/);
  assert.match(lib.sqlSourceText({ command: "get_latest" }, { ok: true, steps: [], kept: [{ object: "[dbo].[v]", reason: "changed in the database and in the repo" }] }).lines[0], /kept \[dbo\]\.\[v\].*coop never forces/);
  assert.deepEqual(lib.committedObjects({ commit: "abc", files: [{ object: "[dbo].[v]" }, { path: "x.sql" }] }), ["[dbo].[v]"]);
  assert.deepEqual(lib.committedObjects({ commit: null, files: [{ object: "[dbo].[v]" }] }), [], "nothing committed, nothing released");
  assert.deepEqual(lib.commitReleaseLines(["[dbo].[v]", "[dbo].[w]"], { ok: false, released: [{ object: "[dbo].[v]" }], refused: [{ object: "[dbo].[w]", locked_by: "bob@example.com" }] }),
    ["- released coop's checkout of [dbo].[v]", "- [dbo].[w] stays checked out by bob@example.com"]);
  const refusals = Array(12).fill({ object: "dbo.Blocked", locked_by: "Bob" });
  const partial = lib.commitReleaseLines([], { ok: false, released: [{ object: "dbo.Done" }], refused: refusals, error: { message: "partial unlock" } });
  assert.equal(partial.filter((line) => line.includes("stays checked out by Bob")).length, 10);
  assert.deepEqual(partial.slice(-2), ["- and 2 more checkout releases refused", "- checkout release error: partial unlock"]);
  assert.match(lib.commitReleaseLines(["[dbo].[v]"], null)[0], /checkout of \[dbo\]\.\[v\] stays.*sql_source release/);
  const root = mkdtempSync(join(tmpdir(), "coop-sqlsrc-folder-"));
  writeFileSync(join(root, "sqlsc.yml"), "folder: 'sql\\objects'\ntarget: dev\n");
  assert.equal(lib.sqlscFolder(join(root, "sqlsc.yml")), "sql/objects");
  writeFileSync(join(root, "sqlsc.yml"), "target: dev\n");
  assert.equal(lib.sqlscFolder(join(root, "sqlsc.yml")), "database");
});

await t("argv: coop acts as coop-agent:<person>, writes only to dev, never pushes or forces", async () => {
  const agent = lib.agentIdentity("ada@example.com");
  assert.equal(agent, "coop-agent:ada@example.com");
  const args = (p) => lib.sqlSourceArgs(lib.sqlSourceInput(p), "/r/sqlsc.yml", agent);
  assert.deepEqual(args({ command: "checkout", objects: ["dbo.v"], note: "task" }),
    ["--json", "--config", "/r/sqlsc.yml", "checkout", "--as", agent, "--message", "task", "--", "dbo.v"]);
  assert.deepEqual(args({ command: "release", objects: ["dbo.v"] }), ["--json", "--config", "/r/sqlsc.yml", "unlock", "--as", agent, "--", "dbo.v"]);
  assert.deepEqual(args({ command: "get_latest" }), ["--json", "--config", "/r/sqlsc.yml", "get-latest", "--target", "dev", "--dry-run"]);
  assert.deepEqual(args({ command: "get_latest", apply: true }), ["--json", "--config", "/r/sqlsc.yml", "get-latest", "--target", "dev"]);
  assert.deepEqual(args({ command: "script" }), ["--json", "--config", "/r/sqlsc.yml", "script", "--target", "dev"]);
  assert.deepEqual(args({ command: "deploy", environment: "test", ref: "v1.4" }), ["--json", "--config", "/r/sqlsc.yml", "deploy", "--target", "test", "--ref", "v1.4", "--dry-run"]);
  assert.deepEqual(args({ command: "deploy", environment: "dev", apply: true }), ["--json", "--config", "/r/sqlsc.yml", "deploy", "--target", "dev", "--ref", "HEAD"]);
  assert.deepEqual(args({ command: "commit", message: "add Region", objects: ["dbo.v"] }), ["--json", "--config", "/r/sqlsc.yml", "commit", "--target", "dev", "--as", agent, "--message", "add Region", "--", "dbo.v"]);
  // The commit names coop and its version in a Prepared-by trailer; nothing else does.
  assert.equal(lib.preparedByLabel("0.38.6\n"), "coop-agent 0.38.6");
  assert.equal(lib.preparedByLabel(""), "coop-agent");
  const marked = (p) => lib.sqlSourceArgs(lib.sqlSourceInput(p), "/r/sqlsc.yml", agent, "coop-agent 0.38.6");
  assert.deepEqual(marked({ command: "commit", message: "add Region" }), ["--json", "--config", "/r/sqlsc.yml", "commit", "--target", "dev", "--as", agent, "--prepared-by", "coop-agent 0.38.6", "--message", "add Region"]);
  assert.ok(!marked({ command: "checkout", objects: ["dbo.v"] }).includes("--prepared-by"));
  for (const p of [{ command: "status" }, { command: "checkout", objects: ["x"] }, { command: "get_latest", apply: true }, { command: "release", objects: ["x"] }, { command: "deploy", environment: "test", apply: true }, { command: "commit", message: "m" }]) {
    const a = args(p);
    for (const word of ["checkin", "--force", "--allow-drops", "--push", "--confirm", "prod"]) assert.ok(!a.includes(word), `${p.command} has no ${word}`);
    if (p.command !== "commit") assert.ok(!a.includes("commit"), `${p.command} has no commit`);
  }
});

await t("finds sqlsc.yml above the folder, or in the project's only SQL repository", async () => {
  const root = mkdtempSync(join(tmpdir(), "coop-sqlsrc-"));
  mkdirSync(join(root, "sql", "database"), { recursive: true });
  writeFileSync(join(root, "sql", "sqlsc.yml"), "folder: database\n");
  assert.equal(lib.findSqlscConfig(join(root, "sql", "database")), join(root, "sql", "sqlsc.yml"));
  mkdirSync(join(root, "home", ".coop"), { recursive: true });
  const contract = join(root, "home", ".coop", "project.yml");
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: ../sql\n  docs:\n    role: data_docs\n    local_path: ../docs\n");
  assert.equal(lib.findSqlscConfig(join(root, "home"), contract), join(root, "sql", "sqlsc.yml"));
  assert.equal(lib.findSqlscConfig(join(root, "home"), null), null);
});

await t("text: a clash says stop and who has it; a checkout says the person checks in", async () => {
  const clash = lib.sqlSourceText({ command: "checkout" }, { ok: false, user: "coop-agent:ada@example.com", checked_out: [], conflicts: [{ object: "[dbo].[v]", locked_by: "bob@example.com", locked_at: "2026-10-20T10:00:00+00:00", note: "fixing totals" }] });
  assert.match(clash.head, /STOP/);
  assert.match(clash.lines[0], /bob@example\.com/);
  const got = lib.sqlSourceText({ command: "checkout" }, { ok: true, user: "coop-agent:ada@example.com", checked_out: [{ object: "[dbo].[v]" }], conflicts: [] });
  assert.match(got.head, /commit with a message/);
  assert.match(got.head, /user approves/);
  const committed = lib.sqlSourceText({ command: "commit" }, { ok: true, command: "commit", commit: "abc123def4567890", pushed: null, files: [{ action: "changed", path: "dbo/Views/v.sql" }], skipped: [{ object: "[dbo].[t]", locked_by: "bob@example.com" }], held_back: [] });
  assert.match(committed.head, /committed 1 file\(s\) as abc123def456 .*not pushed/);
  assert.match(committed.lines[1], /left \[dbo\]\.\[t\]: checked out by bob/);
  assert.match(lib.sqlSourceText({ command: "commit" }, { ok: true, commit: null, files: [] }).head, /nothing committed/);
  const err = lib.sqlSourceText({ command: "status" }, { ok: false, error: { kind: "connect", message: "cannot reach dev" } });
  assert.match(err.head, /failed \(connect\): cannot reach dev/);
});

const scriptTarget = { name: "dev", kind: "azure_sql", database: "TestDB" };
const scriptFiles = [{ action: "modified", path: "dbo.Changed.sql" }];
const scriptHolds = [
  { object: "dbo.Edited", reason: "file edited locally" },
  { object: "dbo.Other", reason: "checked out elsewhere" },
];
const heldLines = ["- left dbo.Edited: file edited locally", "- left dbo.Other: checked out elsewhere"];

await t("script lists writes before held objects and suggests committing the write", async () => {
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles, held_back: scriptHolds });
  assert.deepEqual(result.lines, ["- modified dbo.Changed.sql", ...heldLines]);
  assert.equal(result.head, "sql_source script: wrote 1 file(s) from dev (azure_sql TestDB); 2 more left as they were (reasons below). Show the user the diff, then sql_source commit with a message (they approve the commit).");
});

await t("script lists every reason when all files are held and suggests no commit", async () => {
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], held_back: scriptHolds });
  assert.deepEqual(result.lines, heldLines);
  assert.equal(result.head, "sql_source script: wrote nothing from dev (azure_sql TestDB); 2 file(s) left as they were (reasons below). There is nothing to commit from this run.");
  assert.doesNotMatch([result.head, ...result.lines].join("\n"), /then sql_source commit/);
});

await t("script with no writes or holds suggests no commit even if the comparison was incomplete", async () => {
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], warnings: ["incomplete comparison"] });
  assert.deepEqual(result, {
    head: "sql_source script: wrote nothing from dev (azure_sql TestDB). There is nothing to commit from this run.",
    lines: ["- warning: incomplete comparison"],
  });
});

await t("script preserves the old producer's output for a write without held_back", async () => {
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles });
  assert.deepEqual(result, {
    head: "sql_source script: wrote 1 file(s) from dev (azure_sql TestDB). Show the user the diff, then sql_source commit with a message (they approve the commit).",
    lines: ["- modified dbo.Changed.sql"],
  });
});

await t("script falls back to schema and name for a held entry without object", async () => {
  const held_back = [{ schema: "dbo", name: "Edited", reason: "file edited locally" }];
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], held_back });
  assert.deepEqual(result.lines, ["- left dbo.Edited: file edited locally"]);
});

await t("script treats non-array held_back values as no holds", async () => {
  const out = { target: scriptTarget, files: scriptFiles };
  const expected = lib.sqlSourceText({ command: "script" }, out);
  for (const held_back of [null, {}, "unexpected"]) {
    assert.deepEqual(lib.sqlSourceText({ command: "script" }, { ...out, held_back }), expected);
  }
});

await t("script treats an explicit empty held_back like the old producer's output", async () => {
  const old = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles });
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles, held_back: [] });
  assert.deepEqual(result, old);
  assert.equal(result.head, "sql_source script: wrote 1 file(s) from dev (azure_sql TestDB). Show the user the diff, then sql_source commit with a message (they approve the commit).");
  assert.deepEqual(result.lines, ["- modified dbo.Changed.sql"]);
  assert.doesNotMatch(result.head, /more left/);
  const none = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], held_back: [] });
  assert.deepEqual(none, {
    head: "sql_source script: wrote nothing from dev (azure_sql TestDB). There is nothing to commit from this run.",
    lines: [],
  });
  assert.doesNotMatch(none.head, /left as they were/);
});

await t("script treats missing or non-array files as nothing written, with and without holds", async () => {
  for (const files of [undefined, null, "x", {}]) {
    const label = `files: ${JSON.stringify(files)}`;
    let bare;
    assert.doesNotThrow(() => { bare = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files }); }, label);
    assert.ok(bare.head.startsWith("sql_source script: wrote nothing"), label);
    assert.deepEqual(bare, {
      head: "sql_source script: wrote nothing from dev (azure_sql TestDB). There is nothing to commit from this run.",
      lines: [],
    }, label);
    let held;
    assert.doesNotThrow(() => { held = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files, held_back: scriptHolds }); }, label);
    assert.ok(held.head.startsWith("sql_source script: wrote nothing"), label);
    assert.deepEqual(held, {
      head: "sql_source script: wrote nothing from dev (azure_sql TestDB); 2 file(s) left as they were (reasons below). There is nothing to commit from this run.",
      lines: heldLines,
    }, label);
  }
  const absent = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, held_back: scriptHolds });
  assert.ok(absent.head.startsWith("sql_source script: wrote nothing"), "no files key");
  assert.deepEqual(absent.lines, heldLines);
});

await t("script counts several writes and lists them in order before the one held object", async () => {
  const files = [
    { action: "modified", path: "dbo.Other.sql" },
    { action: "added", path: "dbo.Added.sql" },
    { action: "modified", path: "dbo.Changed.sql" },
  ];
  const result = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files, held_back: [scriptHolds[0]] });
  assert.equal(result.head, "sql_source script: wrote 3 file(s) from dev (azure_sql TestDB); 1 more left as they were (reasons below). Show the user the diff, then sql_source commit with a message (they approve the commit).");
  assert.deepEqual(result.lines, [
    "- modified dbo.Other.sql",
    "- added dbo.Added.sql",
    "- modified dbo.Changed.sql",
    "- left dbo.Edited: file edited locally",
  ]);
});

// --- an incomplete comparison is not a match; sqlsc's warnings are shown (#704) ----
const statusOn = "sql_source status on dev (azure_sql TestDB)";
const matchHead = `${statusOn}: the database and the repo match.`;
const statusChanges = [{ action: "changed", type: "view", object: "dbo.Orders", origin: "database" }];
const statusSides = { to_commit: 1, to_get: 0, conflicts: 0 };
const differsHead = `${statusOn}: 1 difference(s): 1 changed in the database (a person commits them), 0 in the repo (get_latest applies them), 0 on both sides (show the diff and ask).`;
const changeLines = ["- changed view dbo.Orders, changed in database"];
// The four kinds sqlsc 1.1.0 puts under status's completeness.reasons.
const facetUnread = { kind: "catalog_facet_unread", type: "schema", facet: "schemas", paths: ["Schemas/dbo.sql"], detail: "schemas could not be read from Azure SQL (permission denied)" };
const objectUnread = { kind: "object_unread", object: "dbo.Orders", type: "procedure", schema: "dbo", name: "Orders", path: "StoredProcedures/dbo.Orders.sql", tracked: true, detail: "Azure SQL returned no definition for dbo.Orders (it is encrypted, or this login cannot see it: VIEW DEFINITION)" };
const mergeConflict = { kind: "merge_conflict", object: "dbo.Edited", type: "view", schema: "dbo", name: "Edited", path: "Views/dbo.Edited.sql", detail: "its file has unresolved merge conflict markers" };
const historyUnknown = { kind: "migration_history_unknown", detail: "sqlsc.Migration could not be read: Invalid object name 'sqlsc.Migration'" };
const statusReasons = [facetUnread, objectUnread, mergeConflict, historyUnknown];
const reasonLines = [
  "- not compared: schema: schemas could not be read from Azure SQL (permission denied)",
  "- not compared: StoredProcedures/dbo.Orders.sql: Azure SQL returned no definition for dbo.Orders (it is encrypted, or this login cannot see it: VIEW DEFINITION)",
  "- not compared: Views/dbo.Edited.sql: its file has unresolved merge conflict markers",
  "- not compared: migration_history_unknown: sqlsc.Migration could not be read: Invalid object name 'sqlsc.Migration'",
];
const status = (out) => lib.sqlSourceText({ command: "status" }, { target: scriptTarget, ...out });
// A match is claimed when the sentence stands on its own, not inside "does not show that ...".
const claimsMatch = (text) => text.replace(/does not show that the database and the repo match\./g, "").includes("match.");

await t("status with no difference says the comparison is incomplete, for each kind of reason, and never claims a match", async () => {
  for (const [i, reason] of statusReasons.entries()) {
    const result = status({ changes: [], sides: {}, completeness: { complete: false, reasons: [reason] } });
    assert.equal(result.head, `${statusOn}: no difference was found in what could be compared, but SQLSC reports the comparison is incomplete (1 item(s) left out, listed below), so this does not show that the database and the repo match.`, reason.kind);
    assert.deepEqual(result.lines, [reasonLines[i]], reason.kind);
    assert.ok(result.lines[0].endsWith(reason.detail), reason.kind);
    assert.equal(claimsMatch([result.head, ...result.lines].join("\n")), false, reason.kind);
    assert.notEqual(result.head, matchHead, reason.kind);
  }
  const all = status({ changes: [], sides: {}, completeness: { complete: false, reasons: statusReasons }, warnings: ["Skipped schemas: Azure SQL did not answer (permission denied)."] });
  assert.equal(all.head, `${statusOn}: no difference was found in what could be compared, but SQLSC reports the comparison is incomplete (4 item(s) left out, listed below), so this does not show that the database and the repo match.`);
  assert.deepEqual(all.lines, [...reasonLines, "- warning: Skipped schemas: Azure SQL did not answer (permission denied)."]);
  assert.match(all.head, /incomplete/);
  assert.equal(claimsMatch([all.head, ...all.lines].join("\n")), false);
  assert.equal(claimsMatch(matchHead), true, "the old head is the claim this test looks for");
});

await t("status with differences keeps its head and adds that the comparison is incomplete", async () => {
  const complete = status({ changes: statusChanges, sides: statusSides, migrations: { pending: ["001_add_orders"] } });
  assert.equal(complete.head, differsHead);
  const result = status({ changes: statusChanges, sides: statusSides, migrations: { pending: ["001_add_orders"] }, completeness: { complete: false, reasons: [objectUnread, mergeConflict] }, warnings: ["dbo.Orders was not compared."] });
  assert.equal(result.head.slice(0, complete.head.length), complete.head, "today's head, byte for byte");
  assert.equal(result.head.slice(complete.head.length), " The comparison is also incomplete (2 item(s) left out, listed below), so there may be more differences than these.");
  assert.deepEqual(result.lines, [...complete.lines, reasonLines[1], reasonLines[2], "- warning: dbo.Orders was not compared."], "the reasons and warnings follow today's lines");
  assert.deepEqual(complete.lines, [...changeLines, "- 1 migration script(s) not yet run on dev (azure_sql TestDB)"]);
  const bare = status({ changes: statusChanges, sides: statusSides, completeness: { complete: false } });
  assert.equal(bare.head, `${differsHead} The comparison is also incomplete, so there may be more differences than these.`);
  assert.deepEqual(bare.lines, changeLines);
});

await t("status reads as before when the comparison is complete or sqlsc sends no completeness, warnings or not", async () => {
  const warnings = ["Skipped schemas: Azure SQL did not answer (permission denied).", "dbo.Orders was not compared."];
  for (const extra of [
    {},
    { warnings },
    { completeness: { complete: true, reasons: [] } },
    { completeness: { complete: true, reasons: [] }, warnings },
    { completeness: { complete: true, reasons: statusReasons }, warnings },
    { completeness: { reasons: statusReasons }, warnings },
  ]) {
    const label = JSON.stringify(extra);
    assert.deepEqual(status({ changes: [], sides: {}, ...extra }), { head: matchHead, lines: [] }, label);
    assert.deepEqual(status({ changes: statusChanges, sides: statusSides, ...extra }), { head: differsHead, lines: changeLines }, label);
  }
  // sqlsc 1.0.22: no completeness, no warnings, no sides.
  assert.deepEqual(status({ changes: [] }), { head: matchHead, lines: [] });
});

await t("status never throws on a malformed completeness, and only complete: false reads as incomplete", async () => {
  for (const completeness of [null, "incomplete", 0, false, true, [], [{ complete: false }], { complete: "false" }, { complete: 0 }, { complete: null }]) {
    const label = JSON.stringify(completeness);
    let result;
    assert.doesNotThrow(() => { result = status({ changes: [], sides: {}, completeness, warnings: ["dbo.Orders was not compared."] }); }, label);
    assert.deepEqual(result, { head: matchHead, lines: [] }, label);
  }
  const noCount = `${statusOn}: no difference was found in what could be compared, but SQLSC reports the comparison is incomplete, so this does not show that the database and the repo match.`;
  for (const reasons of [undefined, null, "object_unread", 3, {}, []]) {
    const label = `reasons: ${JSON.stringify(reasons)}`;
    let result;
    assert.doesNotThrow(() => { result = status({ changes: [], sides: {}, completeness: { complete: false, reasons } }); }, label);
    assert.deepEqual(result, { head: noCount, lines: [] }, label);
    assert.doesNotMatch(result.head, /item\(s\) left out/, label);
  }
  let odd;
  assert.doesNotThrow(() => { odd = status({ changes: [], sides: {}, completeness: { complete: false, reasons: [null, 7, "dbo.Orders unread", objectUnread] } }); });
  assert.match(odd.head, /incomplete \(4 item\(s\) left out, listed below\)/);
  assert.deepEqual(odd.lines, ["- not compared: null", "- not compared: 7", "- not compared: dbo.Orders unread", reasonLines[1]]);
  assert.doesNotThrow(() => status({ changes: [], sides: {}, completeness: { complete: false, reasons: [{}, [], { kind: "object_unread" }, true] }, warnings: "not a list" }));
});

await t("malformed reason fields never coerce nested JSON; long warnings leave room for the next warning (#704)", async () => {
  const bad = { toString: null };
  const reasons = [[bad], { path: bad, object: bad, schema: bad, name: bad, type: bad, kind: bad, detail: bad },
    { path: bad, object: "dbo.Orders", kind: "object_unread" }, "x".repeat(100_000)];
  const result = status({ changes: [], completeness: { complete: false, reasons } });
  assert.deepEqual(result.lines.slice(0, 3), ["- not compared: unknown reason", "- not compared: unknown reason", "- not compared: dbo.Orders: object_unread"]);
  assert.ok(result.lines[3].length < 500 && result.lines[3].endsWith("…"));
  for (const command of ["script", "commit"]) {
    const { lines } = lib.sqlSourceText({ command }, { warnings: ["x".repeat(100_000), "still visible"] });
    assert.ok(lines[0].length < 500 && lines[0].endsWith("…"));
    assert.equal(lines[1], "- warning: still visible");
    const held_back = [{ object: "dbo.Orders", reason: "x".repeat(12_000) }];
    const crowded = lib.sqlSourceText({ command }, { held_back, warnings: ["still visible"] });
    assert.equal(crowded.lines[0], "- warning: still visible");
  }
});

await t("a reason is named by its path, then its object, its schema and name, its type, and last its kind", async () => {
  const lineFor = (reason) => status({ changes: [], completeness: { complete: false, reasons: [reason] } }).lines[0];
  assert.equal(lineFor({ kind: "object_unread", object: "dbo.Orders", schema: "dbo", name: "Orders", type: "view", detail: "no definition" }), "- not compared: dbo.Orders: no definition");
  assert.equal(lineFor({ kind: "object_unread", schema: "dbo", name: "Edited", type: "view", detail: "no definition" }), "- not compared: dbo.Edited: no definition");
  assert.equal(lineFor({ kind: "object_unread", name: "Edited", type: "view", detail: "no definition" }), "- not compared: view: no definition", "a name without its schema is not used");
  assert.equal(lineFor({ kind: "object_unread", detail: "no definition" }), "- not compared: object_unread: no definition");
  assert.equal(lineFor({ kind: "merge_conflict", path: "Views/dbo.Edited.sql", detail: { text: "markers" } }), "- not compared: Views/dbo.Edited.sql: merge_conflict", "a detail that is not text gives the kind");
  assert.equal(lineFor({ kind: "merge_conflict", path: "Views/dbo.Edited.sql" }), "- not compared: Views/dbo.Edited.sql: merge_conflict");
});

await t("status lists ten reasons and five warnings at most, counts the rest, and ignores warnings that are not text", async () => {
  const reasons = Array.from({ length: 13 }, (_, i) => ({ kind: "object_unread", object: `dbo.Orders${i}`, path: `Views/dbo.Orders${i}.sql`, detail: "no definition" }));
  const many = status({ changes: [], sides: {}, completeness: { complete: false, reasons } });
  assert.match(many.head, /incomplete \(13 item\(s\) left out, listed below\)/);
  assert.equal(many.lines.length, 11);
  assert.deepEqual(many.lines.slice(0, 10), reasons.slice(0, 10).map((r) => `- not compared: ${r.path}: no definition`));
  assert.equal(many.lines.filter((l) => l.startsWith("- not compared: ")).length, 10);
  assert.equal(many.lines[10], "- and 3 more not compared");
  const ten = status({ changes: [], sides: {}, completeness: { complete: false, reasons: reasons.slice(0, 10) } });
  assert.equal(ten.lines.length, 10, "exactly ten: no count line");
  const eleven = status({ changes: [], sides: {}, completeness: { complete: false, reasons: reasons.slice(0, 11) } });
  assert.equal(eleven.lines[10], "- and 1 more not compared");
  const warnings = ["w1", null, "w2", 3, { text: "w" }, "w3", ["w"], "w4", "w5", "w6", "w7", undefined];
  const warned = status({ changes: [], sides: {}, completeness: { complete: false, reasons: [historyUnknown] }, warnings });
  assert.deepEqual(warned.lines, [reasonLines[3], "- warning: w1", "- warning: w2", "- warning: w3", "- warning: w4", "- warning: w5", "- and 2 more warnings"]);
  const five = status({ changes: [], sides: {}, completeness: { complete: false, reasons: [] }, warnings: ["w1", "w2", "w3", "w4", "w5", 6] });
  assert.deepEqual(five.lines, ["- warning: w1", "- warning: w2", "- warning: w3", "- warning: w4", "- warning: w5"], "exactly five: no count line");
  const both = status({ changes: statusChanges, sides: statusSides, completeness: { complete: false, reasons }, warnings: ["w1", "w2", "w3", "w4", "w5", "w6"] });
  assert.equal(both.lines.length, 1 + 10 + 1 + 5 + 1);
  assert.equal(both.lines[11], "- and 3 more not compared");
  assert.equal(both.lines.at(-1), "- and 1 more warnings");
});

await t("commit that committed nothing shows sqlsc's warnings and does not call it a match; a real commit reads as before", async () => {
  const commit = (out) => lib.sqlSourceText({ command: "commit" }, { ok: true, command: "commit", ...out });
  const warnings = ["dbo.Orders was not compared: no definition.", "Views/dbo.Edited.sql has unresolved merge conflict markers."];
  const warned = commit({ commit: null, files: [], skipped: [], held_back: [], warnings });
  assert.deepEqual(warned, {
    head: "sql_source commit: nothing committed; SQLSC reported warnings (listed below), so this does not show that the repo matches the database.",
    lines: ["- warning: dbo.Orders was not compared: no definition.", "- warning: Views/dbo.Edited.sql has unresolved merge conflict markers."],
  });
  assert.doesNotMatch(warned.head, /already matches/);
  const held = commit({ commit: null, files: [], skipped: [{ object: "dbo.Orders", locked_by: "bob@example.com" }], held_back: [{ object: "dbo.Edited", reason: "file edited locally" }], warnings: ["w1", "w2", "w3", "w4", "w5", "w6", "w7"] });
  assert.equal(held.head, warned.head);
  assert.deepEqual(held.lines, ["- left dbo.Orders: checked out by bob@example.com", "- left dbo.Edited: file edited locally", "- warning: w1", "- warning: w2", "- warning: w3", "- warning: w4", "- warning: w5", "- and 2 more warnings"]);
  for (const none of [undefined, [], null, "dbo.Orders was not compared", [null, 3, {}]]) {
    const label = `warnings: ${JSON.stringify(none)}`;
    assert.deepEqual(commit({ commit: null, files: [], warnings: none }), { head: "sql_source commit: nothing committed; the repo already matches the database.", lines: [] }, label);
    assert.deepEqual(commit({ commit: null, files: [], held_back: [{ object: "dbo.Edited", reason: "file edited locally" }], warnings: none }), { head: "sql_source commit: nothing committed; the repo already matches the database apart from the objects left below.", lines: ["- left dbo.Edited: file edited locally"] }, label);
  }
  const done = { commit: "abc123def4567890", files: [{ action: "changed", path: "dbo/Views/Orders.sql" }], skipped: [], held_back: [] };
  const expected = { head: "sql_source commit: committed 1 file(s) as abc123def456 on the repository's current branch (not pushed; the user pushes).", lines: ["- changed dbo/Views/Orders.sql"] };
  assert.deepEqual(commit(done), expected);
  assert.deepEqual(commit({ ...done, warnings }), expected, "a commit that was made shows no warning lines");
});

await t("script that wrote nothing shows sqlsc's warnings under the same head; one that wrote something reads as before", async () => {
  const warnings = ["dbo.Orders was not compared: no definition.", 4, "No view was compared."];
  const warningLines = ["- warning: dbo.Orders was not compared: no definition.", "- warning: No view was compared."];
  assert.deepEqual(lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], warnings }), {
    head: "sql_source script: wrote nothing from dev (azure_sql TestDB). There is nothing to commit from this run.",
    lines: warningLines,
  });
  assert.deepEqual(lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: [], held_back: scriptHolds, warnings }), {
    head: "sql_source script: wrote nothing from dev (azure_sql TestDB); 2 file(s) left as they were (reasons below). There is nothing to commit from this run.",
    lines: [...heldLines, ...warningLines],
  });
  const many = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, warnings: ["w1", "w2", "w3", "w4", "w5", "w6"] });
  assert.deepEqual(many.lines, ["- warning: w1", "- warning: w2", "- warning: w3", "- warning: w4", "- warning: w5", "- and 1 more warnings"]);
  for (const held_back of [undefined, scriptHolds]) {
    const wrote = lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles, held_back, warnings });
    assert.deepEqual(wrote, lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles, held_back }));
    assert.doesNotMatch(wrote.lines.join("\n"), /warning/);
  }
  assert.deepEqual(lib.sqlSourceText({ command: "script" }, { target: scriptTarget, files: scriptFiles, warnings }), {
    head: "sql_source script: wrote 1 file(s) from dev (azure_sql TestDB). Show the user the diff, then sql_source commit with a message (they approve the commit).",
    lines: ["- modified dbo.Changed.sql"],
  });
});

await t("init: a schema filter only for init; it sets up the project's SQL repository and names the commit line", async () => {
  const init = lib.sqlSourceInput({ command: "init", schemas: ["sales", " Finance "], exclude: ["staging"] });
  assert.deepEqual([init.schemas, init.exclude], [["sales", "Finance"], ["staging"]]);
  assert.deepEqual(lib.sqlSourceArgs(init, "/r/sqlsc.yml", ""), ["--json", "--config", "/r/sqlsc.yml", "init", "--schema", "sales", "--schema", "Finance", "--exclude-schema", "staging"]);
  assert.deepEqual(lib.sqlSourceArgs(lib.sqlSourceInput({ command: "init" }), "/r/sqlsc.yml", ""), ["--json", "--config", "/r/sqlsc.yml", "init"], "no filter: sqlsc 1.0.1 flags only");
  assert.match(lib.sqlSourceInput({ command: "status", schemas: ["sales"] }).error, /only for init/);
  assert.match(lib.sqlSourceInput({ command: "init", schemas: ["[x]; drop"] }).error, /schema names/);
  assert.match(lib.sqlSourceInput({ command: "init", objects: ["dbo.v"] }).error, /no objects/);
  assert.match(lib.sqlSourceText({ command: "init" }, { ok: true, command: "init", config: "/r/sqlsc.yml", folder: "database", target: "dev" }).head, /wrote \/r\/sqlsc\.yml.*status.*script the whole dev database.*"baseline from dev"/);
  const root = mkdtempSync(join(tmpdir(), "coop-sqlsrc-init-"));
  mkdirSync(join(root, ".coop"));
  mkdirSync(join(root, "sql"));
  const contract = join(root, ".coop", "project.yml");
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n");
  assert.deepEqual(lib.sqlscInitRoot(join(root, "elsewhere"), contract), { root: join(root, "sql"), name: "warehouse" });
  assert.match(lib.sqlscInitRoot(mkdtempSync(join(tmpdir(), "coop-sqlsrc-nogit-")), null).error, /no SQL repository here/);
  writeFileSync(join(root, "sql", "sqlsc.yml"), "folder: database\n");
  assert.deepEqual(lib.commitLine(join(root, "sql", "sqlsc.yml"), contract), { line: 'agent_allowed_to_commit: ["database/**", "sqlsc.yml", ".gitattributes", ".gitignore"] under repositories.warehouse in .coop/project.yml (/sql-source permissions shows the change and makes it after you approve)', covered: false, conflicts: [], missing: ["database/**", "sqlsc.yml", ".gitattributes", ".gitignore"] });
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n    agent_allowed_to_commit:\n      - \"database/**\"\n");
  assert.equal(lib.commitLine(join(root, "sql", "sqlsc.yml"), contract).covered, false, "database/** alone leaves the setup files sqlsc commit may stage");
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n    agent_allowed_to_commit: [\"database/**\", \"sqlsc.yml\", \".gitattributes\", \".gitignore\"]\n");
  assert.equal(lib.commitLine(join(root, "sql", "sqlsc.yml"), contract).covered, true);
  // An allow glob shaped like one layout's path only does not cover what sqlsc commit stages.
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n    agent_allowed_to_commit: [\"database/dbo/Tables/*.sql\", \"sqlsc.yml\", \".gitattributes\", \".gitignore\"]\n");
  assert.equal(lib.commitLine(join(root, "sql", "sqlsc.yml"), contract).covered, false, "database/dbo/Tables/*.sql leaves Data/, Migrations/ and the type layout");
  assert.ok(lib.sqlscCommitCandidates("database").includes("database/Tables/dbo.Sample.sql") && lib.sqlscCommitCandidates("database").includes("database/Dependencies.json") && lib.sqlscCommitCandidates("database").includes("database/.editorconfig"));
  writeFileSync(contract, "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n    agent_allowed_to_commit: [\"docs/**\"]\n");
  assert.equal(lib.commitLine(join(root, "sql", "sqlsc.yml"), contract).covered, false, "docs/** does not cover database/");
});

// --- the tool, over a stubbed coop-sqlsc -------------------------------------------
if (tools) {
  const registered = new Map();
  const execs = [];
  let sqlsc = () => ({ code: 0, stdout: "{}", stderr: "" });
  const pi = {
    registerTool: (tool) => registered.set(tool.name, tool),
    registerCommand: () => {},
    on: () => {},
    sendUserMessage: () => {},
    getThinkingLevel: () => "off",
    exec: async (bin, args) => {
      execs.push([bin, ...args]);
      if (bin === "git") return { code: 0, stdout: "ada@example.com\n", stderr: "" };
      if (bin === "coop-sqlsc") return sqlsc(args);
      return { code: 1, stdout: "", stderr: "" };
    },
  };
  lib.setSqlSourceEnabled(false);
  tools.default(pi);
  let tool = registered.get("sql_source");
  const repo = mkdtempSync(join(tmpdir(), "coop-sqlsrc-tool-"));
  const run = (params, cwd = repo) => tool.execute("id", params, undefined, undefined, { cwd });

  await t("the tool is not even registered while the switch is off; on, it says when source control is not set up", async () => {
    assert.equal(tool, undefined, "off (the default): no sql_source tool, no fixed context");
    lib.setSqlSourceEnabled(true);
    tools.default(pi);
    tool = registered.get("sql_source");
    assert.ok(tool, "on: sql_source is registered");
    lib.setSqlSourceEnabled(false);
    const off = await run({ command: "status" });
    assert.equal(off.details.state, "off", "switched off mid-session: the loaded tool says so");
    assert.match(off.content[0].text, /\/sql-source on/);
    assert.equal(execs.length, 0, "off: nothing runs");
    lib.setSqlSourceEnabled(true);
    const r = await run({ command: "status" });
    assert.equal(r.details.state, "not_set_up");
    assert.match(r.content[0].text, /not set up/);
  });

  writeFileSync(join(repo, "sqlsc.yml"), "folder: database\n");

  await t("checkout runs as coop-agent:<git user.email> and reports a teammate's checkout", async () => {
    sqlsc = () => ({ code: 1, stderr: "", stdout: JSON.stringify({ ok: false, command: "checkout", user: "coop-agent:ada@example.com", checked_out: [], conflicts: [{ object: "[dbo].[v]", locked_by: "bob@example.com", locked_at: "2026-10-20T10:00:00+00:00" }] }) });
    const r = await run({ command: "checkout", objects: ["dbo.v"], note: "task 12" });
    const call = execs.findLast((e) => e[0] === "coop-sqlsc");
    assert.ok(call.includes("coop-agent:ada@example.com"));
    assert.equal(r.details.state, "refused");
    assert.match(r.content[0].text, /STOP[\s\S]*bob@example\.com/);
  });

  await t("a missing coop-sqlsc reads as not installed, and coop carries on", async () => {
    sqlsc = () => { throw Object.assign(new Error("spawn coop-sqlsc ENOENT"), { code: "ENOENT" }); };
    const r = await run({ command: "status" });
    assert.equal(r.details.state, "not_installed");
    assert.match(r.content[0].text, /not installed/);
  });

  await t("script reads status first and stops on an object changed on both sides; commit never pushes", async () => {
    sqlsc = (args) => args.includes("status")
      ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", changes: [{ action: "changed", origin: "both", type: "view", object: "[dbo].[v]" }, { action: "changed", origin: "database", type: "view", object: "[dbo].[w]" }] }) }
      : { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "script", target: { name: "dev", kind: "azure_sql", database: "Sales" }, files: [{ action: "changed", path: "dbo/Views/w.sql" }] }) };
    execs.length = 0;
    const stop = await run({ command: "script" });
    assert.equal(stop.details.state, "conflict");
    assert.match(stop.content[0].text, /STOP[\s\S]*\[dbo\]\.\[v\]/);
    assert.ok(!execs.some((e) => e[0] === "coop-sqlsc" && e.includes("script")), "nothing was written");
    const one = await run({ command: "script", objects: ["dbo.w"] });
    assert.equal(one.details.state, "ok");
    assert.match(one.content[0].text, /wrote 1 file\(s\)[\s\S]*commit with a message/);
    sqlsc = (args) => args.includes("unlock")
      ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "unlock", released: [{ object: "[dbo].[w]" }], refused: [], not_checked_out: [] }) }
      : { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "commit", commit: "abc123def456789", pushed: null, files: [{ action: "changed", object: "[dbo].[w]", path: "dbo/Views/w.sql" }], skipped: [], held_back: [] }) };
    execs.length = 0;
    const c = await run({ command: "commit", message: "add Region to w" });
    const calls = execs.filter((e) => e[0] === "coop-sqlsc");
    const call = calls.find((e) => e.includes("commit"));
    assert.ok(call.includes("--message") && !call.includes("--push") && !call.includes("--force"));
    const unlock = calls.find((e) => e.includes("unlock"));
    assert.ok(unlock && unlock.includes("coop-agent:ada@example.com") && unlock.at(-1) === "[dbo].[w]" && !unlock.includes("--force"), "the commit releases coop's own checkout of what it committed");
    assert.match(c.content[0].text, /committed 1 file\(s\) as abc123def456[\s\S]*released coop's checkout of \[dbo\]\.\[w\]/);
    assert.ok(!execs.some((e) => e[0] === "git" && e.includes("pull")), "coop never pulls the working tree before sqlsc commit: sqlsc pulls and holds back what came in (#435)");
    assert.ok(execs.some((e) => e[0] === "git" && e.includes("fetch")), "coop still fetches to check the branch can fast-forward");
    sqlsc = () => ({ code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "commit", commit: null, pushed: null, git: { upstream: "origin/main", pulled: 1, pulled_files: ["Views/dbo.v.sql"] }, files: [], skipped: [], held_back: [{ object: "[dbo].[v]", origin: "unknown", reason: "the pull just brought this file in; run get-latest" }] }) });
    const held = await run({ command: "commit", message: "bob" });
    assert.match(held.content[0].text, /nothing committed[\s\S]*left \[dbo\]\.\[v\]: the pull just brought this file in[\s\S]*sqlsc pulled 1 commit\(s\) from origin\/main first \(brought in Views\/dbo\.v\.sql\)/);
  });

  await t("a large partial commit shows refused releases and held objects before the file list is truncated (#704)", async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ action: "changed", object: `dbo.${"LongName".repeat(6)}${i}`, path: `dbo/Views/LongNameForSyntheticFixture${i}.sql` }));
    const commit = { ok: true, command: "commit", commit: "abc123def456", files,
      skipped: [{ object: "dbo.Skipped", locked_by: "Alice" }], held_back: [{ object: "dbo.Held", reason: "edited locally" }] };
    const refused = { object: files.at(-1).object, locked_by: "Bob" };
    const partial = { ok: false, command: "unlock", released: files.slice(0, -1), refused: [refused] };
    for (const release of [partial, null]) {
      sqlsc = (args) => args.includes("unlock")
        ? { code: 1, stderr: "", stdout: release ? JSON.stringify(release) : "" }
        : { code: 0, stderr: "", stdout: JSON.stringify(commit) };
      const result = await run({ command: "commit", message: "synthetic batch" });
      const text = result.content[0].text;
      assert.match(text, /committed 300 file/);
      if (release) {
        assert.ok(text.includes(`${refused.object} stays checked out by Bob`), "release refusal stays visible");
        assert.match(text, /released coop's checkout/);
      } else assert.match(text, /did not answer.*run sql_source release/);
      assert.match(text, /left dbo.Skipped: checked out by Alice/);
      assert.match(text, /left dbo.Held: edited locally/);
      assert.match(text, /more line\(s\) not shown/);
    }
  });

  await t("the sql_source tool shows the hold reason from script stdout", async () => {
    sqlsc = (args) => args.includes("status")
      ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", changes: [] }) }
      : { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "script", target: scriptTarget, files: scriptFiles, held_back: scriptHolds }) };
    const result = await run({ command: "script" });
    assert.equal(result.details.state, "ok");
    assert.match(result.content[0].text, /- left dbo\.Edited: file edited locally/);
    const shown = result.content[0].text.split("\n");
    assert.equal(shown[0], "sql_source script: wrote 1 file(s) from dev (azure_sql TestDB); 2 more left as they were (reasons below). Show the user the diff, then sql_source commit with a message (they approve the commit).");
    assert.deepEqual(shown.slice(1), ["- modified dbo.Changed.sql", ...heldLines]);
    assert.match(result.content[0].text, /- left dbo\.Other: checked out elsewhere/);
  });

  await t("the sql_source tool shows every hold reason and suggests no commit when script wrote nothing", async () => {
    sqlsc = (args) => args.includes("status")
      ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", changes: [] }) }
      : { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "script", target: scriptTarget, files: [], held_back: scriptHolds }) };
    execs.length = 0;
    const result = await run({ command: "script" });
    assert.ok(execs.some((e) => e[0] === "coop-sqlsc" && e.includes("script")), "the script step ran");
    assert.equal(result.details.state, "ok");
    const text = result.content[0].text;
    assert.match(text, /- left dbo\.Edited: file edited locally/);
    assert.match(text, /- left dbo\.Other: checked out elsewhere/);
    assert.match(text, /nothing to commit/);
    assert.doesNotMatch(text, /then sql_source commit/);
    assert.deepEqual(text.split("\n"), [
      "sql_source script: wrote nothing from dev (azure_sql TestDB); 2 file(s) left as they were (reasons below). There is nothing to commit from this run.",
      ...heldLines,
    ]);
  });

  await t("the sql_source tool tells the model an incomplete status is not a match, with the reason and the warning (#704)", async () => {
    const warning = "dbo.Orders was not compared: Azure SQL returned no definition for dbo.Orders.";
    sqlsc = () => ({ code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", target: scriptTarget, changes: [], sides: {}, completeness: { complete: false, reasons: [objectUnread] }, warnings: [warning] }) });
    execs.length = 0;
    const result = await run({ command: "status" });
    assert.ok(execs.some((e) => e[0] === "coop-sqlsc" && e.includes("status")), "the status read ran");
    assert.equal(result.details.state, "ok");
    const text = result.content[0].text;
    const shown = text.split("\n");
    assert.equal(shown[0], `${statusOn}: no difference was found in what could be compared, but SQLSC reports the comparison is incomplete (1 item(s) left out, listed below), so this does not show that the database and the repo match.`);
    assert.match(text, /incomplete/);
    assert.ok(shown.includes(reasonLines[1]), "the reason line");
    assert.ok(shown.includes(`- warning: ${warning}`), "the warning");
    assert.ok(!text.includes(matchHead), "the old head is gone");
    assert.ok(!text.includes(": the database and the repo match."), "no claim of a match");
    assert.equal(claimsMatch(text), false);
  });

  await t("incomplete status keeps warnings visible after malformed and oversized reasons (#704)", async () => {
    const big = "x".repeat(100_000);
    const reasons = [{ path: { toString: null }, kind: "object_unread", detail: big }, ...Array(10).fill({ path: big, detail: big })];
    const warnings = [big, big, big, big, "last visible warning", "extra"];
    sqlsc = () => ({ code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", target: scriptTarget, changes: Array(300).fill(statusChanges[0]), completeness: { complete: false, reasons }, warnings }) });
    const result = await run({ command: "status" });
    const text = result.content[0].text;
    assert.match(text, /incomplete/);
    assert.match(text, /not compared: object_unread: x+…/);
    assert.match(text, /and 1 more not compared/);
    assert.match(text, /warning: last visible warning/);
    assert.match(text, /and 1 more warnings/);
    assert.match(text, /more line\(s\) not shown/);
    assert.ok(text.split("\n… ")[0].length <= 12_000, "modelText adds its omission notice after the cap");
  });

  await t("script stops when its status preflight fails, and the repository file stays as it was (#414)", async () => {
    const file = join(repo, "dbo.v.sql");
    writeFileSync(file, "-- the repo's edit\nCREATE VIEW dbo.v AS SELECT 2 AS n\n");
    const before = readFileSync(file, "utf8");
    const scriptOk = { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "script", files: [{ action: "changed", path: "dbo.v.sql" }] }) };
    for (const status of [
      { code: 1, stderr: "", stdout: JSON.stringify({ ok: false, error: { kind: "connect", message: "transient failure" } }) },
      { code: 1, stderr: "boom", stdout: "not json" },
      { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status" }) },
      { code: null, killed: true, stderr: "", stdout: "" },
    ]) {
      sqlsc = (args) => {
        if (args.includes("status")) return status;
        writeFileSync(file, "CREATE VIEW dbo.v AS SELECT 1 AS n\n");
        return scriptOk;
      };
      execs.length = 0;
      const r = await run({ command: "script" });
      assert.equal(r.details.state, "preflight_failed", JSON.stringify(status));
      assert.match(r.content[0].text, /STOP[\s\S]*did not script anything/);
      assert.ok(!execs.some((e) => e[0] === "coop-sqlsc" && e.includes("script")), "script never ran");
      assert.equal(readFileSync(file, "utf8"), before, "the repository's bytes are kept");
    }
    const aborted = new AbortController();
    aborted.abort();
    sqlsc = (args) => (args.includes("status") ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, changes: [] }) } : scriptOk);
    execs.length = 0;
    const cancelled = await tool.execute("id", { command: "script" }, aborted.signal, undefined, { cwd: repo });
    assert.equal(cancelled.details.state, "preflight_failed");
    assert.ok(!execs.some((e) => e[0] === "coop-sqlsc" && e.includes("script")), "a cancelled preflight never scripts");
  });

  await t("deploy: a dry run shows the script and names the person for production", async () => {
    sqlsc = () => ({ code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "deploy", target: { name: "test", kind: "azure_sql", database: "Sales" }, commit: "abc123def456789", steps: [{ action: "alter", type: "view", object: "[dbo].[v]" }], script: "ALTER VIEW dbo.v AS SELECT 1;", applied: false }) });
    const r = await run({ command: "deploy", environment: "test", ref: "v1.4" });
    const call = execs.findLast((e) => e[0] === "coop-sqlsc");
    assert.ok(call.includes("--dry-run") && call.includes("test") && !call.includes("--confirm"));
    assert.match(r.content[0].text, /dry run.*v1\.4.*Production is released by a person/);
    assert.match(r.content[0].text, /ALTER VIEW/);
    const bad = await run({ command: "deploy", environment: "prod", apply: true });
    assert.equal(bad.details.state, "input_invalid");
  });

  await t("init: git init when needed, then sqlsc init in the project's SQL repository; the first status names the missing commit line once", async () => {
    const home = mkdtempSync(join(tmpdir(), "coop-sqlsrc-home-"));
    mkdirSync(join(home, ".coop"));
    mkdirSync(join(home, "sql"));
    writeFileSync(join(home, ".coop", "project.yml"), "repositories:\n  warehouse:\n    role: sql\n    local_path: sql\n");
    const starts = [];
    tools.default({ ...pi, on: (event, fn) => { if (event === "session_start") starts.push(fn); } });
    const fresh = registered.get("sql_source");
    const go = (params) => fresh.execute("id", params, undefined, undefined, { cwd: home });
    sqlsc = (args) => args.includes("init")
      ? { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "init", config: join(home, "sql", "sqlsc.yml"), folder: "database", target: "dev" }) }
      : { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, command: "status", target: { name: "dev", kind: "azure_sql", database: "Sales" }, changes: [], sides: {} }) };
    execs.length = 0;
    const r = await go({ command: "init", schemas: ["sales"] });
    assert.equal(r.details.state, "ok", r.content[0].text);
    assert.deepEqual(execs[0], ["git", "init", join(home, "sql")], "not a repository yet: git init first");
    assert.deepEqual(execs[1], ["coop-sqlsc", "--json", "--config", join(home, "sql", "sqlsc.yml"), "init", "--schema", "sales"]);
    assert.match(r.content[0].text, /baseline from dev[\s\S]*new git repository[\s\S]*agent_allowed_to_commit: \["database\/\*\*", "sqlsc\.yml", "\.gitattributes", "\.gitignore"\] under repositories\.warehouse/);
    writeFileSync(join(home, "sql", "sqlsc.yml"), "folder: database\n");
    assert.equal((await go({ command: "init" })).details.state, "already_set_up");
    const first = await go({ command: "status" });
    assert.match(first.content[0].text, /coop can commit these files only once the project file has agent_allowed_to_commit/);
    const second = await go({ command: "status" });
    assert.doesNotMatch(second.content[0].text, /agent_allowed_to_commit/, "once per session");
    // A new session in the same process (/new, the window) names it again.
    for (const fn of starts) { try { await fn({}, { cwd: home, hasUI: false, ui: { notify: () => {}, setStatus: () => {} }, sessionManager: { getSessionId: () => "s2", getSessionFile: () => "" } }); } catch { /* other session_start work needs more of Pi */ } }
    const third = await go({ command: "status" });
    assert.match(third.content[0].text, /coop can commit these files only once/, "session_start forgets the shown hint");
  });

  await t("the /sql-source command turns the switch on and off for this Windows user", async () => {
    const commands = new Map();
    const notices = [];
    const pi2 = { ...pi, registerCommand: (name, cmd) => commands.set(name, cmd), registerTool: () => {} };
    tools.default(pi2);
    const cmd = commands.get("sql-source");
    assert.ok(cmd, "/sql-source is registered");
    const ctx = { cwd: repo, ui: { notify: (m) => notices.push(m) } };
    await cmd.handler("off", ctx);
    assert.equal(lib.sqlSourceEnabled(), false);
    await cmd.handler("on", ctx);
    assert.equal(lib.sqlSourceEnabled(), true);
    await cmd.handler("", ctx);
    assert.match(notices.at(-1), /ON for this Windows user/);
    await cmd.handler("maybe", ctx);
    assert.match(notices.at(-1), /Usage/);
  });
}

// --- guardrails --------------------------------------------------------------------
if (guards) {
  const { sqlscShellRisk, decideSqlSource } = guards;
  await t("shell: sqlsc commit, checkin and any write without -t dev|test are hard-blocked; reads and coop's own checkouts pass", async () => {
    for (const cmd of ["sqlsc commit -m x", "coop-sqlsc --json checkin", "sqlsc --config a/sqlsc.yml checkin dbo.v -m done", "cd sql && sqlsc commit --push", "coop-sqlsc.exe commit",
      "sqlsc deploy --ref v1", "sqlsc deploy -t prod --ref v1 --confirm prod", "sqlsc deploy -t gold", "sqlsc get-latest", "sqlsc get-latest -t prod", "sqlsc --target live get-latest", "sqlsc get-latest -t dev --force dbo.v"]) {
      assert.equal(sqlscShellRisk(cmd)?.hard, true, cmd);
    }
    for (const cmd of ["sqlsc status", "coop-sqlsc --json diff dbo.v", "sqlsc locks", "sqlsc checkin --no-commit", "sqlsc get-latest --dry-run", "sqlsc deploy -t prod --ref v1 -o r.sql", "sqlsc deploy --dry-run", "sqlsc checkout dbo.v --as coop-agent:ada@example.com", "echo sqlsc commit", "sqlsc history -t prod"]) {
      assert.equal(sqlscShellRisk(cmd), null, cmd);
    }
  });
  await t("shell: dev/test writes are classified then ask; forced unlocks, the guard and acting as someone else ask", async () => {
    for (const cmd of ["sqlsc get-latest -t dev", "sqlsc -t test get-latest", "sqlsc deploy -t test --ref v1", "sqlsc --config x/sqlsc.yml deploy --target=dev", "sqlsc unlock dbo.v --force", "sqlsc guard install", "sqlsc checkout dbo.v --as bob@example.com"]) {
      const risk = sqlscShellRisk(cmd);
      assert.ok(risk && !risk.hard, cmd);
    }
    assert.deepEqual(sqlscShellRisk("sqlsc get-latest -t dev").write, { verb: "get-latest", target: "dev", config: "" });
    assert.deepEqual(sqlscShellRisk("sqlsc --config x/sqlsc.yml deploy --target=test --ref v2").write, { verb: "deploy", target: "test", config: "x/sqlsc.yml" });
    assert.equal(sqlscShellRisk("sqlsc get-latest -t dev").sessionKey, "sqlsc:get-latest:dev");
    assert.equal(sqlscShellRisk("sqlsc deploy -t test").sessionKey, null, "a release asks every time");
  });
  await t("tool: get_latest and deploy with apply ask; commit asks every time", async () => {
    assert.equal(decideSqlSource({ input: { command: "get_latest", apply: true } }).action, "ask");
    assert.deepEqual(decideSqlSource({ input: { command: "commit", message: "m" } }).write, { verb: "commit", environment: "repo" });
    assert.deepEqual(decideSqlSource({ input: { command: "deploy", environment: "test", apply: true } }).write, { verb: "deploy", environment: "test" });
    assert.deepEqual(decideSqlSource({ input: { command: "init" } }).write, { verb: "init", environment: "repo" });
    for (const input of [{ command: "get_latest" }, { command: "deploy", environment: "test" }, { command: "checkout", objects: ["x"] }, { command: "script" }, {}]) {
      assert.equal(decideSqlSource({ input }).action, "allow", JSON.stringify(input));
    }
  });

  // The real handler over a client folder: a contract naming the dev target and
  // an sqlsc.yml; a stubbed coop-sqlsc answers `targets`.
  const client = mkdtempSync(join(tmpdir(), "coop-sqlsrc-client-"));
  mkdirSync(join(client, ".coop"));
  writeFileSync(join(client, ".coop", "project.yml"), `profile:
  client: 'Contoso'
sql_targets:
  default_environment: dev
  dev:
    kind: azure_sql
    server: contoso-dev.database.windows.net
    database: Sales
  prod:
    kind: azure_sql
    server: contoso-prod.database.windows.net
    database: Sales
`);
  writeFileSync(join(client, "sqlsc.yml"), "folder: database\ntarget: dev\n");
  let targets = [
    { name: "dev", kind: "azure_sql", server: "contoso-dev.database.windows.net", database: "Sales", protected: false, source: "coop project.yml" },
    { name: "test", kind: "azure_sql", server: "contoso-prod.database.windows.net", database: "Sales", protected: false, source: "sqlsc.yml" },
  ];
  const handlers = {};
  guards.default({
    on: (ev, h) => (handlers[ev] = h),
    registerCommand: () => {},
    exec: async (bin, args) => (bin === "coop-sqlsc" && args.includes("targets") ? { stdout: JSON.stringify({ ok: true, targets }), code: 0, stderr: "" } : { stdout: "", code: 0, stderr: "" }),
  });
  guards.resetSessionGovernance();
  let confirms = 0;
  const ctx = { cwd: client, hasUI: true, ui: { confirm: async () => { confirms++; return false; }, notify: () => {} } };
  await t("handler: commits and unnamed writes are blocked without asking; a vouched-for dev write asks", async () => {
    const commit = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc commit -m wip" } }, ctx);
    assert.ok(commit?.block && /never commit source/.test(commit.reason) && /Check in/.test(commit.reason));
    const deploy = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc deploy --ref v1" } }, ctx);
    assert.ok(deploy?.block && /-t dev or -t test/.test(deploy.reason) && /--output/.test(deploy.reason));
    const prod = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc deploy -t prod --ref v1 --confirm prod" } }, ctx);
    assert.ok(prod?.block, "a production release is a person's");
    assert.equal(confirms, 0, "blocked, never asked");
    const apply = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc get-latest -t dev" } }, ctx);
    assert.ok(apply?.block && /declined/.test(apply.reason));
    assert.equal(confirms, 1, "dev matched the project file: asked");
    const tool = await handlers.tool_call({ toolName: "sql_source", input: { command: "get_latest", apply: true } }, ctx);
    assert.ok(tool?.block && /declined/.test(tool.reason));
    assert.equal(confirms, 2);
    assert.equal(await handlers.tool_call({ toolName: "sql_source", input: { command: "status" } }, ctx), undefined);
    assert.equal(await handlers.tool_call({ toolName: "sql_source", input: { command: "deploy", environment: "test" } }, ctx), undefined, "a dry run passes");
    const headless = await handlers.tool_call({ toolName: "sql_source", input: { command: "get_latest", apply: true } }, { cwd: client, hasUI: false });
    assert.ok(headless?.block && /headless/.test(headless.reason));
  });
  await t("handler: a target the project file does not vouch for is blocked, whatever its name", async () => {
    // sqlsc.yml's "test" points at the production server.
    const shell = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc deploy -t test --ref v1" } }, ctx);
    assert.ok(shell?.block && /production/.test(shell.reason), shell?.reason);
    const tool = await handlers.tool_call({ toolName: "sql_source", input: { command: "deploy", environment: "test", ref: "v1", apply: true } }, ctx);
    assert.ok(tool?.block && /production/.test(tool.reason), tool?.reason);
    // The contract has no test entry at all: unlabelled counts as production.
    targets = [{ name: "test", kind: "azure_sql", server: "contoso-test.database.windows.net", database: "Sales", protected: false, source: "sqlsc.yml" }];
    const unlabelled = await handlers.tool_call({ toolName: "sql_source", input: { command: "deploy", environment: "test", apply: true } }, ctx);
    assert.ok(unlabelled?.block && /unlabelled/.test(unlabelled.reason), unlabelled?.reason);
    // sqlsc not answering: fail closed.
    targets = null;
    const silent = await handlers.tool_call({ toolName: "sql_source", input: { command: "get_latest", apply: true } }, ctx);
    assert.ok(silent?.block && /no target named dev/.test(silent.reason), silent?.reason);
    assert.equal(confirms, 2, "none of these asked");
  });
  await t("handler: a commit asks only where the project file lets coop commit the sqlsc folder, and the shell form points to the tool", async () => {
    const shell = await handlers.tool_call({ toolName: "bash", input: { command: "sqlsc commit -m wip" } }, ctx);
    assert.ok(shell?.block && /sql_source tool \(command commit/.test(shell.reason), shell?.reason);
    const refused = await handlers.tool_call({ toolName: "sql_source", input: { command: "commit", message: "add Region" } }, ctx);
    assert.ok(refused?.block && /agent_allowed_to_commit/.test(refused.reason) && /database\/\*\*/.test(refused.reason), refused?.reason);
    assert.equal(confirms, 2, "not asked: the project file does not allow it");
    writeFileSync(join(client, ".coop", "project.yml"), `${readFileSync(join(client, ".coop", "project.yml"), "utf8")}repositories:
  warehouse:
    role: sql
    local_path: .
    agent_allowed_to_commit:
      - "database/**"
      - "sqlsc.yml"
      - ".gitattributes"
      - ".gitignore"
`);
    guards.resetSessionGovernance();
    const asked = await handlers.tool_call({ toolName: "sql_source", input: { command: "commit", message: "add Region" } }, ctx);
    assert.ok(asked?.block && /declined/.test(asked.reason), asked?.reason);
    assert.equal(confirms, 3, "asked once the folder is allowed");
    const headless = await handlers.tool_call({ toolName: "sql_source", input: { command: "commit", message: "add Region" } }, { cwd: client, hasUI: false });
    assert.ok(headless?.block && /headless/.test(headless.reason));
    assert.equal(await handlers.before_agent_start?.(), undefined, "no unscripted dev write: no note");
  });
  await t("handler: init asks once where there is something to set up, and is blocked headlessly", async () => {
    assert.equal(await handlers.tool_call({ toolName: "sql_source", input: { command: "init" } }, ctx), undefined, "already set up: the tool says so, nothing to ask");
    const fresh = mkdtempSync(join(tmpdir(), "coop-sqlsrc-fresh-"));
    mkdirSync(join(fresh, ".git"));
    const before = confirms;
    const asked = await handlers.tool_call({ toolName: "sql_source", input: { command: "init" } }, { ...ctx, cwd: fresh });
    assert.ok(asked?.block && /declined/.test(asked.reason), asked?.reason);
    assert.equal(confirms, before + 1);
    const headless = await handlers.tool_call({ toolName: "sql_source", input: { command: "init" } }, { cwd: fresh, hasUI: false });
    assert.ok(headless?.block && /headless/.test(headless.reason));
  });
}

await t("pull before commit: fetch + fast-forward check only (sqlsc pulls); no upstream skips with a note", async () => {
  const fake = (script) => async (bin, args) => {
    assert.equal(bin, "git");
    assert.equal(args[2], "-c"); assert.equal(args[3], "credential.interactive=never");
    const sub = args[4] === "rev-parse" ? "upstream" : args[4] === "rev-list" ? "behind" : args[4] === "merge-base" ? "ancestor" : args[4];
    const r = script[sub];
    if (r === undefined) throw new Error(`unexpected git ${sub}`);
    return typeof r === "function" ? r(args) : r;
  };
  const ok = { code: 0, stdout: "", stderr: "" };
  const main = { ...ok, stdout: "origin/main\n" };
  const none = await lib.checkUpstream(fake({ upstream: { code: 128, stdout: "", stderr: "no upstream" } }), "/r");
  assert.ok(none.ok && none.behind === 0 && /no upstream branch/.test(none.note));
  const current = await lib.checkUpstream(fake({ upstream: main, fetch: ok, behind: { ...ok, stdout: "0\n" } }), "/r");
  assert.ok(current.ok && /up to date with origin\/main/.test(current.note));
  const ahead = await lib.checkUpstream(fake({ upstream: main, fetch: ok, behind: { ...ok, stdout: "2\n" }, ancestor: ok }), "/r");
  assert.ok(ahead.ok && ahead.behind === 2 && /sqlsc pulls 2 commit\(s\) from origin\/main first/.test(ahead.note), "the prompt says what the pull will do");
  const diverged = await lib.checkUpstream(fake({ upstream: main, fetch: ok, behind: { ...ok, stdout: "1\n" }, ancestor: { code: 1, stdout: "", stderr: "" } }), "/r");
  assert.ok(!diverged.ok && /cannot fast-forward/.test(diverged.reason) && /pulls or rebases by hand/.test(diverged.reason), "stops before any prompt");
  const offline = await lib.checkUpstream(fake({ upstream: main, fetch: { code: 128, stdout: "", stderr: "fatal: unable to access" } }), "/r");
  assert.ok(!offline.ok && /could not fetch origin/.test(offline.reason));
  assert.equal(lib.pullBeforeCommit, undefined, "coop never pulls the working tree itself: sqlsc's commit pulls and records what came in (#435)");
  assert.match(lib.pullRefusalText(diverged), /not committed; 1 commit\(s\) behind origin\/main/);
  const nogit = await lib.checkUpstream(async () => { throw new Error("spawn git ENOENT"); }, "/r");
  assert.ok(nogit.ok && /no upstream/.test(nogit.note), "no git at all: commit as before (sqlsc reports)");
});

console.log(`✓ sql-source tests passed (${n})${dist ? "" : " (lib only: set COOP_TEST_DIST for the tool and guardrails)"}`);
