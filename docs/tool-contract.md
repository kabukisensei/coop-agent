# Cooptimize Agent — Tool Contracts

The exact, machine-readable contracts `coop` and the native tools rely on. These
are stable interfaces — `bin/coop.ps1`, `extensions/coop-tools/index.ts`, and
`.coop/project.yml` all assume them. Do **not** invent flags beyond what is
listed here.

---

## SQL / DAX standards — applied while writing, no review CLI

There is no `coop sql-review`, `coop dax-review` or `coop review` command and no
`sql_review` / `dax_review` native tool (retired in ST1; the `coop-sql-review` and
`coop-dax-review` repos are archived). Standards reach the agent as **content, not
a tool call**: at launch `lib/standards.mjs` resolves the active
`cooptimize/coop-standards` wiki articles (see
[Revision 9 standards resolution](#revision-9-standards-resolution)), and the
`coop-tools` `before_agent_start` hook feeds the relevant articles into every SQL,
DAX and semantic-model task. Before presenting such a change the agent
**self-checks** its own diff against the same articles and names any rule it could
not meet, then calls [`standards_check`](#standards_check-fresh-context-check) for a
second look that does not share the writer's context. The deterministic checks that
remain are `bpa_review` (Tabular Editor BPA, semantic models) and `fabric-cicd`
validate.

---

## `coop data-doc`

Documents the SQL + Power BI estate and builds lineage.

**CLI contract:** `coop-data-doc <build|scan|check|lineage|init|setup|update|upgrade>`
plus the non-interactive agent/CI helpers `folders`, `set-folders`, `show-config`,
`config-set`, `resolve`, and `resolve-apply`.

- `scan` → writes the lineage graph **`graph.json`** (read-only over source).
- `build` → also writes **`manifest.json`** + Markdown docs + the searchable
  portal/site.
- `check` → CI staleness gate.
- `lineage <object> [--depth N]` → prints ONE object's upstream/downstream +
  relationships as **JSON**, read from the already-built `graph.json` (default
  `--depth 1`). Ambiguous names print the candidate list instead of guessing;
  no built graph → a one-line error pointing at `build`.
- `setup` → **interactive wizard**: prompts for each value, prefilled from any
  existing config, then validates and saves. Ctrl-C before the end writes nothing.
- `init` → writes a starter config to edit by hand (`--force` to overwrite).
- The agent/CI helpers (`folders`, `set-folders`, `show-config`, `config-set`,
  `resolve`, `resolve-apply`) read/patch config or list ambiguous links as JSON
  with **no prompts**, so a session can drive setup non-interactively. When run
  with no terminal (e.g. under the agent), `scan`/`build` **degrade to
  non-interactive** — building everything that resolves automatically and pointing
  the user at a terminal to map the rest — instead of crashing on the missing
  console.

**First-run setup.** `coop-data-doc` reads its own config file,
**`coop-data-doc.yml`** — which is **separate** from coop's `.coop/project.yml`. It
points the tool at the repos to crawl and the doc output. Two ways to create it:

- **In the agent (recommended):** run **`/setup-docs`**, or choose *Document my
  data* from `/start`. `extensions/coop-tools` bridges the full native
  questionnaire over strict JSONL; prompt definitions remain solely in
  `coop-data-doc`. Setup is never launched automatically. Older tool versions stop
  with upgrade guidance.
- **In a shell (the same wizard):**

```
coop data-doc setup     # full interactive wizard (layers, branding, mappings, globs)
coop data-doc init      # or: write a starter coop-data-doc.yml to edit by hand
```

Until a config exists, doc-building commands flow through and the tool reports
`No coop-data-doc.yml found in this folder or any parent` (or `Config file not
found: <path>` when `--config` / `COOP_DATA_DOC_CONFIG` names a missing file) —
and the native `data_doc` tool appends a `/setup-docs` hint when it sees either.

**How `coop` invokes it** (`bin/coop.ps1` → `Invoke-DataDoc`):

- Args are **passed through verbatim** — including the interactive `setup` wizard and
  `init` (coop preserves the terminal, so the prompts work). `coop data-doc` with no
  args defaults to **`build`**.
- After a successful `build`, `update` or `scan`, it asks `coop-data-doc
  show-config` (passing any `--config`) which config the tool used, then
  summarizes `graph.json` in that config's `output.dir`, resolved against the
  config's folder. This follows the tool's own discovery (`--config`, then
  `COOP_DATA_DOC_CONFIG`, then this folder or a parent), so a build from a
  subfolder or with a custom output dir reports the graph it wrote. Other
  subcommands and failed runs print no summary. The summary counts nodes
  (`nodes`/`objects`/`entities`), edges (`edges`/`links`/`lineage`), and docs
  (`documents`/`docs`/`pages`).

**Example:**

```
$ coop data-doc scan
coop-data-doc scan
… (tool output) …
✓ Machine-readable output: C:\work\estate\data-docs\graph.json
  214 nodes, 538 edges
```

`manifest.json` / `graph.json` are committable documentation artifacts; source
is never touched. (`tools.coop_data_doc.machine_outputs` in `.coop/project.yml`
lists `["graph.json", "manifest.json"]`.)

---

## Native LLM tools (`extensions/coop-tools`)

Registered with Pi so the model can call them directly. All advisory /
read-only. Pi sends the model a tool's `content` text only; `details` reach the UI
and the session log, never the model. So each tool renders what the model needs
(lineage names, impacted objects, catalog items, query rows, BPA findings) into
`content`, capped at 12,000 characters with a closing line that says how many
lines were left out and how to narrow the call, and keeps the full structured data
in `details`.

### Revision 9 standards resolution

Applicable SQL, DAX, and semantic-model prompts automatically run the task-time
sequence `identify domain → resolve authority → retrieve relevant sections → do
the work → validate against the same authority`. The hidden `before_agent_start`
context is bounded by relevant headings; a complete authority document is used
only when the task explicitly needs it. Unrelated prompts receive no standards
content. `/standards-status` reports the effective standard for each domain and
the independent states/revisions of formal standards, the Incremental BI
`approved_pattern`, and governed TeamAI `team_knowledge`.

Resolution precedence is project/client override, verified canonical checkout,
verified stale last-known-good, the bundled copy, then truthful
unavailable/auth-required. The resolution states are `canonical`,
`project_override`, `stale_last_known_good`, `bundled`, `auth_required` and
`unavailable`. The bundled copy is `config/standards-bundle/`: the wiki's active
articles at their wiki paths plus `bundle.json` (repository, branch, revision,
capture time, every article's sha256), written from a verified clone by
`node lib/standards-cli.mjs bundle-update <clone>` before each release and
checked by `bundle-check`. It is used only when it names the registry's own
repository and branch and every listed article is present unchanged; a domain
resolved from it carries `state=bundled`, `degraded: true` and the capture date,
the agent is told the wiki was unreachable, and `coop doctor` warns. Its
snapshot hash equals the canonical one for the same article bytes. Existing relative `standards.sql` and `standards.dax`
paths in v0.23.1 project contracts remain project-local overrides without rewriting
the contract. Project-controlled paths must resolve to regular files whose real
paths stay inside the project root; traversal, absolute POSIX/Windows paths, and
escaping symlinks are ignored in favor of the next verified authority.
`semantic_model`, `dax`, and `documentation` resolve separately; Incremental BI
is retrieved only for relevant semantic-model tasks and never becomes mandatory
authority.

At task start, resolved bytes are copied once into a read-only, content-addressed
**domain snapshot**: one file per domain, the concatenation of that domain's
articles (path order, front matter stripped) under a header that says it is not the
standard. Its SHA-256 is the domain's resolution identity (task pins, provenance);
the original authority path remains in `source_path`. The snapshot path, realpath
and hash are rechecked when it is read, and a mismatch fails closed. The agent
receives the articles themselves, not the snapshot, and its self-check binds to the
same resolution, so what it wrote against and what it checks against cannot drift
mid-task.

The canonical remote is the private `https://github.com/cooptimize/coop-standards.git`
repository. Only its configured authoritative/default `main` branch is consumed. Coop
reads it as the Obsidian wiki it is: each Markdown article with front matter and
`status: active` is a standard, mapped to a Coop domain by its `domain`/`artifact` fields
(`sql`; `powerbi` → `dax` for `dax_expression`/`measure`, else `semantic_model`; any other
domain keeps its name). `standards.yml`, `standards/*.md`, `scripts/`, and `deprecation/`
are never read. Tasks receive the relevant articles whole, each with path, SHA-256 and
revision; the domain snapshot above is built in Coop's snapshot storage from the same
articles.
Coop performs a bounded, noninteractive, fail-soft refresh at launch and before applicable
work when the last successful check is at least 15 minutes old; `coop sync` forces a
check. A verified change stages and durably validates one complete immutable generation,
then atomically switches the single active pointer and rebuilds its retrieval index.
Invalid, partial, offline, authentication-failed, or lock-timeout refreshes preserve the
prior verified generation as degraded/stale last-known-good. Refreshes use one
cross-process lock, but Monday P0 never guesses that an old or malformed lock is safe
to recover: it does not steal, rename, or delete uncertain locks. A crash-abandoned lock
requires later/manual cleanup. Canonical generations are not pruned
and readers use no leases; bounded cleanup and disk-growth management are deferred beta
limitations. Each task uses immutable content-addressed snapshots, so a task retains one
path, commit and SHA-256 even if a later refresh lands during it. Doctor and Support
report source, branch, successful check/sync times, commit, SHA-256, freshness and
degraded state per domain truthfully.

### `standards_check` (fresh-context check)

A read-only second look at a change coop wrote (master plan SC1). The self-check runs
in the conversation that wrote the change; `standards_check` sends **one separate
model request** that carries only the change and the standards articles, never the
conversation. Helpers: `lib/standards-check.mjs`; wiring: `createStandardsCheck` in
`extensions/coop-tools`.

- **Parameter:** `files` (required), the SQL, DAX or semantic-model files changed or
  drafted.
- **The change:** for a file tracked in git, `git diff HEAD` (staged and unstaged);
  for a new file or one outside git (a draft in the drafts folder), the whole file
  with line numbers. A file with no change against the last commit is skipped and
  named. The change is capped at 60,000 characters and the result says when it was cut.
- **The standards:** the same resolution as writing (`buildStandardsContext`, with no
  network refresh), steered by the file types and the added lines.
- **The request:** the session's model and sign-in, a fresh routing id, no cache
  write, the session's thinking level; the configured `sse` transport on Codex. A
  small diff of tracked files (20 added plus removed lines or fewer) is read at
  `low` effort when the session is at `medium` or above (master plan QL1); a new
  file, a file outside git or a cut change keeps the session's level. Every change
  is still checked: the standards cover comments and layout too. `details.effort`
  and `details.changedLines` say what ran.
- **Findings:** each has `file`, `line`, `article`, `rule`, `problem`, `fix` and
  `introduced`. A finding with no line, a file outside the change, or an article the
  check was not given is **dropped** and counted, so an invented rule never reaches
  the writer. `introduced: false` marks a problem that was already there; the text
  lists those separately as pre-existing.
- **Text:** the count first (`standards_check: 1 problem(s) in the change, 2
  pre-existing (...)`), one line per finding. A change with no problem of its own
  starts `standards_check: no standards problems found in the change`, with the
  pre-existing count after it when the file has older ones. The text lists at most
  five pre-existing problems and counts the rest; `details.findings` has them all.
- **One pass, not a proof:** the dev VM check of 2026-11-11 flagged the same new line
  in one run and not in another. A clean result means the checker found nothing, not
  that nothing is there; the writer's own rule-by-rule self-check still applies.
- **`details.state`:** `ok`, `no_files`, `nothing_to_check`, or `unavailable` (no
  model or sign-in, no article applies, the request failed, the answer was not JSON).
  Unavailable never blocks: the text tells the agent to rely on its own self-check
  and say the fresh check did not run.

It is advisory, edits nothing and costs one extra model request per call. The code
it sends goes to the same model provider the session already uses.

### `bpa_review` (Tabular Editor)

| Param | Type | Notes |
|-------|------|-------|
| `paths` | `string[]` (optional) | Semantic models to check. When omitted, uses `power_bi.semantic_models[].path` from the project contract. |
| `min_severity` | `"error" \| "warning" \| "info"` (optional) | Ignored by TE CLI but preserved for API compatibility. |
| `strict` | `boolean` (optional, default false) | Reserved for API compatibility; native BPA findings remain advisory. |

Native tool invocation in `extensions/coop-tools/index.ts`:
`te bpa run --model <model> --output-format json --non-interactive`.
Enable `tools.tabular_editor_cli` and set its `executable_path` to the installed
cross-platform `te` CLI. An omitted, empty, or YAML-null `bpa_rules_path` uses TE's
built-in rules (and any model-embedded rules, following TE's defaults). A configured
path adds `--rules <absolute path>`. No fix or save flags are passed.

JSON violations become structured findings with rule IDs, object names, model paths,
and severity counts. Both TE JSON shapes are read: the 0.7.x `findings` envelope
(`code` is the rule ID; `ruleName` and `message` the message; `objectPath`,
`objectType`, `category` and `fixable` are kept on the finding; its `summary`
counts must match the findings) and the earlier `results` envelope. Exit 1 with findings is advisory; invalid output, execution
failures, or rule evaluation errors are reported as incomplete/failed analysis.
The text lists every finding as `- [severity] rule: message (object)`, errors
first. Raw stdout/stderr and the invoked arguments remain in `details`. Missing TE
configuration returns a setup hint. Legacy `TabularEditor.exe` keeps its
`<model> -A <rules> -V` invocation and requires an explicit rule file.

### `data_doc`

| Param | Type | Notes |
|-------|------|-------|
| `command` | `"scan" \| "build" \| "check" \| "lineage" \| "impact"` (optional) | Defaults to **`scan`** (read-only). `build` writes docs/portal; `lineage` looks up one object; `impact` lists what changed files feed. |
| `object` | `string` (optional) | **Required when `command === "lineage"`** — the object to look up (e.g. `dbo.fact_sales`, or a table/measure name). Ambiguous names return candidates. |
| `depth` | `number` (optional) | For `lineage` only: hops up/downstream to include (default 1). |
| `files` | `string[]` (optional) | For `impact`: the changed source files, relative to the session folder, absolute, or relative to a documented repo root. |
| `against` | `string` (optional) | For `impact`: a git ref (e.g. `main`) whose committed `graph.json` is the baseline. |

For `scan` / `build` / `check`, invocation is `coop-data-doc <command>` via
`pi.exec`. Result `content` notes the artifacts: always `graph.json`, plus
`manifest.json + Markdown docs + portal` when `command === "build"`, followed by the
last 25 lines of stdout. `details` → `{ tool: "coop-data-doc", command, exitCode, stderr }`.
When stdout/stderr matches `Config file not found` / `No coop-data-doc.yml`, the result
appends a hint to run `/setup-docs` (or `coop data-doc setup`) — noting the docs are
optional and you can still work without them.

For `command === "lineage"`, invocation is `coop-data-doc lineage <object> [--depth N]`.
It reads the **already-built** `graph.json` (it does not re-parse the repos), so the
agent can ground a change in an object's immediate lineage. Result `content`
opens with the counts (`N upstream, M downstream, K relationship(s)`) and the
evidence state, then the object's doc page and one line per upstream object,
downstream object and relationship (`- name (type)`). The full slice is in
`details.lineage` → the parsed JSON `{ object, schema, layer, source_file, upstream[],
downstream[], relationships[], evidence }` (each up/downstream entry carries `id`,
`name`, `type`, and `doc`, the per-object Markdown path). With coop-data-doc 1.3.2+
the slice also carries `loaded_by[]` (the Power BI tables whose partition names the
object: `{ table, source, linked }`), rendered as a "Loaded by" list; a hit with
`linked: false` is connected by name only (the SQL object is not documented or
not resolved). A view the docs do not hold at all but a model loads
(`{ object: null, undocumented_source: true, loaded_by[], downstream[] }`) is
reported as "not a documented object, but N Power BI table(s) load it by name"
instead of a failure, so the SQL side can stay outside the docs. When the contract
declares `power_bi.table_mapping` (below), every slice about a SQL object ends with
one "Declared mapping" line: `holds` when a loading table is one the rule or an
override predicts, else `does not match`, naming the table the rule expected and
none documented, the table that loads it outside the rule, or the missing prefix,
so an empty "Loaded by" is never read as "no Power BI dependents". An ambiguous `object`
lists the candidates (`{ query, ambiguous: true, matches[], loaded_by[] }` in details; re-call
with a specific name); when there's
no built graph, `content` says so and points at `build` / `/setup-docs` — you can
still proceed without it. `object` is required: a blank one returns a usage note, not
an error.

For `command === "impact"`, invocation is `coop-data-doc impact --format=json
--evidence` plus a baseline and the changed files (each `--files=<path>`, given
both as passed and relative to every documented repo root it sits in, since the
graph records source files relative to their repo root):

- With `files` and no `against`, the baseline is the **current built graph**
  (`--baseline=<output dir>/graph.json`, found the same way as the session-start
  note). The objects those files define seed the traversal, and their downstream
  comes from the graph as built, so no rebuild or committed docs are needed. A
  file the graph does not know (a new object, or a stale graph) matches nothing.
- With `against` (a git ref name), the baseline is that ref's committed
  `graph.json` (`--git=<ref>`): after `build`, every added, changed or removed
  object seeds the traversal, or only the given `files` when set.

`content` lists each changed object and every downstream object it feeds, with the
evidence state; an empty result says no documented object matched and never
claims zero impact. `details` → `{ tool, command, files, against, args, exitCode,
impact, stderr }`. The skills `coop-workflow` (step 8) and `git-helper` (the PR
description's **Lineage impact**) call it before a change is presented.

> The model can call `scan` / `build` / `check` / `lineage` / `impact`. Interactive setup is
> user-driven through **`/setup-docs`** or the `/start` menu (the full native
> wizard over JSONL), or through the same wizard in a shell with `coop data-doc setup`.

> Note: the native `data_doc` tool defaults to **`scan`** (read-only first per
> the workflow), whereas the `coop data-doc` subcommand defaults to **`build`**.

**Auto-detection (lineage grounding).** When docs already exist, one hook makes
coop consult lineage without the user asking:

- `before_agent_start` — once per folder, when **built** docs exist (the config
  coop-data-doc itself would select, then its output dir has `graph.json`), it injects an
  agent-visible, **`display: false`** note (`customType: "coop-lineage"`) telling
  coop to look up an object's up/downstream via `data_doc (command="lineage")`
  before touching it. **Silent when no built docs exist**: the built docs are an aid, not a gate; the one gate is the live catalog (master plan SQ8): before a SQL object is edited, `sql_impact` must have been asked when a live dev/test target can answer
  ("Session lineage context" below).

The same hook also grounds **simple Fabric reads**: once per contract, when the
nearest `.coop/project.yml` pins a Warehouse/Lakehouse target
(`fabric.default_workspace_id` + `fabric.default_sql_endpoint`), it injects an
agent-visible, `display: false` note (`customType: "coop-fabric-target"`) carrying
the workspace and item ids and telling coop to call `fabric-sqlendpoint` with them
directly for a one-row query, listing, or connection check — no team-knowledge,
memory, skill, or catalog detour. The guardrails are unchanged: a plain read
never asks, a Warehouse SQL write does. Silent when the contract has no usable target.

There is deliberately no data-doc `session_start` hook: missing or unbuilt docs
stay silent, and users opt into setup later with `/setup-docs`, `/start`, or
`coop data-doc setup`.

### `sql_impact` (live impact tracing)

Read-only live impact tracing for one SQL object (master plan section 8 item 4,
row SQ4), implemented by `lib/sql_impact.py` over the same connection path as
`fabric_sql_query` (`open_connection` in `lib/sql_query.py`: the contract's ready
dev or test `sql_targets` default, or the managed Fabric target when the contract
has no `sql_targets`; same identity pinning, driver, encryption and timeouts). The
tool accepts exactly one field, `object` (`schema.name` or `name`, `dbo` assumed,
brackets allowed). An unbracketed part is a regular identifier (letters, including
non-ASCII, digits and `_@#$`; a space still needs brackets). Inside brackets any
character is allowed, with `]` written as `]]`, up to 128 characters. A three-part
name is still refused. It runs three fixed, parameterized catalog queries with the
name bound through `OBJECT_ID(?)`, never spliced in:

| Section | Query | Notes |
| --- | --- | --- |
| `downstream` | `sys.dm_sql_referencing_entities(?, 'OBJECT')` joined to `sys.objects` | who references the object, resolved at call time; where the target rejects that function (Fabric Warehouse), the `sys.sql_expression_dependencies` rows whose `referenced_id` is the object. Each dependent then carries `columns`, the object's columns it reads, from one bound `sys.dm_sql_referenced_entities(?, 'OBJECT')` query per dependent filtered to `referenced_minor_name` (SQ8; the first 50 dependents, the section's `column_references` says `ok`, `partial`, `unavailable` or `none`). A dependent that does not bind carries `columns` set to `not readable`; the others keep the columns already collected. `unavailable` means the DMV itself is missing (the error names `sys.dm_sql_referenced_entities`), not that one dependent failed. A stale dependent whose own referenced object is missing (SQL Server Msg 208) is `not readable` on its own, including when it sorts first |
| `upstream` | `sys.sql_expression_dependencies` for the object's referenced entities, joined to `sys.objects` | each item carries `resolved`; an unresolved or ambiguous one (dropped, cross-database) adds `mentioned_in_definition` from a `sys.sql_modules` `LIKE` check |
| `columns` | `INFORMATION_SCHEMA.COLUMNS` | name, type, nullability, position, so a before/after comparison knows what to count |

Each section is `{"state": "ok", "items": [...], "count", "truncated"}` or
`{"state": "unavailable", "reason": ...}` when that catalog view is missing on the
target (Synapse serverless never exposes `sys.dm_sql_referencing_entities`, so its
`downstream` section says so without asking the server), so an empty list never
means "could not look". A successful `downstream` section also carries `coverage`
(this database only, dependents whose definitions this principal can read), because
`sys.dm_sql_referencing_entities` returns partial results when `VIEW DEFINITION` is
missing on some referencing objects and never sees dynamic SQL or other databases:
an empty list means "none visible", and the tool's text says so instead of "no
dependents". Dependencies are capped at 500 per section and columns at 1000. The result also carries the executor's `target`
summary and the resolved `object` (schema, name, type); `object_not_found`,
`object_invalid` and `input_invalid` are the tool's own states, every other state is
the executor's. Driver error text, hosts and tokens never appear.

Both native SQL tools run against the contract the session started with: the
extension notes the text of `.coop/project.yml` at `session_start` (or on the first
native SQL call) and compares the file on every call. A contract edited mid-session,
by hand or by `/setup-project`, gets `contract_changed` and connects nowhere until
`/new` or a restart re-reads it, so the executor can never connect to a target the
guardrails' trusted snapshot did not authorize.

Governance (`extensions/coop-guardrails`): `sql_impact` is a metadata read, so it
runs without a prompt on every environment, including production or an
unresolved target. A call carrying any field beyond `object` is blocked. The
audit records a fixed label and the environment, never the object name. The tool's
text output adds a `data_doc` lineage hint when built docs exist in the folder, and
the `coop-workflow` skill calls `sql_impact` before
any live SQL edit. The text lists every item in each section (`- schema.name (type)`,
unresolved references flagged, dependents with `uses <columns>` or `columns not readable` when that dependent's column query failed; columns as
`- name type NULL|NOT NULL`). With a declared `power_bi.table_mapping`, an
empty downstream list also says which semantic-model table the mapping expects
to load the object, and that the catalog cannot see Power BI, so `data_doc
lineage` confirms it.

### Session lineage context (`lib/lineage-context.mjs`, `/impact`)

Master plan row SQ8: coop holds the downstream of every SQL object it is about to
change, filled once per object from the cheapest fresh source, and never re-runs a
lookup it already holds. The store is one JSON file per Pi process under the agent
dir (`lineage-context/<pid>.json`, keyed by lower-cased `schema.name`), because
`coop-tools` fills it and `coop-guardrails` reads it; `session_start` and
`session_shutdown` clear it, and files of Pi processes that are gone are pruned.

| Step | Where | What happens |
| --- | --- | --- |
| before an `edit` or `write` of a `.sql` file | `coop-tools` `tool_call` hook (it loads before the guardrails, so it runs first) | the object comes from the file's `CREATE` statement, else the snapshot layout `<schema>/<name>.sql`, else `dbo.<stem>`; the committed catalog snapshot (SQ9) is scanned for the object's columns and every definition that names it, with the columns each one mentions; when built lineage docs exist, `coop-data-doc lineage` adds the docs' downstream and the Power BI tables that load it. A source already recorded for the object is not asked again |
| the same call | `coop-guardrails` `tool_call` hook | `editGateDecision`: the edit goes through when any source holds the object, when every source that exists was tried, or when the file defines no object coop can name (a script); it is blocked, with a reason naming `sql_impact` for the object, when a live target (the contract's `sql_targets`, or a managed dev/test Fabric entry) could still answer and was never asked, including when the snapshot's answer is older than `catalog.max_age_days`. Audit kind `lineage-gate`, label the path, detail `lineage-not-held`; `read` is never gated |
| `sql_impact` and `data_doc lineage` results | `coop-tools` `tool_result` hook | recorded for the object as the `live` and `docs` sources (any `sql_impact` answer counts as asked, so an unreachable target is a miss the gate accepts, never a lookup owed forever) |
| the edit's result | `coop-tools` `tool_result` hook | one line appended: `Downstream of <object>: <dependent> (<kind>, uses <columns>); …` with the follow-on rule (a renamed or removed column breaks each one that uses it; an added column reaches them only when each is updated) and `/impact shows the detail`; with nothing found, the line says which sources were checked and that an empty result is not proof of zero impact |
| `/impact [schema.name]` | registered command, no model turn, no budget cost | the detail for one object (sources, columns, each dependent with the columns it uses) or the summary line of every object held; `/explain impact` points here |

A source's state per object is `hit`, `miss`, `stale` (the snapshot answered but is
older than the contract's age, so a live lookup is still owed) or `absent` (the
source does not exist here, or was never asked). The gate is the enforcement; the
`coop-workflow` skill's step 3 describes the same order as guidance.

### Declared layout and table mapping (`fabric.layout`, `power_bi.table_mapping`)

Master plan C2 (demo of 2026-10-05: "I don't want the tool to assume anything").
The contract states the two things coop used to assume; `lib/project-contract.mjs`
reads and writes both, and `/setup-project`, the window's Project form and
`coop init` ask for them with the Fabric and Power BI questions (`fabric.layout` under
Fabric, `power_bi.table_mapping` under Power BI; the two are separate Yes/No answers,
so a Power BI-only client gets no empty `fabric:` block).

| Key | Values | Meaning |
| --- | --- | --- |
| `fabric.layout` | `warehouse`, `lakehouse`, `sql_database`, `mixed`, or blank | The Fabric item kinds that hold the client's SQL. Proposed from `fabric.default_sql_endpoint.item_type`, then the dev `sql_targets` kind. Informational today: nothing is blocked by it. |
| `power_bi.table_mapping.rule` | `same_name` (default) or `prefix` | `same_name`: a model table is named like the SQL object it loads (`dbo.vSales` or `vSales` loads `dbo.vSales`), the rule the "Loaded by" lineage uses. `prefix`: table `<name>` loads `default_schema.<view_prefix><name>`. |
| `power_bi.table_mapping.default_schema` | one SQL identifier (default `dbo`) | The schema assumed for a model table named without one. |
| `power_bi.table_mapping.view_prefix` | letters, digits, `_` (blank unless `rule: prefix`) | The prefix the model table names drop. |
| `power_bi.table_mapping.overrides` | mapping, model table name to `schema.object` | Hand-edited exceptions; they win over the rule and are never rewritten by the wizard or the form (the form shows them read-only). |

`tableMappingFromContract(text)` returns `{ declared, rule, defaultSchema,
viewPrefix, overrides, layout }`; `declared` is false without the block, and an
undeclared mapping is checked against nothing (older contracts keep today's
behavior until `/setup-project` runs once). `expectedModelTables(mapping, schema,
name)` and `expectedSqlObject(mapping, table)` are the two directions of the rule;
`mappingCheckLines` (lineage) and `mappingExpectationLine` (sql_impact) render the
texts above. The wizard writes `view_prefix: ''` for a `same_name` rule and never
touches `overrides` once it holds entries.

### Live dev docs (`lib/live_docs.py`)

Lineage docs for a client whose SQL is not in a repository. `coop-data-doc`
(1.6 or later) reads the dev database's catalog into a local folder with its own
`snapshot` command and builds from those files; coop decides which databases,
under which identity, and how old a snapshot may get. Not an agent tool: only
`/setup-docs`, the session start and the Daily lineage refresh call the helper, so no guardrail rule applies
and no prompt is asked (the read is dev only, catalog views only, read-only intent).

| Command | What it does |
| --- | --- |
| `setup` | Every dev target of the contract (`sql_targets.dev` and each `sql_targets.named.<set>.dev`) becomes a `live_sources` entry (`dev`, `dev_<set>`) with `environment: dev`, pointing at the repo `sql` or `sql_<set>` under `live/`. The host is resolved exactly as a read (`lib/sql_query.py` `resolve_target` and `resolve_connection`) and written through `coop-data-doc config-set`; coop never writes `coop-data-doc.yml` itself. A target that does not resolve as dev is `target_not_dev`. Once the config is written it writes `live/.gitignore` (below), so a setup that fails leaves no `live/` behind; the answer carries `live_ignore`. |
| `refresh` | For each `live_sources` entry that is one of those dev targets (same host, same database), runs `coop-data-doc snapshot <name> --json` with the tenant-pinned token in the child's `COOP_DATA_DOC_ACCESS_TOKEN`. An entry the contract does not name is `not_a_dev_target` and gets no token. With `max_age_days`, a younger snapshot is skipped before anything is resolved or minted. With `mint: true` (the Daily lineage refresh, below) and no launch token, it mints the launch identity itself once everything else was checked. Just before the first snapshot under `live/` runs it writes `live/.gitignore` (below), so a refresh that reads nothing writes nothing, and the answer carries `live_ignore`. | Before each snapshot the helper hashes the object files the previous manifest names and, after it, reports the objects added, changed and removed since that read (`since`, `changes`, by `schema.name (type)`) and puts the same as a dated section at the top of `live/dev-changes.md` (`changes_file`); a first read has nothing to compare with and gets neither. |
| `status` | The age of each source's snapshot from its `.coop-data-doc-snapshot.json`; reads files only. |
| `build` | The Daily lineage refresh's rebuild (`scripts/docs-refresh.ps1`): writes `live/.gitignore` (below) when the folder exists and the file is missing, runs `coop-data-doc build --non-interactive` in the config's folder (no other command; an optional `timeout_seconds` caps it, `tool_timeout`) and answers `files_changed`, the files in the config's `output.dir` and `site_dir` whose content changed (a hash before and after). `build_failed` when the build exits non-zero. |

`live/.gitignore` (one line, `*`) is written by one function (`ensure_live_ignore`)
at `setup`, `refresh` and `build`, so the dev definitions are ignored before the
first snapshot lands and never reach `git add -A`, a commit or a sync: only when the
file is missing (create-new, LF; an existing one is never overwritten), only once
the work that needs `live/` is certain to run (`setup` after the config is written,
`refresh` just before the first snapshot under `live/`, at any depth below it, so a
run that fails or reads nothing leaves no folder behind), only in the `live/` folder
beside `coop-data-doc.yml`, the folder `setup` puts the snapshot repos under (a
snapshot repo someone moved elsewhere by hand gets none), and never through a
`live/` that is a link or junction or over a `.gitignore` that is a link or a folder
(on Windows the reparse tag decides: a symbolic link or a junction is a link, a
OneDrive or other Cloud Files folder is the folder itself). `live_ignore` in the
answer is `written`, `present` or `not_written` (the folder or file could not be
created, or is a link); `not_written` stops nothing, and `/setup-docs`, `/setup-docs
refresh` and the session-start refresh say it in one warning line.

`setup` and `refresh` never resolve or mint for a dev entry that names production (`dev_is_prod`): the same server and database, workspace and item, or Lakehouse `sql_endpoint_id` as any `prod` entry (`sql_targets.prod` or a named set's), or, when the dev entry's own set has no real production entry (a `TODO` template names nothing), a server, database or set name that reads as production (`prod`, `production`, `prd`, `live`, as `lib/sqlsc.mjs` checks) or equals `fabric.environment_names.prod`. `setup` stops with `dev_is_prod`; `refresh` skips that target (a source on it is `not_a_dev_target`) and answers `dev_is_prod` when it was the only one.

`/setup-docs` offers "The live dev database" when the contract has a dev SQL
target: `setup`, then `refresh`, then the usual wizard (for Power BI and the
output folder) and a build. `coop-data-doc.yml` is the committed, shared setting;
`live/` gets its `.gitignore` at setup (once the config is written), before the first read, so definitions are
never committed (coop may build its own local copy from the dev read, but it is
never committed or synced to Fabric). At session start,
when the config in the session folder has `live_sources`, coop runs `refresh` with
`max_age_days: 7` in the background and rebuilds the docs when a snapshot was
taken, so each teammate's docs are at most a week behind dev. After the rebuild
coop says what changed in dev since the previous read (one clause per source,
at most five names per group) and names `live/dev-changes.md` for the full list:
the weekly "what changed in dev" summary. A failure is one
notice and never blocks the session. `/setup-docs live` skips the question and
takes the live choice; `/setup-docs refresh` runs `refresh` with no age limit and
rebuilds. The window's Docs pane shows when dev was last read (the oldest
`taken_at` of the config's `live_sources`, each from the manifest in its own repo
folder and only when that manifest names the server and database the config names
now; "dev not read yet" until every configured source has such a read) and sends
those two commands to the tab's session
("Use the live dev database", "Refresh from dev"): the window itself never signs
in or reads a database. The token, the host and exception text are
never printed. The live read needs `pyodbc` in coop-data-doc's own pipx
environment (`Sync-CoopToolLibraries` injects the manifest's `python_tools.pyodbc`
pin after the tool converges; a failed inject is said on the unit line and does not
fail it) and the ODBC Driver 18. The committed `catalog_snapshot` below is a
separate feature and is unchanged.

**The Daily lineage refresh** (Features, `docs-refresh`, on by default) runs the
same helper once a day without a session: `scripts/docs-refresh.ps1`, started 20
minutes after Windows sign-in or coop's start (whichever comes first), reads the
client folder from `~/.coop/client.json`, gives the child `COOP_PROJECT_YML` (its
project file) and no `COOP_FABRIC_MCP_TOKEN`, and sends
`{"command":"refresh","config":<coop-data-doc.yml>,"mint":true}` then, when
something was read, `{"command":"build","config":...,"timeout_seconds":<what is
left of 20 minutes>}` on stdin. With `mint` (only `refresh` takes it, only
`true`) and no launch token in its environment, `live_docs.py` checks the config,
the tool, the live sources, the project file found from the config's folder and
its dev targets (`dev_is_prod`) first, then mints the launch identity the way
`warehouse_mcp.py launch-token` does (the audience of the first ready dev entry
that is not production, a named set's included, pinned to the client tenant)
inside its own process; a failed mint is its warning state at `stage:
"launch_token"` (`auth_required` is the only one the daily line calls an expired
sign-in). Children never get the launch identity. On timeout the run stops the
helper with everything under it (`taskkill /T /F` on Windows). It runs nothing
else (no Pi, no Git, no other SQL helper; `tests/docs-refresh.test.py` checks).
The result is `~/.coop/docs-refresh/state.json` (`day`, `from`, `started`,
`finished`, `result`, `detail` (the helper's own answer or the exception, for
the log), `files_changed`, `objects_changed`, `sources`, and the one `line`
doctor and the next session start show: what happened and where to fix it, no
code). `~/.coop/logs/docs-refresh.log` has the line with `[<result>: <detail>]`.
`coop settings set docs-refresh off` turns it off for the client; an
explicit `false`, or a `~/.coop/config` that does not parse, starts nothing.
`COOP_NO_DOCS_REFRESH=1` in the environment of `coop` or the sign-in schedules
nothing from that process (the test runners set it so no launch fixture leaves
a waiter behind).

### `catalog_snapshot` (committed dev catalog snapshot)

The committed dev catalog snapshot (master plan row SQ9, Joel's "schema file coop
must follow" and "export of object definitions into a read-only folder" as one
feature). `lib/catalog_snapshot.py` resolves the contract's ready dev or test
default (never production) exactly as `sql_impact` does (`lib/sql_query.py`'s
`resolve_target` and `resolve_connection`: the same identity pinning and Fabric
host discovery) and runs the pinned `coop-schema-compare snapshot` on it
(`lib/compare_tool.py`; suite review 2026-10-26, pick 1: coop has no snapshot
writer of its own). The package receives the host, the database and the
tenant-pinned token through its `SQL_ACCESS_TOKEN` environment variable, never a
command line, with the entry's `connect_timeout` and read-only intent. The
tool accepts one optional field, `command`:

| Command | What it does |
| --- | --- |
| `status` (default) | Reads the snapshot folder only, no connection: `missing`, `ok` or `stale` with the path, the time it was taken, its age and the object counts. |
| `snapshot` | The package runs its fixed, parameter-free catalog queries (`sys.schemas`, `sys.objects`, `INFORMATION_SCHEMA.COLUMNS`, `sys.identity_columns`, `sys.sql_modules`) and rewrites the folder: one `<schema>/<name>.sql` per object (tables as a `CREATE TABLE` built from their columns, types, nullability and identity; views, procedures and functions as the definition the catalog holds), `manifest.json` (time taken, target environment, kind and database as the contract names the entry, counts, file list, anything unavailable or skipped) and a `README.md`. |

The folder is `catalog.path` from the contract (relative to the contract root),
else `<data_docs repository>/catalog/<environment>` when the contract names a
`data_docs` repository, else `.coop/catalog/<environment>` beside the contract;
`catalog.max_age_days` (default 7) decides when `status` and the session-start
note call it stale. A folder that is not a snapshot (no `manifest.json`, not
empty) is never overwritten (`output_not_snapshot`). No row data, credential,
connection string or server name is written; a snapshot of a production target is
refused (`target_not_dev_or_test`). Caps: 5000 objects, 200,000 columns, one
million characters per definition; an object whose name is not a plain identifier,
or whose definition the principal cannot read, is skipped and listed in the
manifest. On a Lakehouse SQL endpoint the definitions are unavailable and the
manifest says so; tables still land. A machine without the package answers
`tool_unavailable` (`coop update` installs it; `coop doctor` has its row);
`tool_timeout` and `tool_failed` are the package not answering.

Governance (`extensions/coop-guardrails`): `status` runs without a prompt or an
audit row (it reads a folder); `snapshot` reads catalog metadata without a prompt on every
environment. The guardrails block any extra field or unknown command.
The session-start note names the snapshot's state so coop reads the object's file
before writing SQL, offers a refresh when it is stale, and offers the first
snapshot when none exists (only where the contract has a `sql_targets` section;
`coop doctor` applies the same gate). `coop catalog snapshot` and `coop catalog status` are
the terminal forms; `coop doctor` reports the state in the project-contract
section; `coop init --seed-docs` uses the folder as coop-data-doc's SQL source when
the contract has no SQL repository. The snapshot is reference, never a deployment
artifact: nothing runs from it.

### `schema_compare` (deterministic environment compare and promotion script)

The deterministic schema compare (master plan row SQ10, Aaron's ask of 2026-10-12:
compare the schemas of two Fabric workspaces, dev against prod, and help move the
code across, because the Warehouse has no good option). The engine is the
`coop-schema-compare` package (PyPI, pinned in `config/release-manifest.json`,
installed by `coop install`), which people and CI also run on its own;
`lib/schema_compare.py` is coop's layer over it (suite review 2026-10-26, pick 1:
one engine, no in-process copy). coop resolves each live side exactly as
`sql_impact` resolves a read (`lib/sql_query.py`'s `resolve_target` and
`resolve_connection` for the named ready `sql_targets` entry: the same identity
pinning and Fabric host discovery; a read of production is a plain read) and runs
one `coop-schema-compare compare <source> <target> --json` (`lib/compare_tool.py`)
with the host and database of each live side, the tenant-pinned token in the
child's `SQL_ACCESS_TOKEN` environment variable (never a command line), the
entries' `connect_timeout` (the larger of the two) and read-only intent, and the
target entry's kind (`--target-kind`, for the kinds the package names). The
package reads the catalogs with the fixed, parameter-free queries the snapshot
uses, leaves system schemas and Fabric's internal underscore-prefixed schemas
(`_rsc`) out, diffs, plans and writes the two files. A machine without the
package answers `tool_unavailable` (`coop update` installs it); `tool_timeout`
and `tool_failed` are the package not answering.
The tool accepts these optional fields:

| Field | Values | Default |
| --- | --- | --- |
| `source` | `dev`, `test`, `prod` (or `<env>@<set>` for an environment of a `sql_targets.named` set, for example `dev@reporting`), `snapshot` (the committed catalog snapshot, read from its folder with no connection) or `repo[:<name>[/<subfolder>]]` | the contract's default dev/test entry |
| `target` | `dev`, `test`, `prod`, `<env>@<set>` or `repo[:<name>[/<subfolder>]]` | `prod`, of the source's set when the source names one |
| `schemas` | schema names: compare only these | the project file's `schemas`, else all |
| `exclude` | schema names to leave out; added to the project file's list | the project file's `exclude_schemas` |
| `rebuild` | schemas whose changed tables are dropped and recreated (DROP + CREATE) | the project file's `rebuild_tables_in`, else none |
| `commented` | `true` writes destructive statements commented out | the project file's `destructive`, else `false` |

Per-client defaults live in the contract's optional `schema_compare:` section
(`.coop/project.yml`): `schemas`, `exclude_schemas` and `rebuild_tables_in` (lists
of up to 50 plain schema names) and `destructive` (`runnable`, the default, or
`commented`). A run's `exclude` adds to the file's list; any other field a run
passes replaces the file's value for that run, and a schema the run names in
`schemas` is never left out by the file's exclude list. A malformed section is
`setting_invalid` with the key named in `setting`. The result's `choices` (and
report.md's Choices section and the script header) state the effective choices
and where each came from (project file, this run, default). When a run's choices
differ from the project file's, `notes` carries one line saying so and naming the
`schema_compare:` keys that would make them the client's defaults for everyone
(the Project pane or `/setup-project` writes the section; then `/new`), so a
prompt-only exclusion does not stay a private habit (deployment call 2026-10-23:
two people, two diff counts).

**Named target sets.** A client with a second engine beside the main one (a
Lakehouse SQL endpoint beside the Warehouse) declares it once under
`sql_targets.named.<set>` with its own `dev`/`test`/`prod` entries of any kind
(`lib/sql_targets.py`: up to 20 sets, names `[a-z][a-z0-9_-]{0,31}`). A side
`<env>@<set>` resolves through `SqlTargets.resolve`, the output folder is
`.coop/schema-compare/<env>-<set>-to-<env>-<set>/`, each side's summary carries
`set`, and a named `prod` entry is production for the guardrails (its ids and
server join the production names). The plain `dev`/`test`/`prod` entries are
unchanged; there is still one default, never a named one.

**Cosmetic changes.** A module whose definition differs only in whitespace,
comments or line breaks, and a table whose columns differ only in order, are
still listed (the file is what deploys), but each carries `cosmetic`
(`"formatting"` or `"column order"`), `counts.cosmetic` says how many, report.md
flags them `(formatting only)` / `(column order only)` and the plan line of
deploy.sql states the count. Nothing is skipped: a compare that ignored them
would leave the two sides different.

The same side on both ends, a value outside those forms, a repo side containing
`..`, or any other field is `input_invalid` before anything connects. Any pairing
is allowed: repo against repo, live against live, repo against live.

A **repo side** is the schema as code (Aaron's ask of 2026-10-13; the package's
source reader, `coop_schema_compare.source`): the `.sql` files of one of the contract's `repositories` entries
with role `sql` or `mixed` and a filled `local_path`, under its `sql_root` when
the entry names one, or under the subfolder the side names (relative to the
repository root, never outside it). `repo` alone picks the only such entry
(`repo_missing` when there is none, `repo_ambiguous` when there are several;
`repo_unavailable` when the folder does not exist on this machine). Files are
read in path order, split on `GO`, and a batch counts when its first statement
is `CREATE SCHEMA`, `CREATE TABLE` or `CREATE [OR ALTER] VIEW | PROCEDURE |
FUNCTION`; everything else (post-deployment scripts, `ALTER`, `INSERT`,
`.sqlproj`, the `bin/`, `obj/`, `.git/` and `.coop/` folders) is ignored and
the count of files that held no object goes into `notes`, so a mis-pointed
folder is visible. A Fabric Warehouse Git export and a SQL database project both
read this way. Table columns come from the column list with the type rendered
the way the catalog renders it (`decimal(18, 2)`, `varchar(max)`; a length or
precision the source leaves out gets the engine default, `varchar(1)`,
`datetime2(7)`, as the engine would store it, so write them out for an exact
compare), and whether the column is an identity column (`IDENTITY`, with or
without a seed and increment); constraints, defaults and computed-column
expressions are out of scope as on the live side. The side's summary reads `environment: repo`,
`kind: sql source`, `database: <name>[/<subfolder>]`; a repo target gets plain
`ALTER TABLE` statements (there is no engine kind to rebuild for), and the
output folder joins the side with hyphens (`repo-sql-to-prod`). The direction is "what the target needs
to match the source". The compare covers schemas (user schemas, system ones
dropped), tables (each column's name, rendered type, nullability, identity and position;
identity compares only when both sides record it: a catalog snapshot from before
coop read `sys.identity_columns` does not, and a note says so),
and views, procedures and functions by definition, compared with line endings and
runs of whitespace folded, and a leading comment banner, `OR ALTER` and a trailing
`;` ignored, so a reformatted module, or a file beside the catalog's copy of the
same object, is not a change. Everything else
(constraints, indexes, permissions, row data) is out of scope and the report says so.
A schema filter applies to both sides before the diff: `schemas` (a list) keeps
only those schemas, `exclude` leaves those out (up to 50 plain names each,
matched case-insensitively, by schema name only: excluding `test` never drops
`dbo.TestLoad`), and `choices` names the filter. The `sqlsc` schema
(SQL source control's locks) is always left out (coop adds it to the package's
`--exclude-schema` list), with a note, unless `schemas` names it.

The result carries both sides' summaries (environment, kind, database, object
counts; the snapshot side adds `taken_at`), `counts` (`total`, `add`, `alter`,
`drop`, `destructive`), the first 200 `changes` (kind, schema, name, action
`add`/`alter`/`drop`/`replace`/`unknown`, detail, `destructive`), `script`
(`objects`, `statements` to run, `commented` out, `destructive` objects, `manual`
objects, `batches` including the comment-only note batches), `choices`, `notes` (an unreadable `sys.sql_modules` or a capped list on
either side, named by side), `complete` (false when a side was not read whole: a
list cut at the cap, objects the snapshot skipped, or a repo with more `.sql`
files than the limit or an oversized or unreadable file, each named in `notes`;
an object such a side may hold is an `unknown` change, never an add or a drop)
and `path`: the folder
`.coop/schema-compare/<source>-to-<target>/` beside the contract, holding
`report.md` (the same table for people), `deploy.sql` and, with coop-schema-compare 0.1.17
or later, `report-detail.md` (what differs in each object, for a reviewer: written in the same
run from the catalogs already read, so it adds no read, connection or approval; the result's
`detail` is its bare file name, empty when the package wrote none, and the result line points a
person to it without the model reading it). The result line tells the
model that the list is the whole diff (report.md repeats it, so it is not read)
and that `deploy.sql` is opened only to promote, so a compare costs one tool
result.

Both files are rendered from one change record: one entry per object with its
detected change (`ADD`, `ALTER`, `DROP`, `REPLACE`, `UNKNOWN`), the chosen action
(`CREATE`, `ALTER`, `CREATE OR ALTER`, `REBUILD (DROP + CREATE)`, `MANUAL REBUILD`,
`DROP`, `MANUAL`), the factual changes (column adds, drops and type, nullability
or identity changes; "definition differs" for a module, never an invented
meaning), notes (identity kept, data loss, reload, a renamed module's stale
declaration) and the statements. report.md gives each object a section; deploy.sql
gives each object a comment-only note batch ended by `GO` before its statements,
so a note never becomes part of a saved view or procedure, while the module's own
leading comments stay with it as written. The script runs top to bottom with a
GO-aware tool, in sections: new schemas, new tables, table changes, then
functions, views and procedures as `CREATE OR ALTER` in one dependency order
across kinds (a function that reads a view follows the view; `schema.name`
references resolve exactly, a bare name only when one changed object has it, and
comments and string literals name nothing; ties by kind then name; objects that
name each other in a circle stay in place with a note), modules that wait on a
manual table rebuild, removals (procedures, views, functions, tables, schemas)
and what needs a person. An object replaced by another kind (a view that became
a table, or the reverse) is dropped and recreated inside its new kind's section,
in that dependency order, so the modules that use it follow it. Definitions compare
with whitespace folded outside string literals and quoted names, a leading
comment banner dropped and `CREATE`, `CREATE OR ALTER` and `ALTER` alike; the
script turns the first `CREATE` after any banner into `CREATE OR ALTER`, and a
module renamed with `sp_rename` (its stored `CREATE` still names the old object)
is scripted under its catalog name, body unchanged, with a note. `dbo`, `guest`,
`sys` and `INFORMATION_SCHEMA` are never created or dropped. No `EXEC` is written.

Destructive statements (a removal, a dropped or retyped column, a `NOT NULL`
column added to a table that may hold rows, a kind swap, a policy rebuild) are
active by default, each object marked `DESTRUCTIVE` in its note and counted in
the header and report (Aaron, 2026-10-22: the team reviews and runs the script
itself). `commented` writes them with exactly `--` before every line, so removing
those two characters gives the statement back byte for byte (comments and
multi-line literals included); an `ALTER` that keeps every row stays active
beside them. Table changes follow the target: Fabric Warehouse's `ALTER TABLE`
adds a nullable column and drops a column, so those are written as `ALTER TABLE`;
a type, nullability or identity change, a `NOT NULL` or identity column added, or
a column reorder is a `MANUAL REBUILD` note with the source shape commented out
(the preview `ALTER COLUMN` is not used). Azure SQL and SQL Server get `ALTER
TABLE ... ADD`, `DROP COLUMN` and `ALTER COLUMN`; identity and column order are
rebuild notes there too. A Lakehouse SQL analytics endpoint cannot create, change
or drop a table with T-SQL: every table change there, a new, removed or
replaced table included, is a note and never a runnable statement. A table in a `rebuild` schema is written
as `DROP TABLE IF EXISTS` then the full `CREATE TABLE` when it changed (never when
it did not), its note saying the policy chose it, that the new table is empty and
that keeping the `IDENTITY` property does not keep key values. An identity column
is written `bigint IDENTITY`, with no seed or increment (Fabric manages them; SQL
Server reads it as `IDENTITY(1,1)`), and no `PRIMARY KEY` is ever added. A module
that names a column a manual rebuild adds follows the rebuild in its own section.
deploy.sql ends with a checksum line: a rerun that finds the file edited since
coop wrote it keeps that copy as `deploy.edited-<taken_at>.sql` beside the new
one and says so in `notes`.

A failed side
is reported with its own state and `side` (`target_invalid` when the entry is not
ready or, for `<env>@<set>`, when `sql_targets.named.<set>.<env>` does not exist;
the tool's text says to add it with `/setup-project` or the Project pane, then
`/new`; `snapshot_missing` when no snapshot exists, `setting_invalid` when the
contract's `schema_compare:` section is malformed, `snapshot_incomplete` when a
file its manifest lists is missing, unreadable, outside the folder or without its
header), and `output_unwritable` when
the folder cannot be written. No server name, driver text, credential or exception
text appears in the result or the files.

Governance (`extensions/coop-guardrails`): both sides are catalog metadata reads,
so the call runs without a prompt on every pair, production on either side
included, and is audited as `governed-schema-compare` with the pair it compared
(`dev->prod`, `snapshot->prod`, `repo:sql->prod`, ...); a call with any other
field, a value outside the forms, a repo side containing `..` or the same side
twice is blocked outright. A repo side touches no target: it reads files the
contract already names. The tool applies nothing:
running the script against a target is the user's act through the write rules in
`docs/guardrails-reference.md`, one statement at a time. `coop schema compare
[--source ...] [--target ...] [--schema <name>]... [--exclude-schema <name>]...
[--rebuild-tables-in <schema>]... [--destructive runnable|commented]` is the
terminal form of the same helper and prints the counts, the choices and the two
paths.

Why the suite has its own compare rather than wrapping a Microsoft tool: Fabric
deployment pipelines and Git integration deploy a Warehouse through DacFx with no
editable script, drop and recreate a table for a column change, carry no
permissions, and only pair workspaces inside one tenant and pipeline; SqlPackage
supports the Warehouse but is a separate .NET tool install per machine whose
publish is a black box rather than a script a person reviews; dbt is a
transformation framework, not a compare. The suite's tool reuses coop's
connection path and the snapshot coop already has, is one pipx install at the
manifest pin, and produces a plain script the team reads before any of it runs
through the governed write path. SqlPackage remains the right tool for a
full-fidelity dacpac of a large estate.

---

### `sql_source` (SQL source control through coop-sql-source-control)

Git source control for the client's SQL objects (master plan row SQ12, Aaron's
ask of 2026-10-20: SQL at clients has no source control, Fabric's Git integration
is unreliable for Warehouses, and coop must keep working directly in dev without
stepping on developers who work in SSMS). It drives the standalone `coop-sqlsc`
CLI ([coop-sql-source-control](https://github.com/kabukisensei/coop-sql-source-control),
pinned in `config/release-manifest.json` and bundled in the window package from
its private GitHub release; see "Bundling" below): every object is a file,
`status` says which side changed since the last sync, and checkouts in a shared
lock table say who is editing what.

The tool is registered only while the user has switched it on (`/sql-source on`,
remembered per Windows user in `~/.coop/config` as `sql_source_control.enabled`,
loaded at the next `/new` or restart; `off` is the default), so off it costs no
model context at all. It runs only where an `sqlsc.yml` exists, found walking up
from the working folder or in the contract's only `sql`/`mixed` repository (its
`local_path`); otherwise it returns `off` (switched off mid-session), `not_set_up`
or `not_installed`, and coop works as it always has. It is deliberately small:
`status` already names every checkout and pending migration, so there is no
`locks` or `migrations` verb; `schema_compare` keeps the deterministic compare of
two schemas, `sql_impact` the live dependency trace and `data_doc` the lineage.

| `command` | What runs | Writes |
| --- | --- | --- |
| `status` (default) | `sqlsc status`: differences, which side changed, who has each object checked out, pending migrations | nothing |
| `diff` | `sqlsc diff [objects]` | nothing |
| `checkout` | `sqlsc checkout objects --as coop-agent:<user> [-m note] [--type]` | the lock table |
| `release` | `sqlsc unlock objects --as coop-agent:<user>` (coop's own only, never `--force`) | the lock table |
| `script` | `sqlsc status` first; then `sqlsc script -t dev [objects]`: dev's changed objects into the repo files. Refused (`conflict`) for any object changed on both sides since the last sync | repo files |
| `get_latest` | `sqlsc get-latest -t dev --dry-run [objects]`; with `apply=true` it runs (asks). sqlsc keeps objects the database changed (`kept`) | the dev database |
| `commit` | the guardrails `git fetch` the branch's upstream before asking (a fetch failure or a branch that cannot fast-forward blocks the commit before any prompt; no upstream: the commit stays local, said in the prompt), the tool repeats that fetch-only check right before running (`behind` if the branch can no longer fast-forward) and never pulls the working tree itself, then `sqlsc commit -t dev --as coop-agent:<user> -m <message> [objects]` (asks every time; never `--push` or `--force`). sqlsc fast-forwards the branch, records which object files the pull brought in, and leaves objects a teammate has checked out, that the repo changed, or that the pull just brought in (`skipped`, `held_back`); a pull by coop first would hide those incoming files from sqlsc (#435). After a commit, `sqlsc unlock --as coop-agent:<user>` for the committed objects releases coop's own checkouts, like a person's Check in (a teammate's stay) | the repository's history (one commit on the current branch, not pushed) and the lock table |
| `init` | where no `sqlsc.yml` exists: `git init` when the folder is not a repository, then `sqlsc init [--schema <name>]... [--exclude-schema <name>]...` in the project's only SQL repository (or the git repository holding the folder); asks once, blocked headlessly, audited. When the project file does not yet let coop commit there, init then shows the user the exact change to the repository entry's `agent_allowed_to_commit` (`<folder>/**` with the folder from `sqlsc.yml`, plus `sqlsc.yml`, `.gitattributes`, `.gitignore`) and asks separately; yes backs the file up outside the repository and writes only those lines (then `/new`), no or headless writes nothing. A deny rule in the way is named, never removed. The first `status` of a session and `/sql-source on` name the same lines, and `/sql-source permissions` repairs an existing project the same way | the repository folder (`sqlsc.yml`, `.gitattributes`, `.gitignore`) |
| `deploy` | `sqlsc deploy -t <dev\|test> --ref <ref> --dry-run`; with `apply=true` it runs (asks every time). Never `--allow-drops` or `--confirm` | the dev or test database, and `sqlsc.Deployment` there |

`environment` (dev, test, prod) is accepted on `status` and `diff` and, as dev or
test only, on `deploy`; every other write goes to sqlsc's `dev` target. `message` is for
`commit` only; `ref` for `deploy` only (default `HEAD`). There is no check-in,
push, drop, force or production verb: a push and a release to production are a
person's.

**Where a write really goes.** A target named `dev` or `test` in `sqlsc.yml` can
point anywhere, so before `get_latest` (apply), `deploy` (apply) or the shell
forms the guardrails run `sqlsc targets --json` and classify the named target
with the project file (`classifySqlscWrite` in `lib/sqlsc.mjs`): its real server
and database must be the contract's ready `sql_targets` entry of that name (the
same server and database, or a Fabric entry sqlsc took from the contract's own
ids, never an `sqlsc.yml` override), never `protected`, never named like
production (`prod`, `production`, `prd`, `live`) and never something the contract
labels production. Unlabelled or conflicting counts as production and is refused;
a CLI that does not answer refuses too. Approved writes are audited with the
resolved server and database.

**Nothing lost between SSMS and the files.** sqlsc's sync record classifies every
difference by `origin`: `database` (changed live only, `script` captures it),
`repo` (changed in the files only, `get_latest` applies it), `both` (coop stops
and shows both diffs through `diff`; `get_latest` keeps the object and `script`
refuses it, so the person picks the winner in their own terminal:
`sqlsc get-latest -t dev --force <object>` keeps the file,
`sqlsc script -t dev <object>` keeps the database) and `unknown` (never synced;
a baseline). coop never passes `--force`. While the switch is on and the
repository has an `sqlsc.yml`, every approved dev write that is not yet scripted
is carried as a debt: the next turn starts with an agent-visible note until
`script` and `commit` have run.

coop checks out as `coop-agent:<the person's git user.email>`. A teammate's
checkout comes back as a conflict naming them, and coop stops. sqlsc counts a
checkout held by `coop-agent:<user>` as that user's own (coop-sql-source-control
#26), so a person's Check in from the SSMS window or `sqlsc checkin` also commits
and releases coop's work.

**Guardrails.** `get_latest` with `apply=true` asks like any DDL on dev (a
session approval may cover later runs); `deploy` with `apply=true` asks every
time; `commit` asks every time and only where the project file's
`repositories.<name>.agent_allowed_to_commit` covers every path `sqlsc commit`
may stage (the sqlsc folder, for example `database/**`, and `sqlsc.yml`,
`.gitattributes` and `.gitignore` beside it) and `agent_never_commit` covers
none of them, else it is refused with the line to add; all three are
blocked headlessly and audited. From the shell, `sqlsc commit` and `sqlsc
checkin` are hard-blocked (see `docs/guardrails-reference.md`).

**Bundling.** coop-sql-source-control is a GitHub release, not a PyPI package,
so `config/release-manifest.json` carries both its pin (`python_tools`) and,
under `python_tool_sources`, the GitHub release asset, its SHA-256 and the
variable that may hold a token (`COOP_SQLSC_TOKEN`; needed only while the
repository is private, as an Actions secret in CI). `desktop/scripts/build-installer.mjs`
fetches the wheel anonymously from the release's download URL (through the
GitHub API with the token when the variable is set), verifies the hash and puts
it in the package's wheel folder before `pip wheel` resolves its dependencies,
failing closed on an HTTP error or a wrong hash. A terminal `coop install`/`coop
update` from a checkout installs it from the bundled wheel folder when there is
one, fetches the wheel the same way otherwise, and skips it and says so when it
cannot; `coop doctor` shows the tool's row under the release manifest and, when
installed, the per-user switch.

