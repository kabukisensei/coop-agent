# coop-guardrails

Runtime **enforcement** of Cooptimize's governance rules — the coop-native
replacement for the third-party `@aliou/pi-guardrails` (which was pinned to the old
`@mariozechner` Pi). Loaded at launch via `pi -e` (nothing to install).

`docs/guardrails.md` is the **advisory** system prompt (it asks the model to behave).
This extension hooks the agent's **tool calls** and actually **enforces** the rules
the model could slip on. It enforces the *agent's* tool calls — **your own shell is
never intercepted**.

## What it enforces

| Rule | Behavior |
| --- | --- |
| **Never commit source** | Blocks a `git commit` whenever staged files, or files an earlier git command in the same call would stage, include anything outside the allow-listed docs/logs/site paths. A git verb that is not a pure read (`update-index`, `apply --cached`, `reset`, `read-tree`, `for-each-repo`, `difftool`, …) fails closed, and so does a read that carries a command-running option. Any prefix of `--upload-pack`, `--receive-pack`, `--exec` or `--exec-path` counts, with `=` or a separate argument (`--u`, `--upl`, `--ex`, `--e`), and so does any prefix of `--ext-diff`, `--textconv` (not the exact `--text`), `--open-files-in-pager` (`-O`, `--op`) or `--config-env`. An ambiguous prefix is not a read. `git status --u` is not a read (`--u` is also `--upload-pack`); `--un` still is. `git fetch --t` and `git branch --t` stay reads. A config change (`-c`, any prefix of `--config-env`, `git config` without a `--get` / `--list` read) is not a read either. `git apply --check` does not apply unless `--apply` is also present. When the verb can change the index and the work tree already shows source, the commit is blocked because the index may change; the reason does not name a file the commit might not include. `git checkout -b`/`-B <name>` and `git switch -c`/`-C <name>` with no pathspec and no start-point do not touch the index. A merge `git pull` asks, because those commits are not fetched yet. Git honours the last `--ff` / `--no-ff` / `--ff-only` and the last `--rebase` / `--no-rebase` / `-r`; only a final `--rebase` or `--ff-only`, with no `-c` and no prefix of `--upload-pack` or `--config-env`, skips that ask. An unknown subcommand may be an alias defined in the same command, so it asks. Policy comes from a per-session snapshot of the `repositories:` entries in `.coop/project.yml` (`agent_allowed_to_commit` / `agent_never_commit`), resolved from the session directory so sibling repositories inherit their configured rules (plus conservative defaults: `docs/`, `site/`, `data-docs/`, `data-docs-site/`, any `*.md`). Editing the contract mid-session never weakens the active policy; `.coop/project.yml` itself is not agent-committable. The agent may still commit docs/logs/site; a human commits source. |
| **Destructive commands** | Confirms (via a dialog) before `rm -rf`, `git push --force`, `git reset --hard`, `git clean -f`, and `DROP`/`TRUNCATE` SQL. Declining blocks the command. |
| **Fabric writes from the shell** | Confirms before `az rest` with a non-GET method, `fab api -X post|patch|put|delete`, and mutating `fab` subcommands (`deploy`, `mkdir`, `rm`, `set`, `import`, `job`, ...), which the official Microsoft Fabric skills use for item create/update/deploy/delete. Reads pass. |
| **fabric-cicd deploys** | Reads the Python a shell or PowerShell command runs (and the local modules it imports) for `publish_all_items`, `unpublish_all_orphan_items` or `deploy_with_config`. Dev or test asks every time; production, or a run that names no target, is blocked. |
| **Power BI Desktop reloads** | Reads `powerbi-desktop status` before `powerbi-desktop reload` and before a `powerbi-report-author preview` that reloads the live Desktop window (bare, `--reload`, `--reload-with-model`; `--status`, `--screenshot`, `--close` and `--host service` pass). The bridge's reload discards unsaved Desktop edits unconditionally, so an instance with `hasUnsavedChanges: true` asks first (headless: blocked), and an instance coop cannot verify (no status, not connected, pid missing, flag unstated) is blocked. The instance is picked by `--pid`, else by the preview's `.Report` folder, else every connected instance must be clean. |
| **Secret files** | Confirms before the agent reads/edits/writes a secret-looking file — `.env` (not `.env.example`), `*.pem`/`*.key`/`*.p12`, `id_rsa`/`id_ed25519`, `credentials`, `.npmrc`, `secrets.*`. Declining blocks. |
| **Live environment reads** | Reads never ask on any environment, production included; each is audited with its environment. Metadata, schema and artifact-code inspection run everywhere too. Query/execute calls coop cannot confirm as reads, exports and downloads still ask. |
| **Mutating MCP actions** | Confirms create/update/delete/deploy/publish-looking Fabric, Power BI, and proxied MCP calls. |
| **Production writes** | Runs SQL DDL/DML on a production target, Power BI Modeling edits after a production connection, and Fabric or shell writes that name production only with a person's separate, time-limited go-ahead for that client, and then each one asks a yes/no at the desk; without it they are blocked. Never session-wide, never headless, never from the phone; every attempt is audited. A session can never give itself the go-ahead. |

