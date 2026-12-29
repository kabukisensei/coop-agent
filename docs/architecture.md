# Cooptimize Agent — Architecture

`coop` is a **branded layer on top of Pi** (`@earendil-works/pi-coding-agent`). It
is **not a fork**. `bin/coop.ps1` is a thin PowerShell dispatcher (launched by
`bin/coop.cmd`, or by the Git Bash forwarder `bin/coop`) that launches `pi` with
Cooptimize skills, prompts, theme, a governance system prompt, and companion
extensions, and shells out to the standalone Coop tools and the Microsoft Fabric
CLI. Everything Cooptimize-specific lives in this repo and is layered onto a
stock Pi install — so Pi can be updated underneath `coop` without merge pain.

## Isolation

coop runs Pi against its own agent dir (`~/.coop/agent`; override with
`COOP_AGENT_DIR`) via the `PI_CODING_AGENT_DIR` env var, so only Cooptimize's
curated extensions/settings/theme/MCP load — your personal `pi` (its extensions,
themes, splash) stays untouched. Your login (auth/models) is shared in from
`~/.pi/agent`; settings/extensions/MCP are isolated. Provisioned by
`coop install`/`coop sync`. Disable with `COOP_NO_ISOLATE=1` (`true`, `yes`, `on`).

One profile root (master plan S3). `COOP_DIR` is the **parent** of `.coop`: the
profile dir is `$COOP_DIR\.coop` (default `~/.coop`) and holds `config`,
`user.json`, `agent\`, `support\`, `backups\`, `drafts\` and `devops\`. The agent dir Pi
actually loads is one chain everywhere: `PI_CODING_AGENT_DIR`, else
`COOP_NO_ISOLATE` truthy → `~/.pi/agent`, else `COOP_AGENT_DIR`, else
`<profile dir>\agent`. The helpers are `Get-CoopProfileDir` / `Get-CoopConfigFile` /
`Get-CoopUserProfileFile` / `Get-CoopPiAgentDir` / `Get-CoopEffectiveAgentDir` in
`lib/common.ps1`, `lib/coop_paths.py` for the Python scripts and `lib/paths.mjs`
for the Node tools and extensions; no script builds these paths inline.

Three places (F2, Aaron 2026-10-20). coop's folder model is fixed and named the
same way everywhere coop speaks: **this machine** (`%ProgramData%\coop`, `/etc/coop`
elsewhere: the program's shared files, the standards, the person's name and
preferences), **this client** (`%USERPROFILE%\.coop`; one Windows user is one
client: sessions, memory, backups, drafts) and **the repository** (`<repo>\.coop`:
the team's project file, client skills and prompts). The standards root is
`<machine dir>\standards` when that folder exists and this process can write it
(`coop sync` creates it when it can, no prompt), else `<profile dir>\standards`;
`COOP_STANDARDS_ROOT` still names the canonical checkout for tests, and
`canonical\` and `snapshots\` sit under the root (`standardsLocation` /
`Get-CoopStandardsLocation` / `standards_location`). Backups and drafts are
`<profile dir>\backups\<repository>\` and `<profile dir>\drafts\<repository>\`,
where the repository name is the project file's `repositories` key for the git
root holding the file, else the git root's folder name (`backupDirFor` /
`draftsDirFor`, `Get-CoopBackupDir` / `Get-CoopDraftsDir`, `backup_dir_for` /
`drafts_dir_for`); the launcher exports them as `COOP_BACKUP_DIR` and
`COOP_DRAFTS_DIR`, the guardrails never ask for a write under either, and
`coop doctor`'s Folders section and the window's Project pane (`coop:folders`)
show all of it. Task logs stay in the repository.

## Layers

1. **`coop` (orchestrator).** `bin/coop.ps1` resolves `COOP_ROOT`, dot-sources
   `lib/common.ps1`, exports `PI_CODING_AGENT_DIR` to point Pi at coop's isolated
   agent dir (`~/.coop/agent`; see **Isolation** above), runs a **launch-time
   extension-skew preflight** (refuses a `pi` that is not the release manifest's
   pin, with the pin-back command, so the extension tree never follows an unpinned
   Pi — `COOP_ALLOW_UNPINNED_PI=1` for a deliberate `--edge` Pi; checks the Pi
   agent against every installed extension's `@earendil-works/pi-ai` requirement —
   aborts with clear guidance if the agent is too old for an installed extension,
   and auto-realigns a merely-stale extension tree; bypass the whole preflight with
   `COOP_SKIP_EXT_CHECK=1`), runs the **Azure sign-in
   preflight** (client tenant from the project's `fabric.tenant_id`, else
   `~/.coop/config` `azure.tenant_id`; checks the Fabric token, then the Power BI
   token; in an interactive console an authentication failure opens a bounded
   `az login --tenant <id>` with no question; any failure prints one line and the
   launch continues; a success is cached for 30 minutes in `<agent-dir>/.az-ok`;
   a failure is cached for ten minutes in `<agent-dir>/.az-fail` while the
   tenant, login eligibility, platform and watched CLI profile files match.
   Reopening repeats the remedy for the last failure in the terminal and
   window. `coop onboard` clears the failure. `COOP_SKIP_AZ=1` skips the check), then `exec pi …` with the branded resources
   attached. It also dispatches the
   subcommands (`doctor`, `update`, `install`/`bootstrap`, `sync`, `data-doc`,
   `fabric`, `version`, `help`) and aliases Pi
   management (`coop list/config/add/remove/pi`) so `coop` is the only command a
   user types. Any unknown subcommand or flag is passed straight through to `pi`.

2. **Pi (engine).** The actual coding agent: conversation loop, tool execution,
   sessions, MCP wiring, extension host. `coop` never modifies Pi; it configures
   it at launch via flags (`--append-system-prompt`, `--skill`,
   `--prompt-template`, `--theme`, `-e <extension>`).

3. **Cooptimize resources loaded into Pi at launch** (see `bin/coop.ps1` →
   `Build-CoopPiArgs` / `coop launch-spec --json`):
   - **Guardrails system prompt** — `docs/guardrails.md`, *appended* (not
     replacing Pi's prompt): read-only-first, plan-and-approve, never commit
     source, MCP read-only, never expose secrets.
   - **Skills** — `skills/`, including `coop-workflow` (the principles-first
     Cooptimize workflow) that the task skills run inside: `data-doc-analysis`, `power-bi-impact-analysis`,
     `fabric-workspace-review`, `add-silver-columns` (adds source columns to
     Silver through the client's Schema Manager, from the project file's
     `warehouse_manager` block), `fabric-apps` (builds and deploys a Fabric App
     with Rayfin to the dev workspace), `daily-logger`, and `git-helper` (drafts Conventional-Commits
     messages + PR descriptions from the diff — drafts only, never commits) —
     plus a subordinate, pinned official Microsoft skills catalog refreshed by
     `coop sync` and resolved locally at launch.
   - **Prompt templates** — `prompts/` (per task skill: `discovery`,
     `fabric-architecture-review`; plus workflow prompts
     `spec-first`, `annotate`, `handoff`, and `pr-description`; the Start menu's
     task guides `new-fact`, `new-dimension`, `clean-model`, `dax-measure`,
     `new-load`, `model-table` and `clean-unused`; the native
     `/setup-docs` and `/impact` commands and the `daily-logger` skill cover what
     the retired `setup-docs`, `impact-analysis`, `daily-log` and `weekly-log`
     prompts restated).
   - **Theme** — `themes/cooptimize.json` (brand palette: navy `#00416B`,
     forest `#42783C`, olive `#82AA43`, lime `#B2D235`, red `#EF412D`).
   - **`coop-powerline` extension** — `extensions/coop-powerline/`: coop's OWN
     footer and splash, plus rotating feature tips and easter eggs (`COOP_VIBES_DIR`,
     `COOP_SPLASH_FILE` are exported for it). coop does **not** use a third-party
     powerline footer (pi-powerline-footer was removed: its welcome overlay
     couldn't be disabled, Nerd Font glyphs showed as `?`, and it duplicated the
     bar). The footer shows `⬢ Cooptimize v<version> · <branch>` on the left and
     `<model> · ctx N% · tokens · $cost · <plan usage limits>` on the right, in
     plain text + common Unicode (no Nerd Font glyphs). It surfaces other
     extensions' status text (e.g. pi-better-openai's plan usage limits /
     5h+7d windows) via `footerData.getExtensionStatuses()`, so everything is in
     one clean bar. The splash is the truecolor block-art Cooptimize logo
     (uniform-padded, width-robust; `assets/splash.ansi`).
   - **`coop-tools` extension** — `extensions/coop-tools/`: registers the native
     LLM-callable tools `data_doc`, `bpa_review` (Tabular Editor BPA), the
     governed `fabric_sql_query` fallback, `sql_impact` (`lib/sql_impact.py`:
     three fixed catalog queries for one object's dependents, references and
     columns on the contract's dev/test SQL target), `catalog_snapshot` and
     `schema_compare` (`lib/schema_compare.py`: coop's sides, identity and
     choices over the pinned `coop-schema-compare`, which reads the two
     catalogs, live or from the repo's `.sql` files, and writes the sorted
     diff and the ordered promotion script under `.coop/schema-compare/`,
     applied by nobody but a person) and `sql_source` (`lib/sqlsc.mjs`: the `coop-sqlsc` CLI for
     SQL source control, off until `/sql-source on`; checkouts as `coop-agent:<user>`,
     commits with approval, never a push), which shell out and return
     JSON the model reasons over. SQL/DAX/semantic-model standards need no tool: at launch
     `lib/standards.mjs` resolves the active coop-standards wiki articles and the
     extension feeds them into every such task, and the agent self-checks its diff
     against them before presenting a change. `data_doc` takes
     a `command` (`scan` / `build` / `check` / `lineage`); `lineage <object>
     [depth]` returns one object's upstream/downstream + relationships as JSON
     from the built graph, so the agent grounds a change in real lineage instead
     of guessing. A `before_agent_start` hook injects an agent-visible,
     human-hidden (`display:false`) note — once per folder — telling the agent to
     consult that lineage **before** touching any SQL/DAX/semantic-model object;
     it stays silent when no built docs exist (the built docs are an aid, not a gate; the one gate is the live catalog (master plan SQ8): before a SQL object is edited, `sql_impact` must have been asked when a live dev/test target can answer).
     The same hook hands the agent the Warehouse target the project contract
     pins, so a simple read goes straight to `fabric-sqlendpoint` with the
     contract ids instead of rediscovering them (silent without a contract target).
     The extension also hosts the in-agent project contract wizard
     (`/setup-project` and the on-demand Start Here menu)
     plus the `coop-data-doc` setup wizard built on
     Pi's native dialogs (the on-demand `/setup-docs` command and the explicit
     *Document my data* `/start` action), since coop-data-doc's own
     questionary wizard can't be driven from a non-TTY child. The wizard drives
     coop-data-doc's authoritative questionnaire over its JSONL bridge, and
     coop-data-doc (the companion tool) owns `coop-data-doc.yml`: coop never
     writes that file itself. (The `setup-docs` skill + prompt reach the same
     questionnaire; terminal and in-agent setup both end at the same file.)
   - **`coop-profile` extension** — `extensions/coop-profile/`: injects the local
     Coop user profile (`user.json`, written by `coop onboard`) as a small hidden
     instruction at session start, so the agent addresses the member by name and
     in their preferred style without the profile ever appearing in the chat.
     The per-user file is filled field by field from the machine-level
     `%ProgramData%\coop\user.json` (`coop onboard --machine`, master plan P1;
     `lib/user-profile.mjs`), which holds only a name and a communication
     preference for VMs with one Windows user per client.
   - **`coop-codemode` extension** — `extensions/coop-codemode/`, loaded on Pi
     1.x only: Pi's own codemode (scripts that call the session's tools) with
     script calls to outside models off and the mode fixed to `on`. It replaces
     Pi's built-in codemode; `coop-guardrails` checks every call a script makes
     and blocks any other codemode.
   - **`coop-router` extension** — `extensions/coop-router/`, loaded on Pi 1.x
     only: registers the `coop/auto` virtual model (master plan R1) over the
     OpenAI Codex models coop already signs in to. Rules, never a classifier:
     a large model plans, a smaller one implements after the first edit and
     writes the summaries; the phase is router state on the session branch.
     It also picks the session default: a new session starts on the newest
     Codex `sol` unless the person picked another model, which is remembered
     in `coop-model.json` in the agent dir.
     Opt in with `/model coop/auto`; the footer shows the routed model
     (`auto → gpt-5.6-luna`); `/router` shows the model per tier. No new
     vendor, nothing new leaves the machine.
   - **`coop-guardrails` extension** — `extensions/coop-guardrails/`: **enforces**
     governance at runtime via a `tool_call` hook (blocks the agent committing
     source; confirms destructive commands). Complements the advisory
     `docs/guardrails.md` system prompt. Approval-required actions fail closed
     headlessly; enforcement exceptions block the affected call with a fixed reason.
     Optional audit/display failures remain best-effort. Command audit records use
     fixed classifications, not raw command arguments. Central and dynamic MCP
     wrappers use the same target/argument normalization for mutation, SQL and
     bounded session-grant checks. `COOP_NO_GUARDRAILS=1` disables.

