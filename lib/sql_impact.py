#!/usr/bin/env python3
"""Read-only live impact tracing for one SQL object (master plan section 8 item 4, SQ4).

Given one object name, connect to the contract's default (dev or test) target
exactly as lib/sql_query.py does and run three fixed, parameterized catalog
queries, never free text:

- downstream (who references this object): `sys.dm_sql_referencing_entities`
  joined to `sys.objects`, resolved at call time; where a target lacks that
  function (Fabric Warehouse), the same catalog's `sys.sql_expression_dependencies`
  rows whose `referenced_id` is this object; each dependent then names the
  object's columns it uses (`sys.dm_sql_referenced_entities` with
  `referenced_minor_name`, master plan SQ8), so a changed column is matched to
  the views and procedures that read it. A dependent that does not bind is
  recorded as not readable and does not drop the columns the others showed;
  the column section is unavailable only when that DMV itself is missing;
- upstream (what this object references): `sys.sql_expression_dependencies`
  for the object's own referenced entities, with a `sys.sql_modules` text check
  for each dependency the catalog could not resolve (a dropped or cross-database
  reference shows as ambiguous or unresolved there);
- shape: `INFORMATION_SCHEMA.COLUMNS` for the object's columns, so a before/after
  comparison knows what to count.

The object name is always a bound parameter (`OBJECT_ID(?)`), never spliced into
SQL. Where a target kind lacks a catalog view, the matching section reports
`unavailable` with a reason instead of an empty list, so "no dependents" is never
confused with "could not look"; a successful `downstream` section also names its
coverage (this database, definitions this principal can read), so an empty list
reads as "none visible" rather than zero impact. No credential, connection string,
server name or exception text appears in a result.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

import sql_query

MAX_DEPENDENCIES = 500
MAX_COLUMNS = 1000
# Column-level references are one query per dependent; past this many dependents
# the rest carry no column list and the section says so.
MAX_COLUMN_REFERENCE_DEPENDENTS = 50
# SQL Server's identifier limit (sysname). An unbracketed name keeps the old
# ASCII class and also allows non-ASCII letters and decimal digits; `@` and `#`
# still cannot lead, and a space still needs brackets.
_IDENT_MAX = 128
DEFAULT_SCHEMA = "dbo"

# Fixed catalog queries. Every `?` is a pyodbc-bound parameter.
RESOLVE_SQL = (
    "SELECT s.name, o.name, o.type_desc FROM sys.objects AS o "
    "JOIN sys.schemas AS s ON s.schema_id = o.schema_id WHERE o.object_id = OBJECT_ID(?)"
)
DOWNSTREAM_SQL = (
    f"SELECT TOP ({MAX_DEPENDENCIES + 1}) re.referencing_schema_name, re.referencing_entity_name, o.type_desc "
    "FROM sys.dm_sql_referencing_entities(?, 'OBJECT') AS re "
    "LEFT JOIN sys.objects AS o ON o.object_id = re.referencing_id "
    "ORDER BY re.referencing_schema_name, re.referencing_entity_name"
)
UPSTREAM_SQL = (
    f"SELECT TOP ({MAX_DEPENDENCIES + 1}) d.referenced_schema_name, d.referenced_entity_name, "
    "d.referenced_database_name, d.referenced_server_name, d.is_ambiguous, d.referenced_id, o.type_desc "
    "FROM sys.sql_expression_dependencies AS d "
    "LEFT JOIN sys.objects AS o ON o.object_id = d.referenced_id "
    "WHERE d.referencing_id = OBJECT_ID(?) "
    "ORDER BY d.referenced_schema_name, d.referenced_entity_name"
)
# Dependents from the stored dependency rows, for targets without the DMV above
# (Fabric Warehouse rejects sys.dm_sql_referencing_entities).
DOWNSTREAM_CATALOG_SQL = (
    f"SELECT DISTINCT TOP ({MAX_DEPENDENCIES + 1}) s.name, o.name, o.type_desc "
    "FROM sys.sql_expression_dependencies AS d "
    "JOIN sys.objects AS o ON o.object_id = d.referencing_id "
    "JOIN sys.schemas AS s ON s.schema_id = o.schema_id "
    "WHERE d.referenced_id = OBJECT_ID(?) "
    "ORDER BY s.name, o.name"
)
# The columns of this object one dependent reads (SQ8): the dependent is the
# first bound name, this object the second; minor id 0 is the object itself.
COLUMN_REFERENCES_SQL = (
    f"SELECT DISTINCT TOP ({MAX_COLUMNS + 1}) re.referenced_minor_name "
    "FROM sys.dm_sql_referenced_entities(?, 'OBJECT') AS re "
    "WHERE re.referenced_id = OBJECT_ID(?) AND re.referenced_minor_id > 0 "
    "ORDER BY re.referenced_minor_name"
)
MODULE_MENTION_SQL = (
    "SELECT TOP (1) 1 FROM sys.sql_modules WHERE object_id = OBJECT_ID(?) AND definition LIKE ? ESCAPE '\\'"
)
COLUMNS_SQL = (
    f"SELECT TOP ({MAX_COLUMNS + 1}) COLUMN_NAME, DATA_TYPE, IS_NULLABLE, ORDINAL_POSITION "
    "FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION"
)

# Catalog coverage that is known up front: the result says so without asking the
# server. Everything else is tried and reported as `unavailable` when the view is
# missing on that target.
KIND_LIMITS: dict[str, dict[str, str]] = {
    "synapse_serverless": {
        "downstream": "Synapse serverless does not expose sys.dm_sql_referencing_entities; "
        "dependents are not traceable here (views and external tables only)",
    },
}


def _regular_ident(part: str) -> bool:
    """True for an unbracketed identifier: a letter or `_`, then letters, digits, `_@#$`."""
    if not part or len(part) > _IDENT_MAX or "\x00" in part:
        return False
    first, rest = part[0], part[1:]
    if first != "_" and not first.isalpha():
        return False
    for ch in rest:
        if ch in "_@#$":
            continue
        if ch.isascii():
            if not ch.isalnum():
                return False
        elif not (ch.isalpha() or ch.isdecimal()):
            return False
    return True


def _delimited_ident(part: str) -> str | None:
    """The name inside one `[...]` part, reading `]]` as `]`. None when it is not one delimited identifier."""
    if len(part) < 3 or part[0] != "[" or part[-1] != "]" or "\x00" in part:
        return None
    inner = part[1:-1]
    out: list[str] = []
    i = 0
    while i < len(inner):
        ch = inner[i]
        if ch == "]":
            if i + 1 < len(inner) and inner[i + 1] == "]":
                out.append("]")
                i += 2
                continue
            return None
        out.append(ch)
        i += 1
    name = "".join(out)
    if not name or len(name) > _IDENT_MAX:
        return None
    return name


def _split_qualified(text: str) -> list[str] | None:
    """One or two name parts, splitting on `.` outside brackets. None when the brackets do not balance."""
    parts: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(text)
    in_brackets = False
    while i < n:
        ch = text[i]
        if in_brackets:
            buf.append(ch)
            if ch == "]" and i + 1 < n and text[i + 1] == "]":
                buf.append(text[i + 1])
                i += 2
                continue
            if ch == "]":
                in_brackets = False
            i += 1
            continue
        if ch == "[":
            if buf:
                return None
            in_brackets = True
            buf.append(ch)
            i += 1
            continue
        if ch == ".":
            if not buf:
                return None
            parts.append("".join(buf))
            buf = []
            i += 1
            continue
        if ch == "]":
            return None
        buf.append(ch)
        i += 1
    if in_brackets or not buf:
        return None
    parts.append("".join(buf))
    if len(parts) > 2:
        return None
    return parts


def _part_name(part: str) -> str | None:
    if part.startswith("["):
        return _delimited_ident(part)
    if _regular_ident(part):
        return part
    return None


def parse_object_name(raw: Any) -> tuple[str, str] | None:
    """(schema, name) from `name`, `schema.name`, or their bracketed forms; None when it is not one object.

    Brackets may hold spaces, non-ASCII and `]` (written `]]`). An unbracketed
    name may hold non-ASCII letters. The result is only ever passed as a bound
    parameter. A three-part name is refused.
    """
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    parts = _split_qualified(text)
    if not parts:
        return None
    if len(parts) == 1:
        name = _part_name(parts[0])
        if name is None:
            return None
        return DEFAULT_SCHEMA, name
    schema = _part_name(parts[0])
    name = _part_name(parts[1])
    if schema is None or name is None:
        return None
    return schema, name


def _quote_part(part: str) -> str:
    """One delimited identifier, with `]` escaped as `]]` (a server-returned name can contain one)."""
    return "[" + part.replace("]", "]]") + "]"


def _bracketed(schema: str, name: str) -> str:
    return _quote_part(schema) + "." + _quote_part(name)


def _like_pattern(name: str) -> str:
    escaped = re.sub(r"([%_\[\\])", r"\\\1", name)
    return f"%{escaped}%"


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ("" if value is None else str(value))


def _rows(cursor: Any, sql: str, params: tuple[Any, ...], limit: int) -> list[tuple[Any, ...]]:
    cursor.execute(sql, params)
    rows: list[tuple[Any, ...]] = []
    while len(rows) < limit + 1:
        row = cursor.fetchone()
        if row is None:
            break
        rows.append(tuple(row))
    return rows


# What a successful dependents query can see: this database, and only the
# referencing objects whose definitions the connected principal may view
# (sys.dm_sql_referencing_entities returns partial results when VIEW DEFINITION is
# missing on some of them). The result says so, so an empty list reads as "none
# visible", never as proof of zero impact (#285).
DOWNSTREAM_COVERAGE = (
    "this database only, dependents whose definitions this principal can read; "
    "dynamic SQL and other databases are not covered"
)


def _section(items: list[dict[str, Any]], truncated: bool, coverage: str | None = None) -> dict[str, Any]:
    section: dict[str, Any] = {"state": "ok", "items": items, "count": len(items), "truncated": truncated}
    if coverage:
        section["coverage"] = coverage
    return section


def _unavailable(reason: str) -> dict[str, Any]:
    return {"state": "unavailable", "reason": reason, "items": [], "count": 0, "truncated": False}


def _dmv_missing(exc: BaseException) -> bool:
    """True when the column DMV itself is not on the target.

    SQL Server also says "invalid object" (Msg 208, SQLSTATE 42S02) when a
    dependent's own referenced table or view is gone. That names the missing
    table, and a stale view often sorts first. Only an error that names
    sys.dm_sql_referenced_entities means this view is missing.
    """
    return "dm_sql_referenced_entities" in str(exc).lower()


def _column_references(cursor: Any, qualified: str, items: list[dict[str, Any]]) -> str:
    """Add `columns` (this object's columns the dependent reads) to each dependent.

    Returns the section's state: "ok" (every dependent asked), "partial" (the
    first MAX_COLUMN_REFERENCE_DEPENDENTS asked, the rest skipped), "unavailable"
    (the DMV itself is missing: the error names sys.dm_sql_referenced_entities,
    and no dependent carries `columns`) or "none" (no dependents to ask). A
    dependent that does not bind, including one whose referenced object is
    missing, carries `columns` set to "not readable" and the others keep what
    they returned. The exception text is never copied into the result.
    """
    if not items:
        return "none"
    for index, item in enumerate(items):
        if index >= MAX_COLUMN_REFERENCE_DEPENDENTS:
            return "partial"
        dependent = _bracketed(item["schema"] or DEFAULT_SCHEMA, item["name"])
        try:
            rows = _rows(cursor, COLUMN_REFERENCES_SQL, (dependent, qualified), MAX_COLUMNS)
        except Exception as exc:
            # Each dependent is its own query. Stop the whole section only when
            # the first call shows the DMV itself is missing; a later failure,
            # including Msg 208 for a dropped table, is that one dependent.
            if index == 0 and _dmv_missing(exc):
                for done in items:
                    done.pop("columns", None)
                return "unavailable"
            item["columns"] = "not readable"
            continue
        item["columns"] = [_text(r[0]) for r in rows[:MAX_COLUMNS] if _text(r[0])]
    return "ok"


def trace(cursor: Any, kind: str, schema: str, name: str) -> dict[str, Any]:
    """Run the three catalog queries on an open cursor; each section fails on its own."""
    qualified = _bracketed(schema, name)
    limits = KIND_LIMITS.get(kind, {})
    sections: dict[str, dict[str, Any]] = {}

    if "downstream" in limits:
        sections["downstream"] = _unavailable(limits["downstream"])
    else:
        rows = None
        for sql in (DOWNSTREAM_SQL, DOWNSTREAM_CATALOG_SQL):
            try:
                rows = _rows(cursor, sql, (qualified,), MAX_DEPENDENCIES)
                break
            except Exception:
                continue
        if rows is None:
            sections["downstream"] = _unavailable(
                f"sys.dm_sql_referencing_entities and sys.sql_expression_dependencies queries failed on this {kind} "
                "target; dependents could not be looked up"
            )
        else:
            items = [
                {"schema": _text(r[0]), "name": _text(r[1]), "type": _text(r[2]) or "unknown"}
                for r in rows[:MAX_DEPENDENCIES]
            ]
            sections["downstream"] = _section(items, len(rows) > MAX_DEPENDENCIES, DOWNSTREAM_COVERAGE)
            sections["downstream"]["column_references"] = _column_references(cursor, qualified, items)

    try:
        rows = _rows(cursor, UPSTREAM_SQL, (qualified,), MAX_DEPENDENCIES)
        items = []
        for r in rows[:MAX_DEPENDENCIES]:
            ref_schema, ref_name, ref_db, ref_server, ambiguous, ref_id, type_desc = (list(r) + [None] * 7)[:7]
            resolved = ref_id is not None and not ambiguous
            item: dict[str, Any] = {
                "schema": _text(ref_schema),
                "name": _text(ref_name),
                "type": _text(type_desc) or ("unknown" if not resolved else "unknown"),
                "resolved": bool(resolved),
            }
            if ref_db:
                item["database"] = _text(ref_db)
            if ref_server:
                item["server"] = _text(ref_server)
            if not resolved:
                # The catalog could not bind this reference: confirm the module text
                # still names it, so a dropped or cross-database object is visible.
                try:
                    mention = _rows(cursor, MODULE_MENTION_SQL, (qualified, _like_pattern(_text(ref_name))), 1)
                    item["mentioned_in_definition"] = bool(mention)
                except Exception:
                    item["mentioned_in_definition"] = None
            items.append(item)
        sections["upstream"] = _section(items, len(rows) > MAX_DEPENDENCIES)
    except Exception:
        sections["upstream"] = _unavailable(
            f"sys.sql_expression_dependencies query failed on this {kind} target; references could not be looked up"
        )

    try:
        rows = _rows(cursor, COLUMNS_SQL, (schema, name), MAX_COLUMNS)
        items = [
            {
                "name": _text(r[0]),
                "type": _text(r[1]),
                "nullable": _text(r[2]).upper() == "YES",
                "position": int(r[3]) if isinstance(r[3], int) else None,
            }
            for r in rows[:MAX_COLUMNS]
        ]
        sections["columns"] = _section(items, len(rows) > MAX_COLUMNS)
    except Exception:
        sections["columns"] = _unavailable(
            f"INFORMATION_SCHEMA.COLUMNS query failed on this {kind} target; the column shape could not be read"
        )
    return sections


def execute(payload: Any, *, cwd: Path | None = None) -> dict[str, Any]:
    if not isinstance(payload, dict) or set(payload) != {"object"}:
        return sql_query.result("input_invalid")
    parsed = parse_object_name(payload.get("object"))
    if parsed is None:
        return sql_query.result("object_invalid")
    schema, name = parsed
    connection, target, _driver, error = sql_query.open_connection(cwd=cwd)
    if error is not None or connection is None or target is None:
        return error or sql_query.result("connection_failed")
    try:
        connection.timeout = sql_query.QUERY_TIMEOUT
        cursor = connection.cursor()
        try:
            resolved = _rows(cursor, RESOLVE_SQL, (_bracketed(schema, name),), 1)
        except Exception:
            return sql_query.result("query_failed", stage="resolve_object")
        if not resolved:
            return sql_query.result("object_not_found", target=target.summary())
        found_schema, found_name, type_desc = (list(resolved[0]) + [None] * 3)[:3]
        sections = trace(cursor, target.kind, _text(found_schema) or schema, _text(found_name) or name)
        return sql_query.result(
            "ok",
            target=target.summary(),
            object={"schema": _text(found_schema) or schema, "name": _text(found_name) or name, "type": _text(type_desc) or "unknown"},
            **sections,
        )
    except Exception:
        return sql_query.result("query_failed")
    finally:
        try:
            connection.close()
        except Exception:
            pass


def _write_utf8(text: str) -> None:
    """Write the JSON frame as UTF-8 whatever the console code page is: on Windows a
    piped stdout defaults to the ANSI code page, and ensure_ascii=False output
    with a character outside it would raise instead of answering."""
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    sys.stdout.write(text)
    sys.stdout.flush()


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
    _write_utf8(json.dumps(output, ensure_ascii=False, separators=(",", ":"), sort_keys=True))
    return 0 if output["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
