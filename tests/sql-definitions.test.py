#!/usr/bin/env python3
"""Offline tests for lib/sql_definitions.py (dev safety net): the before-definition
reader runs fixed, parameterized catalog reads only, refuses anything but dev or
test, and writes tables in the catalog snapshot's shape."""

from __future__ import annotations

import importlib.util
import io
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "lib"))

# The checkmarks below must print under a Windows code page (cp1252) too.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "lib" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


sq = load("sql_query")
sd = load("sql_definitions")


# --- types and the table text --------------------------------------------------------
assert sd.column_type("nvarchar", 50, None, None, None) == "nvarchar(50)"
assert sd.column_type("nvarchar", -1, None, None, None) == "nvarchar(max)"
assert sd.column_type("varbinary", -1, None, None, None) == "varbinary(max)"
assert sd.column_type("decimal", None, 18, 2, None) == "decimal(18,2)"
assert sd.column_type("numeric", None, 10, None, None) == "numeric(10,0)"
assert sd.column_type("datetime2", None, None, None, 7) == "datetime2(7)"
assert sd.column_type("int", None, 10, 0, None) == "int"
assert sd.column_type("bit", None, None, None, None) == "bit"

rows = [
    ("id", "int", None, 10, 0, None, "NO", 1),
    ("name", "nvarchar", 100, None, None, None, "YES", 0),
    ("amount", "decimal", None, 18, 2, None, "NO", None),
    ("odd]name", "varchar", -1, None, None, None, "YES", 0),
]
text = sd.format_table("dbo", "T", rows)
assert text == (
    "CREATE TABLE [dbo].[T] (\n"
    "    [id] int IDENTITY(1,1) NOT NULL,\n"
    "    [name] nvarchar(100) NULL,\n"
    "    [amount] decimal(18,2) NOT NULL,\n"
    "    [odd]]name] varchar(max) NULL\n"
    ");\n"
), text
assert sd.format_table("s", "Empty", []) == "CREATE TABLE [s].[Empty] (\n);\n"

# --- the request --------------------------------------------------------------------
assert sd.parse_objects([{"name": "dbo.vA", "kind": "view"}, "dbo.T", "[dbo].[vA]"]) == [("dbo.vA", "dbo", "vA"), ("dbo.T", "dbo", "T")]
# A bare name is the server's to resolve (the principal's default schema, as for the
# statement itself), so it is not the same request as dbo.<name> (review SN #10).
assert sd.parse_objects(["vCustomer", "dbo.vCustomer", "[vCustomer]"]) == [("vCustomer", "", "vCustomer"), ("dbo.vCustomer", "dbo", "vCustomer")]
assert sd.parse_objects([]) is None
assert sd.parse_objects("dbo.vA") is None
assert sd.parse_objects([{"name": ""}]) is None
assert sd.parse_objects([{"name": f"dbo.v{i}"} for i in range(26)]) is None
assert sd.parse_objects([{"name": f"dbo.v{i}"} for i in range(25)]) is not None
# A name that is not an object name (a #temp table in a procedure's body, a three-part
# name) does not fail the request: it is answered as unsupported, the rest is read (review SN #5).
assert sd.parse_objects([{"name": "a.b.c"}, {"name": "#staging"}, {"name": "dbo.pLoad"}, "#staging"]) == [("a.b.c", "", ""), ("#staging", "", ""), ("dbo.pLoad", "dbo", "pLoad")]

assert sd.execute(None)["state"] == "input_invalid"
assert sd.execute({"objects": [{"name": "dbo.v"}], "extra": 1})["state"] == "input_invalid"
assert sd.execute({"objects": [{"name": "dbo.v"}], "environment": "prod"})["state"] == "input_invalid"
assert sd.execute({"objects": "dbo.v"})["state"] == "input_invalid"
# The caller's capture budget is the query timeout too (review SN #12): 1 to 120 whole seconds.
for bad in (0, 121, "8", 8.5, True):
    assert sd.execute({"objects": [{"name": "dbo.v"}], "environment": "dev", "timeout_seconds": bad})["state"] == "input_invalid", bad
assert sd._timeout_seconds(None) == sd.QUERY_TIMEOUT == 8
assert sd._timeout_seconds(120) == 120 and sd._timeout_seconds(1) == 1