4. **Pi extensions installed from npm** into coop's isolated agent dir
   (the `extensions` list of `config/release-manifest.json`, the one manifest,
   with their transitive dependencies in `config/extensions-lock.json`, which
   `coop sync` installs with `npm ci` so every machine on a release runs the same
   tree). Pi's own dependencies are pinned the same way: `config/pi-lock.json`
   is the lockfile for a one-dependency package whose dependency is the
   manifest's Pi, and after `npm install -g` of the pin, `coop install`, `coop
   update` and the window package build apply it with `lib/pilock.js`
   (`npm ci` beside Pi, the tree moved into Pi's `node_modules`, a marker with the
   lock's hash), so a later upstream publish cannot change what a release
   installs; `coop doctor` reports drift from it (row U3). One convergence path
   (master plan S2): `coop install` and `coop update`
   converge Pi, the pipx tools, the Fabric CLI and the npm authoring tools through
   the same `lib/common.ps1` functions (`Get-CoopFleetPlan` reads the manifest;
   `Invoke-CoopPiConverge` / `Invoke-CoopPipxConverge` /
   `Invoke-CoopFabricCliConverge` / `Invoke-CoopNpmToolConverge` probe, skip at
   the pin, else install) and leave the extensions to the `coop sync` child both
   run, where `Sync-CoopExtensionFleet` is the one `pi install` path (pins,
   lockfile, pi-ai/pi-tui alignment, postconditions). The extensions are:
   - `pi-mcp-adapter` — wires the managed MCP servers (Fabric and Microsoft
     Learn read-only; the rest approval-gated).
   - `pi-hermes-memory` — persistent memory, session search, secret scanning.
   - `pi-better-openai` — plan usage limits (5h / 7d windows), surfaced in
     coop's own footer via `footerData.getExtensionStatuses()`. `coop sync`
     pins its `footer.mode` to `status` (its `replace` default would wipe
     coop's footer).
   - `pi-web-access` — web search, URL fetch, GitHub clone, PDF/YouTube/video
     understanding (read-only; complements the Microsoft Learn MCP). A fresh
     session shows only its small `web_enable` tool; the model calls it to load
     the web tools when it needs them.
   - `@juicesharp/rpiv-ask-user-question` — lets the model put a structured,
     typed-option question to the user instead of guessing (fits consent rounds).
   - `@juicesharp/rpiv-todo` — gives the model a `todo` tool and shows the task
     list above the prompt (Alt+T collapses it, `/todos` prints it). The extension
     saves a `rpiv-todo-state` entry on the active session branch for each
     change. The window and phone rebuild the panel from live `todo` results
     because the TUI widget does not cross Pi's RPC. On resume they use
     `get_messages` and check the active branch in `get_tree` if compaction or
     a codemode call could have hidden the last result (`desktop/renderer/todos.mjs`).
   - `@xl0/pi-lovely-rename` — names an unnamed session after three user turns
     (`/rename` regenerates; a manual `/name` always wins). The name shows in
     coop's footer and terminal title.

   The list is exactly the manifest's `extensions` object; nothing optional ships
   beside it. *(`@aliou/pi-guardrails` was dropped — pinned to the deprecated Pi
   and superseded by `coop-guardrails`. `context-mode` was dropped in U1: its
   `ctx_*` tools ran shell commands outside the guardrails' checks; `coop sync`
   removes it from existing installs.)*

   `pi-powerline-footer` is **not** used — coop renders its own footer/splash via
   `extensions/coop-powerline` (see layer 3).

5. **Standalone tools** (pipx, on PyPI) — invoked two ways: by the `coop`
   subcommands and by the native `coop-tools` extension, both via CLI with the
   exact contracts in [`tool-contract.md`](./tool-contract.md):
   - `coop-schema-compare` — the schema compare as a standalone command
     (`compare`, `snapshot`, `diff`) over live databases, `fabric://` names,
     snapshot folders and repo folders; installed at the manifest pin for people
     and CI pipelines, and the one compare engine: the native
     `schema_compare` and `catalog_snapshot` tools run it as a child process
     (`lib/compare_tool.py`) after coop has resolved the contract `sql_targets`
     entries and minted its own tokens, so the guardrails' audit and coop's
     identity rules stay coop's.
   - `coop-data-doc` — SQL + Power BI documentation and lineage.
     `scan` → `graph.json`; `build` → `manifest.json` + Markdown docs + portal;
     `lineage <object> [--depth]` → one object's up/downstream + relationships as
     JSON (read from the built graph). Degrades to non-interactive when run with
     no TTY (e.g. under the agent) — building everything that resolves rather than
     prompting — and exposes non-interactive twins of its wizard for agents/CI
     (`folders` / `set-folders`, `show-config` / `config-set`, `resolve` /
     `resolve-apply`).
   (`coop-sql-review` and `coop-dax-review` were retired in ST1: their rules now
   live in the coop-standards wiki articles coop writes against.)

