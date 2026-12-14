#!/usr/bin/env python3
"""Offline tests for lib/live_docs.py: lineage docs from the live dev database,
read by a stub `coop-data-doc` (the pinned package's `show-config`, `config-set`
and `snapshot`)."""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import stat
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent

# Windows runners default stdout to cp1252, which cannot encode the check mark.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass
sys.path.insert(0, str(ROOT / "lib"))


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "lib" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


sq = load("sql_query")
ld = load("live_docs")

WH_HOST = "abc.datawarehouse.fabric.microsoft.com"
SQL_HOST = "contoso-dev.database.windows.net"
TAKEN = datetime(2026, 11, 24, 16, 0, tzinfo=timezone.utc)

# The stub keeps the config as JSON beside the path it is given (the real package
# renders YAML; coop only ever reads it back through show-config) and records
# every call with the token it was handed, which travels in the environment only.
STUB = '''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
argv = sys.argv[1:]
log = os.environ.get("COOP_TEST_RECORD", "")
if log:
    with open(log, "a", encoding="utf-8") as fh:
        ignore = Path(argv[argv.index("--config") + 1]).parent / "live" / ".gitignore"
        fh.write(json.dumps({"argv": argv, "token": os.environ.get("COOP_DATA_DOC_ACCESS_TOKEN", ""), "ignore": ignore.is_file()}) + "\\n")
config = Path(argv[argv.index("--config") + 1])
store = config.with_suffix(".json")
data = json.loads(store.read_text(encoding="utf-8")) if store.is_file() else {"repos": {}, "live_sources": {}}
if argv[0] == "show-config":
    print(json.dumps({**data, "exists": config.is_file(), "path": str(config)}))
elif argv[0] == "config-set":
    patch = json.load(sys.stdin)
    data["repos"].update(patch.get("repos", {}))
    if "live_sources" in patch:
        data["live_sources"] = patch["live_sources"]
    store.write_text(json.dumps(data), encoding="utf-8")
    config.write_text("# stub\\n", encoding="utf-8")
    print("Wrote")
elif argv[0] == "snapshot":
    name = argv[1]
    if name == os.environ.get("COOP_TEST_FAIL", ""):
        print("boom", file=sys.stderr)
        sys.exit(1)
    folder = config.parent / data["repos"][data["live_sources"][name]["repo"]]["path"]
    folder.mkdir(parents=True, exist_ok=True)
    # the object files this read "found": {relative path: text}, like the real snapshot
    files = json.loads(os.environ.get("COOP_TEST_FILES", "{}"))
    for relative, text in files.items():
        (folder / relative).parent.mkdir(parents=True, exist_ok=True)
        (folder / relative).write_text(text, encoding="utf-8")
    taken_at = os.environ.get("COOP_TEST_TAKEN", "2026-11-24T16:00:00Z")
    # the real manifest records which server and database it read (coop-data-doc's snapshot_is_of)
    source = data["live_sources"][name]
    (folder / ".coop-data-doc-snapshot.json").write_text(json.dumps({"taken_at": taken_at, "server": source["server"], "database": source["database"], "files": sorted(files)}), encoding="utf-8")
    print(json.dumps({"command": "snapshot", "sources": [{"source": name, "path": str(folder), "skipped": False,
        "taken_at": taken_at, "counts": {"table": 2, "view": 1}, "written": 3, "removed": 0,
        "unread": [{"schema": "dbo", "name": "v", "type": "view", "why": "x"}], "renamed": [], "dependencies": 1, "dependencies_error": None}]}))
'''