# --- a fake connection: every statement is a catalog SELECT with bound names ---------
class FakeCursor:
    def __init__(self, catalog):
        self.catalog = catalog
        self.statements = []
        self._rows = []

    def execute(self, sql, params=()):
        self.statements.append((sql, tuple(params)))
        if sql.startswith("SELECT o.type, m.definition, s.name, o.name"):
            # OBJECT_ID resolves `[schema].[name]` as given and a bare `[name]` in the
            # principal's default schema; the row carries the catalog's own names.
            item = self.catalog.get(params[0])
            if item is None:
                self._rows = []
            else:
                parts = [p.replace("]]", "]") for p in params[0][1:-1].split("].[")]
                schema, name = (parts if len(parts) == 2 else [item.get("schema", "dbo"), parts[0]])
                self._rows = [(item["type"], item.get("definition"), item.get("schema", schema), item.get("name", name))]
        elif "INFORMATION_SCHEMA.COLUMNS" in sql:
            if "COLUMNPROPERTY" in sql and self.catalog.get("_no_columnproperty"):
                raise RuntimeError("COLUMNPROPERTY is not supported here")
            self._rows = list(self.catalog.get(("columns",) + tuple(params), []))
        else:
            raise AssertionError(f"unexpected statement: {sql}")

    def fetchmany(self, n):
        out, self._rows = self._rows[:n], self._rows[n:]
        return out

    def fetchone(self):
        return self._rows.pop(0) if self._rows else None

    def fetchall(self):
        out, self._rows = self._rows, []
        return out


class FakeConnection:
    def __init__(self, catalog):
        self.cursor_obj = FakeCursor(catalog)
        self.closed = False
        self.timeout = None

    def cursor(self):
        return self.cursor_obj

    def close(self):
        self.closed = True


def run(catalog, names, target_env="dev", payload_env="dev", legacy_label="", **extra):
    """execute() over a fake connection: (answer, connection, what the resolver was asked).
    `seen["opened"]` lists each open_connection call, so a refusal shows none."""
    conn = FakeConnection(catalog)
    target = sq.ResolvedTarget("fabric_warehouse", target_env, "DevWH")
    seen = {"resolved": [], "opened": []}

    def fake_resolve(*, cwd=None, environment=None):
        seen["resolved"].append(environment)
        return target, None

    def fake_open(*, cwd=None, environment=None):
        seen["opened"].append(environment)
        seen["environment"] = environment
        return conn, target, "ODBC Driver 18 for SQL Server", None

    with (
        mock.patch.object(sq, "resolve_target", fake_resolve),
        mock.patch.object(sq, "open_connection", fake_open),
        mock.patch.object(sd, "_environment_arg", lambda cwd, env: env),
        mock.patch.object(sd, "_legacy_environment", lambda: legacy_label),
    ):
        out = sd.execute({"objects": [{"name": n, "kind": "view"} for n in names], "environment": payload_env, **extra})
    return out, conn, seen


catalog = {
    "[dbo].[vCustomer]": {"type": "V", "definition": "CREATE VIEW dbo.vCustomer AS SELECT 1 AS a"},
    "[dbo].[pLoad]": {"type": "P", "definition": "CREATE PROCEDURE dbo.pLoad AS SELECT 1"},
    "[dbo].[T]": {"type": "U"},
    "[dbo].[hidden]": {"type": "V", "definition": None},
    "[dbo].[seq]": {"type": "SO"},
    ("columns", "dbo", "T"): [("id", "int", None, 10, 0, None, "NO", 1), ("a", "nvarchar", 50, None, None, None, "YES", 0)],
}
out, conn, seen = run(catalog, ["dbo.vCustomer", "dbo.pLoad", "dbo.T", "dbo.hidden", "dbo.seq", "dbo.Missing", "#staging", "other.dbo.Work"])
assert out["ok"], out
by_name = {d["name"]: d for d in out["definitions"]}
assert by_name["#staging"] == {"name": "#staging", "exists": None, "note": "object name not supported"}
assert by_name["other.dbo.Work"] == {"name": "other.dbo.Work", "exists": None, "note": "object name not supported"}
assert all("#" not in p for _, params in conn.cursor_obj.statements for p in params), "an unsupported name is never bound"
assert by_name["dbo.vCustomer"] == {"name": "dbo.vCustomer", "exists": True, "kind": "view", "definition": "CREATE VIEW dbo.vCustomer AS SELECT 1 AS a"}
assert by_name["dbo.pLoad"]["kind"] == "procedure"
assert by_name["dbo.T"]["kind"] == "table"
assert by_name["dbo.T"]["definition"] == "CREATE TABLE [dbo].[T] (\n    [id] int IDENTITY(1,1) NOT NULL,\n    [a] nvarchar(50) NULL\n);\n"
assert by_name["dbo.hidden"] == {"name": "dbo.hidden", "exists": True, "kind": "view", "definition": None, "note": "definition not readable"}
assert by_name["dbo.seq"]["note"] == "not a definable kind"
assert by_name["dbo.Missing"] == {"name": "dbo.Missing", "exists": False}
assert out["target"] == {"environment": "dev", "kind": "fabric_warehouse", "database": "DevWH"}
assert conn.closed
assert conn.timeout == sd.QUERY_TIMEOUT
assert seen["environment"] == "dev", "the dev entry is named to the resolver"
out_t, conn_t, _ = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], timeout_seconds=30)
assert out_t["ok"] and conn_t.timeout == 30, "the budget the caller names is the query timeout"
# Every statement is a SELECT over the catalog with the names bound, never inlined.
for sql, params in conn.cursor_obj.statements:
    assert sql.startswith("SELECT "), sql
    assert "sys.objects" in sql or "INFORMATION_SCHEMA.COLUMNS" in sql, sql
    assert "vCustomer" not in sql and "pLoad" not in sql, "names travel as parameters"
    assert params, sql