6. **Microsoft platform tooling:**
   - **`fab`** — the Microsoft Fabric CLI (`ms-fabric-cli`). `coop fabric …` is a
     pass-through. NOTE: the Python `fabric` package ships a *different* `fab`
     (Python SSH / Paramiko) — a real `PATH` collision that `coop doctor`
     detects and warns about.
   - **`fabric-cicd`** — a Python **LIBRARY** (no CLI). coop installs it via
     `pipx inject ms-fabric-cli fabric-cicd` so `fabric_cicd` is importable in the
     Fabric CLI's environment; it's used in deployment scripts (`import
     fabric_cicd`, **validate-only by default**), NOT as a `fabric-cicd` command.
     `coop doctor` checks it's importable. Deploy is an approval-gated action.
   - **Tabular Editor CLI** — the cross-platform `te` CLI, optional and not
     auto-installed; found on `PATH` or through
     `tools.tabular_editor_cli.executable_path` in `.coop/project.yml`.

7. **Approval-gated MCP servers** (all optional; `coop` runs without them). Generated as
   manifest-pinned, COOP-managed entries in coop's isolated agent dir
   (`~/.coop/agent/mcp-adapter.json`) by `coop onboard` / `coop sync`, and
   re-targeted at every launch to the contract above the folder coop starts in
   (each launch runs on its own copy for that folder, `~/.coop/agent/mcp/<key>.json`,
   so several coops on different folders never share one target):
   - `fabric` — `@microsoft/fabric-mcp` (AzureCliCredential).
   - `powerbi-modeling-mcp` — `@microsoft/powerbi-modeling-mcp --start --readwrite
     --accept-eula`, the only Power BI MCP (the EULA that flag accepts, and every other
     component's license, is listed in `NOTICE.md`). Reads run freely; the guardrail classifies
     each call's `request.operation` and asks before any edit (#159). (`powerbi-mcp-server`, the former `powerbi` entry, is
     retired: it ignores `--readonly` and exposes `refresh_dataset`, a write, #93.
     `coop sync` removes the entry it generated; `coop doctor` warns about a
     user-owned one.)
   - `azure-devops` — `@azure-devops/mcp <org>` (organization-gated).
   - `microsoft-learn` — `learn.microsoft.com/api/mcp`, a direct Streamable HTTP
     entry the adapter speaks itself (no bridge package)
     (always-current Microsoft docs).

   `coop` **never** performs write/create/update/delete/deploy/publish MCP
   actions without explicit approval, regardless of server capability.

