---
id: sql_conventions
title: SQL Conventions
domain: sql
layer: agnostic
artifact: conventions
technology: agnostic
status: active
---
# SQL Conventions

Standards are required. Default positions are starting choices for new code; follow an existing statement’s consistent style during targeted edits.

## Standards

### SELECT standards

- Use explicit projections. Never use `SELECT *`.
- In `INSERT ... SELECT`, alias every expression to its exact target column.
- List the target columns explicitly in every `INSERT ... SELECT`; do not rely on the table's physical column order.

```sql
INSERT INTO dim.Customer (Customer)
SELECT
      ct.accountnum AS Customer
FROM d365fo.custtable AS ct;
```

### DISTINCT standards

- Use `DISTINCT` only when the required result is one row per unique projected value.
- Never add `DISTINCT` to hide duplicate rows caused by an incorrect join, an incorrect grain, or a query whose duplication is not understood.

### Null-handling standards

- Use null-handling functions such as `ISNULL`, `COALESCE`, and `NULLIF` only in the `SELECT` projection. Do not use them in `FROM`, `JOIN`, `ON`, or `WHERE` logic.
- Use them for expected null behavior, such as presenting a missing value after a `LEFT JOIN`; do not use them to conceal incorrect source data or repair Silver data in a query.
- There is no repository-wide preference between `COALESCE` and `ISNULL`; use the function whose behavior fits the expression and target type.

### Function standards

- Do not wrap a column in a function unless the data proves the function is needed. This covers conversions (`CAST`, `CONVERT`, `TRY_CONVERT`, `TRY_CAST`), case and whitespace functions (`UPPER`, `LOWER`, `TRIM`, `LTRIM`, `RTRIM`), null handling, and every other scalar function.
- Proof comes from the source, not from habit: the column's declared type and length, its collation, or the actual values. When the columns being compared already share a type and collation, a conversion or case function changes nothing and must not be written.
- Never place a function on a column in a `JOIN`, `ON`, or `WHERE` predicate. A function there hides the column from indexes and statistics. If the two sides really differ, make them comparable at the source (fix the type or collation in Silver, or in the CTE that prepares the key), and record the mismatch as a defect.
- Every function that stays is documented by a `--` comment on the line above it that names the evidence: the source type, collation, or value pattern that requires it.
- A function in the projection that only restates the declared type, such as `CAST(x AS DATETIME2(6))` on a `DATETIME2(6)` column, is a defect.

```sql
-- Source stores the order date as NVARCHAR(10) in yyyy-MM-dd form; the target is DATE.
     ,TRY_CONVERT(DATE, sl.orderdate, 23) AS OrderDate
```

### Alias standards

- Alias every table and CTE reference, even when only one source is referenced.
- Do not use single-letter or ordinal aliases such as `t1`.
- Use square brackets only when required, such as names containing spaces or reserved words: `AS [Customer Name]`, but `AS Customer`. This applies to source identifiers and aliases, including views.
- When an existing output contract requires a SQL reserved word as an alias, enclose it in brackets.
- Qualify permanent table and view names with their schema. CTEs and temporary tables do not need schema qualification.
- Output aliases follow the target article: technical fields retain their required names; Gold view attributes use friendly names with spaces.

```sql
FROM d365fo.custtable AS ct
```

### CTE standards

- Use CTEs instead of nested derived tables for multi-step transformations.
- Preserve source field names through CTEs unless the transformation requires a rename. Apply target names in the final projection.

```sql
WITH
     ActiveCustomers AS (...)
```

### Join standards

- Never use `RIGHT JOIN`.
- Keep `ON` clauses limited to relationship predicates. Do not place `CASE` expressions or filter functions in them.

```sql
    LEFT JOIN dim.Customer AS cust
        ON sl.customerid = cust.customerid
```

### Comments standards

The code says what it does; a comment says why it exists.

- Use only line comments (`-- ...`), never block comments (`/* ... */`).
- A comment gives the reason a change was asked for, why a non-obvious choice exists, or why the code departs from a standard; that last kind stays beside the code for as long as the departure does. Coop never writes what the code returns, even to introduce the reason, or how a function or expression works.
- Comments that another standard requires stay; they are not what-comments for this rule. Examples are function evidence, the tested condition in an `EXISTS` comment, `--Keys`, `--Attributes`, and `--Numbers` in Gold views, and D365 enum and choice labels. Phase comments in long Gold stored procedures also stay.
- Coop fences each change it makes to a SQL module or table change script, even a single line, between `-- > Begin <Name> via coop <YYYY-MM-DD>` and `-- < End <Name> via coop <YYYY-MM-DD>`. The fence wraps only lines whose content coop added or changed, not lines where only alignment changed, and marks them as AI-written for that person and date. The first comment inside every fence is only the person's business reason, in one or two lines; it never opens with the result, such as "Active items let purchasing ...".
- `<Name>` is the email address of the person's signed-in Microsoft account, exactly as `az account show --query user.name -o tsv` returns it. If that returns no email address, coop asks the person once for the address to put in shared code, and does not edit the module or script until it has one. Never use a nickname, role, or placeholder such as "user", even when the person asked coop to use it.
- Do not layer comments. When coop edits a SQL module or table change script, it deletes the comments in it that only say what or no longer match the code. A why comment outside a fence that is still true stays where it is. Coop removes every earlier fence's `Begin` and `End` lines, whoever's it is, moves each why in that fence that is still true to the `-- History` block, and deletes each why that is not. A comment there that explains a departure from a standard, or that another standard requires, stays beside its code instead. When in doubt, keep less narrative.
- The `-- History` block goes after the last statement (after `END;` in a procedure) and before any closing `GO`, with one line per why, even when several fences repeated it: `-- YYYY-MM-DD <Name> via coop: <why>`. The date and name are those of the earlier fence. A later edit adds to the existing block and removes lines whose why is no longer true.
- Coop's plan lists the comments it will delete or move, for approval with the edit. Tidying never changes code or reaches a SQL module or table change script coop is not editing.

