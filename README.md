# coop — the Cooptimize terminal agent

**coop** is a branded analytics-engineering agent for Cooptimize, a worker-owned
cooperative. It is a thin **layer on top of [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)**
(`@earendil-works/pi-coding-agent`) — **not a fork**. `coop` runs `pi` against its
**own isolated agent dir** (`~/.coop/agent`) with the Cooptimize skills, prompt
templates, theme, its own splash/footer extension, and a governance system prompt,
and it shells out to the standalone Coop tool
(`coop-data-doc`) and the Microsoft Fabric CLI (`fab`). SQL and DAX standards are
applied while coop writes: the active `cooptimize/coop-standards` wiki articles go
into every SQL/DAX/semantic-model task, and coop self-checks its diff against them
before presenting a change. The stack targets Microsoft Fabric, Azure, Power BI, D365 (Finance &
Operations), T-SQL (Fabric Warehouse/Lakehouse, medallion bronze/silver/gold),
DAX, semantic models (TMDL), and data documentation.

> **Part of the coop suite.** coop-agent is the suite's hub: **`coop install`**
> sets up the standalone tool
> [coop-data-doc](https://github.com/kabukisensei/coop-data-doc) (lineage docs)
> alongside the agent, and **`coop update`** keeps everything current. It also
> works standalone (`pipx install coop-data-doc`); to run it as a CI gate, see
> [docs/ci.md](docs/ci.md). The former `coop-sql-review` / `coop-dax-review` CLIs
> were retired in ST1; their rules live in the coop-standards wiki coop writes
> against.

---

## Quick start

From a fresh clone, run the installer with its full path (it links `coop` onto your
`PATH`); after that, the bare `coop` command works:

```powershell
git clone <coop-agent-repo>; cd coop-agent
.\bin\coop.cmd install  # fresh bootstrap of the whole stack (idempotent — safe to re-run)
coop                   # launch the ready, branded Pi agent (after install + new shell)
```

> **Isolation:** `coop` runs Pi against its own agent dir (`~/.coop/agent`) via the
> `PI_CODING_AGENT_DIR` env var, so only Cooptimize's curated extensions/settings/
> theme/MCP load — your personal `pi` stays untouched. See [Isolation](#isolation)
> below.

> **Model sign-in:** a fresh interactive `coop install` finishes in a short sign-in
> screen with `/login openai-codex` prepared. Press Enter and use your
> **Cooptimize business account**. If setup ran non-interactively, the first plain
> `coop` launch prepares the same one-time sign-in automatically
> (the no-training-on-our-data terms attach to the business subscription). Details:
> [Onboarding, step 3](https://coop.aaron-jennings.cloud/docs/onboarding.html#step-3-sign-in-once).

`coop install` installs `%LOCALAPPDATA%\coop\bin\coop.cmd`, adds that directory
to the user `PATH`, and asks for a new terminal before the change appears (an
isolated install with a redirected profile keeps the launcher inside the sandbox
and leaves the user `PATH` alone). Coop is operated on Windows workstations; on a
Linux or macOS development box, `./bin/coop` forwards to `bin/coop.ps1` under
`pwsh` for the tests only (see `CONTRIBUTING.md`).

Verify everything with:

```bash
coop doctor      # checks dependencies + configuration; exits non-zero if required items are missing
```

---

## Isolation

`coop` runs Pi against its own agent dir (`~/.coop/agent`; override with
`COOP_AGENT_DIR`) via the `PI_CODING_AGENT_DIR` env var, so only Cooptimize's
curated extensions/settings/theme/MCP load — your personal `pi` (its extensions,
themes, splash) stays untouched. Your login (auth/models) is shared in from
`~/.pi/agent`; settings/extensions/MCP are isolated. Provisioned by `coop install` /
`coop sync`. Disable with `COOP_NO_ISOLATE=1` (`true`, `yes` and `on` also count).

The rest of coop's profile (`config`, `user.json`, `support/`) lives next to the
agent dir in `~/.coop`. A second, machine-level `user.json` can hold your name and
communication preference once per machine (`%ProgramData%\coop`, written by
`coop onboard --machine`; master plan P1) for VMs where every client is its own
Windows user; the per-user file wins field by field and the machine file never
carries anything client-shaped. `COOP_DIR` moves the whole profile: it is the
**parent** of `.coop`, so `COOP_DIR=D:\coop-profile` puts the profile at
`D:\coop-profile\.coop` and the agent dir at `D:\coop-profile\.coop\agent` unless
`COOP_AGENT_DIR` overrides it. Every coop command, script and extension reads the
same two rules (`lib/common.ps1`, `lib/coop_paths.py`, `lib/paths.mjs`).

### Three places

coop keeps its files in three fixed places, named the same way everywhere coop
speaks (`coop doctor`'s Folders section, the window's Project pane, the agent's
replies). There are no options to pick; one Windows user is one client, and a
client's repositories (the home repository with the project file, the SQL
repository, the Power BI repository) are parts of one codebase listed in the
project file's `repositories`.

| Place | Folder | Holds |
| --- | --- | --- |
| **this machine** | `%ProgramData%\coop` (`/etc/coop` elsewhere) | the program's shared files, the standards, your name and preferences |
| **this client** | `%USERPROFILE%\.coop` | sessions, memory, backups, drafts, the client folder record (`client.json`) |
| **the repository** | `<repo>\.coop` | the team's project file, client skills and prompts |

- **Standards** live once on this machine, `%ProgramData%\coop\standards`
  (`canonical\` and `snapshots\` under it), refreshed with every update and at
  every launch. `coop sync` creates that folder when it can; when it cannot (no
  elevation) or another user owns it, this client's `%USERPROFILE%\.coop\standards`
  holds them, silently. `coop doctor` names the path and the place. The first
  launch that reads the machine copy says so once. `COOP_STANDARDS_ROOT` still
  names the canonical checkout for tests and sandboxes.
- **Backups** go to `%USERPROFILE%\.coop\backups\<repository>\<path>.<timestamp>.bak`,
  never inside the repository. The launcher sets `COOP_BACKUP_DIR` for the launch
  folder's repository (its `repositories` key in the project file, else its folder
  name); the contract's `backup.timestamp_format` and `naming_pattern` still
  apply, `backup.root` is no longer read. Every backup coop makes, including the
  one `/setup-project` takes of the project file, is named `Backup (this client): <path>`.
- **Drafts** (a file written for review that edits nothing in the repository: a
  draft `.sql`, a proposed script) go to `%USERPROFILE%\.coop\drafts\<repository>\`
  (`COOP_DRAFTS_DIR`), named `Draft (this client): <path>`. The window's Changes
  pane lists them under Drafts. Writes to the backups and drafts folders never ask
  for approval.
- Task logs stay in the repository (`logging.*` in the project file), unchanged.

---

## Prerequisites

`coop install` checks every prerequisite **before it installs anything**, in the
order below, and prints ✓ or ✗ for each. When a required one is missing it stops,
prints the exact command to install it, and asks you to open a new terminal and run
the install again. Until the install links `coop` onto `PATH`, that stop names the
clone's own launcher instead of `coop install` (on Windows: double-click
**Install coop.cmd** again). `coop doctor` shows the same list with the same commands.

| Order | Prerequisite | Needed | Command printed on Windows |
| --- | --- | --- | --- |
| 1 | Git | required | `winget install --id Git.Git -e` |
| 2 | Node.js 22.19 or newer (minimum read from `config/release-manifest.json`) | required | `winget install --id OpenJS.NodeJS.LTS -e` |
| 3 | Python 3.10–3.13, 3.12 recommended (the Fabric CLI cannot run on 3.14) | required | `winget install --id Python.Python.3.12 -e` |
| 4 | pipx | required | `py -3.12 -m pip install --user pipx`, then `py -3.12 -m pipx ensurepath` |
| 5 | Azure CLI (`az`) | required | `winget install --id Microsoft.AzureCLI -e` |
| 6 | ODBC Driver 18 for SQL Server | live SQL | `winget install --id Microsoft.msodbcsql.18 -e` (install also offers it after the Fabric CLI) |
| 7 | Tabular Editor CLI (`te`) | optional, BPA reviews | download from https://tabulareditor.com/product/features-and-tools/tabular-editor-cli, put `te` on `PATH`, then `te auth login` |

A machine that only has
Python 3.14 passes row 3 when its pipx can fetch a standalone Python (pipx 1.5+;
`--fetch-missing-python`, or `--fetch-python` from pipx 1.12); pipx then downloads
Python 3.12 for the Fabric CLI, and `coop install`, `coop update` and
`coop doctor --fix` all build that environment the same way. When pipx is too old
for that, the Windows row prints the admin-free repair instead of a Python install:
`python -m pip install --user --upgrade pipx`. The Windows Store Python alias does
not count as an interpreter.

- `coop install --prereqs auto` runs the printed commands for you, with their output
  visible, re-checks, and carries on in the same window when every row passes. At a
  keyboard, `coop install` offers to do this itself (Enter accepts).
- The coop window package carries rows 1 to 6 itself, so its rows pass and say
  "bundled with the coop window".
- `coop install --no-prereqs` prints the list and continues anyway.

---

## Fresh install

### Windows

coop runs on Windows: `bin/coop.cmd` launches the PowerShell implementation
(`bin/coop.ps1`). From a clone of this repo, in PowerShell or Git Bash:

```powershell
git clone <coop-agent repo url> coop-agent
cd coop-agent
.\bin\coop.cmd install   # bootstraps pi, extensions, pipx tools, Fabric CLI, links coop onto PATH
```

Or, with nothing installed yet, one line in Windows PowerShell downloads and
runs the coop window installer, which carries everything above (Git, Python with
pipx and the coop tools, the Azure CLI, ODBC 18) and needs no winget; the
installer asks for an administrator once and installs for every account,
the ODBC driver included, so no first launch asks again
(`scripts/bootstrap.ps1`; details in `docs/install-windows.md`):

```powershell
irm https://raw.githubusercontent.com/kabukisensei/coop-agent/main/scripts/bootstrap.ps1 | iex
```

From Git Bash, `./bin/coop install` forwards to the same PowerShell code.

`coop install` handles the complete bootstrap: prerequisites → Pi → Microsoft
Fabric CLI → standalone Coop tools → Power BI / Fabric authoring tools →
PATH/shortcuts → a short first-run setup → sync (the pinned Pi extensions, MCP
config, assets) and Doctor. Install, `coop update` and `coop sync` converge
through the same manifest-driven code, so a component already at its pin is left
alone. First-run setup asks only for your profile and whether to
connect to client Fabric/Power BI; Coop applies the recommended integrations. The
detailed switches remain available later with `coop onboard --config-only`.
It is idempotent; re-run it any time.

Useful flags:

- `--force` — reinstall pi tools / pipx packages even if already present
- `--no-fabric` — skip installing the Microsoft Fabric CLI (partial/diagnostic setup; a fresh Fabric or `both` machine will not pass full Doctor readiness until `fab` is installed; an `azure_sql` machine passes with a warning, because the native SQL tools read Azure SQL through the managed Python runtime that the Fabric CLI install carries)
- `--platform fabric|azure_sql|both` — answer the client platform question up front (the
  onboarding step asks it otherwise). The answer is saved as `client.platform` in
  `~/.coop/config`: an `azure_sql` machine defaults the Fabric MCP servers off, keeps the
  Fabric skills off unless a contract sets `fabric_skills: policy: baseline`, has `coop doctor`
  report a missing `fab`, `fabric-cicd`, Warehouse MCP and Power BI authoring tools as optional
  rather than red (the managed Python runtime with pyodbc stays a warning: `sql_query` and
  `sql_impact` read Azure SQL through it), and checks the SQL token audience at
  launch instead of the Fabric one. `coop onboard --platform <value>` changes it later, and
  `coop doctor --fix` asks once on a machine that predates the setting. A repo's
  `.coop/project.yml` still wins (one teammate can serve two clients).
- `--prereqs auto` — install missing prerequisites with the printed commands, visibly, then stop and ask for a new terminal
- `--no-prereqs` — report missing prerequisites but continue anyway
- `--yes`, `-y` — assume yes for prompts

### Windows

**Teammates: follow [Install coop on Windows](docs/install-windows.md).** It is one
page: the prerequisite checklist in the order and wording the installer prints, getting
the code at the newest release, `Install coop.cmd`, and the first sign-in.

> **Why `.cmd`, not `.ps1`?** From a terminal in the clone, run
> `.\bin\coop.cmd install`. Stock Windows ships with the `Restricted` execution
> policy, under which `.\bin\coop.ps1 install` dies with *"running scripts is
> disabled on this system"*. The `.cmd` shim (and `Install coop.cmd`) bypasses the
> policy for this one invocation (nothing machine-wide changes). If you specifically
> want the bare PowerShell entry point, invoke it with an explicit bypass:
> `powershell -ExecutionPolicy Bypass -File .\bin\coop.ps1 install`

`coop install` drops a launcher at `%LOCALAPPDATA%\coop\bin\coop.cmd` and adds
`%LOCALAPPDATA%\coop\bin` to your **user `PATH` automatically**. If `coop` isn't
found yet, **open a new terminal** — the persistent PATH change only applies to
shells started after the install.

### Manual assembly

Use `coop install`. Manual assembly is unsupported because the release manifest pins the
compatible Pi, extension, npm, pipx, and MCP versions and installs them into Coop's isolated
agent directory. Bare `pi install` commands can modify your personal Pi profile and are not
equivalent to the bootstrap. See `config/release-manifest.json` when diagnosing a managed
installation.

### What `coop install` includes (turnkey)

One command (`coop install`) gets a coworker everything below. `coop doctor` then
shows anything still missing.

| Component | How it's provided |
| --- | --- |
| **Pi** | installed globally via `npm` |
| **Pi extensions** — `pi-mcp-adapter` (MCP), `pi-hermes-memory` (memory), `pi-better-openai` (plan usage limits), `pi-web-access` (web search/fetch — read-only), `@juicesharp/rpiv-ask-user-question` (structured questions), `@juicesharp/rpiv-todo` (the task list above the prompt), `@xl0/pi-lovely-rename` (automatic session names) | installed via `pi install` into coop's isolated agent dir (`~/.coop/agent`) |
| **Coop companion extensions** — `coop-powerline` (footer/splash/vibes), `coop-tools` (native `data_doc`/`sql_impact`/`bpa_review` + standards-in-context + workflow prompts), `coop-profile`, `coop-guardrails` (policy enforcement), `coop-codemode` (Pi 1.x codemode scripts, with outside model calls off), `coop-router` (new sessions start on the newest Codex `sol` unless you picked another model, which is remembered; and the `coop/auto` model: plans on a large Codex model, implements on a small one; opt in with `/model coop/auto`) | shipped in this repo, loaded at launch via `pi -e` (nothing to install) |
| **Standalone tools** — `coop-data-doc` (lineage docs), `coop-schema-compare` (the deterministic schema compare: the one engine behind the native `schema_compare` and `catalog_snapshot` tools, and a command for people and CI) | installed via `pipx` from PyPI at the manifest pins |
| **`fabric-cicd`** (deployment validation) | a Python **library** (no CLI), injected into the Fabric CLI's env via `pipx inject ms-fabric-cli fabric-cicd` |
| **Microsoft Fabric CLI** (`ms-fabric-cli` → `fab`) | installed via `pipx` |
| **Power BI authoring tools** — Report Authoring CLI, Power BI Modeling MCP, and Windows-only Desktop Bridge | installed globally from manifest-pinned npm packages; Doctor requires Report Authoring and validates Modeling MCP arguments |
| **Managed MCP entries** — `fabric`, `fabric-sqlendpoint`, `powerbi-modeling-mcp`, `azure-devops`, `microsoft-learn` | generated from Coop config with release-manifest pins; npm-backed servers use `npx`. Power BI Modeling is also installed globally. `context-mode` is a native Pi extension, not MCP. |
| **Windows double-click launchers**: **coop** and **coop (terminal)** | created on the Start Menu and Desktop; `coop update` repairs older shortcuts. **coop** is the front door (master plan D1m): it opens the window once the window runtime is installed (your first `coop desktop`, or the window package) and the terminal until then; **coop (terminal)** always opens the terminal. Once coop has this client's folder recorded (`~/.coop/client.json`: the window's one question, the first launch that finds a project file, or `coop project home <folder>`), both start in the client folder rather than your user folder, so saved sessions (kept per folder) stay in one list. The window asks once, "Where is this client's code?", and opens there every launch from then on; File > Switch client changes it. Purely additive: `coop` in any terminal is unchanged. An isolated install (`USERPROFILE` redirected at a sandbox folder) keeps its shortcuts inside that profile and leaves your user PATH alone |

**The coop window package (master plan D1c, D1d).** Every release carries an
unsigned Windows installer of the window with coop inside, installed once for
every account on this machine (master plan F3): the
pinned Node, Pi and extension tree (`resources\runtime`) and a snapshot of
this repository (`resources\coop`), so a teammate needs the one download and
no terminal install, Node or Pi; the first launch runs `coop install` in its
console (the prerequisite checklist, the tools, the sign-ins) and `coop sync`
seeds the extension tree from the bundle. It is the installer of the window
(`coop-window-<version>-win-x64.exe` under the release's assets; teammates
download it from the [newest release](https://github.com/kabukisensei/coop-agent/releases/latest),
see `docs/install-windows.md` step 6). CI builds the same installer on every PR
(the `coop-window-installer` artifact of the `installer (Windows)` job).
It installs under `%ProgramFiles%\coop` after one administrator prompt, adds
a **coop** shortcut to the Start Menu and Desktop of every account and an
Add/Remove Programs entry named **coop**, puts `coop` on every account's PATH
(the shim `%ProgramFiles%\coop\bin\coop.cmd`, written by
`scripts/machine-install.ps1`; an account's own terminal install still wins),
registers the "coop update" scheduled task and keeps each account's client
(`~/.coop`, including the window's data under `~/.coop/desktop/data`) on
uninstall; the uninstaller removes the shim, the PATH entry and the task. SmartScreen shows "unknown publisher" once (one click; signing is
D1f, optional). Its shortcut asks where the client's code is the first time (then opens the
recorded client folder without asking), then runs the bundled
`coop desktop --app <its exe>` in a console, so the window gets the same launch
checks, spec and token as `coop desktop`. The bundled coop finds its runtime by
location (`resources\runtime\coop-runtime.json` next to `resources\coop`): it
puts the bundled Node, the npm prefix holding Pi, Git, Python (with pipx) and
the Azure CLI first on its `PATH`, so a terminal `coop` installed later and the
package never fight over them. The first launch runs `scripts\install.ps1` in
that console with `--prereqs auto`: every prerequisite row is met by the package,
the coop Python tools install from the bundled wheel folder with no network, and
the ODBC Driver 18 MSI and its VC++ runtime install in one elevated step (one
Windows administrator prompt). It stops with the exact lines to fix only when
that does not work; `coop sync`
then copies the bundled
extension tree into `~/.coop/agent` instead of downloading it. `coop doctor`
names the bundled versions on its coop window row. In an account that already
has the terminal coop, the package shares `~/.coop` (settings, sign-ins,
sessions) and leaves the `coop` command and the "coop" shortcut with that
install (`Test-CoopForeignLauncherLink`); the two should stay at the same
release, since they share one extension lock. On a machine install
(`Test-CoopMachineInstall`: the marker `resources\runtime\machine-install.json`,
or a package under `%ProgramFiles%`) the first launch writes no per-account
`coop` link or shortcuts, since the shim and the all-users shortcuts already
exist; an older per-user package (`%LOCALAPPDATA%\Programs\coop`) wrote them
itself, and the installer removes that package before it installs for the
machine. Updates install themselves: the "coop update" scheduled task (SYSTEM,
daily at 03:00 and hourly until it succeeds, at logon, only with a network)
runs `scripts/auto-update.ps1`, which reads the newest release on GitHub,
downloads the installer whose SHA-256 the release's verified report names,
waits while any coop window or terminal from the package is open, installs it
silently and writes `%ProgramData%\coop\update-state.json` and
`%ProgramData%\coop\logs\update.log`. The next launch in each account prints
one line about an update that installed since that account's last launch (the
window shows it in its notices); `coop update` on a machine install reports the
task's state and brings that account's tools to the package's pins; when a newer
release is out it says so instead, with why the task has not installed it and the
installer link (an administrator's `coop update` starts the task), and `coop doctor`'s install row says which install this is
(this machine, this account only, or a developer clone). `coop startup` opens coop ready at every Windows sign-in (on by
default on a machine install: the first launch turns it on once per account;
`coop startup off` is remembered in `~/.coop/startup-off`, so updates keep it off): `scripts/sign-in.ps1`, started from the account's Run
key in the built-in `powershell.exe`, waits for the task to install a newer
release, runs the launch's Azure sign-in check (opening `az login` only when
needed), then opens the window. Each run writes `~/.coop/logs/sign-in.log`. Build it yourself with `npm ci` in
`desktop/installer` and `node desktop/scripts/build-installer.mjs` on Windows
(it downloads the pinned Node zip, checks its SHA-256, drops the zip's
`npm.ps1` and `npx.ps1` so PowerShell's `& npm` reaches `npm.cmd`, stages Pi,
the extension tree and the repository snapshot under `desktop/installer/`, and
prunes the two npm trees of type declarations, `dist-types` folders and source
maps, which nothing runs and which held the only paths over Windows' limit;
`--stage-only` stops before electron-builder).

**Inside the window.** A fresh machine's set-up (model sign-in, `coop onboard`,
`az login`) is one card on the empty screen with an Open in terminal button per
item; the first launch opens the Start menu; approvals show the command or SQL as
code with No as the default; `ask_user_question` questions are cards; three
example prompts fill the composer; a Windows notification and taskbar flash
arrive when coop finishes or asks while the window is in the background
(Settings); and a File, Edit, View, Session and Help menu bar carries every
window action (View > Menu bar hides it, Alt shows it). `desktop/PARITY.md` is
the window's contract: what it runs itself, and what opens in the terminal.

> `pi-powerline-footer` is **not** used. coop renders its own footer and splash via
> `extensions/coop-powerline` (see [Footer & splash](#footer--splash)).

**Not auto-installed (optional, external):**

- **Tabular Editor CLI (`te`)** — the cross-platform Tabular Editor CLI (no `npm`/`pip`
  package). Install it yourself, run `te auth login` once, and set
  `tools.tabular_editor_cli.executable_path` in `.coop/project.yml` if you want
  semantic-model BPA. coop works without it.
- **Azure CLI** (`az`) is a prerequisite, not something `coop install` installs:
  install it with the command in [Prerequisites](#prerequisites).

---

## Commands

Anything after `coop` that is not a known subcommand is passed straight to Pi
(e.g. `coop -c` resumes the last session; `coop @notes.md "review this"`). A single word a letter
or two off a command (`coop docter`) is treated as a typo: coop names the command
it is close to and stops.

| Command | Description |
| --- | --- |
| `coop` | Launch the branded Pi agent (skills, prompts, theme, guardrails, splash) |
| `coop desktop [folder]` | Open coop in a window on a folder (default: the current one): the same Pi, arguments, guardrails and approvals as `coop`, drawn as a modern UI with six themes (Modern, Retro and Tokyo, each in dark and light). The first run installs the window's runtime (Electron and pdf.js, about 150 MB to download and 400 MB on disk, pinned in the release manifest, into `~/.coop/desktop`) and makes the **coop** shortcut open the window (**coop (terminal)** keeps the terminal); `coop sync` keeps it current. The window names the client from the project file in its title and header, and File > Switch client asks for another client folder in a new window. Anything only the terminal can show opens the same session in a terminal. A side pane (Ctrl+\\) shows the changes since the last commit (in a folder that holds several repositories, a picker chooses the folder's own, one directly inside it, or one the project file lists), the standards coop applies together with the team knowledge clones (`cooptimize/incremental-bi` and the TeamAI team share `cooptimize/coop-team-knowledge`, one note at a time), a form for `.coop/project.yml` and the docs setup with Build; the sidebar and panes resize by dragging. The paperclip, Ctrl+V or drag and drop attach images, text files, Word, Excel, PowerPoint and PDF files (documents are read to Markdown and referenced by path, so coop reads them through its guarded read tool). The thinking and tool calls between coop's replies fold into one expandable line (Ctrl+O keeps them open); nothing leaves the session log. Master plan D1b and D1b2; the parity checklist is `desktop/PARITY.md`. `--app <exe>` opens the window in the installed **coop window package** instead of the runtime tree (the package passes it itself; see below) |
| `coop doctor [--fix] [--json] [--publish]` | Check dependencies/configuration; optionally apply safe fixes, emit JSON, or publish a fleet snapshot to `fleet.publish_dir` |
| `coop update [--check] [--edge] [--yes] [--no-fabric]` | Move coop-agent to the newest release tag (never backwards), converge tools to that release's manifest, and run Doctor. `--edge` is the maintainer channel: head of `main` plus latest upstream; `--check` fetches origin, then reports what the update would do and changes nothing (when it would move to a newer release, the expected tool versions are that release's pins); `--pi-latest` is a deprecated alias of `--edge`. On the window package installed for this machine coop itself updates through the "coop update" task, so `coop update` reports that task's state and then brings this account's tools to the package's pins (`--check` lists the task's state; `--edge` is refused, exit 1) |
| `coop support [--json] [--incident] [--export PATH]` | Offline Support Center: sanitized diagnostics, incident timeline, preview/export, and standards status; works without Pi/model availability |
| `coop feedback [--kind bug\|idea\|question] [--title TEXT] [--print] [--no-open]` | Report a bug or send an idea or question to the coop team from a shell (for when coop itself will not start); inside coop it is `/feedback`. See [Feedback and bug reports](#feedback-and-bug-reports) |
| `coop onboard [--edit|--config-only|--reset|--json]` | Configure profile and managed integrations without launching the agent |
| `coop onboard --machine [--reset|--json]` | Write the machine-level profile (your name and communication preference) once per machine, from an elevated terminal: on a VM with one Windows user per client, every user without a profile of its own starts from it, and a per-user profile wins field by field. It never holds a client, tenant, workspace or contract |
| `coop profile [--edit|--reset|--json]` | Inspect or update the private user profile |
| `coop uninstall [--keep-tools] [--yes]` | Remove the launcher/shortcuts/user-PATH entry and isolated agent dir; by default also uninstall Pi, pipx tools/Fabric CLI, Power BI Report Authoring CLI, Power BI Modeling MCP, and the Windows Desktop Bridge. `--keep-tools` preserves all managed npm/pipx tools. Never touches repo clones, work repos, the rest of `~/.coop`, or personal `~/.pi/agent`. Every step runs; when one leaves something behind (a folder in use, a tool whose uninstall failed) the summary names it and the command exits 1 instead of reporting "uninstall complete" |
| `coop install [--edge] [--force] [--yes] [--prereqs auto] [--no-prereqs] [--no-fabric] [--platform fabric\|azure_sql\|both]` | Fresh-install/bootstrap (idempotent). Normal mode uses manifest pins; `--edge` deliberately takes upstream latest and is tools-only here (install never moves the repo). With a source arg, alias of `coop add` |
| `coop data-doc [args]` | Run `coop-data-doc` (default: `build`) and summarize outputs |
| `coop catalog snapshot\|status` | The committed dev catalog snapshot: `snapshot` reads the contract's dev/test target read-only and writes one file per table, view, procedure and function under the contract's snapshot folder (commit it); `status` says whether it exists and how old it is |
| `coop version` | Print `coop` + `pi` versions; a git checkout adds its `git describe` (for example `coop 0.23.5 (v0.23.5-21-gdf91630)`) |
| `coop help` | Show usage |
| **Maintainers: `coop dev <cmd>`** (each also runs as the bare `coop <cmd>`) | |
| `coop dev context-budget [--json]` | Inspect the active model/context budget |
| `coop dev teamai <status\|install\|init\|pull\|skills\|maintenance\|recall --query <text>\|compare --query <text>\|contribute --file <draft.md> [--title <text>] [--approve]>` | TeamAI shared-knowledge trial (master plan K1, K2, K3): the pinned `teamai-cli` isolated under `~/.coop/teamai`, explicit and bounded, one JSON document per call; `contribute` previews, and stages a review branch only with `--approve`; `skills`, `maintenance` and `compare` are read-only lifecycle views; off until `knowledge.teamai.enabled` is true |
| `coop dev sync` | Ensure core Pi extensions are installed, place the governed MCP config non-destructively, refresh managed catalogs/team knowledge, and verify brand assets |
| `coop dev fabric [args]` | Pass through to the Microsoft Fabric CLI (`fab`) |
| `coop dev init [dir] --seed-docs \| --template \| --ci github\|ado [--yes]` | The jobs around the project file (default `.`): `--seed-docs` generates/patches `coop-data-doc.yml` from the contract's `repositories:`, `--template` copies the full documented example (beside several repositories into the client home repository `<client>-coop`), `--ci` scaffolds a pipeline. The project wizard itself is `/setup-project` inside coop (or the window's Project pane) |
| `coop dev new-skill <name> [--client\|--personal]` | Scaffold `skills/<name>/SKILL.md` here, or in the client tier (`.coop/skills/` beside the committed contract) or your personal tier (`~/.coop/skills/`) |
| `coop dev new-prompt <name> [--client\|--personal]` | Scaffold `prompts/<name>.md` here, or in the client tier (`.coop/prompts/`) or your personal tier (`~/.coop/prompts/`) |
| `coop dev release [--yes] [--no-check]` | Tag the release a merged release PR prepared (Actions -> release-pr bumps `VERSION`, the manifests and CHANGELOG): verifies a clean `main` at `origin/main`, one `X.Y.Z` across the tree, CI green on the commit and the pins, then tags `vX.Y.Z` and pushes the tag; `--yes` skips the confirm, `--no-check` the gates |
| `coop dev list` | List installed Pi extensions (`pi list`) |
| `coop dev config` | Open Pi's resource TUI (`pi config`) |
| `coop dev add <source>` | Install a Pi extension (`pi install <source>`) |
| `coop dev remove <source>` | Remove a Pi extension (`pi remove <source>`) |
| `coop dev pi <args...>` | Raw escape hatch to `pi` |
| `coop project home [<folder>]` | Show this Windows user's client folder record (client, folder, project file), or set it to `<folder>` (the folder given becomes the client folder; the project file is the one found in or above it) |
| `coop folders` | Print the three places coop uses (this machine, this client, the repository) with their real paths; read-only |
| `coop cleanup [status\|now\|days <N>\|off]` | This client's saved sessions, backups and drafts: coop removes the ones older than 45 days once a day when it starts. `status` (the default) shows how much is there and how much is due, `now` removes it at once, `days <N>` changes the age, `off` keeps everything. The setting is `cleanup.days` in `~/.coop/config`. Logs cap themselves and each update deletes its own download The same daily run removes what coop and its parts leave behind: the memory extension's recovery copies after 7 days, Pi's per-call temp files after 2 days, the retired `coop web` profile, this user's standards copies once the machine folder is in use, and backups older than the cleanup age in a `.backups` folder from before v0.38.0 (the repository's or the client folder's; one with a file git tracks is left alone). A backup of 50 MB or more goes after 7 days, a file named `NUL` in the launch folder, the repository, the client folder or the home folder after 1 day, and a window data folder (`desktop\data`) that no window has opened for the cleanup age goes whole; the one used last always stays. A folder literally named `%SystemDrive%` in those same folders goes too. |
| `coop settings [--json]`, `coop settings set <key> on\|off` | This client's features (SQL source control starts off, the other four on; any can be turned off) and its other settings (cleanup age, startup). The features: Client instructions (`instructions`), Change history (`history`), Diff review comments (`comments`), Daily lineage refresh (`docs-refresh`) and SQL source control (`sql-source`, the same switch as `/sql-source on\|off`). Client instructions: with it on, the client home repository's `.coop/rules/` files (`AGENTS.md`, optional `product.md`, `tech.md`, `structure.md`, and `corrections.md`) reach coop as a hidden note with its own 2,000-token cap, only as they are on the repository's upstream main branch (plus corrections approved here with the card; a local unpushed edit is not loaded and is counted), a line that tries to relax a coop rule or holds a secret is dropped and named, `/correct` adds a correction after an Add / Edit / No card, and committing those files asks. Change history: with it on, coop keeps a private, local log of its own edits to the files that matter (`~/.coop/history`, never pushed): by default SQL files (`*.sql`), TMDL files (`*.tmdl`), anything inside a `*.Report` or `*.SemanticModel` folder (Power BI report and model definitions) and the daily log under `docs/agent/logs/daily/` (at the repository root or in a project folder inside it), plus every live Warehouse SQL write; edits to other files, reads and other tool calls are not recorded. `history.paths` in `~/.coop/config` widens it (`"all"` for every file edit, or a list of globs such as `["*.md", "config/**"]` that replaces the default file scope; a list with a pattern coop cannot read, such as `[z-a]*.sql`, is the default and said once at start; applies after `/new`). Secrets and data files are recorded without content. `/history` lists the changes and `/history restore <id>` puts a file back after asking, with a backup first, or undoes a dev/test live change's definitions (the dev safety net, below); the window's Changes pane has a History view. The model never sees it. Daily lineage refresh: with it on, once a day, 20 minutes after Windows sign-in or after coop starts (whichever comes first, never during start-up), a background script reads the dev database again and rebuilds the lineage docs in the repository's docs folder (changed docs show in Changes; nothing is committed; a dev target that names production is never read); doctor and the next session start show one line (`Docs refreshed 08:21, 3 files changed.` or why it was skipped), and `/setup-docs refresh` runs it now. Saved in `~/.coop/config` (`features.*`, and `sql_source_control.enabled` for SQL source control) through the one writer, `lib/features.mjs`, which keeps every other key and leaves a file it cannot read as it is. The window's Settings shows the same list ("Features (this client)"). `coop config` stays Pi's own command. |
| `coop project status\|get\|share [--root <dir>] [--force]` | The shared project file from a shell: compare `.coop/project.yml` with the team's copy on origin, get the team's version (a fast-forward pull when nothing else would move, else only that file with a backup), or share yours (commits only that file and pushes the current branch; `--force` from a branch other than the default). Same code as `/project-get`, `/project-share` and the window's Project pane |

`coop install`, `coop update`, `coop sync` and `coop uninstall` answer `--help`
(`-h`, `-?`) with their usage and stop (exit 0). A flag one of them does not know
prints the usage and exits 2: a mistyped `--check` or `--keep-tools` never runs
the command without the flag.

`coop data-doc` **flows straight through** to `coop-data-doc` — every subcommand
(`check`, `upgrade`, the full `coop-data-doc setup` wizard, …) and the tool's own
interactive prompts work, and the exit code propagates. The AI agent gets
machine-readable JSON through the native `data_doc` / `bpa_review` tools (in
`extensions/coop-tools`), independent of this passthrough command — including
`data_doc`'s `lineage` command (see [Lineage-grounded edits](#lineage-grounded-edits)).
There is no `coop review` command: SQL/DAX standards are applied in the agent while
it writes, and it self-checks its diff against them before presenting a change.

The **first interactive launch** on a machine opens the **Start Here menu**. It
leads with seven task guides for the work the team builds most: **set up a fact
table** (`/new-fact`), **set up a dimension** (`/new-dimension`), **clean up a
semantic model** (`/clean-model`), **add or fix a DAX measure** (`/dax-measure`),
**build a silver load or gold view** (`/new-load`), **add a table to the model
and relate it** (`/model-table`) and **clean up unused tables and columns**
(`/clean-unused`: candidates from the lineage docs and `sql_impact`, dev changes
one approved item at a time, the promotion script left for a person). Each guide
uses the request and project context before asking for missing details, looks up
lineage, names the applicable coop-standards articles and follows the write
approval rules. Each guide is also a prompt template you can type. The window's empty
page offers the first three as buttons. After the guides come the
seven common workflows (check SQL/DAX/a model against the standards, trace the
impact of a change, fix or edit an object on dev with approval, document a
warehouse or semantic model, start a client project, write today's log or a
handoff, sign in or check health), each wired to a prompt, skill or wizard coop
already ships. Press Esc or pick *Something else* to get the plain prompt; every
later launch starts at the prompt, and **`/start`** opens the same menu any time.
A plain `coop` never runs the onboarding wizard and nothing in setup can stop the
launch: the name coop calls you by is asked by *Start a client project* while no
profile exists (or by `coop onboard`), and the client tenant lives in the project
contract. `coop install` still asks the profile and integration questions on an
interactive install.

For **`coop-data-doc` setup**, coop offers an **on-demand in-agent** path so you
don't have to drop to a shell: run **`/setup-docs`** or choose *Document a
warehouse or semantic model* from `/start` when you are ready. Coop does not launch this wizard automatically
during startup. The command runs (or re-runs) the full native `coop-data-doc`
wizard through a strict JSONL bridge; it is the same questionnaire used by
`coop data-doc setup`. Older tool versions stop with upgrade guidance rather than a reduced fallback. See
[`extensions/coop-tools/README.md`](extensions/coop-tools/README.md#data-doc-setup-setup-docs).
When the SQL is not in a repository, `/setup-docs` can build the docs from the
**live dev database** instead (offered when the project file has a dev SQL target):
read-only, dev only, refreshed when it is over 7 days old as coop opens.
Each refresh compares the new read with the previous one and says what changed in
dev (objects added, changed and removed), with the full list in `live/dev-changes.md`;
the weekly refresh makes that the weekly "what changed in dev" summary.
`/setup-docs live` goes straight to that choice and `/setup-docs refresh` reads dev
again now and rebuilds; the window's Docs pane has a button for each.
The built docs live beside the committed project file (in the client home
repository `<client>-coop` when the client has several repositories; master plan
DR1): `/setup-docs` proposes that `data-docs` folder as the output from any of the
client's repositories and offers coop's `coop-data-doc check` workflow for it
(`templates/client-home/`). Layout: [Onboarding, step 5](https://coop.aaron-jennings.cloud/docs/onboarding.html#step-5-start-in-your-repo).

Project configuration has the same no-shell path: run **`/setup-project`** or
choose **Start a client project** from `/start`. Every client has one
`.coop/project.yml`, committed in a repository the whole team clones: at the
repository root when the client has one repository, or in a small client home
repository `<client>-coop` beside several (coop finds it from any of them). When
the team already has the file on origin and this checkout does not, the wizard
offers **Get the team's project file** before anything else. Otherwise it
creates the file where it belongs (creating the home repository when needed) or
safely edits the nearest existing one (never a second copy below it), covering
client details, whatever repositories are available, Fabric/Power BI workspaces,
and Tabular Editor. After a save it offers **Share with the team**: one yes, and
coop commits only that file and pushes the current branch (`/project-share` and
the window's Project pane do the same any time; `/project-get` brings the team's
version in). Each session start says one line when the team's copy is newer or
yours is unshared. A repository is not required: the wizard can start an engagement
in discovery mode, record SQL-only or Power-BI-only coverage, and add sources later.
Fabric ids are looked up by name from the Azure sign-in the launch already made
(read-only): name the workspace and the SQL item and Enter keeps the ids the
wizard found, or type a name where an id is asked; without a sign-in you can
still paste the ids.
Edits make a backup and preserve comments, custom policies, and fields the wizard
does not own. After an edit, run `/new` (or restart Coop) so the guardrails take a fresh trusted
snapshot of the contract. There is no shell wizard: `/setup-project` (or the window's Project pane) is the one project wizard; `coop init --template` copies the raw example.

---

## ⚠️ The `fab` collision — Microsoft Fabric CLI vs. Python Fabric's `fab`

`coop install` installs **`ms-fabric-cli`**, which provides the **Microsoft Fabric
CLI** as the `fab` command. The Python package **`fabric`** (Paramiko / Invoke SSH
automation) ships a **different** `fab`. If both are present, `fab` may resolve to
the wrong one.

**`coop doctor` detects this** by checking `fab --version` for `paramiko`/`invoke`
and reports it as an error:

```
✗ fab is the WRONG tool — this 'fab' is Python Fabric (SSH automation),
  not the Microsoft Fabric CLI
```

**Fix:** uninstall the Python `fabric` package however it was installed (for
example `pipx uninstall fabric` or `pip uninstall fabric`), or put pipx's bin
directory ahead of it on `PATH` (`pipx ensurepath`, then a new terminal), and
re-verify:

```powershell
fab --version                # should be the Microsoft Fabric CLI
```

---

## Managed MCP integrations (optional)

Coop can generate five managed entries through `pi-mcp-adapter`. They are **read-only
first**, not read-only-only, and all are optional.

| Server | Provides | Enablement and policy |
| --- | --- | --- |
| `fabric` | Manifest-pinned Microsoft Fabric MCP | follows the active Azure CLI login (az's default account; coop cannot set its tenant); metadata reads by default, mutations approval-gated |
| `fabric-sqlendpoint` | Microsoft-managed Fabric SQL endpoint over direct Streamable HTTP with a launch-time Azure CLI bearer token | a plain read runs without a prompt on any environment, writes and SQL coop cannot classify ask (the question shows the exact SQL, target and effect), a production write needs the human unlock; valid project IDs select an item-scoped endpoint; with no explicit target, global; malformed explicit targets fail closed |
| `powerbi-modeling-mcp` | Microsoft Power BI Modeling MCP with `--start --readwrite --accept-eula` | no tenant/workspace required; reads run, edits ask (an approval can cover the session), deletes, imports and deploys always ask, production edits need your typed permit |
| `azure-devops` | Manifest-pinned Azure DevOps MCP for one organization | requires enabled toggle + valid organization; mutations approval-gated |
| `microsoft-learn` | `learn.microsoft.com/api/mcp` | requires only its enabled toggle; always-current Microsoft docs |

`powerbi-mcp-server` (the former `powerbi` entry) is retired: it silently ignores
`--readonly` and exposes `refresh_dataset`, a write
([#93](https://github.com/kabukisensei/coop-agent/issues/93)). `coop sync` removes the
entry it generated; an entry you added yourself stays, and `coop doctor` warns about it.
The license of every bundled or launched component, the Power BI Authoring MCP EULA that
`--accept-eula` accepts (Aaron accepted it for Cooptimize on 2026-09-30) and the Microsoft
telemetry the two MCP servers may send are listed in [`NOTICE.md`](NOTICE.md).

`coop onboard` writes versioned `~/.coop/config`; `coop sync` deterministically generates
COOP-managed entries in `~/.coop/agent/mcp-adapter.json` while preserving unmarked user-owned
servers. Generated config stores no OAuth token. The Azure DevOps MCP organization lives
in `~/.coop/config`; batch digest client/project/team/recipient records live separately in
private `~/.coop/devops/clients.yml`.

**Approval boundary.** Reads proceed on every environment, production included, so you can
compare prod with dev. Mutation-looking MCP actions, Warehouse SQL writes, and reads coop
cannot classify require explicit approval; approval-required calls fail closed when no UI is available. A production write
runs only with a person's separate go-ahead, and then asks you a yes/no at the desk for each
write; never session-wide (`docs/guardrails-reference.md`, Production writes). Warehouse SQL is
classified as `row-data` or `ddl-dml-destructive`: a plain read on a resolved target runs
without a prompt on any environment, and DDL/DML, permissions, `SELECT … INTO`, and
`COPY INTO` receive mutation-specific confirmation. Audit entries record the tool/risk
decision, never raw SQL or arguments.

**Warehouse targeting and auth.** Set machine enablement with
`integrations.fabric_sql_endpoint`; an absent canonical flag inherits the legacy Fabric
setting. A project may disable it with `mcp.fabric_sqlendpoint.enabled: false`, and set
the per-request timeout with `mcp.fabric_sqlendpoint.request_timeout_ms` (five minutes
by default; whole milliseconds from 1000 to 3600000; `coop sync` and every launch re-read
it, and `coop doctor` shows it). Complete
Warehouse IDs create an item-scoped URL; Lakehouse projects must use
`sqlEndpointProperties.id`, not the Lakehouse item ID. With no explicit target Coop uses
the global endpoint. A malformed explicit target fails closed and emits no entry. Runtime
uses a bearer token acquired from the existing Azure CLI login only for the Pi child
environment; no token is written to `mcp-adapter.json`, argv, or disk. The token is minted for
the client tenant when one is configured (the same tenant as the Azure sign-in below),
and every request and `fabric_sql_query` token is pinned to that token's tenant, so a
guest whose az default account is their home tenant still works. Doctor never initiates
login and performs only a bounded metadata initialization and `tools/list` probe; its
row names the tenant the probe minted for.

Warehouse Doctor states are exact: `registered` (target/auth/tool proof passed),
`auth_required` (no usable existing token), `tool_missing` (no compatible SQL tool),
`target_invalid` (malformed or mismatched target), and `unavailable` (missing config,
network/protocol failure, or unusable response). Other MCP checks are primarily
presence/config checks; Power BI Modeling also verifies `--start` and reports read-write or read-only mode.

**Azure sign-in.** Each launch (`coop`) checks that the Azure CLI can mint
the Fabric and Power BI tokens for the client tenant: the project's
`fabric.tenant_id`, else `~/.coop/config` `azure.tenant_id`. In an interactive console
an authentication failure opens `az login --tenant <id> --allow-no-subscriptions`
once, with no question and a 5-minute limit. Any failure prints one line with the
exact command, and the launch continues. A success is cached for 30 minutes.
After a failure, reopening within ten minutes repeats the remedy for the last failure and skips a
repeat check while the sign-in context and watched Azure CLI files are unchanged.
Run `coop onboard` to clear the failure and retry. `coop doctor` has a matching **Azure sign-in** row (signed in to tenant X / not signed in,
with the command / no client tenant configured). The row only probes: doctor never
signs in. `COOP_SKIP_AZ=1` skips both. Details: [Onboarding](https://coop.aaron-jennings.cloud/docs/onboarding.html#azure-sign-in-at-launch).

For live estate discovery, Coop labels repo versus live evidence and reports drift. Row
reads run without asking on every environment, production included; only writes ask, and
each write question shows the exact statement, its target and its effect.

> **Supply-chain note:** generated npm-backed servers use exact versions from
> `config/release-manifest.json`. Review Coop release updates before enabling them in
> locked-down environments.

---

## Azure DevOps Boards (optional)

For teams that track work in Azure DevOps Boards, coop ships an optional
integration — nothing loads or runs unless you configure it.

- **In-session** — the auto-loaded **`azure-devops`** skill
  ([`skills/azure-devops/SKILL.md`](skills/azure-devops/SKILL.md)) answers
  "what's stale/unassigned for `<team>`?", creates and updates work items
  (**confirm-first** — coop-guardrails flags any work-item write), and runs the
  weekly per-client digest. It uses the Entra-authenticated REST API, plus the
  optional read-only-first `azure-devops` MCP entry generated from `~/.coop/config`; writes require approval.
- **Batch entry points** — PowerShell launchers over a stdlib-only Python core:
  - `scripts/ado-digest.ps1` — a read-only, per-client
    watchdog digest (open / stale / unassigned) with Markdown/HTML output and
    optional Graph email (schedulable, e.g. from a Windows VM's Task Scheduler —
    see the skill).
  - `scripts/ado-onboard.ps1` — guided, read-only
    client discovery that writes only the local config.
- **Config** — the MCP organization lives in `~/.coop/config`. Batch digest/onboarding
  records (projects, teams, people, recipients, and per-client auth) live in private
  `~/.coop/devops/clients.yml`, seeded from
  [`config/devops.clients.example.yml`](config/devops.clients.example.yml). Never
  commit real client values.

Full guide, auth model, and scheduling:
[`skills/azure-devops/SKILL.md`](skills/azure-devops/SKILL.md).

---

## Workflow & guardrails

coop operates **read-only first** and **review-first**: nothing leaves its hands
without a human at Cooptimize approving it. The full governance prompt lives in
[`docs/guardrails.md`](docs/guardrails.md) and is appended to Pi's system prompt at
launch.

**Guardrails (non-negotiable):**

1. Read-only by default — prefer reading, listing, inspecting.
2. Plan before you edit — present a PLAN and get explicit approval first.
3. Back up before editing — timestamped backup of every file to be changed, in this client's backups folder (never inside the repository).
4. **Never commit source** — never commit SQL, DAX, semantic model, report,
   Python, or notebook source. Make the edit, show the diff, let a human commit.
   Only docs / logs / diagrams / glossary / site may be committed, after approval.
5. Reads need no approval on any environment, production included; only changes ask.
6. Production changes only with your go-ahead: each production write then asks you at the desk and is audited.
7. Managed integrations are read-only first; mutations and Warehouse SQL writes ask, plain reads run.
8. Never expose secrets.

**Audit trail.** Every guardrail decision the runtime `coop-guardrails` extension makes —
a blocked source commit, a permitted or refused production write, or a confirmed/declined destructive command,
secret-file access, or mutating MCP call, and every live row read — is appended as one JSON line to
`$PI_CODING_AGENT_DIR/guardrails-audit.jsonl` (default `~/.coop/agent/…`). Each line records
the timestamp, working folder, kind, decision, and the offending path(s) or a fixed
command classification. Command text and arguments are not persisted; the secret gate
logs only the matched path, never file contents. Enforcement exceptions, including a
throwing approval dialog, block the affected tool call with a fixed reason that excludes
exception details. Optional audit/display failures do not change an enforcement decision.
Run `/approvals` in a session to see the last ~10 decisions and the log path; the log
rolls to `.jsonl.1` past ~1 MB. It's the reviewable record of "the agent tried X; a human
said yes/no" — useful for client trust and for debugging a guardrail false positive.
Older command-bearing records are displayed without their command details. Their stored
bytes are not rewritten or deleted; existing audit files may still contain historical
command text and should not be shared as sanitized exports.

**The Cooptimize workflow** (the `coop-workflow` skill — see
[`skills/coop-workflow/SKILL.md`](skills/coop-workflow/SKILL.md)):

1. Read `.coop/project.yml` and use COOP's resolved standards task authority, including any deliberate project override.
2. Locate the repo/object and assess upstream/downstream impact; `git status` && `git pull`.
3. Read the target file(s) + look up the object's upstream/downstream via the `data_doc` tool (`command="lineage"`) before touching it; use the Microsoft Learn MCP for current docs.
4. Write a short **PLAN** and get explicit approval **before** any edit.
5. Create a timestamped backup of every file to be changed in this client's backups folder (`Backup (this client): <path>`); a file written for review that edits nothing goes in the drafts folder (`Draft (this client): <path>`).
6. Make the smallest safe edit; T-SQL coop writes or reformats follows the `sql-formatting` skill (the Cooptimize layout).
7. Self-check: before presenting SQL, DAX, or model changes, check the diff against the same standards articles used to write them; fix what does not meet them, and deviate only on a user exception or a stated reason (plus Tabular Editor BPA / `fabric-cicd` validate where relevant).
8. Show `git diff` and summarize the change.
9. Update Markdown docs / glossary / lineage; regenerate the site if docs changed.
10. If `logging.require_task_log` is enabled, use `daily-logger` and append to the
    configured daily log before the final response.
11. Commit docs/logs/site **only with approval**; never commit source.

Small edits keep the quick lane’s standards review. On contract-labelled dev, coop can run a
named script, create or alter one live object from the user's own script text,
or move up to three named tables between dev databases in one operation. These
live-only runs skip the PLAN approval turn and the rule-by-rule self-check. They
edit no SQL, DAX or model file, so there is no `standards_check` request to skip.
With SQL source control on, a live object change is a source edit: it takes the
quick lane when eligible or the full sequence.
Coop still appends the task log when required. It can compose the copy and count
queries for a qualifying move. When coop authors or rewrites SQL, DAX or model
source or an object definition, anything beyond the user's own script text, it
takes the quick lane when eligible or the full sequence.
Coop reads targets first, protects secrets and reports counts for data moves.
Write approvals are unchanged, including a session approval already given. Production, test,
unlabelled targets, a drop, rename or truncate, an unspecified delete, a
client-facing or semantic-model change, wider scope or an unexpected result
takes the operation through the full checklist.

On non-trivial work the skill adds a few habits — vertical slices, codifying
repeated corrections, and applying review feedback as Markdown annotations — with
four prompts to drive them: **`/spec-first`** (an approved spec before editing),
**`/annotate`** (apply only annotated changes), **`/handoff`** (a resume-cold
summary), and the **`git-helper`** skill / **`/pr-description`** (draft a commit
message + PR description from the diff — drafts only, never commits).

The source of truth for repo paths, workspaces, backup/log rules, and approval policy
is `.coop/project.yml`. It may provide deliberate project standards overrides;
otherwise COOP's resolved standards task authority is authoritative. It is one
committed team file per client, in the repository root or the client home
repository `<client>-coop` beside several repositories: run **`/setup-project`**
inside Coop, or the window's Project pane (both edit a contract found above the folder, in the
home repository beside it, or, opened in the folder that holds the client's
repositories or the folder above it (your user folder over `devops\fabric`), in
the one repository up to two levels down that has one, instead of creating a
second one), then share it with
`/project-share` or `coop project share`, the one Git write coop performs on its
own, after your yes and only for that file. Use `coop init --template` only when
you intentionally want the full legacy template.

coop keeps its files in three places (this machine, this client, the
repository; see "Three places" under Isolation above), and `coop folders` prints
the three with their real paths.

One client is one folder, the client folder, which holds all of its repositories
(the home repository with the project file, the sql repository, the powerbi
repository...): they are parts of one codebase, and the home repository's
`.coop/project.yml` lists them under `repositories`. coop always opens in the
client folder, finds the one project file from there and edits in whichever
repository the task names. The record is `~/.coop/client.json` (`client`, `root`,
`project_file`): the window's one question writes it, as does the first terminal
launch that finds a project file (the repository when it is alone, its parent
when the file lists sibling repositories, the launch folder when the file is in
a repository inside it) and `coop project home <folder>` (the folder given is the
root). Every launch prints one line, `Client: <client> · folder <root> · project
file <path>`, and the window shows it on its welcome. `coop project home` prints
the record; an older `home-project.json` is carried over once and left in place.

Fabric projects may use two workspaces per environment. Record Warehouse/Lakehouse
DEV/TEST/PROD workspaces in `fabric.environment_names` and semantic-model
DEV/TEST/PROD workspaces in `power_bi.environment_names`; keep both default workspace
entries pointed at DEV. `/setup-project` asks about Fabric and Power BI separately:
a Power BI-only client (Pro or PPU workspaces beside Azure SQL, no Fabric capacity)
answers No to Fabric and Yes to Power BI and gets the `power_bi` block alone, with
the Warehouse MCP and `fabric_cicd` off; `fab` and the Fabric MCP stay on because
they list Power BI workspaces too. The contract also declares what coop would otherwise assume:
`fabric.layout` (which Fabric item kinds hold the SQL) and `power_bi.table_mapping`
(how a semantic-model table maps to the SQL object it loads, `same_name` or `prefix`,
with `overrides` for the exceptions); `data_doc lineage` and `sql_impact` check the
mapping and report a mismatch instead of "no dependents" (`docs/tool-contract.md`).
Coop install and update refresh the bundled template but do
not overwrite an existing client's `.coop/project.yml`.

`logging.require_task_log: true` makes that log step a completion postcondition for
meaningful project work. Coop injects the requirement every turn and warns if a
settled task made changes or ran substantive review/validation without updating
today's configured log. Ordinary read-only Q&A/status checks are excluded, and a
user can explicitly opt out for a particular task. The flag authorizes the log
append, not a commit or push.

### Targets at a glance

`sql_targets` in `.coop/project.yml` holds two kinds of entry. They answer two
different questions:

| Entry | What it is | How you name it |
| --- | --- | --- |
| `sql_targets.dev`, `sql_targets.test`, `sql_targets.prod` | The client's **main database in each environment**. `default_environment` (dev or test, never prod) is the one coop works on when nobody names one. | `dev`, `test`, `prod` |
| `sql_targets.named.<set>` | An **extra, named group of databases** beside the main one, with its own `dev`, `test` and `prod` entries: a second warehouse, a reporting database, a Lakehouse SQL endpoint. Never the default. | `<env>@<set>`, for example `dev@reporting` |

Which one to use: a client with one database per environment fills in `dev`,
`test` and `prod` and stops. Add a named set only when the client has a second
database coop should also read or compare.

A worked example with made-up names. The main database is `ContosoDW`, and the
client also has `ContosoReporting`:

```yaml
sql_targets:
  default_environment: dev
  dev:  { kind: azure_sql, server: contoso-dev.database.windows.net,  database: ContosoDW }
  prod: { kind: azure_sql, server: contoso-prod.database.windows.net, database: ContosoDW }
  named:
    reporting:
      dev:  { kind: azure_sql, server: contoso-dev.database.windows.net,  database: ContosoReporting }
      prod: { kind: azure_sql, server: contoso-prod.database.windows.net, database: ContosoReporting }
```

| You say | coop uses |
| --- | --- |
| nothing, or `dev` | `ContosoDW` on the dev server |
| `prod` | `ContosoDW` on the prod server |
| `dev@reporting` | `ContosoReporting` on the dev server |
| `prod@reporting` | `ContosoReporting` on the prod server |
| SQL source control | Only the main `dev`, `test` and `prod` entries |

`coop schema compare` on its own compares `dev` to `prod`; `coop schema compare
--source dev@reporting` compares `dev@reporting` to `prod@reporting`. The comments
in `.coop/project.example.yml` carry the same definitions next to the keys,
`/setup-project` and the Project pane print them where they ask, and `coop doctor`
prints one row per entry (a ready named-set row ends with the name to use). Kinds, host
rules and the reader: `docs/tool-contract.md`, "SQL connection targets".

### Azure to Fabric equivalents

Use the optional `platform_equivalents` list to pair an Azure target with its
destination in Fabric.

```yaml
platform_equivalents:
  - name: warehouse
    azure:
      target: dev                       # a sql_targets entry: dev, test, prod or <env>@<set>
      note: "contoso_dw on the Azure SQL dev server"
    fabric:
      workspace: "Contoso Dev"          # the workspace's display name
      item: "Contoso_DW"                # the Warehouse, Lakehouse or SQL database name
      kind: warehouse                   # warehouse | lakehouse | sql_database
      note: "the dev Warehouse"
```

With this pair, “move the warehouse from here to here” means the Azure `dev`
target and the `Contoso_DW` warehouse in the `Contoso Dev` workspace. Coop names
the pair it uses. If several pairs fit, it asks which one you mean.

Use an Azure SQL or Synapse serverless `sql_targets` entry on the Azure side.
The Fabric side uses display names. To run a schema comparison against the
Fabric item, configure its own SQL target as well. The list grants nothing.
Existing target and approval rules still apply.

Edit the list in the project file. The wizard and Project pane preserve it.
`coop doctor` identifies unusable entries and loads the valid pairs. With the
list omitted, the model receives the same launch context as before. See the
[project contract reference](docs/tool-contract.md#azure-to-fabric-equivalents-platform_equivalents-in-the-project-contract).

### Change history: live SQL writes

With Change history on, every live Warehouse SQL write coop runs (asked about or
riding a dev session approval) gets its own History row once its result is back:
time, session, tool, environment (dev, test, prod or unknown), the Warehouse name
from coop's own config, the statement class (CREATE, ALTER, DROP, INSERT, UPDATE,
DELETE, MERGE, TRUNCATE, EXEC, GRANT or other), the objects it names, ok or error,
and the full statement as it ran, literal values, comments and line breaks
included (up to 1 MB; a longer one is cut with a marker naming its true length).
Secret-looking text (a token, a password value, a connection string) is the only
thing withheld: such a statement keeps its row but not its text. Reads, declined
and blocked calls are not recorded. In the Changes pane's History view a live row
opens as a diff in the same viewer as a file: against the earlier live change to
the same objects when there is one (a line says which), otherwise as all new.
With Diff review comments on, you can comment on its lines and send the comments
to coop like any diff's. It has a Copy button. `/history` lists the same rows.
Live SQL rows are kept for 30 days (or `cleanup.days` when that is shorter), then
their day folders are removed at session start and by the daily cleanup. The
guardrails audit log still never holds SQL text.

**Dev safety net (definitions only).** Before a dev or test write that creates,
alters or drops a view, procedure, function, trigger or table runs, coop reads
each named object's current definition (the catalog text for a module; a
snapshot-shaped `CREATE TABLE` for a table's columns) with the same read-only
helper and identity rules as any governed read, bounded (8 seconds in all by
default, `history.capture_seconds` in `~/.coop/config` sets 1 to 120; at most
25 objects) and fail open: if the read cannot run or times out, the write still
goes ahead and the row says `before not captured: <why>`. An object that does
not exist yet is recorded as "did not exist". After the write coop reads the
definitions again and tells you once where to review it: `Live SQL dev write
recorded (change <id>): review it in the Changes pane (History) or Open in
editor for SSMS; undo: /history restore <id> (definitions only)`. Such a row
has Restore in the History view and `/history restore <id>` works on it: coop
builds the undo (`CREATE OR ALTER` with the before-definition for a changed
module; `DROP` for an object that did not exist before, which asks as any drop
does; for a table, a dropped column added back nullable and a column the write
added dropped, while a changed type or nullability, an identity column and
anything coop cannot read back are MANUAL, shown with the before-definition and
never run), shows the diff, says when the object changed again since (its
current definition differs from how the change left it) or when it cannot tell,
and only after you approve asks coop to run the script through the Warehouse
SQL tool, one call per statement that T-SQL wants alone in its batch (a
`CREATE OR ALTER` of a view, procedure, function or trigger), where the usual
approvals apply. The writes it makes are recorded as the undo of that
change and can themselves be undone. Row data is never saved and never restored;
INSERT, UPDATE, DELETE, MERGE and EXEC rows have no undo. Production and
unknown targets are never read. The before-definitions live in the row's own
day folder under the same rules as everything else in the history (local,
never pushed, secret-looking text withheld).

---

## Standards resolution

Coop resolves five governed domains: SQL, DAX, semantic model, Fabric, and
documentation. Precedence is **project/client override → verified canonical generation →
stale last-known-good → bundled copy → unavailable**. The bundled copy is the wiki's
active articles as shipped with this coop release (`config/standards-bundle/`, refreshed
at every release), so a first run or an offline machine still works to the standards;
coop says when it is using it. A project override is the effective authority when
configured; Coop does not silently claim it is canonical.

Launch performs a bounded, fail-soft refresh. Each task receives an immutable standards
snapshot (one content-addressed file per domain; its hash is the resolution identity),
and the self-check reads the same snapshot so the rules coop writes to and the rules it
checks against cannot drift mid-task. Provenance or integrity failures reject a candidate rather
than partially applying it. Run **`/standards-status`** to inspect effective authority,
generation, freshness, and degraded state. `config/standards-registry.json` names the
canonical repository and branch. `coop doctor` reports without refreshing: on an install
last launched more than 15 minutes ago its sync row reads `stale @ last checked N min
ago` and the cached standards stay green as last known good; only a refresh that failed
(`failed`, with the reason) turns them into warnings. `coop sync` refreshes now.

The canonical standards are the `cooptimize/coop-standards` wiki, read the way the team
reads it: every Markdown article whose front matter has `status: active` (under `SQL/`,
`Power BI/`, `Technology/`, and any new folder). Coop does not read the repo's assembled
files for older clients (`standards.yml`, `standards/*.md`) or anything under
`deprecation/`. Articles map to Coop's domains by front matter: `domain: sql` is SQL;
`domain: powerbi` is DAX when `artifact` is `dax_expression` or `measure`, and semantic
model otherwise; any other domain keeps its own name, so a new one resolves without a Coop
release. When you write or change SQL, DAX, a model, or a report, Coop injects the domain's
general articles (layer and technology `agnostic`, such as SQL Conventions) plus the articles
whose layer, artifact, technology, or title match the task, each with its path, SHA-256, and
the repo revision. A domain with fewer than three articles (today DAX) gets all of them.

Source-system articles (`domain: source`, the wiki's `Source Systems/` folder) are chosen by
the project, not the prompt: every SQL, DAX, model or Fabric task gets the ones whose
`technology` fits the project file's `source_systems` list. Every Cooptimize client's
source is Dynamics 365, so a project file without the key gets both `d365_fo` (Finance and
Operations) and `d365_dataverse` (Customer Engagement, Project Operations), plus the shared
`d365` exports article; `source_systems: [d365_fo]` narrows it and `source_systems: []`
turns them off.

Two layers pick the domains. A keyword classifier reads the prompt. SQL wording (a Fabric
warehouse, silver or gold objects, `dim.`/`fact.` names, a sproc) outranks "fact table" or
"dimension table", so gold SQL work does not get the Power BI table articles unless the
prompt also names Power BI, DAX, a semantic or tabular model, a dataset, a visual, a sort
by, a model or a measure ("Create the gold fact table for budgets and add a Budget Amount
measure"). A bare "model" is not Power BI context for measures ("the churn model", "the
business model canvas"), and neither is a template placeholder (`[Project Name]`), a visual
for slides or a visual merchandising role; a measure table needs a model, other measures
or Power BI context, and a web domain before "views" (`example.com views`) is not SQL.
"Format strings" count as Power BI context, so "fix the format strings on the
currency measures" gets the DAX articles; "relate", "related" and "relating" match the
relationship articles; "proc" and "sproc" match Gold Stored Procedures; and a prompt that
names an object in a layer's schema (`silver.custtable`) ranks that layer's overview
articles (artifact `agnostic`, such as Silver Layer) ahead of the layer's other articles.
Report work is a Power BI report, report pages, a report theme, PBIX/PBIP/PBIR,
drill-through, a Power BI app, or a theme, visual, card, slicer, bookmark or tooltip near
"report".

Under the classifier sits a recall floor read from the wiki's own front matter: a request
that names a layer the articles carry (`silver`, `gold`, `report`) or both words of a
multi-word technology (`fabric` and `warehouse`) gets that domain even when the classifier
misses it ("Review this SP for gold", "Add a new page to the Inventory report with a
card"). A missed standard on real coding work costs more than extra context on chatter, so
the floor gives way only in a short list of known non-coding contexts, and only when the
prompt has no SQL, DAX, Power BI or Fabric signal: a status, progress, incident, expense or
annual report; a report generator, button, viewer or form in app code; gold or silver
badges, medals, sponsors, tiers or colors; README, website, newsletter and marketing-site
wording. Subtotals, a page added to a Power BI report and naming conventions count as a
signal ("Add a Marketing page to the Sales report", "Update the README with the silver and
gold naming conventions"), and a title-case report name ("the Project Status report") is a
report, not a status document. Everyday prompts outside that list that say "report",
"silver", "gold" or "fabric ... warehouse" ("Review the quarterly report with the client",
"Fix the silver merge conflict in the gold branch") still get those articles. A PBIX,
PBIP or PBIR in the prompt is a Power BI file, so those prompts reach Power BI File Types.
Still missed: "chart" does not reach Power BI
Report Visuals, a named model with no Power BI word ("Add a YTD measure to the Finance
model") gets no DAX articles, and a bare "proc" with no layer word ("Fix the proc that
loads customers") gets nothing. `tests/standards-golden.test.mjs` scores a 52-prompt golden
set, holdout rows, everyday negatives and floor-chatter rows, and fails if a row loses a
domain that `main` selected before #101, except three SQL fact and dimension table rows
that deliberately drop the Power BI model.

When no article in a selected domain matches the task, Coop injects the domain's
core-layer articles (for example `layer: semantic_model`), or only a list of the domain's
articles if it has no such layer. Two articles with the same `id` are both kept, and `coop doctor` warns with
both paths. Each domain's selected articles are also written as one content-addressed
domain snapshot in Coop's own storage, which is what the self-check reads.

A project override is one Markdown file per domain in `.coop/project.yml`
(`standards.<domain>.path`; the older `standards.<domain>: <file>` form still works).

---

## Standalone tools

coop installs two standalone pipx tools (`coop-data-doc`, and `coop-schema-compare`,
the schema compare as a command people and CI run on their own: a side is a live
database, a `fabric://<workspace>/<warehouse>` name, a snapshot folder or a repo
folder, and the snapshot layout is the one `coop catalog snapshot` writes) and
exposes six native LLM tools: `data_doc`,
`sql_impact` (live catalog impact trace of one SQL object on the contract's dev/test
`sql_targets` entry), `catalog_snapshot` (the committed dev catalog snapshot: one file
per table, view, procedure and function under the contract's snapshot folder, read
before coop writes SQL and used by coop-data-doc as a SQL source when the client has
none), `schema_compare` (the deterministic compare of two schemas, each a `sql_targets`
entry (`dev`, `prod`, or `<env>@<set>` for a named set such as a Lakehouse beside
the Warehouse), the committed snapshot or a contract repository's `.sql` files read as
code, in any pairing: a sorted diff of schemas, tables and columns, views,
procedures and functions, formatting-only and column-order-only differences
labelled, and an ordered promotion script with a note per
object, destructive statements marked (commented out on request, or per client
in `schema_compare:` of the project file, which `/setup-project` fills in), written under `.coop/schema-compare/`;
`coop schema compare` is the terminal form, `/schema-compare` walks a compare and the promotion, `/deploy-brief` writes the plain-English page a reviewer reads before a deployment (changes by schema, the standards check, downstream impact from the docs, who changed what from git, the destructive list), and `/runbook <name>` walks a client's own `.coop/runbooks/<name>.md` step by step (see [writing a deployment runbook](docs/extending.md#client-runbooks-cooprunbooksnamemd)); nothing is ever applied by the compare), `sql_source` (SQL
source control through `coop-sqlsc` where the client SQL repository has an
`sqlsc.yml` and the user has run `/sql-source on`: coop checks objects out as
`coop-agent:<user>` before changing them, writes dev's changes into the files or
applies the files to dev, pulls the branch and commits the scripted files with one
approval each and never pushes, and can release a commit to dev or test; nothing is overwritten when
an object changed both in SSMS and in the files) and the optional,
config-driven `bpa_review` (Tabular Editor BPA, the deterministic model check).
`sql_impact`, `schema_compare` and `bpa_review` are read-only on every target;
`catalog_snapshot` reads the dev/test catalog read-only and writes only its snapshot
folder; `sql_source` writes its lock table, repo files and, with approval, one commit on
the repository's branch and the dev or test database; `data_doc build` writes
generated documentation. SQL and DAX standards need no tool:
they are applied while coop writes and self-checked before it presents a change.
While coop edits SQL it holds the session's lineage context: the downstream of each
object, filled once from the committed catalog snapshot, the built docs and
`sql_impact`, one line in the edit's result, the detail on `/impact`, and a
guardrail that stops a SQL edit whose lookup never happened.

- **`coop-data-doc`** — progressive SQL and/or Power BI documentation, lineage, and machine-readable
  output. `scan` → `graph.json`; `build` → `manifest.json` + Markdown docs + a
  portal site; `lineage <object>` → one object's upstream/downstream + relationships
  as JSON. Other verbs: `check`, `init`, `setup`, `update`, `upgrade`. coop consumes
  these natively through the `data_doc` tool (including `command="lineage"`) — see
  [Lineage-grounded edits](#lineage-grounded-edits) below.

`coop-sql-review` and `coop-dax-review` were retired in ST1 (their repos are archived);
`coop uninstall` still removes their old pipx venvs when it finds them.

Also available: **`fabric-cicd`** — a Python **library** (no CLI). coop installs it via
`pipx inject ms-fabric-cli fabric-cicd` so `fabric_cicd` is importable in the Fabric
CLI's environment; it's used in deployment scripts (`import fabric_cicd`, validate-only
by default), **not** as a `fabric-cicd` command. `coop doctor` checks it's importable.
There is also an optional, path-configured **Tabular Editor CLI** (set
`tools.tabular_editor_cli.executable_path` in `.coop/project.yml`).

---

## Lineage-grounded edits

coop uses `coop-data-doc`'s lineage **natively**, so it understands up/downstream
impact before it touches an object — without you running anything by hand:

- **Auto-detect.** When you launch `coop` in a folder that has **built**
  `coop-data-doc` outputs (`graph.json` / `manifest.json` / per-object Markdown under
  the configured output dir), `coop-tools` quietly tells the agent the docs are
  available (agent-visible, hidden from the chat) so it consults them first.
- **Look up lineage.** Before analyzing or changing any SQL object, DAX measure, or
  semantic model, the agent calls the `data_doc` tool with `command="lineage"`,
  `object="<name>"` (optionally a `depth`), which returns that object's upstream
  inputs, downstream dependents, and relationships — it reads the focused
  per-object doc rather than re-deriving lineage by hand.
- **Check what a change feeds.** Before presenting an edit to SQL, DAX or model
  source, the agent calls `data_doc` with `command="impact"` and the changed files,
  and lists every downstream object they feed (also the PR description's
  **Lineage impact**).
- **Degrade gracefully.** If the folder has **no** `coop-data-doc.yml` or no built
  graph, lineage is silent and optional — the agent proceeds without it and may
  suggest **`/setup-docs`**: the built docs are an aid, not a gate; the one gate is the live catalog (master plan SQ8): before a SQL object is edited, `sql_impact` must have been asked when a live dev/test target can answer.

This policy lives in [`docs/guardrails.md`](docs/guardrails.md) (lineage-grounding +
auto-detect/degrade) and the `coop-workflow` skill. To create or refresh the docs,
run **`/setup-docs`** in the agent (or `coop data-doc setup` in a shell).

---

## Adding source columns to Silver

Ask coop to add columns that are in the source but not yet in Silver ("add taxgroup
and bankaccount to custtable in dev"), and the `add-silver-columns` skill runs the
client's Schema Manager flow: it uncomments the columns in the generated Bronze view,
runs the pipeline that regenerates the Silver table, then the pipeline that fully
reloads it. It reads everything first, shows one plan for approval, then works one
table at a time and verifies each one (columns, original column types, indexes, row
counts against Bronze) before the next; it stops on any drift or failure and never
runs parent pipelines or refreshes Gold objects and models.

**Where is the Data Warehouse Manager in the project file?** It is this Schema
Manager: the `warehouse_manager` block, a section of its own. It is not part of
`sql_targets` and does not depend on the SQL target kind, so it is not "only for
Azure SQL": `/setup-project` (the "Schema Manager" part) and the Project pane (the
"Schema Manager" section) ask for it for every client, an Azure SQL client and a
Fabric client alike, and the block's own `platform` field says where the pipelines
run (`fabric` for Fabric pipelines, `adf` for Azure Data Factory). When creating a project, answer No to omit the block.
When editing a project, answering No keeps any existing block. `coop doctor` has
no row for the Schema Manager.

The client's setup lives in the optional `warehouse_manager` block of
`.coop/project.yml` (see `.coop/project.example.yml`): the Bronze database and view
schemas, the Silver database, the regenerate and reload pipelines with their
parameters as templates (`TableName: "{table}"`), parent pipelines never to run, and
the Fabric workspace or Azure Data Factory per environment. `/setup-project` and the
window's Project pane ask for it (the Schema Manager question: platform, Bronze and
Silver databases and schemas, the two pipeline names, parent pipelines never run,
notes, and the dev and test workspace or Data Factory); the pipeline parameters are
written once with the defaults and then edited in the file. Without the block, coop
discovers what it can read-only and proposes the block before any write. The skill
runs on dev and test only; for production it writes a run sheet for a person. The
guardrails are unchanged: the view `ALTER` and each pipeline run ask, and production
writes stay blocked without a person's go-ahead.

---

## Official Microsoft Skills Catalog

coop can use the **official Microsoft agent skills**, but they are **subordinate to
Cooptimize skills**: yours always win. The allowed upstream paths and revisions are
pinned in [`config/microsoft-skills.json`](config/microsoft-skills.json):

- [`github.com/microsoft/skills`](https://github.com/microsoft/skills) — Azure SDK /
  AI-Foundry / KQL / Microsoft Docs skills, pinned at
  `3495f50ae0d7b69dcb19c6922db9f80aab6cf79c`.
- [`github.com/microsoft/skills-for-fabric`](https://github.com/microsoft/skills-for-fabric)
  — the full Fabric skill set from v0.3.18 (Warehouse, SQL database, Eventhouse,
  Eventstream, Activator, Spark, Dataflows, pipelines, Power BI reports and
  semantic models, OneLake governance, migrations), pinned at
  `6c11ad58c25992e5d1435ce7cd80d217d5598a31`, together with its shared `common/`
  reference tree so the skills' relative links resolve.

`coop sync` refreshes an immutable catalog under the isolated Coop/Pi agent
directory and atomically advances a last-known-good pointer. Launch resolves only
that local catalog; it never networks. A Microsoft skill is surfaced only if the
current project policy allows it and it does not conflict by folder or frontmatter
`name:` with one of ours.

```yaml
microsoft_skills:
  policy: restricted
  allow:
    - "kql"
    - "microsoft-docs"

fabric_skills:
  policy: baseline
```

Baseline enables `kql`, `microsoft-docs`, and every skill in the pinned
skills-for-fabric catalog (25 at v0.3.18, `sqldw-cli` and `eventhouse-cli` among
them) when the project contract turns them on: `fabric_skills: policy: baseline`
(what `/setup-project` writes), or no `fabric_skills:` block at all but a
`fabric:` section. Outside a repo with a `.coop/project.yml` contract, Fabric
skills stay off (`coop doctor` from your home folder reports them disabled).
On a machine installed as an Azure SQL client (`coop install --platform azure_sql`)
the `fabric:` section alone is not enough: only an explicit
`fabric_skills: policy: baseline` (or an `allow:` list) turns the Fabric skills on.
Use `policy: restricted` with an `allow:` list to load a subset. Legacy
`source` and `load_dir` fields are ignored with migration notices in
`coop doctor`.

Fabric authoring skills may edit SQL and Fabric item definitions. They remain
governed by the Cooptimize workflow: plan-and-approve before edits, back up,
review, show the diff, and **never commit source** — a human reviews and commits.

See [`skills/_microsoft/README.md`](skills/_microsoft/README.md) for details.

---

## Team knowledge (optional)

Configure approved repositories under `knowledge.repos`, then run `coop sync` (or normal
`coop update`). Sync is fail-soft: a remote outage does not prevent launch, and an existing local
Git checkout remains usable. Team skills load beneath Cooptimize's first-party skills, so
local governance wins conflicts.

At startup Coop checks configured knowledge paths and points the agent to the knowledge
skill; literal Markdown retrieval is performed on demand. It can nudge `search-knowledge`
after at least two distinct failed tool results in one session. Use **`/share-learning`** to prepare
a reviewed pull request back to the knowledge source; it never silently publishes or
commits. Experimental `knowledge.sources` v2 remains disabled by default, and semantic
retrieval is not claimed as a production runtime feature.

### TeamAI trial (K1, isolated, off by default)

`coop onboard --config-only` can enable the TeamAI shared-knowledge trial
(`knowledge.teamai`: `enabled`, `team_repo`, `provider`, `role`). When enabled,
`coop sync` installs the manifest-pinned `teamai-cli` with `npm install --prefix`
into `~/.coop/teamai/pkg` (never globally, never a `teamai` from `PATH`) and pulls
the team repository; `coop teamai init` runs once against the sandbox team repository
URL. Every call runs with `HOME`/`USERPROFILE` redirected to `~/.coop/teamai/home`,
a disposable `~/.coop/teamai/workspace` as the working directory, hooks and
recall-quality recording disabled, every inherited `TEAMAI_*`/`CLAUDE_*` variable
dropped, no stdin, a hard timeout (`COOP_TEAMAI_TIMEOUT_SECONDS`, default 60) and a
git push guard (every push URL the CLI's git sees is rewritten to `no-push://`, so the
CLI can fetch and pull but never write to the team repository):
the CLI's data home and the AI-tool settings it would inject into stay inside that
isolated root, never in your real home, the stable coop profile or another agent's
directory. Launch never touches it. `coop teamai recall --query <text>` returns at
most five results with repository, revision, file and author provenance and reports
`no_match`, `partial`, `unavailable` and a `stale` flag honestly; `coop doctor` shows
the trial's state.

Sharing a learning with the trial repository (K2) keeps the review boundary:
`/share-learning` saves the reviewed note and runs
`coop teamai contribute --file <note.md> --title "<title>"`, which sweeps the draft
(secrets, connection strings, URL credentials, a `client-confidential` or missing
`sensitivity:` marking keep it local as `refused`), asks the CLI in `--dry-run` for the
exact `learnings/...` destination and returns a `preview`. Only `--approve`, after the
person has seen that preview, stages the note on a new `coop/learning/<slug>-<stamp>`
branch pushed from a disposable clone (`~/.coop/teamai/stage`) and prints the compare
URL; the pull request is the person's. The CLI's own `teamai contribute` (a direct
write to the team repo's `learnings` branch) and `teamai push` (a pull request opened
from inside the CLI) are never run, and the default branch is never written.

The broader lifecycle (K3) stays read-only and explicit. `coop teamai skills` lists
the team repository's `skills/*/SKILL.md`; with `knowledge.teamai.skills` true
(`coop onboard --config-only`) those skills load at launch through the same
subordinate slot as the knowledge repos' skills (a Cooptimize skill with the same
name or folder wins, the clone path comes from `~/.coop/teamai/state.json`, the
launcher never runs the CLI). `coop teamai maintenance` reports stale learnings
(`knowledge.teamai.stale_days`, default 180), proposals older than 90 days,
malformed notes and duplicate titles, and changes nothing: fixes go through a pull
request on the team repository. `coop teamai compare --query <text>` runs the
bundled local search and the isolated recall side by side on one query and reports
the overlap, the evidence the plan asks for before the local search path could ever
be retired (it is not).

---

## Feedback and bug reports

`/feedback` (terminal and window), Help > Report a problem or the feedback button
in the window header, `/bug` in the window, and `coop feedback` in a shell all do
the same thing: coop asks bug, idea or question, a title and what happened, then
shows the report for you to check and edit. Yes opens a pre-filled "new issue"
page on the coop team's **private** repository (`Cooptimize/coop-feedback`) in
your browser; nothing is filed until you press Submit there. coop sends nothing
itself and needs no token; a copy is saved in `~/.coop/reports` and put on the
clipboard, so you can also paste it into Teams. (In the terminal `/bug` stays
Pi's own report, whose upload coop blocks; use `/feedback`.)

- **In the report:** your words, the coop, Pi, Windows and Node versions, window
  or terminal, the model, and the session's last five errors (one line each).
- **Never in it:** the conversation, prompts, answers, file contents, query
  results or the project file.
- **Redacted before you see it:** the client, repository, folder, server,
  database, workspace and item names from the project file and
  `~/.coop/client.json`, your Windows user and machine names, paths, emails,
  ids, links, servers, secrets, and, in error messages, SQL and quoted names.
  Your edits are redacted again before the page opens.
- **Another repository:** set `feedback.repo` (`owner/name`) in
  `~/.coop/config`, or `COOP_FEEDBACK_REPO`.

---

## Support Center and fleet health

`coop support [--json] [--incident] [--export PATH]` collects sanitized local diagnostics,
standards status, and a bounded incident timeline without network access or model/Pi
availability. It sanitizes before persistence, retains the newest 200 events and 10 default
bundles, and exports a bundle by default for escalation.

Set `fleet.publish_dir` in private Coop config, then run `coop doctor --publish` to write a
per-host/user JSON snapshot. Aggregate snapshots with:

```powershell
scripts\fleet-digest.ps1 --format md         # add --send or --dry-run
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\fleet-digest.ps1 --format md
```

The digest flags failures, warnings, and stale check-ins, shows each machine's coop version
with its `git describe` when the snapshot carries one (`coop_describe`, from a git checkout),
and can render Markdown/HTML or send through Microsoft Graph when configured.

---

## Footer & splash

coop renders its **own** footer and splash via `extensions/coop-powerline` — it does
**not** use a third-party powerline footer (`pi-powerline-footer` was removed: its
welcome overlay couldn't be disabled, Nerd Font glyphs showed as `?`, and it
duplicated the bar). The footer shows `⬢ Cooptimize · <branch>` on the left and
`<model> · ctx N% · tokens · $cost · <plan usage limits>` on the right, in plain text +
common Unicode (no Nerd Font glyphs). It surfaces other extensions' status text (e.g.
`pi-better-openai`'s plan usage limits / 5h + 7d windows) via
`footerData.getExtensionStatuses()`, so everything is in one clean bar. It is one
line when it fits; in a narrower window the right side wraps onto extra lines, so
usage is never cut off. For that to
work, `coop sync` (also run by `coop install` and `coop update`) keeps
`pi-better-openai`'s own footer in `status` mode in `~/.coop/agent/extensions/pi-better-openai.json`;
its default `replace` mode installs a second footer that wipes coop's. A deliberate
`off` is left alone. The splash is
the truecolor block-art Cooptimize logo (uniform-padded, width-robust). Coop also owns
the terminal tab title (`coop - <session> - <folder>`) so Pi's `π` branding does not
reappear after startup or a session rename. The tab icon itself belongs to the terminal
profile; Windows shortcuts use `themes/coop.ico`, while an existing PowerShell tab keeps
its configured profile icon.

---

## Persistent memory & branding

- **Persistent memory** is provided by **`pi-hermes-memory`** — durable facts,
  preferences, corrections, session search, and secret scanning. Use it for durable
  context; **never** for secrets.
- **Branding** at launch: the Cooptimize **splash** and **footer** (both rendered by
  `coop-powerline` — see [Footer & splash](#footer--splash)), rotating feature
  **tips** with a few easter eggs, and
  the **theme** (`themes/cooptimize.json`). Brand palette (sampled from the logo):
  navy `#00416B`, forest `#42783C`, olive `#82AA43`, lime `#B2D235`, red `#EF412D`.
  Coop enables Pi's quiet-startup setting so the raw context/skills/prompts/extensions
  inventory stays hidden; those resources still load normally. `coop sync` keeps this
  setting, the splash, and the vibe assets current.

---

## Updating & maintenance

```bash
coop update          # move to the newest release tag, converge to its manifest, run Doctor
coop update --check  # dry-run core tool status; changes nothing
coop update --edge   # maintainers: head of main + latest upstream, then report manifest drift
coop sync            # refresh governed MCP/catalog/team-knowledge/assets non-destructively
coop doctor          # re-check dependencies and configuration
coop support --incident  # export a sanitized escalation bundle
```

**Updates on a machine install.** The window package installed for this machine
updates itself: the "coop update" scheduled task runs as SYSTEM overnight (and
hourly until it succeeds, and at logon) and installs the newest GitHub release
once no coop from the package is open. Nothing in any account's `~/.coop` is
touched. Each account's own tools follow the package by themselves: the pipx
tools (coop-data-doc, coop-schema-compare, coop-sql-source-control) and the
Microsoft Fabric CLI with its runtime libraries (fabric-cicd, pyodbc) live per
account (Pi and the Power BI/Fabric authoring npm tools are the package's own,
replaced with it), and the first launch of coop (the window or the terminal)
after the task installed a new version says "Updating this account's coop tools
to match coop X in the background" and starts one detached worker
(`scripts\tools-follow.ps1`, hidden, below normal priority, in the built-in
Windows PowerShell) that runs the same convergence functions `coop install` and
`coop update` run, one tool at a time, to the release manifest's exact pins;
coop stays usable meanwhile, and the next launch says how it went. If this
worker is already running, `coop update`, `coop install` and `coop doctor --fix`
report that the account's tools are updating and skip the repair. A tool a
running process holds (a `data_doc` scan, an MCP server) is left as it is when
it is already at its pin, and skipped and tried again when it is behind; a
failed run is tried again at a later launch, not sooner than an hour after it
(doubling while it keeps failing). The
record is `~/.coop/desktop/tools-follow.json`, the log
`~/.coop/logs/tools-follow.log`. Nothing runs for an account the window's first
launch has not set up yet (that launch installs everything once), and nothing on
a developer clone. `coop update` there reports the last check and the installed
version, then brings this account's tools to the package's pins now; `coop
update --check` and the "older than manifest" rows of `coop doctor` say when
the next launch will do it by itself. The install row of `coop doctor` warns
when the task's last run failed and names `%ProgramData%\coop\logs\update.log`.
A dry run for a check:
`powershell -File "%ProgramFiles%\coop\resources\coop\scripts\auto-update.ps1" -DryRun`.

`coop update` keeps Pi, its extensions, standalone tools, and a Git-backed Coop repo
current, then runs Doctor. On Windows, a running Coop/Pi process causes the Pi update to be
skipped and returns nonzero—close every Coop/Pi window and rerun. A zip/shared-drive copy
instead of a Git clone suits only a one-time or offline install: it can update tools but
never the repo layer (skills, prompts, scripts, themes, or guardrails). Replace it with a
Git clone and rerun `.\bin\coop.cmd install`. Private `~/.coop` settings are preserved.

**Release channel.** `coop update` fast-forwards the coop-agent checkout to the newest
release tag on `main` and pins Pi, extensions, and tools to that release's
manifest. A release tag is `vX.Y.Z` whose `VERSION` file is `X.Y.Z`.
The update never moves a checkout backwards: a checkout at or past the newest release
stays where it is. Merges to `main` reach teammates only when a release is tagged. Fresh
clones start on the head of `main` and join the release channel at the next tag.

**Maintainer channel.** `coop update --edge` takes the head of `main` plus the latest
upstream Pi, extensions, and tools; from a detached checkout it re-attaches to `main` when
that loses nothing. `--edge` is sticky: the release channel never moves backwards, so an
`--edge` checkout stays on unreleased `main` until a release is tagged past it, then
follows tags again on its own. To rejoin sooner while staying on `main`, first check that
`git -C <coop-agent> log refs/remotes/origin/main..refs/heads/main` prints nothing, then run
`git -C <coop-agent> reset --keep vX.Y.Z` and `coop update`. For the head of `main` with
manifest pins, run `git -C <coop-agent> pull --ff-only`, then `coop update`.

**When the repo does not move.** Step 1 of `coop update` and the Doctor repo row name the
state and the command that fixes it:

- Tracked local changes skip the move; untracked files do not.
- A branch that does not track `origin/main` is a *hold* and is left alone (a per-machine
  pin). Rejoin with `git -C <coop-agent> switch main`, then `coop update`. `--edge` pulls a
  held branch's own upstream and does nothing on a hold without one.
- Local commits that the next release does not contain block the move. Push them, or set
  them aside on a branch as Doctor shows.
- A clone with no `origin/main` (for example a single-branch clone of a tag) cannot
  follow releases: `git -C <coop-agent> remote set-branches origin '*'`, then
  `git -C <coop-agent> fetch origin`.
- A checkout with no `origin` remote (renamed or removed) cannot move: Doctor shows the
  `git remote rename` or `git remote add origin` command that restores it.
- A detached checkout (for example `git clone --branch vX.Y.Z`) follows release tags
  forward while detached. One detached at v0.23.5 or older runs an updater that cannot
  move it: run `git -C <coop-agent> checkout main`, then `coop update`.

**Fleet pinning.** `coop update` has exactly two fleet modes. **Normal** mode pins Pi,
every extension, and all tools to the exact versions in the release manifest — no registry
queries and no prompts. `--edge` is the only latest/upstream mode. Use `--check` before rollout; it reports Pi, pipx tools, and authoring npm tools,
but does not enumerate managed Pi extensions or the injected `fabric-cicd` library.

**One update voice.** Coop suppresses Pi's self-update notice so a component cannot
drift away from the tested fleet. Developer checkouts check for a new release at most daily. Each account sees
**coop-agent is N commit(s) behind release vX.Y.Z** once per newer release.
Run `coop update` to advance the whole manifest together. Maintainers debugging an
upstream release can temporarily restore Pi's notice with
`COOP_SHOW_UPSTREAM_UPDATE_NOTICES=1`. A launch runs the pinned Pi only: when the
`pi` on PATH is another version (a hand `pi update` or `npm install -g`), coop
stops with the pin-back command (`coop update`) instead of starting it; a
maintainer running an `--edge` Pi on purpose sets `COOP_ALLOW_UNPINNED_PI=1`.

---

## Sharing with your team

> New teammate? Hand them **[Onboarding](https://coop.aaron-jennings.cloud/docs/onboarding.html)** on the coop site: install,
> open, sign in, check, start, with a safe first task.
> On Windows, start them on **[docs/install-windows.md](docs/install-windows.md)**.

coop is distributed as **this Git repo**. Put it on a host your coworkers can reach
(GitHub/Azure DevOps/internal), then each teammate runs the bootstrap once:

```powershell
git clone <coop-agent-repo>; cd coop-agent
.\bin\coop.cmd install        # creates %LOCALAPPDATA%\coop\bin\coop.cmd and adds it to your user PATH; open a new terminal if coop isn't found yet
```

`coop install` is idempotent. coop is one PowerShell implementation
(`bin/coop.ps1` + `bin/coop.cmd`); from Git Bash, `./bin/coop` forwards to it.

Each teammate's machine needs the prerequisites (Node 22.19+, Python 3.10+, pipx, git —
see [Prerequisites](#prerequisites)); the installer pulls everything else from npm
and PyPI. After install, `coop doctor` tells each person exactly what (if anything)
is still missing.

Teammates get pushed changes with the next release tag: `coop update` moves coop-agent to
the newest release **and** updates Pi/extensions/tools (maintainers: `coop update --edge`).

### CI gates for your repos

The three suite tools double as CI gates: SQL review (with SARIF PR annotations),
DAX review, and the lineage-docs freshness + strict-rebuild check. Copy-paste
pipelines for **GitHub Actions and Azure DevOps** — flags, exit codes, artifact
publishing, version pinning — are in **[docs/ci.md](docs/ci.md)**.

### Making it your own / extending it

Coworkers can add their own skills, prompts, themes, and tools — see
**[docs/extending.md](docs/extending.md)**. In short: a new skill is just a
`skills/<name>/SKILL.md` file; a new prompt is a `prompts/<name>.md`; both load
automatically on the next `coop`. Commit and push; teammates get it with the next release
tag (maintainers: `coop update --edge`). A prompt or skill can also live with one
client (`.coop/prompts/`, `.coop/skills/` beside the committed contract) or with you
alone (`~/.coop/prompts/`, `~/.coop/skills/`); the shipped copy wins a name clash,
then the client's, then yours, and `coop doctor` lists what loaded from where.
