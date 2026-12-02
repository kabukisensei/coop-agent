#!/usr/bin/env python3
"""The current definitions of a few catalog objects, read-only (dev safety net).

Change history saves each touched object's BEFORE-definition ahead of a live dev
or test SQL write, and reads the definitions again afterwards and before an undo.
This helper is that read: one bounded, read-only catalog read on the contract's
dev or test target, resolved exactly as lib/sql_query.py resolves a read
(`resolve_target`, then `open_connection`: same entry, same tenant-pinned token,
same driver rules). Production is never read here: the target is resolved and
must be labelled dev or test (a contract entry's own label, or the managed
endpoint's label on the legacy one-target path) before any token is minted or
connection opened; an unknown or blank label is refused like production.

stdin:  {"objects": [{"name": "dbo.vCustomer", "kind": "view"}, ...],
         "environment": "dev" | "test" | null, "timeout_seconds": 1..120 (optional)}
stdout: {"ok": true, "state": "ok", "target": {...},
         "definitions": [{"name": "dbo.vCustomer", "exists": true, "kind": "view",
                          "definition": "CREATE VIEW ..."},
                         {"name": "dbo.New", "exists": false}]}

What a definition is:

- view, procedure, function, trigger: the text the catalog holds (sys.sql_modules),
  the same text lib/catalog_snapshot.py writes for these kinds;
- table: a synthesized CREATE TABLE with every column, type, nullability and
  identity (INFORMATION_SCHEMA.COLUMNS), in the snapshot's shape.

Only catalog views are read, every name is a bound parameter, at most 25 objects,
and no row data, credential, connection string or server name is ever in the
answer. A kind the catalog reports differently from the statement (a "view" that
is a table) is reported as the catalog has it.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import coop_paths
import sql_impact
import sql_query
import sql_targets as targets_lib
import warehouse_mcp as wmcp

MAX_OBJECTS = 25
MAX_DEFINITION_CHARS = 1_000_000
# The per-statement query timeout: the caller's capture budget (`timeout_seconds`,
# the same 1 to 120 as history.capture_seconds), else 8 s.
QUERY_TIMEOUT = 8
MAX_TIMEOUT_SECONDS = 120

# sys.objects.type -> the kind coop names.
OBJECT_KINDS = {
    "V": "view",
    "P": "procedure",
    "PC": "procedure",
    "FN": "function",
    "IF": "function",
    "TF": "function",
    "FS": "function",
    "FT": "function",
    "AF": "function",
    "TR": "trigger",
    "TA": "trigger",
    "U": "table",
}
DEFINABLE_KINDS = frozenset({"view", "procedure", "function", "trigger", "table"})

# One object's catalog row: its type, for a module its definition text, and its
# canonical schema and name (the catalog's casing; for a bare name, the schema the
# server resolved it in).
OBJECT_SQL = (
    "SELECT o.type, m.definition, s.name, o.name "
    "FROM sys.objects AS o JOIN sys.schemas AS s ON s.schema_id = o.schema_id "
    "LEFT JOIN sys.sql_modules AS m ON m.object_id = o.object_id "
    "WHERE o.object_id = OBJECT_ID(?)"
)
# A table's columns, in the shape the catalog snapshot writes them.
COLUMNS_SQL = (
    f"SELECT TOP ({sql_impact.MAX_COLUMNS + 1}) COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, "
    "NUMERIC_PRECISION, NUMERIC_SCALE, DATETIME_PRECISION, IS_NULLABLE, "
    "COLUMNPROPERTY(OBJECT_ID(QUOTENAME(TABLE_SCHEMA) + '.' + QUOTENAME(TABLE_NAME)), COLUMN_NAME, 'IsIdentity') "
    "FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION"
)
# The same without the identity lookup, for a target that lacks COLUMNPROPERTY.
COLUMNS_PLAIN_SQL = (
    f"SELECT TOP ({sql_impact.MAX_COLUMNS + 1}) COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, "
    "NUMERIC_PRECISION, NUMERIC_SCALE, DATETIME_PRECISION, IS_NULLABLE, NULL "
    "FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION"
)

_LENGTH_TYPES = {"char", "varchar", "nchar", "nvarchar", "binary", "varbinary"}
_PRECISION_SCALE_TYPES = {"decimal", "numeric"}
_DATETIME_PRECISION_TYPES = {"time", "datetime2", "datetimeoffset"}


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ("" if value is None else str(value))


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def column_type(data_type: str, max_length: Any, precision: Any, scale: Any, dt_precision: Any) -> str:
    """`nvarchar(50)`, `nvarchar(max)`, `decimal(18,2)`, `datetime2(7)`, `int`."""
    kind = data_type.lower()
    if kind in _LENGTH_TYPES:
        length = _int(max_length)
        if length is None:
            return kind
        return f"{kind}(max)" if length < 0 else f"{kind}({length})"
    if kind in _PRECISION_SCALE_TYPES:
        p, s = _int(precision), _int(scale)
        if p is None:
            return kind
        return f"{kind}({p},{s or 0})"
    if kind in _DATETIME_PRECISION_TYPES:
        p = _int(dt_precision)
        return kind if p is None else f"{kind}({p})"
    return kind


def _quote(name: str) -> str:
    return "[" + name.replace("]", "]]") + "]"


def format_table(schema: str, name: str, rows: list[tuple[Any, ...]]) -> str:
    """The snapshot-shaped CREATE TABLE text for these INFORMATION_SCHEMA rows:
    one column per line, `[name] type [IDENTITY(1,1)] NULL|NOT NULL`."""
    lines = [f"CREATE TABLE {_quote(schema)}.{_quote(name)} ("]
    for index, row in enumerate(rows):
        col_name, data_type, max_length, precision, scale, dt_precision, nullable, identity = (list(row) + [None] * 8)[:8]
        parts = [_quote(_text(col_name)), column_type(_text(data_type), max_length, precision, scale, dt_precision)]
        if _int(identity) == 1:
            parts.append("IDENTITY(1,1)")
        parts.append("NULL" if _text(nullable).upper() == "YES" else "NOT NULL")
        lines.append("    " + " ".join(parts) + ("," if index < len(rows) - 1 else ""))
    lines.append(");")
    return "\n".join(lines) + "\n"


def parse_objects(raw: Any) -> list[tuple[str, str, str]] | None:
    """[(display name, schema, name)] from the request, or None when it is not a
    list of at most MAX_OBJECTS names. A bare one-part name has schema "": the
    server resolves it in the principal's default schema, as it did for the
    statement (not always dbo). A name that is not a one- or two-part object name
    (a #temp table, a three-part name) keeps its display with no schema and no
    name: it is answered as unsupported, the others are still read."""
    if not isinstance(raw, list) or not raw or len(raw) > MAX_OBJECTS:
        return None
    out: list[tuple[str, str, str]] = []
    seen: set[str] = set()
    for item in raw:
        name = item.get("name") if isinstance(item, dict) else item
        display = _text(name).strip()
        parsed = sql_impact.parse_object_name(name)
        if parsed is None:
            if not display:
                return None
            if display.lower() not in seen:
                seen.add(display.lower())
                out.append((display, "", ""))
            continue
        schema, obj = parsed
        if len(sql_impact._split_qualified(display)) == 1:
            schema = ""
        key = f"{schema}\u0000{obj}".lower()
        if key in seen:
            continue
        seen.add(key)
        out.append((display, schema, obj))
    return out


def _rows(cursor: Any, sql: str, params: tuple[Any, ...], limit: int) -> list[tuple[Any, ...]]:
    return sql_impact._rows(cursor, sql, params, limit)


def read_definition(cursor: Any, schema: str, name: str) -> dict[str, Any]:
    """One object's catalog definition: {exists, kind, definition} or {exists: False}.
    A bare name (schema "") is bound as `[name]`, so the server resolves it in the
    principal's default schema; the columns are then read under the schema and
    name the catalog holds (its casing, not the statement's)."""
    bracketed = sql_impact._bracketed(schema, name) if schema else sql_impact._quote_part(name)
    rows = _rows(cursor, OBJECT_SQL, (bracketed,), 1)
    if not rows:
        return {"exists": False}
    object_type, _definition, found_schema, found_name = (list(rows[0]) + [None] * 4)[:4]
    object_type = _text(object_type).strip().upper()
    schema, name = _text(found_schema) or schema or sql_impact.DEFAULT_SCHEMA, _text(found_name) or name
    kind = OBJECT_KINDS.get(object_type, "")
    if kind == "table":
        try:
            columns = _rows(cursor, COLUMNS_SQL, (schema, name), sql_impact.MAX_COLUMNS)
        except Exception:
            columns = _rows(cursor, COLUMNS_PLAIN_SQL, (schema, name), sql_impact.MAX_COLUMNS)
        # A table has columns: none read means the catalog did not answer for this
        # principal or name, and a column-less text would undo as "drop every column".
        if not columns:
            return {"exists": True, "kind": kind, "definition": None, "note": "columns not readable"}
        if len(columns) > sql_impact.MAX_COLUMNS:
            return {"exists": True, "kind": kind, "definition": None, "note": f"table over {sql_impact.MAX_COLUMNS} columns"}
        definition = format_table(schema, name, columns)
    elif kind in DEFINABLE_KINDS:
        definition = _text(rows[0][1])
        if not definition:
            # The catalog hides a definition the principal may not view (or an
            # encrypted module): it exists, but coop has no text to put back.
            return {"exists": True, "kind": kind, "definition": None, "note": "definition not readable"}
    else:
        return {"exists": True, "kind": object_type.lower() or "other", "definition": None, "note": "not a definable kind"}
    if len(definition) > MAX_DEFINITION_CHARS:
        return {"exists": True, "kind": kind, "definition": None, "note": "definition over 1 MB"}
    return {"exists": True, "kind": kind, "definition": definition}


def _environment_arg(cwd: Path | None, environment: str | None) -> str | None:
    """The `environment` resolve_target takes: the request's dev/test when the
    contract has sql_targets (it names the entry), None on the legacy one-target
    path (naming an entry is not possible there)."""
    if environment not in ("dev", "test"):
        return None
    project_path = wmcp.find_project_yml(cwd or Path.cwd())
    if not project_path:
        return None
    try:
        project = wmcp.load_project(project_path)
        return environment if targets_lib.parse_sql_targets(project).configured else None
    except Exception:
        return None


def _legacy_environment() -> str:
    """The environment label of the managed Fabric SQL endpoint (`_coop_target
    .environment` in the managed MCP config, the label the guardrails trust),
    lower case, or "" when there is none to read."""
    try:
        config = json.loads(coop_paths.managed_mcp_config().read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return ""
    entry = wmcp.managed_sqlendpoint_entry(config)
    metadata = entry.get("_coop_target") if isinstance(entry, dict) else None
    label = metadata.get("environment") if isinstance(metadata, dict) else None
    return label.strip().lower() if isinstance(label, str) else ""


def _timeout_seconds(raw: Any) -> int | None:
    """The per-statement query timeout the caller asks for (its capture budget,
    1 to MAX_TIMEOUT_SECONDS), QUERY_TIMEOUT when absent, None when invalid."""
    if raw is None:
        return QUERY_TIMEOUT
    value = _int(raw)
    return value if value is not None and 1 <= value <= MAX_TIMEOUT_SECONDS else None


def execute(payload: Any, *, cwd: Path | None = None) -> dict[str, Any]:
    if not isinstance(payload, dict) or set(payload) - {"objects", "environment", "timeout_seconds"}:
        return sql_query.result("input_invalid")
    environment = payload.get("environment")
    if environment is not None and environment not in ("dev", "test"):
        return sql_query.result("input_invalid")
    timeout = _timeout_seconds(payload.get("timeout_seconds"))
    if timeout is None:
        return sql_query.result("input_invalid")
    objects = parse_objects(payload.get("objects"))
    if objects is None:
        return sql_query.result("input_invalid")
    # Dev and test only, decided BEFORE any token is minted or connection opened
    # (as lib/catalog_snapshot.py does). A contract entry carries its own label;
    # the legacy one-target path carries none, so the managed entry's label (the
    # one the guardrails trust) stands in. Anything else, blank included, is refused.
    environment_arg = _environment_arg(cwd, environment)
    target, error = sql_query.resolve_target(cwd=cwd, environment=environment_arg)
    if error is not None or target is None:
        return error or sql_query.result("target_invalid")
    label = target.environment or _legacy_environment()
    if label not in ("dev", "test"):
        return sql_query.result("target_not_dev_or_test", environment=label)
    connection, connected, _driver, error = sql_query.open_connection(cwd=cwd, environment=environment_arg)
    if error is not None or connection is None or connected is None:
        return error or sql_query.result("connection_failed")
    try:
        # The connection resolved the target again: it must be the one checked above.
        if connected.summary() != target.summary():
            return sql_query.result("target_mismatch")
        connection.timeout = timeout
        cursor = connection.cursor()
        definitions = []
        for display, schema, name in objects:
            if not name:
                definitions.append({"name": display, "exists": None, "note": "object name not supported"})
                continue
            try:
                item = read_definition(cursor, schema, name)
            except Exception:
                item = {"exists": None, "note": "catalog read failed"}
            definitions.append({"name": display, **item})
        return sql_query.result("ok", definitions=definitions, target={**target.summary(), "environment": label})
    except Exception:
        return sql_query.result("query_failed")
    finally:
        try:
            connection.close()
        except Exception:
            pass


def main() -> int:
    try:
        try:
            sys.stdin.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
        payload = json.load(sys.stdin)
    except (UnicodeDecodeError, json.JSONDecodeError):
        payload = None
    try:
        output = execute(payload)
    except Exception:
        output = sql_query.result("internal_error")
    sql_query._write_utf8(json.dumps(output, ensure_ascii=False, separators=(",", ":"), sort_keys=True))
    return 0 if output["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