8. **The coop window (`coop desktop`, master plan D1b).** A second front end
   over the same Pi, not a second agent. `coop desktop` runs the launch
   preflight, prints nothing new into Pi's arguments, and hands the window a
   launch spec (`coop desktop --print-spec` shows it): node, Pi's entry, the
   folder, and the exact `Build-CoopPiArgs` arguments and environment that
   `coop launch-spec --json` reports. The window (`desktop/`, Electron, loaded
   in place like the extensions) runs `node <pi entry> --mode rpc <args>` with
   no shell and draws Pi's RPC events: a timeline, the extension dialogs
   (every guardrail approval and wizard), pickers, sessions and four themes.
   Its renderer is sandboxed (context isolation, no Node, a strict CSP, only
   `coop://app` files) and reaches the main process through a fixed IPC list
   that rebuilds every RPC command field by field
   (`desktop/lib/rpc-commands.mjs`). It never passes `--approve`, so a work
   repo's own `.pi` files load only after a saved `/trust` decision, as in any
   non-interactive Pi mode. Electron is pinned in the release manifest
   (`desktop.electron`) and installed from `config/desktop-lock.json` into
   `~/.coop/desktop/runtime` on first use; the window's own settings live in
   `~/.coop/desktop/data`. Closing the window ends Pi and every process it
   started. The **coop window package** (master plan D1c) is the same `desktop/`
   code packed by electron-builder into an unsigned NSIS installer, installed
   once per machine under `%ProgramFiles%\coop` since F3 (`perMachine`,
   `allowElevation`; `desktop/installer/electron-builder.cjs`, staged by
   `desktop/scripts/build-installer.mjs`: `desktop/`, the `lib/*.mjs` modules it
   imports, the vibes, the splash and the icon in an asar, pdf.js and its reader
   script unpacked beside it, the September fuse policy applied). Since D1d it
   also carries, as electron-builder `extraResources`, `resources\runtime`
   (the pinned Node from nodejs.org, `desktop.node` in the manifest, without
   the zip's `npm.ps1`/`npx.ps1` so PowerShell's `& npm` reaches `npm.cmd`; an
   npm prefix with Pi and the manifest's npm tools; the extension tree installed
   from `config/extensions-lock.json`, both trees pruned of type declarations,
   `dist-types` and source maps; and `coop-runtime.json` describing them)
   and `resources\coop`, a snapshot of this repository without tests, desktop
   sources and history. Started from its shortcut it has no spec, so it runs the
   bundled `coop desktop --app <its exe>` (`desktop/lib/bootstrap.mjs`, falling
   back to a terminal `coop.cmd`); coop.ps1 starts the exe again with the spec,
   and that process hands it to the first through Electron's single-instance
   lock. The bundled coop.ps1 detects the runtime by location
   (`Initialize-CoopBundledRuntime` in `lib/common.ps1`, override
   `COOP_BUNDLED_RUNTIME`): it prepends the Node dir and the npm prefix to
   `PATH`, sets `npm_config_prefix`, runs `scripts/install.ps1` in the console
   on the first launch while the extension lock is pending, and
   `Sync-CoopExtensionFleet` seeds `~/.coop/agent` from the bundled tree
   (`Restore-CoopBundledExtensions`) instead of running `npm ci`. Child
   processes cannot read an asar, so the package runs the standards reader on
   the bundled snapshot. `coop.exe --doctor` prints one JSON line and exits; the
   `installer (Windows)` CI job builds the installer, installs it silently, runs
   that, runs the bundled `coop.ps1 version`, checks that PowerShell's `& npm`
   answers from the bundled `npm.cmd` and that every bundled path fits Windows'
   limit, checks the machine install's shim, PATH entry, marker and scheduled
   task, runs the auto-update dry run, and uninstalls
   (`desktop/scripts/verify-installer.mjs`; `verify-upgrade.mjs` installs the
   previous release per user first and proves the new installer replaces it).
   The installer's `customInit` (`desktop/installer/resources/installer.nsh`)
   removes an older per-user package, `customInstall` runs the snapshot's
   `scripts/machine-install.ps1`, which writes the `coop` shim
   (`%ProgramFiles%\coop\bin\coop.cmd`, deferring to an account's own
   `%LOCALAPPDATA%\coop\bin\coop.cmd`), adds it to the machine PATH, writes
   the marker `resources\runtime\machine-install.json`
   (`Test-CoopMachineInstall` in `lib/common.ps1`) and registers the "coop
   update" scheduled task: SYSTEM, highest privileges, daily at 03:00 repeating
   hourly for a day, at logon, start when missed, only with a network, a 30 minute
   limit. The task runs `scripts/auto-update.ps1` standalone: it reads the
   newest release from the GitHub API (or the `releases/latest` redirect),
   downloads the exe whose SHA-256 the release's installer report names, waits
   while a process from the package is open, runs the installer with
   `/S /allusers --updated /D=<dir>` (`--updated` is electron-builder's update
   flag: the previous version's uninstaller keeps the all-users "coop"
   shortcuts and every account's taskbar and Start pins instead of deleting
   and un-pinning them), and writes `%ProgramData%\coop\update-state.json`
   (`schema_version`, `last_run`, `last_result`, `installed_version`,
   `pending_version`, `latest_version`, `release_url`) and
   `%ProgramData%\coop\logs\update.log` (trimmed under 1 MB). It never writes
   under any account's `~/.coop`. `Write-CoopUpdateLines` (called from
   `Initialize-CoopLaunch`) compares the installed version with the account's
   `~/.coop/last-seen-version` and the state file, and prints the one line
   about an installed or waiting update, also into the window's notices; `coop
   update` and `coop doctor` read the same state file. The per-account tools
   follow the package by themselves (`Write-CoopToolsFollowLines` and
   `Start-CoopToolsFollowAtLaunch` in `lib/common.ps1`, called from
   `Initialize-CoopLaunch` and once Pi or the window is started): on a machine
   install the launch compares the account's setup marker
   (`~/.coop/desktop/window-setup-version`, the package version plus the
   manifest hash) and the record `~/.coop/desktop/tools-follow.json` with the
   package (`Get-CoopToolsFollowDecision`, pure: clone, first-run, current,
   running, wait, due). The tools are judged by the manifest hash alone
   (`Get-CoopStampToolsKey`; the record carries it as `tools`): a release that
   moved no pin leaves them current under the new version, so only the sync is
   pending, no worker starts, and `coop update --check` agrees with `coop
   update`. When the account is behind the launch says so once and starts
   `scripts/tools-follow.ps1 -Run` detached in the built-in PowerShell, hidden
   and below normal priority. The worker (`Invoke-CoopToolsFollowRun`) runs the
   fleet plan's pipx tools and the Fabric CLI with its runtime libraries
   through the same convergence functions install and update use, leaves a tool
   a running process holds (`Get-CoopToolsInUse`) as it is when it and the
   libraries injected into its environment (`Get-CoopDriftedToolLibraries`:
   pyodbc in coop-data-doc, fabric-cicd and pyodbc in the Fabric CLI) are at
   their pins and skips it as busy when any is behind, records the outcome, and on a clean
   run writes the setup marker when this version's refresh (the window's sync)
   already ran for the account (`~/.coop/desktop/window-sync-version`); the
   next launch tells the outcome once. One claimant or worker runs at a time
   per profile (a named mutex, the pattern of the extension tree's; a fresh
   claim with no pid yet counts as a worker starting for two minutes). A failed
   or busy run is retried at a launch after an hour, doubling per attempt up to
   a day. Pi and the npm authoring tools (the package's bundled npm prefix,
   D1d) and the extension tree (the sync's) are not touched; an account with
   nothing recorded gets the window's full first-launch setup instead (a worker
   run by hand there says first-run and writes nothing); a
   developer clone does nothing. Whatever writes the setup marker
   (`Set-CoopBundledSetupDone`: install, update, the window's sync, the worker)
   removes a record for other tool pins, so an old "ok" never passes for the
   tools of the day after a downgrade or a `coop update` by hand. The window's launch on an upgrade
   (`Resolve-CoopBundledSetupAction`) runs the sync once per version, in
   seconds, skipping the Fabric runtime convergence when the worker does it,
   and leaves the tools to the worker instead of running the full setup before
   the window; a worker still behind at the next launch does not make it run
   the sync again, a finished follow never stands in for the sync (a
   terminal-first account's window still refreshes once), and an extension
   tree behind the lock is a sync, never a reinstall. The uninstaller's
   `customUnInstall` runs the snapshot's `scripts/window-uninstall.ps1`, which
   removes the `coop` link and "coop" shortcuts a per-user first launch wrote
   only when they point into the package, then `machine-install.ps1 -Remove`
   (shim, PATH entry, task, marker). What only the terminal can show (model sign-in, `custom()` screens,
   `/trust`) opens the same session in a terminal, by default and with no row
   to write; `desktop/PARITY.md` is the window's own contract (its built-ins,
   shortcuts and terminal-only exceptions from `desktop/renderer/commands.mjs`),
   and `tests/desktop.test.mjs` checks it against those lists, Pi's surface and
   a recorded session.

   The window's side pane (master plan D1b2) adds views over what coop already
   has, never a second policy path: the folder's git diff, the standards
   `lib/standards-cli.mjs resolve-many` resolves, a form for
   `.coop/project.yml` and one for `/setup-docs`. Only the two forms write, and
   only through the code the terminal wizards use: `lib/project-contract.mjs`
   (the `/setup-project` writer, which keeps unowned fields and writes a
   backup) and `lib/data-doc-setup.mjs` (the driver for coop-data-doc's JSONL
   wizard, which stays the only writer of `coop-data-doc.yml`). The main
   process rebuilds every form answer from an allowlist with the wizard's own
   checks; `tests/desktop-panes.test.mjs` compares both forms with the wizards.

   Attachments follow the same rule: the window never hands the model a
   document itself. Images go with the prompt as Pi's own image content (as
   the terminal's paste does); text files are referenced by path; Word, Excel
   and PowerPoint files are read to Markdown by `desktop/lib/office.mjs` (a
   dependency-free zip and XML walk) and PDFs by pdf.js in a separate node
   process with a time limit (`desktop/scripts/pdf-text.mjs`; no rendering, no
   PDF JavaScript). The extract is saved under the window's data folder and
   referenced by path, so coop reads it through its guarded read tool and the
   session log records what it read. `pdfjs-dist` is the runtime's second
   pinned package (`desktop.pdfjs` in the manifest, `config/desktop-lock.json`).
   The timeline draws a run of assistant messages as one answer and folds the
   thinking and tool calls between two pieces of prose into one expandable
   line; the session file is untouched, only the view.

## Environment variables

coop's own processes hand most `COOP_*` variables to each other (the launcher to
Pi and the extensions, install to sync, the window to the terminal); those are
internal and not listed. The ones a person, a sandbox or a test fixture may set:

| Variable | Effect |
| --- | --- |
| `COOP_NO_ISOLATE=1` | Run against your personal `~/.pi/agent` instead of coop's isolated `~/.coop/agent`. |
| `COOP_COMMIT_GATE`, `COOP_COMMIT_CALL`, `COOP_COMMIT_GATE_NODE`, `COOP_GIT_CONFIG_COUNT` | Set by the guardrails in the agent's bash calls only, for the git hook that refuses source commits (`lib/commit-gate.mjs`). Never set them yourself. |
| `COOP_NO_GUARDRAILS=1` | Turn the runtime guardrails extension off. Never on a client machine. |
| `COOP_SHOW_UPSTREAM_UPDATE_NOTICES=1` | Show Pi's own update banner (maintainer diagnostics). |
| `COOP_ASSUME_YES=1` | Answer yes to install-time questions (prerequisite install, the `az login` offer); CI and scripts. |
| `COOP_NO_ONBOARD=1` | Skip the first-run profile question; the window's first launch sets it. |
| `COOP_NO_MODEL_LOGIN=1` | Skip the model sign-in prime on the first launch. |
| `COOP_SKIP_AZ=1` | Skip the Azure CLI tenant and token step at launch and in doctor. |
| `COOP_SKIP_EXT_CHECK=1` | Skip the extension-tree preflight before Pi starts. |
| `COOP_NO_TOOLS_FOLLOW=1` | On a machine install, a launch neither decides nor starts the background update of this account's tools (the test runners set it; `coop update` still does the work). |
| `COOP_SKIP_FABRIC_SYNC=1` | `coop sync` leaves the Fabric Python runtime alone (install and update set it for their sync child, and the window's upgrade sync in `bin/coop.ps1` when the tools follow in the background). |
| `COOP_ALLOW_UNPINNED_PI=1` | Let a maintainer's `--edge` Pi launch instead of stopping at the pin check. |
| `COOP_PIP_ONLINE=1` | Let a pinned pipx install read the index instead of the bundled wheels only. |
| `COOP_CLIENT_PLATFORM=fabric\|azure_sql\|both` | Answer the client platform question without a prompt (`coop install --platform` sets it). |
| `COOP_DIR` | The profile folder's parent (default: the home folder, so `~/.coop`). |
| `COOP_AGENT_DIR` | The isolated Pi agent dir (default `<profile dir>/agent`). |
| `COOP_MACHINE_DIR` | The machine-level profile folder (sandboxes, tests). |
| `COOP_ROOT` | The coop checkout; the launcher sets it for every child and tests point it at a fixture. |
| `COOP_RELEASE_MANIFEST` | An alternate release manifest (tests, the fleet digest). |
| `COOP_FABRIC_PYTHON` | The interpreter for live SQL (pyodbc), instead of the managed `ms-fabric-cli` environment. Operator-managed. |
| `COOP_PIPX_HOME`, `COOP_PIPX_BIN` | The pipx venvs folder and the pipx binary to probe (fixtures, shadowed PATHs). |
| `COOP_AZ_BIN` | The Azure CLI to run (test seam). |
| `COOP_STANDARDS_ROOT`, `COOP_STANDARDS_STATE`, `COOP_STANDARDS_SNAPSHOT_ROOT`, `COOP_STANDARDS_BUNDLE` | Where the standards, their status file, the immutable snapshots and the shipped copy live (sandboxes, tests). |
| `COOP_ROUTER_MODELS` | Override the router's model names (`plan=a,b;standard=c;build=d`). |
| `COOP_PROJECT_SYNC=0` | Silence the session-start note about an unshared or newer team project file. |
| `COOP_DATA_DOC_CONFIG` | coop-data-doc's own config selection; coop reads it the same way. |
| `COOP_DEVOPS_CONFIG`, `COOP_GRAPH_CLIENT_SECRET` | The Azure DevOps digest's config path and Graph client secret (never logged). |
| `COOP_KNOWLEDGE_GIT_TIMEOUT_SECONDS`, `COOP_TEAMAI_TIMEOUT_SECONDS`, `COOP_EXT_TREE_LOCK_TIMEOUT` | Deadlines: knowledge git operations (30 s), TeamAI calls (60 s), the extension-tree lock wait. |
| `COOP_TEST_EXTENDED=1` | Run the extended test lane as well as the gate lane. |

## Diagram

```mermaid
flowchart TD
    user([User]) --> coop["coop (bin/coop.ps1)\nbranded layer / orchestrator — never a fork"]

    coop -- "subcommands:\ndoctor · update · install · sync\ndata-doc · fabric" --> subs[[coop subcommands]]
    coop -- "exec pi --append-system-prompt --skill\n--prompt-template --theme -e …" --> pi["Pi\n@earendil-works/pi-coding-agent"]

    subgraph LAYER["Cooptimize layer (this repo)"]
      guard["guardrails.md\n(system prompt)"]
      skills["skills/\ncoop-workflow\n+ _microsoft/*"]
      prompts["prompts/"]
      theme["themes/cooptimize.json"]
      ext_pl["ext: coop-powerline\nfooter · splash · rotating feature tips\n(no pi-powerline-footer)"]
      ext_tools["ext: coop-tools\ndata_doc (scan/build/check/lineage/impact) · bpa_review\n+ standards articles in context · /setup-docs wizard · lineage note"]
      ext_profile["ext: coop-profile\nhidden user-profile instruction"]
      ext_guard["ext: coop-guardrails\ntool_call hook · policy enforcement"]
      ext_codemode["ext: coop-codemode (Pi 1.x)\ncodemode scripts · no outside models"]
      ext_router["ext: coop-router (Pi 1.x)\ncoop/auto · plan large, build small · Codex only"]
    end

    pi --> guard
    pi --> skills
    pi --> prompts
    pi --> theme
    pi --> ext_pl
    pi --> ext_tools
    pi --> ext_profile
    pi --> ext_guard
    pi --> ext_codemode
    pi --> ext_router

    subgraph PIEXT["Pi extensions (npm, into ~/.coop/agent; the manifest's extensions list)"]
      mcpad["pi-mcp-adapter"]
      mem["pi-hermes-memory"]
      bopenai["pi-better-openai\nplan usage limits (5h/7d)"]
      webacc["pi-web-access"]
      askq["rpiv-ask-user-question"]
      todo["rpiv-todo"]
      rename["pi-lovely-rename"]
    end
    pi --> PIEXT
    bopenai -. "status via getExtensionStatuses()" .-> ext_pl

    subgraph TOOLS["Standalone tools (pipx) — CLIs + the fabric-cicd library"]
      datadoc["coop-data-doc\nscan→graph.json\nbuild→manifest.json + docs + portal\nlineage <object>→up/downstream JSON"]
      fab["fab (Microsoft Fabric CLI)\n⚠ Python Fabric 'fab' collision → doctor"]
      cicd["fabric-cicd (LIBRARY, no CLI)\npipx inject ms-fabric-cli fabric-cicd\nimport fabric_cicd · validate-only"]
      te["Tabular Editor CLI\noptional · path-configured"]
    end
    subs --> datadoc
    subs --> fab
    ext_tools --> datadoc
    ext_tools --> te

    subgraph MCP["Approval-gated MCP (optional)"]
      fmcp["fabric"]
      pmcp["powerbi-modeling-mcp (edits ask)"]
      lmcp["microsoft-learn"]
      smcp["fabric-sqlendpoint (SQL writes ask)"]
    end
    mcpad --> MCP

    classDef ro fill:#eef,stroke:#00416B
    class MCP,fmcp,pmcp,lmcp,smcp ro