text_out = json.dumps(out)
for forbidden in ("Server=", "Password", "token", "DRIVER="):
    assert forbidden not in text_out

# A bare name binds as [name] and takes the schema the server resolved it in: a principal
# whose default schema is sales reads sales.vCustomer, not an absent dbo.vCustomer; the
# columns of a table are read under the catalog's own casing (review SN #10).
sales = {
    "[vCustomer]": {"type": "V", "definition": "CREATE VIEW vCustomer AS SELECT 1 AS a", "schema": "sales"},
    "[dbo].[t]": {"type": "U", "schema": "dbo", "name": "T"},
    ("columns", "dbo", "T"): [("id", "int", None, 10, 0, None, "NO", 0)],
}
out_bare, conn_bare, _ = run(sales, ["vCustomer", "dbo.vCustomer", "dbo.t"])
by_bare = {d["name"]: d for d in out_bare["definitions"]}
assert by_bare["vCustomer"] == {"name": "vCustomer", "exists": True, "kind": "view", "definition": "CREATE VIEW vCustomer AS SELECT 1 AS a"}
assert by_bare["dbo.vCustomer"] == {"name": "dbo.vCustomer", "exists": False}
assert by_bare["dbo.t"]["definition"] == "CREATE TABLE [dbo].[T] (\n    [id] int NOT NULL\n);\n", by_bare["dbo.t"]
bound = [params for sql, params in conn_bare.cursor_obj.statements]
assert ("[vCustomer]",) in bound and ("[dbo].[vCustomer]",) in bound and ("dbo", "T") in bound, bound

# A table whose columns the catalog does not give (none, or over the cap) has no text to
# undo to: a column-less CREATE TABLE would undo as "drop every column" (review SN #7).
out_nocols, _, _ = run({"[dbo].[T]": {"type": "U"}, ("columns", "dbo", "T"): []}, ["dbo.T"])
assert out_nocols["definitions"][0] == {"name": "dbo.T", "exists": True, "kind": "table", "definition": None, "note": "columns not readable"}, out_nocols
wide = [(f"c{i}", "int", None, 10, 0, None, "YES", 0) for i in range(sd.sql_impact.MAX_COLUMNS + 1)]
out_wide, _, _ = run({"[dbo].[W]": {"type": "U"}, ("columns", "dbo", "W"): wide}, ["dbo.W"])
assert out_wide["definitions"][0] == {"name": "dbo.W", "exists": True, "kind": "table", "definition": None, "note": "table over 1000 columns"}, out_wide
out_full, _, _ = run({"[dbo].[W]": {"type": "U"}, ("columns", "dbo", "W"): wide[:-1]}, ["dbo.W"])
assert out_full["definitions"][0]["definition"].count("\n") == sd.sql_impact.MAX_COLUMNS + 2, "exactly 1000 columns is read whole"

# A target that lacks COLUMNPROPERTY: the plain column query answers, without identity.
out2, conn2, _ = run({"[dbo].[T]": {"type": "U"}, ("columns", "dbo", "T"): [("id", "int", None, 10, 0, None, "NO", None)], "_no_columnproperty": True}, ["dbo.T"])
assert out2["definitions"][0]["definition"] == "CREATE TABLE [dbo].[T] (\n    [id] int NOT NULL\n);\n"
assert any("COLUMNPROPERTY" not in s for s, _ in conn2.cursor_obj.statements if "INFORMATION_SCHEMA" in s)