When a tool call is blocked, the model receives a `reason` explaining why and what to
do instead (e.g. "unstage source and let a human commit").

## Design

- **Fail closed for enforcement exceptions.** Headless mutations/destructive
  commands and ambiguous Git wrappers block. An exception escaping enforcement,
  including a throwing/rejected approval dialog, blocks the affected call with a
  fixed reason that excludes exception text. It cannot approve a write.
- **Optional display/logging remains best-effort.** A failed audit write or status
  notification does not change the enforcement decision or crash Pi.
- **Interactive confirms only.** Approval-required actions fail closed when no
  confirmation UI is available. The never-commit-source block needs no UI and
  always applies.

Audit command gates persist fixed classifications instead of command text or
arguments. The status command also suppresses legacy command details when displaying
history, without rewriting or deleting existing records. Historical raw audit files
may still contain command text and are not sanitized exports.

## Toggle & inspect

- Disable governance confirms/blocks: `COOP_NO_GUARDRAILS=1`.
- Show Pi's own update banner for maintainer diagnostics: `COOP_SHOW_UPSTREAM_UPDATE_NOTICES=1` (read by the Coop launcher).
- `/approvals [revoke]` — what this session may do without asking (edit approvals, the production unlock), whether enforcement is on, and the last decisions; `revoke` ends the session grants.

## Live reads

Reads need no approval on any environment, production included; only changes ask, and each write question shows the exact SQL (or MCP call), its target and its effect. A plain SQL read through the COOP-managed `fabric-sqlendpoint` entry or the native `fabric_sql_query` tool takes its environment from coop's own configuration, never from tool arguments, and is audited without SQL, arguments or results. A managed entry coop cannot vouch for, and query/execute calls coop cannot classify, ask every time. Detail: `docs/guardrails-reference.md`, Live environment reads.

## Implementation

A `pi.on("tool_call", …)` handler (returns `{ block, reason }` to deny) hands every
call to one `enforce()`, which runs `RULES` in their declared order until one
decides. Each rule answers with one `Decision`: pass (not its call, or cleared for
the next rule), allow (the call runs, no later rule looks) or block (with the
reason). The native rules each own a tool (`codemode`, `mcpScript`, `powershell`,
the file tools, `sql_source`, the live-metadata tools, then every other native or
MCP tool); the shell rules run in sequence over the one alias-expanded command
(production unlock, secret files, environment dumps, Azure sign-in, git commits,
sqlsc, destructive commands, Fabric writes, Desktop reloads). Every question goes
through `Session.ask()`, the one dialog site: it fails closed without a UI, offers
a session approval when the rule names a key, writes the audit row and turns a no
into a block. The classifiers the rules call (`dangerLabel`, `mcpEditLabel`,
`sqlscShellRisk`, …) are pure functions over the call, tested one by one. The
never-commit-source check runs `git diff --cached --name-only` with
`core.quotePath` off (a non-ASCII path stays the path, not a quoted C escape)
and classifies staged paths; the destructive check is a conservative set of
command patterns.