## Microsoft Fabric CLI (`fab`) and the Python Fabric collision

`coop fabric [args]` (alias `coop fab`) is a pure pass-through in `bin/coop.ps1`:
it dies when `fab` is not on `PATH`, otherwise runs `fab` with the arguments
unchanged.

- The intended `fab` is the **Microsoft Fabric CLI** (`ms-fabric-cli`, installed
  via pipx at the manifest's pin).
- **Collision:** the Python package `fabric` ships a *different* `fab` — a Python
  SSH / Paramiko automation tool. If both are on `PATH`, `coop fabric …` may run
  the wrong one.
- **Doctor detection:** `coop doctor` checks which `fab` resolves first and warns
  when the Paramiko `fab` shadows the Microsoft Fabric CLI, so the user can fix
  `PATH` or uninstall the conflicting package.

`coop doctor` detects the collision by checking whether `fab --version` mentions
Paramiko/Invoke (the Python SSH tool) and reports it as a **hard error** (`✗`,
counted toward a non-zero exit), exactly as emitted by `scripts/doctor.ps1`:

```
$ coop fabric workspace list      # -> whichever `fab` is first on PATH
$ coop doctor
Microsoft Fabric CLI
✗ fab is the WRONG tool — this 'fab' is Python Fabric (SSH automation), not the Microsoft Fabric CLI
      Fix: pipx install ms-fabric-cli==1.9.0   and put pipx's bin dir first on PATH (pipx ensurepath)
           or uninstall the Python fabric package. Verify with: fab --version
```

---

## `fabric-cicd` — a Python library (validate-only by default)

`fabric-cicd` is a Python **LIBRARY** (no CLI). coop installs it via
`pipx inject ms-fabric-cli fabric-cicd` so `fabric_cicd` is importable in the
Fabric CLI's environment; it's used in deployment scripts (`import fabric_cicd`),
**NOT** as a `fabric-cicd` command. `coop doctor` checks it's importable
(`python -c "import fabric_cicd"` in the Fabric CLI's env).

In `.coop/project.yml`, `tools.fabric_cicd.default_mode` is `"validate_only"`. The
agent runs validation freely; **deploy / run-deployment is approval-gated**
(`approval_policy.ask_first` includes "fabric-cicd deploy / run deployment", and
deploying to test/prod is in `never_without_explicit_instruction`).

The guardrails enforce it (`fabric-cicd-shell`, and the same check inside the
PowerShell rule): a Python run whose script, `-m` module, `-c` code or heredoc
(or a local module the script imports) calls `publish_all_items`,
`unpublish_all_orphan_items` or `deploy_with_config` is a deploy. Dev or test asks
every time; production, or a run that names no target, is blocked. The full rule
is in `docs/guardrails-reference.md` ("fabric-cicd deploys").

---

## MCP read-only action policy

The MCP servers are optional; `coop` runs without them. `fabric` and
`microsoft-learn` are read-only over **client data** — `fabric` *by policy* (its MCP
has **no** server-side read-only switch), so the guardrail heuristic + Pi's tool
approval are what hold it. `powerbi-modeling-mcp` runs `--readwrite` so an approved
semantic model edit can land (#159): the guardrail reads each call's
`request.operation`, lets reads run, asks before edits (an approval can cover the
session), and asks every time for deletes, whole-model imports, deploys, unknown
operations and production. Manifest-pinned managed config is generated into coop's isolated agent dir
(`~/.coop/agent/mcp-adapter.json`) from `~/.coop/config` by `coop onboard` / `coop sync`,
and wired through `pi-mcp-adapter`. The `fabric-sqlendpoint` entry's Warehouse target
comes from the contract above the current folder, and every launch regenerates it
for the folder coop starts in (`Update-CoopManagedMcpConfig`), so the shared config
follows the last launch, not the last sync. Each launch also writes its folder's own
copy, `<agent dir>\mcp\<key>.json` (`Get-CoopFolderMcpConfigPath`: the first 12 hex
characters of the SHA-256 of the lower-cased folder path), and hands that path to Pi
(`--mcp-config`) and to coop's own readers (`COOP_MCP_CONFIG`: the guardrails'
Warehouse environment, `fabric_sql_query`'s target check, the launch token). A coop
already running on one folder is never retargeted by a later launch elsewhere,
including on its next `/new`.

Per `.coop/project.yml` and `docs/guardrails.md`:

| Server | Allowed by default | Requires explicit approval |
|--------|--------------------|----------------------------|
| `fabric` | `list`, `read`, `inspect` (read-only **by policy**) | `create`, `update`, `delete`, `deploy` |
| `fabric-sqlendpoint` | plain reads on the managed HTTP SQL endpoint, including production | writes and ambiguous SQL through `executeSQL` / `execute_query` |
| `powerbi-modeling-mcp` (`--readwrite`) | `Get`, `List`, `Export`, connect, trace | `Create`, `Update`, `Rename`, refresh (session approval allowed); `Delete`, imports, `DeployToFabric`, unknown operations and production (every time) |
| `microsoft-learn` | docs lookups (always-current) | — |

`coop` **never** calls create/update/delete/deploy/publish MCP actions without
explicit approval — regardless of what the server is capable of.

### SQL connection targets (`sql_targets:` in the project contract)

`.coop/project.yml` can name every SQL environment an engagement reaches and which
one coop works on (master plan section 8 item 1, row SQ1). `lib/sql_targets.py`
is the one reader (`doctor-lines`, `show`, `default`; `--project <yml>` or the
nearest contract), dependency-free like the rest of `lib/`.

In plain words (the README's "Targets at a glance" has the worked example):
`sql_targets.dev`, `.test` and `.prod` are the client's **main database in each
environment**, named `dev`, `test` and `prod`, and `default_environment` picks the
one coop works on when nobody names one. `sql_targets.named.<set>` is an **extra,
named group of databases** beside the main one (a second warehouse, a reporting
database, a Lakehouse SQL endpoint) with its own `dev`, `test` and `prod` entries,
named `<env>@<set>` and never the default. A client with one database per
environment needs no named set.

```yaml
sql_targets:
  default_environment: dev      # dev or test; never prod
  dev:
    kind: azure_sql             # fabric_warehouse | fabric_lakehouse | fabric_sql_database | azure_sql | synapse_serverless
    server: contoso-dev.database.windows.net
    database: ContosoDW
  test:
    kind: fabric_warehouse
    workspace_id: <guid>        # Fabric kinds carry ids; coop discovers the host
    item_id: <guid>             # (fabric_lakehouse also needs sql_endpoint_id)
    database: SalesWarehouse    # the Warehouse / Lakehouse item name
  prod:
    kind: azure_sql
    server: contoso.database.windows.net
    database: ContosoDW
```

| `kind` | Host the entry must name (or discovery must return) | Connect timeout |
| --- | --- | --- |
| `fabric_warehouse`, `fabric_lakehouse` | `*.datawarehouse.fabric.microsoft.com` (discovered from `workspace_id` / `item_id`; a hand-written `server` is rejected) | 15 s |
| `fabric_sql_database` | `*.database.fabric.microsoft.com` | 15 s |
| `azure_sql` | `*.database.windows.net` (serverless compute auto-pauses, so the first connection after idle can take up to a minute) | 60 s |
| `synapse_serverless` | `*-ondemand.sql.azuresynapse.net` (views and external objects only) | 15 s |

Rules the reader enforces: the host pattern must match the kind, so a production
host cannot hide behind a dev kind and a Fabric host cannot pass as Azure SQL;
`prod` may be present but is never the default; an entry with blank values is
"unconfigured" (a doctor warning, not an error) so a wizard can leave
placeholders; credential keys (`user`, `password`, `connection_string`, ...) make
the entry invalid because coop authenticates with Entra ID tokens only. `coop doctor`
prints one Project-contract row per entry (the ready default is marked) and one
warning per rule broken. `/setup-project` (and the coop window's Project pane) proposes the dev entry's
kind from the machine's client platform (SQ7) and the Fabric answer, writes the
dev entry, then asks for the `prod` and `test` entries of the same kind (ids or
server, and the database; blank = no entry yet, and an entry left blank keeps
whatever the file has), then the `schema_compare:` lists and its `destructive`
choice. Editing an existing contract touches only the entries that were answered.
The Project pane also edits the named target sets below (a "Named target sets"
group: name, kind, and the dev/test/prod fields; an environment left blank keeps
what the file has, and a set removed from the form stays in the file, which the
writer never deletes from); the terminal wizard leaves named sets as they are. The SQL executor and the
guardrails' resolved scope read this section; the managed `fabric-sqlendpoint`
target below still comes from `fabric.default_sql_endpoint`.

A second engine beside the main one is a **named set** (deployment call
2026-10-23: the client's Lakehouse bronze views beside the Warehouse). The
example project file shows both `dev@reporting` for a reporting database and
`dev@lakehouse` for a Lakehouse SQL endpoint:

```yaml
sql_targets:
  default_environment: dev
  dev: { kind: fabric_warehouse, workspace_id: <guid>, item_id: <guid>, database: SalesWarehouse }
  prod: { kind: fabric_warehouse, workspace_id: <guid>, item_id: <guid>, database: SalesWarehouse }
  named:
    lakehouse:                  # [a-z][a-z0-9_-]{0,31}; up to 20 sets
      dev: { kind: fabric_lakehouse, workspace_id: <guid>, item_id: <guid>, sql_endpoint_id: <guid>, database: SalesLakehouse }
      prod: { kind: fabric_lakehouse, workspace_id: <guid>, item_id: <guid>, sql_endpoint_id: <guid>, database: SalesLakehouse }
```

Each named entry follows the same kind, host and credential rules; `coop doctor`
prints one row per named entry (`sql_targets.named.<set>.<env>`; a ready row ends
with the name to use, `(named set: use it as <env>@<set>)`). A native tool
or `coop schema compare` names one as `<env>@<set>` (`dev@lakehouse`); the
default never comes from a named set, and a named `prod` is production.

**Older project files.** A file written before a section existed keeps working,
but the sections a current coop reads and the file lacks, relative to what it
declares (`sql_targets` when `fabric.default_sql_endpoint` exists;
`sql_targets.prod` and `schema_compare` when `sql_targets` exists;
`fabric.layout` when `fabric:` exists; `power_bi.table_mapping` when
`power_bi:` exists), are named by `coop doctor` (`lib/project-gaps.mjs
doctor-lines`, one warning per gap) and once per folder in a hidden session note
that tells coop to offer `/setup-project` when work one of them governs comes up.
Nothing fills a gap in on its own.

### Azure to Fabric equivalents (`platform_equivalents:` in the project contract)

An optional top-level list for a client moving from Azure to Fabric: each entry
pairs where something is on Azure today with the Fabric item it becomes, so that
"move this from here to here" resolves through the file.

```yaml
platform_equivalents:
  - name: warehouse
    azure:
      target: dev                 # a sql_targets entry: dev, test, prod or <env>@<set>
      note: "contoso_dw on the Azure SQL dev server"
    fabric:
      workspace: "Contoso Dev"    # the workspace's display name
      item: "Contoso_DW"
      kind: warehouse             # warehouse | lakehouse | sql_database
      note: "the dev Warehouse"
```

`lib/project-contract.mjs` is the one reader (`platformEquivalents`,
`platformEquivalentsNote`, `platformEquivalentsDoctorLines`); nothing writes the
list. When `/setup-project` or the Project pane saves another setting, the list
keeps its contents. Saving normalizes CRLF line endings to LF. It is read
**fail-soft**: an entry that breaks a rule below is left out with one doctor
warning, the other entries still load, and nothing here stops a launch or a turn;
a line at column 0 that reads as `key:` ends the list, even inside an entry (a
colon in a comment, in quotes or inside `[...]` or `{...}` does not make it one).

| Field | Rule |
| --- | --- |
| `name` | Required and unique regardless of case. Start with an ASCII letter or digit. Use up to 64 ASCII letters, digits, spaces, `_`, `.` or `-` in total. |
| `azure.target` | Required: `dev`, `test`, `prod` or `<env>@<set>`. The entry must exist under `sql_targets` (with a known `kind`), and its kind must be an Azure one (`azure_sql` or `synapse_serverless`); a Fabric kind there is refused. |
| `fabric.workspace`, `fabric.item` | Required display names, up to 128 characters. |
| `fabric.kind` | Required: `warehouse`, `lakehouse` or `sql_database`. |
| `azure.note`, `fabric.note` | Optional text of up to 160 characters. |
| any of the above | A value starting with uppercase `TODO` at a word boundary is a placeholder (for example, `TODO: fill in`). Names such as `Todo Items` and `TODO_1` are usable. |

The list itself must be a block list (`- name:` entries on their own lines).
`[]`, `~`, `null` or the key with nothing after it is an empty list: doctor
prints an `ok` row (`no entries yet`) and no warning. A value that is neither
(a scalar such as `yes`, an inline `[warehouse]` or `{ name: x }`, or a mapping
block with no `- name:` entry) is ignored with one warning. Entries left under
a value on the key's line (`[]` not removed above them) are not read; the
sections after them, `sql_targets` included, load as they do without the list. When
other lines come before the first `- name:` entry (for example the list nested
under a `pairs:` key), those lines get one warning and the entries after them are
read. More than 20 entries: the first 20 are read. The Python reader of the
project file (`lib/_yaml.py`, which `sql_targets` and `coop doctor` load through)
keeps to the same 20 and decodes nothing past them. A value it cannot convert,
such as an unquoted number thousands of digits long, leaves that one entry
unread; `sql_targets` and every other section load as they do without the list.
It reads a list nested under a key such as `pairs:` the same way, and counts the
20 across every list of entries under `platform_equivalents`; a list inside one
entry (one of that entry's own fields) is read whole and does not count toward
the 20. A file indented as a whole (its root keys at the same column, not at
column zero) reads the same as the file at column zero.

**What the model sees.** Only when the file has the key and at least one usable
entry, the `coop-tools` `before_agent_start` hook adds one hidden note, once per
contract per session, beside the SQL targets note (`customType:
"coop-platform-equivalents"` when it is the only note): a heading, one line per
pair (`- warehouse: Azure dev (Azure SQL Database) -> Fabric Warehouse
"Contoso_DW" in workspace "Contoso Dev"`), followed by a reminder to identify the pair and use configured SQL targets. The list grants
nothing. The note has its own cap of 4,000 UTF-8 bytes: pairs past it are counted
in one closing line, not listed. Without the key, or with no usable entry, no note
is built and the turn carries exactly what it carried before. The list is not a
guardrail input: the guardrails' session snapshot never reads it.

**Doctor.** `lib/project-gaps.mjs doctor-lines` (the Project contract section)
prints one `ok` row naming the usable pairs and one warning per entry or shape it
left out, each saying why. A file without the key gets no row.

### Managed Warehouse SQL endpoint MCP

`coop sync` generates `fabric-sqlendpoint` as a distinct managed server; it does
not add a second SQL executor to the general `fabric` MCP. The global URL is
`https://api.fabric.microsoft.com/v1/mcp/dataPlane/sqlEndpoint`. If the nearest
project contract has complete canonical UUIDs for `fabric.default_workspace_id`
and `fabric.default_sql_endpoint`, Coop uses the item URL
`https://api.fabric.microsoft.com/v1/mcp/dataPlane/workspaces/{workspaceId}/items/{itemId}/sqlEndpoint`.
For Lakehouse targets, `itemId` is the `sqlEndpointProperties.id`, not the
Lakehouse item ID.

The managed entry uses direct Streamable HTTP with `auth: false`, an exact COOP-owned
`requestHeadersCommand`, and a per-request timeout of five minutes by default: the
contract's `mcp.fabric_sqlendpoint.request_timeout_ms` overrides it (whole
milliseconds from 1000 to 3600000; an invalid value runs on the default and doctor
warns). The generator re-reads it on every `coop sync` and launch, so the setting
survives regeneration, while a hand edit of the generated entry does not. A session
reads the folder's config generated at its launch, so a changed contract value takes
effect at the next launch, not in a session already open. `coop doctor` prints the timeout in force
and whether the entry still matches the contract; the header helper's own 10 s limit
is fixed. Immediately before Pi starts,
Coop still obtains a Fabric token from the existing Azure CLI login for the session
identity guardrail. That launch token is minted for the client tenant when one is
configured: the tenant chain the launch sign-in uses (the project's
`fabric.tenant_id`, else `~/.coop/config` `azure.tenant_id`), read from the same
contract. With no tenant configured, the mint is the same unpinned az call as before.
For every MCP request, the header helper obtains a fresh token for the launch token's
tenant (its `tid`), requires its tenant and principal claims to match that launch
identity, and authorizes only the exact configured HTTPS Fabric endpoint. A different
principal or tenant fails closed; per-request tokens are pinned to the launch tenant,
so a guest whose az default account is their home tenant still gets client-tenant
tokens. Tokens are never written to argv, config, disk, or diagnostics. The helper
contract is `lib/fabric_request_headers.mjs --token <resource> [--tenant <id>]` for
coop's own mints, where `<id>` must be a GUID or a domain name with a dot, and
`lib/fabric_request_headers.mjs <endpoint URL>` for per-request headers.
The general `fabric` MCP (`@microsoft/fabric-mcp`) signs in with az's default account;
coop cannot give it a tenant, and `coop doctor` says so on its row.
Doctor is observational: `warehouse_mcp.py doctor-json` returns `state` (the
one-word verdict the row prints; `registered` means the config, and when probed
the live checks, passed), `config_state` (what the config alone proves:
`registered`, `unavailable` or `target_invalid`), `probe_state` (`not_probed`,
`ok`, or the first failing live step: `auth_required`, `token_timeout`,
`token_output_invalid`, `azure_cli_unavailable`, `token_launch_failed`,
`token_command_failed`, `target_invalid`, `tool_missing` or `unavailable`) and
`usable` (true only when the probe ran, the target validated and a compatible
SQL tool was listed). The `coop doctor` row says `usable`, `configured (not
probed)` or `probed: <state>` accordingly, and names the probe tenant only when
it is the one `Get-CoopTenant` resolves. The launch's `launch-token` frames are
validated once, by `lib/fabric_token_runner.mjs`, against `WARNING_STATES` in
`lib/warehouse_mcp.py`. Live dev/test verification remains pending on the
signed-in user, tenant, target, and Fabric permissions.

The managed endpoint accepts a plain SQL read through either the dynamic
namespace or the central proxy without an approval prompt, including in
production. A literal `TOP` limit is optional on this MCP route. The guardrails
classify writes and ambiguous statements separately.

For a managed Fabric target the live SQL route is that MCP server. `fabric_sql_query`
is coop's native bounded read: the route for `sql_targets:` entries (the workflow's
"Verify with data" step uses it) and the fallback when the MCP cannot answer,
implemented by the consolidated
`lib/sql_query.py` helper (renamed from `fabric_sql_query.py`; it also serves Azure SQL, Fabric SQL database and Synapse serverless targets declared in `sql_targets:`).
The tool accepts only `query` plus optional `maximum_rows`; target, server, identity,
and credentials come from the contract and the selected Fabric Python
(`coop_fabric_python` / `Get-CoopFabricPython`; the extension finds it once per
session in the same places, `COOP_FABRIC_PYTHON` then the `ms-fabric-cli` pipx
venv, and starts PowerShell only when those miss). When the contract declares
`sql_targets:` (row SQ2), the executor connects to its ready default entry: a
direct kind (`azure_sql`, `fabric_sql_database`, `synapse_serverless`) connects to
the contract's `server` with that kind's connect timeout (60 s for Azure SQL, whose
serverless tier auto-pauses; 15 s otherwise) and mints only the
`database.windows.net` token; an `azure_sql` entry with `read_scale_replicas: true`
adds `ApplicationIntent=ReadOnly`. A discovered kind (`fabric_warehouse`,
`fabric_lakehouse`) runs the same Fabric REST discovery as the managed target, from
the contract's ids. A production entry is never selected, and a contract whose
default entry is unconfigured or invalid returns `target_invalid` before any mint.
A session launched when the contract named no SQL target and no Fabric SQL
endpoint, or whose launch sign-in failed (the launch prints one `live SQL sign-in
unavailable: <reason>` line), has no launch token at all; every native SQL tool
then returns `launch_identity_missing` (not `identity_mismatch`, which is reserved
for a signed-in account other than the launch one), and the tool text says to fix
the file or the sign-in and exit and start coop again, because `/new` re-reads the
contract but cannot mint the token the launch skipped. Without `sql_targets:` the executor falls back to the canonical project/managed MCP
snapshot as before. The `ok` result carries a `target` summary (`environment`,
`kind`, `database`; never the host). The contract's ready default entry decides what the
launch token helper mints, before the managed Warehouse MCP entry does: a kind that
names its host mints the `database.windows.net` audience and a discovered kind the
Fabric one, both for the contract's tenant chain, so an Azure SQL session has a
launch identity to pin to whether or not the Fabric MCP entry exists or its mint
would succeed (every consumer reads only the token's identity and mints its own
audience). Only a contract with no ready default entry leaves the mint to the
managed entry.
It never cascades from MCP automatically. It accepts one plain literal-`TOP` `SELECT`, rejects mutations,
batches, cross-database names, and unbounded reads before authentication, and returns
capped structured JSON. Its text shows the column names, then one JSON array per
row, up to the 12,000-character cap. Endpoint discovery uses Fabric's documented item APIs:
Warehouse `GET /v1/workspaces/{workspaceId}/warehouses/{warehouseId}` reads
`properties.connectionString`; Lakehouse
`GET /v1/workspaces/{workspaceId}/lakehouses/{lakehouseId}` uses the source Lakehouse
ID and reads `properties.sqlEndpointProperties.connectionString`. Returned item and
endpoint IDs/types are checked against the canonical target when present. Azure CLI
supplies separate in-memory Fabric REST and
`database.windows.net` tokens, both minted for the launch token's tenant (with no
launch token, nothing is minted); pyodbc uses only ODBC Driver 18 or newer, encrypted
connections, access-token attribute `1256`, bounded execution, and bounded per-value
and aggregate JSON materialization. The launcher resolves the selected interpreter in
a short subprocess and then starts that Python executable directly, so cancellation
targets the query process. SQL and tokens are
never placed in argv, config, disk, logs, or diagnostics. The exact fallback tool resolves the
same read scope as MCP (client, tenant, principal, environment, target) with its own
fixed 60-second bound (the MCP timeout setting does not apply to it),
and a plain read runs without a prompt on any environment. With a contract
`sql_targets:` section the guardrails resolve that scope from the trusted contract
snapshot (row SQ3; `docs/guardrails-reference.md`): the default entry, or the ready
entry the call's `environment` field names (`dev`, `test` or `prod`, or
`<env>@<set>` for an environment of a `sql_targets.named` set, such as
`dev@serverless` for a serverless pool beside the dev Warehouse; reads only, each
read as its environment, so a named `prod` is production). When the file declares
two or more targets, coop names them for the agent once per session.

### Dev safety net: before-definitions and undo (`lib/sql_definitions.py`, `lib/live-definitions.mjs`)

Change history's live rows carry, for a dev or test write that creates, alters or
drops a view, procedure, function, trigger or table, each object's definition
before and after the write, and `/history restore <id>` undoes the definitions
(never row data). The reader is `lib/sql_definitions.py`, a stdin/stdout helper
in the shape of `lib/sql_query.py`: `{"objects": [{"name", "kind"}], "environment":
"dev"|"test"|null, "timeout_seconds": 1..120}` in, `{"ok", "state", "target",
"definitions": [{"name", "exists", "kind", "definition", "note"}]}` out. It
resolves the target first (`sql_query.resolve_target`: the contract's ready
`sql_targets` entry the environment names, or the legacy managed Fabric
endpoint) and requires it to be labelled dev or test **before any token is minted
or connection opened**, as `lib/catalog_snapshot.py` does: a contract entry's own
label, or on the legacy path the managed entry's `_coop_target.environment`;
production, a blank or unknown label and an entry the contract lacks are refused
(`target_not_dev_or_test`, `target_invalid`). Only then does it connect through
`sql_query.open_connection` (the same tenant-pinned token and driver rules; a
connection that resolved to another target is `target_mismatch`), and runs only
fixed catalog `SELECT`s with bound names: `sys.objects` joined to `sys.schemas`
and `sys.sql_modules` for a module's text (the text the catalog snapshot writes;
a bare name is bound as `[name]`, so the server resolves it in the principal's
default schema as it did for the statement), `INFORMATION_SCHEMA.COLUMNS` for a
table under the catalog's own schema and name, rendered as the snapshot-shaped
`CREATE TABLE` (`[name] type [IDENTITY(1,1)] NULL|NOT NULL`, one column per
line; a target without `COLUMNPROPERTY` gets the same without identity). At
most 25 objects; the query timeout is `timeout_seconds` (the capture budget,
8 s when absent); definitions over 1 MB, a table whose columns the catalog does
not give (none, or over 1,000) and a name that is not a one- or two-part object
name (a `#temp` table, a three-part name) are answered per object with
`definition: null` and a note, the others still read; a definition the principal
may not view is `exists: true` with `definition: null`. The answer's `target`
names the label that was checked. No row data, credential, connection string or
server name is in the answer. `lib/live-definitions.mjs` runs it from the
guardrails with the Fabric Python found in the same places as `fabric_sql_query`
(`COOP_FABRIC_PYTHON`, the `ms-fabric-cli` pipx venv, then
`Get-CoopFabricPython`, whose answer is kept for ten minutes either way so a
machine without it pays no PowerShell start per write), under the capture
budget (`history.capture_seconds`, default 8; a stop ends the helper's whole
process tree, and a stopped turn ends the wait), checks that the reader reached
the write's own target (its database and environment; another one is a failed
capture), and fails open. The same module builds the undo (`undoPlan`,
`undoBatches`): `CREATE OR ALTER` from a module's before text, `DROP <kind>` for
an object that did not exist before, column-level `ALTER TABLE ... ADD <col>
<type> NULL` and `DROP COLUMN` for tables, and MANUAL for anything that could
lose data that existed before. Coop runs it through the Warehouse SQL MCP
(`execute_query`) after the person approves it in the restore card, one call per
batch (a module's `CREATE OR ALTER` is the only statement in its batch, as T-SQL
requires; the DROP and ALTER TABLE steps between two run together), so it meets
the same guardrails as any write; `docs/guardrails-reference.md` has the row
fields and the approval flow.

### Microsoft skills catalog

Official Microsoft skills resolve from `config/microsoft-skills.json` into
immutable generations under the effective Coop/Pi agent dir
(`catalogs/microsoft`). Launch reads `current.json` only and never networks.
Refresh is exact-commit, noninteractive, bounded, staged, validated, and
fail-soft: a last-known-good generation keeps launch working when offline.
Each approved skill has a committed tree SHA-256. Every launch recomputes the
actual exported tree receipt and full generation content address, and rejects
pointer, repository, revision, path, receipt, or generation rewrites that do not
match that committed authority.
Baseline loads Microsoft KQL, Microsoft Docs, and every skill in the pinned
skills-for-fabric catalog (v0.3.18) when a contract turns Fabric skills on,
including `sqldw-cli` for Fabric Warehouse and Lakehouse SQL (its authoring,
consumption and operations guidance in one skill; the older
`sqldw-operations-cli` name no longer exists) and `sqldb-cli` for Fabric SQL
database (`fabric_sql_database` in `sql_targets:`). Neither covers Azure SQL
Database or Synapse serverless outside Fabric: for those kinds the resolved SQL
standards (fed into context at launch) and the `coop-workflow` guidance are the
authority, and no Microsoft skill is substituted (master plan section 8 item 6,
row SQ6).

### Offline data documentation evidence

`data_doc lineage` and `data_doc impact` preserve the companion's complete JSON in
tool details, including coverage, trust and source provenance. The text names the
observed links and their evidence state; zero observed neighbors never proves zero impact
outside the parsed scope. Older companion output without evidence remains unknown.
A failed scan/build and a read-only `check` do not claim newly generated artifacts.
Startup announces a graph only when `graph.json` exists and points to object pages
only when a manifest exists.

The companion selects `COOP_DATA_DOC_CONFIG` first (including a missing authoring
path), then searches the working directory and its ancestors. Coop uses the same
resolved config path, including symlinks, for output discovery and wizard path
pickers. Relative source/output paths belong to that config's parent directory.
The existing setup wizard uses UTF-8 JSONL in both directions through pipes;
portable tests exercise a non-UTF-8 Python stream, while native Windows terminal
and PowerShell 5.1 qualification remains a release acceptance requirement.
SQL sources are optional and may be partial; live discovery remains Coop SQ.
