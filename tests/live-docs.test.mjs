// Lineage docs from the live dev database: the coop-tools side (what /setup-docs
// offers, what a session start refreshes, how a result reads). The helper that
// resolves the dev targets and runs coop-data-doc is tests/live-docs.test.py.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dist = process.env.COOP_TEST_DIST;
if (!dist) { console.error("COOP_TEST_DIST not set"); process.exit(1); }
const tools = await import(pathToFileURL(join(dist, "coop-tools.mjs")).href);

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const root = mkdtempSync(join(tmpdir(), "coop-live-docs-"));

t("a config reads a live database only with a filled live_sources block", () => {
  assert.equal(tools.hasLiveSources('repos:\n  sql:\n    path: "./sql"\n'), false);
  assert.equal(tools.hasLiveSources("live_sources: {}\noutput:\n  dir: x\n"), false);
  assert.equal(tools.hasLiveSources("# live_sources:\n#   dev:\n"), false);
  assert.equal(tools.hasLiveSources('live_sources:\n  "dev":\n    server: "h"\n'), true);
  assert.equal(tools.hasLiveSources('live_sources:   # from dev\r\n  "dev":\r\n    server: "h"\r\n'), true);
});

t("the live choice is offered only when the project file names a dev SQL target", () => {
  const none = join(root, "none");
  mkdirSync(join(none, ".coop"), { recursive: true });
  writeFileSync(join(none, ".coop", "project.yml"), "profile:\n  client: 'Contoso'\n");
  assert.equal(tools.hasDevSqlTarget(none), false);
  assert.equal(tools.hasDevSqlTarget(join(root, "no-contract")), false);

  const prodOnly = join(root, "prod");
  mkdirSync(join(prodOnly, ".coop"), { recursive: true });
  writeFileSync(join(prodOnly, ".coop", "project.yml"), "sql_targets:\n  default_environment: dev\n  dev:\n    kind: 'azure_sql'\n    server: ''\n    database: ''\n  prod:\n    kind: 'azure_sql'\n    server: 'contoso.database.windows.net'\n    database: 'ContosoDW'\n");
  assert.equal(tools.hasDevSqlTarget(prodOnly), false);

  const dev = join(root, "dev");
  mkdirSync(join(dev, ".coop"), { recursive: true });
  writeFileSync(join(dev, ".coop", "project.yml"), "sql_targets:\n  default_environment: dev\n  dev:\n    kind: 'azure_sql'\n    server: 'contoso-dev.database.windows.net'\n    database: 'ContosoDW'\n");
  assert.equal(tools.hasDevSqlTarget(dev), true);

  const named = join(root, "named");
  mkdirSync(join(named, ".coop"), { recursive: true });
  writeFileSync(join(named, ".coop", "project.yml"), "sql_targets:\n  default_environment: test\n  test:\n    kind: 'azure_sql'\n    server: 'contoso-test.database.windows.net'\n    database: 'ContosoDW'\n  named:\n    lake:\n      dev:\n        kind: 'azure_sql'\n        server: 'contoso-lake-dev.database.windows.net'\n        database: 'Lake'\n");
  assert.equal(tools.hasDevSqlTarget(named), true);
});

t("/setup-docs takes live and refresh; any other word is the wizard", () => {
  assert.equal(tools.setupDocsMode("live"), "live");
  assert.equal(tools.setupDocsMode("  Refresh \n"), "refresh");
  assert.equal(tools.setupDocsMode(""), "");
  assert.equal(tools.setupDocsMode(undefined), "");
  assert.equal(tools.setupDocsMode("live now"), "");
  assert.equal(tools.setupDocsMode("refresh --prod"), "");
});

t("a refresh reads as one clause per source, with no host and no token", () => {
  const text = tools.liveDocsSummary({ sources: [
    { name: "dev", state: "taken", objects: { view: 9, table: 5, procedure: 1 }, unread: 2 },
    { name: "dev_lake", state: "fresh", age_days: 2.5 },
    { name: "other", state: "not_a_dev_target" },
    { name: "slow", state: "tool_timeout" },
    { name: "bad", state: "snapshot_failed" },
  ] });
  assert.equal(text, "dev: 1 procedure, 5 table, 9 view; 2 could not be read with this sign-in; dev_lake: up to date (2.5 day(s) old); other: skipped, it is not a dev target of .coop/project.yml; slow: the read did not finish in time; bad: the read failed (run `coop data-doc snapshot bad` in a shell for the reason)");
  assert.equal(tools.liveDocsSummary({}), "");
  assert.equal(tools.LIVE_DOCS_MAX_AGE_DAYS, 7);
});