# Production is refused BEFORE any token or connection (review SN #1): the target is
# resolved first and open_connection is never reached.
out3, conn3, seen3 = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], target_env="prod")
assert out3["state"] == "target_not_dev_or_test" and out3["environment"] == "prod" and not out3["ok"]
assert seen3["opened"] == [], "no connection for a production target"
assert conn3.cursor_obj.statements == []
# The legacy one-target path ("" on the resolved target) takes the managed entry's
# label: dev or test proceeds, production or a blank label is refused like production.
out4, _, seen4 = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], target_env="", legacy_label="test")
assert out4["ok"] and out4["target"]["environment"] == "test", out4
assert seen4["opened"] == ["dev"]
for label in ("production", "", "staging", "PROD"):
    out4b, _, seen4b = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], target_env="", legacy_label=label)
    assert out4b["state"] == "target_not_dev_or_test" and out4b["environment"] == label, (label, out4b)
    assert seen4b["opened"] == [], f"legacy label {label!r}: no connection"
# The connection must reach the target that was checked (the file changed between).
conn4c = FakeConnection({"[dbo].[v]": {"type": "V", "definition": "x"}})
with (
    mock.patch.object(sq, "resolve_target", lambda **kw: (sq.ResolvedTarget("azure_sql", "dev", "DevDB"), None)),
    mock.patch.object(sq, "open_connection", lambda **kw: (conn4c, sq.ResolvedTarget("azure_sql", "prod", "ProdDB"), "d", None)),
    mock.patch.object(sd, "_environment_arg", lambda cwd, env: env),
):
    out4c = sd.execute({"objects": [{"name": "dbo.v"}], "environment": "dev"})
assert out4c["state"] == "target_mismatch" and conn4c.cursor_obj.statements == [] and conn4c.closed

# A connection error is the helper's answer, unchanged.
with (
    mock.patch.object(sq, "resolve_target", lambda **kw: (sq.ResolvedTarget("azure_sql", "dev", "DevDB"), None)),
    mock.patch.object(sq, "open_connection", lambda **kw: (None, None, "", sq.result("launch_identity_missing"))),
    mock.patch.object(sd, "_environment_arg", lambda cwd, env: env),
):
    out5 = sd.execute({"objects": [{"name": "dbo.v"}], "environment": "dev"})
assert out5["state"] == "launch_identity_missing"
# A target the contract cannot resolve is refused before any connection too.
with (
    mock.patch.object(sq, "resolve_target", lambda **kw: (None, sq.result("target_invalid"))),
    mock.patch.object(sq, "open_connection", lambda **kw: (_ for _ in ()).throw(AssertionError("no connection"))),
    mock.patch.object(sd, "_environment_arg", lambda cwd, env: env),
):
    assert sd.execute({"objects": [{"name": "dbo.v"}], "environment": "dev"})["state"] == "target_invalid"

# --- the real resolver, contract and legacy paths (no mocks on _environment_arg) ----
WORKSPACE = "11111111-2222-3333-4444-555555555555"
ITEM = "66666666-7777-8888-9999-000000000000"
LEGACY_PROJECT = f"""fabric:
  default_workspace_id: "{WORKSPACE}"
  default_sql_endpoint:
    item_type: "Warehouse"
    item_name: "CustomerWarehouse"
    item_id: "{ITEM}"
"""
CONTRACT_PROJECT = """schema_version: 1
sql_targets:
  default_environment: dev
  dev:
    kind: azure_sql
    server: "contoso-dev.database.windows.net"
    database: ContosoDW
  prod:
    kind: azure_sql
    server: "contoso-prod.database.windows.net"
    database: ContosoDW
"""


def managed_entry(label):
    url = f"{sd.wmcp.FABRIC_RESOURCE}/v1/mcp/dataPlane/workspaces/{WORKSPACE}/items/{ITEM}/sqlEndpoint"
    return {
        "mcpServers": {
            "fabric-sqlendpoint": {
                "url": url, "auth": False, "requestTimeoutMs": 60000, "lifecycle": "lazy",
                "requestHeadersCommand": {"command": "node", "args": [sd.wmcp.REQUEST_HEADERS_HELPER, url], "timeoutMs": 10000},
                "_coop_target": {"scope": "item", "workspace_id": WORKSPACE, "item_id": ITEM, "item_type": "Warehouse", "reason": "fixture", "client": "", "tenant_id": "", "environment": label, "item_name": "CustomerWarehouse"},
            }
        },
        "_coop": {"managed_servers": ["fabric-sqlendpoint"]},
    }


