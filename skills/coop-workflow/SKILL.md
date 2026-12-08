---
name: coop-workflow
description: The Cooptimize workflow for any task touching SQL, DAX, Fabric, semantic models, Power BI reports, documentation, or lineage. Principles first (read-only first, plan-and-approve before edits, back up, review, document, never commit source); the step sequence is a default to adapt, not a rigid count.
---

# Cooptimize Workflow

Use this skill for **every** task that reads or changes SQL, DAX, Fabric
warehouse/lakehouse objects, semantic models, Power BI reports, documentation, or
lineage. It keeps work grounded and ensures a human at Cooptimize reviews anything
before it ships. Derived from the pi-analytics-agent mandatory workflow, with
documentation reads handled by the `coop-data-doc` tool.

## Principles (these are what matter)

- **Read-only first**, plan and **get approval before changing anything**. Once the
  user approves a slice, that approval remains valid through its stated backup,
  edits, review, authorized validation, restoration, diff, and passing check.
- **Back up** before edits; make the **smallest safe change**.
- **Review** with the tools; **document and log** the work.
- **Never commit source** — docs/logs/site only, after approval (`sql_source commit` is the one approved SQL path).
- **Start with what exists.** No local repo, SQL-only, Power-BI-only, partial, and
  full estates are all valid. Use the available source and make coverage gaps explicit.
- **Explain your choices** (why this approach/pattern/trade-off), but keep it terse
  when the user says the rationale isn't needed for that situation.

The sequence below is the **default way** to honor those principles — adapt it
(skip, reorder, or combine steps) to the task. The exact number of steps is not
sacred; the principles are. One exception is the log postcondition: when the nearest
project contract sets `logging.require_task_log: true`, step 10 is non-skippable after
meaningful completed work. Ordinary read-only Q&A/status checks and an explicit user
opt-out for the particular task are excluded. This workflow also governs official Microsoft
Fabric/Power BI authoring skills (`powerbi-report-cli`,
`semantic-model-authoring`, `sqldw-cli`, `eventhouse-cli`, etc.):
they may edit source files, but they still require plan approval, backups,
review, diff summary, and human commit.

## Deployment runbooks with a Fabric pipeline schedule

When the client's approved `/runbook` names a schedule, prefer an in-place toggle.
Use the Fabric Job Scheduler endpoint
`PATCH https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/items/{itemId}/jobs/{jobType}/schedules/{scheduleId}`.
Schedule writes use `fab api` in bash. Use `az rest` for reads only.
GET that same resource first. Send the saved `configuration` object in full,
`enabled` as a boolean (false to pause, the saved value to restore), and
`executionData` verbatim when present. Omit response metadata such as owner, id
and creation time. A successful PATCH returns the updated schedule (HTTP 200). Its owner is
the identity that created or last modified it. Tell the operator that enabling a schedule
with a past start time can trigger an immediate run. [Update Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/update-item-schedule)