t("what changed in dev reads as one clause per compared source, a few names each, and points at the full list", () => {
  const many = Array.from({ length: 7 }, (_, i) => `dbo.t${i} (table)`);
  const text = tools.liveDocsChanges({ sources: [
    { name: "dev", state: "taken", since: "2026-11-17T06:00:00Z", changes: { added: ["sales.usp_load (procedure)"], changed: many, removed: [] }, changes_file: "live/dev-changes.md" },
    { name: "dev_lake", state: "taken", since: "2026-11-17T06:00:00Z", changes: { added: [], changed: [], removed: [] }, changes_file: "live/dev-changes.md" },
    { name: "first", state: "taken" },
    { name: "stale", state: "fresh", age_days: 1 },
  ] });
  assert.equal(text, "What changed in dev: dev since 2026-11-17: added sales.usp_load (procedure); changed dbo.t0 (table), dbo.t1 (table), dbo.t2 (table), dbo.t3 (table), dbo.t4 (table) and 2 more. dev_lake since 2026-11-17: nothing changed. Full list: live/dev-changes.md.");
  assert.equal(tools.liveDocsChanges({ sources: [{ name: "first", state: "taken" }] }), "", "a first read has nothing to compare with");
  assert.equal(tools.liveDocsChanges({}), "");
});

// The session-start refresh (background, once per config) says when live/.gitignore
// could not be written, as /setup-docs and /setup-docs refresh do: a teammate's
// clone whose live/ is a link gets the one warning line on their first start. The
// helper is a stub live_docs.py under a fake COOP_ROOT (every other entry links to
// the real tree) run by the Python found here; the capture harness is the fake Pi.
{
  const { spawnSync } = await import("node:child_process");
  const { lstatSync, mkdirSync: mkdir, readdirSync, symlinkSync, writeFileSync: write, chmodSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { captureSession, makeFixture, useHome } = await import("./cw1-capture.mjs");
  const which = (name) => { const r = spawnSync(process.platform === "win32" ? "where" : "which", [name], { encoding: "utf8" }); return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : ""; };
  const python = which("python3") || which("python");
  if (!python) console.log("  - skipped the session-start warning check: no python3 or python on PATH");
  else {
    const real = fileURLToPath(new URL("..", import.meta.url));
    const fake = join(root, "fake-root");
    mkdir(join(fake, "lib"), { recursive: true });
    const linkable = (target) => { try { return lstatSync(target).isDirectory() ? "dir" : "file"; } catch { return "file"; } };
    for (const entry of readdirSync(real)) if (entry !== "lib" && entry !== ".git") symlinkSync(join(real, entry), join(fake, entry), linkable(join(real, entry)));
    for (const entry of readdirSync(join(real, "lib"))) if (entry !== "live_docs.py") symlinkSync(join(real, "lib", entry), join(fake, "lib", entry), linkable(join(real, "lib", entry)));
    const stub = join(fake, "lib", "live_docs.py");
    write(stub, 'import json, sys\nsys.stdin.read()\nprint(json.dumps({"ok": True, "state": "ok", "taken": 0, "sources": [], "live_ignore": "not_written"}))\n');
    chmodSync(stub, 0o755);
    const fx = makeFixture();
    useHome(fx.home);
    writeFileSync(join(fx.project, "coop-data-doc.yml"), 'repos:\n  sql:\n    path: "./live/dev"\nlive_sources:\n  dev:\n    server: "contoso-dev.database.windows.net"\n    database: "ContosoDW"\n    repo: "sql"\n');
    const saved = { COOP_ROOT: process.env.COOP_ROOT, COOP_FABRIC_PYTHON: process.env.COOP_FABRIC_PYTHON };
    process.env.COOP_ROOT = fake;
    process.env.COOP_FABRIC_PYTHON = python;
    try {
      const capture = await captureSession(dist, { project: fx.project });
      // The refresh runs in the background of the session start: wait for its line.
      const until = Date.now() + 20_000;
      const warned = () => capture.notices.filter(([text]) => /could not write live\/\.gitignore/.test(text));
      while (!warned().length && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(warned(), [["coop could not write live/.gitignore; add a .gitignore holding `*` to the live folder yourself so the dev definitions are never committed.", "warning"]], `the session-start refresh warns once; notices: ${JSON.stringify(capture.notices)}`);
      assert.equal(capture.notices.filter(([text]) => /not refreshed from dev/.test(text)).length, 0, "nothing was due: no other line");
      n++;
      console.log("  ✓ the session-start refresh says once when live/.gitignore could not be written");
    } finally {
      for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
      rmSync(fx.root, { recursive: true, force: true });
    }
  }
}

rmSync(root, { recursive: true, force: true });
console.log(`✓ live docs (${n} tests)`);
