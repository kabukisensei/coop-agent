#!/usr/bin/env python3
"""Offline tests for lib/sql_definitions.py (dev safety net): the before-definition
reader runs fixed, parameterized catalog reads only, refuses anything but dev or
test, and writes tables in the catalog snapshot's shape."""

from __future__ import annotations

import importlib.util
import io
import json
import sys
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "lib"))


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
assert sd.parse_objects([]) is None
assert sd.parse_objects("dbo.vA") is None
assert sd.parse_objects([{"name": "a.b.c"}]) is None
assert sd.parse_objects([{"name": f"dbo.v{i}"} for i in range(26)]) is None
assert sd.parse_objects([{"name": f"dbo.v{i}"} for i in range(25)]) is not None

assert sd.execute(None)["state"] == "input_invalid"
assert sd.execute({"objects": [{"name": "dbo.v"}], "extra": 1})["state"] == "input_invalid"
assert sd.execute({"objects": [{"name": "dbo.v"}], "environment": "prod"})["state"] == "input_invalid"
assert sd.execute({"objects": "dbo.v"})["state"] == "input_invalid"


# --- a fake connection: every statement is a catalog SELECT with bound names ---------
class FakeCursor:
    def __init__(self, catalog):
        self.catalog = catalog
        self.statements = []
        self._rows = []

    def execute(self, sql, params=()):
        self.statements.append((sql, tuple(params)))
        if sql.startswith("SELECT o.type, m.definition"):
            item = self.catalog.get(params[0])
            if item is None:
                self._rows = []
            else:
                self._rows = [(item["type"], item.get("definition"))]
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


def run(catalog, names, target_env="dev", payload_env="dev"):
    """execute() over a fake connection: (answer, connection, what the resolver was asked)."""
    conn = FakeConnection(catalog)
    target = sq.ResolvedTarget("fabric_warehouse", target_env, "DevWH")
    seen = {}

    def fake_open(*, cwd=None, environment=None):
        seen["environment"] = environment
        return conn, target, "ODBC Driver 18 for SQL Server", None

    with mock.patch.object(sq, "open_connection", fake_open), mock.patch.object(sd, "_environment_arg", lambda cwd, env: env):
        out = sd.execute({"objects": [{"name": n, "kind": "view"} for n in names], "environment": payload_env})
    return out, conn, seen


catalog = {
    "[dbo].[vCustomer]": {"type": "V", "definition": "CREATE VIEW dbo.vCustomer AS SELECT 1 AS a"},
    "[dbo].[pLoad]": {"type": "P", "definition": "CREATE PROCEDURE dbo.pLoad AS SELECT 1"},
    "[dbo].[T]": {"type": "U"},
    "[dbo].[hidden]": {"type": "V", "definition": None},
    "[dbo].[seq]": {"type": "SO"},
    ("columns", "dbo", "T"): [("id", "int", None, 10, 0, None, "NO", 1), ("a", "nvarchar", 50, None, None, None, "YES", 0)],
}
out, conn, seen = run(catalog, ["dbo.vCustomer", "dbo.pLoad", "dbo.T", "dbo.hidden", "dbo.seq", "dbo.Missing"])
assert out["ok"], out
by_name = {d["name"]: d for d in out["definitions"]}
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
# Every statement is a SELECT over the catalog with the names bound, never inlined.
for sql, params in conn.cursor_obj.statements:
    assert sql.startswith("SELECT "), sql
    assert "sys.objects" in sql or "INFORMATION_SCHEMA.COLUMNS" in sql, sql
    assert "vCustomer" not in sql and "pLoad" not in sql, "names travel as parameters"
    assert params, sql
text_out = json.dumps(out)
for forbidden in ("Server=", "Password", "token", "DRIVER="):
    assert forbidden not in text_out

# A target that lacks COLUMNPROPERTY: the plain column query answers, without identity.
out2, conn2, _ = run({"[dbo].[T]": {"type": "U"}, ("columns", "dbo", "T"): [("id", "int", None, 10, 0, None, "NO", None)], "_no_columnproperty": True}, ["dbo.T"])
assert out2["definitions"][0]["definition"] == "CREATE TABLE [dbo].[T] (\n    [id] int NOT NULL\n);\n"
assert any("COLUMNPROPERTY" not in s for s, _ in conn2.cursor_obj.statements if "INFORMATION_SCHEMA" in s)

# Production is refused before any read; the legacy one-target path ("" environment) is accepted.
out3, conn3, _ = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], target_env="prod")
assert out3["state"] == "target_not_dev_or_test" and not out3["ok"]
assert conn3.cursor_obj.statements == []
assert conn3.closed
out4, _, _ = run({"[dbo].[v]": {"type": "V", "definition": "x"}}, ["dbo.v"], target_env="")
assert out4["ok"]

# A connection error is the helper's answer, unchanged.
with mock.patch.object(sq, "open_connection", lambda **kw: (None, None, "", sq.result("launch_identity_missing"))), mock.patch.object(sd, "_environment_arg", lambda cwd, env: env):
    out5 = sd.execute({"objects": [{"name": "dbo.v"}], "environment": "dev"})
assert out5["state"] == "launch_identity_missing"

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
with mock.patch.object(sq, "open_connection", lambda **kw: (conn7, sq.ResolvedTarget("azure_sql", "test", "db"), "d", None)), mock.patch.object(sd, "_environment_arg", lambda cwd, env: env):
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