Taking over the pipeline leaves its existing schedules with their owners. [Job scheduler overview](https://learn.microsoft.com/en-us/fabric/fundamentals/job-scheduler)

If the operator declines the PATCH, stop. Stop on permission failure or timeout.
Correct an invalid request body first and seek approval for the corrected PATCH.
Confirm that in-place update is unsupported for this schedule before considering delete/recreate.
Unsupported means the service's error for a valid body says the update is not supported.
Show that error verbatim to the operator.
Take the named fallback from the committed revision `/runbook` read in its preflight.
Do not read the committed revision a second time: `HEAD` may have moved since.
Use delete/recreate only after that error, and only if the committed runbook names it
or the operator authorizes it after seeing the PATCH failure. Each write still needs
its own approval. Before DELETE, establish that
the available create operation can reproduce the complete saved settings and that
a new schedule ID and owner are acceptable. At restoration, POST the captured
definition to the same schedules collection and GET the returned ID for comparison.
On an uncertain POST result, list and reconcile before retrying. An approval refusal,
permissions error or timeout is a stop. [Delete Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/delete-item-schedule)
[Create Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/create-item-schedule)

For a prod workspace, verify the workspace ID was labelled prod in the contract loaded at session start.
The current file alone cannot prove this. Acceptable evidence is a native SQL read earlier in this session,
after you read the contract file, that returned without `contract_changed`.
That read is evidence for the session-start file only. It does not prove that the shell guardrail's snapshot holds the bound workspace GUID.
The guardrails build their snapshot at the first governed call, not at session start.
If the contract changed since session start
or the snapshot cannot be established, hand the exact command to the operator or ask for a fresh session.
The operator handoff is the default for prod schedule writes. Run every read-only step yourself.
For each write, prepare and show the exact `fab api` command and its body file, and have the operator run it.
Run a prod schedule write yourself only with independent evidence that the shell guardrail's snapshot holds the bound workspace GUID.
No such evidence is visible to you today: exposing the shell snapshot to the model is a guardrail follow-up.

## Quick lane (small tasks)

Most tasks are small. Use the quick lane when **all** of these hold: one file or
object; a small change (about 20 changed lines or fewer); nothing dropped, renamed
or retyped that another object uses (`sql_impact` or lineage says so); no new
object; not production; no destructive statement. Read-only questions are always
quick: answer them.

In the quick lane:

- **No separate plan turn.** Say in one line what you will change and why, then do
  it in the same turn. The user's request is the approval for a local file edit;
  for a live dev write the guardrail prompt that shows the statement is the one
  approval. Do not ask "shall I proceed?" first.
- **Keep:** the lineage lookup (`sql_impact` before a live SQL object; the
  guardrails hold the edit without it), the backup, the smallest edit, the step 7
  self-check and `standards_check`, the diff, and the log when the contract requires it.
- **Skip:** the slice template, the before/after data samples (unless the change
  can alter rows a query returns), `data_doc impact`, docs regeneration and the
  handoff. Name the downstream objects the edit result lists in one line.
- **Leave the lane** the moment a condition stops holding (a dependent uses what
  you are changing, a second object is needed, a write turns destructive or targets
  production): stop, say why, and continue with the default sequence below.

The guardrails are the same in both lanes: data write rules, destructive and
production approvals, and desk-only production approvals never change.

## Dev lane (simple operations on dev)

Use this lane only for live operations that edit no repository source. If coop
authors or rewrites SQL, DAX or model source or an object definition, anything
beyond the user's own script text, use the quick lane above for a small source
edit that meets its conditions, or use the full sequence. Check the whole
request against these conditions before the first write.

- The project contract labels every target dev, including both databases in a
  move and every target the script uses. A dev entry is outside the lane when
  a test or prod entry has the same server and database together, or the same
  item ID or SQL endpoint ID. A different database on the same server is a
  different target. Compare primary and named entries as well: a lakehouse
  `sql_endpoint_id` shared between dev and test or prod excludes the dev
  target. A target you cannot resolve from the script text counts as
  unlabelled. Check dynamic SQL, called procedure bodies, three-part names and
  linked-server names.
- The user asks to run one named script, create or alter one live dev object
  from the user's own script text, or move up to three named tables between dev
  databases in one data move. Every data move, including one run by a named
  script, requires the request to name every table. A move of four or more
  tables takes the full sequence. A named setup script for that same move
  fits only if all its effects serve that move. Independent operations need the
  full sequence.
- The work has no client-facing, report or semantic-model change. A delete must
  name the exact data to delete in the user's request. “Move” alone does not
  authorize deleting source rows.

Read the target first. Inspect the script and its effects before running it.
Keep step 3's lineage and source-control rules, including `sql_impact` before
a live object change and `data_doc` lineage when built docs exist. With SQL
source control on, a live object change is a source edit, also when a named
script makes it: use the quick lane when its conditions hold, or the full
sequence. Before taking the shortcut for a live object change, verify that the
default connection used by
`sql_impact` reaches the intended dev object's database. If the tool cannot
address that database or the match is uncertain, use the full sequence before
any write. For a move, read both sides and establish the expected row-count change for each table.
For an eligible move, coop may compose and run a transient `INSERT ... SELECT`
and before/after count queries for each table.

Skip the separate PLAN approval turn and the step 7 rule-by-rule self-check.
A run that stays in this lane changes no SQL, DAX or model file, so there is no `standards_check` request to skip.
Keep secrets out and use the usual governed write path with every required approval. Keep the configured task log.

**Exits.** Stop and use the full sequence for production, test or an unlabelled
target, any drop, rename or truncate (even when explicitly requested), an
unspecified delete, wider scope or a surprise such as an error or unexpected
row count. Inspect the script for these exits before executing any statement.
If a step has already run, report what completed before planning the remainder.

Finish with a short summary of what ran, what changed and anything not checked.
For a move, compare the actual counts or before/after numbers with the expected
change for each table.

## When to ask

Read the project file, repo and conversation before asking. Proceed on a stated
or obvious default and record the assumption in the final summary. When a required
fact has no stated or obvious default, ask once, in one message. Also ask for
a conflict with the contract or guardrails, an ambiguity that changes behavior
or safety, or an owner decision about production, credentials, client data, a
new tool or permission. Never ask “should I proceed?” after the user names the
work. Honor required plan, write and validation approvals in their usual places.

## Before you start

Read the project contract `.coop/project.yml` (the team's committed file at the
client's Git root; coop loads the nearest one walking up). It is
the source of truth for repo paths, Fabric/Power BI workspaces, backup/log rules,
allowed/blocked commit paths, and the approval policy. It may provide deliberate
project standards overrides; otherwise COOP's resolved standards task authority is
authoritative.
If it is missing, offer `/setup-project`; the in-Coop wizard can create a discovery,
partial, or connected project without requiring the user to edit YAML.

## The default sequence

1. **Read context.** Read `.coop/project.yml` and use the relevant standards from
   COOP's resolved task authority. A deliberate project override may take precedence;
   do not infer a local standards path when no override is configured.
2. **Locate + scope.** Identify the repo and object, and the upstream/downstream
   impact. Run `git status` and `git pull` for the relevant repo.
3. **Read the target + lineage.** Read the available file(s) and related documentation
   and lineage — call the `data_doc` tool (`coop-data-doc`) instead of guessing at
   relationships. Before planning or editing a live SQL object (view, table, procedure,
   function), call `sql_impact` with its name for the live dependents, references and
   columns on the contract's default dev/test target, then `data_doc` lineage for the
   same object when built docs exist (never run `data_doc` scan or build to make
   them; the user asks for that); report drift between the two. Before writing or
   changing SQL, read the object's file in the committed catalog snapshot
   (`<schema>/<name>.sql` under the folder the session-start note names) so the
   tables and columns you use exist; when the snapshot is missing or stale, offer
   `catalog_snapshot` (`command="snapshot"`) once rather than guessing. coop holds
   what it learns in the session's lineage context: a SQL edit whose object no
   source holds is stopped by the guardrails until `sql_impact` has been asked, a
   repeat edit of the same object costs no new call, the edit's result ends with one
   line naming each downstream object, and `/impact` shows the detail. To move
   schema changes between environments (dev to prod) or between the repo's `.sql`
   files and a live target (`source="repo"`), call `schema_compare` first
   and work from its `deploy.sql`: it is the user's to review and run, its
   destructive statements are marked, and every statement that runs against the
   target goes through the usual write approvals. SQL source control is off by
   default: then the live dev database is the source of SQL definitions; do not
   look for an sqlsc repository or SQL Git files, and write `.sql` files only
   when the user asks. When the user has turned it on (`/sql-source on`; the
   `sql_source` tool exists only then), the Git files are the source: check the
   object out with `sql_source` (`command="checkout"`, the task as `note`)
   before changing it, live or in its file, and stop if someone else has it;
   after the change, `script` (a live dev change into the files; it stops when
   the object also changed in the files: the user settles that one in their own
   terminal) or `get_latest` (the files onto dev, dry run first), show the diff,
   then `commit` with a message that says what changed and why (the user
   approves it; never push). The user may still have you edit dev directly, and
   live dev data stays the place to test and validate. If local source is
   missing or partial, use read-only dev/test live metadata/schema/code to fill
   gaps. Mark each fact's provenance (repo or live
   environment) and report drift. Use **Microsoft Learn** for current Microsoft docs.
4. **Plan the first slice + get approval.** Skip this step for a live-only operation
   that meets every dev-lane condition. For other multi-step work, write a short PLAN
   for the first vertical slice (what, why, failing check before, passing check after,
   blast radius, rollback). Outside the quick lane, write a short
   PLAN even for one edit. **Do not edit anything until the user approves the slice
   or plan** (the quick lane and a qualifying dev-lane operation are the only
   exceptions). That approval covers the complete stated slice; do not seek
   approval again at its internal steps.
5. **Back up.** Copy every file you will change to this client's backups folder
   before you touch it: `COOP_BACKUP_DIR` (the launcher sets it to
   `%USERPROFILE%\.coop\backups\<repository>\`), keeping the file's path inside the
   repository and the contract's `backup.timestamp_format` and `naming_pattern`
   (`<path>.<timestamp>.bak`). Never write a backup inside the repository. Name the
   copy in your reply as `Backup (this client): <path>`. Back up only files you
   will change, never an installer, an archive or build output: a backup of
   50 MB or more is removed after a week.
   **Drafts.** A file you write for review that is not an edit of a repository
   file (a draft `.sql`, a proposed script) goes in this client's drafts folder,
   `COOP_DRAFTS_DIR` (`%USERPROFILE%\.coop\drafts\<repository>\`), and the reply names
   it as `Draft (this client): <path>`. Writes to both folders never need approval.
6. **Smallest safe edit.** Make the minimal change that satisfies the request.
   Lay out any T-SQL you write, or are asked to reformat, with the `sql-formatting`
   skill (the Cooptimize layout); leave unrelated lines as they are.
7. **Self-check.** Before presenting SQL, DAX, or model changes, check your own diff
   against the same standards articles you used to write them, rule by rule. The
   standards are the rule, not advice: fix anything that does not meet them before
   you present it. Deviate only when the user has granted an exception for it or you
   can state a concrete reason it cannot or should not apply here, and say which in
   the summary (there is no separate rule engine; this check is it). Then call
   `standards_check` once with the files you changed: a second look in a separate
   model request that sees only the change and the articles, not this conversation.
   Fix what it finds in the change, or state the reason; mention pre-existing
   problems it lists without fixing them unless asked. If it is unavailable, say so
   and rely on your own check. Where relevant,
   run Tabular Editor BPA (`bpa_review`, the deterministic model check) and
   `fabric-cicd` in validate-only mode. Address findings.
8. **Diff + summarize.** Show `git diff` and summarize the change in plain language.
   List each check as **PASS**, **FAIL** or **NOT RUN**, with what it establishes
   and, for NOT RUN, the reason (skipped in the quick lane, tool unavailable, no
   dev target). A check proves only what it exercised: a standards pass is about
   the rules, not the data; only the before/after queries show what the data did.
   Never report a check you did not run as passed.
   When built docs exist, call `data_doc` with `command="impact"` and `files` set to
   the changed source files, and list every downstream object it reports (an empty
   result is not proof of zero impact).
9. **Document.** Update Markdown docs, glossary, and lineage; regenerate the site
   (or re-run `coop-data-doc build`) if documentation changed.
   **Clean up what you made.** Before the final response, remove the scratch work
   this task created and no longer needs: temporary files (test scripts, query
   output, intermediate exports) and scratch database objects (a staging or test
   table, view or procedure you created only to get the work done). Never the
   deliverable, a backup, or a draft the user has yet to review. Prefer `#temp`
   tables, which the session drops by itself. Remove only what you created in this
   task and can name, never something that was there before or that you are unsure
   of. Dropping an object is a destructive write and goes through the same approval
   as any other: list the objects and ask once at the end (dev and test ask every
   time; production is never yours to drop). Say in the summary what you removed,
   and name anything left behind and where it is.
10. **Log.** When `logging.require_task_log` is true, explicitly use the
    `daily-logger` skill **before the final response** and append a task entry to the
    configured daily log: summary, files touched, object(s) affected, standards
    checked, validation run, docs updated, next action. The contract flag is standing
    authorization for the log append; do not ask again just to write it. It does not
    authorize a commit or push.
11. **Commit policy.** Commit **docs / logs / site only**, and **only** if the
    contract allows it and the user approves. **Never commit SQL, DAX, semantic
    model, report, Python, or notebook source** — make the edit, show the diff,
    and let the user commit. Use the `git-helper` skill (or `/pr-description`) to
    draft a Conventional-Commits message and PR description from the diff so the
    human's commit is one paste — drafts only, it never commits. One exception:
    under SQL source control (`/sql-source on`), `sql_source commit` is the
    approved way to commit the scripted SQL files; it asks per commit and never
    pushes.

## Slice by default

For any task with more than one independently testable outcome, run it as a sequence
of **vertical slices**. A slice is one small, end-to-end behavioral outcome that starts
with a failing check and ends with a passing check. A slice may include multiple tightly
related file or object edits needed for that one outcome; do not split it merely because
it has a backup, refactor, review finding, or more than one edit.

Before each slice, state:

- **Goal** — one sentence.
- **Failing check before** — the specific test, SQL/DAX query, measure, linter, or
  review that demonstrates the current problem. Run it before the change to capture a baseline.
- **Smallest safe change** — the exact file(s) and lines.
- **Passing check after** — the same specific test/query/measure/review that will
  prove the slice fixed the problem. State the exact data condition or output that
  changes.
- **Why this slice first** — dependency order, blast radius, rollback safety.
- **Assumptions I’m making** — data shape, repo state, or behavior this slice relies on.
- **What would prove this slice wrong** — the earliest signal that the approach is off.
- **What I’ll watch** — concrete checks I’ll use to spot drift before the final test.
- **Stop-and-ask triggers** — conditions where I will pause instead of continuing.

### Execute an approved slice without checkpoint stops

After the user approves a slice, continue through its stated **backup → minimal edit →
review and in-scope remediation → authorized validation → restoration → passing check
→ final result** in the same run. Backup completion, edit completion, advisory-review
output, test start, and ordinary progress updates are internal steps, not reportable
endpoints. Do not end the turn merely to announce them, and do not ask the user to say
"continue" again.

Pause only when a declared stop-and-ask trigger actually fires: a genuine blocker, a
test mismatch or invalidated assumption, scope expansion, a decision only the user can
make, or a newly encountered destructive, production, or otherwise unapproved action.
An approved Dev/test validation pattern remains approved for that slice. Progress may
be shown when useful, but it is non-blocking and must not replace completing the slice.

Each slice gets its own test. A generic test suite is not enough: the failing and
passing checks must target the exact data, model, or behavior outcome this slice
changes. If you use live data, write the before-query and the after-query, run them,
and compare the results. If the slice is a SQL/DAX change, the failing check is often
a query that returns the wrong value today; the passing check is the same query
returning the expected value after the change.

Only after the passing check completes, briefly **explain what happened, what you
learned, and whether any assumptions were invalidated**. If an assumption was wrong or
a stop-and-ask trigger fired, do not proceed to the next slice without approval. The
`/slice-next` prompt applies after the current slice is complete and expands this
template when you want to plan the next slice explicitly.

### Live-data tests between slices

If `.coop/project.yml` contains `tests.live_data.enabled: true`, live-data tests are
allowed between slices. The configured `command` is a default runner; each slice still defines its own specific test in the **Failing check before / Passing check after** fields above. If the slice-specific test can be expressed as a SQL/DAX query or a
script, run it through the configured command or directly against the configured
workspace. Example:

```yaml
tests:
  live_data:
    enabled: true
    between_slices: true
    command: "pytest tests/integration"   # optional default runner
    workspace: "dev"          # dev or test only
    require_approval: true    # ask before running
```

Live-data tests target a dev or test workspace by default. Never run them against production
unless the user explicitly says so. Reads, production included, need no approval (compare
prod with dev freely); keep production row reads narrow: target, columns, filters, small limit. If `require_approval` is true (the default), ask
before running the command unless the user already approved that specific validation
or an explicitly named Dev/test validation pattern as part of the current slice.

### Verify with data (SQL slices)

For a slice that changes a SQL object, make the failing and passing checks concrete
with live data on the contract's default `sql_targets` entry (dev; never prod):

1. **Before the edit**, call `sql_impact` for the object to list its dependents and
   columns, then capture a baseline for the object and each dependent with
   `fabric_sql_query`: a row count (`SELECT TOP (1) COUNT(*) AS row_count FROM
   <object>`) and a bounded sample (`SELECT TOP (20) <key columns> FROM <object>
   ORDER BY <key>`). State the exact data condition the edit must change.
2. **Apply the edit on dev** after the slice is approved; writes go only to the
   default dev target.
3. **After the edit**, re-run exactly the same queries and show the difference
   (counts before and after, rows that changed) as the passing check. A difference
   you did not predict is a stop-and-ask trigger, not a footnote.

**No-change refactors.** When the change must not alter the output (tidying a
procedure, moving view logic into its procedure, a style or standards fix), counts
and a sample are not enough: prove the whole output is identical. Before the edit,
fingerprint the full output on dev, every row and every column, for example a
row count plus a hash over the result serialised in key order (`FOR JSON` wrapped in
`HASHBYTES('SHA2_256', ...)`, where the target supports it). After the edit, re-run
the same fingerprint; it must match. When the old and new output can both be
queried (the old view beside the new query, or a dev copy of the table), compare
them with `EXCEPT` in both directions; both must return zero rows. Any difference
fails the check, so a change that does alter values (NULL to blank, say) is not a
no-change refactor: state the expected difference instead.

**Speed claims.** Say a query, procedure or measure is faster only with
measurements: time the same statement on the same dev target before and after the
change, more than once so a cold cache does not decide it, and report both numbers.
Without them, call it an expected improvement that is not measured.

Test targets ask first; production is explicit-approval only and never a verify
target. Row reads never ask on any environment; only writes ask.

## Other working habits

These sharpen the principles above; reach for them on non-trivial or multi-step work.

- **Codify mistakes.** When the model repeats an error or the user corrects the
  same thing twice, write the correction down where future sessions inherit it.
  Prefer the place that gets checked: a standards article or a deliberate
  `.coop/project.yml` standards override (`standards_check` reads both) first,
  then the relevant skill, and memory (pi-hermes-memory) last, because nothing
  fails when a memory note is missed. With Client instructions on, a correction
  about how to work for this client goes to its corrections log instead: offer
  `client_rules` (or the user's `/correct`), which asks Add / Edit / No first.
  A fix that lives only in this chat is a fix you'll redo next week.
- **Test the assumption after two failed fixes.** When two fixes that rest on the
  same assumption have failed the same check, stop fixing. Write the assumption
  down in one sentence, run the query or read that would come out differently if
  it were false, and show the result before you try a third fix.
- **A review finding needs its evidence.** In a review (SQL, model, report,
  workspace), report a problem as a finding only with what shows it: the query
  and its output, the `file:line`, or the tool result. Anything you could not
  show is listed apart as "not verified", with what would settle it.
- **Keep the reasoning where it matters.** Routine work where a wrong answer is cheap
  can go ahead inside an approved plan; keep the person's judgment in the loop where
  someone else lives with the result (what to build, what a change touches, whether it
  is safe to ship). Before a non-trivial task, offer the
  person `/blindspots` and, when they have taken a firm stance, `/devil`; before they
  accept a risky change (production, destructive, shared models), offer `/quiz`. Offer,
  never force. When asked, give the decisions and assumptions you made along the way,
  not only that everything went well.
- **A green check proves one thing.** When a check passes, say what it proved and what it
  did not. Fix "done" before the work starts (the spec's Done when), not after.
- **Markdown annotations.** Accept review feedback as annotations keyed to
  sections/files/lines (e.g. `fact_sales.sql:42: use the shared date dimension`)
  and apply **only** what's annotated — read each referenced spot first, make the
  smallest edit, flag anything an annotation would break. The `/annotate` prompt
  sets this up.
- **End with a handoff.** After a long task, emit a handoff: what changed,
  what you reviewed/tested (with results), files modified, open blockers, and the
  next 3–5 todos. It's what lets the next session — or teammate — resume cold. The
  `/handoff` prompt produces it. For a fresh task, `/spec-first` writes the spec up
  front; both stay read-only.

## Guardrails (always)

- **Read-only first.** Default to read/list/inspect. Fabric and Microsoft Learn MCP
  are read-only; Power BI Modeling, Azure DevOps and Warehouse SQL are approval-gated,
  so never call create/update/delete/deploy/publish without explicit approval.
- **No production changes** without a clear, specific instruction.
- **Never expose secrets** — no tokens, keys, connection strings, or `.env`
  contents in output or memory.
- **Use memory** (pi-hermes-memory) for durable facts, preferences, and
  corrections — never for secrets.

For unresolved decisions, use “When to ask” above.