```

## Governance flow

Every task that touches SQL, DAX, Fabric objects, semantic models, reports, docs,
or lineage runs through the **`coop-workflow` skill** (principles-first), enforced by the
`guardrails.md` system prompt: read project context plus COOP's resolved standards
task authority (including any deliberate project override) →
scope and impact → read target + lineage (`data_doc`) → **PLAN + explicit
approval** → timestamped backup → smallest safe edit → self-check
(the diff against the same standards articles used to write it: fix what does not
meet them, deviate only on a user exception or a stated reason; plus Tabular Editor
BPA / `fabric-cicd` validate where relevant) →
diff + summarize → update docs/glossary/lineage and regenerate
the site → append to the daily log → **commit docs/logs/site only with approval;
never commit source**.

When the contract sets `logging.require_task_log: true`, `coop-tools` adds that
log step to every turn's system prompt as a non-skippable completion postcondition
for meaningful work. A quiet `tool_call`/`tool_result` tracker and
`agent_settled` check warn when substantive edits, reviews, or validation finish
without touching today's configured log; ordinary read-only Q&A is ignored.

The project contract `.coop/project.yml` (copied from
`.coop/project.example.yml`) is the source of truth for repo paths, Fabric/Power BI
workspaces, backup/log rules, allowed/blocked commit paths, and the approval policy.
It may provide deliberate project standards overrides; otherwise COOP's resolved
standards task authority is authoritative.
One reader per language reads it: `lib/project-contract.mjs` in JS and the
extensions (`findProjectContract` in `lib/standards.mjs` finds it), `lib/_yaml.py`
in Python (`coop_paths.find_project_yml` finds it) and, at launch where no Python
runs yet, the `Get-CoopContractRepositories` line scan in `lib/common.ps1`.