def write_stub(folder: Path) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        script = folder / "coop-data-doc.py"
        script.write_text(STUB, encoding="utf-8")
        wrapper = folder / "coop-data-doc.cmd"
        wrapper.write_text(f'@"{sys.executable}" "{script}" %*\r\n', encoding="ascii")
        return wrapper
    stub = folder / "coop-data-doc"
    stub.write_text(STUB, encoding="utf-8")
    stub.chmod(stub.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return stub


CONTRACT = """schema_version: 1
profile:
  client: Contoso
sql_targets:
  default_environment: dev
  dev:
    kind: azure_sql
    server: "contoso-dev.database.windows.net"
    database: ContosoDW
  prod:
    kind: azure_sql
    server: "contoso.database.windows.net"
    database: ContosoDW
  named:
    lake:
      dev:
        kind: azure_sql
        server: "contoso-lake-dev.database.windows.net"
        database: ContosoLake
"""


def fake_resolve_target(*, cwd=None, environment=None):
    database = {"dev": "ContosoDW", "dev@lake": "ContosoLake"}.get(environment)
    if database is None:
        return None, sq.result("target_invalid")
    return sq.ResolvedTarget("azure_sql", "dev", database, server="unused"), None


def fake_resolve_connection(target):
    host = SQL_HOST if target.database == "ContosoDW" else WH_HOST
    return host, "tok-" + target.database, None


resolving = lambda: mock.patch.multiple(sq, resolve_target=mock.Mock(side_effect=fake_resolve_target), resolve_connection=mock.Mock(side_effect=fake_resolve_connection))  # noqa: E731
no_resolving = lambda: mock.patch.multiple(sq, resolve_target=mock.Mock(side_effect=AssertionError("nothing is resolved")), resolve_connection=mock.Mock(side_effect=AssertionError("nothing is minted")))  # noqa: E731


def calls(record: Path) -> list[dict]:
    return [json.loads(line) for line in record.read_text(encoding="utf-8").splitlines()] if record.exists() else []


# --- input shape ------------------------------------------------------------------
with no_resolving():
    assert ld.execute({"command": "drop"})["state"] == "input_invalid"
    assert ld.execute("refresh")["state"] == "input_invalid"
    assert ld.execute({"command": "refresh", "config": "x", "object": "y"})["state"] == "input_invalid"
    assert ld.execute({"command": "setup", "config": "x", "max_age_days": 1})["state"] == "input_invalid"

with tempfile.TemporaryDirectory() as tmp:
    stub = write_stub(Path(tmp) / "bin")
    record = Path(tmp) / "record.jsonl"
    os.environ[ld.TOOL_ENV] = str(stub)
    os.environ["COOP_TEST_RECORD"] = str(record)
    os.environ[ld.TOKEN_ENV] = "stale-token-from-the-parent"
    root = Path(tmp) / "work" / "contoso"
    (root / ".coop").mkdir(parents=True)
    (root / ".coop" / "project.yml").write_text(CONTRACT, encoding="utf-8")
    config = root / "coop-data-doc.yml"

    # Only a file named coop-data-doc.yml; refresh and status need it to exist.
    with no_resolving():
        assert ld.setup(cwd=root, config=str(root / "other.yml"))["state"] == "config_unavailable"
        assert ld.refresh(cwd=root, config=str(config))["state"] == "config_unavailable"
        assert ld.status(cwd=root, config=str(config))["state"] == "config_unavailable"

    # setup: every dev target (never prod) becomes a live source through config-set.
    with resolving():
        out = ld.setup(cwd=root, config=str(config))
    assert out["ok"], out
    assert [(s["name"], s["target"], s["repo"], s["path"], s["database"]) for s in out["sources"]] == [
        ("dev", "dev", "sql", "./live/dev", "ContosoDW"),
        ("dev_lake", "dev@lake", "sql_lake", "./live/dev_lake", "ContosoLake"),
    ], out
    # the host is in the config and nowhere in the answer
    assert SQL_HOST not in json.dumps(out) and WH_HOST not in json.dumps(out) and "tok-" not in json.dumps(out)
    stored = json.loads(config.with_suffix(".json").read_text(encoding="utf-8"))
    assert stored["live_sources"] == {
        "dev": {"server": SQL_HOST, "database": "ContosoDW", "repo": "sql", "environment": "dev"},
        "dev_lake": {"server": WH_HOST, "database": "ContosoLake", "repo": "sql_lake", "environment": "dev"},
    }, stored
    assert stored["repos"]["sql"] == {"path": "./live/dev", "include": ["**/*.sql"], "exclude": []}
    # no call so far carried a token, on the command line or in the environment
    assert all(c["token"] == "" and "tok-" not in " ".join(c["argv"]) for c in calls(record)), calls(record)
    # live/ is git-ignored from setup on, before any snapshot exists.
    assert out["live_ignore"] == "written", out
    assert (root / "live" / ".gitignore").read_bytes() == b"*\n", "LF on every platform"
    assert not any((root / "live").glob("*/")), "setup takes no snapshot"

    # status before any snapshot: both sources have no age; nothing is resolved.
    with no_resolving():
        info = ld.status(cwd=root, config=str(config), now=TAKEN)
    assert info["state"] == "ok" and info["sources"] == [{"name": "dev", "age_days": None}, {"name": "dev_lake", "age_days": None}], info

    # refresh: one snapshot per source, each with its own database's token, in the
    # child's environment only. An existing live/.gitignore is left exactly as it is.
    (root / "live" / ".gitignore").write_text("custom\n", encoding="utf-8")
    record.unlink()
    with resolving():
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN)
    assert out["state"] == "ok" and out["taken"] == 2, out
    assert out["live_ignore"] == "present", out
    assert (root / "live" / ".gitignore").read_text(encoding="utf-8") == "custom\n"
    assert all(c["ignore"] for c in calls(record) if c["argv"][0] == "snapshot"), ("the ignore is there before each snapshot", calls(record))
    (root / "live" / ".gitignore").write_text("*\n", encoding="utf-8")
    assert out["sources"][0] == {"name": "dev", "state": "taken", "taken_at": "2026-11-24T16:00:00Z", "objects": {"table": 2, "view": 1}, "written": 3, "removed": 0, "unread": 1, "renamed": 0}, out
    snaps = [c for c in calls(record) if c["argv"][0] == "snapshot"]
    assert [(c["argv"][1], c["token"]) for c in snaps] == [("dev", "tok-ContosoDW"), ("dev_lake", "tok-ContosoLake")], snaps
    assert all(c["argv"] == ["snapshot", c["argv"][1], "--json", "--config", str(config)] for c in snaps)
    assert all(c["token"] == "" for c in calls(record) if c["argv"][0] != "snapshot"), "only the snapshot child gets a token"
    assert "tok-" not in json.dumps(out) and SQL_HOST not in json.dumps(out)

    # A fresh snapshot is skipped before anything is resolved or minted.
    record.unlink()
    with no_resolving():
        out = ld.refresh(cwd=root, config=str(config), max_age_days=7, now=TAKEN + timedelta(days=2))
    assert out["state"] == "ok" and out["taken"] == 0 and [s["state"] for s in out["sources"]] == ["fresh", "fresh"], out
    assert not [c for c in calls(record) if c["argv"][0] == "snapshot"]
    with resolving():
        out = ld.refresh(cwd=root, config=str(config), max_age_days=7, now=TAKEN + timedelta(days=8))
    assert out["taken"] == 2, out
    for bad in (-1, True, "7", 1.5):
        assert ld.refresh(cwd=root, config=str(config), max_age_days=bad)["state"] == "input_invalid"

    # A source repointed at another database keeps its folder: that folder's
    # snapshot is not a read of the database the config names now, so it is due
    # however new it is (#663), as the Docs pane reads it. Names match trimmed and
    # in any letter case; a manifest without both names matches nothing.
    manifest_path = root / "live" / "dev" / ".coop-data-doc-snapshot.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for recorded, due in (
        ({"database": "OldDW"}, True),
        ({"server": "contoso-old.database.windows.net"}, True),
        ({"database": ""}, True),
        ({"database": None}, True),
        ({"server": f"  {SQL_HOST.upper()} ", "database": "contosodw"}, False),
    ):
        manifest_path.write_text(json.dumps({**manifest, **recorded}), encoding="utf-8")
        with no_resolving():
            info = ld.status(cwd=root, config=str(config), now=TAKEN + timedelta(days=2))
        assert info["sources"][0] == {"name": "dev", "age_days": None if due else 2.0}, (recorded, info)
        record.unlink(missing_ok=True)
        with resolving():
            out = ld.refresh(cwd=root, config=str(config), max_age_days=7, now=TAKEN + timedelta(days=2))
        states = {row["name"]: row["state"] for row in out["sources"]}
        assert states == {"dev": "taken" if due else "fresh", "dev_lake": "fresh"}, (recorded, out)
        assert out["taken"] == (1 if due else 0), (recorded, out)
        snaps = [c["argv"][1] for c in calls(record) if c["argv"][0] == "snapshot"]
        assert snaps == (["dev"] if due else []), (recorded, snaps)
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    without_names = {key: value for key, value in manifest.items() if key not in ("server", "database")}
    manifest_path.write_text(json.dumps(without_names), encoding="utf-8")
    with no_resolving():
        info = ld.status(cwd=root, config=str(config), now=TAKEN + timedelta(days=2))
    assert info["sources"][0] == {"name": "dev", "age_days": None}, ("an older manifest without names", info)
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    # A live source that is not one of the contract's dev targets (here: the
    # production host, typed into the config by hand) never gets a token.
    stored["live_sources"]["dev"]["server"] = "contoso.database.windows.net"
    config.with_suffix(".json").write_text(json.dumps(stored), encoding="utf-8")
    record.unlink()
    with resolving():
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN)
    assert out["state"] == "partial" and out["taken"] == 1, out
    assert out["sources"][0] == {"name": "dev", "state": "not_a_dev_target"}, out
    assert [c["argv"][1] for c in calls(record) if c["argv"][0] == "snapshot"] == ["dev_lake"]
    stored["live_sources"]["dev"]["server"] = SQL_HOST.upper()   # a host compares case-insensitively
    config.with_suffix(".json").write_text(json.dumps(stored), encoding="utf-8")

    # A snapshot repo someone moved out of live/ by hand: refresh writes no ignore
    # file into a folder coop did not name (and says nothing about one).
    stored["repos"]["sql"]["path"] = "./elsewhere/dev"
    stored["repos"]["sql_lake"]["path"] = "./elsewhere/dev_lake"
    config.with_suffix(".json").write_text(json.dumps(stored), encoding="utf-8")
    with resolving():
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN)
    assert out["taken"] == 2 and "live_ignore" not in out, out
    assert not (root / "elsewhere" / ".gitignore").exists() and not (root / ".gitignore").exists()
    stored["repos"]["sql"]["path"] = "./live/dev"
    stored["repos"]["sql_lake"]["path"] = "./live/dev_lake"
    config.with_suffix(".json").write_text(json.dumps(stored), encoding="utf-8")
    shutil.rmtree(root / "elsewhere")

    # A failing snapshot is one row; the other source still refreshes.
    with resolving(), mock.patch.dict(os.environ, {"COOP_TEST_FAIL": "dev"}):
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN)
    assert out["state"] == "partial" and [s["state"] for s in out["sources"]] == ["snapshot_failed", "taken"], out

    # Identity errors pass through; a missing package is its own state.
    with mock.patch.object(sq, "resolve_target", return_value=(None, sq.result("launch_identity_missing"))):
        assert ld.refresh(cwd=root, config=str(config), now=TAKEN)["state"] == "launch_identity_missing"
        assert ld.setup(cwd=root, config=str(config))["state"] == "launch_identity_missing"
    with resolving(), mock.patch.object(sq, "resolve_connection", return_value=("", "", sq.result("identity_mismatch"))):
        assert ld.setup(cwd=root, config=str(config))["state"] == "identity_mismatch"
    with no_resolving(), mock.patch.dict(os.environ, {ld.TOOL_ENV: str(Path(tmp) / "missing")}):
        assert ld.refresh(cwd=root, config=str(config))["state"] == "tool_unavailable"
        assert ld.status(cwd=root, config=str(config))["state"] == "tool_unavailable"

    # A resolved target that is not dev is refused before any mint.
    with mock.patch.object(sq, "resolve_target", return_value=(sq.ResolvedTarget("azure_sql", "prod", "ContosoDW", server="x"), None)), \
            mock.patch.object(sq, "resolve_connection", side_effect=AssertionError("no mint for production")):
        out = ld.setup(cwd=root, config=str(config))
    assert out["state"] == "target_not_dev" and out["environment"] == "prod", out

    # No contract, or a contract without a dev target.
    outside = Path(tmp) / "outside"
    outside.mkdir()
    (outside / "coop-data-doc.yml").write_text("# x\n", encoding="utf-8")
    with no_resolving():
        assert ld.setup(cwd=outside, config=str(outside / "coop-data-doc.yml"))["state"] == "project_unavailable"
    (root / ".coop" / "project.yml").write_text("schema_version: 1\nprofile:\n  client: Contoso\n", encoding="utf-8")
    with no_resolving():
        assert ld.setup(cwd=root, config=str(config))["state"] == "no_dev_target"

    # What changed in dev: the second read of a source is compared with the first,
    # object by object, and the summary goes to live/dev-changes.md, newest first.
    (root / ".coop" / "project.yml").write_text(CONTRACT, encoding="utf-8")
    first = {"Tables/dbo.customers.sql": "CREATE TABLE [dbo].[customers] (\n    [id] int NOT NULL\n);\n",
             "Views/dbo.v_customers.sql": "CREATE VIEW dbo.v_customers AS SELECT id FROM dbo.customers;\n",
             "Views/sales.v_old.sql": "CREATE VIEW sales.v_old AS SELECT 1 AS x;\n", "Dependencies.json": "[]"}
    shutil.rmtree(root / "live")   # the reads above left snapshots and their (empty) comparisons
    record.unlink()
    with resolving(), mock.patch.dict(os.environ, {"COOP_TEST_FILES": json.dumps(first), "COOP_TEST_TAKEN": "2026-11-17T06:00:00Z"}):
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN - timedelta(days=7))
    assert out["taken"] == 2 and all("changes" not in row for row in out["sources"]), ("a first read has nothing to compare with", out)
    assert not (root / "live" / "dev-changes.md").exists()
    # A live/ that is gone (a first read on another machine): the ignore comes back
    # before the first snapshot lands, so the definitions are never visible to git add.
    assert out["live_ignore"] == "written" and (root / "live" / ".gitignore").read_bytes() == b"*\n", out
    assert [c["ignore"] for c in calls(record) if c["argv"][0] == "snapshot"] == [True, True], calls(record)
    second = {"Tables/dbo.customers.sql": "CREATE TABLE [dbo].[customers] (\n    [id] int NOT NULL,\n    [name] nvarchar(50) NULL\n);\n",
              "Views/dbo.v_customers.sql": first["Views/dbo.v_customers.sql"],
              "Stored Procedures/sales.usp_load%20orders.sql": "CREATE PROCEDURE sales.[usp_load orders] AS SELECT 1;\n", "Dependencies.json": "[]"}
    with resolving(), mock.patch.dict(os.environ, {"COOP_TEST_FILES": json.dumps(second)}):
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN)
    dev = out["sources"][0]
    assert dev["since"] == "2026-11-17T06:00:00Z" and dev["changes_file"] == "live/dev-changes.md", dev
    assert dev["changes"] == {
        "added": ["sales.usp_load orders (procedure)"],
        "changed": ["dbo.customers (table)"],
        "removed": ["sales.v_old (view)"],
    }, dev
    text = (root / "live" / "dev-changes.md").read_text(encoding="utf-8")
    assert text.startswith("# What changed in dev\n\n"), text
    assert text.count("## ") == 2 and text.index("## dev_lake: 2026-11-24 (since 2026-11-17)") < text.index("## dev: 2026-11-24 (since 2026-11-17)"), text
    assert "- Added: sales.usp_load orders (procedure)\n- Changed: dbo.customers (table)\n- Removed: sales.v_old (view)\n" in text, text
    assert "\r" not in text
    # a third read with nothing changed goes on top; the older sections stay
    with resolving(), mock.patch.dict(os.environ, {"COOP_TEST_FILES": json.dumps(second), "COOP_TEST_TAKEN": "2026-12-01T06:00:00Z"}):
        out = ld.refresh(cwd=root, config=str(config), now=TAKEN + timedelta(days=7))
    assert out["sources"][0]["changes"] == {"added": [], "changed": [], "removed": []}, out
    text = (root / "live" / "dev-changes.md").read_text(encoding="utf-8")
    assert text.count("## ") == 4 and text.index("## dev: 2026-12-01 (since 2026-11-24)\n\n- Nothing changed.\n") < text.index("## dev: 2026-11-24"), text
    assert SQL_HOST not in text and "tok-" not in text
    # the labels: type folder -> word, %XX unescaped, a stray path is still a label
    assert ld.object_label("Functions/dbo.fn_x.sql") == "dbo.fn_x (function)"
    assert ld.object_label("Triggers\\dbo.trg_a.sql") == "dbo.trg_a (trigger)"
    assert ld.object_label("odd.sql") == "odd (object)"
    (root / ".coop" / "project.yml").write_text("schema_version: 1\nprofile:\n  client: Contoso\n", encoding="utf-8")

    # The stdin contract routes to the same functions.
    assert ld.execute({"command": "status", "config": str(config)}, cwd=root)["state"] == "ok"

    # live/ that cannot be written (here: a file where the folder should be): setup
    # still succeeds and says so, as a plain state, never an error.
    blocked = Path(tmp) / "work" / "blocked"
    (blocked / ".coop").mkdir(parents=True)
    (blocked / ".coop" / "project.yml").write_text(CONTRACT, encoding="utf-8")
    (blocked / "live").write_text("not a folder\n", encoding="utf-8")
    with resolving():
        out = ld.setup(cwd=blocked, config=str(blocked / "coop-data-doc.yml"))
    assert out["ok"] and out["live_ignore"] == "not_written", out
    assert (blocked / "live").read_text(encoding="utf-8") == "not a folder\n", "nothing overwritten"
    assert ld.ensure_live_ignore(blocked / "live") == "not_written"

    # A setup or refresh that fails leaves no live/ behind: the ignore is written only
    # once the config names live/ (setup) or just before the first snapshot (refresh).
    def fresh(name: str, contract: str = CONTRACT) -> Path:
        folder = Path(tmp) / "work" / name
        (folder / ".coop").mkdir(parents=True)
        (folder / ".coop" / "project.yml").write_text(contract, encoding="utf-8")
        return folder
    # the plain dev target names production, and no named set remains to resolve
    prod_dev = CONTRACT.replace("contoso-dev.database.windows.net", "contoso.database.windows.net").split("  named:")[0]
    failing = fresh("fail-dev-is-prod", prod_dev)
    with mock.patch.dict(os.environ, {"COOP_PROJECT_YML": str(failing / ".coop" / "project.yml")}), no_resolving():
        assert ld.setup(cwd=failing, config=str(failing / "coop-data-doc.yml"))["state"] == "dev_is_prod"
    assert not (failing / "live").exists(), "dev_is_prod: no live/"
    failing = fresh("fail-target-not-dev")
    with mock.patch.object(sq, "resolve_target", return_value=(sq.ResolvedTarget("azure_sql", "prod", "ContosoDW", server="x"), None)), \
            mock.patch.object(sq, "resolve_connection", side_effect=AssertionError("no mint for production")):
        assert ld.setup(cwd=failing, config=str(failing / "coop-data-doc.yml"))["state"] == "target_not_dev"
    assert not (failing / "live").exists(), "target_not_dev: no live/"
    failing = fresh("fail-config-not-written")
    refusing = write_stub(Path(tmp) / "refusing-bin")
    refusing_script = refusing if refusing.suffix != ".cmd" else refusing.with_suffix(".py")
    refusing_script.write_text(STUB.replace('print("Wrote")', "sys.exit(2)"), encoding="utf-8")
    with resolving(), mock.patch.dict(os.environ, {ld.TOOL_ENV: str(refusing)}):
        assert ld.setup(cwd=failing, config=str(failing / "coop-data-doc.yml"))["state"] == "config_not_written"
    assert not (failing / "live").exists(), "config_not_written: no live/"
    failing = fresh("fail-tool-missing")
    with no_resolving(), mock.patch.dict(os.environ, {ld.TOOL_ENV: str(Path(tmp) / "missing")}):
        assert ld.setup(cwd=failing, config=str(failing / "coop-data-doc.yml"))["state"] == "tool_unavailable"
    assert not (failing / "live").exists(), "tool missing: no live/"
    # refresh: a config with live sources whose dev target turned into production reads
    # nothing and writes nothing.
    failing = fresh("fail-refresh")
    with resolving():
        assert ld.setup(cwd=failing, config=str(failing / "coop-data-doc.yml"))["ok"]
    shutil.rmtree(failing / "live")
    (failing / ".coop" / "project.yml").write_text(prod_dev, encoding="utf-8")
    with mock.patch.dict(os.environ, {"COOP_PROJECT_YML": str(failing / ".coop" / "project.yml")}), no_resolving():
        out = ld.refresh(cwd=failing, config=str(failing / "coop-data-doc.yml"))
    assert out["state"] == "dev_is_prod" and "live_ignore" not in out, out
    assert not (failing / "live").exists(), "a refresh that reads nothing: no live/"
    (failing / ".coop" / "project.yml").write_text(CONTRACT, encoding="utf-8")
    with mock.patch.object(sq, "resolve_target", return_value=(sq.ResolvedTarget("azure_sql", "prod", "ContosoDW", server="x"), None)):
        out = ld.refresh(cwd=failing, config=str(failing / "coop-data-doc.yml"))
    assert out["state"] == "target_not_dev" and not (failing / "live").exists(), out

    # live/ that is a link (or a junction): the `*` would land in a folder coop did
    # not name, so nothing is written there, setup and refresh say not_written, and
    # build writes nothing either. A .gitignore that is a link or a folder is left alone.
    linked = fresh("linked")
    elsewhere = Path(tmp) / "elsewhere"
    elsewhere.mkdir()
    try:
        os.symlink(elsewhere, linked / "live", target_is_directory=True)
    except (OSError, NotImplementedError) as why:   # Windows without the privilege
        print(f"  - skipped the linked live/ check: symlinks are not available here ({why})")
    else:
        assert ld.ensure_live_ignore(linked / "live") == "not_written"
        assert not (elsewhere / ".gitignore").exists(), "nothing through the link"
        with resolving():
            out = ld.setup(cwd=linked, config=str(linked / "coop-data-doc.yml"))
        assert out["ok"] and out["live_ignore"] == "not_written", out
        with resolving():
            out = ld.refresh(cwd=linked, config=str(linked / "coop-data-doc.yml"), now=TAKEN)
        assert out["taken"] == 2 and out["live_ignore"] == "not_written", out
        assert not (elsewhere / ".gitignore").exists() and not (linked / ".gitignore").exists()
        assert (elsewhere / "dev").is_dir(), "the snapshot itself went where the config points"
        assert ld.build(cwd=linked, config=str(linked / "coop-data-doc.yml"))["state"] in ("ok", "build_failed")
        assert not (elsewhere / ".gitignore").exists(), "build writes nothing through the link either"
        (linked / "live").unlink()
        (linked / "live").mkdir()
        os.symlink(Path(tmp) / "nowhere", linked / "live" / ".gitignore")
        assert ld.ensure_live_ignore(linked / "live") == "not_written", "a .gitignore that is a link is left alone"
        assert not (Path(tmp) / "nowhere").exists()
    folderish = fresh("folderish")
    (folderish / "live" / ".gitignore").mkdir(parents=True)
    assert ld.ensure_live_ignore(folderish / "live") == "not_written", "a .gitignore that is a folder is not 'present'"

    # A snapshot repo deeper under live/ (`./live/<team>/dev`, a config someone edited
    # by hand) is still under the folder coop names, and one that IS live/ (`./live`)
    # too: refresh writes live/.gitignore, in live/ itself, never elsewhere in the
    # source folder. One beside live/ gets none.
    for name, path, want in (("nested", "./live/contoso/dev", "written"), ("itself", "./live", "written"), ("beside", "./elsewhere/dev", None)):
        folder = fresh(name)
        (folder / "coop-data-doc.yml").write_text("# stub\n", encoding="utf-8")
        (folder / "coop-data-doc.json").write_text(json.dumps({"repos": {"sql": {"path": path}},
            "live_sources": {"dev": {"server": SQL_HOST, "database": "ContosoDW", "repo": "sql"}}}), encoding="utf-8")
        with resolving():
            out = ld.refresh(cwd=folder, config=str(folder / "coop-data-doc.yml"), now=TAKEN)
        assert out["taken"] == 1 and out.get("live_ignore") == want, (name, out)
        assert (folder / "live" / ".gitignore").is_file() is (want is not None), name
        assert not any(p.name == ".gitignore" and p != folder / "live" / ".gitignore" for p in (folder / path).rglob("*")), "nothing written in the source folder"

    # On Windows the reparse TAG decides, never the attribute: a symbolic link or a
    # junction points somewhere else; a OneDrive (Cloud Files) folder or placeholder,
    # a deduplicated file and every other reparse point is the thing itself, so a
    # repo under OneDrive gets its live/.gitignore. Faked lstat answers (no Windows
    # needed): the decision is the same on every platform.
    class WindowsStat:
        def __init__(self, tag: int, reparse: bool = True) -> None:
            self.st_mode = stat.S_IFDIR | 0o777
            self.st_file_attributes = 0x10 | (0x400 if reparse else 0)
            self.st_reparse_tag = tag
    cases = [
        ("OneDrive folder (IO_REPARSE_TAG_CLOUD)", 0x9000001A, True, False),
        ("Cloud Files placeholder (a CLOUD_* tag)", 0x9000401A, True, False),
        ("deduplicated (IO_REPARSE_TAG_DEDUP)", 0x80000013, True, False),
        ("symbolic link (IO_REPARSE_TAG_SYMLINK)", 0xA000000C, True, True),
        ("junction (IO_REPARSE_TAG_MOUNT_POINT)", 0xA0000003, True, True),
        ("a plain folder with no reparse point", 0, False, False),
        ("a link tag without the reparse attribute is not read", 0xA000000C, False, False),
    ]
    with mock.patch.object(Path, "is_symlink", return_value=False), mock.patch.object(os.path, "isjunction", return_value=False, create=True):
        for label, tag, reparse, want in cases:
            with mock.patch.object(os, "lstat", return_value=WindowsStat(tag, reparse)):
                assert ld._is_link(Path(tmp) / "any") is want, f"{label}: want {want}"
        # An lstat answer without st_reparse_tag at all (Python before 3.8, or not Windows): not a link.
        class BareStat:
            st_mode = stat.S_IFDIR | 0o777
            st_file_attributes = 0x10 | 0x400
        with mock.patch.object(os, "lstat", return_value=BareStat()):
            assert ld._is_link(Path(tmp) / "any") is False, "no tag to read: not a link"
    # The whole decision through ensure_live_ignore: a OneDrive live/ gets the ignore file.
    cloud = fresh("onedrive")
    (cloud / "live").mkdir()
    with mock.patch.object(os, "lstat", side_effect=lambda p, *a, **k: WindowsStat(0x9000001A)):
        assert ld.ensure_live_ignore(cloud / "live") == "written", "a Cloud Files folder is not a link"
    assert (cloud / "live" / ".gitignore").read_bytes() == b"*\n"
    # is_symlink and isjunction say link: a link whatever the tag says.
    with mock.patch.object(Path, "is_symlink", return_value=True):
        assert ld._is_link(cloud / "live") is True
    with mock.patch.object(os.path, "isjunction", return_value=True, create=True):
        assert ld._is_link(cloud / "live") is True

    for key in (ld.TOOL_ENV, "COOP_TEST_RECORD", ld.TOKEN_ENV):
        os.environ.pop(key, None)

print("✓ live docs helper (dev targets only, token per source in the child's environment, fresh snapshots never connect, what changed in dev, live/.gitignore only once a read is certain and never through a link)")