def real_resolve(project_text, label, payload_env):
    """execute() with the real resolve_target over a temp project; the connection is
    faked (and counted), tokens are never minted."""
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "project" / ".coop").mkdir(parents=True)
        (root / "project" / ".coop" / "project.yml").write_text(project_text, encoding="utf-8")
        (root / "agent").mkdir()
        (root / "agent" / "mcp-adapter.json").write_text(json.dumps(managed_entry(label)), encoding="utf-8")
        conn = FakeConnection({"[dbo].[v]": {"type": "V", "definition": "x"}})
        opened = []

        def fake_open(*, cwd=None, environment=None):
            opened.append(environment)
            target, error = sq.resolve_target(cwd=cwd, environment=environment)
            return conn, target, "d", None

        with (
            mock.patch.dict(os.environ, {"PI_CODING_AGENT_DIR": str(root / "agent")}, clear=False),
            mock.patch.object(sq, "open_connection", fake_open),
            mock.patch.object(sd.wmcp, "az_access_token", side_effect=AssertionError("no token before the check")),
        ):
            out = sd.execute({"objects": [{"name": "dbo.v", "kind": "view"}], "environment": payload_env}, cwd=root / "project")
        return out, opened


# Legacy path: the managed entry's label decides; the entry is not named to the resolver.
out8, opened8 = real_resolve(LEGACY_PROJECT, "dev", "dev")
assert out8["ok"] and out8["target"] == {"environment": "dev", "kind": "fabric_warehouse", "database": "CustomerWarehouse"}, out8
assert opened8 == [None], "without sql_targets the one target is not named"
for label in ("production", "", "Prod"):
    out9, opened9 = real_resolve(LEGACY_PROJECT, label, "dev")
    assert out9["state"] == "target_not_dev_or_test" and out9["environment"] == label.lower(), (label, out9)
    assert opened9 == [], f"legacy {label!r}: refused before any connection"
# Contract path: the request names the entry; one the contract lacks is refused unconnected.
out10, opened10 = real_resolve(CONTRACT_PROJECT, "production", "dev")
assert out10["ok"] and out10["target"] == {"environment": "dev", "kind": "azure_sql", "database": "ContosoDW"}, out10
assert opened10 == ["dev"], "the dev entry is named to the resolver"
out11, opened11 = real_resolve(CONTRACT_PROJECT, "production", "test")
assert out11["state"] == "target_invalid" and opened11 == [], out11
out12, opened12 = real_resolve(CONTRACT_PROJECT, "production", None)
assert out12["ok"] and out12["target"]["environment"] == "dev" and opened12 == [None], "no environment: the contract's default (dev)"

# A definition over the cap is withheld with a note; a per-object read failure does not fail the rest.
big = {"[dbo].[big]": {"type": "V", "definition": "x" * (sd.MAX_DEFINITION_CHARS + 1)}}
out6, _, _ = run(big, ["dbo.big"])
assert out6["definitions"][0] == {"name": "dbo.big", "exists": True, "kind": "view", "definition": None, "note": "definition over 1 MB"}


class FailingCursor(FakeCursor):
    def execute(self, sql, params=()):
        if params and params[0] == "[dbo].[bad]":
            raise RuntimeError("boom")
        return super().execute(sql, params)


conn7 = FakeConnection({"[dbo].[v]": {"type": "V", "definition": "x"}})
conn7.cursor_obj = FailingCursor(conn7.cursor_obj.catalog)
with (
    mock.patch.object(sq, "resolve_target", lambda **kw: (sq.ResolvedTarget("azure_sql", "test", "db"), None)),
    mock.patch.object(sq, "open_connection", lambda **kw: (conn7, sq.ResolvedTarget("azure_sql", "test", "db"), "d", None)),
    mock.patch.object(sd, "_environment_arg", lambda cwd, env: env),
):
    out7 = sd.execute({"objects": [{"name": "dbo.bad"}, {"name": "dbo.v"}], "environment": "test"})
assert out7["ok"]
assert out7["definitions"][0] == {"name": "dbo.bad", "exists": None, "note": "catalog read failed"}
assert out7["definitions"][1]["definition"] == "x"

# The stdin/stdout frame: bad JSON is input_invalid, exit 1.
with mock.patch.object(sys, "stdin", io.StringIO("not json")), mock.patch.object(sys, "stdout", io.StringIO()) as fake_out:
    code = sd.main()
assert code == 1
assert json.loads(fake_out.getvalue())["state"] == "input_invalid"

print("  ✓ sql_definitions: fixed catalog reads with bound names, snapshot-shaped tables, dev/test only, no secrets in the answer")