```sql
WITH
     Items AS (...)
-- > Begin alex.morgan@example.com via coop 2026-12-30
-- Purchasing reorders from this list and kept buying discontinued items.
    ,ActiveItems AS (...)
-- < End alex.morgan@example.com via coop 2026-12-30
```

```sql
-- Sales asked for this join in the view until the nightly load carries the region.
    LEFT JOIN dim.Region AS reg
```

```sql
END;
-- History
-- 2026-03-14 alex.morgan@example.com via coop: Finance closes the month by invoice date, not posting date.
GO
```

### EXISTS standards

- `EXISTS` and `NOT EXISTS` are allowed.
- Add a comment stating the tested condition and why `EXISTS` is used.

```sql
-- Tests for customer sales without multiplying rows.
WHERE EXISTS (...)
```

### Error-handling standards

- Keep SQL lean. Do not add `TRY`/`CATCH`, `THROW`, `RAISERROR`, `@@ERROR` or `@@ROWCOUNT` checks, `IF EXISTS` guards, or other defensive checks unless the project's standards ask for them. Let an error stop the statement and reach the caller or the orchestrating pipeline.
- Put validation outside the object, in separate test queries: row counts, grain, duplicate keys, orphaned foreign keys, and expected totals. Hand them over with the change and run them on dev after it is deployed.
- When editing existing code that already has error handling, leave it as it is unless the change is about it.

## Default positions

### Defaults when editing existing code

- `JOIN` versus `INNER JOIN`, optional `AS`, and equality-operand order are nonfunctional differences. They are not defects in existing code.
- Preserve the statement's established style during a targeted edit. Do not change unrelated code solely to enforce a default.
- Use one style consistently within each statement.

### Alias defaults

- Use recognizable source abbreviations, such as `salesline AS sl` and `salestable AS st`.
- Use lowercase source aliases. When a source is joined more than once or an abbreviation is ambiguous, use `{abbreviation}_{role}`, such as `ct_order` and `ct_invoice`.
- Use `AS` for table, CTE, and column aliases.
- Avoid SQL reserved words as aliases.

```sql
custtable AS ct_order
custtable AS ct_invoice
```

### CTE and temporary-table defaults

- Use CTEs when they produce the required result without a demonstrated performance problem.
- Use a temporary table when the intermediate result is reused or when it resolves a demonstrated performance problem.
- Name CTEs in PascalCase for their transformation, such as `ActiveCustomers`.
- Filter business rows in CTEs before joins.

```sql
ActiveCustomers AS (...)
```

### Set operator defaults

- Use `UNION ALL`.
- Use `UNION` only when removing duplicate rows across the combined result sets is an intentional requirement.

### Table-hint defaults

Do not use `NOLOCK` by default. Cooptimize normally queries replicated or warehouse data rather than an active production ERP database. Use `NOLOCK` only for an explicitly approved case where dirty-read behavior is acceptable.

### Join defaults

- Use explicit `INNER JOIN` or `LEFT JOIN` for new and fully rewritten statements.
- Use `LEFT JOIN`, not `LEFT OUTER JOIN`; omit the optional `OUTER` keyword.
- Do not use `FULL OUTER JOIN` by default.
- Within each `ON` clause, order join conditions from the most general key to the most specific: for example, company (`dataareaid`) before sales order (`salesid`).
- Place the table already in the `FROM`/join chain first and the table introduced by that `JOIN` second.

```sql
    INNER JOIN d365fo.salestable AS st
        ON sl.dataareaid = st.dataareaid
        AND sl.salesid   = st.salesid
```

### Join order defaults

- Start `FROM` with the most detailed source table, such as sales lines rather than sales headers.
- List `INNER JOIN` clauses first, followed by `LEFT JOIN` clauses.
- Favor larger tables earlier and smaller lookup tables later.
- Respect dependencies: a join that uses an earlier table's fields must follow that table. These are ordering guidelines; do not reorder joins when doing so changes which rows are returned.

```sql
FROM d365fo.salesline            AS sl
    INNER JOIN d365fo.salestable AS st
        ON ...
    LEFT JOIN dim.Customer       AS cust
        ON ...
```

### Missing-match defaults

Use `NOT EXISTS` for missing-match checks when the comparison can contain NULL. `NOT IN (subquery)` can return no matches when the subquery includes NULL; it is not interchangeable with `NOT EXISTS`. Decide separately how a NULL outer key should behave.

```sql
-- Customers with no sales orders; NOT IN returns no rows when a customerid is NULL.
WHERE NOT EXISTS (...)
```

## Open decisions (not standards)

- Whether an email address belongs in committed code (it is visible in the repository history).
- Whether to fall back to `git config user.email` when `az` is not signed in.
- Whether a one-line change needs the full fence, and whether the coop comment rules extend to DAX, M, TMDL, and reports.
- What the fence says when the person gave no reason for the change.
- Where the fence goes in a new module, and how to mark a change that only removes code.
- When one request changes several places in a module: repeat the why in every fence, or write it once in the first.
- Whether earlier one-line `-- coop <date> for <user>: ...` markers move to the history block like a fence.
- Whether tidying removes commented-out code.

## Supporting references

- [Microsoft: NULL behavior with IN and NOT IN](https://learn.microsoft.com/en-us/sql/t-sql/language-elements/in-transact-sql)
