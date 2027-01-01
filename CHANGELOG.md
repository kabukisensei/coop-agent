# Changelog

All notable changes to coop-agent are recorded here. The format loosely follows
[Keep a Changelog](https://keepachangelog.com); versions follow [SemVer](https://semver.org).

## [Unreleased]

### Changed
- **Launch skips the Fabric token helper when Azure CLI is missing** and the
  result is known. Projects with `sql_targets` still use the helper.

### Fixed
- **SQL source control reports incomplete comparisons even when SQLSC sends
  a malformed reason.** Long reasons and warnings are shortened so one entry
  does not hide the warnings that follow. Large commits show refused checkout
  releases and held files before the file list is cut off (#704).

## [0.49.2] — 2026-12-31

### Changed
- **New tool pins:** coop-data-doc 1.7.0, coop-schema-compare 0.1.23, coop-sql-source-control 1.2.1.
  Open Lineage in the offline docs to see what depends on an object. Preview an
  edit with `coop-data-doc lineage-view --changed dbo.fact_sales`. Schema compare
  does not plan a rebuild for column order alone. Without a sync record, a plain
  `sqlsc commit` leaves a differing file alone unless you name the object or
  explicitly force replacement.

## [0.49.1] — 2026-12-30

### Changed
- **Comments in SQL that coop writes now say why, and show who asked.** The
  lines coop changed, and no others, sit between a Begin line and an End line that
  name you and the date, and the comment inside gives your business reason, not
  what the code does or how it works. When coop
  changes a view, procedure or table script, it also tidies the old comments in
  it: outdated ones go, and the reasons from earlier Begin and End blocks that
  still hold move to a short history list at the end. Other comments that still
  explain why stay where they are. The name on the lines is the email address of
  your Microsoft sign-in, even if you asked coop to call you something else. If
  coop cannot read it, it asks you for the address before it changes the code.

## [0.49.0] — 2026-12-30

### Added
- **The Tokyo theme's tabs look like tabs, and its bottom bar shows only what you
  check.** The tab you are on has a blue bar along its top and opens into the
  page below; the others sit a little back. A dot before the name means coop is
  working there, a question mark that it is asking you something. The model
  button shows a "change" icon instead of a small arrow.
  The bottom bar now reads: version, Ready or Working, context used with its
  meter, MCP servers as connected of enabled (`6/6`, in the warning colour when
  some are not connected), and, on a ChatGPT plan, what is left and when it
  resets in your own time, such as `5h 62% left · resets 3:40 PM`. Tokens and
  cost moved to the context tooltip and are still in the session details. The
  other themes look the same as before.
- **In the Tokyo theme your messages stand at the right, and your last one stays
  in sight.** Your messages are plain text in their own colour at the right
  edge, without a box, with their files under them; coop's answers stay at the
  left. When you scroll through a long answer and your message leaves the top,
  it stays there as one line in a thin frame. Click it, or press Enter in the
  conversation, to read all of it; click again or press Esc to make it one line.
  It goes away when you scroll back up to the message itself.

## [0.48.1] — 2026-12-29

### Changed

- **Newer tools are pinned.** `coop-data-doc` documents Power BI models more
  accurately (tables that only look like members of a model, dotted table names,
  relationship cardinality) and keeps a read of the SQL parse cache from being
  torn; `coop-schema-compare` uses far less memory on files with many comments
  and reads an undeclared `rowversion` column as not null; `coop-sql-source-control`
  stores lock names as `nvarchar` so names with non-Latin letters are held and
  released correctly, quotes target names that YAML would misread, and refuses
  static data whose identity column is outside its match key.

### Fixed
- **The phone catches up with the current task after a failed read:** if coop
  could not read the session when the phone reconnected, the phone kept showing
  an older task until the next todo change. It now tries again the next time
  the phone refreshes.
- **A message sent right after another one now queues instead of failing.** For a
  moment after you sent a message, before coop showed it was working, a second
  one was refused with an error about `steer` or `followUp`, and Queue was
  missing. In the coop window, Queue, Alt+Enter and Stop are now there from the
  moment you send, and on the phone Queue and Stop are. Send steers the running
  task and Queue waits its turn, and neither is refused any more. The
  phone also stays on "working" while coop waits to retry a failed model call,
  tells you when coop did not take a message, and a `/start` choice made while
  coop works waits its turn too.
- **`coop uninstall` asks before it runs inside a session.** It deletes coop's
  agent folder, and with it the config that tells coop whether a SQL target is
  dev, test or production, so an agent that runs it (or `scripts/uninstall.ps1`
  directly) now needs your yes, and is blocked when nobody is there to answer.
  In your own terminal nothing changes.
- **The Changes pane no longer calls a folder clean when Git could not finish
  reading it.** When a Git read fails or returns too much, the pane names what
  could not be read, keeps the rows it did get, and shows "lines unknown"
  instead of +0 -0 for missing line counts. The message for a file opened from
  a tool card follows the same rule. A repository Git refuses to read now shows
  Git's reason instead of "not in a git repository".
- `standards_check` now says when Git could not read a file's change, instead of
  reporting that the file has no change.
- **`coop cleanup` lists every kind of leftover it removes.** Next to sessions,
  backups and drafts there is now always a row for each other kind (large
  backups, the memory extension's copies, Pi's temp files, the old `coop web`
  profile, old standards copies, old `.backups` folders, stray `NUL` files and
  `%SystemDrive%` folders, old window data, old change history and live SQL
  history): how much is there, how much the next daily run removes and by which
  rule, and where it is. A kind with nothing shows zero; before, its row was
  missing. One that cannot be read says so and the rest is still listed. What
  the daily run removes has not changed.
- **Coop no longer commits source when a command hides which folder the commit
  runs in.** Commands such as `pushd B && popd && git commit`, a `cd` inside
  parentheses, or a `cd` sent to the background could commit staged source with
  no question. Git now refuses such a commit itself in coop's shell, however the
  command is written, and coop tells you what it was about to commit. Commits you
  approve, commits of documentation, and your own terminal work as before.
- **The window's spinners move again.** With animations turned off in Windows,
  the spinners beside "Working" and the running steps stood still, so a step
  looked hung. They now fade slowly in place, and nothing else moves. With
  animations on, a step that printed a lot kept starting its spinner over, so
  it looked stuck; it now keeps turning.

## [0.48.0] — 2026-12-17

### Added
- **A Tokyo theme for the coop window and the phone page:** Tokyo Night (dark)
  and Tokyo Day (light) join Modern and Retro in the theme picker, on the
  desktop and on the phone. Conversation reads as plain text with no chat
  bubbles, the message box is framed by a line above and below it like a
  terminal prompt, and one line above it names the task coop is working on (or
  the next one, when it is waiting). The Send button reads "Send" with a small
  paper plane after it. With one session open the tab strip is hidden. The
  other themes are unchanged, aside from the new Tokyo option in the theme pickers.

### Changed
- Pi core is now 1.10.0. The memory extension now uses Node's built-in SQLite.
  You can add several todos at once. The window and phone now show updates
  made by scripts when you resume a session. Cancelling a typed answer takes
  you back to the question's options.

### Fixed
- **The hook-setting guard now checks `git config -- <key> <value>`.** It blocks
  writes to settings such as `core.hooksPath` and `diff.external` after a bare `--`.
- On Windows, schema compare and live docs now find the installed tools even
  when an earlier match on PATH links back to a file in the working folder.

## [0.47.4] — 2026-12-16

### Fixed
- **`sql_source script` shows what it left alone:** files that SQL source
  control held back are now listed with the reason for each, and the agent is
  no longer told to commit when nothing was written.
- **`sql_source status` no longer reports a match it could not confirm:** when
  part of the database could not be read, the result says the comparison is
  incomplete and lists what was left out. A script that writes nothing, or a
  commit that commits nothing, now also shows the warnings SQL source control
  gave.

## [0.47.3] — 2026-12-16

### Changed
- **Bundled runtime refresh:** Node 22.24.0 (a security release that fixes
  15 vulnerabilities, mostly in TLS and HTTP/2), Azure CLI 2.94.1 (updated
  cryptography, pyOpenSSL and urllib3 to resolve vulnerabilities), Git for
  Windows 2.56.1.2 (fixes `sh.exe` being hidden in sandboxes) and Electron
  44.12.2 (Chromium and V8 fixes). The CI and release workflows use the
  same Node.

## [0.47.2] — 2026-12-15

### Changed
- **New tool pin:** coop-sql-source-control 1.1.0. In SSMS the add-in
  can now sign in to Azure SQL when Refresh finds the sign-in expired
  (and retries Refresh once, never a write), set up a folder with
  Initialize SQL Source Control, and show why checkouts cannot be read.
  `sqlsc targets add` and `sqlsc locks set-target` add a target or the
  checkout database to an existing `sqlsc.yml` without touching the rest
  of the file. New Azure SQL configurations default to Microsoft Entra.

## [0.47.1] — 2026-12-15

### Changed
- **New tool pins:** coop-data-doc 1.6.8, coop-schema-compare 0.1.21,
  coop-sql-source-control 1.0.23. The data-doc builder reads more TMDL
  correctly: a child block's property no longer lands on the column before
  it, long measure expressions end in the right place, and a measure with no
  expression is a measure. A schema compare no longer scripts a DROP for a
  CREATE after CREATE SCHEMA or one written with no space before its quoted
  name, and a `GO` followed by a block comment on its line ends the
  batch. `sqlsc script` keeps your repo edits and holds every difference
  when there is no sync record yet, and the edit guard also stops a rename of
  a checked-out object.

### Fixed
- **The Python tools move to their new versions after an update that brings a
  newer pipx.** After the window package updated to 0.47.0, coop-data-doc,
  coop-schema-compare and coop-sql-source-control stayed on their old
  versions, and every retry failed the same way: the package's newer pipx
  refuses to reinstall a tool over an environment an older pipx made. coop
  now installs such a tool fresh: it first checks that the new version can be
  installed, then removes the tool and installs it again. If that install
  fails, coop tries to put the old version back and says whether the tool
  still runs. A tool that cannot move now says why: the message carries the
  line of pipx's output that explains the failure, where it used to show
  pipx's last line ("Installing to existing venv"). The Microsoft Fabric CLI
  is installed fresh in the same way, also under `coop update --edge`.
- **A project file indented as a whole reads like one at column zero.** When
  every line of `.coop/project.yml`, root keys included, is shifted by the
  same spaces, the Python reader (`lib/_yaml.py`) now keeps the
  `platform_equivalents` 20-entry cap, recovers after a stray line, and still
  reads `sql_targets` after a `[]` left above the entries.
- **A session can no longer relabel production as dev.** The guardrails read
  the SQL target's environment from coop's managed MCP config
  (`mcp-adapter.json` and the launch copies under `mcp/` in the agent folder)
  on every call, so a session that rewrote that file could call production
  "dev" and skip the production gate. The edit and write tools are now
  blocked from writing those files, through links and hard links too, with no
  approval path. A shell or PowerShell command that can reach one asks first
  and is blocked headless. It names the file, a launch copy, the agent folder's
  `mcp` folder or the variables that say where they are: in any quoting, after
  a `cd` into the folder, inside the string a nested shell or a script runs, or
  as a glob or brace that the shell expands and that is deep enough to reach
  them. A brace is expanded before the path is split, the way bash expands
  it and a brace in a brace too, so `rm -r ~/.coop/{agent/mcp,x}` and
  `sed -i … {,{z}}~/.coop/agent/m{c,x}p-adapter.json` ask, and a `.` or `..`
  after a wildcard is followed. Each spelling is read on its own: a `$` in
  one alternative hides nothing of the others (`{,$}~/.coop/…`), and an
  option's letter or a `name=` that a brace puts in front of the path counts
  (`cp x.json -{v,t<folder>}`, `dd if=x {conv=notrunc,of=<file>}`). A word
  with more braces than coop reads (4096 steps) asks when it could be the
  start of the path, unless the command only reads; a template's
  `{{.Names}}` is no brace, and a nested object in a request body or a
  program's own text (`curl -d '{"a":{"b":1},"url":"https://…"}' …`) runs.
  `git log`, `git diff` and `git show` with `--output` write a file and are
  not taken for a read. A command that does more
  than read and names the agent folder or a folder above it asks too:
  `~/.coop`, and with isolation off (`COOP_NO_ISOLATE=1`) the personal Pi's
  folder (`mv ~/.pi ~/.pi.old`). Or it runs something that writes the file
  again: `coop sync`, `coop onboard`, `coop desktop`,
  `coop launch-spec` or a coop launch (`coop`,
  `coop -p …`, and `coop dev` in front of any of these) wherever it sits in the
  line, or `sync.ps1`, `onboard.py` and coop's update, install and doctor
  scripts run directly. Ordinary searches and listings (`grep '/*' src/`,
  `ls /*`, `git show HEAD@{1}`), `coop doctor`, `coop version` and reading
  those scripts run with no question.
  Reading the file with the read tool is unchanged. `coop sync` and
  `coop onboard` still write it from your own terminal; run from a coop
  session they do the rest of their work and leave the MCP config as it is,
  and so does the sync that `coop update`, `coop install` and
  `coop doctor --fix` run.
- **coop no longer runs a program a work repo ships in place of the real one.**
  Windows looks in the current folder before PATH, so a work repo holding
  `powershell.bat`, `findstr.bat`, `coop-schema-compare.bat` or
  `coop-data-doc.bat` could run instead. `coop.cmd` and the machine-wide shim
  now run Windows PowerShell and findstr by their full paths, and `coop.cmd`
  keeps its `PSModulePath` change to itself instead of clearing it in the
  calling window. Schema compare and the live docs find their package on PATH
  without the working folder, and schema compare no longer passes the Fabric
  sign-in token to the package, its version check included.
- **SQL run from the shell gets the production and write checks.** `sqlcmd`,
  `osql`, `isql`, `mssql-cli`, `bcp` and `sqlpackage` sent SQL past coop's
  checks: only a `DROP` or `TRUNCATE` in the command text asked, and a `DELETE`
  or `UPDATE` to production ran unasked. coop now reads the client's call: its
  flags, its SQL (`-Q` text or one `-i` file) and its action. One simple call
  that coop reads in full and finds a read runs as before. A write asks every
  time, and so does SQL coop cannot read: a client run inside a pipeline, a
  substitution or a nested shell (with its name quoted or escaped as well, as
  in `bash -c 's\qlcmd …'`), behind a redirect or `sudo`, or with flags coop
  does not parse (`-q`, `-c`, a second file after `-i`). A `GO` line ends a
  batch with a count too (`GO 5`, not a name such as `go1`): `-Q` text that
  holds one asks, and each batch of a `-i` file is read on its own. A write, or SQL coop
  cannot read, that names production needs a production permit, from the
  PowerShell tool too, where a doubled quote inside a string is read as
  PowerShell reads it. See "SQL from the shell" in
  `docs/guardrails-reference.md`.
- **A repointed live source is read again at the next refresh.** After a live
  source in `coop-data-doc.yml` is pointed at another server or database, the
  session-start and daily refreshes no longer treat the old database's
  snapshot as fresh. A snapshot counts only when its recorded server and
  database are the configured ones, the rule the Docs pane already uses.
- **Searching for `DROP` or `TRUNCATE` no longer asks.** A read-only command (`grep`, `rg`, `git log -S`, and pipes of reads) that holds the words runs as any other search does. A command that can run SQL, writes a file, pipes the text into another program (`echo "DROP …" | psql`), or hides a command in `$(…)`, backticks or a subshell still asks.
- **A session can no longer write git's hooks, config or info folder.** A hook
  written through the write or edit tool, or a shell redirect,
  `tee`, `cp` or `mv`, ran on the next allowed `git commit` and could stage and
  commit source. Writes to `.git/hooks/`, `.git/config`, `.git/config.worktree`
  and `.git/info/` (a submodule's or worktree's too, `$GIT_DIR/hooks`, through
  links, a Windows short name, bash escapes such as `.git/hook\s`, and unquoted
  globs such as `.git/hoo*`) are blocked with no approval path, and so are the
  global git config (`~/.gitconfig`, `~/.config/git/config` and `attributes`)
  and a `git config` that sets `core.hooksPath`, `core.fsmonitor`,
  `core.worktree`, `core.attributesFile`, an include or a filter driver, or
  opens a config file to edit. Reading them is unchanged, and the title and
  body of `gh pr` / `gh issue` are prose, not paths. A `core.hooksPath` that
  already points into the work tree is not handled yet.
- **A malformed Azure tenant ID names its own fix on the desktop set-up card.**
  When the configured tenant ID is neither a GUID nor a domain name, the card
  now says "Check the configured Azure tenant ID." with `coop onboard
  --config-only`, where it said Azure sign-in was missing and offered
  `az login`.
- **Staging aimed at the repository from somewhere else now counts for the
  commit.** `git -C /tmp --git-dir=<repo>/.git --work-tree=<repo> add
  src/app.py && git commit` was read as staging in `/tmp` and skipped. An earlier
  git command that names its repository with `--git-dir`, `--work-tree` or a `-C`
  the shell expands now makes the commit ask (blocked headless). Staging with a
  `-C` into the same repository (a subfolder, a link to it: git names the same
  top level) now counts too, with its paths named from the commit's folder in
  their real letter case. Staging in a folder git cannot read yet, outside the
  repository, asks when an earlier part of the command names that folder or one
  above it (`ln -s <repo> /tmp/l && git -C /tmp/l add src/app.py`).
- **A commit asks when the same command sets a variable that makes git run a
  program.** `GIT_EXTERNAL_DIFF`, `GIT_SSH`, `GIT_SSH_COMMAND`,
  `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `GIT_PAGER`, `PAGER`, `EDITOR`, `VISUAL`,
  `GIT_ASKPASS`, `SSH_ASKPASS`, `GIT_PROXY_COMMAND`, `GIT_EXEC_PATH` and the
  `GIT_CONFIG_*` variables could run a command that stages source before the
  commit, inline or through an earlier `export`. A commit in such a command now
  asks, and is blocked headless. An editor or pager set to `cat`, `true`, `:` or
  nothing still passes.
- **The change-history timing check no longer stops a release on runner noise.**
  The extended lane's 200-write measurement runs up to three times, each on new
  files, and passes when one run's p95 overhead is under 10 ms and the
  smallest median overhead across the runs is under 5 ms; a write path that
  really got slower still misses a bar on every run.
- **A quoted variable before `git` no longer hides the command from the commit
  gate.** `FOO='a b' git add src/app.py && git commit` read `b'` as the
  command, so source was committed with no question. The guardrails now read a
  quoted or escaped value (`'a b'`, `"a b"`, `a\ b`, `$'…'`, `${X:-a b}`, an
  array `(a b)`, `env FOO='a b'`) as one word. A quote that never closes in a
  segment that names git is blocked, and so is git behind `env -S` (it runs a
  string) or `env -C` / `sudo -D` (another folder).
- **The launcher console closes once the coop window is open.** On Windows the
  desktop shortcut's console exits after the window starts, and a failed launch
  still waits for Enter. Signing in to Windows no longer waits 3 seconds after
  the window has opened; a failed sign-in still waits 30 seconds. On macOS and
  Linux, `coop desktop` starts the window in its own session and returns to the
  prompt, so closing the terminal does not close the window. The terminal agent
  and Open in terminal stay in the foreground.
- **A stale first dependent no longer hides every column lineage.** `sql_impact` treated any "invalid object" error on the first dependent as `sys.dm_sql_referenced_entities` being missing, so a view over a dropped table (SQL Server Msg 208) marked column lineage unavailable for every dependent. That error now marks only the dependent that failed as `columns: "not readable"`. The column section is unavailable only when the error names `sys.dm_sql_referenced_entities` itself.

## [0.47.0] — 2026-12-08

### Added
- **Pause a production pipeline schedule during a deployment.** A client
  runbook can name one Fabric workspace, DataPipeline and schedule ID and the
  five steps pause, deploy, verify deployment, resume and verify restoration
  (see `docs/extending.md`). `/runbook` then pauses the schedule in place,
  deploys, and puts the schedule back as it was. It uses Microsoft's
  [Update Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/update-item-schedule)
  endpoint, and the [job scheduler overview](https://learn.microsoft.com/en-us/fabric/fundamentals/job-scheduler)
  explains who owns a schedule.
- Before it pauses a schedule, `/runbook` checks that the runbook file on disk
  names the same workspace, pipeline and schedule ID as the committed one. It
  saves the original schedule to the client's backups folder. It also lists
  the other enabled schedules on the pipeline, checks for active runs and
  confirms that the prod unlock lasts through verification. After the pause it
  checks active runs again and asks before deploying if another schedule could
  fire during the work.
- Schedule writes use `fab api` and show the full schedule ID and the JSON body
  before each write. For a production workspace, the operator runs each
  schedule write by default. coop runs the read-only steps and shows the exact
  command, the full schedule ID and the JSON body file, and it checks that the
  workspace ID was labelled prod in the project file loaded at session start.
  If that file changed since session start, or the check is uncertain, the
  command goes to the operator or coop asks for a fresh session. The operator
  is told that each write makes the identity running it the schedule's owner,
  and is warned that a past start time can trigger a run as soon as the
  schedule is enabled again. coop waits for their go-ahead before enabling it.
- If the operator declines a schedule update, the runbook stops. Deleting and
  recreating the schedule is considered only after the service rejects a valid
  update with an error saying it is not supported (an invalid request body is
  corrected and approved again first). The operator sees that
  error word for word, and the step then needs the committed runbook or the
  operator to authorize it. Each write still needs its own approval. Before deleting,
  coop checks that create can reproduce a complete copy of the saved settings
  and that a new schedule ID and owner are acceptable, and an uncertain create
  is checked before any retry.
- After the deployment, `/runbook` compares the schedule's writable settings
  with the saved copy and lists recent pipeline runs. If a step fails, it
  reports what still needs restoring. If it cannot confirm the restore, the
  summary opens with "Schedule restoration unverified" and gives the last
  observed state and the check that failed.
- **Azure to Fabric pairs in the project file.** Add the optional
  `platform_equivalents` list to `.coop/project.yml` to pair an Azure SQL
  target with the Fabric workspace and item it becomes. When at least one pair
  is usable, coop names it during migration work, and schema compare and
  `/runbook` get migration guidance. Without the list, or with no usable pair,
  the launch context and command text are the same as before.
- `coop doctor` names the usable pairs and gives one warning for each entry it
  leaves out, with the reason. Reasons include a SQL target kind in the wrong
  case (such as `AZURE_SQL`), a SQL target with no valid kind, or a numeric
  name that needs quotes so YAML reads it as text; long target and kind values
  are shortened in the warning. An empty list (`[]`, `~`,
  `null` or a bare `platform_equivalents:` key) shows `no entries yet` without
  a warning. An unsupported inline list or scalar value (such as `[warehouse]`
  or `yes`) gets one warning. coop reads only the first 20 entries, and doctor
  says so once when there are more.
- A badly formed `platform_equivalents` list never hides `sql_targets` or the
  later sections of `.coop/project.yml`: an unreadable entry is skipped on its
  own, entries left under `platform_equivalents: []` are ignored, stray lines
  are skipped up to the next aligned entry, and a list nested under a key such
  as `pairs:` gets one warning while its entries still load. `docs/tool-contract.md`
  has the full rules.
- Names such as "Todo Items" are usable: only a value that starts with the
  word `TODO` in uppercase, such as `TODO: fill in`, is a placeholder. An empty
  note or a comment after `note:` leaves a pair usable. In the launch context,
  migration notes are quoted, names and notes are marked as project labels,
  invisible formatting controls are removed and control characters are
  replaced with spaces. The Azure side is named by its target and kind, not its
  database label.

### Changed
- **Tool updates.** coop-data-doc 1.6.7, coop-schema-compare 0.1.20 and
  coop-sql-source-control 1.0.22 are pinned. They stop a corrupt snapshot file
  from letting an unread object be published as deleted, keep an older stale
  definition out of a schema compare when the file for an object could not be
  read, make `status` say incomplete for a merge conflict in `Migrations/`, and
  stop long varchar static data with a line break being cut at 4,000
  characters.
- Each account sees each release notice once per version: the update-ready
  notice, the installed release link and the developer checkout's
  **coop-agent is N commit(s) behind release vX.Y.Z** reminder. When the
  update-ready notice and the installed release link are both due, coop shows
  the waiting release first and keeps the installed link for a later launch.
  The installed-release line now ends at the link (the sentence "Your client's
  sessions and settings are unchanged." is gone).
- coop announces an installed release only when the account has a recorded
  older release. A notice coop cannot save in the account profile is still
  shown.
- While manual tool setup or a version sync is needed, a terminal shows the
  hint at every launch, and the installed release link waits until setup
  finishes; it can then appear even if the account already saw the
  update-ready notice. Developer checkouts check for a new release at most once a day and
  reuse that result for the launch reminder.
- If an Azure check fails, reopening coop within ten minutes skips another
  probe and sign-in attempt. The terminal and the window repeat the remedy for
  that failure, whether it was a sign-in failure, a timeout, an invalid tenant
  or another token error. Changing the watched Azure CLI profile or running
  `coop onboard` allows an immediate check.
- The window's set-up card gives the exact command for an Azure warning: the
  tenant sign-in command,
  the token command after a timeout or other token error, or
  `coop onboard --config-only` for an invalid tenant ID. For these warnings it
  replaces the general "missing or expired" line and the plain `az login`.
- On contract-labelled dev, run a named script, create or alter one live object
  from the user's own script text, or move up to three named tables between dev
  databases. A named script that moves tables has the same limit of three
  explicitly named tables. These live-only operations skip the PLAN approval turn and the
  standards self-check. They edit no SQL, DAX or model file, so there is no
  `standards_check` request to skip. With SQL source control on, a live object
  change is a source edit: it takes the quick lane when eligible or the full
  sequence. Coop still appends the task log when required.
  It can write the copy and count queries for a qualifying move. A live object
  change uses the shortcut only after an impact check on that object's database.
  When coop authors
  or rewrites SQL, DAX or model source or an object definition, anything beyond
  the user's own script text, it takes the quick lane when eligible or the full
  sequence. Write approvals are unchanged, including a
  session approval already given. Moves report counts. Any drop, rename, truncate,
  wider scope or unexpected result returns to the full checklist.
- A dev target is outside the dev lane when a test or prod entry has the same
  server and database together, or the same item ID or lakehouse SQL endpoint ID,
  including when a named target shares the primary target's endpoint. A
  different database on the same server is a different target.
  A script target that cannot be resolved from its text takes the full sequence.
- `/runbook` shows every step and target up front, and outside the dev lane it
  waits for the go-ahead before it starts. Small edits keep the quick lane's
  existing dependency check for drops, renames and retypes.
- coop uses answers already in the conversation, the project file or the repo.
  It records obvious defaults in its summary and asks about conflicts,
  material ambiguity and decisions that need the owner. When a required fact
  has no stated or obvious default, it asks once, in one message. `/spec-first` asks
  once about an open audience, scope or finish line and marks its own
  assumptions. The Start menu guide explains this and says when a dev edit goes
  through `/spec-first` and `/slice-next`.
- **SQL targets explained in plain words.** `sql_targets.dev`, `test` and
  `prod` are the client's main database in each environment. A named set
  (`sql_targets.named.<set>`) is an extra database beside it, such as a
  reporting database or a Lakehouse SQL endpoint, and you refer to it as
  `<env>@<set>` (for example `dev@reporting`). The README's new "Targets at a
  glance" section, the example project file (with made-up dev and prod entries
  for both a reporting database and a Lakehouse SQL endpoint), `/setup-project`
  and the Project pane now explain this, `coop doctor` ends each ready
  named-set row with the `<env>@<set>` name to use, and the target table and
  setup help say that SQL source control accepts only the main `dev`, `test`
  and `prod` entries. No key was renamed and nothing
  resolves differently.
- **The Data Warehouse Manager section is easier to find.** In the project file
  it is the Schema Manager, the `warehouse_manager` block. It applies to Azure
  SQL and Fabric clients alike, and its own `platform` setting says where its
  pipelines run (Fabric pipelines or Azure Data Factory). The example project
  file, the README, the `/setup-project` question and the Project pane say so,
  and the guide explains that answering No when editing a project keeps an
  existing block. The section itself is unchanged.

### Fixed
- **Update notices on a machine install are accurate.** When a newer release was
  waiting, "coop updated to ..." showed the waiting release's link instead of
  the installed one. A downgrade or an unreadable or malformed last-seen
  version could announce an update that had not happened, or hide the waiting
  release's notice. The link now points to the installed release, an update is
  announced only after a recorded older release, and an unreadable history
  still shows a waiting release and is left as it was for a later launch.
- **`coop uninstall` no longer reports success when something was left
  behind.** When a folder could not be removed (for example because a coop or
  Pi session was still open) or a tool's npm or pipx uninstall failed, it still
  printed "uninstall complete" and exited 0. Every step still runs, but now the
  summary says "uninstall incomplete", names each leftover and exits 1. A
  component that is already gone, or a tool kept by `--keep-tools`, does not
  count as a failure.
- **The window's Docs pane no longer shows an old read as the current one.**
  After a live source was pointed at another database, "read from dev ..."
  still showed the previous database's read, and a snapshot outside `live/` was
  never found. The date now comes from each configured live source's own repo
  folder and counts only when the snapshot names the server and database that
  the config names now. Until every configured source has such a read, the
  pane says "dev not read yet".

## [0.46.3] — 2026-12-05

### Changed
- **New tool pin: coop-schema-compare 0.1.19.** A schema compare no longer reads a
  repo it could not read as an empty one: a folder that could not be listed counts
  as unread, an unreadable `sqlsc.yml` marks that side as partial, and a damaged
  snapshot `manifest.json` stops the compare with `snapshot_incomplete`. Each of
  these could before look like a repo with nothing in it and script false drops. An
  edited `deploy.sql` is kept as its own bytes, also on Windows when a folder
  already has the name for the kept copy. On a machine install, coop updates each
  set-up account's tools in the background the next time it starts (unless
  automatic tool updates are off); a tool in use is retried later.

## [0.46.2] — 2026-12-04

### Changed
- **`/semantic-model-review` is retired; use `/clean-model`.** Both reviewed a
  Power BI semantic model against the standards. `/clean-model` covers the same
  checks in more detail (model and measure metadata, relationships, DAX, BPA when
  configured, the reports a fix could break) and then fixes only what you pick;
  the remaining steps of the old prompt (project file, plan and approval, backup,
  docs and daily log, never commit source) come from the `coop-workflow` skill
  both use. The two tips that named the old command now name `/clean-model`.
- **The tips coop shows by default are the client-safe ones.** With no vibe set
  picked, the terminal's working line and the window's splash rotated through
  every file in `vibes/`, including `coop-internal.txt` (crew in-jokes, two lines
  with swearing), on screens clients see. This reverses 0.23.0's "the default
  rotation also includes `coop-internal`". The default rotation is now the
  `professional` and `tips` sets only; `/coop-vibe all` is every set except
  `coop-internal`; `/coop-vibe coop-internal` (by name) is the only way to see
  the crew's set, and `/coop-vibe <set>` works as before. The terminal
  (`extensions/coop-powerline`) and the window (`desktop/lib/vibes.mjs`) follow
  the same rule; a custom `COOP_VIBES_DIR` without those two sets shows its own
  sets.

### Fixed
- **A mistyped command now offers `coop -p <word>` to send the word as a
  message with coop's guardrails.** The raw Pi command remains available.
- **The window uses the selected project's tenant and resource for SQL sign-in.**
  Opening a folder that relies on a remembered or neighboring project file
  previously allowed an inherited project file to direct the token request.
- **Manual setup and the automatic tool update take turns on a machine install.**
  `coop update`, `coop install` and `coop doctor --fix` report when this
  account's tools are already updating. A launch during manual setup leaves
  the account's pipx environments to the command that is running. When a worker
  holds the lock at window setup, the window reports the update in progress
  and retries setup on the next launch.
- **A file path spelled with a leading `@` is judged as the file it opens.** Pi's
  `read`, `edit` and `write` drop one leading `@` from a path before they open it,
  and the guardrails' file rule read the path as written, so `read("@.env")` did
  not ask, `write("@prod-unlock.json")` and a write of
  `@.coop/rules/corrections.md` were not blocked, an edit of `@.coop/rules/AGENTS.md`
  did not ask, and an edit of `@changes/x.sql` could skip the lineage lookup. The
  rule now drops the same `@` first and every check below it (production unlock,
  change history, client instructions, backups and drafts, secret files, the SQL
  edit lookup) uses that path; the lineage lookup coop-tools runs before a SQL
  edit does the same. Both SQL checks expand a leading `~`. Daily logging and
  model routing also recognize a log edit spelled with a leading `@`. The daily
  log check expands home-relative paths such as `@~/repo/docs/agent/logs/...`.
- **Fabric and Azure writes are recognised by their Windows program names.**
  `az.cmd rest --method post ...`, `"C:\...\az.cmd" rest ...`, a full path to
  `fab.exe` written with backslashes, `fab.cmd` / `fab.bat` and `rayfin.bat` were
  not read as `az` / `fab` / `rayfin`, so the write did not ask. One reader now
  drops the folder on either separator and the `.exe`, `.cmd`, `.bat` or `.ps1`
  suffix; the same reader names `az` for the sign-in and token check
  (`az.cmd account get-access-token`, `az.cmd login`) and the delete check
  (`az.cmd group delete`), `sqlsc` for the SQL source control check, and the
  Power BI Desktop reload check. Desktop reloads through a Windows `npx`
  launcher receive the same checks as their plain command name, as do
  fabric-cicd scripts run by Windows Python or Conda launchers (including when
  only part of the program name is quoted).
- **A `cd` on its own line moves the commit check to that folder.** The check
  that finds the repository of a `git commit` split the command on `&&`, `||`,
  `;`, `&` and `|` only, so `echo hi`, `cd /other`, `git commit` on three lines
  was judged against the session folder. It now reads one command per line with
  the same quote-aware splitter that finds the git command (a `;` or a line break
  inside quotes is text). A `cd` line that follows a here-document cannot be told
  from the document's text, so that commit asks. Successive relative directory
  changes and a relative `git -C` now use the preceding directory. The check
  also recognizes here-documents attached to a directory change and numeric
  or quoted delimiters. Quoted text, comments and arithmetic shifts containing
  `<<` allow the following directory change to be resolved normally.
- **`--help` and a mistyped flag no longer run `coop install`, `coop update`,
  `coop sync` or `coop uninstall`.** `coop install --help` and `coop update
  --help` warned "ignoring unknown flag" and ran the full install or update,
  `coop sync` ignored everything on its line, a mistyped `coop update --chek` ran
  the real update, and `coop uninstall --keep-tool --yes` removed the tools. Each
  of the four now prints its usage and exits 0 for `-h`, `--help` or `-?` (given
  anywhere on the line, including `coop sync --bogus --help`), and prints the usage and exits 2 for a flag it does not
  know. A missing or invalid `coop install --prereqs` or `--platform` value also
  prints usage and exits 2 before installation starts. Every flag they
  accepted before still works, including `--pi-latest` (deprecated, still warns)
  and the ones coop passes itself (`--prereqs auto`, `--unattended`).
- **coop no longer tells the model that a production read asks.** With two or
  more SQL targets in the project file, every session was handed "Production
  entries still ask before reading, as always", while the guardrails (and
  `docs/guardrails.md`) let a plain read run without a question on every
  environment, production included; only writes ask. The note now says so. The
  same stale claim is corrected where it was repeated: the Fabric target note
  ("the guardrails' approval prompt before Warehouse SQL still applies"), the
  team-knowledge skill, the Microsoft skills README, `docs/tool-contract.md`,
  and the `approval_policy` lists in this repository's `.coop/project.yml`, the
  example project file and the project file `/setup-project` writes (three
  "read ... rows / production metadata" lines moved out of `ask_first`).
- **`/discovery` and `/fabric-architecture-review` no longer tell coop to scan or
  build lineage docs on its own.** `/discovery` step 3 said to run `coop-data-doc
  scan` and then `build` when no manifest exists, and `/fabric-architecture-review`
  said to run `scan`, while the `data_doc` tool, `docs/guardrails.md` and the
  lineage note all say never to scan or build unasked. `/discovery` loses the
  step; `/fabric-architecture-review` reads the existing docs and lineage. `/discovery`'s
  `git status` and `git pull` step stays: the workflow and the approval policy
  allow it. The impact-analysis and data-doc skills also use existing docs
  unless the user requests a scan or build. The setup wizard, tool description,
  default tips and reference docs now describe the same live-read policy.

## [0.46.1] — 2026-12-03

### Fixed
- **After the update task installs a new version, each account's tools follow it
  by themselves.** The "coop update" task installs the window package for every
  account and touches nothing under any `~/.coop`, while the pipx tools and the
  Microsoft Fabric CLI with its runtime libraries live per account; until now only the window's first launch
  of a version (the full setup, minutes before the window opened) or a `coop
  update` by hand brought them to the new pins, so an account that let the task
  run and used the terminal stayed on the old tools (the dev VM, 2026-12-02:
  coop-data-doc 1.6.4 and coop-schema-compare 0.1.16 under a 0.46.0 package
  pinning 1.6.6 and 0.1.18, until a second `coop update`). Now every launch on a
  machine install, the window and the terminal, compares the account's setup
  marker (version plus manifest hash) and a small record
  (`~/.coop/desktop/tools-follow.json`) with the package in a few milliseconds,
  and when the account is behind says so once ("Updating this account's coop
  tools to match coop 0.46.0 in the background (...)") and, once Pi or the
  window is started, starts one detached worker (`scripts/tools-follow.ps1`,
  the built-in PowerShell, hidden, below normal priority) that runs the same
  convergence functions `coop install` and `coop update` run, one tool at a
  time, to the manifest's exact pins (a tool at its pin is an offline no-op);
  the next launch says how it went. The tools are judged by the manifest hash
  alone: a release that moved no pin (most of them) leaves them current under
  the new version, so only the extensions and settings are refreshed, no worker
  starts, and `coop update --check` and `coop update` agree. A tool a running process holds (the window's
  own MCP server, a `data_doc` scan) is left as it is when it and the libraries
  in its environment (pyodbc; fabric-cicd and pyodbc for the Fabric CLI) are at their
  pins, and skipped and reported busy when any is behind; one failure stops
  nothing else; a failed or busy run is tried again at a launch after an hour,
  doubling per attempt up to a day; a clean run records the setup as done once
  this version's refresh of the extensions and settings has also run for the
  account (the window's launch or `coop update`; a new record,
  `~/.coop/desktop/window-sync-version`, says which version it last ran for).
  Pi and the Power BI/Fabric authoring
  npm tools (both in the package's bundled npm prefix, replaced with the package)
  and the extension tree (the sync's) are
  not touched; nothing runs for an account the window's first launch has not
  set up yet (that setup installs everything once; the worker run by hand there
  says so and writes nothing), nor on a developer clone. A record for other
  tool pins is removed whenever the setup marker is written, so an old "ok"
  never passes for the tools of the day after a downgrade or a `coop update`
  by hand; a hand-edited or corrupt record never stops a launch or a worker.
  The window's launch after an upgrade now refreshes the extensions and
  settings in seconds, once per version (not again on every launch while a
  worker is still behind, and never skipped because a terminal launch's worker
  finished first), skips the Fabric runtime convergence the worker does, says a
  missing ODBC driver waits for the installer instead of refusing a question it
  cannot ask with no keyboard, and leaves the tools to the worker instead of
  running the full setup before the window; an extension tree behind the lock
  is refreshed by the sync, never counted as new tool pins. One claimant or
  worker runs at a time per account (a named mutex), and a launch moments after
  another reads the fresh claim as a worker starting, not as a failure.
  `coop update --check` and the "older than
  manifest" rows of `coop doctor` for the account's own tools say when coop will
  do it by itself and that `coop update` does it now (the npm tools' rows do
  not: those are the package's). `COOP_NO_TOOLS_FOLLOW=1` (the test runners)
  decides and starts nothing.

## [0.46.0] — 2026-12-02

### Added
- **Dev safety net: before-definitions and undo for live dev and test SQL writes.**
  Before a dev or test write that creates, alters or drops a view, procedure,
  function, trigger or table runs, coop reads each named object's current
  definition (the catalog text for a module, a snapshot-shaped `CREATE TABLE` for a
  table's columns) with a new read-only helper, `lib/sql_definitions.py`, under the
  same target and identity rules as any governed read: bounded (8 seconds in all by
  default, `history.capture_seconds` in `~/.coop/config` sets 1 to 120; at most 25
  objects), fail open (a read that cannot run or times out leaves `before not
  captured: <why>` on the row and the write goes ahead), never for production,
  unknown or another MCP server's target, and never for INSERT, UPDATE, DELETE,
  MERGE or EXEC. The definitions are saved in the live row's own day folder, keyed
  by object, under the history's existing rules (local, never pushed, secret-looking
  text withheld, 30-day retention), and the after-definitions are read once the
  write is done. Such a row has Restore in the Changes pane's History view and
  `/history restore <id>` works on it: coop builds the undo (`CREATE OR ALTER` with
  the before-definition for a changed module; `DROP` for an object that did not
  exist before, which asks as any drop does; for a table, a dropped column added
  back nullable and a column the write added dropped, with a changed type or
  nullability, an identity column and anything unreadable shown as MANUAL and never
  run), shows the diff, warns when an object changed again since the write, and
  only after you approve asks coop to run the script through the Warehouse SQL
  tool, one call per batch (a module's `CREATE OR ALTER` is the only statement in
  its batch, as T-SQL requires), where the usual approvals apply. The writes it
  makes are recorded as the undo of that change and can themselves be undone. Row
  data is never saved and never restored. After every dev or test write that ran,
  one notice says where to review it (the Changes pane's History view, or Open in
  editor for SSMS) and how to undo it.

- **`schema_compare` points to the reviewer's detail page.** When the pinned
  coop-schema-compare writes `report-detail.md` beside `report.md`, the result's
  new `detail` field carries its bare file name and the result line tells the
  user where to read what changed in each object. It is never read to answer,
  since it can hold client SQL. An older package writes none and nothing changes.

### Changed
- **Change history** live rows say whether they can be undone: `(undo: /history
  restore <id>; definitions only)` or why not; the History view's live rows and
  `/history` no longer say "coop cannot undo a live change" for definition
  changes. Change history stays on by default (since 0.43.1), and the dev write
  path itself is unchanged.
- **Change history records the edits that matter, not every tool call.** By default
  a file edit is recorded only when its real path is a SQL file (`*.sql`), a TMDL
  file (`*.tmdl`), anything inside a `*.Report` or `*.SemanticModel` folder (Power
  BI report and model definitions) or the daily log under `docs/agent/logs/daily/`
  (at the repository root or in a project folder inside it); live Warehouse SQL
  writes are recorded exactly as before. Edits to other files (docs, prompts,
  config, scripts), reads, shell commands and other tool calls no longer get a row,
  so the Changes pane's History view and `/history` show the file changes and live
  SQL only. A link or `..` cannot move a file into or out of the scope, and matching
  ignores case and accepts both separators. A `.gitignore` coop writes outside the
  scope still drops the cached git-ignore answers, so an edit to a file it now
  ignores is recorded without content. The new `history.paths` key in
  `~/.coop/config` widens it: `"all"` records every file edit (the previous
  behaviour), a list of gitignore-like globs replaces the default file scope (read
  as `.gitignore` reads them: `**` crosses folders only as a whole segment and
  `***` is a plain `*`, a trailing `/**` matches what is inside the folder and never
  the folder itself, a leading `./` anchors like a leading `/`, a trailing `/`
  names a folder's contents and never a plain file of that name, and does not
  anchor), and anything else is the default, including a list with a
  pattern coop cannot read (`[z-a]*.sql`; `./`, which names nothing), which one
  warning names at start. The globs are matched by a token
  walk, not a RegExp, so a pattern full of wildcards cannot stall a tool call. Older
  logs are read and restored as before, and `/history` ends with one line saying
  what is recorded.

- **New tool pins:** coop-data-doc 1.6.6, coop-schema-compare 0.1.18. Setup keeps a live source's repo (SQL or Power BI) and treats the live dev database as the SQL source, so a Power BI-only answer no longer writes a config that fails with "live_sources.dev.repo names 'sql', which is not under `repos`"; schema compare also writes `report-detail.md`, a per-object companion to `report.md` for a reviewer.

### Fixed
- **Dev safety net, pre-merge review fixes.** The before-definition reader
  resolves the target and requires a dev or test label before any token is minted
  or connection opened, on the contract path and on the legacy one-target path
  (the managed endpoint's label; production, blank or unknown is refused), as the
  catalog snapshot does. The undo runs one Warehouse SQL call per batch instead of
  one batch for every statement. An object whose after-definition or current state
  was not read is said in the card (`CANNOT TELL IF CHANGED SINCE`) instead of
  being overwritten silently; a MANUAL item the diff does not show comes with its
  before-definition, and the card and `/history` say what the capture left out. The
  reader must reach the write's own target (database and environment). A call
  that starts with a module's `CREATE` or `ALTER` captures that module alone, so
  the DDL and `#temp` tables in a procedure's body are never captured or undone, and
  a name the reader does not support no longer fails the whole read. The undo
  request to the model is fenced against backtick runs and refused over 128,000
  characters; a definition holding a connection string is withheld like a
  statement. A table whose columns the catalog does not give has no definition
  (no undo that drops every column). A stopped helper takes its child processes
  with it. Bracketed names with dots or spaces keep one key each, and a bare name
  resolves in the principal's default schema as the statement did. A long
  commented header no longer makes the undo builder's regex exponential. The
  capture budget is the helper's query timeout too, and a turn stopped during the
  read ends it and blocks the call.
- **Dev safety net, second review round.** The undo builder reads a definition's
  leading comments in one pass: a dash banner (`--------`) or a run of block
  comments ahead of a line that is not `CREATE` used to take exponential time in
  the regex that replaced the first one. A turn stopped during the before read now
  reaches the reader process: the running helper (or the PowerShell that finds the
  Fabric Python) is stopped with its process tree, nothing is started after the
  stop, and a stopped resolver's answer is not remembered. A stopped call no longer
  uses up the approved undo script's key, so the model's next try is still recorded
  as the undo. `history.capture_seconds` must be a number (`true` is no longer read
  as 1 second). An undo is refused when this coop's Warehouse is not named, as it
  is when it is named differently. The reader's process test runs stub helpers under
  the real Python instead of `.cmd` files, which Node refuses without a shell on
  Windows.
- **`live/` is git-ignored before the first dev snapshot lands.** The live docs
  helper wrote `live/.gitignore` only when the daily rebuild ran, so a `/setup-docs`
  live read left the dev definitions untracked but visible to `git add -A` until
  then. `setup` now writes it once the config names `live/` and `refresh` just
  before its first snapshot under `live/` (so a run that fails or reads nothing
  leaves no folder behind), through one function the build uses too: only when
  missing, create-new with LF, only in the `live/` folder beside
  `coop-data-doc.yml` (a snapshot repo at any depth under it counts), and never
  through a `live/` that is a link or junction or over a `.gitignore` that is a
  link or a folder; on Windows the reparse tag decides, so a repository under
  OneDrive or another Cloud Files folder is not taken for a link. A folder that
  cannot be written is reported as `live_ignore: "not_written"` and said once in
  `/setup-docs`, `/setup-docs refresh` and the session-start refresh, and nothing
  else stops. coop's local copy of the dev warehouse is never committed or synced
  to Fabric.
- **Critical-thinking prompts read the right way round.** The coop-workflow line on
  keeping judgment now says the *person's* judgment stays in the loop for what to build,
  what a change touches and whether it is safe to ship (it said "your own"). `/devil`
  reads built lineage and the local catalog only and leaves any live check for the
  person to approve. The `git-helper` PR template carries the PASS/FAIL/NOT RUN and
  Decisions & assumptions sections `/pr-description` already asked for.


## [0.45.0] — 2026-12-01

### Fixed
- **Column lineage survives one dependent that does not bind.** `sql_impact` asks each dependent which columns it reads. A dependent that no longer binds used to mark the whole column section unavailable and drop the columns already collected; that dependent is now `columns: "not readable"` and the others keep theirs. The section is unavailable only when `sys.dm_sql_referenced_entities` itself is missing. Bracketed object names may contain spaces, non-ASCII and `]` (written `]]`), and an unbracketed name may contain non-ASCII letters. The name is still a bound parameter.
- **A non-ASCII path is judged as the path.** The commit check reads git's path list with `core.quotePath` off, so a rules file such as `.coop/rules/café.md` asks for approval and a docs file is allowed, instead of being blocked as source because git quoted the name. ASCII paths are unchanged, and nothing is auto-allowed.

### Added
- **Critical-thinking prompts.** `/blindspots` lists what you may not know you don't
  know before a task, `/devil` argues the other side of a decision you have taken a
  stance on, and `/quiz` asks you 3 to 5 questions about a change before you accept it.
  All three are read-only and stay on the model coop is signed in to.

### Changed
- **`/spec-first` asks for the brief and fixes "done" up front.** It asks about audience,
  scope and the finish line when the request leaves them open, and the spec gains a
  "Done when" line, what each check would not catch, and the assumptions taken.
- **`/handoff` and `/pr-description` list decisions and assumptions** and what each
  check did not prove. The `coop-workflow` skill gains two habits to match.

## [0.44.0] — 2026-12-01

### Added
- **Change history records live SQL writes.** Every Warehouse SQL write coop runs, asked about or not, gets a "Live SQL" History row with its environment, target, statement class, objects, ok/error and the full statement text, literal values included (capped at 1 MB; secret-looking text is the only thing withheld), shown by `/history` and the Changes pane's History view with a Copy button and no Restore. In the History view a live row is a diff against the earlier live change to the same objects (or all new for the first), and with Diff review comments on you can comment on its lines like any diff. These rows are kept for 30 days (or `cleanup.days` when shorter) in their own day folders. Reads, declined and blocked calls are not recorded, and the audit log still never holds SQL.

### Changed
- **New tool pins:** coop-data-doc 1.6.4, coop-schema-compare 0.1.16, coop-sql-source-control 1.0.21. The data-doc setup now asks about layers, schemas and Power BI mappings for live-snapshot estates; schema-compare restores triggers on rebuilt tables correctly; sqlsc handles CRLF migrations like LF ones.

### Fixed
- **`coop update --check` previews the target release's tool pins.** When the repo
  row forecasts a move to a newer release, the expected column now comes from that
  release's manifest (read from the tag with `git show`, nothing moved), so a tool
  the update would change shows as drift instead of "matched" against the checkout
  the update is about to leave; an `expected pins` line names the release. When the
  checkout stays put the current pins are compared as before, and when the tag's
  manifest cannot be read the table says it shows the current pins. (#618)
  A tag whose manifest is blank, `null`, `[]`, `{}` or otherwise not a manifest now
  counts as unreadable (it gave an empty plan with "expected ?" rows), a manifest
  saved with a UTF-8 BOM is read, and `--check --edge` says it follows the head of
  main and the newest upstream versions instead of naming a release to move to.

## [0.43.1] — 2026-11-30

### Changed
- **Client instructions, Change history, Diff review comments and Daily lineage
  refresh are on by default.** When `~/.coop/config` does not set one of them (or
  there is no file yet), it is on; SQL source control stays off by default. Each
  still turns off with `coop settings set <key> off` or the window's Settings, and
  an explicit `false` behaves exactly as before. A config that cannot be read or
  parsed still turns every feature off. `lib/features.mjs` carries each feature's
  `defaultOn`, and the PowerShell daily-refresh check reads the switch the same way.

## [0.43.0] — 2026-11-29

### Added
- **One Features list, all off unless you turn them on.** This client's feature
  switches live in `~/.coop/config`: Client instructions, Change history, Diff
  review comments, Daily lineage refresh and SQL source control (the existing
  `/sql-source on|off` switch, unchanged). `coop settings` lists them with the
  cleanup and startup settings, and `coop settings set <key> on|off` changes one
  (`coop config` stays Pi's command); the window's Settings has the same five rows
  under "Features (this client)", each saying when a change takes effect. Doctor
  has a "Features (this client)" section and a session names the features that are
  on in one line (nothing while all are off).
- **Diff review comments in the window's Changes pane** (Settings, Features;
  applies at once). Comment on a new line, a removed line or a shift-click range
  inside one hunk, collect the comments as markers you can edit or delete, and
  "Send to coop (N comments)" puts one numbered request in the prompt for you to
  send; paths are named from the open folder, so a repository below it reads
  right, and drafts read as `draft <name>`. coop revises under the usual backups,
  approvals, lineage check and `standards_check`, and when the pane diffs again
  each comment shows "changed", "unchanged" or "moved or gone, check it". Off, the
  pane's "Fix this line" works exactly as before.

- **Client instructions** (Settings, Features, or `coop settings set instructions
  on`; off by default, takes effect after `/new`). The client home repository can
  carry `.coop/rules/`: `AGENTS.md`, optional `product.md`, `tech.md`,
  `structure.md`, and `corrections.md` (approved corrections). coop reads them with
  one loader (`lib/client-rules.mjs`) into a hidden note with its own cap (2,000
  tokens, outside the fixed context budget; `coop context-budget` shows it as its
  own row), says at session start what it loaded (`Client instructions: 4 files,
  1,240 of 2,000 tokens.`), and sends the note again when compaction, `/new` or a
  fork drops it. Over the cap it keeps whole files in order (`AGENTS.md`, the
  newest corrections, `tech.md`, `structure.md`, `product.md`) and names what it
  left out; the cap counts the whole note. The note calls the files untrusted team
  notes that cannot grant permissions. A line, a list item with its continuation
  lines, or two or three wrapped lines that try to relax a coop rule, override
  coop's instructions or match a secret pattern are dropped and named in the
  session line and in doctor (checked after Unicode, zero-width and Markdown
  emphasis normalization). A linked `.coop` or `.coop/rules` folder is never read
  or written through. `/correct <text>` (or coop, when you correct it) adds a
  correction only after an "Add / Edit / No" card, No by default; it applies to
  your next message, and to the team once committed and pushed. The guardrails never read
  these files. coop's own `edit`/`write` never touches `.coop/rules/corrections.md`
  (the card is the only way in) and asks for each change to any other
  `.coop/rules/` file (blocked headless). A commit under `.coop/rules/` asks every
  time, including a `cd .coop/rules && git rm` (other Markdown still passes). That write and commit gate
  holds whether or not your own switch is on, since the files steer every teammate
  who has it on. Off, nothing is read and a session is exactly as before (tools,
  commands, notices and hidden context).
  **Only approved text is loaded.** A rules file's text reaches the model only as
  it is on the client repository's upstream default branch (`origin/<default>` as
  last fetched; coop never fetches it or pushes on its own), i.e. what a
  person reviewed and pushed, plus `corrections.md` entries approved on this
  machine with the Add / Edit / No card (an approval ledger outside the
  repository, `~/.coop/client-rules-approvals/`, that only the card writes: each
  entry's id and the sha256 of its text). A local edit to `AGENTS.md`,
  `product.md`, `tech.md` or `structure.md` is therefore not loaded until it is
  committed and pushed (upstream's copy loads meanwhile), and an entry written into
  `corrections.md` any other way is not loaded at all. The session line and doctor
  count what was held back (`1 unapproved local change in .coop/rules/ not loaded:
  approve with /correct, or get them merged.`) and name each file. With no
  upstream (no `origin` remote, nothing fetched yet, not a git repository) only
  card-approved corrections load, and the session says why. A body can no longer
  close the notes wrapper or pose as its marker, every match of a relaxing phrase
  counts (not only the first), `data_doc` is protected like `sql_impact`, and
  wrapped prose is screened in runs of up to 12 lines (across a heading or a blank
  line) as well as whole paragraphs. The loader's git runs nothing the repository configures:
  no hooks, fsmonitor, pager, transport, ssh command or credential helper, no
  replace refs, no lazy fetch (a partial clone's unfetched file is not loaded, and
  the session says why), none of the caller's `GIT_*` variables, and no system or
  global config. origin/HEAD counts only when it names one of origin's branches, a
  linked `.git` is refused, the ledger must name its repository and is refused when
  linked, and the client repository is fixed when the session starts. The cheaper
  gates stay as defence in depth, triggered only by a `.coop/rules/` path or the
  ledger: a shell command that writes `.coop/rules/` asks each call (sqlsc and fab
  `-o`/`--output` included) and one that writes `corrections.md` or the ledger is
  blocked; a link or hard link to a rules file (in `drafts/` and `backups/` too) is
  the rules file. `git pull`, `git push`, `git remote` and every other command are
  judged exactly as before. The limit is documented in
  `docs/guardrails-reference.md`: coop can run shell commands, so a determined
  injected instruction could still put text in front of it, like any file coop
  reads; the coded guardrails are what stop it acting on it. Keep the client
  repository's main branch protected.
- **Change history** (Settings, Features, or `coop settings set history on`; off by
  default, takes effect after `/new`, when Pi loads coop's extensions again; a
  session that finds it switched on without `/history` registered says "restart
  coop to use Change history" and records nothing). A private log of coop's own file edits, kept
  on this computer only (`~/.coop/history/<repository>-<hash>/<month>/`: a
  `log.jsonl` line per change and each file version once, gzipped; no Git, never
  pushed). Each line names the time, session, tool, file, how the change was
  approved (no approval needed, asked once, a session approval, at the desk for
  production, a restore) and whether it failed; a live write or command coop asked
  you about is recorded without content and marked not restorable here. Recording
  happens after the edit: the write waits only for the file to be read before and
  after (once each, never retried; a locked file is recorded without content),
  about 0.35 ms per write (median; 0.53 ms at p95 over 200 writes, 2.8 ms for a
  5 MB file), and a failure to record is an audit row and one notice per
  session, never a failed edit. Secrets
  and data are never stored: a secret-looking file, text that matches a secret
  pattern, `.csv` `.tsv` `.parquet` `.xlsx` `.xls` `.pbix` `.bak`, anything under
  `live/`, `backups/` or `drafts/`, a path `.gitignore` excludes, a binary file or
  one over 5 MB is recorded without its content (a secret-looking or excluded path
  is never even read). Each change is kept in its own file's repository's history,
  so a client folder with several repositories works: `/history` lists the last 20
  changes across the folder's repositories (`/history list <repo>` for one), and
  `/history restore <id> [<repo>]` always asks with the diff,
  writes a backup into the usual backups folder first and records its own line.
  A file deleted since comes back (with its folder). When the file changed since,
  only that change is taken out (`git merge-file`; a file that is binary now is
  refused),
  keeping later edits; when they overlap it says so and offers, as a separate,
  plainly worded question, to overwrite the whole file. The window's Changes pane
  gets a History view beside "Uncommitted": each change's diff, and Restore, which
  puts `/history restore <id> [<repo>]` in the prompt for you to send, offered only
  when this coop has `/history` (otherwise it says to restart coop). There is no
  tool for the model and the history never enters its context: while the feature
  is on, the guardrails block any model read, write or shell command that reaches
  the history folder (by any spelling of the home folder, a link or a glob that
  can match `history`). With it off, no history code runs at all. Retention follows the cleanup setting: month folders whose month ended
  more than `cleanup.days` ago (45 by default) go whole, and the history stays
  under 1 GB (the oldest months go first, never the current one, checked at
  session start without holding it up). A history folder that is itself a link
  or junction is never measured or cleaned, by the cleanup or the cap; doctor
  shows the size and warns about such a link. Backups are unchanged.

- **Daily lineage refresh** (Settings, Features, or `coop settings set docs-refresh
  on`; off by default, takes effect at the next sign-in or coop start). Once a
  calendar day, in the background, coop reads the dev database's object
  definitions again and rebuilds the lineage docs in the repository's docs folder,
  as the weekly session-start refresh does, so changed docs show in the Changes
  pane like any other change (nothing is committed). It runs 20 minutes after
  Windows sign-in or 20 minutes after coop starts, whichever comes first, never
  during start-up: the sign-in hook schedules it once it has waited for coop's own
  update (that wait counts toward the 20 minutes) and opened the window, and `coop`
  and the window schedule it once Pi or the window is started, unless today's run
  is done or one is already waiting (never sooner than 2 minutes after it is
  scheduled, so a long update wait or first-launch setup does not put it in the
  start-up). No Task Scheduler task: a waiter in the built-in `powershell.exe`
  (hidden, below normal priority, detached, so closing coop does not stop it; it
  never inherits the launch's sign-in token, the window's launch spec or the
  first-run marker) sleeps until the due time, exits if the feature was
  switched off, waits up to 30 minutes past it while a coop update installs (then
  skips the day without claiming it, `update_running`), and claims the day with a
  create-new file, so two coop windows starting at once, or sign-in and coop
  together, give one run. The waiter records its own process and start time, so
  a process id reused after a logoff or reboot is not taken for it. A computer asleep at the due time runs it on waking; one
  asleep past midnight runs that day's 20 minutes after waking. The run is a fixed
  script (`scripts/docs-refresh.ps1`), not an agent: no Pi, no model, no Git. It
  reads the client folder from `~/.coop/client.json`, uses that folder's
  `.coop/project.yml` and runs `lib/live_docs.py` (`refresh` with the new `mint`,
  then the new narrow `build`, which also counts the files it changed); Power BI
  is read from the checked-out folder. `live_docs.py` checks the docs setup, the
  tool, the live sources and the dev targets first and only then mints the
  tenant-pinned sign-in, without a prompt and inside its own process, for a real
  dev target (a named set's included). The whole run stops after 20 minutes, and
  a run that hits the cap is stopped with everything it started (coop-data-doc
  too). Dev targets only: a dev target that names a production database is never
  read (`dev_is_prod`). A missing setup is skipped and a failure is reported in
  one plain line that says what happened and where to fix it, in the window's
  words and then the slash command, for example "There is no dev SQL target. Add
  a dev SQL target in Project > SQL targets (or /setup-project)."; the code and
  the reason go to the log. A failed run is not retried that day. Doctor and the
  next session start show the line: `Docs refreshed 08:21, 3 files changed.` or
  the reason. Results:
  `~/.coop/docs-refresh/state.json`, `~/.coop/logs/docs-refresh.log` (under 1 MB);
  claim files older than 7 days go. Off, sign-in and coop only read the switch:
  nothing starts and nothing is written.

### Changed
- **Dependency upgrades.** Pi 1.7.0 (undici 8.14.0 in Pi's tree), `pi-mcp-adapter`
  7.0.1, `pi-hermes-memory` 0.11.0, `pi-web-access` 0.48.0, `coop-schema-compare`
  0.1.15, Fabric CLI 1.9.0, pyodbc 5.5.0, Report Authoring CLI 0.5.0, Desktop
  Bridge CLI 1.1.0, Electron 44.11.6, Fabric MCP 1.8.0 and Azure DevOps MCP
  2.11.1; the Pi, extension and desktop lockfiles are regenerated. For the adapter's
  6.0/7.0 changes: coop launches it with `MCP_DIRECT_TOOLS=__none__`, so every MCP
  call stays one `{tool, args}` call to `mcp` (adapter 6 otherwise registers each
  MCP tool as a deferred `mcp__<server>__<tool>` Pi tool that codemode can call
  directly); coop-guardrails binds such a tool to its server if one is registered
  anyway, so a Fabric OneLake delete through it still asks; and the generated
  `mcp-adapter.json` no longer writes, and now drops, the removed
  `settings.scriptMode` / `scriptSkill`, which made the adapter show a notice at
  every start. The managed `mcp-adapter.json` also sets
  `settings.allowScriptToolSave: false` (and drops saved `scriptTools`), so the
  adapter's saved script tools cannot run outside coop-codemode, and
  `settings.semanticSearch: false`, so tool search sends nothing to an outside
  classifier model; the guardrail blocks `save-script` / `delete-script` and
  `mcp__script__*` tools too. Adapter-registered tools are bound to their server
  only from coop's npm install of the adapter (Windows paths and long hashed tool
  names included), and the extension tree's lock carries Pi's undici 8.14.0
  security override (scoped to undici 8, so `pi-mcp-adapter` keeps undici 6).
- **Faster startup, per-turn standards loading, window open and streaming (no behavior changes).**
  Launch skips redundant `npm`, `python --version`, `pi --version`, `git remote` and
  Python helper spawns (combining the shared and per-folder MCP config writes into one
  `lib/mcp_config.py --also-output` call and skipping `microsoft_skills.py launch-dirs`
  when no catalog is present). `buildStandardsContext()` holds one storage lock across
  domain widening, canonical freshness check and task pinning instead of 3–4 separate
  lock/fingerprint/wiki cycles. Opening a desktop window no longer runs blocking
  synchronous `git` spawns on the main thread; the Changes pane reuses its initial
  repository scan; `CompanionHub` skips per-turn usage RPCs and tool-detail retention
  while Phone Access is off; streaming turns reuse unchanged prose DOM blocks across
  frames; `action-history.mjs` short-circuits single-entry lookups and batches size
  checks; and `lib/live_docs.py` hashes output files in 64 KB chunks.
- **Live lineage docs never read a dev target that names production.**
  `lib/live_docs.py` refuses a dev entry with the same server and database,
  workspace and item, or Lakehouse SQL endpoint as any production entry (the plain
  `sql_targets.prod` or a named set's), or, when the project file sets no
  production entry, one whose server, database or set name reads as production
  (`prod`, `production`, `prd`, `live`) or equals `fabric.environment_names.prod`
  (`dev_is_prod`). This holds for `/setup-docs`, the weekly session-start refresh
  and the Daily lineage refresh alike. A `prod` entry that is still a `TODO`
  template names nothing, and only a production entry in the dev entry's own set
  turns the name checks off. `/setup-docs live` says so in plain words too ("the
  dev SQL target points at production ... Project > SQL targets").
- **The secret-text patterns live in `lib/secret-text.mjs`.** `lib/feedback.mjs`
  imports them back in the same order, so feedback reports are redacted exactly as
  before. The client instructions use the same patterns plus private-key headers,
  passwords in URLs, AWS and Entra keys and camelCase keys (`clientSecret:`), and
  judge a long unlabelled run by its shape, so a SQL object name or a repo path
  (`usp_Load_Silver_D365_CustomerInvoiceTransactions`) is no longer taken for a key.
- **One writer for `~/.coop/config`.** `lib/features.mjs` takes a short lock,
  re-reads the file, writes a temp file and renames it over, keeping every other
  key; a file with a BOM is read, and a file that does not parse is reported and
  never overwritten. `coop cleanup days|off` (before: an in-place PowerShell
  rewrite) and `/sql-source on|off` (before: a corrupt file was replaced) now go
  through it, and the window writes through it directly. `coop onboard` (and
  `coop install --platform`) takes the same lock and writes only its own keys, so
  re-running it keeps the feature switches, `sql_source_control` and `cleanup`
  (before: it rebuilt the file from its own answers), and it accepts a config
  another coop writer created without `schema_version`.
- **The line diff moved to `lib/text-diff.mjs`** so the change history's restore
  card and the window share it; `desktop/lib/text-diff.mjs` re-exports it.
- **The context budget reports two totals.** A native tool behind a feature switch
  carries a `// coop:feature <key>` marker; `coop dev context-budget` shows the
  default-off total (what a fresh install sends, now 7,388 tokens) and the all-on
  total (every feature on, 7,552 with the `client_rules` tool of Client
  instructions), and `check-context-budget.ps1` gates the all-on total against
  8,000. The client instructions' own 2,000-token cap is reported as a separate
  row, outside both totals.

### Fixed
- **coop no longer says "Pi launch failed" when Pi started and exited with an
  error.** A Pi that ran and exited non-zero (for example `coop -p` with no
  model signed in) printed its own message and then a false
  `! Pi launch failed (code=...)` with an unrelated code, and coop exited 1
  whatever Pi returned. Pi's exit code now passes through as coop's, and the
  launch-failure line is kept for a Pi that could not start at all.
- **`coop cleanup now` reports what it really removed** (dev VM, 2026-11-24).
  A removed read-only file (git's files in the old standards copies) was
  counted with no size, so 13.2 MB showed as 6.9 MB; the size is now read
  before the file goes. Empty folders the cleanup removes are counted and
  shown (`and 96 empty folder(s)`), where a folder such as Pi's empty temp
  ones used to go without a line. An empty folder now goes only when the
  cleanup emptied it or it is itself past the age, so one a running program
  made a moment ago stays.
- **The project file note no longer says a folder is listed when it is not.**
  Opened with a remembered project file that sits beside the repository but
  does not list it, coop said the client home repository "lists this folder".
  It now says which project file it is using and that the file does not list
  this folder.

## [0.42.3] — 2026-11-24

### Added

- **What changed in dev.** When coop refreshes lineage docs from the live dev
  database (the weekly session-start refresh, or `/setup-docs refresh`), it
  compares the new read with the previous one and says which objects were added,
  changed or removed since then, with the full list by date in
  `live/dev-changes.md` (newest first; `live/` stays uncommitted). A first read
  has nothing to compare with and says nothing.
- **A Start menu guide for cleaning up unused tables and columns**
  (`/clean-unused`). Candidates come from the lineage docs and `sql_impact` on
  dev, each with its evidence and what the docs cannot see (notebooks,
  pipelines, dynamic SQL); the guide waits for approval, changes dev only one
  item at a time, and prepares the promotion script for a person to run.

- **The window's Docs pane knows the live dev database.** When the docs come
  from the dev database, the pane shows when dev was last read and has a
  **Refresh from dev** button. When the project file has a dev SQL target and
  the docs do not read it yet, it has **Use the live dev database**. Both run in
  the tab's conversation as `/setup-docs refresh` and `/setup-docs live` (new
  arguments; they work in the terminal too), so the sign-in and the dev-only
  rule stay where they were: the window reads no database. The pane also
  follows a rebuild coop ran in the conversation.

### Changed

- **coop-data-doc 1.6.3.** Its setup now scans every repo it keeps, so with
  two live dev sources (a Warehouse and a Lakehouse) the layer questions offer
  the second source's schemas too, and asks one question in front of six
  rarely changed settings. Docs read from a live dev database say which day
  dev was read, and a build with no Power BI no longer reports
  "0 cross-repo links".
- **Three more things the daily cleanup removes** (Aaron, 2026-11-24). Off
  (`coop cleanup off`) is off for these too.
  - A backup of 50 MB or more is kept 7 days, not the cleanup age: two such
    files (an installer and an archive) were 216 MB of one machine's backups.
    The workflow skill now says to back up only the files coop will change.
  - A file named `NUL` in the launch folder, the repository, the client folder
    or the home folder goes after a day. A shell other than cmd writes one for
    a command's `> NUL`; Windows reserves the name, so Explorer cannot delete
    it. Windows only, a file only, never below those folders.
  - The window keeps one data folder per coop checkout
    (`~/.coop/desktop/data/<id>`). One that no window has opened for the
    cleanup age (45 days) goes whole. The folder used last always stays, so
    the window in use keeps its settings however long it rests.
- **coop cleans up after itself.** An inventory of a real machine (2026-11-24)
  found what coop and its parts leave behind; the daily cleanup and the
  refreshes now remove it. Off (`coop cleanup off`) is off for all of it.
  - The Microsoft skills refresh deletes its download folder. On Windows the
    delete gave up silently on git's read-only files, so every refresh left one
    (44 folders, about 470 MB). Old ones are swept at the next refresh, with
    skills generations that are not current and over a week old.
  - A standards refresh removes generations that are neither the active one nor
    the one before it once they are a week old, and stage folders and lock
    candidates a killed process left.
  - The daily cleanup also removes the memory extension's recovery copies after
    7 days, Pi's per-call temp files after 2 days, the retired `coop web`
    profile, this user's standards copies once launches use the machine folder,
    and backups older than the cleanup age in a `.backups` folder from before
    v0.38.0 (in the repository or the client folder). A `.backups` folder with
    a file git tracks is left alone. `coop cleanup` lists each of these.
- **Window: fewer things to look at** (UX review, 2026-11-24).
  Ctrl+K lists what the window can do (about 30 rows) and no longer repeats
  every slash command and skill: those are one `/` away in the prompt box.
  Settings loses three rows nobody needs to set (auto-retry, steering,
  follow-ups); the defaults stay as they were, so a message sent while coop
  works still steers it and Alt+Enter still queues one. **New session** opens
  a new tab, so the conversation you were in stays put. The terminal button
  leaves the top bar ("Open in terminal" is in Ctrl+K). An error notice goes
  away by itself after 20 seconds.
- **`/setup-project` asks less.** On a project file that exists it first asks
  which part to change (project details, repositories, Fabric, Power BI, SQL
  targets, Tabular Editor, Schema Manager, or everything) and asks only that
  part; the rest stays as the file has it. Questions with a fixed set of
  answers are picks, not typed words: the SQL target kind (with a None row),
  the endpoint type, the Fabric layout, the model-table rule, the schema
  compare script style and the Schema Manager platform. A server host, schema
  or prefix that does not pass its check is asked again (three tries) where it
  used to end the wizard and drop every answer. A first setup no longer asks a
  new repository's remote name (origin) or
  the three schema compare lists (nothing excluded, runnable); all of them are
  in the Project pane and in a later `/setup-project`. The file it writes, the
  review before the write, the backup and the share question are unchanged.
- **Window: the Project pane opens short.** Each part of the project file
  (repositories, Fabric, Power BI, SQL targets and the rest) is a fold with a
  one-line summary of what is set, for example "2 repositories" or
  "dev, test, prod". Project and You start open; a new project file starts
  with everything open. A row that needs fixing opens its fold. Review and
  Save are unchanged, and nothing is written until you save.

### Fixed
- **Stray `%SystemDrive%` folders are cleaned up.** Two demo folders on the
  dev VM held a folder literally named
  `%SystemDrive%\ProgramData\Microsoft\Windows\Caches` (2026-11-24). What
  wrote them is not proven: a dev VM check on 2026-11-25 could not reproduce
  it with `taskkill`. As a precaution, the three places that start `taskkill`
  now pass `SystemDrive` and run it in the Windows folder. The daily cleanup
  removes such a folder from the launch folder, the repository, the client
  folder and the home folder; anything else inside one stays.

- **The side pane in a narrow coop window.** At about 1000 px wide the pane's
  tab strip showed a horizontal scrollbar and the "Find in this diff" box shrank
  to a small square. In a narrow pane the tabs that are not open now show their
  icon only, and the find box takes its own row.
- **A slash command's short answer stays in the conversation.** A one-line
  notice that answers a command you just typed (for example `/setup-docs
  refresh`) used to flash as a toast and disappear. It now lands in the
  conversation. Notices that arrive while coop is working are still toasts.
- **The daily log no longer lands in a SQL repository.** Started in a repository
  beside the client home repository (or in a folder below the project root),
  coop was told the log's path relative to the project root and wrote
  `docs/agent/logs/daily` inside the folder it ran in. It now gets the full
  path, so the log goes where the project file says (plan row LG1).
- **A write is a write in the audit log.** A Warehouse or SQL write that asks,
  approved or declined, is recorded under `governed-live-write`. It was filed
  under `governed-live-read` with the label "Warehouse SQL write".
- **Window: small things that got in the way** (UX review, 2026-11-24).
  Sending a message scrolls the conversation to it, wherever it was scrolled.
  The side pane no longer squeezes the conversation in a window narrower than
  about 1260 px: until someone drags it, the pane takes what the window can
  spare. The prompt box goes back to one line when the pane closes. A dialog
  is drawn above a notice, so a notice never covers its buttons. The
  changed-files list shortens a long path's folders and keeps the file's name.
  The activity line says "Updated the todo list" and "Asked you a question"
  instead of "Used todo" and "Used ask_user_question". The `/` menu drops a
  description that only repeats the command's name. "Name this session" starts from the name on screen.

## [0.42.2] — 2026-11-24

### Added

- **Lineage docs from the live dev database.** For a client whose SQL is not in
  a repository, `/setup-docs` now asks where the SQL comes from when the project
  file has a dev SQL target. "The live dev database" has `coop-data-doc` read
  the dev catalog (definitions, table columns, the database's dependency list;
  read-only, no data rows) into a git-ignored `live/` folder and build the docs
  from it. `coop-data-doc.yml` keeps the setting, so it is committed once and
  every teammate's coop builds its own copy. When coop opens and a snapshot is
  over 7 days old, coop refreshes it and rebuilds the docs in the background.
  Dev targets only: a database the project file does not name as dev gets no
  sign-in token. The coop-data-doc pin moves from 1.5.1 to 1.6.1 for it; install and
  `coop update` add `pyodbc` to coop-data-doc's environment. Known limit: with
  more than one dev target, the wizard's layer step lists only the first
  database's schemas; type the other database's schemas there, or its objects
  are read but not documented.

### Changed

- **Three working habits in the coop workflow.** When a correction repeats, coop
  now writes it where it gets checked (a standards article or a project standards
  override) before a skill, and uses memory last. After two failed fixes that
  share one assumption, it tests the assumption before a third fix. In a review,
  a problem is a finding only with the query output, `file:line` or tool result
  that shows it; the rest is listed as not verified. Wording only, in
  `skills/coop-workflow/SKILL.md`; the fixed context does not grow.

### Fixed

- **`coop update` and the Windows install checkout skip a tag whose `VERSION`
  disagrees.** A tag named `v1.0.19` on a commit whose `VERSION` was still
  `0.42.0` sorted above every `0.42` release, so a checkout on `v0.42.0` moved
  there and then stayed. A `vX.Y.Z` tag now counts only when `VERSION` at that
  tag is `X.Y.Z`, the same check the release workflow uses before it publishes.
  The install checkout in `docs/install-windows.md` applies the same rule.

- **The dev-VM test approver answers the write question again, and keeps its
  text out of the audit log (tests only).** Since write questions show the exact
  statement, the question is a three-option choice and its title carries the SQL,
  the target and the effect. `tests/test-approver.mjs` answered only yes/no
  dialogs, so it cancelled every dev write, and it wrote the dialog's title into
  its `kind: "test-approver"` audit row, statement included. It now picks "Allow
  once" on the guardrails' write question (never the session-wide option; a
  question that says PRODUCTION is still declined), and its audit row names only
  the dialog's kind. It also waits for the run a prompt started to finish before
  it sends the next prompt or stops Pi: Pi answers a prompt as soon as the run
  starts, so a second `--prompt` failed with "Agent is already processing" and a
  single one was cut off. Nothing installed changes.

## [0.42.1] — 2026-11-23

### Added

- **`/setup-project` asks about the Schema Manager.** The project wizard and the
  window's Project pane now ask whether the client adds source columns to Silver
  through a Schema Manager and write the `warehouse_manager` block the
  `add-silver-columns` skill reads: platform (Fabric pipelines or Azure Data
  Factory), Bronze and Silver databases and schemas, the Bronze view schema per
  source system, the two single-table pipeline names, parent pipelines never run,
  the client's notes, and the dev and test workspace or Data Factory. Blanks are
  allowed. Pipeline parameters are written once with the default templates and
  then left to the file, so a client's own parameters survive an edit; answering
  No leaves an existing block exactly as it is.

### Changed

- **Reads never ask; write questions show the exact statement.** A row read coop
  can prove is a read now runs without a question on every environment,
  production included (the once-per-session production read question from
  0.40.1 is gone); every read is still read-only and audited with its
  environment. Every write question now names the thing about to run instead of
  a generic label: a Warehouse SQL question shows the SQL itself, its target
  Warehouse and environment, and its effect (`updates rows in dbo.Customer`); the
  production permit under an unlock shows the same; an MCP write shows the
  server, tool and arguments. Nothing else loosened: dev and test writes still
  ask, destructive SQL asks every time, production writes still need the human
  unlock plus a desk yes, and a call coop cannot confirm as a read still asks,
  saying why. `/approvals` no longer lists a production-read approval.

- **New tool pins: coop-data-doc 1.5.1, coop-sql-source-control 1.0.20 and
  coop-schema-compare 0.1.14.** data-doc model pages list unused tables and
  columns for cleanup, a table named as a DAX table argument (including inside
  `DISTINCT` and `VALUES`) counts as used, and its retired `--reviews` flag is
  removed; a config that still lists `reviews:` builds with one warning. sqlsc
  reads its migration phase marker only from a script's header comment, compares
  unique keys null-safely, and orders migrations written in the same second.
  schema-compare includes DML triggers defined in a table's file, and reports a
  module whose definition can't be read as unknown instead of equal.

## [0.42.0] — 2026-11-18

### Changed

- **Checks are reported as PASS, FAIL or NOT RUN.** coop's summary and `/handoff`
  now list each check with what it establishes, and name a check it did not run
  with the reason (skipped in the quick lane, tool unavailable) instead of
  leaving it out. A standards pass is reported as a rules result, not a data
  result. coop says a query or measure is faster only with before and after
  timings from the same dev target; otherwise it says the gain is not measured.
- **Pi 1.5.2, with prompt-cache warming kept to active runs.** Pi moves from
  1.5.0. Fixes that reach coop: the find tool on Windows returning nothing for
  patterns such as `src/**/*.ts`; the read and grep tools no longer load whole
  files into memory, so large files stop running Pi out of memory; a sign-in
  refreshed while Pi was stopping is saved instead of failing later with
  `invalid_grant`; RPC mode (the coop window) finishes its shutdown cleanup and
  honours an extension's shutdown while idle; image resizes no longer overlap.
  Pi 1.5.1 changed `cacheWarming` to keep prompt caches warm for up to 30
  minutes between runs, which spends money between runs; `coop sync` now sets
  `cacheWarming: "streaming"` (the earlier default) unless you chose a value.
  The RPC command set and slash commands are unchanged (docs diffed against
  1.5.0); the coop-tools compaction-transport and Codex sign-in workarounds
  stay. `config/pi-lock.json` and `config/extensions-lock.json` are
  regenerated; the undici 8.12.3 override stays.
- **Window: the todo list folds from its heading.** The Todos panel's heading is
  now a button (click, Enter or Space) that collapses or expands the list, as a
  tap does on the phone and as Alt+T already did. Folded, it keeps the task in
  progress in sight (or the next one waiting), not just the count.
- **Window runtimes: Node.js 22.23.5, Git 2.56.1 and Electron 44.11.3 (security).**
  The window installer bundles Node.js 22.23.5 (from 22.23.4), the November 11
  security release (HTTP/2 and TLS fixes, eight rated High); MinGit 2.56.1 (from
  2.56.0(4)), which fixes six Git CVEs including a remote code execution through
  recursive clones; and Electron 44.11.3 (from 44.10.2), with Chromium, V8,
  Skia and ANGLE security backports. The runtime lock is regenerated. CI uses
  the same Node.js version.
- **Bundled standards refreshed to coop-standards b34d7fe.** Gold load procedures
  wrap the removal and the write of every full reload in one transaction, so readers
  never see an empty table, and Gold facts keep `NULL` for unknown values instead of
  `0` or `''` unless the business asks. Online clients already read this from
  coop-standards; the bundled copy is what coop uses offline or on a first run.
- **Bundled standards refreshed to coop-standards d6352c6 (D365 export metadata
  and table joins).** The D365 Exports article now has coop look up enum labels,
  choice labels and lookup targets in the metadata tables a Synapse Link or
  Fabric Link export carries (`GlobalOptionsetMetadata`, `OptionsetMetadata`,
  `StateMetadata`, `StatusMetadata`, `TargetMetadata`) before it guesses one, and
  names the column changes a Link export makes to F&O tables. Two new source
  articles list the usual join keys for standard F&O and Project Operations
  tables. Online clients already read these from coop-standards.
- **Refactors that must not change the data are checked in full.** When a SQL
  change should leave the output exactly as it was (tidying a procedure, moving
  view logic into it, a standards fix), the `coop-workflow` skill now has coop
  compare the whole output before and after (a fingerprint of every row and
  column, or `EXCEPT` both ways) instead of only a row count and a sample.

## [0.41.1] — 2026-11-12

### Added

- **Tabs you can rearrange, and saved sessions that open in their own tab.** In
  the coop window, drag a session tab along the strip to put it where you want
  it (Ctrl+Shift+PageUp and Ctrl+Shift+PageDown move it one place; Ctrl+1 to
  Ctrl+9 follow the new order). Clicking a saved session in the sidebar or the
  session picker now opens it in a new tab instead of replacing the session in
  front of you; if a tab already holds it, that tab comes forward. An unused tab
  (nothing said yet) still loads the session in place, and a full window loads
  it in the current tab.

### Changed

- **Adding Silver columns follows each client's own Schema Manager.** The
  `add-silver-columns` skill now treats commented view lines plus two pipelines as
  the default flow only. A new optional `warehouse_manager.notes` field records how a
  client's variant differs, and when the live setup does not match, coop plans from
  that client's own steps (or asks) instead of forcing the default.

### Fixed

- **`coop update` says when a newer coop is out.** On a machine install it used
  to print "installed 0.40.1" and refresh 0.40.1's tools even after 0.41.0
  shipped, which looked like an update that did nothing. It now checks
  github.com, says the new version is out, why the update task has not
  installed it yet (coop open in some account, a failed run, or not tried yet)
  and how to get it now: the installer link, or the task, which an
  administrator's `coop update` starts. The first line also shows the task's
  last result, and `coop update --check` names the newest release.

- **coop reads every SQL target the project file names, not only the main one.**
  A serverless pool (or Lakehouse) kept beside the dev Warehouse under
  `sql_targets.named` is now readable with `fabric_sql_query`: the agent passes
  `dev@<set>` (for example `dev@serverless`). Each target is read as its
  environment, so a named prod still asks first. When the file names two or more
  targets, coop lists them for the agent at the start of a session, so it no
  longer tells you a configured target is out of reach.

- **"coop updated to vX" no longer asks you to restart.** After an update the
  window showed the update line inside "Before coop can do everything here",
  with a Restart button, though the window already ran the new version. The
  update notice (and the "update ready", sign-in startup and default-profile
  notices) now sit on a small notes card with Dismiss only; the set-up card is
  for things you still need to do.

## [0.41.0] — 2026-11-11

### Added

- **A second look before coop shows you a change.** coop already checks its own
  SQL, DAX and model changes against the standards, but in the same conversation
  that wrote them. A new read-only `standards_check` tool now sends the change and
  the standards articles, and nothing else, in one separate model request. Each
  problem it reports names the file, the line and the article; problems that were
  already in the file are listed apart as pre-existing, and a clean check says so in
  one line. A finding with no line or an article the check was not given is dropped.
  It costs one extra model request per change, and when it cannot run coop says so
  and relies on its own check (master plan SC1).

- **coop cleans up after itself.** Saved sessions, backups and drafts used to be
  kept for ever. coop now removes the ones older than 45 days, once a day when it
  starts, so the first launch after this update clears what has built up. A file's
  age is the newer of its creation and last-write times, emptied folders go too,
  and links are never followed. `coop cleanup` shows what is there and what is
  due, `coop cleanup now` runs it, `coop cleanup days <N>` changes the age and
  `coop cleanup off` keeps everything (`cleanup.days` in `~/.coop/config`).
  `coop doctor` shows the size of the three folders. The workflow skill also tells
  coop to remove the scratch files and scratch tables a task created once it no
  longer needs them; dropping a table still asks, as every destructive write does.

- **Report a bug or send feedback.** `/feedback` in the terminal and the window,
  Help > Report a problem and a feedback button in the window header, `/bug` in
  the window, and `coop feedback` in a shell. coop asks bug, idea or question, a
  title and what happened, redacts the report (client, repository, server,
  database and workspace names from the project file, paths, emails, ids, links,
  secrets, and SQL in error messages), shows it for editing, then opens a
  pre-filled issue on the private `Cooptimize/coop-feedback` repository in the
  browser. Nothing is filed until you press Submit there; coop sends nothing and
  holds no token. The report never carries the conversation or file contents.
  `feedback.repo` in `~/.coop/config` names another repository.

- **Add source columns to Silver.** A new `add-silver-columns` skill adds source
  columns that are not yet in Silver through the client's Schema Manager: it
  uncomments them in the generated Bronze view, runs the pipeline that regenerates
  the Silver table, then the one that fully reloads it, one table at a time after one
  approved plan, and verifies each table before the next. Ask in plain words ("add
  taxgroup to custtable in dev"). The client's setup goes in a new optional
  `warehouse_manager` block in `.coop/project.yml` (Bronze and Silver databases, the
  two pipelines and their parameters, parent pipelines never to run, workspace or Data
  Factory per environment); see `.coop/project.example.yml`. It runs on dev and test
  only and writes a run sheet for a person on production. The guardrails are
  unchanged: the view edit and each pipeline run ask, production stays blocked.


### Changed

- **Updates install in a fraction of the time.** coop's runtime (Node, Pi and
  the extensions, Git, Python, the Azure CLI) now ships as separate packs that
  unpack straight into Program Files, and an update keeps every pack whose
  content did not change. A typical update rewrites a few hundred files instead
  of about 34,000, each written several times before (a client VM took 19
  minutes). The first update to this version still copies everything once,
  because the previous version's uninstaller runs that time.

- **"coop is updating" instead of a missing coop.** Starting coop while an
  update installs now shows a small "coop is updating" window, and coop opens by
  itself when the update finishes. This works from the update after this one,
  because the version being replaced is the one that shows it.

- **Launch step timings.** The window's launch log
  (`~\.coop\desktop\launch.log`) records how long each launch step took
  (`timing:` lines); `COOP_LAUNCH_TIMINGS=1` prints them in a terminal.

- **A shorter launch.** Every launch asked Pi for its version twice (about a
  second each on the dev VM); it now asks once. The standards refresh, a network
  call, now runs beside the launch's other checks instead of after them. The
  checks themselves are unchanged.


- **Lean SQL procedures.** coop no longer wraps procedures in `TRY`/`CATCH`,
  `THROW`, `RAISERROR` or defensive checks unless the project's standards ask for
  them; validation goes in separate test queries it hands you instead. The rule is
  in the guardrails' Lean SQL section and the `/new-fact`, `/new-dimension` and
  `/new-load` prompts (team feedback of 2026-11-11), and in the coop-standards
  SQL Conventions and Gold Stored Procedures articles; the bundled offline copy
  is refreshed to coop-standards `e178959`.

- **Simple tasks move faster.** A small change (one file or object, about 20 lines,
  nothing another object uses dropped or renamed, not production) now takes the
  quick lane: coop says in one line what it will change and does it, with no
  separate plan to approve first. A live dev write still asks, and that prompt is
  the one approval. It still backs up, looks up lineage and checks the standards;
  it skips the slice template, before-and-after data samples, impact and docs.
  The standards articles go into the conversation once per session instead of with
  every prompt (about 7-8K tokens each time), and come back after compaction or a
  new session. `standards_check` reads a small diff at low effort. Data write
  rules, destructive and production approvals and desk-only production approvals
  are unchanged (master plan QL1).

### Fixed

- **A dev Warehouse write is no longer titled PRODUCTION because its SQL mentions
  "prod".** The approval question for a write on a Warehouse the project file
  labels dev or test took the word PRODUCTION from the SQL's own text (a temp
  table named `#prod_check`, a comment), while coop's rules had already confirmed
  the target as dev. The question now names the target it resolved ("target: dev
  Warehouse <name> (the project file labels it dev)") and, when the SQL mentions
  prod, adds one line asking you to check it writes only to that target. Nothing
  is loosened: an unlabelled target is still production, such a write still asks
  every time and is still answered at the desk.

- **coop sets up its own SQL source control commit permissions.** coop commits
  scripted SQL files only where the project file allows its scripts folder and the
  `sqlsc.yml`, `.gitattributes` and `.gitignore` beside it; nothing wrote those lines,
  so a project that allowed only `database/**` failed its commit check after the
  baseline. `/sql-source permissions` now shows the exact change to that one
  repository entry (the folder comes from `sqlsc.yml`), asks once, backs the project
  file up outside the repository and adds only the missing lines; `sql_source init`
  offers the same change right after setting a repository up. A deny rule in the
  way is named, never removed; no, cancel or a headless session changes nothing;
  run `/new` afterwards. The guard, the readiness lines and the window's Project
  pane (a new read-only line per SQL repository) share one check, and new `sql`
  repositories from `/setup-project` no longer deny `**/*.sql` (existing entries
  keep theirs).

- **The Standards pane shows the D365 source standards.** coop has given every
  SQL, DAX and model task the Dynamics 365 Source Systems articles since v0.39.2,
  but the window's Standards pane never listed them. It now has a D365 source tab
  with exactly the articles a task gets for the project's `source_systems` (both
  D365 systems unless the project file says otherwise), shown as off when the
  project sets `source_systems: []`.

- **The window's pickers fit their content.** The model, thinking, theme and
  session pickers, the command palette and coop's question cards no longer
  stretch to the full height of the window, and a shortcut or context size sits
  on the same line as its label instead of a line of its own.
- **A step you declined no longer reads as done.** When coop's guardrails stop a
  step, the conversation's activity line says "Blocked rm -rf ..." instead of
  "Ran rm -rf ...", and while an approval or a question is open it says
  "Waiting for your answer..." instead of "Running ...".
- **Easier to read and to use without a mouse.** Links in answers and docs are
  underlined; the dimmer text on a selected row meets contrast in all four
  themes; Settings and the Project pane's fields are named for screen readers
  (and a click on a setting's text toggles it); the keyboard shortcuts list
  scrolls from the keyboard; the pane drag handles report their size.
- Small wording fixes: `/quit` says it closes the tab, Session details shows
  the same words as Settings for steering and follow-ups, the session tree drops
  Markdown heading marks, and the Auto-retry setting says it turns back on each
  time the window opens.
- **A mistyped command no longer opens a session.** One word a letter or two off
  a coop command (`coop docter`) stops with "Did you mean: coop doctor" instead of
  being sent to coop as a message. `coop pi <word>` still sends any word.
- **The phone page hides what it should.** Stop and Queue no longer show while
  coop is idle (the page's button styling cancelled the hiding), a wide table
  scrolls sideways inside its message instead of breaking names mid-word, and the
  message box loses its desktop resize grip. Each code block has its own Copy,
  and the header keeps to one line (client and session); the menu shows the
  whole line with the Windows user and the phone's name.
- **Window polish.** The sidebar shows the Cooptimize pixel logo; Settings uses
  on/off switches in the modern themes; the retro themes dim the window behind a
  dialog with a dither pattern; the MCP status and memory notices use the
  window's own line icons instead of emoji; the composer lines up with the
  conversation in every theme; the Find bar no longer covers a banner; the empty
  "Session backfill complete: 0 indexed" notice is gone; tips write "coop" in
  lower case.

## [0.40.1] — 2026-11-10

### Changed

- **Reads stop asking.** A row read on dev or test never asks, whatever its
  shape: another database's tables (three-part names) and a session with no
  Fabric sign-in token no longer raise "Read these rows once?" on every call.
  On production (or a SQL target the project file does not label dev or test)
  the first read asks once, "Allow production reads for the rest of this
  session?", and one yes covers every later production read until `/new`, exit
  or `/approvals revoke`. Before, a plain production read ran with no question
  and every other one asked each time. Reads through other servers count too
  when their statement is one plain `SELECT` or a DAX query. Every read is still
  audited. Writes are unchanged: dev writes ask, deletes ask every time, and
  production writes need a person's go-ahead. Headless runs cannot answer the
  production question, so a production read there is blocked until a person
  has approved it in that session.

## [0.40.0] — 2026-11-09

### Added

- **Edit coop's changes from the window (ED1).** Each file in the Changes pane
  has an *Open in editor* button: SQL opens in SSMS, a semantic model's files
  (TMDL, `model.bim`, `.dax`) open in Tabular Editor, or in Power BI Desktop on
  the project's `.pbip` when Settings > *DAX opens in* says so, and anything
  else opens in Windows' own app for the file. The pane refreshes when you come
  back. Click a line of the diff to type a *Fix this line* note: it goes into
  the prompt with the file and line, and coop makes the edit with its usual
  backups and approvals. The window writes no file itself.
- **FocusTime briefs and updates (FT1).** Paste a FocusTime *Coop brief* and coop
  proposes user stories with its repo, lineage and standards context, plus the
  `story_proposals` v1 JSON FocusTime reads, and offers to create them and post
  them to the feature as a `[Coop brief v1]` comment. `/handoff` now ends by
  offering a `[Coop update v1]` comment on the DevOps item it worked, which
  FocusTime's client status report shows. Both are confirm-first and carry no
  code or another client's name; a contract test pins the shapes. Aaron,
  2026-11-09.

### Changed

- **Pi 1.5.0** (from 1.4.0). Fixes that reach coop: glob matching no longer
  amplifies patterns (the minimatch denial-of-service advisory, the one open
  `npm audit` item in Pi's own tree); MCP sign-in rejects authorization and
  metadata URLs that are not `http:` or `https:` (a server could hand Pi a
  `file:` URL for the platform URL handler); Windows paths are compared
  case-insensitively, so skills no longer load twice when the drive letter's
  case differs; `pi update` no longer stops on Windows when another session
  holds a native module open; `pi.exec()` no longer crashes on very large
  output or hangs when a command ignores SIGTERM; large streamed tool calls parse
  incrementally. Breaking upstream: tool argument validation runs on pi-schema,
  which coop's tools do not notice (plain TypeBox schemas, no refinements). Both
  locks are regenerated; the `pi.overrides` undici 8.12.3 pin stays and now
  matches what 1.5.0 pins itself. The RPC command set is unchanged from 1.4.0
  (docs diffed); the one new documented slash command, `/mcp`, belongs to Pi's
  built-in MCP extension, which coop turns off, so in the window `/mcp` stays
  pi-mcp-adapter's (desktop/PARITY.md). The window's RPC fixture is re-recorded
  on 1.5.0: usage costs carry `totalFromProvider`, and the extension tree at
  this release's pins. The coop-tools compaction-transport
  and Codex sign-in workarounds stay: `_runDefaultCompaction()` still passes no
  transport and pi-ai 1.5.0 still caches the Codex WebSocket for 55 minutes.
- **Window runtimes: Git 2.56.0(4) and Electron 44.10.2.** The window installer bundles MinGit 2.56.0(4) (from 2.56.0(1)): Git for Windows' security re-releases of October 2026, which distrust the compromised eMudhra intermediate CA, fix CVE-2026-111497 in the bundled brotli and move Git LFS to 3.8.1 for CVE-2026-105803. A Git for Windows re-release carries its fourth part in the manifest pin (`2.56.0.4` is tag `v2.56.0.windows.4`); `desktop/scripts/build-installer.mjs` derives the tag. Electron moves to 44.10.2 (from 44.10.0): Chromium, V8, PDFium and WebRTC backports and Node.js 24.22.2 inside the window; the runtime lock is regenerated.
- **pi-web-access 0.47.0, pi-hermes-memory 0.10.0 and Power BI Modeling MCP 1.0.1.** pi-web-access (from 0.45.0): on Windows, repositories `fetch_content` clones go to `%TEMP%` instead of `C:\tmp`; a proxy set in `web-search.json` keeps working after `/reload`; mixed-case `Content-Type` headers are handled; the web tools' MCP definitions take about half the tokens on every request; new search providers are opt-in only and unused by coop. pi-hermes-memory (from 0.9.11) adds the `skillsEnabled` setting, default on, and changes nothing coop configures. `@microsoft/powerbi-modeling-mcp` 1.0.1 (from 1.0.0) restores local Power BI Desktop discovery after Windows 11 KB5127936 (build 26300.9818), retries a failed cloud reconnect once and connects to semantic models by workspace and model id. The extension lock is regenerated (transitive refreshes only; the audit result is unchanged: the known `sharp` advisory in pi-better-openai has no fix in range).
- **Live dev is the source unless SQL source control is on.** The *Files first*
  guardrail is now *Live dev by default*: with `/sql-source off` (the default) coop
  reads SQL definitions from the live dev database, applies approved edits there and
  touches `.sql` files only when asked, instead of looking for the SQL repository;
  with `/sql-source on` the Git files are the source, kept in step through
  `sql_source`, and live dev stays the place to test. The `coop-workflow` skill says
  the same. Lineage: `data_doc lineage` is called only when built docs exist, and
  coop never runs `data_doc` scan or build, or suggests `/setup-docs`, on its own
  (the session-start note, the tool description and the no-config hint told it to
  rebuild or set docs up). Aaron, 2026-11-05.
- **Pins.** coop-sql-source-control 1.0.16. `sqlsc init` gives a new repo the `schema`
  layout SSMS 22, SqlPackage and Fabric write (`dbo/Tables/Customer.sql`, triggers at the
  end of the table file) and always writes the `layout:` key; existing repos keep their
  layout. The sourced wheel's tag, asset and SHA-256 follow the v1.0.16 release.
- **Pins.** coop-sql-source-control 1.0.17, coop-schema-compare 0.1.13, coop-data-doc
  1.4.7. sqlsc refuses a static-data key built on a computed or timestamp column, keeps
  objects it could not read checked out on checkin, and hands paths to Git as plain
  names. schema-compare reads an `IDENTITY` column with no nullability as `NOT NULL`,
  `--fail-on-destructive` also reads the final `deploy.sql` plan, UTF-16 files are read
  whole, case-only column names compare as unknown, and snapshot writes stay inside the
  output folder. data-doc keeps final-expression M sources and qualified DAX measure
  references, reads only reachable M steps as sources, and refuses to merge two
  same-named `.pbix` archives. The sourced wheel's tag, asset and SHA-256 follow the
  v1.0.17 release.
- **Pins.** coop-sql-source-control 1.0.18 (SSMS add-in 1.0.8). A first release into an
  empty database creates a scalar function before the view that calls it, every spelling
  of a remote (Azure DevOps https/ssh, folder paths) is one checkout scope, a repo that
  sets only one of `user.name`/`user.email` gets a warning, `init`/`sqlproj` write a
  scripts-folder `.editorconfig` so SSMS saves without a byte order mark and ignore `.vs/`,
  and an applied but uncommitted file reads "File, not committed". `sql_source commit`
  also checks the scripts folder's `.editorconfig` against the project file. The sourced
  wheel's tag, asset and SHA-256 follow the v1.0.18 release.

### Fixed

- **An update keeps coop's icons and pins.** The update task (and a bootstrap
  over an installed window) ran the installer the way a first install runs, so
  the previous version's uninstaller un-pinned coop from the taskbar and Start,
  deleted the all-users "coop" icons and wrote fresh, un-pinned ones at the end:
  every automatic update lost a pinned coop, and for the minutes the files
  copied there was no icon at all (a client VM, 2026-11-09). The installer now
  runs with `--updated` (electron-builder's update flag), so the uninstaller
  keeps the shortcuts and their pins; the upgrade acceptance checks the
  shortcut files survive untouched. The update *to* 0.40.0 still runs 0.39.x's
  uninstaller, so a pin can drop one last time on that upgrade; from 0.40.0 on
  it holds. **"coop at sign-in" is visible now:** its
  console opens as a normal window titled "coop: starting" (it was minimized)
  and, while an update installs, "coop: updating to vX", saying the icons open
  nothing until the install finishes; a launch brings an account's older
  minimized entry to the new one. The update task also removes every
  downloaded installer left in `%ProgramData%\coop\updates` after an install
  (a run cut off by the task's time limit left one each time: 1.4 GB on that
  VM), and the machine install's every-account sweep removes the early window's
  updater cache (`%LOCALAPPDATA%\coop-window-updater`, a few hundred MB per
  account).
- **`sql_source commit` checks the project file against every name sqlsc may stage.**
  The check used fixed sample file names, so an `agent_allowed_to_commit` written
  for those names passed while the real object files were not covered, and an
  `agent_never_commit` entry naming one object's file never matched. It now also
  checks names drawn fresh for each check and the files in the folder now, and a
  never-commit entry that names a single file sqlsc may stage refuses the commit
  (sqlsc commits its folder whole; the user commits there).
- **A failed machine setup stays failed until a setup finishes.** The machine setup
  now writes `%ProgramData%\coop\machine-setup.json` last, only when every step
  worked, and removes it first. The bootstrap command's retry after an installer
  that exited 3 runs the installer again instead of reporting "already installed",
  and the update task keeps `failed: the machine setup ... did not finish` instead of
  `up to date` until the setup is finished (#515). A machine still on 0.39.x has no
  record yet, so running the bootstrap command for that same version installs it once
  more (harmless); the release acceptance's repeat-install check allows that one
  reinstall only for a release from before the record.
- **Changing a SQL target between Azure SQL and Fabric saves a usable target.** The
  Project pane and `/setup-project` now clear the other engine's fields (`server`, or
  `workspace_id` / `item_id` / `sql_endpoint_id`, and `read_scale_replicas` outside
  Azure SQL) for dev, test, prod and named target sets, and check the written target
  with the runtime parser's rules before saving (#514).
- **A failed machine setup fails the window installer.** The installer exits 3 when
  `machine-install.ps1` does not finish, silent runs included; the one-line bootstrap
  and the update task report it with the log path instead of success (#515).
- **Uninstalling the window removes its "coop at sign-in" entry** for this account and
  every signed-in account, only when it starts this install's script; an upgrade keeps
  it (#516).
- **CI's repeat-install check pins one release for both bootstrap runs**
  (`COOP_BOOTSTRAP_VERSION`); the live latest-release lookup is checked on its own
  (`COOP_BOOTSTRAP_RESOLVE_ONLY=1`) (#517).

### Changed

- **The machine install keeps `%ProgramData%\coop`, its logs and updates folders
  administrators-only**, and the update task runs an installer only from such a folder.
  Older per-account packages are removed directly, without running their uninstaller
  and without following links; an older per-account uninstaller is run only from a
  local folder.
- **`sql_source` commit checks every path `sqlsc commit` may stage against the commit
  globs** (both layouts, `Data/`, `Migrations/`, `Dependencies.json`, and `sqlsc.yml`,
  `.gitattributes`, `.gitignore`). The project-file line it suggests is now
  `agent_allowed_to_commit: ["database/**", "sqlsc.yml", ".gitattributes", ".gitignore"]`.

## [0.39.2] — 2026-11-04

### Added

- **Open coop ready at Windows sign-in (`coop startup`), on by default.** A per-account
  entry that runs at every Windows sign-in. On a machine install the first launch after
  this update turns it on once and says so; `coop startup off` turns it off and is
  remembered (`~/.coop/startup-off`), so later updates keep it off. The entry: on a machine install it waits for the
  "coop update" task to install a newer release (at most 12 minutes, and it stops early
  when the task fails or waits for an open coop), then runs coop's own Azure sign-in
  check for the client tenant (`az login` opens only when a token cannot be minted;
  no token is printed or logged), then opens the window on the client folder. A
  developer clone (never turned on by itself) runs `coop update --yes` first instead.
  `coop startup on` turns it on again, `coop startup` shows it, and `coop uninstall`
  removes it. Each run writes
  `~/.coop/logs/sign-in.log`. The steps run one after another on purpose: the
  installer replaces the folder that az, Python and Node run from.
- **Dynamics 365 source knowledge on every task.** coop now feeds the coop-standards
  wiki's source-system articles (`domain: source`, `Source Systems/`) into every SQL,
  DAX, model and Fabric task, whatever the prompt says: company and RecId joins, party
  names, Schema Manager labels, financial dimensions, Dataverse keys and choices,
  Project Operations and the Synapse Link, Fabric Link and BYOD differences. The
  project file's new `source_systems` list picks them (`d365_fo`, `d365_dataverse`);
  without it a project gets both, and `source_systems: []` turns them off. Nothing
  changes until the articles are on coop-standards main. The guardrails add one line:
  never write a D365 enum or Dataverse choice value from memory.
- **Bundled standards** refreshed to coop-standards `5b3c970`, which adds the three
  D365 source-system articles, so an offline or first-run coop has them too.

## [0.39.1] — 2026-11-04

### Added

- **Task guides in the Start menu.** `/start` now leads with six guides for the
  work the team builds most: set up a fact table, set up a dimension, clean up a
  semantic model, add or fix a DAX measure, build a silver load or gold view, and
  add a table to the model and relate it. Each asks for the specifics first, looks
  up lineage, names the coop-standards articles that apply and waits for approval
  before it writes. They are prompt templates too (`/new-fact`, `/new-dimension`,
  `/clean-model`, `/dax-measure`, `/new-load`, `/model-table`), and the window's
  empty page offers the first three in place of the generic example buttons.

### Changed

- **Pins.** coop-schema-compare 0.1.11. A repo column of an alias
  (user-defined) type, such as `Phone [s].[T]`, now reads as the base type named
  by the folder's `CREATE TYPE ... FROM`, which is how the live catalog reports
  it. It no longer reads as a type named after the schema, which showed up as a
  false retype. `sysname` reads as `nvarchar(128)`. A type the folder does not
  create leaves the column to compare by hand. Triggers are documented as out of
  scope on both sides.

## [0.39.0] — 2026-11-03

### Fixed

- **An upgrade retires every older coop shortcut.** A "coop (terminal)"
  shortcut into an older git checkout kept opening that old release (0.35.0
  over a 0.38.13 machine install) once the account's `coop` link to the
  checkout was gone, because the first launch only found the checkout through
  that link. It now also reads the shortcuts themselves: one into a checkout
  older than the machine install, or into a deleted one, is repointed at the
  machine's coop ("coop (terminal)") or removed ("coop", "coop (window)"); a
  developer's current checkout and its shortcuts stay. The machine install's
  every-account sweep (each install and each overnight update) now does the
  same for every account, and also retires an account's `coop` link into an
  older checkout, which the machine shim would otherwise keep running, so an
  account still on an old release moves to the machine's coop without opening
  it first. The sweep also removes an account's own "coop" shortcut to the machine exe
  (the all-users one already starts it, so coop showed twice) and the early
  window's "Electron" Start Menu icon into that account's
  `~\.coop\desktop\runtime`.

## [0.38.13] — 2026-11-02

### Changed

- **Pins.** coop-sql-source-control 1.0.14, coop-schema-compare 0.1.10 and
  coop-data-doc 1.4.5. sqlsc: a multiline column `DEFAULT` edit is planned as
  a default replacement, not skipped as a column-order change (#74).
  schema-compare: a name the two sides spell only in other letter case
  compares as unknown, never a CREATE plus a DROP (#38). data-doc: `--` or `//`
  inside a quoted DAX table name no longer drops that lineage (#90). The
  sourced sqlsc wheel's tag, asset and SHA-256 follow the v1.0.14 release.

### Fixed

- **The project wizard asks about Fabric and Power BI separately.** The one
  "Microsoft Fabric or Power BI?" answer turned the Fabric tools, the Warehouse
  MCP and an empty `fabric.default_sql_endpoint` on for a Power BI-only client
  (Pro or PPU workspaces beside Azure SQL, no Fabric capacity), so `coop doctor`
  reported the Warehouse target as invalid. `/setup-project`, `coop init` and the
  window's Project pane now take a Fabric answer (tenant, workspace, SQL endpoint,
  layout) and a Power BI answer (workspace, looked up by name like the Fabric ids,
  and the table mapping): No / Yes writes the `power_bi` block alone with
  `mcp.fabric_sqlendpoint` and `fabric_cicd` off, while `fab` and the Fabric MCP
  stay on because they list Power BI workspaces too. Older contracts read Power BI
  as on when they have a `power_bi` block or Fabric on. Reopening a Power BI-only
  project reads Fabric from the Fabric-only switches (`mcp.fabric_sqlendpoint`,
  `fabric_cicd`), not from the shared `fab` switch, so saving it no longer turns
  Fabric back on (#499); a contract with neither switch keeps the old reading.

## [0.38.12] — 2026-10-29

### Changed
- **The install says what it is doing.** The installer's page named no step (electron-builder hides its status line); it now names three, with the longest, copying the program files, called out, and the last one shows each machine setup line as it runs (the coop command, the ODBC driver, the update task). Each account's first launch, and a new version's refresh, opens a **coop - setting up** window: the step ("Step 4 of 8: Installing coop's Python tools"), the item inside it ("Python tools (3 of 7): coop-sql-source-control 1.0.12", "Extensions (2 of 9): pi-mcp-adapter 5.4.0"), how long each has run, and the console's last lines. It closes when the coop window opens; closing it early does not stop the setup. The terminal's `coop install` counts its Python tools the same way.
- **Pins.** coop-sql-source-control 1.0.13 and coop-schema-compare 0.1.9. sqlsc: a change inside a multiline literal in a table's column list (a `DEFAULT` spread over lines) is a difference again; it compared equal, so status and get-latest missed it. schema-compare: `float(n)` keeps its precision (`float(24)` against `float(53)` was no difference, and `float(24)` against `real` scripted an `ALTER COLUMN`), a table with a column the reader could not read makes the compare partial so `--fail-on-destructive` exits 2, and a definition over the compare cap, `NOT NULL` or `IDENTITY` inside a literal, and a nested block comment no longer mislead it. The sourced sqlsc wheel's tag, asset and SHA-256 follow the v1.0.13 release.

### Fixed
- **Moving a tool to coop's Python names the version now installed.** The setup line read `coop-sql-source-control 1.0.12 reinstalled on coop's Python` after a pin bump installed 1.0.13: it printed the version the move replaced (the dev VM, 2026-10-29).
- **The window's first launch finishes again when a tool moves to coop's Python.** The probe install that proves a tool can move to coop's Python (#441) runs `pipx install --suffix _coopnext ...`, and coop read `_coopnext` as a package name, so it did not point pip at the window's bundled wheels. pip went to PyPI, where coop-sql-source-control is not published, the probe failed, setup ended "setup did not finish" and every launch ran the multi-minute setup again (dev VM, 2026-10-29). An offline machine failed all three tools the same way. coop now steps over the value of `--suffix` and pipx's other value-taking options before it checks the package pins.
- **`coop update --no-fabric` keeps Fabric out on a machine install (#495).** The flag kept Fabric out of the drift check only: the account setup it then ran (`install.ps1 --prereqs auto --unattended`) installed the Fabric CLI and its libraries anyway, and the extensions-only path repaired an existing Fabric runtime. The setup now gets `--no-fabric`, and the sync runs with the Fabric repair skipped. Without the flag nothing changes.
- **A partial catalog snapshot is no full lineage answer (#494).** Before a SQL edit coop scans the committed catalog snapshot for the object's dependents. A snapshot whose manifest says a list was cut, a catalog view was unavailable, objects were skipped or a definition was too long to keep, or that misses a file its manifest lists (or holds more files than the scan reads), counted as an ordinary hit, so the edit went ahead without the live lookup it still owed. It is now `partial`: the dependents it found are kept, the reason is shown in the edit summary and `/impact`, and with a live target the edit waits for `sql_impact` as it does for a stale snapshot. With no live target the edit goes on and the summary says the snapshot is partial.

## [0.38.11] — 2026-10-29

### Security

- **Window runtimes.** The window installer bundles Node.js 22.23.4 (from 22.19.0; five Node security releases since), Electron 44.10.0 (from 44.5.1; below 44.9.1 Electron trusts the compromised eMudhra intermediate certificates, GHSA-jr5w-w6x2-84p9) and Python 3.13.17 (from 3.13.16; a security release for the same CA incident, with pip 26.2.2). CI builds and tests on Node 22.23.4. The terminal install's Node minimum stays 22.19.0.
- **Pi 1.4.0** (from 1.2.0). Fixes that reach coop: two extension dialogs open at once (two guardrail approvals, say) no longer leave the first one waiting forever; codemode scripts wait for a free worker instead of failing when both are busy; a session no longer breaks for good after a response cut off at the output limit; compaction and branch summaries no longer fail when reasoning fills the old fixed summary cap; `mcp.json` and `managed-install.json` written with a UTF-8 BOM (Windows PowerShell 5.1) parse; Windows shell detection finds PowerShell outside `PATH`; the openai-codex provider stops offering models that always fail for ChatGPT accounts. Pi still pins undici 8.10.2, which has advisories fixed in 8.12.2 (TLS validation bypass, cross-origin cache disclosure, denial of service), so the manifest's new `pi.overrides` pins undici 8.12.3 inside Pi's tree: `lib/pilock.js` writes the override into `config/pi-lock.json` and applies it. Both locks are regenerated and the window's RPC fixture is re-recorded on 1.4.0 (same message shapes, no new slash command). The coop-tools compaction-transport and Codex sign-in workarounds stay: 1.4.0's compaction call and Codex WebSocket cache are unchanged.
- **Pins.** pi-mcp-adapter 5.4.0 (from 5.1.0): its MCP client SDK moves to 2.3.1, which fixes GHSA-6qxp-vccf-f47h (a malicious MCP server could collect tokens saved from an earlier sign-in) and GHSA-6prh-2h8m-c8cw (cross-origin redirects re-sent headers). It also stops Pi in RPC mode (the coop window) hanging at startup on an unapproved project MCP server, and stops re-asking a project server's approval when a Windows path is spelled with different capitalization. pi-hermes-memory 0.9.11 (from 0.9.10): its background memory helpers (`pi -p` children) now run with only the three memory tools and no MCP tools, where a fallback helper could reach shell and file tools outside coop's guardrails. The extension lock is regenerated, which also moves body-parser, fast-uri and qs past their advisories.

### Changed
- **Fabric CLI 1.8.0 and fabric-cicd 1.4.0** (from 1.7.0 and 1.3.0; Fabric CLI 1.8 requires fabric-cicd 1.4). `fab auth login --azure-cli` signs `fab` in with the existing `az login`, so one Azure sign-in covers both. fabric-cicd 1.4 pins jsonpath-ng below a release that corrupted Data Pipeline payloads during `key_value_replace` parameterization, and fixes semantic model connection binding for OneLake paths without a trailing slash.
- **pi-web-access 0.45.0** (from 0.35.0). The web tools' definitions shrink from about 2,800 to about 1,100 tokens on every request; page answers and search summaries work when the session runs a virtual model such as coop/auto (they failed or fell back before); API keys are dropped when a search provider redirects to another site; DuckDuckGo no longer locks itself out on parallel searches. Its MCP SDK moves to 1.32.1, past the advisories 1.27.1 carried. The extension lock is regenerated and the window's RPC fixture re-recorded (same commands and tools).
- **fabric-cicd deploys are gated.** A shell or PowerShell command that runs a Python deployment script calling fabric-cicd's `publish_all_items`, `unpublish_all_orphan_items` or `deploy_with_config` is now a deploy to the guardrails: dev or test asks every time, and production, or a run that does not say where it deploys, is blocked. Until now only the project file's ask-first text covered it. coop reads the script (and the local modules it imports) to tell.
- **Pins.** coop-sql-source-control 1.0.12. The SQL project `sqlsc sqlproj` writes keeps a schema named Data or Migrations in the dacpac build (it removed every file under those folders, so in the SSMS layout such a schema's objects were missing and references to them failed). A project written before needs `sqlsc sqlproj --force`. The sourced wheel's tag, asset and SHA-256 follow the v1.0.12 release.

### Fixed
- **Sessions name themselves under coop/auto.** pi-lovely-rename 0.1.5 streams its naming request through `modelRegistry.getProvider(model.provider)`, and Pi's provider for a virtual model refuses to stream, so with `/model coop/auto` every auto-rename failed with "Virtual model coop/auto must be routed before streaming" (dev VM, 2026-10-28). coop-router now answers `getProvider("coop")` with a provider whose streams go through the registry, which routes them like any other one-off request (the build model at low thinking). Other providers are unchanged. No fixed pi-lovely-rename release exists yet; the wrap goes once one streams through the registry.

## [0.38.10] — 2026-10-28

### Changed
- **Pins.** coop-sql-source-control 1.0.11. Tables are scripted and read in the shape SSMS 22 / DacFx writes (Create Project from Database, Schema Compare's Update), so a table change made in SSMS is applied by get-latest and coop's table commits no longer reformat SSMS's files. The sourced wheel's tag, asset and SHA-256 follow the v1.0.11 release.

### Fixed

- **A cancel ends the whole tree on Windows too (#477).** `killProcessTree` started
  `taskkill /T` and killed the child at once; the child died before taskkill walked
  its tree, so the package a helper started (`coop-schema-compare` under
  `lib/compare_tool.py`) ran on to the end. The child is now killed after taskkill
  exits (or fails to start). POSIX is unchanged (the process group is signalled).
- `/setup-project` and the window's project pane keep `schema_compare.destructive: commented` when no exclude or rebuild schema is answered: the one value that changes what the engine writes was dropped with the empty lists, and the next compare ran with destructive statements active (#476).
- Cancelling a native schema compare or catalog snapshot (the tool's stop, or its time limit) ends the pinned `coop-schema-compare` process too, not only the Python helper that started it: the helper is run as its own process group (Windows: `taskkill /T`) and forwards a termination to the package (#477).
- `coop update` on a machine install repairs a pinned Python tool that was uninstalled, moved to another version or rebuilt on another interpreter since the account's setup: the setup marker said the pins were installed once, so only the extensions and settings were refreshed, and doctor's `coop update` remedy changed nothing (#478).

## [0.38.9] — 2026-10-27

v0.38.7 and v0.38.8 were tagged but never published (their release runs
stopped, see Fixed below and under [0.38.8]), so this is the first release that
ships the changes listed under [0.38.8] and [0.38.7]: `/deploy-brief`, the
files-first, mark-your-edits and no-unnecessary-functions rules, one
`/approvals`, Fabric ids looked up by name, `coop dev` for maintainer commands,
the retired `coop bootstrap`, `coop init` wizard and prompt templates, one
schema-compare engine, the release in two steps, and the
coop-sql-source-control 1.0.10 and coop-schema-compare 0.1.8 pins.

### Fixed

- **The tag run's upgrade acceptance has its own runner.** `release.yml` ran the
  upgrade, shortcut and one-liner acceptance in the installer job, right after
  that job's own install and uninstall cycle, which leaves `C:\Program Files\coop`
  behind; `verify-upgrade.mjs` refuses such a runner, so the v0.38.8 tag run
  failed there and published nothing. It is now an `upgrade` job on a fresh
  Windows runner that tests the installer job's artifact, as `ci.yml` does, and
  the release needs both jobs.

## [0.38.8] — 2026-10-27

Tagged, never published: these changes first ship in 0.38.9.

### Fixed

- **The tag run starts again.** `release.yml`'s `website` job called
  coop-website's reusable `sync-release.yml`, but coop-website is private and a
  public repository cannot call a private repository's reusable workflow, so the
  v0.38.7 tag run failed at planning: no installer, no GitHub Release. The job
  now prints the site's `bash scripts/sync-release.sh coop-agent <version>`
  command for a person to run, as coop-sql-source-control's release does.

## [0.38.7] — 2026-10-27

Tagged, never published: these changes first ship in 0.38.9.

### Added

- **No unnecessary functions in SQL** (team feedback of 2026-10-27). `docs/guardrails.md`
  gains a short section: coop wraps a column in `CAST`, `CONVERT`, `TRY_CONVERT`,
  `UPPER`, `TRIM` or any other function only when the column's type, collation or
  actual values prove it is needed, never in a `JOIN` or `WHERE` predicate, and
  comments the evidence for each one it keeps. The full rule is the new "Function
  standards" section of the coop-standards *SQL Conventions* article (merged
  2026-10-27, wiki b7c8561), which coop applies while writing and in the
  self-check; the bundled offline copy under `config/standards-bundle/` is
  refreshed to that revision. The context-budget caps grow to 6700 bytes /
  7350 tokens for it.
- **Team feedback of 2026-10-26.** `/deploy-brief` writes `deploy-brief.md` from a
  `schema_compare` run or a git range: one plain-English paragraph per changed
  object by schema, the standards self-check over those objects, downstream impact
  from the built docs, who changed what from `git log` (with the `Prepared-by:`
  trailer), the destructive and manual steps; nothing deployed. `sql_source commit`
  passes `--prepared-by "coop-agent <version>"` so the commit's trailer names coop
  and its version while the person stays the author (sqlsc 1.0.8). The guardrails
  gain two rules: *Files first* (the SQL repository, the catalog snapshot and the
  built docs before any live read, and say when going live) and *Mark your SQL
  edits* (one `-- coop <date> for <user>: <what and why>` line inside every module
  coop changes, next to the change).

- **One place for a tool pin (suite review pick 2).** `config/release-manifest.json`
  is the only file that carries a coop tool version: the client-home CI template
  keeps `coop-data-doc==<version>` and `/setup-docs` fills it from the manifest
  when it copies the workflow, `NOTICE.md` points at the manifest, and the
  fixtures (`fleet-execution`, `install-python-prereq`, `bundled-tools`,
  `fleet-manifest`, the installer test) read their pins from it. `tests/pins.test.sh`
  fails a bump PR that leaves a stale `<tool>==<old>` literal anywhere, so the
  nightly lane can no longer go red on a pin literal (it did on every bump from
  2026-10-22 to 10-26). `scripts/bump-pins.sh` moves the pins to the newest
  release of each tool (PyPI or the GitHub release, with the wheel's sha256)
  and prints the CHANGELOG line.

- **A test approver for the development VM (tests only).** `tests/test-approver.mjs`
  is a host script that runs coop in Pi's RPC mode from a `coop desktop
  --print-spec` launch spec and answers the guardrails' yes/no questions itself,
  so a scripted check can drive an approval-gated flow on the dev VM without a
  person at the desk. It answers only when all three hold: `COOP_TEST_APPROVER=1`
  in the environment, a marker file outside every git repository (default
  `C:\ProgramData\coop\test-approver.json`) naming this machine and the
  fake-data client, and the nearest `.coop/project.yml` naming that same client.
  A question that says PRODUCTION is always declined, other dialogs are
  cancelled, and every answer is one `kind: "test-approver"` row in
  `guardrails-audit.jsonl` with no question or command text. It is development
  tooling under `tests/`: never installed, and coop and the guardrails are
  unchanged, so nothing shippable gains a bypass.

### Changed

- **Leaner CI (suite review 2026-10-26, pick 4).** A pull request now runs four
  jobs: lint, the logic suites on ubuntu, the Windows PowerShell 5.1 checks
  (parse, a pinned and cached PSScriptAnalyzer, `tests\run.ps1`) and the
  installer build with its install/doctor/uninstall acceptance, which also runs
  the guardrails against the staged, pinned Pi. The upgrade, shortcut-launch and
  one-liner acceptance (five more install cycles on one runner) runs on every
  push to `main` and, new, in `release.yml` on the tag build before the
  installer is published, so the released bytes get the whole acceptance. The
  Windows Git Bash leg of `tests/run.sh` moved to the nightly extended lane;
  the pwsh 7 parse step (weaker than the 5.1 one) and the separate esbuild job
  (folded into the ubuntu tests job) are gone; the installer's SHA-pinned
  downloads and electron-builder's `node_modules` are cached. Retired with
  their surface: `pi-matrix.yml` and `scripts/test-pi-matrix.ps1` (the installer
  job stages the same pinned Pi and applies the lock on every PR), the
  Windows-terminal-era `windows-terminal-workstation-acceptance.yml`,
  `acceptance/`, `tests/terminal-workstation-acceptance.test.mjs`,
  `docs/terminal-workstation-acceptance.md`, the `win-ownership-probe` fixture
  and the `jsonschema` venv steps that only they used. The `_extdeps.py` exit
  code asserts moved from the lint job into `tests/extdeps-agent-pin.test.sh`.

- **Worker help and maintainer commands (suite review 2026-10-26, pick 9).**
  `coop help` lists the day-to-day verbs; `sync`, `init`, `new-skill`,
  `new-prompt`, `release`, `launch-spec`, `context-budget`, `teamai`, `fabric`
  and the Pi aliases (`list`, `config`, `add`, `remove`, `pi`) sit under
  `coop dev <cmd>` (`coop dev help` lists them). The bare names still run, so
  release scripts and fixtures are untouched. `config/defaults.yml` keeps only
  the keys something reads (`resources`, `tested_with`); the MCP and Fabric CLI
  prose it carried lives in the docs that already had it. `docs/architecture.md`
  gains the one table of the `COOP_*` environment variables a person, a sandbox
  or a fixture may set.

- **A release that moves no tool pin no longer reinstalls every tool on the
  window's first launch (suite review pick 3).** The account's setup marker
  now records a hash of the manifest sections the account installs (Pi, the
  extensions, the Python and npm tools, the bundled Python) instead of the
  whole file, so a new version with the same pins only refreshes the
  extensions and settings (`coop sync`, seconds) and the window opens; new
  pins still run the full setup. The unattended setup (the window's first
  launch, the machine updater's account step) ends without the doctor report
  when every step passed (`coop doctor` shows it any time). A terminal launch
  says which of the two `coop update` would do.

- **Pins.** coop-sql-source-control 1.0.10 (1.0.8: `sqlsc sqlproj` and `init --sqlproj`
  write an SDK-style SQL project for a `dotnet build` compile check; `commit` and
  `checkin` add the `Prepared-by:` trailer; the drift pipeline and the exit-path docs.
  1.0.9 and 1.0.10: SSMS 22's Database DevOps alongside sqlsc. A second repo layout,
  `schema`, is the one SSMS's Create Project from Database writes
  (`<schema>/Tables|Views|Functions|StoredProcedures/<name>.sql`, `Security/<schema>.sql`,
  DML triggers inside their table's file), chosen with `layout:` in sqlsc.yml or
  `init --layout`, or detected from the files; a repo mixing both layouts stops every
  writing command before it touches anything. The SQL project pins Microsoft.Build.Sql
  2.3.0, which SSMS opens. A `.sql` file's BOM is kept on rewrite.) The sourced wheel's
  tag, asset and SHA-256 follow the v1.0.10 release (the fixtures read the manifest).

- **Release in two steps (suite review 2026-10-26, pick 5).** The version bump
  is a pull request: Actions -> release-pr -> Run workflow (`patch`, `minor`,
  `major` or `X.Y.Z`; by hand, `scripts/bump-version.sh`) moves `VERSION`, the
  manifest, every extension and CHANGELOG on a `release/vX.Y.Z` branch and opens
  the PR, on which CI runs both lanes (`extended.yml` now runs on a PR that
  changes `VERSION`). `coop release` no longer bumps, commits or runs the suites:
  it verifies a clean `main` at `origin/main` with one `X.Y.Z` across the tree,
  CI green on the commit, the coop-tool pins and the bundled standards, then
  tags and pushes the tag (`--no-push` and the bump levels are gone).
  `release.yml` then runs the whole installer acceptance on the tag build and,
  after the GitHub Release, calls coop-website's `sync-release.yml`, which
  opens the site's sync pull request (needs a `COOP_WEBSITE_TOKEN` secret). The
  PowerShell twin of the release (`Invoke-CoopRelease` and its gates, ~340
  lines) is gone: `coop release` on Windows forwards to Git's bash. The
  release is tested in disposable repositories by `tests/release-gate.test.sh`;
  the PowerShell fixture now proves only the forwarder.

- **One schema-compare engine (suite review 2026-10-26, pick 1).** The native
  `schema_compare` and `catalog_snapshot` tools, `coop schema compare` and
  `coop catalog snapshot` now run the pinned `coop-schema-compare` package
  (0.1.8) as a child process instead of coop's own copy of the engine:
  `lib/schema_compare.py` and `lib/sql_source.py` (about 1,900 lines of
  catalog reading, diffing, planning and rendering, plus the SQL source reader)
  are gone; what stays coop's is the contract's side grammar (`dev`, `prod@<set>`,
  `snapshot`, `repo:<name>`), the identity pinning (`lib/sql_query.py` now
  splits into `resolve_target` + `resolve_connection`, and the package receives
  the host and the tenant-pinned token through its environment, never a command
  line), the `schema_compare:` defaults and their provenance notes, the output
  folders and the `sqlsc` exclusion. Results keep their shape; a machine without
  the package answers `tool_unavailable` and the tools say to run `coop update`.
  The manifest pins `coop-schema-compare` 0.1.8 (the flags coop passes).

- **The Fabric Python is found once per session (suite review 2026-10-26, pick 6).**
  Every native SQL call (`fabric_sql_query`, `sql_impact`, `schema_compare`,
  `catalog_snapshot`) started PowerShell, dot-sourced `lib/common.ps1` and asked
  pipx where its venvs are, to find an interpreter path that does not move. The
  coop-tools extension now looks in the same places itself (`COOP_FABRIC_PYTHON`,
  then the `ms-fabric-cli` venv under `COOP_PIPX_HOME`, `PIPX_HOME` and the
  platform's pipx default), probes the first one that exists, and keeps the answer
  while the environment names it and the file is still there; a miss falls back to
  `Get-CoopFabricPython` as before, and only a success is kept, so a runtime
  installed later (`coop update`) is found on the next call. The resolver probes
  and the helper run share one supervised child-process routine (bounded time and
  output, abortable, force-killed and reaped on a stop) instead of two copies.

- **One convergence path for the pipx tools (suite review 2026-10-26, pick 8).**
  `coop doctor --fix` repaired the Coop tools and the Fabric CLI with its own
  `pipx install` lines beside the convergence unit install and update run; it
  now runs that unit (`Invoke-CoopPipxConverge`: skip at the manifest pin,
  rebuild an environment on the wrong interpreter, install the pin, never
  PyPI's latest), so a repair cannot drift from an install. `coop bootstrap`,
  an alias of bare `coop install`, is retired so "bootstrap" names only the
  `irm | iex` window bootstrapper. `lib/common.ps1` defined
  `ConvertTo-CoopComparablePath` twice (the second, loaded last, kept the
  separator the first normalised away); one definition remains, and three
  functions nothing called are gone.

- **One `/approvals` command (suite review 2026-10-26, pick 9).** `/approvals`
  shows what this session may do without asking: the edit approvals, the
  live-read grant, the production unlock, whether enforcement is on, the audit
  log path and the last decisions; `/approvals revoke` ends the session's own
  grants. It replaces `/coop-approvals`, `/coop-live-read` and
  `/coop-guardrails`, three commands for one question.

- **Docs say what the code does (suite review 2026-10-26, pick 9).** Four
  places still called every Warehouse SQL call approval-gated; the code (and
  the rest of the docs) runs a plain read on a resolved dev/test target without
  a prompt and asks for writes, so the guardrails prompt, the README's MCP table
  and ground rules now say that. "Lineage is an aid, not a gate" now names the
  one gate it does not cover (the live catalog ask before a SQL edit, SQ8), and
  `fabric_sql_query` is described as the native bounded read (the route for
  `sql_targets:` and the fallback when the MCP cannot answer), as the workflow
  skill already used it. `docs/onboarding.md` is gone: the coop site's
  Onboarding page is the one user guide, and every link points there.
  `CHANGELOG.md` keeps the current series; 0.35.0 and earlier moved to
  `docs/history/CHANGELOG-pre-0.36.md`.

- **One project-file reader per language (suite review 2026-10-26, pick 7).**
  `.coop/project.yml` was read by nine hand-rolled line scanners beside the one
  parser, with slightly different rules each. Now every JS reader goes through
  `lib/project-contract.mjs` (the guardrails' repository globs, SQL scope and
  production names, coop-tools' review scope, the standards overrides), every
  Python reader through `lib/_yaml.py` (`coop_paths.contract_repositories`,
  `onboard.py`'s legacy consultant name, `context-budget.py`'s defaults) and
  the launch-time PowerShell through one `Get-CoopContractRepositories` line
  scan. The JS reader follows the file's own indentation, so a hand-indented
  contract reads the same everywhere. One contract finder per language too:
  the guardrails use `findProjectContract` (the launcher's answer, the
  remembered client file, the sibling and child lookups the tools already
  use), and `coop_paths.find_project_yml` replaces the copies in
  `sql_targets.py` and `warehouse_mcp.py`; `findGitRoot` is `gitRootAbove`.
  No contract shape changed; `project_health.py` keeps its block scan because
  its migration needs the block's line positions.

- **One project-file reader per language (suite review 2026-10-26, pick 7).**
  `.coop/project.yml` was read by nine hand-rolled line scanners beside the one
  parser, with slightly different rules each. Now every JS reader goes through
  `lib/project-contract.mjs` (the guardrails' repository globs, SQL scope and
  production names, coop-tools' review scope, the standards overrides), every
  Python reader through `lib/_yaml.py` (`coop_paths.contract_repositories`,
  `onboard.py`'s legacy consultant name, `context-budget.py`'s defaults) and
  the launch-time PowerShell through one `Get-CoopContractRepositories` line
  scan. The JS reader follows the file's own indentation, so a hand-indented
  contract reads the same everywhere. One contract finder per language too:
  the guardrails use `findProjectContract` (the launcher's answer, the
  remembered client file, the sibling and child lookups the tools already
  use), and `coop_paths.find_project_yml` replaces the copies in
  `sql_targets.py` and `warehouse_mcp.py`; `findGitRoot` is `gitRootAbove`.
  No contract shape changed; `project_health.py` keeps its block scan because
  its migration needs the block's line positions.

- **One guardrails dispatcher (suite review 2026-10-26, pick 12).** The
  `tool_call` handler in `extensions/coop-guardrails` is now one `enforce()`
  over `RULES` in a declared order (seventeen named rules: the native tools
  first, then the shell rules over one alias-expanded command), each answering
  with one `Decision` (pass, allow or block), and every question to the person
  goes through one `Session.ask()` that fails closed headlessly, offers the
  session approval, audits and blocks on a no; the per-session state
  (live-read grant, edit approvals, production connection, unscripted dev
  writes) lives in one `Session`. No rule, message or audit row changed: the
  existing 175-case corpus is the gate, plus a test that pins the order.

- **One project wizard, fewer typed ids (suite review 2026-10-26, pick 10).**
  `/setup-project` (and the coop window's Project pane, which runs the same
  code) is the one project wizard. It now looks Fabric ids up by name from the
  Azure sign-in the launch already made, with read-only Fabric REST reads
  (`lib/fabric-discovery.mjs`): name the workspace and the SQL item and Enter
  keeps the ids it found (the Lakehouse SQL endpoint id too), a name typed where
  an id is asked resolves (the prod and test targets as well), and the
  same-named Power BI workspace takes the Fabric id. Without `az`, a sign-in or
  a network the questions keep their typed answers. The Project pane still
  takes typed ids.

- **The window defines itself (suite review 2026-10-26, pick 11).**
  `desktop/PARITY.md` is now the coop window's own contract, written from its
  lists in `desktop/renderer/commands.mjs`: the Pi built-ins it runs, its
  keyboard shortcuts, and the few terminal-only extension screens. Everything
  else goes to Pi as typed, and anything only a terminal can show opens in the
  terminal by default, so a Pi or extension upgrade no longer needs a row per
  new command or keybinding; the test asks one thing of a new Pi slash command,
  whether the window runs it or opens the terminal, decided in `BUILTINS` or
  `TERMINAL_ONLY`. `KEYS` holds the window's real shortcuts only (the 61
  native and terminal placeholders are gone; `/hotkeys` shows the same table),
  and the terminal-only commands appear in `/` completion even when Pi did not
  list them.

### Fixed

- **/setup-project looks ids up by name on Windows too.** The wizard's Fabric
  lookup (pick 10) minted its token with `pi.exec("az", …)`; Pi spawns without a
  shell and az on Windows is `az.cmd`, so the spawn failed, the lookup swallowed
  it and every name typed where an id is asked stayed a name, ending the wizard
  with "Fabric workspace and SQL endpoint IDs must be lowercase canonical UUIDs
  or blank" (the dev VM, 2026-10-27). `lib/fabric-discovery.mjs` now runs az
  through cmd.exe on Windows (`azureCliInvocation`), as the person's own shell
  does, and as it is elsewhere.

- **Azure SQL sign-in no longer depends on the Fabric MCP entry.** The launch
  token helper decided what to mint by the managed `fabric-sqlendpoint` entry,
  which a non-Fabric project still gets (the global endpoint) unless it disables
  it: an Azure SQL-only teammate's launch minted a Fabric token, and when that
  mint failed the session had no launch identity, so `catalog_snapshot`,
  `schema_compare`, `fabric_sql_query` and `sql_impact` answered
  `launch_identity_missing` with a hint about the project file. The contract's
  ready default `sql_targets` entry now decides first (a named host mints the
  `database.windows.net` audience, a discovered Fabric kind the Fabric one), the
  launch warning reads `live SQL sign-in unavailable: <reason>` instead of
  `Fabric Warehouse MCP unavailable`, and the `launch_identity_missing` hint
  names that line. Every consumer reads only the launch token's identity, so the
  audience change touches nothing else.

- **`/setup-project` edits a project file written with inline mappings.** The
  bundled `.coop/project.yml` wrote its `tools:` and `mcp:` entries as flow
  mappings (`fabric_cli: { command: "fab", enabled: true, ... }`), and the
  project-file writer refused to edit under one ("tools.fabric_cli is written as
  an inline mapping") rather than lose its other keys, so anyone whose project
  file was copied from the bundled one could not run `/setup-project`. The
  bundled file now uses block keys, the writer converts a populated flow mapping
  to block keys in place (every key kept, a trailing comment kept on the parent
  line), and the reader shows the wizard the values inside one instead of its
  defaults; only an inline mapping it cannot parse is still refused. Two more
  things the same VM run showed: an edited line now keeps its quote style and
  its trailing comment (`mode: "connected"  # discovery | partial | connected`
  used to come back as `mode: 'connected'`, and a client's file lost its
  documentation that way), and `lib/_yaml.py` no longer mistakes `\"` inside a
  double-quoted value, or `''` inside a single-quoted one, for the end of the
  value when a `#` follows.
- **The wizard never swaps a repository's folder for one above it unasked.**
  When a recorded folder is missing (`../fabric` on a fresh VM), the folder
  picker opens at the nearest existing parent and one Enter too many recorded
  `..` instead. `/setup-project` now asks before replacing a repository's folder
  with a folder above it, and No keeps the recorded path.

### Removed

- **Unreferenced repo weight (suite review 2026-10-26, pick 9).** `.specify/`
  (spec-kit templates and scripts) and `.agents/skills/speckit-*` were read by
  nothing in the product, the tests, CI or the maintainer workflow; the only
  mentions were the installer's exclusion list and its test. `CONTEXT.md` (a
  standards glossary nothing linked) and `docs/agent/logs/` (this repo's own
  September daily logs) go with them. Git keeps all of it.

- **Prompt templates the native commands and skills already cover (suite
  review 2026-10-26, pick 9).** `/setup-docs` is a native wizard, so the
  `setup-docs` prompt and skill (which taught the model a transport the
  extension speaks itself) are gone; `/impact` and the `coop-workflow` skill
  cover the `impact-analysis` prompt; the `daily-logger` skill covers the
  `daily-log` and `weekly-log` prompts, which only restated it (the Start menu's
  log item asks for today's log or the weekly roll-up in words). Fewer templates
  in the slash-command list and in every session's context budget.

- **The `coop init` Python wizard.** `lib/init_wizard.py` (a second, 722-line
  implementation of the project wizard) is gone. `coop init` keeps the jobs
  around the project file: `--template` copies the documented example (into
  the client home repository beside several repositories, as before),
  `--seed-docs`, `--ci` and `--migrate-legacy`; the bare command points at
  `/setup-project`.

## [0.38.6] — 2026-10-26

### Added

- **Schema compare from the deployment call (2026-10-23).** `/setup-project` and
  the coop window's Project pane now ask for the `prod` and `test` SQL targets
  (same kind as dev; blank = no entry yet) and the shared `schema_compare:`
  lists (schemas never compared, schemas whose changed tables are rebuilt), so
  two people no longer get two diff counts from prompt-only exclusions; a run
  whose choices differ from the project file's says so and names the keys to
  add. `sql_targets.named.<set>` declares a second engine beside the main one
  (a Lakehouse SQL endpoint beside the Warehouse) and `<env>@<set>`
  (`dev@lakehouse`) names its environments in `schema_compare` and
  `coop schema compare`; a named `prod` is production for the guardrails; the
  Project pane edits the sets (a "Named target sets" group) and the
  `schema_compare.destructive` choice, which the wizard asks for too.
  Formatting-only and column-order-only differences are labelled (and counted)
  instead of looking like real changes, and still deploy. `coop doctor` and a
  once-per-folder session note name the sections an older project file lacks
  (`sql_targets.prod`, `schema_compare`, ...) and point at `/setup-project`;
  nothing is filled in on its own. New prompts: `/schema-compare` (compare, read
  the result, promote through the governed write path) and `/runbook <name>`
  (walk a client's `.coop/runbooks/<name>.md` step by step, `(manual)` /
  `(coop)` / `(check)` steps, never reordered).

### Changed

- **Tool pins:** coop-sql-source-control 1.0.7 (a catalog query that fails for
  indexes, keys, checks, foreign keys, defaults, identity, computed columns,
  collation or schemas holds that object type out of the comparison instead of
  removing valid objects from the tracked schema; migration ids over 200
  characters are refused before any migration runs), coop-schema-compare 0.1.7
  (the #20, #21 and #22 fixes mirrored under Fixed below, plus Lakehouse `fabric://`
  resolution and the formatting-only and column-order-only labels) and
  coop-data-doc 1.4.4 (`GO` inside a comment, string literal or bracketed name
  no longer splits a batch; `impact --git` reads the baseline from the git
  worktree root).

### Fixed

- **`schema_compare` accepts a named target set's environment.** The guardrail
  that vets the native tool's sides still knew only `dev`, `test`, `prod`,
  `snapshot` and `repo`, so every `<env>@<set>` side (`dev@lakehouse`) was
  blocked before any connection, while `coop schema compare` took it (found by
  the v0.38.6 dev VM check). The guardrail now reads the project file's
  `sql_targets.named` sets and accepts `<env>@<set>` when that set declares that
  environment, classified exactly as its environment: `prod@<set>` is production,
  a read on either side like `prod`, audited with the pair as named. A set the
  file does not declare, or an environment the set lacks, stays blocked. The
  report's side table now names the set with the environment (`dev@lakehouse`,
  not `dev`).
- **A launch runs the pinned Pi only.** The manifest pin acted in `coop install`
  and `coop update`, but a launch started whatever `pi` was first on PATH, and
  its skew repair then aligned the extension tree to that Pi's version: after a
  hand `pi update` to 1.4.0 on the dev VM, a checkout launch ran Pi 1.4.0 and
  moved the shared `~/.coop/agent` tree to 1.4.0, which the installed coop moved
  back to 1.2.0 on its next launch. The preflight now refuses a Pi that is not
  the pin, naming the pin-back command (`coop update`); a maintainer running an
  `--edge` Pi on purpose sets `COOP_ALLOW_UNPINNED_PI=1`. The window package
  was never affected: it runs its bundled Pi first on PATH.
- **A session with no launch sign-in token says so.** coop launched when the
  project file named no SQL target reported `identity_mismatch` on every native
  SQL call; it is now `launch_identity_missing`, and the tool text, `coop
  schema compare` and `/setup-project`'s closing notice say to fix the file and
  exit and start coop again (a `/new` cannot mint the token the launch skipped).

## [0.38.5] — 2026-10-26

### Fixed

- **The nightly extended CI lane is green again.** The fleet-execution fixture's
  wrong-Python case (#430) matched an escaped `coop-data-doc==1.4.2` literal that
  the 1.4.3 pin (#438) did not move; the case now reads the pin from the release
  manifest, so a pin bump cannot strand it again.
- **Enter on an unknown slash command no longer runs the closest match** (#428).
  Pi's editor applied the autocomplete list's selected item on Enter, so `/exit`
  ran the first fuzzy match (an MCP prompt on the dev VM). The list now shows
  only while the typed word starts a command name (those first, the fuzzy rest
  after them); an unknown `/word` is kept in the editor with a notice and goes
  through as text on a second Enter. `/exit` quits like `/quit`.
- **The footer shows the running coop version** (`⬢ Cooptimize v0.38.5`, with
  `dev` from a git checkout) **and the tab title stays `coop - <folder>`**
  (#429): the title is reasserted after Pi's own restores (startup, `/new`, its
  Windows package check), after every turn and tool call, and on a slow
  heartbeat in a terminal, so a child process's title (`npm config get cache`)
  no longer sticks.
- **`coop update` reinstalls a pipx tool built on another Python** (#430).
  Convergence compared versions only, so a hand `pipx install` on pipx's own
  interpreter counted as converged. Each tool's environment is now checked
  against coop's Python (the window package's bundled one, else the pipx
  default; the Fabric CLI's bootstrap interpreter for `ms-fabric-cli`): a
  mismatch is removed and installed again with `--python` (`pipx install
  --force` keeps the old interpreter). `coop doctor` shows the mismatch as a
  warning. Troubleshooting entry 7 covers it and the shared account tools a
  dev checkout's `update --edge` moves.
- **A move to coop's Python that cannot be completed keeps the working tool**
  (#441). The reinstall above removed the environment first, so an install
  that then failed (offline, an index outage, a dependency the interpreter
  cannot take) left no tool at all. The replacement is now proven first under
  a suffix (`pipx install --suffix _coopnext --python <coop's>`, its own
  environment, removed again) before the old one goes; when the probe fails
  the tool stays as it was and the unit reports `could not prepare`. Should
  the final install still fail, the tool is put back on its old interpreter.
- **The native SQL source reader no longer splits a batch at a `GO` line
  inside a string literal, a quoted name or a comment** (#442): a view holding
  a multi-line string with a line `GO` kept only its first fragment, which the
  schema compare then planned as a cut, unterminated definition. The batch
  splitter is lexical now (`sql_source.segments`); real separators, `go 2`
  and `GO;` included, still split.
- **A live column list cut at the schema compare's cap is unknown, never a
  DROP COLUMN** (#443): the reader marked the catalog partial but built every
  table from the retained prefix, so a complete target got `DROP COLUMN` for
  the columns the cap lost. Every table on such a side now compares as
  `unknown` (a snapshot taken from it stays unknown), and a source-only table
  with a cut shape is not offered as a runnable CREATE.
- **A space inside a string literal or a quoted name is a change, not
  formatting** (coop-schema-compare #20, mirrored in the native compare): the
  formatting-only label folded repeated spaces across the whole flattened
  definition, literals included, so `N'a  b'` against `N'a b'` was labelled
  cosmetic. Whitespace and comments now fold run by run, outside literals and
  quoted names only.
- **`sql_source commit` no longer pulls the working tree before sqlsc runs
  (#435).** coop still fetches and checks that the branch can fast-forward
  (before the approval and again right before the commit), but the pull itself
  is sqlsc's: `sqlsc commit` fast-forwards and records which object files came
  in, so an object a fresh clone has no sync record for is held back for
  `get-latest` instead of being committed over a teammate's pushed edit. With
  coop's own pull first, sqlsc's pull was a no-op and saw no incoming files.
  The tool's answer now names what sqlsc pulled and brought in.
- **`schema_compare` (coop's native mirror, matching coop-schema-compare's
  fixes for its #14, #15 and #16):** a repo side that was not read whole (more
  `.sql` files than the limit, an oversized or unreadable file) no longer proves
  an object or schema absent: it compares as `unknown`, the script never drops
  it and the notes name the skipped files; a Lakehouse SQL endpoint never gets a
  runnable `CREATE TABLE` or `DROP TABLE` (a new, removed or replaced table
  there is a manual note like every other table change); and an object replaced
  by another kind is dropped and recreated inside its new kind's section, in
  dependency order with the modules that use it, instead of after them. The
  separate "objects replaced by another kind" section is gone.
- **Picking the newest sol now outranks an older saved Pi default (#432).**
  Choosing the newest sol in the terminal, the window or the phone used to
  remove `coop-model.json`, so a Pi default saved before the newest-sol rule
  (`gpt-6-luna`, `coop/auto`) came back at the next start. The file now records
  "follow sol": the next start and `/new` take the newest sol and advance with
  the next release. With no coop-era choice at all, Pi's saved non-sol default
  is kept as before; launch flags and `enabledModels` still win.
- **Bundled standards refreshed to the wiki's current `main` (#434)** so first
  runs and offline machines read the October SQL comment rules (line comments
  only, no block comments) with the other changes since October 1; articles the
  wiki removed are gone from the copy. `coop release` now compares the bundle's
  revision with the wiki's branch head before tagging and stops on a stale
  bundle (`bash` and PowerShell alike; an unreachable wiki warns and asks).
- **Fleet fixture: the honest pipx stub reads a local wheel spec (#433).**
  The sourced-tool path hands pipx the release wheel's path, which the stub
  recorded as a package named after the path at 9.9.9, failing the convergence
  postcondition in CI. The stub now reads the distribution and version from the
  wheel's file name, and every fixture machine's wheel cache carries a synthetic
  wheel named after the manifest's asset with the copied manifest's hash pointed
  at it, so the wheel branch runs offline, with no token, on every platform.

### Changed

- **`dax-patterns` skill:** before writing a reusable DAX helper, coop checks
  [daxlib.org](https://daxlib.org), SQLBI's gallery of DAX user-defined function
  packages, and installs a matching package as TMDL (`functions.tmdl` or
  `function_operations` under the usual approval), naming the package and its
  license in the summary. A pointer in the skill body only: no new tool, no new
  MCP server, no fixed-context cost.
- **Tool pins:** coop-sql-source-control 1.0.6 (`GO` inside a string literal,
  quoted name or block comment is not a batch break; a file name over 255
  characters is refused before any write; conflicted files stay checked out and
  `get-latest` exits 1; an unreadable lock table refuses `commit` unless
  `--force`), coop-schema-compare 0.1.6 (the #14, #15 and #16 fixes mirrored
  above) and coop-data-doc 1.4.3 (two repositories sharing a relative path both
  survive parallel parsing; retyped objects keep their column lineage; the column
  trace unions every writer; `COOP_DATA_DOC_DISCOVERY_ROOTS` fences upward
  config discovery).

## [0.38.4] — 2026-10-23

### Changed

- **Tool pin:** coop-sql-source-control 1.0.5. `commit` and `checkin` fast-forward
  the branch onto its upstream before reading anything and stop on a detached
  HEAD, a merge in progress, unresolved conflicts or a missing git identity; a
  file a pull just brought in is held back for `get-latest`; half-merged `.sql`
  files stay out of every comparison. The SSMS add-in uses coop's `sqlsc`
  first, shows its version, drops repos whose folder is gone and asks Commit's
  question about committable changes only. coop's own pull-first before
  `sql_source commit` stays; the two agree.

## [0.38.3] — 2026-10-22

### Added

- **Schema compare choices per client and per run.** The project file's new
  optional `schema_compare:` section holds a client's defaults:
  `exclude_schemas`, `schemas`, `rebuild_tables_in` (changed tables in those
  schemas are written as `DROP TABLE IF EXISTS` + `CREATE TABLE`, even where an
  `ALTER` would do) and `destructive` (`runnable` or `commented`). A run names
  its own with the tool's `schemas`, `exclude` (added to the file's list),
  `rebuild` and `commented`, or `coop schema compare --rebuild-tables-in` and
  `--destructive`. report.md, the script header and the result say which
  choices were used and where each came from.
- **One note per object in both files.** report.md has a section per object and
  deploy.sql a note before each one: type, detected change, chosen action, the
  column changes, identity kept, data loss and reload notes, from one shared
  record, with object, statement and batch counts that agree.

### Changed

- **New sessions start on the newest sol.** In the terminal, the window and
  on the phone, a new session starts on the newest `sol` model the OpenAI
  Codex sign-in can use, so the next sol release becomes the default with no
  coop update. A model you pick (`/model`, the window's or the phone's picker,
  `coop/auto` included) is remembered and new sessions start on it; picking
  the newest sol again goes back to following releases. A non-sol default
  saved in Pi earlier is kept, and `--model` at launch still wins. Routing is
  unchanged: `coop/auto` stays opt-in.
- **Tool pin:** coop-schema-compare 0.1.5 (the same deploy script fixes in
  the standalone CLI: identity, one change record per object, runnable
  destructive statements, `--rebuild-tables-in`).
- **Destructive statements in deploy.sql are active by default** (Aaron,
  2026-10-22: the team reviews and runs the script itself), each object marked
  DESTRUCTIVE. `destructive: commented` (or `commented: true` for one run)
  writes them with `--` before every line, so removing two characters per
  line gives the statement back exactly. coop still never runs the script.
- **A rerun keeps a hand-edited deploy.sql** beside the new one as
  `deploy.edited-<time>.sql` instead of overwriting it.

### Fixed

- **The phone page is never blank.** A phone that could not reach the computer
  (Tailscale off or disconnected) and still held the page saved from an earlier
  version showed nothing at all, with no pairing form. The page now reads
  "Connecting to coop" with what to check until its script takes over, and the
  phone's saved copy answers an offline load with a "Can't reach coop" page
  instead of an empty one (cache `coop-companion-v7`).
- **Schema compare keeps identity columns.** The live read, the catalog
  snapshot and repo files now record identity columns, the script writes them
  as `bigint IDENTITY` (no seed or increment, as Fabric Warehouse takes them),
  never adds identity to another column, and an identity-only difference is a
  reported change instead of a match. A snapshot taken before this release does
  not record identity: identity is then not compared, with a note.
- **Schema compare notes stay out of saved views and procedures.** Every note
  is its own GO batch, so a deploy no longer stores coop's comments in a
  module's definition; the module's own comments stay with it.
- **Fabric Warehouse table changes use ALTER where Fabric allows it.** Adding a
  nullable column and dropping a column are written as `ALTER TABLE`; only a
  change Fabric cannot make in place (type, nullability, identity, order) gets
  a rebuild note, which now names that change instead of a blanket claim.
- **A renamed module's stale declaration is named in the notes** of both files
  when the script writes it under its catalog name.

## [0.38.2] — 2026-10-22

### Changed

- **Tool pins:** coop-sql-source-control 1.0.4 (string literals keep their
  whitespace when scripted and compared; a renamed module is scripted under its
  current name, and deploy holds back a file that still declares another),
  coop-schema-compare 0.1.4 (the bare `period` column and renamed-module fixes
  below, in the standalone CLI) and coop-data-doc 1.4.2 (warns when an sqlsc
  file's `CREATE` names another object than its file name).

### Fixed

- **An older terminal install no longer shadows the machine install.** After
  the upgrade to the machine-wide window, an account's `coop` link into an
  older `coop install` checkout kept `coop` in the terminal and that
  install's "coop" shortcuts on the old release. The account's first launch
  now removes such a link (a checkout at this version or newer is a
  developer's and stays), removes the old "coop" and "coop (window)"
  shortcuts it wrote, and points its "coop (terminal)" at the machine's coop.
  The checkout itself stays.
- **The window's first launch no longer downloads Electron.** The setup no
  longer refreshes a window runtime tree an older terminal install left in
  the profile; the package carries its own (a 150 MB download, for nothing).
- **"coop is still starting" says why.** The box shown while the first
  launch sets up the account's tools says it can take several minutes and
  that the PowerShell console on the taskbar shows each step.
- **Schema compare reads a bare `period` column.** `period bigint NULL` was
  taken for a `PERIOD FOR SYSTEM_TIME` clause and left out, so a repo-to-live
  compare proposed dropping the real column. Only the full clause is skipped
  now. A column item the reader cannot read makes that table compare as
  "compare by hand" instead of producing a drop.
- **Schema compare and renamed modules.** A view, procedure or function renamed
  with `sp_rename` keeps its old name in `sys.sql_modules`. The compare now
  reads each definition under its catalog name, so the old declared name is
  neither an `alter` nor what `deploy.sql` creates. In an sqlsc repo (a
  `sqlsc.yml` names the scripts folder), a file whose `CREATE` names another
  object than its file name is read under the file's name, with a note, rather
  than as an add of the old name and a drop of the current one.
- **`bpa_review` reads the Tabular Editor CLI 0.7 findings envelope.** TE
  0.7.1.2 prints `findings` (`code`, `ruleName`, `severity`, `object`,
  `message`) where earlier previews printed `results`; coop rejected it as an
  invalid report. Both shapes are read. The envelope's `summary` must match its
  findings, and rule errors or cut-off JSON still fail the review.

## [0.38.1] — 2026-10-21

### Changed

- **Tool pins:** coop-data-doc 1.4.1 (cached builds keep column lineage),
  coop-schema-compare 0.1.3 (the review fixes below, in the standalone CLI)
  and coop-sql-source-control 1.0.3 (its review fixes: a drop meeting an edit
  is a conflict, no migration replay when the history cannot be read, check-in
  keeps what it holds back, the deployment record inside the release
  transaction).

### Fixed

- **`sql_source script` stops when its status check fails (#414).** The status
  read that protects objects changed on both sides must exit 0 and answer
  `ok: true` with a list of changes; a failed, refused, cancelled, killed or
  unreadable status now stops with `preflight_failed` and nothing is scripted,
  where before it read as "no conflicts" and the script ran.
- **Schema compare review fixes (#415-#419), the same as coop-schema-compare
  0.1.3.** Whitespace inside a string literal or quoted name is a change again
  (#415). A module with a leading comment banner gets `CREATE OR ALTER` in
  `deploy.sql` instead of a plain `CREATE` (#416). A catalog snapshot whose
  manifest lists a missing, unreadable, out-of-folder or headerless file fails
  as `snapshot_incomplete` instead of reading as drops; the manifest's cut
  lists, unavailable reads and skipped objects come back, an object such a side
  may hold is an `unknown` change, and the result carries `complete` (#417).
  Comments and string literals no longer order modules, and a real circular
  reference goes to the manual section instead of an alphabetical guess (#418).
  `dbo`, `guest`, `sys` and `INFORMATION_SCHEMA` are never created or dropped
  (#419).

## [0.38.0] — 2026-10-21

### Added

- **coop sets SQL source control up (`sql_source init`, master plan SQ14).**
  In a client SQL repository without `sqlsc.yml`, `sql_source init` runs
  `git init` when the folder is not a repository yet, then `sqlsc init` (its dev
  target comes from the project file), after one approval; nothing is committed
  or pushed. The result names the next steps (status, script the whole dev
  database, the "baseline from dev" commit) and, when it is missing, the
  project-file line coop's commits need
  (`agent_allowed_to_commit: ["database/**"]` under `repositories.<name>`).
  `/sql-source on` and the first `sql_source status` of a session name the
  same line when it is missing.
- **Schema filters (SQ14).** `schema_compare` takes `schemas` (only these) and
  `exclude` (leave these out), applied to both sides before the diff, and
  `coop schema compare` takes `--schema` / `--exclude-schema`; `sql_source init`
  passes the same lists to `sqlsc init`, which records them in `sqlsc.yml`
  (coop-sql-source-control 1.0.2). Compare always leaves out the `sqlsc`
  schema, where SQL source control keeps its locks, unless `schemas` names it.
- **Pins:** coop-sql-source-control 1.0.1 → 1.0.2 (the schema filter, `commit`
  takes `sqlsc.yml`, `.gitattributes` and `.gitignore` along while they are new,
  text output on a cp1252 console no longer crashes; from its GitHub release,
  hash-checked) and coop-schema-compare 0.1.1 → 0.1.2 (`--schema` /
  `--exclude-schema`, from PyPI).
- **SQL source control for client SQL (`sql_source`, master plan SQ12).** coop
  now ships `coop-sqlsc` ([coop-sql-source-control](https://github.com/kabukisensei/coop-sql-source-control)
  1.0.1, pinned in the release manifest and bundled in the window package from
  its GitHub release with a hash check), switched off for every Windows
  user until `/sql-source on` inside coop (`/sql-source off`, `/sql-source` shows
  the state; remembered in `~/.coop/config`; off, the tool is not registered and
  costs no model context). Where a client SQL repository has an `sqlsc.yml`, the
  native tool drives the CLI: `status`, `diff`, `checkout`/`release` as
  `coop-agent:<user>`, `script` (dev's
  changes into the files), `get_latest` (the files onto dev; a dry run unless
  `apply=true`, which asks), `commit` (pulls the branch first, fast-forward only, then the scripted files, one
  approval per commit, only where the project file's `agent_allowed_to_commit`
  covers the sqlsc folder; never pushed; guardrails rule 4 and the `coop-workflow`
  skill name it as the one approved way to commit SQL source; it then releases
  coop's own checkouts of the committed objects, like a person's Check in) and `deploy` (one commit to dev or test; a dry run
  unless `apply=true`, which asks every time). Every database write is classified
  by the project file first: the target's real server and database must be the
  contract's dev or test entry, never protected or named like production, and
  unlabelled or conflicting counts as production, a person's. Nothing is lost
  between SSMS and the files: `script` stops on an object changed on both sides
  since the last sync and names the person's own `sqlsc` command for each side
  (coop applies neither), sqlsc keeps database-side changes out of `get_latest`,
  coop never forces, and an approved dev write that is not yet scripted is
  carried as a note into the next turn until `script` and `commit` have run.
  From the shell, `sqlsc commit`/`checkin` stay hard-blocked, `get-latest` and
  `deploy` must name `-t dev` or `-t test` and are classified the same way, and
  `unlock --force`, the edit guard and `--as` another person ask. `coop doctor`
  shows the tool's row and the switch. New `tests/sqlsc.test.mjs` (gate lane)
  and sourced-wheel tests in `tests/desktop-installer.test.mjs`.
- **coop-data-doc 1.4.0** is the pinned companion (`catalog_dependencies`,
  `config-set --from-json -`, used by the sqlsc lineage setup of row SQ13).
- **Lineage docs over a coop-sql-source-control repository** (master plan row
  SQ13). `/setup-docs` and the window's docs form point coop-data-doc at an
  sqlsc repository's scripts folder (sqlsc.yml's `folder`), from the contract's
  SQL repository or the folder coop is opened in, and on a first run check its
  object folders (Tables, Views, Stored Procedures, Functions, Triggers) and
  leave `Data/`, `Migrations/` and `Security/` unchecked. When the folder holds
  the database's own dependency list (`Dependencies.json`, from
  `sqlsc dependencies`), setup adds it to coop-data-doc's `catalog_dependencies`
  through coop-data-doc's `config-set`, so the build warns about each reference
  its parse missed; a coop-data-doc without that key is told to update instead.

- **`coop folders`**: a read-only command printing the three places coop uses
  (this machine, this client, the repository) with their real paths and what
  each holds; other rows build on it.

### Changed

- **The client folder (master plan F1; Aaron, 2026-10-20).** coop's folder
  model is three places, named the same way everywhere coop speaks: this
  machine (`%ProgramData%\coop`), this client (`%USERPROFILE%\.coop`, one
  Windows user is one client) and the repository (`<repo>\.coop`). One client
  is one folder holding all of its repositories; coop always opens in that
  client folder, finds the one project file from there and edits in whichever
  repository the task names. The record is `~/.coop/client.json`
  (`client`, `root`, `project_file`), read by the launcher
  (`Get-CoopClientRecord`, `lib/common.ps1`) and the window
  (`lib/client-folder.mjs`); it replaces `home-project.json`, which is carried
  over once at the next launch (with one line saying so) and left in place.
  One rule says where the root is (`Get-CoopClientRootFor` / `clientRootFor`,
  tested on the same fixtures): the folder the user chose, else the repository
  when the file is found above the launch folder and lists no siblings, its
  parent when it does, the launch folder when the file is in a repository
  inside it. The shortcuts open the client folder; `coop project home <folder>`
  records the folder given as the root and `coop project home` prints the
  three fields; every launch prints `Client: <client> · folder <root> ·
  project file <path>` (`Get-CoopClientLine`), and the window shows it on its
  welcome.
- **The window asks one question, once.** The project picker (the list of
  folders opened before, Browse, Forget and "open this one next time") is
  replaced by "Where is this client's code?" with one button, Choose folder...:
  the choice is recorded in `client.json` and the window opens there; a folder
  without a project file still opens, and the set-up notices offer
  `/setup-project`. File > Switch project is now File > Switch client (the
  same question, a new window on the chosen folder). The window settings'
  `projects` list and `openNextTime` are no longer read or written.

- **One install per machine (master plan F3).** The coop window installer now
  installs once for every account on the computer, under `%ProgramFiles%\coop`,
  after one administrator prompt (electron-builder `perMachine`,
  `allowElevation`; the Add/Remove Programs entry is **coop**). An older
  per-user package under `%LOCALAPPDATA%\Programs\coop` is removed by the new
  installer before it installs; every account's client under `~/.coop` is never
  touched, by install or uninstall. `scripts/machine-install.ps1` (run by the
  installer, `-Remove` by the uninstaller) writes the `coop` shim
  `%ProgramFiles%\coop\bin\coop.cmd` for every account's terminal (an
  account's own terminal install still wins), adds it to the machine PATH,
  writes the marker `resources\runtime\machine-install.json` and registers the
  "coop update" scheduled task. On a machine install the bundled first launch no
  longer writes a per-account `coop` link or shortcuts (`Test-CoopMachineInstall`
  in `lib/common.ps1`), and `coop doctor` has an install row: this machine, this
  account only, or developer clone.
- **Updates install themselves on a machine install.** The "coop update" task
  (SYSTEM, highest privileges, daily at 03:00 repeating hourly for a day, at
  logon, start when missed, only with a network, 30 minute limit) runs the new
  standalone `scripts/auto-update.ps1`: newest GitHub release, the exe whose
  SHA-256 the release's verified report names, waits while a coop from the
  package is open, `/S /allusers /D=`, state in
  `%ProgramData%\coop\update-state.json`, log in
  `%ProgramData%\coop\logs\update.log` (under 1 MB); `-DryRun` or
  `COOP_AUTO_UPDATE_DRY_RUN=1` changes nothing. Each account's next launch
  prints one line about an update that installed since its last launch, or one
  waiting (`Write-CoopUpdateLines`; the window shows it in its notices). On a
  machine install `coop update` prints "This coop updates itself (this
  machine): last checked <time>, installed <version>" and exits 0, `--check`
  lists the task's state and `--edge` is refused (exit 1). `scripts/bootstrap.ps1`
  now needs an administrator PowerShell and runs the installer with
  `/S /allusers`. The `installer (Windows)` CI job proves the per-machine
  install, the shim, PATH entry, task and the dry run, and `verify-upgrade.mjs`
  proves the per-user to per-machine upgrade; the new `machine-install`
  PowerShell fixture covers every pure part.

- **File tiers (master plan row F2, Aaron's decision of 2026-10-20).** coop's
  folder model is three fixed places, named the same way everywhere coop speaks:
  **this machine** (`%ProgramData%\coop`: the program, the standards, your name
  and preferences), **this client** (`%USERPROFILE%\.coop`, one Windows user is
  one client: sessions, memory, backups, drafts) and **the repository**
  (`<repo>\.coop`: the team's project file, client skills and prompts). No
  options; task logs stay in the repository.
  - *Standards on this machine.* The standards root is `%ProgramData%\coop\standards`
    when that folder exists and is writable (`coop sync` creates it when it can,
    without a prompt), else this client's `~/.coop/standards` as before;
    `canonical\` and `snapshots\` live under it and `COOP_STANDARDS_ROOT` still
    names the canonical checkout. New helpers in all three languages
    (`standardsLocation` / `Get-CoopStandardsLocation` / `standards_location`).
    The first launch that reads the machine copy prints one line; `coop doctor`
    names the path and the place.
  - *Backups in this client.* Backups go to `~/.coop/backups/<repository>/<path>.<timestamp>.bak`,
    never inside the repository. The launcher sets `COOP_BACKUP_DIR`; `backupDirFor`
    / `backupPathFor` in `lib/paths.mjs` put the project file's own backup there
    too (`/setup-project`, `/project-get`, the window's Project form), named
    `Backup (this client): <path>`. The contract's `backup.root` is no longer read
    (`timestamp_format` and `naming_pattern` still are); the `coop init` templates
    and the bundled `.coop/project.yml` drop it. The guardrails never ask for a
    write under this client's `backups` or `drafts` folder.
  - *Drafts in this client.* A file written for review that edits nothing in the
    repository goes to `~/.coop/drafts/<repository>/` (`COOP_DRAFTS_DIR`), named
    `Draft (this client): <path>`; the window's Changes pane lists them under
    Drafts (newest first, opened as a new file).
  - `coop doctor` gains a Folders section (this machine, this client, the
    repository, plus the standards, backups and drafts rows; a repository without
    a project file warns `/setup-project creates one`), and the window's Project
    pane shows the same rows from a new `coop:folders` RPC.
- **`coop doctor` sends a stale coop-tool pin to `coop update`.** The pipx rows
  (`coop-data-doc`, `coop-schema-compare`, the Fabric CLI) answered a version
  behind, ahead of or different from the manifest with `pipx install
  <tool>==<pin>`, while the product answer is `coop update`, which converges
  every pin at once (the Pi row already said so). The remedy now leads with
  `coop update` and keeps the pipx line in brackets for a machine without
  coop on PATH; the ownership rows (a foreign copy on PATH) keep their pipx
  hints, since a stale pin is not their problem. Found on the dev VM's pre-tag
  check of v0.37.0 (2026-10-20).

- **A launch that opens no window is never silent.** The window writes a
  launch log, `<profile>\desktop\launch.log` (this client): one line when it
  starts coop's setup console, every line that console prints with its time
  (coop's own lines are mirrored there, since the console's stdin is NUL and
  it closes at once on a failure), any PowerShell error, the console's exit
  code, and one line when that console exits with its code and whether a
  window opened. A console that exits
  without a window, with any code, now gets a message box with the console's
  last lines, the code and the log (before, a non-zero exit quit without a
  word).

- **A first launch never asks for an administrator (F3).** The ODBC Driver 18
  for SQL Server, with its VC++ runtime, is installed by the installer's own
  elevated step for every account when the machine has no Driver 18 or newer
  (`scripts/machine-install.ps1`, logged in `machine-install.log`), so the
  window's first launch in any account, a standard user's included, installs
  nothing that needs an administrator. Before, that launch raised the Windows
  administrator prompt for the driver, which a standard user's console could
  not answer: on the dev VM (2026-10-20) a second account's first launch hung
  on it for two minutes with nothing printed, then quit. If the driver is still
  missing, the first launch and `coop doctor` on a machine install say so as a
  warning naming the administrator's step (run the installer again) and go on;
  live SQL waits, everything else works. The same launch has no one at the
  console's keyboard, so it no longer reaches the profile wizard: the COOP
  profile is written with the Windows account's name and the default settings,
  the console says so with the way to change it (`coop onboard`), and the
  window's set-up card repeats it once at the next launch. A `coop install`
  at a keyboard still asks. (`onboard.py onboard --name <name> --no-sign-in`
  is what it runs: the name is the default answer, and `--no-sign-in` keeps
  that launch from starting an Azure device-code sign-in, which with no one at
  the keyboard would wait in the hidden setup console forever and keep the
  window from opening; the console says the sign-in comes later, from
  `coop onboard --config-only`.)
- **The package's tools install from a folder with a space in its path.** pip
  splits `PIP_FIND_LINKS` on whitespace, so under `C:\Program Files\coop` (the
  machine install) the wheel folder arrived as two ignored locations and every
  tool install (Fabric CLI, coop-data-doc, coop-schema-compare) failed with
  "No matching distribution"; the per-user package under `%LOCALAPPDATA%` never
  hit it. The folder now reaches pip as a `file:` URL. Found on the dev VM
  (2026-10-20) as a standard user's first launch that opened no window.
- **A first launch whose setup did not finish still opens the window** when Pi
  and Node are in place: the console and the window's set-up card say which
  tools are missing and where the lines are, and the setup runs again at the
  next launch (before, the launch stopped with no window).
- **A failed pipx install says why.** The install's "could not install
  <tool>" lines now end with pipx's or pip's error line (or its last
  line), so a standard user's first launch on a machine install names the
  path or package that failed instead of leaving it to a verbose re-run.

### Fixed

- **`coop doctor` no longer reports a working Warehouse MCP entry as
  unavailable (#409).** Its probe of `fabric-sqlendpoint` initialized with the
  2024-11-05 protocol; it now asks for 2025-06-18, as the MCP adapter does, and
  sends the negotiated `MCP-Protocol-Version` on later requests. When the probe
  still fails, the row names the first failing step (for example
  `initialize: HTTP 400` or `tools/list: JSON-RPC error -32602`), never a token
  or server text. Any 2xx answer acknowledges `notifications/initialized`, which
  gets no JSON-RPC reply.
- **A package upgrade brings every account the new tool pins (F3, B6).** The
  window's per-account setup (the first launch's install) ran once per package
  version, so a package with new pins under the same version (one build
  installed over another on the dev VM, 2026-10-20) left the account's tools at
  the old pins, and `coop update` on a machine install only reported the update
  task and changed nothing, although `coop doctor` names it as the remedy. The
  setup marker now records the package version together with a hash of its
  release manifest, so any change to the pins re-runs that account's setup at
  the next launch, and `coop update` on a machine install runs the same setup
  for the account at hand (`scripts\install.ps1 --prereqs auto`) after its one
  line about the update task. A terminal launch, which never runs that setup,
  warns "new tool pins for this coop: run coop update" while it is pending.
- **Warehouse SQL MCP reads no longer time out at a fixed 60 seconds.** The
  generated `fabric-sqlendpoint` entry pinned `requestTimeoutMs` to 60000 and
  both `coop doctor` and the guardrails refused any other value, so a longer
  read (a coop session hit it on 2026-10-20) failed and a hand edit of
  `mcp-adapter.json` was overwritten on the next launch. The timeout is now five
  minutes by default and configurable in the contract:
  `mcp.fabric_sqlendpoint.request_timeout_ms` (whole milliseconds from 1000 to
  3600000). The generator re-reads it on every `coop sync` and launch, so it
  survives regeneration; an invalid value runs on the default with a note, and
  doctor warns about it or about an entry that no longer matches the contract.
  Doctor and the guardrails accept any value in range, so an entry an earlier
  release generated with 60000 stays registered; the guardrails' read scope
  carries the entry's timeout, and a session grant covers reads up to the
  timeout it was approved for. Identity, target, production and
  mutation-approval checks are unchanged, and the native `fabric_sql_query`
  fallback keeps its own separate bound. The terminal and the window share the
  one generator, so both get it. `coop doctor` prints the timeout in force, and
  `coop sync` now shows the generator's note when it exits 0 (it was dropped
  before, so the invalid-value note never reached the console).
  Doctor's project contract rows also warn when a Warehouse target is set
  without `profile.client`, since the guardrails resolve a read scope only with
  a client (every read would ask, and a headless session is blocked).
- **`coop release` on a Mac without PowerShell 7 no longer stops at the test
  gate.** Since the guardrails change of 2026-10-07 `tests/run.sh` refuses to
  start without `pwsh` (its coop.ps1 tests cannot self-skip), so the gate died
  with "pwsh (PowerShell 7) is required" and the only way on was `--no-check`
  (v0.37.0 was cut that way). Now, when `pwsh` is missing or does not start,
  `scripts/release.sh` reads GitHub's check runs for the exact commit being
  tagged and continues only when every one is complete and green, naming CI as
  the release's test evidence; a run still in progress, a red check, no runs,
  or an unreachable GitHub still stop the release, and `--no-check` stays the
  explicit opt-out. New `tests/release-gate.test.sh` (gate lane).
- **`coop router-trial` says it was removed instead of opening a session.** An
  unknown word after `coop` goes to Pi as a message, so after the trial's
  removal (0.37.0) a scripted `coop router-trial` opened an interactive session
  and hung with no terminal (the dev VM's pre-tag check, 2026-10-20). The word
  is now a retired command, like `coop web`: one line naming the removal and
  the CHANGELOG entry, exit code 1, nothing launched. The classifier-keys
  fixture runs it and checks that no helper or dispatch to the trial remains.

## [0.37.0] — 2026-10-20

### Removed

- **`coop router-trial`, the Jev classifier trial (master plan J0).** Aaron's
  call of 2026-10-19 after the bigger trial on the dev VM: TypeSafe's Jev
  scored 100% on 200 synthetic prompts against the tightened rule's 98%, but
  the two differ only on four long briefs that Jev sends to the plan model, so
  it saves no tokens over the rule, needs a vendor key, and would need a DPA
  before any client use. The command, `lib/router-trial.mjs` and its tests are
  gone; the synthetic sets stay as fixtures for the rule's own tests
  (`tests/router-rules.test.mjs`), and `coop doctor` still warns when a
  third-party classifier key is left on a profile.

### Added

- **`coop-schema-compare` 0.1.1 is installed with coop** (master plan row SQ10,
  Aaron's ask of 2026-10-12: the schema compare for coop and for people, like
  coop-data-doc). `config/release-manifest.json` pins it under `python_tools`, so
  `coop install` and `coop update` converge it with pipx, the window package
  bundles its wheel, `coop doctor` has its rows, and the release gate checks its
  pin against the website. The native `schema_compare` tool is unchanged: it
  still runs `lib/schema_compare.py` in-process against the contract's
  `sql_targets` entries under the guardrails; the standalone command is the same
  engine for a terminal or a CI pipeline (`compare`, `snapshot`, `diff` over live
  databases, `fabric://<workspace>/<warehouse>` names, snapshot folders and repo
  folders), and either tool's snapshot folder is a side for the other.
### Changed

- **`coop/auto` picks the newest model of each family by itself.** The tiers
  were lists of exact ids (`gpt-5.6-sol` first for plan, `gpt-5.6-luna` for
  build), so a new release sat unused until someone edited the list; today's
  catalog already holds `gpt-6.1-sol` and `gpt-6-luna`. Each tier now maps to a
  family (`plan`: sol; `standard`: terra, else sol; `build`: luna, else terra)
  and resolves to the newest version the signed-in account can use, read from
  the catalog the first time a session routes and kept for the rest of that
  session, so a release never moves a running session. `/router` shows the
  version each tier resolved to and whether it was pinned; `COOP_ROUTER_MODELS`
  still pins exact ids. Aaron, 2026-10-19: "it needs to be flexible enough when
  the new version of models comes out to auto go to them".
- **`coop/auto` sends short prompts at medium thinking to the build model.**
  The dev VM's blind quality test (2026-10-19: 100 tasks, 440 sessions, two
  independent graders) scored the build model (`luna`) above the standard model
  (`terra`) on edits (5.85 against 5.17 of 6, 97% against 87% of edits passing
  the repo's tests) and level with it on lookups, at a tenth of the cost, and
  every refusal in the run (the model asked for approval and changed nothing)
  came from the standard model. The old rule started a medium-thinking edit on
  the standard model and only handed over after the first edit, so it inherited
  those refusals and most of that cost. A prompt of at most 400 characters at
  medium thinking now starts on the build model, as one at low thinking already
  did; the standard model keeps longer medium prompts, and briefs at high
  thinking stay on the plan model (the same test put `sol` well ahead of
  `terra` there).
- **`coop/auto` no longer hands a turn to the build model on the agent log
  write.** The contract asks for a daily log entry (`docs/agent/logs/daily/`)
  at the start of a turn, and that write counted as the first successful edit,
  so 3 of 40 read-only design briefs in the same test finished on the build
  model. Writes under `docs/agent/logs/` now count neither as the handoff nor
  as a failed edit.

### Fixed

- **`schema_compare`'s `deploy.sql` runs in the right order on a large release.**
  Modules were ordered per kind, so a function that reads a new view came before
  the view; two objects sharing a bare name in different schemas resolved to one
  of them; and on a Fabric Warehouse a view that selects a column the table
  rebuild adds sat in the live part of the script, where it fails until the
  person rebuilds the table. Modules are now one dependency order across kinds
  with `schema.name` resolution, and on a rebuild target anything that names a
  rebuilt column, or depends on such an object, follows the rebuild note in the
  manual section with a one-line reason. Found in a 175-change simulation over
  310 objects (Aaron's case of 2026-10-19: releases too large for Fabric's
  schema manager). A deferred module no
  longer ends with `;;` when its source definition already carries the
  semicolon (repo files do). The same fixes are in coop-schema-compare.
- **A `schema_compare` costs one tool result.** The result line now says the
  list is the whole diff and `report.md` repeats it for people, and that
  `deploy.sql` is opened only to promote, so coop stops re-reading the report
  (~700 tokens on a typical release) and the script (~2,700) after a compare
  it only had to summarize. The tool result itself is unchanged in size: about
  550 tokens for a 38-change release, capped at 12,000 characters.
- **`coop/auto` classifies the person's prompt, not coop's own note.** Pi hands
  the router its LLM-shaped messages, where the standards and team-knowledge
  note coop injects after the prompt (a custom message of a few thousand
  characters) arrives as a user message too. The router read the last user
  message, so a 27-character question went to the standard model and a
  240-character edit to the plan model, and every "standard" prompt in the dev
  VM's cost sample opened on `gpt-5.6-sol` (2026-10-19). The router now
  classifies the prompt Pi hands it in `before_agent_start`, the text the
  person typed, and falls back to the first message of the latest user turn.
- **`schema_compare` no longer lists Fabric's internal `_rsc` schema as a drop.**
  The live side read every row of `sys.schemas`, so a Warehouse's internal,
  underscore-prefixed schema that holds no user object showed up as a schema to
  drop whenever the other side was a snapshot, a repo or a Warehouse without it.
  The live side now skips such schemas the way the catalog snapshot does; an
  underscore-prefixed schema that owns a user object is still compared. Found in
  the SQ10 check on the dev Warehouse on 2026-10-19.

## [0.36.0] — 2026-10-19

### Added

- **Azure sign-in commands ask first.** A bash call to `az account get-access-token`
  (unless `--output none`), `az login`, `az logout`, `az account clear` or
  `az account set` now asks in the UI and is blocked headlessly, the same way as
  a command that prints the environment: a printed bearer token would land in the
  session transcript, and a sign-in change affects every tool on the machine.
  `az account show` and `list` pass. The Azure CLI's `service_principal_entries`
  file joins the secret-file list. Nothing coop runs itself changes: its own
  mints go through the token helper, not the agent's shell.
- **Pi's own dependency tree is pinned at install** (master plan row U3).
  `npm install -g` pins Pi alone, and Pi stopped shipping `npm-shrinkwrap.json`
  in 1.0.1, so npm resolved Pi's dependencies on the day of each install; that
  is how pi-codemode 1.2.0 broke fresh installs of the pinned Pi 1.1.0 on
  2026-10-12 while every earlier install kept working. `config/pi-lock.json`
  (`node lib/pilock.js generate`, regenerated with every Pi pin bump) is npm's
  lockfile for a one-dependency package whose dependency is the manifest's Pi.
  After Pi reaches the pin, `coop install` and `coop update` apply it
  (`node lib/pilock.js apply`: `npm ci` of the lock beside Pi, the resolved tree
  moved into Pi's `node_modules`, a marker with the lock's hash); the window
  package build applies it to the bundled prefix; `coop doctor` reports a tree
  that differs from the lock with `coop update` as the fix; the Pi matrix applies
  the lock to the Pi it installs and imports the package on the locked tree, so
  the pi-codemode break fails CI before a release. `coop update --edge` leaves
  Pi's dependencies as npm resolves them. Only the extension tree was locked
  before (`config/extensions-lock.json`).

- **`coop/auto`, a coop router over the Codex models** (master plan R1,
  opt-in). `/model coop/auto` selects a coop-owned virtual model that picks an
  OpenAI Codex model for each request by rules, never a classifier: a large
  model plans (the plan model at `high`/`xhigh` thinking or for a long prompt,
  the standard model otherwise), the first successful edit hands the rest of the
  work to the small build model, which also answers short `low` prompts and
  writes compaction summaries. A retry after a provider error, or two failed
  edits in a turn on one tier, steps the turn up one tier (build to standard,
  standard to plan), so a struggling small model hands back rather than keeps
  trying. The phase is router state on the session branch, so it follows forks and survives
  compaction. The footer shows the routed model beside the selection
  (`auto → gpt-5.6-luna`) and `/router` lists the model per tier.
  `COOP_ROUTER_MODELS` overrides a tier for a measurement run. No new vendor:
  every route lands on the `openai-codex` sign-in, and with none the request
  fails naming `/login openai-codex`. `extensions/coop-router`, loaded on Pi
  1.x; `tests/coop-router.test.mjs`.
- **`coop router-trial`, the J0 classifier trial** (master plan section 6.6,
  row 15b). Scores TypeSafe Jev and Cloudflare Clef (Pi 1.1's classifier
  providers) against the `coop/auto` routing rule on a shipped synthetic set of
  50 labelled prompts (`tests/fixtures/router-trial/prompts.jsonl`, no client
  data): accuracy per tier, agreement with the rule, errors, latency, cost and a
  verdict. Workstation only: it refuses on Windows, where every coop machine is
  a client VM, unless `--allow-windows` is passed on purpose for a machine that
  holds no client data; the keys live in that one process's environment and
  coop stores none. The
  rule itself moved to `lib/router-rules.mjs`, shared by the router extension and
  the trial. `coop doctor` now warns when a TypeSafe, Cloudflare or OpenRouter key
  or sign-in is on a profile, because client use waits on a signed DPA.

- **`schema_compare` and `coop schema compare`, the deterministic environment
  compare** (master plan row SQ10, Aaron's ask of 2026-10-12). Reads the catalog
  of two `sql_targets` entries (dev against prod by default; the committed
  catalog snapshot can be the source) over the same read-only connection path as
  `sql_impact`, and writes `.coop/schema-compare/<source>-to-<target>/report.md`,
  a sorted diff of schemas, tables and columns, views, procedures and functions,
  and `deploy.sql`, an ordered promotion script (new schemas, tables, columns,
  then functions, views and procedures as `CREATE OR ALTER` in dependency order)
  with every DROP and every change that can lose data commented out under a
  DESTRUCTIVE banner; on a Fabric Warehouse a column change is a rebuild note,
  not `ALTER TABLE`. Nothing is applied: running the script is the user's act
  through the usual write approvals. The guardrails run the compare without a
  prompt on every pair, production included (reads), audit the pair, and block
  any other input. `lib/schema_compare.py`, `tests/schema-compare.test.py`;
  the fixed-context budget moved from 7200 to 7300 tokens for the tool's
  metadata. A side can also be the repo (Aaron, 2026-10-13): `repo`,
  `repo:<name>` or `repo:<name>/<subfolder>` reads the `.sql` files of a
  contract `repositories` entry with role `sql` or `mixed` (under its
  `sql_root`) as code with no connection (`lib/sql_source.py`: a Fabric
  Warehouse Git export, a SQL database project or a hand-kept sql folder; one
  `CREATE` per `GO` batch, column types rendered as the catalog renders them,
  post-deployment scripts and `bin/` ignored and counted in the notes), so any
  pairing works: repo against repo, live against live, repo against live. A
  view, procedure or function compares with a leading comment banner,
  `OR ALTER` and a trailing `;` ignored, so a file matches the catalog's copy
  of the same object.

### Fixed

- **`coop/auto` says why a session stepped up a tier.** The R1 measurement on
  the dev VM had two sessions open on the plan model for prompts the rule
  classifies as standard, and nothing in the session said why: Pi keeps no
  record of a failed call, and the router's state only named the tier it landed
  on. The stored state now carries the model it stepped up from and the reason
  (a provider error, or two failed edits), and `/router` shows it, as in
  "planning on openai-codex/gpt-5.6-sol, stepped up from gpt-5.6-terra after a
  provider error". The next user prompt that classifies to the same tier clears
  the note, as it already cleared the failed-edit baseline.
- **The bootstrap one-liner upgrades a coop window that lives in another
  folder instead of hanging.** With a window already installed somewhere other
  than `%LOCALAPPDATA%\Programs\coop`, the silent installer sat forever on
  NSIS's "already installed" question (dev VM, 2026-10-19). `bootstrap.ps1` now
  finds the installed window through its Add/Remove entry, reports "the coop
  window is already installed in <folder>; this version goes there too", and
  hands that folder to the installer, so the upgrade lands in place; the
  already-installed and first-launch checks look there as well.
- **`coop router-trial` finds Pi 1.2.0 again.** The trial resolved the installed
  pi-coding-agent with `require.resolve`, and Pi 1.2.0's package exports carry
  only an `import` condition, so every run died with 'No "exports" main
  defined' before scoring anything (Aaron's first run on the dev VM). The entry
  now comes from Pi's own package.json (its import export, else `main`), with a
  test over every shape Pi has shipped and over the Pi installed on the machine.
- **`coop sync` links the Pi sign-in under Windows PowerShell 5.1 when Developer
  Mode is on.** 5.1's `New-Item -ItemType SymbolicLink` never asks for the
  unprivileged symlink Developer Mode allows, so it refused with "Administrator
  privilege required" even on a machine set up as the install docs say, and sync
  copied `auth.json` and `models.json` instead of linking them (a refreshed
  login then stayed behind). Sync now tries cmd's `mklink` (which does ask, as
  pwsh 7 does) before settling for the copy.
- **`coop doctor` reads a launcher's traceback.** A pipx launcher that died in a
  Python traceback had its first line quoted ("Traceback (most recent call
  last):") and was called a broken leftover launcher to delete and reinstall.
  The row now quotes the traceback's last line, the error, and when that is a
  permission error it points at the unreadable file (a config folder first made
  from an administrator window keeps the normal user out) instead of a
  reinstall that would not help. The Fabric CLI row no longer shows green with
  an empty version beside that warning.
- **coop's output is UTF-8 on a stock Windows console.** Both PowerShell editions
  wrote in the console's OEM code page, so `✓` reached the screen as `√`, `✗` and
  em-dashes as `?`, and anything reading coop's output as UTF-8 (the window, Git
  Bash, the tests) saw replacement characters. `lib/common.ps1` now switches the
  console output encoding and `$OutputEncoding` to UTF-8 when it loads.
- **`coop version` and doctor survive a Python without pipx under Windows
  PowerShell 5.1.** The `<python> -m pipx --version` probe wrote "No module named
  pipx" to stderr, which 5.1 turns into a terminating error under
  `$ErrorActionPreference = 'Stop'` even through `*> $null`; the probe now runs
  with the preference relaxed and its output discarded.
- **`scripts/check-bom.ps1` skips the window package build's staging** under
  `desktop/installer` (a gitignored snapshot plus npm's generated shims), so
  `tests/run.ps1` passes on a dev box that just built the installer.
- **`bash tests/run.sh` says when `python3` is unusable.** On a python.org
  install `python3` in Git Bash is the Store's App Execution Alias stub, and the
  suite died deep inside a test with "Python was not found"; it now stops up
  front and prints the one-line fix (a `python3.exe` beside `python.exe`, which
  the hosted CI runners have).
- **A fresh `coop install` gets a Pi that starts again: the pin moves to Pi
  1.2.0.** On 2026-10-12 `@earendil-works/pi-codemode` 1.2.0 dropped an export
  that Pi 1.1.0's codemode module imports; Pi 1.1.0 asks npm for `^1.1.0`, so a
  new install resolved 1.2.0 and every extension that imports Pi failed at
  launch with a `SyntaxError`. Installs made before that day, and the v0.35.0
  window installer, keep pi-codemode 1.1.0 and are not affected. Pi 1.2.0 ships
  with pi-codemode 1.2.0. The release manifest, the Pi matrix, the extension
  lock (`node lib/extlock.js generate`), the window's RPC fixture and the
  fixture stubs move to 1.2.0; the theme's `$schema` points at Pi's published
  `https://pi.dev/schemas/theme.schema.json`. Pi 1.2.0's compaction call and
  Codex WebSocket cache are unchanged, so both coop-tools workarounds stay;
  its `before_agent_start` now also fires for extension-triggered runs, which
  coop's two handlers already tolerate (no prompt means no standards context
  and no daily-log opt-out). Pi's own dependency tree is still resolved by npm at
  install time (Pi stopped shipping `npm-shrinkwrap.json` in 1.0.1); only the
  extension tree is locked.

- **Prerequisite rows no longer throw where `uname` is off PATH.** `coop
  install`, `coop doctor` and the coop window's first launch ask the platform
  through one helper (`Test-CoopIsMac`) that answers no instead of a
  terminating error when `uname` is not on PATH. The nightly extended lane had
  failed every day since 2026-10-04 on exactly that: the ubuntu job pins
  Python outside `/usr/bin`, so the window-package fixture's stripped PATH
  carried no `uname`.

Findings of the v0.35.0 code review:

- **Guardrails (tightened).** Git long-option abbreviations (`--amen`,
  `--har`, `--force-w`) are read as the full option; a commit on a repository
  the command cannot name (`(cd ../x && git commit)`, `git -C "$REPO"`,
  `--git-dir`, `GIT_DIR=`) asks instead of passing; `git` by path, `.exe`,
  under `nice`/`sudo`/`timeout`/`xargs`, through `bash -c`, `pwsh -Command`,
  `eval`, or a `-c alias.*=` override, and git aliases, are all seen as Git;
  `git add .` from a subfolder and `git add -f` are judged on the real paths;
  ambiguous SQL on a production or unconfirmed Warehouse takes the production
  path; `ALTER ROLE`, `CREATE USER`, `SWITCH PARTITION`, `DBCC`, `KILL` never
  ride a session approval; Azure DevOps add/link/reply/resolve/set/queue
  tools ask; the secret-file gate sees `.en''v`, `.env*`, `HEAD:.env`,
  `.git-credentials`, `gh/hosts.yml`, `.kube/config`; `\rm -rf` is `rm`;
  `az rest --meth post` is a write; printing the environment or naming the
  Fabric token variable asks. A `~` inside a `cd` or `-C` path (a Windows
  short name such as `RUNNER~1`) is literal and the target is checked; only a
  leading `~` is the shell's home.
- **Launcher.** `coop init --ci` could not run (its function was defined
  after the dispatch); `coop init --template` wrote a UTF-16 contract under
  Windows PowerShell 5.1; the daily origin fetch failed on a checkout path
  with a space, so the update nudge never saw a newer release;
  `coop uninstall <source>` called a Pi command that does not exist;
  `COOP_NO_ISOLATE=true` let the launch preflight realign the personal
  `~/.pi` tree; `coop uninstall` missed pipx tools when pipx answers only
  through `python -m pipx`; a team skill without a name printed a red error
  record every launch.
- **Native SQL helpers.** Non-ASCII names or values crashed the helpers on
  Windows (ANSI code page on a pipe) and could arrive as U+FFFD; they now
  speak UTF-8 end to end. `mcp.fabric_sqlendpoint.enabled: false` was ignored
  on machines without PyYAML; a contract with a YAML syntax error gave a
  traceback at launch; the catalog snapshot could delete a `.sql` file
  outside its folder when a committed manifest named one.
- **YAML reader.** An apostrophe inside an unquoted value (`Aaron's`) no
  longer swallows the rest of the line or a flow list; double-quoted escapes
  decode as PyYAML does. fleet-digest reads `~/.coop/config` as the JSON it is.
- **coop-tools.** The hidden lineage, Fabric-target and catalog-snapshot
  notes return after `/new`, `/resume` and `/fork`; the pre-edit lineage
  lookup is bounded (15 s) and records no "miss" when coop-data-doc failed;
  `data_doc impact` and the menu's build run beside `coop-data-doc.yml`
  (the client home repository layout); a missing coop-data-doc is reported
  as missing, not as "unsupported".
- **Project file.** Adding the first repository to a discovery-mode
  contract wrote YAML the Python readers refused; after a share whose push
  was refused, "Get the team's version" overwrote the committed edit with
  origin's older copy (it now reads as not shared); sibling and child
  repository scans follow junctions and ignore path case on Windows.
- **coop window and phone.** A yes/no whose Yes covers the rest of the
  session stays on the desk; the window attaches only files chosen in the
  picker or dropped as files; one teammate's mistyped pairing codes no
  longer lock pairing for the whole VM; team knowledge notes cannot follow
  a symlink out of the clone; Export and the phone menu fail with a message
  instead of an error; the Project pane keeps the cursor when the team
  status arrives.

### Changed

Follow-ups of the v0.35.0 code review, approved by Aaron on 2026-10-09:

- **More commands ask first.** `git branch -D` (and `-d --force`), `git stash
  drop` / `clear`, `git checkout -- <paths>` / `git checkout .`, `git restore`
  of working-tree files, `git push --delete` (and `:<branch>`), `find … -delete`
  / `-exec rm`, and `az … delete` / `purge` take the destructive-command
  approval and are blocked headlessly. Read only at the command position of a
  shell segment, so prose, quoted text and sibling commands never prompt.
- **"Never commit source" covers every commit-creating command.** `git merge`,
  `cherry-pick` and `revert` are checked against the paths the named commits
  carry (plus anything staged or added in the same command) under the same
  trusted-snapshot policy; `git am`, `commit-tree`, `--continue` / `--skip` and
  a ref the guardrail cannot list ask like an unverifiable commit, blocked
  headlessly; `--abort` / `--quit` pass.
- **`coop doctor` passes on an Azure SQL-only machine.** With
  `client.platform: azure_sql`, a missing Fabric CLI, `fabric-cicd`, Warehouse
  MCP registration and Power BI authoring tools are informational, never red;
  the managed Python runtime with pyodbc, which `sql_query` and `sql_impact`
  read Azure SQL through, is a warning with the install command when absent and
  stays red when present but broken. Fabric and `both` machines are unchanged.
- **One YAML parser.** `lib/_yaml.py` never imports PyYAML now, so a project
  file reads the same on every machine: plain `true` / `false`, `null`, integers
  and floats come back typed (YAML 1.2 core schema), quoted scalars stay text.
  `get` still prints booleans as `true` / `false` for the PowerShell callers.

### Removed

- `lib/_bpa_runner.py` and its test: no caller, and its command line had
  drifted from the live `bpa_review` tool.

## [0.35.0] — 2026-10-09

### Changed

- **Codemode is on** (master plan U2 step 3). On Pi 1.x the model can write a
  short script that calls coop's tools and returns only what matters, which
  keeps large results out of the conversation.
  - Every call a script makes gets the same guardrail checks as a direct call:
    production writes are blocked, secret-looking reads and destructive commands
    ask, edits ask once and a session approval covers the rest, and the
    production unlock is out of reach. Approvals still open one at a time.
  - coop loads its own codemode (`extensions/coop-codemode`): Pi's, with script
    calls to outside classifier and image models off, since those use your
    sign-ins and pass no guardrail. Its mode is fixed to `on`, so the usual
    tools stay visible. The guardrail blocks any other codemode, including Pi's
    built-in one switched back on by a repo.
  - Scripts have no default time limit, so one waiting on your approval waits.
    Esc stops it and closes its open approval as a "no"; the script's calls
    still waiting are refused unasked, so the next request never waits behind
    the old question (#372).
  - Each script's audit (`codemode-script`) names every tool call and its
    outcome in order, never their arguments; a script with more than 200 calls
    spans several rows that name their range (#373).
  - A file write or edit that would land on the production unlock is refused
    with no prompt through any link too: a symbolic link (even one whose target
    does not exist yet), a chain of links, a linked folder or a hard link
    (#371). A link with an innocent name to a secret file that does not exist
    yet now asks like the secret itself.
  - A script's call asks with the same dialog as the same direct call, so the
    phone answers its ordinary one-action approvals and never its production
    or session-wide ones (#374).
  - The window shows a script's code and the list of tool calls it made.
  - `coop sync` keeps `-builtin:codemode` beside `-builtin:mcp` in Pi's
    settings, so Pi does not warn about the swap at every start.
  - `tests/guardrails-pi-runner.test.mjs` runs a real session with a scripted
    model that sends codemode scripts on Pi 1.x.

## [0.34.4] — 2026-10-08

### Changed

- **Pi moves from 0.87.1 to 1.1.0** (master plan U2 step 2), with codemode and
  Pi's own MCP client off. Sessions look and behave as before.
  - coop launches Pi with `--no-mcp`, `--exclude-tools codemode,tool_search` and
    `--tui-mode regular`. coop's MCP servers still run only through
    pi-mcp-adapter, codemode waits for step 3, and the terminal keeps the
    scrollback view coop's footer is built for. These are launch flags, so a work
    repo's `.pi/settings.json` cannot turn any of them back on. An older Pi
    rejects them, so coop adds them only once Pi 1.x is installed.
  - `coop sync` also keeps `-builtin:mcp` in Pi's settings, so the adapter does
    not have to switch Pi's MCP off itself on first start.
  - `pi-hermes-memory` 0.9.9 → 0.9.10. Pi 1.1 warns at every start about 0.9.9,
    which bundled its own `pi-tui`; 0.9.10 takes Pi's. Its memory database gains
    two usage columns on first start.
  - The window's RPC fixture is re-recorded on 1.1.0. Pi adds fields
    (`durationMs` on tool results, `aborted` on `agent_settled`, `disposition` on
    prompt responses) and keeps every slash command and keybinding.
- Guardrails handle Pi 1.x's built-in MCP tools, named `mcp__<server>__<tool>`,
  and codemode, ahead of turning codemode on.
  - coop reads Pi's tool registry for each call and takes the server from it. A
    built-in MCP tool gets the same prompts and per-server session approvals as
    an adapter call. A tool its server marks destructive always asks.
  - Only the adapter's `{tool, args}` dispatch tools have their `tool` field read
    as the operation. Before this, a built-in tool such as `mcp__fabric__delete_item`
    called with `tool: "list_items"` would have been checked as a list, with no prompt.
  - Tool calls are checked one at a time. Codemode scripts can issue calls at
    once, which opened two approval dialogs together.
  - `tests/guardrails-pi-runner.test.mjs` also runs on Pi 1.x. There it starts a
    real session with Pi's built-in MCP and a local test MCP server
    (`tests/fixtures/fake-mcp-server.mjs`).

### Fixed

- On a fresh profile the first launch from the "coop" or "coop (terminal)"
  shortcut now opens the client's home repository too. It used to stay in the
  user folder and only record the project file, so the move into the repository
  (and its saved sessions) waited for the second launch. The shortcut launch now
  records the one project file the user folder finds before it moves; with
  several repositories and nothing remembered it still guesses nothing.

### Security

- A production workspace, item or endpoint id inside a REST URL
  (`/workspaces/<id>/items`), or a production server inside a connection
  string, now makes a shell or MCP write a production write, as a separate
  argument always did (#364). Display names still match whole values only.
- The secret-file gate covers model and Azure sign-in stores: `auth.json`
  (coop's and Pi's provider logins), a Pi agent dir's `models.json`, and the
  Azure CLI's MSAL token cache (#365).
- A symlink or junction with an innocent name to a secret file now asks like
  the secret itself, for native file tools and bash (#367).
- A phone's open event stream re-checks its grant before every event and
  heartbeat, so idle or maximum-age expiry, and eviction by the twenty-device
  cap, end it (#366).

## [0.34.3] — 2026-10-08

### Changed

- `pi-mcp-adapter` moves from **3.3.0** to **5.1.0** on Pi 0.87.1 (master plan
  U2 step 1). It is the first adapter release that accepts Pi 1.0, and it is
  qualified on today's Pi first so Pi 1.0 (step 2) changes one thing at a time.
  coop still launches it in exclusive mode, so only coop's managed
  `mcp-adapter.json` is read; `mcpScript` stays off and blocked. Its Pi 0.99-only
  behaviours (taking over Pi's built-in MCP, reading Pi's `mcp.json`) do not
  apply on 0.87.1. Servers now start lazily after discovery, and a long tool
  call that reports progress no longer times out.

### Fixed

- The "coop" and "coop (terminal)" shortcuts open the client's home repository
  (the one holding the remembered project file) instead of the user folder they
  start in. Pi keeps saved sessions per folder, so a shortcut launch listed the
  user folder's old sessions, not the project's recent ones. `coop` typed in a
  folder still opens that folder; with no project file remembered the shortcut
  stays in the user folder as before.
- A Fabric MCP call that names a router by its listed name (`fabric_core`,
  `fabric_onelake`, …) through `mcp` or `mcp__fabric` is now gated like the bare
  name (`core`, `onelake`): a write asks first, a delete always asks, and a write
  to a production workspace is blocked. Before, the adapter ran those calls while
  the guardrail did not recognise the router, so they went through unasked.
  Found in the VM check for the adapter 5.1 upgrade; adapter 3.3.0 behaves the same.
- The coop window shows coop's icon on the Windows taskbar however it starts.
  Started from the terminal install (`coop desktop`, or the "coop" shortcut that
  runs PowerShell) it ran as Electron's own `electron.exe`, so the taskbar showed
  Electron's icon and a pinned button opened bare Electron. Every window now
  carries coop's app id, its icon and a relaunch command that starts coop; the
  installed package uses the same id as its Start Menu shortcut.

## [0.34.2] — 2026-10-08

### Added

- One remembered project file per Windows user (one Windows user per client;
  Aaron, 2026-10-08). The first launch that finds a client's `.coop/project.yml`
  (from the repository or the folder above it) records it in
  `~/.coop/home-project.json`. Every later launch from any folder (the window
  shortcut, the picker, the terminal) uses it unless a repository opened
  directly has its own. A folder holding several repositories with project files
  no longer needs a guess once one is remembered. `coop project home` shows it;
  `coop project home <folder>` sets it. A remembered file that is gone leaves the
  Warehouse target blank, writes refused, with a warning saying what to run.

## [0.34.1] — 2026-10-07

### Fixed

- Coop opened in the folder above a client repository (the user folder holding
  `<user>\fabric`) now uses that repository's project file for the managed
  Warehouse target. Before, `coop`, `coop desktop` and `coop sync` from that
  folder wrote the global endpoint with blank targets into `mcp-adapter.json`,
  so the guardrails refused a dev write the project file allowed. The target
  follows the same lookup as the launch: the nearest `.coop/project.yml` above
  the folder, the client home repository beside it, or the one repository inside
  it. With several repositories inside that each hold one, nothing is guessed:
  the target stays blank and the launch (terminal and window) names them.
- A Warehouse write refused because coop cannot confirm its target as dev or test
  now says why (no project file for the folder, no default Warehouse in the
  project file, or an unlabelled workspace) and what to do. The rule is
  unchanged: an unconfirmed target is still treated as production.

## [0.34.0] — 2026-10-07

### Added

- The coop window installer now carries everything (master plan D1k; Aaron
  2026-10-06, "an installer that installs everything"): besides Node, Pi and
  coop, the package holds Git (MinGit 2.56.0), Python 3.13.16 with pipx, a wheel
  folder of every coop Python tool (coop-data-doc, the Fabric CLI, fabric-cicd,
  pyodbc), the Azure CLI 2.91.0 and the ODBC Driver 18.6.2.1 with its VC++
  runtime, each pinned by version and SHA-256 in the release manifest. The
  first launch installs nothing from the internet and needs no winget; it asks
  Windows for administrator permission once, for the ODBC driver. coop's pipx
  installs read the bundled wheels offline only for exact pins, so a pip you run
  yourself still reaches PyPI (`COOP_PIP_ONLINE=1` keeps the index for coop too).
- `scripts/bootstrap.ps1`, one command for Windows
  (`irm https://raw.githubusercontent.com/kabukisensei/coop-agent/main/scripts/bootstrap.ps1 | iex`):
  downloads the newest release's window installer, checks its SHA-256 against
  the release's `installer-acceptance.json`, installs it for the user and opens
  it (`COOP_BOOTSTRAP_NO_LAUNCH=1` installs only, `COOP_BOOTSTRAP_DRY_RUN=1`
  prints the steps). Only github.com is contacted. `docs/install-windows.md`
  opens with the one line.
- For a terminal clone, `coop install` offers to install a missing required
  prerequisite itself at a console with winget (or brew): the same commands its
  table prints, run visibly, and the install continues in the same window when
  every row passes (before, a `--prereqs auto` run always stopped for a new
  terminal). Enter accepts, `n` keeps the printed commands, a redirected stdin
  never asks, `--yes` answers without a console.

### Fixed

- **The phone picks up where it left off** (Aaron, 2026-10-07). Phones
  suspend a web page in the background, so the phone's live connection cannot
  stay open while you use another app. Now the phone closes it on purpose when
  you switch away and reopens it from the last update when you come back: what
  coop did meanwhile appears at once, with no "offline" flash and no reload.
  While you are away, a phone with **Notices** on gets "coop is waiting for
  you" when coop asks something or finishes; before, the window could think
  the suspended phone was still watching and send nothing.
- **The phone's status line shows only context and plan usage left**
  (Aaron, 2026-10-07): for example "38% context · 5h 62% left · 7d 80% left".
  MCP connections and other status lines move into the panel a tap opens, with
  the todos.
- The project file no longer says "Not shared yet" right after a share when
  the team works on a branch other than origin's default (Aaron, 2026-10-07).
  coop compared the file with origin/HEAD (often `main`) while sharing pushed
  the team's `dev`. It now reads the team's copy from the branch the file
  names (this repository's `default_branch`, else the project's) when origin
  has it, and the status line names that branch.
- File > Switch project, File > Open folder and Open in terminal open their
  window again on Windows. The hidden PowerShell that starts the console ran
  detached, so it had no console, exited without running its command, and the
  desk still said it had worked. A test keeps that spawn attached.
- Vibes no longer send people to the retired SQL and DAX review tools (Aaron,
  2026-10-07). The three tips that did now point at what replaced them: the
  standards self-check and `sql_impact`. A data-doc tip about review findings
  became one about `data_doc impact`, and a test keeps retired tool names out
  of every vibe set.
- Sharing the project file now stops and reports a rejected commit instead of
  pushing the previous commit and claiming success (#345). It checks that the
  committed contract matches the file requested, and retries an already
  committed file's refused push without creating another commit.
- Saved sessions are claimed atomically across desktop tabs and phone resumes
  (#344). Pending tab startup and worker shutdown retain ownership; overlapping
  requests raise the existing tab instead of starting a second writer. A session change
  that stops on a question holds only its own target, so other tabs keep working
  while it waits.

### Changed

- **Production write approvals tightened** (G1, 2026-10-07). A production
  write still needs a person's separate go-ahead, and now each one also asks a
  yes/no at the desk. Never for the whole session, never headless, never from
  the phone; every attempt is audited, allowed or refused, and a session can
  never give itself the go-ahead.
  A Warehouse write on a target coop cannot confirm as dev or test (the
  workspace-wide endpoint, or a contract whose `environment_names` are blank and
  whose `sql_targets` do not carry the endpoint's ids) is now treated the
  same way: before, it got the ordinary approval, which is how a production
  write could run. The managed endpoint now also reads its environment from the
  `sql_targets` entry with its ids, so a wizard-made contract stays dev. A
  Fabric, Modeling or shell write naming a workspace, server or id the project
  file labels prod counts as production even without the word "prod".
- **Reads never ask, production included** (Aaron, 2026-10-07: people compare
  prod with dev; only changes to production need a person's go-ahead). A plain
  SQL read (one `SELECT` or `WITH` statement, bounded or not) runs without asking
  on dev, test, production and unlabelled targets, as do catalog and impact
  lookups, Power BI DAX queries, Fabric read commands and metadata that names
  production. `fabric_sql_query` takes an optional `environment` (`dev`, `test`
  or `prod`) to read another `sql_targets` entry; it only ever runs one bounded
  `SELECT`. Reads coop cannot classify still ask, and the per-session read grant
  (`/coop-live-read`) is no longer needed.
- **Dev writes ask less** (Aaron, 2026-10-07). Any dev or test Warehouse write
  can be allowed for the session, batches and `MERGE` included; deletes (`DELETE`, `DROP`, `TRUNCATE`,
  a dropped column), procedures and permission changes still ask every time.
  Fabric writes from the shell (`fab deploy`, `az rest POST`) get the same
  allow-for-session option per command kind; a delete asks every time.
- **Pair the phone once** (Aaron, 2026-10-07). Phone access is now one switch
  for the whole coop window app, **Session > Phone > Allow phone access**.
  Pairing a phone turns it on and the window remembers it across restarts, so
  a desk new session, a session switch or a restart no longer turns it off.
  The phone's new **Switch session** menu item lists every tab open on its own
  client, in every coop window, and moves between them. Pairing the same phone
  again replaces its old row under Paired phones. Production approvals,
  session-wide options and the `!` shell stay at the desk.
- **The project file is found two levels down** (Aaron, 2026-10-06). Most
  teammates open coop in their user folder, and the client's repositories sit
  one folder further down (`devops\fabric`). Opened in a folder that is not a
  repository, coop now finds the one repository up to two levels down with a
  `.coop/project.yml`, as it did one level down. Hidden folders, `AppData`,
  `node_modules` and coop's own checkout are skipped, a repository is never
  searched inside, and with several it still names them and picks none.

### Fixed

- **Phone requests stay on the session they started on** (#342). Pending snapshots
  and controls are refused after session replacement, tab selection, access-off
  or device revocation. App-wide pairing still follows new same-client sessions
  on the next request.

- **Share with the team works in a repository that ignores `.coop`**
  (Aaron, 2026-10-06). Git refuses a plain add of an ignored path, so Share
  failed with a Git hint ("git config advice.addIgnoredFile false") instead of
  sharing. Share now adds `.coop/project.yml` alone with `--force` when the
  repository's `.gitignore` covers it, says so, and leaves the rest of `.coop`
  (backups, catalog) ignored.
- **The shared project file reads as shared on Windows** (C1, found on the
  client VM, 2026-10-06). Git for Windows checks `.coop/project.yml` out with
  CRLF while the team's copy keeps LF, so `coop project status`, the session
  start note and the window always said "differs from the team's copy (not
  shared yet)", even right after a share, and never offered "Get the team's
  version". The comparison now ignores line endings.
- **`coop init` and `/setup-project` opened in the folder that holds the
  client's repositories propose the client home repository** (C1, found on the
  client VM). They wrote the contract into that folder, which is in no
  repository; they now propose `<client>-coop` beside the repositories, as
  they do from inside one of them.
- **The launch line on a VM set up with the machine profile names what is
  missing** (P1, found on the client VM). With `coop onboard --machine`
  supplying the name, every launch still said "user.json or config missing";
  it now says only this Windows user's client settings are missing.
- **`/setup-docs` offers the docs check workflow only where it can run**
  (DR1, found on the client VM). Run from a source repository, the wizard
  saves `coop-data-doc.yml` there and builds into the home repository, so the
  offered `data-docs-check.yml` in the home repository failed with "No
  coop-data-doc.yml found". The offer now needs the config in that repository.
- **Lineage works from a repository the client home repository lists** (SQ8
  and DR1, found on the client VM). Opened in `sql\` beside `<client>-coop`,
  the edit gate, `data_doc lineage` and the session note missed the catalog
  snapshot, the built docs and `coop-data-doc.yml` in the home repository;
  they now find them there and run `coop-data-doc` in that folder.
- **`coop catalog` works from a repository the client home repository lists**
  (SQ9, found on the client VM). Run in `sql\` beside `<client>-coop` it failed
  with "project_unavailable"; it now reads the home repository's project file,
  as a session does, and runs on the Fabric Python that has pyodbc.
- **The catalog snapshot gets five minutes** (SQ9, found on the client VM). The
  first snapshot of a real warehouse (517 objects) timed out at the one-minute
  limit that suits one query.
- **`coop init --seed-docs` works under Windows PowerShell 5.1** (found on the
  client VM). The patch now reaches `coop-data-doc config-set` as a file
  without a byte order mark, instead of a pipe that could add one.
- **`coop sync` refreshes the Microsoft skills catalog again.** It said
  "python missing" with Python installed, since the step lost its Python lookup
  in #297. Found on the client VM.
- **A new client home repository ignores the project file's backup.** Its
  `.gitignore` lists `.coop/*.bak`, so the `project.yml.bak` that `/setup-project`
  keeps no longer shows as a file to commit.
- The Windows one-liner (`irm …/bootstrap.ps1 | iex`) no longer opens with a
  red "not recognized" error: `iex` received the file's UTF-8 BOM as a
  character, so line 1 stopped being a comment. `scripts/bootstrap.ps1` is now
  ASCII with no BOM, the one exception the BOM check allows (found in the D1k
  VM check, 2026-10-07).
- `coop install` on a Windows machine without winget no longer suggests
  `--prereqs auto`, which could only fail there: its stop line points at the
  coop window installer one-liner instead.
- **Installing the coop window over an older one, or over a terminal coop,
  works as a fresh install does** (Aaron, 2026-10-07: the one installer must
  work for people who already have coop). The window re-runs its setup once
  for each new version, so an upgrade gets the new tool pins and puts back the
  `coop` command and "coop (terminal)" shortcut an older uninstaller removed;
  this version's uninstaller keeps them on an upgrade. Over a terminal install,
  "coop" opens the window and the terminal's own `coop` and "coop (terminal)"
  stay pointed at the terminal install (the first launch used to repoint "coop
  (terminal)" at the window's copy). A new CI job installs the latest release
  and then this build over it, and over a terminal install, to check it.
- **The "coop" shortcut never fails silently** (Aaron, 2026-10-07). Clicked
  while coop is already open, it brings that window forward (it used to do
  nothing); clicked while the first launch is still setting up, it says so. A
  start that ends with no window shows a message instead of quietly closing. A
  new CI step double-clicks the installed shortcut and requires the picker, then
  the full first-launch setup and the coop window, to appear.

## [0.33.0] — 2026-10-06

### Added

- **Several sessions at once in the coop window: tabs** (Aaron, 2026-10-06).
  Each tab is its own session with its own coop process, so its approvals,
  guardrails, questions and phone access are its own, as each terminal runs its
  own coop. Ctrl+N or the strip's + opens a tab; New session, or a click on
  another saved session, while coop works opens it in a new tab instead of
  refusing ("Stop it (Esc) before starting a new session"). Ctrl+W closes a tab
  (the last closes the window), Ctrl+Tab and Ctrl+1 to Ctrl+9 move between
  them, and a tab shows a dot while coop works and a mark while it asks. A
  saved session is open in one tab at most: picking one another tab or window
  holds brings that tab forward. File > New window opens a second window on the
  same folder.
- **The window's Changes pane picks the repository** (Aaron, 2026-10-06). When
  the open folder holds several repositories (a `devops\fabric` style folder),
  a Repository picker lists the folder's own and each one directly inside it,
  the same one level down lookup as the project file, plus the other
  repositories the project file lists (`repositories.<name>.local_path`, for
  example `../fabric-dw` beside the open folder). Each tab keeps its
  choice; it starts on the folder's own repository, else the first one with
  changes, and "View in Changes" on a tool card opens the repository that
  holds that file. The terminal coop is unchanged.

### Changed

- Phone companion feedback (Aaron, 2026-10-06). Attach is a paperclip; button
  labels sit centred on one line ("Send now" no longer wraps). The phone shows a
  compaction as the window does: "compacting the conversation", then how far it
  shrank. The status line leads with context and usage (`38% context · 152k in,
  21k out · $1.84`), read after each turn, with MCP connection lines last.

- **The project file is found one folder down** (C1 follow-up; Aaron,
  2026-10-06). Opened in the folder that holds a client's repositories (a folder
  that is not itself a repository), coop now uses the project file of the one
  repository directly inside it that has a `.coop/project.yml`, says which on
  launch, and edits that file instead of offering to create a new one in a folder
  no teammate could get. When several repositories inside have one, coop picks
  none and names them so you open the one you mean.
- **A failed step no longer opens the window's activity line** (Aaron,
  2026-10-06). The line stays folded and shows a red cross; open it to see the
  failed step, whose card is already open. Ctrl+O still opens everything. The
  phone already worked this way.

### Fixed

- **The guardrails audit tells window tabs apart.** Each row now carries the
  coop process id, so two tabs (or terminals) on one folder no longer write
  decisions that look the same. Found in the tabs check on the client VM.
- Opened from the home folder, coop no longer takes its own install
  (`C:\Users\<you>\coop-agent`, which carries a sample `.coop/project.yml`) for
  the team project: the one-level-down and sibling lookups, and the project
  wizard's list of repositories, skip any coop-agent checkout.
- "Azure token check failed ... (not an auth error)" now names az's own
  reason (its `ERROR:` line, or that az could not start), at launch and in
  `coop doctor`. A tenant id that does not exist (AADSTS90002) is said in
  plain words, with `coop onboard --config-only` as the fix.
- **A long conversation no longer stops on "native turn auth context
  mismatch: scopes"** (Aaron, 2026-10-06). Pi keeps reusing its cached OpenAI
  Codex connection after it refreshes your ChatGPT sign-in, and the Codex server
  can then reject the next turn; Pi treated that as final, so the session needed
  a restart. coop now drops the session's Codex connections when the sign-in
  token changes, as the official Codex client does, and if a turn still hits the
  error it resets them and lets Pi's auto-retry send it again. Window and
  terminal alike; other providers and errors are unchanged.

- **The coop window shows the vibe for the whole working turn** (Aaron,
  2026-10-06). The vibe sat in the conversation only until coop's first thought
  or step appeared, so during real work it vanished after a moment. It now sits
  on a working line just above the message box, with a spinner, from the start
  of the turn to the end, the same place the terminal keeps its working line,
  and a fresh one comes with each turn as the terminal's does. Each tab shows its
  own.

- The window's session list shows a session's name. It read only the first
  256 KB of each session file, so a name set after a few turns (auto-naming,
  `/name`, `/rename`) was missed in any session with large tool output, and the
  prompt count stopped early. It now reads the whole file, picking up from where
  it stopped when the file grows, and refreshes the list the moment a session is
  named.
- **Several coops at once keep their own Warehouse target.** The managed MCP
  config was one shared file that every launch retargeted to its folder, so a
  coop already running on another project read the newer target at its next
  `/new`, and its guardrails read the wrong Warehouse environment (a production
  target could look like dev). Each launch now also writes its folder's own copy
  (`<agent dir>\mcp\<key>.json`) and runs on it: Pi gets `--mcp-config`, and
  the guardrails, `fabric_sql_query` and the launch token read
  `COOP_MCP_CONFIG`. The shared `mcp-adapter.json` still follows the last launch
  for `coop doctor` and `coop sync`.

## [0.32.0] — 2026-10-06

### Added

- **The phone companion's contract** (MC1, master plan section 12.4; Aaron,
  2026-10-06). `desktop/COMPANION.md` specifies how a phone will see and steer
  the same live session an open coop window runs: two locks (a sign-in-protected
  private connection to a loopback-only server, and coop's own device grant,
  paired at the desk and bound to one Windows user, one client and one session),
  seven routes (read, chat, stop, answer, pair, events, sign out), first answer
  wins against the exact action, and production or session-wide approvals stay
  on the desktop. The checkable rules are `desktop/lib/companion-protocol.mjs`
  with gate-lane fixtures.
- **Phone parity, part 6** (MC11). *Notices* in the phone's menu: when coop
  asks a question or finishes while the phone's page is closed, the phone shows
  "coop is waiting for you". The push is empty, so Apple's or Google's push
  service never sees what coop said; one a minute at most. On an iPhone, add
  coop to the Home Screen first.
- **Phone parity, part 5** (MC10). The phone's text box has *Attach*: pick
  photos or files, or take a photo, and they go with the next message as the
  window sends attachments. Photos are made JPEG at most 2048 pixels on the
  long side, so a camera photo fits. Each file is saved in the window's own
  data folder on the VM, never in the project. Typing `@` lists the folder's
  files to mention.
- **Phone parity, part 4** (MC9). The phone's menu adds *Sessions*: start a
  new session, open one of the folder's saved sessions, fork from an earlier
  prompt, clone, export the session as HTML beside its file on the VM, see
  the session tree and fork from any prompt in it, or restart coop. A
  session the phone starts or opens keeps the phone's access; one changed at
  the desk still turns it off. The window reloads and says what the phone did.
  The phone sends ids only, never a path.
- **Phone parity, part 3** (MC8). The phone shows the status line, the
  extension widgets and the todo panel above the text box, as the window does,
  and a tap folds them. Tapping a tool line opens its arguments and output, and
  an answer's *Thinking* link opens its thinking; both are fetched only on tap
  and kept in the window's memory only. The menu's *Find* searches the
  conversation and lists your prompts to jump to or reuse.
- **Phone parity, part 2** (MC7). The phone's menu adds *Model*, *Thinking*,
  *Compact*, *Name this session* and *Session details*, each a sheet that opens
  from the bottom of the screen, and every finished answer has *Copy*. The phone
  can only pick a model coop lists, compacts only while coop is idle, and the
  details carry no file paths. Typing `/model`, `/thinking`, `/compact`,
  `/name`, `/session` or `/copy` on the phone points to the menu.
- **Phone parity, part 1** (MC6; Aaron asked for terminal parity, 2026-10-06).
  `desktop/PARITY.md` lists every terminal capability with its phone status.
  The phone now sends coop's `/` commands, prompt templates and skills (typing
  `/` lists them, from Pi's own list), and while coop works it offers *Send now*
  (steer) and *Queue*, shows the queued messages and brings them back with *Edit
  queued*. Pi's built-in commands, terminal-only screens and `!` shell lines
  stay off the phone, refused with the reason.
- **The coop website's look and menu on the phone** (MC5; Aaron, 2026-10-06).
  The phone has four themes, Modern and Retro, each dark or light, with Modern
  the default. Retro is the coop website's look: its colours with raised and
  sunken bevels, title-bar gradients and Silkscreen pixel headings. Every option
  sits in a side menu like the website's, opened from the top right, with large
  rows and the Style and Mode switches at the bottom. The font ships with the
  page (`desktop/companion/fonts/`, SIL Open Font License 1.1), so nothing loads
  from outside the VM. The window's own themes are unchanged.
- **coop on your phone** (MC2 and MC3, master plan section 12.4). The window
  gets *Session > Phone*: *Pair a phone* shows a one-time code, *Allow phone
  for this session* lets the paired phone see and steer this window's live
  session, and *Paired phones* removes a phone at once. The phone page
  (installable to the home screen) shows the conversation, coop's status and
  its questions in the four themes; it sends chat, stop and answers, and a
  question answered on either screen closes on both. The window's server
  listens on `127.0.0.1:47821` only and Tailscale's `serve` carries the phone
  to it inside the tailnet; setup is in `desktop/COMPANION.md`. Production and
  "for this session" approvals stay on the desktop. Off until you allow it;
  the terminal is unchanged.

### Changed

- `coop-data-doc` pin 1.3.1 -> 1.3.4 (`config/release-manifest.json`):
  `coop-data-doc lineage` now names the Power BI tables that load an object
  (`loaded_by`), and answers for a view the docs do not hold when a model loads
  it (coop-data-doc #69), so the "Loaded by" lines coop renders now appear.
  1.3.2 and 1.3.3 were published without that change and are skipped.
  `coop sync` installs 1.3.4; `coop doctor` reports an older copy as stale.

### Fixed

- Phone companion fixes from the VM check (MC4). Starting a new session at the
  desk while a phone was connected no longer shows a "write after end" error box
  in the window. Tapping a tool line on the phone no longer answers "id is
  malformed" for models whose tool ids contain a `|`. The window opens no larger
  than the screen it opens on. With no window allowing the phone, the phone
  now says "Phone access is off" instead of "Different Windows user". In the Retro looks, tapping a text
  field on an iPhone no longer zooms the phone page wider than the screen.
- The phone's Home Screen icon is now the coop tile from the desktop shortcut
  and the website (lime C on navy). On an iPhone, remove the old icon and add
  coop to the Home Screen again to see it.

## [0.31.0] — 2026-10-05

### Added

- **The icon is the front door** (D1m, master plan section 12.3; Aaron,
  2026-10-05). One **coop** icon on the Desktop and in the Start Menu opens the
  window (once the window runtime is installed, or from the window package,
  whose shortcut is now plain "coop"); **coop (terminal)** opens the terminal
  for daily terminal work, and `coop` in any terminal is unchanged. Started from
  the icon with no folder, the window shows a project picker instead of the OS
  folder dialog: the folders opened before, newest first, each with the client
  its `.coop/project.yml` names (found above the folder or in the client home
  repository beside it), the Git branch and "Not shared yet" or "The team has a
  newer file" when the project file is out of step, a Browse button, and "Open
  this one next time", which makes the icon open straight on that project; a
  folder with no project file is listed as such (`/setup-project` creates one).
  The window title and header name the client and the folder, and File > Switch
  project opens the same picker for another window. `coop desktop` from a
  terminal keeps opening the current folder.
- **The shared project file** (C1, master plan section 12.3; Joel, Eric and
  Aaron in the 2026-10-05 demo; the design Aaron approved the same evening,
  `demo/c1-shared-contract-design.md`). Every client has one `.coop/project.yml`,
  committed in a repository the whole team clones, and nobody needs Git to use
  it. Where it lives: a client with one repository keeps it at that repository's
  root; a client with several repositories side by side gets a small **client
  home repository** `<client>-coop` beside them (the project file, and later the
  lineage docs, the catalog snapshot and the client's prompts and skills); the
  folder between the repositories is never used. How coop finds it: the nearest
  contract above the folder coop opens in, else the sibling `*-coop` repository
  whose contract lists this repository, in every reader (`lib/standards.mjs`,
  the guardrails, `lib/common.ps1`, the Python SQL target readers); the launcher
  hands a sibling hit to the extensions as `COOP_PROJECT_YML`. **Get the team's
  project file:** when origin has the file and this checkout does not,
  `/setup-project`, the window's Project pane and `/project-get` offer it before
  any create (a fast-forward pull when nothing else would move, else only that
  file with a backup). **Share with the team:** after a save, `/setup-project`,
  the pane's button, `/project-share` and `coop project share` ask once and then
  commit only `.coop/project.yml` (message `coop: project file updated by
  <name>`) and push the current branch, nothing else staged; from another branch
  they ask again first. It is the one Git write coop performs on its own, always
  after a yes, logged in the guardrails audit as kind `project-share`. **Kept
  current:** every session start compares the local file with origin's (one
  fetch, at most every ten minutes) and says one line when the team's copy is
  newer, when this copy carries unshared edits, or when the team has a file this
  checkout lacks (`COOP_PROJECT_SYNC=0` silences it); nothing is applied
  silently, and the guardrails keep the snapshot they started with until `/new`.
  `/setup-project`, the pane and `coop init` propose the home repository after the
  client's name, create it (`git init`, README from `templates/client-home/`) with
  every sibling repository listed as `../<name>`, and never write a second copy
  below an existing contract. `coop project status|get|share` is the shell form.
- **Production is never modified from a session** (G1, master plan section 12.3;
  asked for in the 2026-10-05 demo). Production writes are a hard block in
  `coop-guardrails`, the same class as a source commit: a Warehouse SQL
  `CREATE`/`ALTER`/`INSERT`/`UPDATE`/`DELETE`/`DROP`/`MERGE`/`EXEC` whose target
  the trusted contract or managed server resolves to `production`, a Power BI
  Modeling edit after a production connection, a Fabric or proxied MCP mutation
  naming prod, and a shell Fabric write (`az rest`, `fab`) naming production get
  no prompt and no session grant; the model is told to work on dev and leave the
  change to the pipeline or a human. Production reads still ask with a scope.
  The environment comes from trusted configuration, so a dev target with a
  `prod_staging` schema is not blocked. `/coop-approvals status` says so, the
  session-approval option reads "deletes still ask; production is blocked", and
  every block is audited as `production write`.
- A human-only, time-limited way to allow a production change when one really
  must happen; under it the same writes fall back to a per-call production
  prompt, audited with the grant id.

- **The lineage docs live with the project file** (DR1, master plan section
  12.3, demo of 2026-10-05; reshaped onto the approved C1 design). The docs
  coop-data-doc builds belong beside the committed `.coop/project.yml`: in the
  client home repository `<client>-coop` when the client has several
  repositories (one private repository per client, cloned beside the others),
  else in the client's one repository. `/setup-docs` run from any of the client's
  repositories proposes that `data-docs` folder as the output, so the build never
  lands in a source tree; after a setup whose output is in that repository and it
  has no CI yet, coop offers its `data-docs-check.yml` workflow
  (`templates/client-home/`), which runs `coop-data-doc check` on every push. coop
  writes the file; a human commits it with the docs.
- `NOTICE.md`, the third-party notices and license review master plan row L1
  asked for (section 12.3; Aaron raised it in the 2026-10-05 demo): every pin in
  `config/release-manifest.json` and `config/microsoft-skills.json` with its
  copyright line, license, how coop distributes it (installed, launched,
  redistributed in the window installer, copied, prerequisite) and the terms
  coop honors. It names the Power BI Authoring MCP EULA that `--accept-eula`
  accepts, who accepted it for Cooptimize and when, and the Microsoft telemetry
  both MCP servers may send. It ships in the window package's repository
  snapshot, so Pi's MIT notice (absent from the 0.87.1 npm tarball) travels with
  the redistributed copy. The review's four findings were decided by Aaron the
  same day and the file records them: the installer keeps bundling the Power BI
  Authoring MCP server under the package's MIT file (#304), coop does not show
  the EULA per user (#305), and the installer license-file check and the skills
  catalog LICENSE copies are parked (#306, #307).

- A machine-level profile for the team's VMs (master plan P1, demo of
  2026-10-05): every client is its own Windows user there and one person owns the
  machine, so `coop onboard --machine` writes the person's name and communication
  preference once per machine to `%ProgramData%\coop\user.json` (`/etc/coop` off
  Windows; `COOP_MACHINE_DIR` for tests and sandboxes; one elevated terminal,
  once). coop-profile, the vibes, the window's set-up card and `/setup-project`'s
  name question read it when the per-user `~/.coop/user.json` is missing, and the
  per-user file wins field by field when both exist. `coop profile` and
  `coop doctor` name the file that supplied the name. The machine file carries
  only the name and the communication preference, never a client, tenant,
  workspace, contract, memory or session: everything client-shaped stays in the
  client's Windows user, and nothing in coop reads another user's profile.
- The project contract declares what coop used to assume about a client's layout
  (master plan C2, from the 2026-10-05 demo: "I don't want the tool to assume
  anything"). `power_bi.table_mapping` states how a semantic-model table maps to
  the SQL object it loads: `rule: same_name` (a table is named like its view, the
  rule the "Loaded by" lineage uses) or `rule: prefix` (table `<name>` loads
  `default_schema.<view_prefix><name>`), plus hand-edited `overrides` (model table
  to `schema.object`) that win over the rule. `fabric.layout` names the Fabric
  item kinds that hold the SQL (`warehouse`, `lakehouse`, `sql_database`, `mixed`).
  `/setup-project`, the window's Project form and `coop init` write both blocks
  (the layout proposed from the default SQL endpoint type and the dev `sql_targets`
  kind; a new contract also seeds `warehouse_names` / `lakehouse_names` from the
  default endpoint item). `data_doc lineage` checks the mapping on every SQL object
  and says "Declared mapping does not match" (with the table the rule expected, or
  the table that loads it outside the rule) instead of leaving an empty "Loaded by"
  to read as no dependents; `sql_impact` adds the same expectation to an empty
  downstream list. A contract without the block declares nothing and is checked
  against nothing.
- **Personal, client and shipped prompts and skills** (master plan PR1, section
  12.3). coop loads three tiers at launch, shipped first, then the client's
  `.coop/prompts/` and `.coop/skills/` beside the committed contract, then your
  `~/.coop/prompts/` and `~/.coop/skills/`; a name clash resolves in that order
  (a shadowed skill is skipped with a warning, Pi keeps the first `/prompt`).
  `coop doctor` gains a "Prompts and skills" section listing each tier and every
  shadowed name; `coop new-skill` and `coop new-prompt` take `--client` or
  `--personal`; `docs/extending.md` section 8 documents the layout.
- **Committed dev catalog snapshot** (master plan SQ9, section 12.3; Joel's
  schema file and read-only definitions export as one feature). `coop catalog
  snapshot`, or the new `catalog_snapshot` tool (`command="snapshot"`), reads the
  contract's default dev/test target read-only over the `sql_impact` connection
  path and writes one file per table (a `CREATE TABLE` from its columns), view,
  procedure and function, plus `manifest.json` and a README, under `catalog.path`,
  else the `data_docs` repository's `catalog/<env>`, else `.coop/catalog/<env>`
  beside the contract; the user commits the folder. No row data, credential or
  server name is written, production is refused, and a folder that is not a
  snapshot is never overwritten. The session-start note tells coop to read an
  object's file before writing SQL, to offer a refresh when the snapshot is older
  than `catalog.max_age_days` (default 7), or to offer the first snapshot;
  `catalog_snapshot` `status` and `coop catalog status` report the same;
  `coop doctor` shows it in the project-contract section; `coop init --seed-docs`
  uses the folder as coop-data-doc's SQL source when the contract has no SQL
  repository; the guardrails treat `snapshot` like `sql_impact` (dev/test runs,
  anything else asks) and `status` as a folder read.
- **Session lineage context** (master plan row SQ8, demo feedback 2026-10-05):
  coop holds the downstream of every SQL object it is about to change and never
  re-runs a lookup it already holds. Before an `edit` or `write` of a `.sql` file,
  `coop-tools` names the object (its `CREATE` statement, else the snapshot layout,
  else `dbo.<stem>`) and fills the context from the committed catalog snapshot
  (SQ9: the object's columns and every definition that names it, with the columns
  each one mentions) and, when built docs exist, `coop-data-doc lineage` (the
  docs' downstream and the Power BI tables that load it); `sql_impact` and
  `data_doc lineage` results land in the same context. The guardrails stop a SQL
  edit whose object no source holds while a live target could still answer (or
  whose snapshot answer is older than `catalog.max_age_days`), naming `sql_impact`
  for the object; a script that defines no object is never gated. The edit's
  result ends with one line naming each downstream object, the columns it uses
  and the follow-on rule; `/impact [schema.name]` prints the detail without a
  model turn (`/explain impact` points there). `sql_impact` now also reports,
  per dependent, which of the object's columns it reads
  (`sys.dm_sql_referenced_entities` with `referenced_minor_name`, one bound query
  per dependent, the first 50). The store is one JSON file per Pi process under
  the agent dir, cleared at every session start and shutdown. No new tool: the
  context budget is unchanged (`lib/lineage-context.mjs`,
  `tests/lineage-context.test.mjs`, `tests/lineage-context-runtime.test.mjs`).

- `@juicesharp/rpiv-todo` **2.12.0** joins the pinned extensions (Aaron, 2026-10-03,
  from the pi.dev package review): a `todo` tool and a live task panel above the
  prompt, so a multi-step session shows what coop is doing, what is done and what
  is queued; `/todos` prints the list. The list is rebuilt from the session's
  own `todo` tool results (nothing on disk), so it survives `/reload`, compaction
  and resume. The extension draws the panel as a TUI component, which Pi's RPC
  mode drops, so the coop window draws the same panel itself from those tool
  results (`desktop/renderer/todos.mjs`: on load from `get_messages`, then from
  every `todo` result, with the overlay's glyphs, row budget and the rule that
  completed rows leave at the next turn). Same author, monorepo and
  `rpiv-config` dependency as the pinned `rpiv-ask-user-question`, so the
  extension tree gains no new dependency family (`config/extensions-lock.json`
  regenerated). The tool adds one schema and eight guideline bullets to the
  model's tool list, roughly 700 tokens by the `ceil(chars/4)` estimate; the
  injected prompt files are unchanged.
- The todo panel's collapse key is **Alt+T** in both the terminal and the window.
  The extension's default, Ctrl+Shift+T, is Pi's own tree key, and Pi runs
  extension shortcuts first, so `coop sync` seeds `~/.config/rpiv-todo/config.json`
  with `collapseKey: "alt+t"` once (`Set-CoopTodoConfig` in `lib/common.ps1`; a
  file the user already has is never rewritten). The window binds the same Alt+T
  to collapse every widget above the prompt to its first line and a count
  (`desktop/renderer/widgets.mjs`), and lists it under `/hotkeys`. The desktop
  RPC fixture is re-recorded with the extension loaded and now carries one
  `todo` create and one update, so the window tests build the panel from them.

### Changed

- `data_doc lineage` names the Power BI tables that load an object even when the
  SQL side is not in the docs. coop-data-doc's `lineage` (1.3.2+) carries
  `loaded_by`: the semantic model tables whose partition names the object, with
  the source string and whether the graph holds the resolved link. The tool text
  renders it as a "Loaded by" list; a view the docs do not hold at all but a model
  loads is reported as "not a documented object, but N Power BI table(s) load it by
  name" instead of "lineage failed", so `sql_impact` (live SQL dependents) and
  `data_doc lineage` (the Power BI dependents) together cover a view edit without
  documenting the SQL repository (Aaron, 2026-10-05). Older coop-data-doc releases
  answer without the field and the text is unchanged.

## [0.30.4] — 2026-10-05

### Added

- coop window: the Standards pane lists the team knowledge repositories next to
  the standards domains, one chip each: **Incremental BI** (the
  `cooptimize/incremental-bi` approved patterns) and **Team knowledge** (the
  TeamAI team share, `cooptimize/coop-team-knowledge`). A chip opens the clone's
  Markdown notes one at a time (pick one from the list, search it like an
  article); a repository that is not cloned here shows how to get it (`coop
  onboard`, then `coop sync`). The pane reads the same clones the terminal's
  team-knowledge skill searches and the same `/standards-status` sources; the
  clone's location never leaves the main process.
- The team knowledge source in `/standards-status` and `coop doctor` now falls
  back to the TeamAI trial's isolated clone (recorded at `coop teamai init`)
  when `knowledge.repos` does not list `coop-team-knowledge`, so the team share
  counts as available wherever the trial is initialised.

### Changed

- coop window: the native title bar and the File/Edit/View menu bar follow the
  chosen theme (dark for the dark themes, light for the light ones, the OS
  setting for "auto") instead of always taking the OS colours (asked
  2026-10-05 after v0.30.3).
- coop window: the Changes pane's unified diff wraps long lines instead of
  running past the pane's right edge; side by side already wrapped per cell
  (asked 2026-10-05).

## [0.30.3] — 2026-10-05

### Fixed

- The managed Warehouse MCP entry in the shared `mcp-adapter.json` carries one
  project's target: the contract above the folder it was generated in. Only
  `coop sync` wrote it, so a `coop update` or the window's first launch run from
  the home folder (seen 2026-10-05, right after 0.30.2) left the project folder
  on the global endpoint: `fabric_sql_query unavailable: target_mismatch`, doctor
  `target_invalid`, and no `fabric-sqlendpoint.execute_query` tool. Every launch
  (terminal and window) now rewrites the entry for the folder it starts in
  (`Update-CoopManagedMcpConfig`, the same ownership-aware generator sync runs),
  so the last launch wins, not the last sync. Fail-soft: a launch that cannot
  refresh it warns and starts anyway.
- coop window: with a long session list the sidebar grew past the window (a
  grid item's minimum height is its content), so the composer sat below the
  fold ("no way to type"), and focusing it after New session scrolled the whole
  document: the top bar and the session list's head went off the top and the
  conversation no longer scrolled (seen 2026-10-05). The sidebar now keeps to
  the window's height (its session list scrolls) and the document can never
  scroll (`overflow: clip`).
- coop window: Chromium's own log lines (the GPU driver "GetGpuDriverOverlayInfo"
  error some Windows drivers print) no longer land in the terminal that ran
  `coop desktop`; only fatal ones remain.

## [0.30.2] — 2026-10-05

### Fixed

- The isolated extension tree (`<profile dir>\agent\npm`) has one writer at a
  time. The coop window's first launch seeds that tree from the package and
  `coop sync`, `coop install` and `coop update` rewrite it; two of them at once
  (seen 2026-10-05: the window's first launch during a `coop sync`) left a
  half-written tree and Pi stopped with "Failed to load extension ... Cannot
  find module" for pi-mcp-adapter and pi-hermes-memory. `Sync-CoopExtensionFleet`
  now holds a named mutex per agent dir while it writes, a second writer waits
  for the first (up to 15 minutes, then says so), and every launch waits the
  same way before Pi loads the tree. Recovery for a tree already broken: close
  coop, delete `node_modules` and `package-lock.json` under `agent\npm`, run
  `coop sync` (docs/troubleshooting.md).

- The Fabric Warehouse token helper no longer reports "Azure CLI is not
  installed or not on PATH" when coop (terminal or window) starts from the home
  folder. The helper refuses a node or az that sits inside the working folder
  (a planted binary in a work repo); started from `C:\Users\<name>`, the whole
  profile counted as "inside", so the window's bundled Node and any per-user
  install were refused (seen 2026-10-05). A working folder that contains the
  home (the home itself, the users folder, a drive root) is not a work repo and
  keeps them; `lib/warehouse_mcp.py` and `lib/fabric_request_headers.mjs`.
- The terminal install and the coop window package share one
  `mcp-adapter.json`, and each `coop sync` writes its own
  `fabric_request_headers.mjs` path into the managed Warehouse entry; the other
  install then called the configuration invalid ("managed configuration is
  invalid; run coop sync") and the two took turns breaking the Warehouse MCP.
  `sqlendpoint_config_status` now accepts the other install's helper when it
  is byte-identical to its own (the same release); a different file is still
  refused.
- `release.yml` publishes the coop window installer only after the same
  acceptance the PR job runs has passed on the exact bytes it publishes
  (#277): the tag's `installer` job now runs `desktop/scripts/verify-installer.mjs`
  (silent install, `coop.exe --doctor`, silent uninstall, profile untouched) on
  its disposable runner, keeps the report (installer SHA-256, package version,
  every step) as an artifact on success and failure, and the `release` job
  refuses to publish unless `desktop/scripts/check-installer-report.mjs` finds
  the report ok and its SHA-256 equal to the downloaded executable's. The report
  is attached to the GitHub Release beside the installer. A failed acceptance
  fails the tag run before anything is published.

## [0.30.1] — 2026-10-05

### Added

- One install for the coop window (master plan D1d; Aaron 2026-10-03). The
  window package now carries coop itself: `resources\runtime` holds the
  pinned Node (the nodejs.org win-x64 zip, version and SHA-256 in the
  manifest's new `desktop.node`), an npm prefix with the pinned Pi and the
  Power BI tools, and the extension tree installed from
  `config/extensions-lock.json`; `resources\coop` is a snapshot of this
  repository (skills, prompts, extensions, guardrails, standards bundle,
  scripts). A teammate downloads the one installer and nothing else is
  installed for Node, Pi or the extensions: `lib/common.ps1` run from the
  snapshot finds the runtime beside it and puts the bundled Node and Pi first
  on PATH (`Initialize-CoopBundledRuntime`), the package's `coop desktop`
  opens its own exe, and the first launch on a profile without this release's
  lock runs `coop install` in the console first (the prerequisite checklist
  with its `winget` lines, with Node shown as bundled; the pipx tools; the
  sync; the Azure and model sign-ins). `coop sync` seeds the agent dir's tree
  from the bundle (`Restore-CoopBundledExtensions`) and declares the
  extensions in `settings.json` as `pi install` would (`lib/pi_settings.py
  ensure-packages`), so no npm runs on the machine; `coop doctor` reports the
  package in place of the "not a git checkout" warning; `coop update` points
  at the release page for a newer package; `coop uninstall` leaves the
  package's Pi and tools to Add or remove programs. The `installer (Windows)`
  CI job checks the bundled Node, Pi, tools and tree at their pins and runs
  the snapshot's `coop version` on the bundled Pi
  (`desktop/scripts/build-installer.mjs`, `desktop/scripts/verify-installer.mjs`,
  `desktop/lib/bootstrap.mjs`; master plan revision 3.19). From the VM check
  of the first package: the bundled Node ships without the zip's `npm.ps1`
  and `npx.ps1` (PowerShell picked them over `npm.cmd` and they answered
  `npm prefix -g` with "Unknown command", so the first launch skipped its
  tool steps); the bundled npm trees are pruned of type declarations,
  `dist-types` folders and source maps (about half the files, and every
  path over Windows' 260-character limit, which the uninstaller could not
  remove); and uninstalling the window also removes the `coop` link and
  "coop" shortcuts its first launch wrote, leaving a terminal install's own
  (`scripts/window-uninstall.ps1` via `desktop/installer/resources/installer.nsh`).
  The CI job now checks all three.

### Changed

- **New shortcut icon** — `themes/coop.ico` is now a pixel-art tile: the logo's lime
  C and red dot on a navy square, drawn on a 16 px grid so it stays readable at
  taskbar size (the spy fedora blurred into a blob at 16 and 32 px). Classic BMP
  frames at 16, 24, 32, 48, 64 and 128 px plus a 256 px PNG frame. It is picked up
  by the Desktop and Start Menu shortcuts, the coop window and the installer; run
  `coop install` (or reinstall the window) to refresh existing shortcuts.

### Fixed

- The installed coop window (D1c) opens its first launch like the terminal
  does: the Start menu once, and the welcome with the set-up card. Two causes
  from the v0.30.0 acceptance on the client VM: the package starts `coop desktop`
  with no console input, so the launch never counted as interactive and
  `COOP_FIRST_RUN` was never set (`coop desktop` now treats every launch as
  interactive, since a person is about to see the window; the onboarding line
  goes out as the warning the set-up card reads); and the MCP adapter's long
  connection report at start (the Warehouse endpoint answering 401 without an
  Azure token) landed in the conversation as a report, which the renderer took
  for conversation content and dropped the whole welcome, including the set-up
  card, the example prompts and the first-run menu. Notices no longer count as
  content, and before the conversation starts a notice that names a sign-in
  joins the set-up card as the `az login` item with the raw text as its detail
  (`desktop/renderer/welcome.mjs`, `desktop/renderer/app.mjs`,
  `Set-CoopFirstRunLaunch -Window`).
- Follow-ups from the SQ live acceptance on the client's dev Warehouse
  (2026-10-03):
  - The guardrails audit log records an approved Warehouse SQL write as
    `Warehouse SQL write`, not `live read` (the scope word was already
    `ddl-dml-destructive`).
  - `coop onboard --platform <fabric|azure_sql|both>` on an onboarded machine now
    switches the client platform without re-asking the integration questions
    (the hint `coop doctor` and `coop install` print); a fresh machine still runs
    onboarding with that answer.
  - Fabric endpoint discovery for `fabric_sql_query` and `sql_impact` retries one
    transient REST failure; sign-in and target errors are not retried.
  - `tests/guardrails.test.mjs` counts the Power BI bridge's status read when the
    real `powerbi-desktop` shim is on PATH (the guard then calls it through node).
- `fabric-apps` skill: the scaffold step now gives the command that works from
  PowerShell (`npx --yes @microsoft/create-rayfin@latest <app> --project-name <app>
  --template todoapp`); the former `npm create ... -- --template` form lost the `--`
  and the sample template is `todoapp`, not `todo` (found in the FA1 live check on
  the client VM, 2026-10-04).

## [0.30.0] — 2026-10-03

### Added

- The coop window's first minutes (desktop UX review, Aaron 2026-10-03, six
  items). **Set-up card**: a fresh machine's launch notices (no model sign-in,
  `coop onboard`, `az login`) are one card on the empty screen and one banner
  line once the conversation has content, each item with its command and an
  Open in terminal button, instead of a warning toast per notice
  (`desktop/renderer/welcome.mjs`). **First-run Start menu**: the first launch on
  a profile (`COOP_FIRST_RUN`, as the terminal) opens `/start` once in the
  window too. **Approval cards**: a guardrails confirm shows the command or SQL
  as a code block, the question last, the Yes button labelled with its verb
  ("Run it", "Allow") and No as the default with the focus; the extension's
  decision and the answer it receives are unchanged
  (`desktop/renderer/dialogs.mjs`). **Question cards**: an `ask_user_question`
  (its RPC form numbers the options) shows each option's label and description
  on two lines with the header as the title, and a multi-select shows checkboxes
  plus a free-text field; the values sent back are the strings the extension
  offered. **Example prompts**: three chips on the empty screen, each a Start
  menu task in one sentence, fill the prompt. **Background notifications**: a
  Windows notification and a taskbar flash when a turn ends or coop asks a
  question while the window is not focused (Settings > Notify in the
  background; `desktop/lib/menu.mjs`). **Menu bar**: File, Edit, View, Session
  and Help, every entry one of the window's existing actions, with Theme as
  radios and View > Menu bar to hide it (Alt shows it again). Polish from the
  same review: the composer hint no longer repeats the placeholder, the `/` list
  shows a source only for extension, prompt and skill commands, the Auto-retry
  setting reflects what the window last set, and the Open folder toast says
  what the console is for. `desktop/PARITY.md` has the new rows; master plan
  revision 3.18 records the statuses and the follow-up rows D1h–D1j.

### Fixed

- Guardrails: `git add <source> && git commit` (and `;`, newline, `git stage`,
  `git rm`, `git mv`, `add -A`, `add .`, `add -u` forms) no longer passes the
  never-commit-source gate on an empty or docs-only index. The gate now folds in
  what the earlier staging segments of the same command put into the index, and
  refuses a commit whose future index it cannot read (interactive and
  `--pathspec-from-file` staging). Compound docs-only staging and commits still
  work ([#282](https://github.com/kabukisensei/coop-agent/issues/282)).
- Guardrails: a Warehouse write on a managed **production** target no longer
  offers "Allow edits for this session" when its SQL happens not to contain the
  word "prod". The session option now depends on the environment coop's own
  managed-server config gives the Warehouse (dev or test only); production and
  unresolved targets ask for every write, and the prompt says PRODUCTION
  ([#283](https://github.com/kabukisensei/coop-agent/issues/283)).
- Native SQL (`fabric_sql_query`, `sql_impact`) runs against the project contract
  the session started with. The extension notes `.coop/project.yml` at session
  start and compares it on every call; a contract edited mid-session (by hand or
  `/setup-project`) gets `contract_changed` and connects nowhere until `/new` or a
  restart, so the executor can never reach a target the guardrails' trusted
  snapshot did not authorize
  ([#284](https://github.com/kabukisensei/coop-agent/issues/284)).
- `sql_impact` no longer presents an empty dependents list as "no dependents": a
  successful `downstream` section carries its `coverage` (this database only,
  dependents whose definitions the principal can read) and the tool text says
  "none visible" with the reasons a dependent would be missing
  ([#285](https://github.com/kabukisensei/coop-agent/issues/285)).
- `coop update` re-reads the fleet plan after the checkout moves to the new
  release, so one run converges Pi, the pipx tools and the npm tools to that
  release's pins instead of leaving them one release behind when only the
  manifest and the extension lock changed
  ([#280](https://github.com/kabukisensei/coop-agent/issues/280)).
- The coop window restarts Pi once per request: two overlapping Restart
  requests (the palette reopened during the shutdown) used to each start a
  replacement Pi, with the first running on unseen until the app quit. The main
  process now coalesces them and starts nothing for a window closed meanwhile
  (`desktop/lib/restart.mjs`,
  [#286](https://github.com/kabukisensei/coop-agent/issues/286)).
- The coop window keeps a refused draft whole: when Pi does not take a message,
  the text and every attachment chip come back (ahead of anything attached
  meanwhile, nothing doubled), and the image limits the RPC boundary enforces
  (five images, 4 MB each, 8 MB together) are checked before the draft is
  cleared, with a message that says which image to remove
  (`desktop/renderer/draft.mjs`,
  [#281](https://github.com/kabukisensei/coop-agent/issues/281)).
- Master plan register and `AGENTS.md` reconciled with the shipped tags: rows
  U1, N1, ST1, 11a, 15 and FA1 name the PR and the first tag that shipped them,
  the Phase 0 rows say which VM receipts are not recorded instead of "pending",
  and the `AGENTS.md` roadmap summary points at the register instead of
  repeating volatile statuses
  ([#278](https://github.com/kabukisensei/coop-agent/issues/278)).
- Pi's built-in `/bug` can no longer upload a report or session transcript from a
  coop session to Earendil's gateway (`radius.pi.dev`), which would have moved
  client data to a third-party service. coop launches Pi with `PI_RADIUS_GATEWAY`
  pointed at an unresolvable host, so the upload fails at once and Pi offers its
  local "Export as Zip" instead; an explicit `PI_RADIUS_GATEWAY` in the
  environment still wins. The launch-spec test checks it.
- `sql_impact` lists a view's dependents on a Fabric Warehouse. The Warehouse
  rejects `sys.dm_sql_referencing_entities`, so every trace there reported
  `downstream` as unavailable (found in the SQ live acceptance on the client's dev
  Warehouse). It now falls back to the `sys.sql_expression_dependencies` rows
  that reference the object, with the name still bound through `OBJECT_ID(?)`.

## [0.29.2] — 2026-10-02

### Added

- The coop window package (master plan D1c): an unsigned, per-user Windows
  installer of the window alone, built by electron-builder from a staged copy of
  `desktop/`, the `lib/*.mjs` modules it imports, the vibes, the splash and the
  icon, with pdf.js unpacked beside the asar and the September fuse policy
  applied (`desktop/installer/electron-builder.cjs`,
  `desktop/scripts/build-installer.mjs`). It installs under
  `%LOCALAPPDATA%\Programs\coop` without administrator rights, adds a
  **coop (window)** shortcut to the Start Menu and Desktop and an Add/Remove
  Programs entry, and keeps `~/.coop/desktop/data` on uninstall. Started from
  its shortcut, it asks for a folder, finds the terminal's `coop.cmd` the way
  `bin/coop-desktop.ps1` does and runs the new `coop desktop --app <exe>`, so
  the window gets the same launch checks, spec and Warehouse token as
  `coop desktop`; `coop.exe --doctor` prints one JSON line about the package.
  The `installer (Windows)` CI job builds the installer on every PR as the
  `coop-window-installer` artifact, installs it silently, runs `--doctor` and
  uninstalls (`desktop/scripts/verify-installer.mjs`); the release workflow
  builds it from the tag and attaches it to the GitHub Release, so teammates
  download it from the release page (`docs/install-windows.md`, step 6). Nothing else is bundled
  yet (D1d) and the package does not update itself (D1e).

## [0.29.1] — 2026-10-02

### Changed

- The window runtime's size is stated as measured on the first VM run: about
  150 MB to download and about 400 MB on disk (the install message, `README.md`
  and the master plan said "about 140 MB", which is the download alone).

### Removed

- `lib/tool-result.mjs` and `lib/knowledge-read.mjs`, `lib/knowledge-retrieve.mjs`,
  `lib/knowledge-sources.mjs`, with their four tests, which the gate lane no
  longer runs. Nothing under `bin/`, `lib/`, `scripts/`, `extensions/`,
  `skills/` or `prompts/` called them, and the TeamAI rows (K1-K3, v0.28.0)
  shipped without adopting them, so each module leaves together with the test
  that covered it ([#134](https://github.com/kabukisensei/coop-agent/issues/134)).

### Fixed

- `coop update --check` fetches from origin before it reads the release tags
  (the same fetch step 1 of `coop update` makes, warn-and-continue offline), so a
  release tagged since the clone's last fetch is reported as `would move to
  release vX.Y.Z` instead of `no newer release`. Fetching touches no file in the
  checkout, so `--check` still changes nothing.
- The install's `pipx` unit no longer fails a `coop install` whose pipx works.
  The unit (`Invoke-CoopPipxBootstrap` in `lib/common.ps1`) now uses the same
  probe as every other pipx step, so a pipx reachable only as `python -m pipx`
  (where `pip install --user pipx` puts it, off PATH) counts as present instead
  of being re-installed on every run, and its verdict is whether pipx answers
  after the step, not the job's return value alone: the installer re-checks that
  itself after the job (on Windows PowerShell 5.1 the job came back with no
  result on machines where pipx then worked, v0.23.5 through v0.29.0). A unit
  whose job dies or returns nothing now names the reason instead of printing a
  bare `! pipx`.
- The cause of that empty job: Windows PowerShell 5.1's first background job
  fails with "The Persistence Path does not exist" on a profile where
  `%LOCALAPPDATA%\Microsoft\Windows\PowerShell` does not exist yet (a fresh
  user, or an install whose profile variables point at a new folder). coop now
  creates that directory before its first job, and any install or update unit
  whose job returns nothing is run once more in-process so its real result is
  reported.

### Changed

- `coop-data-doc` pin 1.3.0 -> 1.3.1 (`config/release-manifest.json`): link
  decisions saved by coop-data-doc 1.2.0 keep working after the upgrade (the
  first rebuild no longer flags every unchanged decision, a changed source stays
  flagged until re-answered, and a stranded table-level answer is named by
  `cache_key_unmatched`). `coop sync` installs it; `coop doctor` reports an
  older copy as stale.

## [0.29.0] — 2026-10-02

### Removed

- `context-mode` is no longer part of coop. Its `ctx_execute`,
  `ctx_batch_execute` and `ctx_execute_file` tools ran shell commands the
  guardrails never checked, so `git commit`, `.env` reads and `fab rm` went
  through without the usual block or prompt, and its tool definitions added
  about 7,000 tokens to every request. `coop update` and `coop sync` now remove
  it from existing installs with `pi remove npm:context-mode`. The unused
  `mcp.context_mode` key is no longer written into new project contracts;
  existing contracts keep it harmlessly.

### Changed

- `pi-web-access` moves from 0.10.7 to 0.35.0. A fresh session now shows only
  a small `web_enable` tool, and the model loads the web tools when it needs
  them. Searches no longer open a browser review page by default. GitHub clones
  can't pop a Git Credential Manager sign-in on Windows, and a timed-out clone
  stops its whole process tree. Page fetches enforce the 5 MB limit while
  streaming, and `npm audit` on the package goes from 2 low findings to none.
  `code_search` is gone (`web_search` covers it), and `source_check` is new.

### Added

- `coop desktop [folder]` (master plan Phase 8, D1b): coop in a window. The
  same governed session as the terminal, drawn as a modern UI with four themes
  (Modern Dark, Modern Light, Retro Dark, Retro Light, switched without a
  reload): a streaming timeline with thinking, tool cards and edit diffs, the
  extension dialogs as cards (every guardrail approval, `/start`, the wizards,
  ask-user questions), `/` completion from Pi's command list, `@` file
  mentions and Tab path completion, model and thinking pickers, sessions in a
  sidebar with resume, fork, clone and a filtered session tree, `!`/`!!` shell
  commands, steering and follow-up queues, Ctrl+F search of the conversation,
  a status bar from the extensions' `setStatus`, toasts for notices and launch
  warnings, and Open in terminal on the same session for what only the terminal
  can show (model sign-in, `/trust`, `custom()` screens such as `/mcp-auth`).
  `bin/coop.ps1` runs the usual launch preflight and passes the window a launch
  spec with exactly `Build-CoopPiArgs`' arguments (`coop desktop --print-spec`
  prints it); the window runs `node <pi entry> --mode rpc <args>`, never
  `--approve`. Electron 44.5.1 is pinned in `config/release-manifest.json`
  (`desktop.electron`) with its own lockfile, `config/desktop-lock.json`
  (`node desktop/scripts/runtime-lock.mjs generate|check`), and installs on the
  first `coop desktop` into `<profile dir>/desktop/runtime` (about 140 MB with pdf.js;
  Electron's `install.js` checks the binary against the locked package's
  checksums), which also adds a "coop (window)" shortcut. `coop sync`
  refreshes the runtime where it exists, `coop doctor` reports it, and
  `coop uninstall` removes it and the shortcut. The renderer is sandboxed
  (context isolation, a strict CSP, `coop://app` files only), every RPC command
  is rebuilt field by field from an allowlist, and closing the window ends Pi
  and everything it started (taskkill /T, then any process Pi left behind).
  `desktop/PARITY.md` maps every Pi built-in command, keybinding action,
  extension command and extension UI request to what the window does.
  Tests: `tests/desktop.test.mjs` (gate: the modules, a replay of a recorded
  Pi 0.87.1 RPC session with coop's release extensions,
  `tests/fixtures/desktop-rpc.jsonl`, and the parity checklist against the
  window's lists, the recording and Pi's own command and keybinding lists),
  `tests/desktop-rpc.test.mjs` (extended: a real child process that hangs or
  crashes) and `tests/fixtures/desktop-spec.test.ps1` (`--print-spec` equals
  `launch-spec`, the runtime states). Re-record the session with
  `node desktop/scripts/record-fixture.mjs` after a Pi or extension upgrade.
- The coop window's side pane (master plan D1b2; Ctrl+\\, the pane button, the
  command palette, or a link in the conversation). **Changes**: every file
  changed since the last commit as a diff, unified or side by side, with
  search; a tool card's View in Changes opens its file. **Standards**: the
  coop-standards articles coop resolves for the folder (`lib/standards-cli.mjs
  resolve-many` and `status`, so exactly what a task is given: the wiki, the
  last copy, the copy shipped with coop or the project's override), with the
  source, its freshness, an article list and search. **Project**:
  `.coop/project.yml` as a form with `/setup-project`'s questions and checks;
  fields the guardrails read are marked, fields nothing reads are never shown,
  Review shows the YAML diff, and Save writes through the `/setup-project`
  writer (unowned fields kept, a backup written) and offers a new session.
  **Docs**: `/setup-docs` as a form that drives coop-data-doc's own wizard,
  then Build with its output streamed and the built docs readable in the pane
  (with a list of every object page and Find a page, because coop-data-doc's
  overview does not link them), the HTML portal one click away. The `/setup-project` writer and the
  `/setup-docs` driver moved from `extensions/coop-tools/index.ts` into
  `lib/project-contract.mjs` and `lib/data-doc-setup.mjs`, so the terminal and
  the window share one implementation; `tests/desktop-panes.test.mjs` checks
  that both forms write exactly what the terminal wizards write for the same
  answers. The parity checklist is unchanged.
- The coop window, second D1b2 batch (Aaron, 2026-10-02). **Attachments**:
  the paperclip, Ctrl+V and drag and drop attach up to ten files a message.
  Images go with the prompt when the model reads them (five, 4 MB each, as in
  the terminal); text files (Markdown, CSV, SQL, DAX, TMDL, YAML, JSON and the
  like, 2 MB) are referenced by path; Word, Excel, PowerPoint (`.docx`,
  `.xlsx`, `.pptx`, 25 MB) are read to Markdown by coop's own dependency-free
  readers (`desktop/lib/office.mjs`, `zip.mjs`, `xml.mjs`: paragraphs,
  headings and tables, every sheet as a table with dates and times resolved,
  slides with notes) and PDFs by pdf.js (`desktop/scripts/pdf-text.mjs`, run as
  its own node process with a 60 second limit, no rendering, no PDF
  JavaScript). Extracts are saved under the window's data folder
  (`attachments/`, pruned after seven days or one hundred files) and
  referenced by path in the prompt, so coop reads every document through its
  guarded read tool and the session log stays auditable; under the sent
  message the window shows the files as chips, not the note. `pdfjs-dist` 6.3.289
  is the runtime's second package, pinned in `config/release-manifest.json`
  (`desktop.pdfjs`) and `config/desktop-lock.json` next to Electron (the
  runtime is about 140 MB; its optional native canvas package is never
  installed: `npm ci --ignore-scripts --omit=optional`), checked by `coop
  doctor` and refreshed by `coop sync`. **Draggable panes**: the sidebar, the
  side pane and the split between the change list and its diff resize by
  dragging (or the arrow keys on the handle; double-click or Home resets), and
  the sizes are remembered. **Splash and vibes**: a new conversation shows the
  Cooptimize block logo (drawn from `extensions/coop-powerline/splash.ansi`
  as SVG, pixel-crisp in the retro themes), the wordmark, the taglines and a
  vibe from the same `vibes/*.txt` sets as the terminal; a fresh vibe shows on
  the working line and in the status bar each turn, and `/coop-vibe <set>`
  switches the window's pool with Pi's. **Concise activity**: a run of
  assistant messages with nothing else between them is drawn as one answer,
  and between two pieces of its prose the thinking and tool calls (across the
  model's messages too) fold into one line ("Read vSales.sql, ran git status, edited report.sql"; a live "Reading
  vSales.sql..." while it runs) that expands on click, opens by itself when a
  step fails, and stays open with Ctrl+O (Expand tool output); nothing is
  dropped from the session, only folded. **Readability pass**: stronger
  contrast tokens in all four themes, visible focus rings, tooltips on the pane
  tabs, change statuses and every icon button, a sticky Save/Review footer on
  the forms, and clearer composer hints. Tests: `tests/desktop-attachments.test.mjs`
  (gate: the readers over generated `.docx`, `.xlsx` and `.pptx` files, the
  PDF line builder, classification and limits, the store and pruning, the
  attachment note; with `COOP_TEST_PDFJS=<pdfjs-dist dir>` also the real
  pdf.js over a hand-written PDF), plus new cases in `tests/desktop.test.mjs` (the runtime
  lock with both pins, the activity fold) and `tests/desktop-panes.test.mjs`
  (the resizer limits).

- coop builds Fabric Apps (preview) with Microsoft's Rayfin CLI (master plan
  row FA1). The new `fabric-apps` skill scaffolds the web app, connects it to
  the client's semantic models, warehouses or lakehouses, and deploys it to the
  contract's dev workspace with a dry run first and Rayfin's telemetry off.
  The guardrails now ask before every Rayfin deploy (`rayfin up` and its
  subcommands, `rayfin secret set|delete`); the prompt names the dev workspace
  and warns when the command targets another one. Rayfin itself is not
  bundled: each app's `package.json` pins it, and Rayfin's own agent files
  (`rayfin init ai-files install`) carry the how-to.

- Windows acceptance for the `data_doc` wrapper and `/setup-docs` (master plan
  row 11a, DD4): a `datadoc-windows` job in `extended.yml` installs
  `coop-data-doc` at the manifest pin with pipx and the pinned Pi, then runs
  `tests/datadoc-live.test.mjs` from Windows PowerShell 5.1. The test drives the
  JSONL setup wizard, build, scan, check, lineage and impact through Pi's own exec
  and real pipes against a synthetic mixed estate with non-ASCII folder, file and
  object names. The extended lane of `tests/run.sh` runs it too, skipping when no
  `coop-data-doc` 1.3.0+ is installed.

### Fixed

- The `data_doc` wrapper now decodes the `\uXXXX`, `\xXX` and `\UXXXXXXXX`
  escapes `coop-data-doc` writes for every non-ASCII character in
  `coop-data-doc.yml`. Before, a non-ASCII project name, repo path or output
  folder read back garbled (`Entrep\u00f4t` became `Entrepu00f4t`), so `data_doc
  impact` matched no changed files under such a repo, a non-ASCII output folder
  looked unbuilt, and re-running `/setup-docs` saved the garbled project name.
- coop's footer wraps instead of cutting off the usage data. Since the footer
  fix in 0.26.0 it was one line clipped at the terminal edge, so in a narrower
  window (Windows Terminal at half screen, for example) the model, token and
  cost numbers and pi-better-openai's 5h/7d plan limits were lost off the
  right. It is still one line when everything fits; otherwise the left side
  keeps line 1 and the right side wraps onto right-aligned lines below,
  breaking between fields. Wide characters (CJK, emoji) in a session name now
  count as two columns, so they cannot push a line past the edge.

## [0.28.0] — 2026-10-02

### Added

- `coop teamai <status|install|init|pull|recall --query <text>>` (master plan
  Phase 7, K1: isolated CLI, read-only recall and sources). `lib/teamai.py`
  installs the manifest-pinned `teamai-cli` (`teamai` in
  `config/release-manifest.json`) with `npm install --prefix` into
  `<profile dir>/teamai/pkg` (never `-g`, never a `teamai` on `PATH`) and runs it
  with `HOME`/`USERPROFILE` redirected to `<profile dir>/teamai/home`, a disposable
  workspace, hooks and recall-quality recording disabled, inherited
  `TEAMAI_*`/`CLAUDE_*` variables dropped, no stdin and a hard timeout
  (`COOP_TEAMAI_TIMEOUT_SECONDS`). Each call prints one JSON document with
  `disabled`, `not_installed`, `not_initialized`, `ok`, `no_match`, `partial` or
  `unavailable`, a `stale` flag, and recall results capped at five with
  repository (token-redacted), revision, file, author, date and snippet
  provenance. Off by default: `coop onboard --config-only` asks for
  `knowledge.teamai` (`enabled`, `team_repo`, `provider`, `role`); `coop sync`
  installs and pulls only when enabled; `coop doctor` shows the trial's state;
  launch never touches it. The `team-knowledge` skill consults
  `coop teamai recall` only when `coop teamai status` reports `ok`, after the
  local search. The CLI's git runs under a push guard (`GIT_CONFIG_*`
  `url.no-push://.pushInsteadOf` for https, ssh and `git@` URLs), so the CLI's
  own writes to the team repository (the member registration `teamai init`
  commits to `teamai-reports`, `contribute`, `push`) cannot leave the sandbox
  while fetch and pull still work. Tests: `tests/teamai-adapter.test.py` (stub
  CLI, decoy `teamai` on `PATH` must never run, the guard blocks a push) and
  `tests/fixtures/teamai.test.ps1`.
- `coop teamai contribute --file <draft.md> [--title <text>] [--approve]` (master
  plan Phase 7, K2: reviewed contribution). The draft is swept first (GitHub,
  bearer and SAS tokens, private keys, URL credentials, credential assignments,
  SQL connection strings, a `client-confidential` or missing `sensitivity:`
  frontmatter marking) and a finding returns `refused` with the note kept local.
  The CLI runs only in `--dry-run` to name the exact `learnings/...` destination;
  the default call returns a `preview` with destination, branch and compare URL.
  `--approve`, after the person has reviewed that preview, stages the note on a
  new `coop/learning/<slug>-<stamp>` branch pushed from a disposable clone
  (`<profile dir>/teamai/stage`, removed afterwards) using the person's real git
  identity, and records it in `state.json`. The CLI's own `teamai contribute`
  (unreviewed write to the `learnings` branch) and `teamai push` (a pull request
  from inside the CLI) are never run; `GITHUB_TOKEN`/`GH_TOKEN` are no longer
  inherited by the isolated CLI. `/share-learning` carries the route for the trial
  repository; the `team-knowledge` skill points at it. Tests in
  `tests/teamai-adapter.test.py` (local bare team repo: one branch, one file, main
  untouched, five refused drafts).
- `coop teamai skills|maintenance|compare --query <text>` (master plan Phase 7,
  K3: broader knowledge lifecycle, read-only). `skills` lists the team
  repository's `skills/*/SKILL.md`; with `knowledge.teamai.skills` true (asked by
  `coop onboard --config-only`, off by default) `launch-spec` loads them through
  the subordinate team-skills slot (`Get-CoopTeamaiSkillsRoot` in
  `lib/common.ps1`: Cooptimize skills win every name or folder clash, the clone
  path comes from `<profile dir>/teamai/state.json`, the launcher never runs the
  CLI). `maintenance` reports stale learnings (`knowledge.teamai.stale_days`,
  default 180), proposals older than 90 days, malformed notes and duplicate
  titles without writing anything. `compare` runs the bundled local search and
  the isolated recall side by side on one query and reports the overlap (the
  section 8.5 evidence; the local search path stays). A failed `teamai init` is
  now remembered in `state.json` and the `not_initialized` documents, `coop sync`
  and `coop doctor` name the real next step; `coop onboard --config-only` clears
  a saved TeamAI repo or role with `-`. Tests: `tests/teamai-adapter.test.py`
  (K3 section) and `tests/fixtures/teamai.test.ps1` (launch-spec slot).
- `data_doc` command `impact`: every downstream object that changed source files
  feed, from coop-data-doc's own `impact` command (`--evidence`, so the evidence
  state comes with it). With `files` it reads the current built graph, so it
  needs no rebuild or committed docs; with `against` (a git ref) it diffs a
  rebuilt graph against that ref's committed `graph.json`. File paths reach the
  companion both as given and relative to each documented repo root. The
  `coop-workflow` skill (step 8) and `git-helper` (the PR description's
  **Lineage impact**) now call it before a change is presented.

### Changed

- Project contracts no longer carry policy fields that nothing enforced (#98):
  `coop init`, `/setup-project` and the sample contracts stop writing
  `estate.live_discovery` and `mcp.<server>.allowed_default_actions` /
  `requires_approval_actions`. The guardrails always hard-coded those rules, and
  `dev_test_rows: ask_first` contradicted dev reads running without approval.
  Guardrail behavior is unchanged. Migration: nothing reads these fields, so
  existing contracts keep working; delete them at your convenience.
  `docs/guardrails-reference.md` lists the contract fields that do change behavior.

### Fixed

- `coop doctor` checks the Power BI / Fabric npm tools against their release
  pins, not just their presence. An update from v0.24.0 left
  `@microsoft/powerbi-desktop-bridge-cli` at 0.1.2 against a pin of 1.0.0 while
  doctor showed it green; it now warns with `coop update` as the fix (a second
  `coop update` converges it). Doctor also names the retired `coop-sql-review`
  and `coop-dax-review` when an older install left them in pipx, with the
  `pipx uninstall` command. Found by the v0.27.0 update check on a client VM.
- The model now sees what `data_doc lineage`, `sql_impact`, `fabric_sql_query`
  and `bpa_review` found. Pi sends a tool's `content` text to the model and keeps
  `details` for the UI and session log only, and these tools put their results
  in `details`: the model got counts ("2 upstream, 1 downstream", "5 row(s)
  returned", "3 finding(s)") but never the object names, rows or rules. Each now
  renders them into the text (lineage and catalog items one per line, query rows
  as JSON arrays, BPA findings errors first), capped at 12,000 characters with a
  line saying how much was left out.
- `tests/run.sh` stops at once with one clear line when `pwsh` is on PATH but
  cannot start (Homebrew's formula without its .NET runtime), and the extended
  lane stops with the install command when Python has no `jsonschema`, instead
  of failing dozens of tests one by one (seen on a release check on macOS).
- `sql_impact`'s pointer to `data_doc lineage` now finds built lineage docs the
  same way the session-start note does: the nearest `coop-data-doc.yml` in this
  folder or a parent (or `COOP_DATA_DOC_CONFIG`), with `output.dir` resolved
  against the config's folder and `graph.json` present. Before, it looked only
  in the current folder, so a session opened in a subfolder of the estate never
  got the hint (`builtLineageDir` in `extensions/coop-tools`).
- `coop data-doc` summarizes the graph the run actually wrote. It asks
  `coop-data-doc show-config` which config was used (passing any `--config`)
  and reads `graph.json` from that config's output dir, so a build from a
  subfolder or with a custom output dir reports the right counts instead of
  nothing or an unrelated `manifest.json` in the current folder. Failed runs
  and subcommands that write no graph (`setup`, `check`, `lineage`) print no
  summary, and the summary reads the graph as UTF-8, so non-ASCII object names
  no longer silence it on Windows. New gate fixture
  `tests/fixtures/data-doc-summary.test.ps1`.
- Master plan: the `coop-data-doc` dependency row and row 11a now say #238 and
  #235 shipped in v0.26.0 (they still read "unreleased").

## [0.27.0] — 2026-10-01

### Added

- coop-guardrails: Power BI Desktop reload guard (S31). Before `powerbi-desktop
  reload` and before a `powerbi-report-author preview` that reloads the live
  window, coop reads `powerbi-desktop status` itself: an instance with unsaved
  changes asks first (blocked headlessly), an instance that cannot be verified is
  blocked, only a connected clean instance reloads. The rule used to be skill
  prose only; it is now enforced in code and tested against a stubbed bridge.

- First run shows the common workflows, not a wizard (master plan FR1, Phase 6).
  The first interactive `coop` launch on a machine opens the Start Here menu once
  (`bin/coop.ps1` hands coop-tools `COOP_FIRST_RUN=1` and writes
  `<profile dir>/first-run`); `/start` opens it any time and later launches go
  straight to the prompt. The menu is the plan's seven workflows: check SQL, DAX or
  a model against the standards; trace the impact of a change (`sql_impact`, then
  `data_doc lineage`); fix or edit an object on dev with approval (`/spec-first`,
  `/slice-next`); document a warehouse or semantic model; start a client project
  (`/setup-project`); write today's log or a handoff; sign in or check health
  (`coop doctor`, `az login`). While the local profile is missing, *Start a client
  project* asks the name coop calls you by and saves `user.json` with the balanced
  preset (`coop onboard` still edits the full profile).

### Changed

- A plain `coop` launch never runs the onboarding wizard any more and nothing in
  first-run setup can stop the launch (previously a missing or failed
  `scripts/onboard.py` run stopped it); an incomplete profile gets one line that
  names the menu item and `coop onboard`. `coop install` keeps its interactive
  "Personalize Coop" step. The Fabric workspace review left the `/start` menu
  (still `/fabric-architecture-review`).
### Fixed

- The Azure sign-in preflight no longer reports `Azure token check failed ...
  (not an auth error)` for a signed-in tenant on Linux and macOS. pwsh's
  `Start-Process` writes `-RedirectStandardInput` into the child's stdin only
  after the child has started, so an `az` that exited first (the fixture's fake
  az in CI, about 1 run in 100) failed that write with `Broken pipe` and
  `Invoke-CoopAz` lost the process (Rc 127). Off Windows the helper now starts
  `az` through .NET directly, closes stdin at once and drains stdout and stderr
  itself; Windows PowerShell keeps its `Start-Process` path unchanged.
- A canonical standards refresh whose `git clone` fails once is retried once
  before the source is marked degraded (a timeout is not retried), and the
  failure detail now carries git's last stderr line, so a transient clone
  failure on a loaded CI runner neither fails the live-sync test nor hides why.
- `tests/standards-lock-simple.test.mjs` (extended lane) no longer fails on macOS
  with `timed out waiting for .../serialized/A-entered`: its fixture root is now
  resolved to its real path, as the other standards tests do, because macOS keeps
  `tmpdir()` under the `/var -> /private/var` symlink that the standards
  storage-root check rejects, so the lock worker exited at once and the marker
  never appeared. The wait now also fails at once with the worker's stderr when
  the worker exits first, instead of reporting a timeout.
- The install/update busy guard (`Test-CoopPiConvergeAllowed`, issue #234) counts
  only coop/pi sessions run from the npm tree this install converges
  (`Get-CoopNpmGlobalRoots`), so an isolated install (a redirected profile on
  another drive) converges Pi in place and exits 0 while coop is open from a
  different install on the same machine. A session from the same install still
  skips the convergence with the same warning; with no npm root known, every
  session counts as before. `tests/fixtures/pi-busy-guard.test.ps1` (gate lane)
  covers both cases with fake process rows.
- `coop doctor` no longer calls the MCP set, or `powerbi-modeling-mcp`, read-only:
  the section header, the `powerbi-mcp-server` hint and the no-config hint now say
  that Fabric and Microsoft Learn are read-only while the Power BI Modeling, Azure
  DevOps and Warehouse SQL servers are approval-gated (every edit asks first). The
  `coop-workflow` and `power-bi-impact-analysis` skills and `.coop/project.example.yml`
  use the same wording (#194).

## [0.26.0] — 2026-10-01

### Added

- `sql-formatting` skill: coop lays out the T-SQL it writes, or is asked to
  reformat, in the Cooptimize style by default: the coop-standards *SQL Layout*
  article where it speaks (six-space select lists with the comma one column left
  and no space after it, five-space CTE names, `JOIN` aligned with `FROM`, `ON`
  four spaces under the join, `AND`/`OR` four under `WHERE`/`ON`, one `WHEN` per
  line, unnecessary brackets removed on a full reformat), and Aaron's SQL Prompt 11
  style for everything else (uppercase keywords, functions and types with
  object-definition casing kept, aligned aliases and comments, expanded statement
  parentheses, the 75/78-character collapse thresholds, `=` on its own line in
  assignments, DDL alignment, terminal semicolons). The style export
  (`skills/sql-formatting/sql-prompt-cooptimize-style.json`) and the format-action
  settings (`sql-prompt-layout-options.xml`) ship unchanged next to the skill, which
  states the contract, what formatting never does (no wildcard expansion,
  qualification, `AS` or alias changes; presentation only, unrelated lines
  untouched) and the six points where the export and the wiki differ (wiki wins).
  `examples/formatted.sql` is the worked example and
  `tests/sql-formatting.test.mjs` (gate lane) checks the export, the contract text
  and the example. The `coop-workflow` skill points at it from step 6.
### Removed

- Test modes and override seams (master plan S7, row 8, issue #228):
  `COOP_UPDATE_GATE_DRYRUN` and `COOP_FLEET_TEST_MODE` (install and update now
  always run through their last step), `Get-PiLatest` with
  `COOP_PI_LATEST_OVERRIDE` (`--pi-latest` still warns and means `--edge`), and
  the dead `COOP_PYPI_LATEST_OVERRIDE`. `scripts/check-bom.sh` (replaced by
  `scripts/check-bom.ps1`). The version copies in `config/defaults.yml`
  (`pi.update_all`, `pi_extensions`, `coop_extensions`, `python_tools`,
  `fabric_cli`, `npm_authoring_tools` and every `tested_with` key but `pi_min`):
  `config/release-manifest.json` is the one manifest, read by `coop doctor`,
  `coop release`, `coop init --ci` and the fleet digest.
- Dead tool helpers (master plan S6, row 8, issue #226). `extensions/coop-tools`
  lost the old local `coop-data-doc.yml` writer the JSONL wizard replaced
  (`renderMinimalConfig`, `updateConfigText`, `trailingComment`,
  `outputDirsConflict`, `withinOrEqual`, `siblingSite`, `dirExists`, the
  `DEFAULT_SQL_*`/`DEFAULT_PBI_*` glob lists and the write-only `siteDir` /
  `output.site_dir` field, which `parseExisting` no longer reports);
  `extensions/coop-guardrails` lost its unused `GIT_COMMIT_RE`, `GIT_PREFIX`,
  `segmentAround`, `parseAllowedGlobs` and `parseRepoCommitPolicy` (the
  per-repository globs are pinned through `parseRepoEntries` / `commitPolicy`
  instead); `lib/standards.mjs` lost the stale `RESOLUTION_STATES` list; and
  `coop doctor` no longer matches the never-emitted `PENDING_OWNER_PROVISIONING`
  and `invalid_preserved` standards states. `tests/datadoc.test.mjs` is replaced
  by `tests/review-scope.test.mjs` (the live reader and review-scope cases plus a
  `parseExisting` case on literal YAML).

### Changed

- `data_doc` (master plan row 11a, DD4): the wrapper finds `coop-data-doc.yml`
  the way the companion does (`COOP_DATA_DOC_CONFIG`, then the working folder
  and its ancestors, symlinks resolved) and resolves wizard path pickers and the
  output folder against that config's folder; the session-start lineage note
  needs `graph.json` and mentions object pages only when `manifest.json`
  exists; `lineage` reports the companion's evidence state and says that an
  empty result never proves zero impact (older companions report `unknown`);
  a failed scan/build or a read-only `check` no longer claims artifacts. The
  JSONL setup child runs with `PYTHONIOENCODING=utf-8`.
- `coop-data-doc` pin 1.2.0 -> 1.3.0 (`config/release-manifest.json`): the mixed-estate
  lineage release (coverage declarations, `lineage` evidence, source/output safety,
  identity collisions, UTF-8 JSONL pipes). `coop sync` installs it; `coop doctor`
  reports an older copy as stale.
- Read-only SQL on a dev target no longer asks for approval. When the guardrails
  resolve a Warehouse SQL call's bounded scope (one plain `SELECT` with a literal
  `TOP`, through the managed `fabric-sqlendpoint` proxy or the exact
  `fabric_sql_query` fallback) and the trusted managed entry or the contract's
  `sql_targets` default entry says the target is `dev`, the read runs without a
  prompt and without a session grant; the audit
  records it as `dev-read-only`. Test and production targets, unbounded or
  ambiguous SQL, generic MCP row reads and every mutation ask as before.
- Tests (S7, #228): one helper library `tests/fixtures/_common.ps1` (Ok/Ko,
  Save-Env/Restore-Env, sandbox home, shims, Python stubs, doctor rows, git and
  process helpers) dot-sourced by every fixture; `tests/run.ps1` runs
  `scripts/check-bom.ps1` first and launches the child fixtures from one
  table-driven loop with a lane column (gate / extended); `fleet-execution` and
  `home-guard` run install and update to the end under the sandbox and assert on
  the call log and the failed-step summary lines; `tests/run.sh` keeps one
  forwarder smoke for `--no-launch`. `coop release` and `scripts/release.sh`
  check the coop-tool pins of `config/release-manifest.json` against
  coop-website's `versions.json`; `docs/ci.md` shows pipeline pins as
  `==<version>` placeholders. `coop doctor`'s `fab` collision hint names the
  Python `fabric` package and `pipx ensurepath` instead of Homebrew. Docs and
  agent instructions describe one PowerShell implementation (no parity, no bash
  3.2, four companion extensions, the manifest as the one version source).

- `coop doctor` reads the Pi floor from `config/defaults.yml` `tested_with.pi_min`
  (0.79.0 only when the key is missing) instead of a hard-coded 0.79.0;
  `coop-tools`' `findProjectYml` is `lib/standards.mjs`'s `findProjectContract`;
  `parseRepoEntries` now drops a trailing `  # comment` from a block-list commit
  glob the way it already did for scalar values (the deleted `parseAllowedGlobs`
  did too);
  a new `tests/lineage.test.mjs` pins the `data_doc` tool's `lineage` branch and
  the session-start lineage note. The setup-docs prompt and skill now say the
  config is written only when the wizard emits `complete` AND exits 0 (as the
  bridge requires) and that the flow needs coop-data-doc 1.1.1+; two
  `bin/coop.ps1` comments stopped pointing at the retired bash launcher.
- Shared token/MCP checks; Doctor stays observational (master plan S4, row 8,
  issue #224). The retired `coop web` sign-in window is gone from `lib/common.ps1`
  (`Invoke-CoopAz` / `Invoke-CoopAzPreflight` lost `-NewWindow`, and
  `Start-CoopPsWindow` / `ConvertTo-CoopPsLiteral` with it); the launch preflight
  and `coop doctor` print one shared hint pair (`Get-CoopAzLoginHint` /
  `Get-CoopAzTokenHint`), and a test asserts `Test-CoopAzAuthError`'s markers equal
  the Node helper's. `lib/fabric_token_runner.mjs` is the one launch-frame
  validator: `Get-CoopFabricMcpToken` only splits the validated frame and keeps the
  state-to-message table, and the warning states live once as `WARNING_STATES` in
  `lib/warehouse_mcp.py` (a test pins the runner's enum to it). In Python,
  `managed_sqlendpoint_entry` is the one ownership rule (doctor, `launch-token`,
  `fabric_sql_query`), `ITEM_URL_RE` the one item-URL shape, `select_target` is an
  alias of `project_target`, `integration_enabled` the one integrations-flag rule
  (`lib/mcp_config.py` reuses it), and `jwt_identity` a strict shared JWT identity
  mirroring `fabric_request_headers.mjs` (`fabric_sql_query` dropped its lenient
  copy and its own `SQL_RESOURCE`). `coop doctor` resolves the client tenant once
  through `Get-CoopTenant`: the Warehouse row names it only when it is that
  resolved tenant, and the project-contract row reports a TODO `fabric.tenant_id`
  as empty and a non-GUID/non-domain value as invalid. `doctor_status` now also
  returns `config_state`, `probe_state` and `usable`, and the Warehouse row says
  `usable`, `configured (not probed)` or `probed: <state>`; the existing `state`
  values and `registered` string are unchanged.
- One install/update/sync convergence path (master plan S2, row 8, issue #222).
  `lib/common.ps1` now owns the fleet: `Get-CoopFleetPlan` is the one
  manifest-driven list (Pi, extensions, the Coop tools, the Fabric CLI, the npm
  authoring tools, Desktop Bridge on Windows only) that `coop install`, `coop
  update`, `coop sync` and `coop uninstall` read instead of their own copies;
  `Invoke-CoopPiConverge`, `Invoke-CoopPipxConverge` (one pipx runner with the
  `python -m pipx` fallback, one `pipx list` probe, a postcondition that the
  installed version equals the pin), `Invoke-CoopFabricCliConverge` (the `fab`
  identity check on top) and `Invoke-CoopNpmToolConverge` are the one probe and
  one install branch per component, run inside the `Coop-Unit` jobs through
  `$script:CoopConvergeUnit`; `Sync-CoopExtensionFleet` is the one `pi install`
  path (pins, lockfile, pi-ai/pi-tui alignment, postconditions). Behaviour that
  follows: `coop update` skips Pi and every pipx/npm tool already at its pin (an
  offline no-op, like install), converges a drifted one, and installs a missing
  one without `--force`; install no longer runs its own `pi install` or a
  `pipx upgrade` fallback, and extensions converge once, in the sync child both
  commands run (install is now 8 steps); `--edge` moves Pi and the tools to
  upstream latest while the extensions stay at their pins; an npm tool without a
  manifest pin fails in normal mode; the busy guard (`Test-CoopPiConvergeAllowed`:
  leftover `.pi-coding-agent-*` staging dirs removed, no in-place Pi convergence
  under a running session) now covers install too; `coop update --check` and
  `coop doctor` reuse the probes, and doctor's Power BI hints name the manifest
  pins. No pin changed.
- One profile root (master plan S3, row 8, issue #220). `COOP_DIR` now means one
  thing everywhere: the parent of `.coop` (profile at `$COOP_DIR/.coop`, default
  `~/.coop`). `coop support` (`lib/support-center-cli.mjs`) and `coop context-budget`
  read the profile there instead of treating `COOP_DIR` as the `.coop` folder
  itself, and the first-run gates, the `coop-profile` / `coop-powerline` profile
  readers, `coop sync`'s MCP generation, `coop doctor --publish`, `fleet-digest`,
  `ado_lib` and the standards roots honour `COOP_DIR` instead of reading the real
  home. The agent dir Pi actually loads is one chain in every language
  (`PI_CODING_AGENT_DIR` → `COOP_NO_ISOLATE` truthy `1|true|yes|on`, any case →
  `~/.pi/agent` → `COOP_AGENT_DIR` → `<profile dir>/agent`), including
  `coop onboard`'s MCP output, the guardrails audit log and the Fabric SQL
  launcher. The inline copies in `bin/coop.ps1` and the scripts go through
  `Get-CoopProfileDir` / `Get-CoopUserProfileFile` / `Get-CoopEffectiveAgentDir`
  (`lib/common.ps1`), `lib/coop_paths.py` and `lib/paths.mjs`. No new variables;
  with nothing set every path is unchanged. The acceptance harness no longer
  re-points `COOP_DIR` for the candidate's Support Center.

### Fixed

- Manual `/compact` and automatic compaction no longer time out over a WebSocket
  when Pi's Transport setting is `sse` (#236). Pi 0.87.1 builds its compaction
  request without the session's transport, so the OpenAI Codex provider fell back
  to `auto` and opened a WebSocket for the summary even after `/settings` was set
  to `sse`, failing with `WebSocket idle timeout after 300000ms` on a large
  context. `extensions/coop-tools` now answers `session_before_compact` with a
  summary it generates through Pi's own `compact()` over the configured SSE
  transport (same model, thinking level, credentials, idle timeout and retry
  policy; manual, threshold and overflow compaction alike). With any other
  transport, a model whose provider ignores `transport`, or a Pi without the
  seam, Pi's own compaction runs unchanged; a provider failure during the SSE
  summary surfaces as one `session_compact_failed` with the history intact.

- `coop sync` no longer re-injects `fabric-cicd` and `pyodbc` into the Fabric
  CLI environment on every run (#186). A library already at its manifest pin is
  left alone, so a converged sync makes no `pipx inject` call and needs no
  network; only a missing or drifted library (or `fabric-cicd` under `--edge`)
  is re-injected. When pip does fail, the warning now carries pip's last
  `ERROR:` line instead of hiding it, so a transient download failure no longer
  reads as an unexplained sync failure.

- `coop sync` from a PowerShell 7 window. `coop.cmd` starts Windows PowerShell
  5.1, which inherited pwsh's `PSModulePath` and could not load `Get-FileHash`,
  so the lockfile comparison errored, the shipped lock was skipped and sync still
  printed `✓ sync complete.` (seen on the development VM, 2026-10-01). The lock
  hashes now go through .NET (`Get-CoopFileSha256`), and `coop.cmd` clears
  `PSModulePath` so 5.1 rebuilds its own module path.
- `coop install` convergence on Windows (#213). The Pi and pipx install units run
  in a background job that sees none of the installer's variables, so a drifted
  Pi was reported `pi present — no manifest pin` and never converged, pipx tools
  installed without their `==pin`, and `--edge` never upgraded an existing Pi or
  tool. The units now receive the edge flag, package and pinned spec as
  arguments, and a Fabric CLI unit that did not converge no longer gets the
  Python runtime injected into the wrong venv.

### Removed

- The POSIX product path (master plan S1, row 7). coop is one implementation, in
  PowerShell: `bin/coop.ps1`, `lib/common.ps1` and `scripts/*.ps1`, launched by
  `bin/coop.cmd`. `lib/common.sh` and the bash lifecycle scripts (`install.sh`,
  `update.sh`, `sync.sh`, `doctor.sh`, `uninstall.sh`, `sync-knowledge.sh`,
  `support-center.sh`, `check-context-budget.sh`, `test-pi-matrix.sh`,
  `migrate-from-pi-analytics-agent.sh`, the `ado-*` and `fleet-digest` wrappers)
  are gone, and so is the bash/PowerShell parity gate (`scripts/check-parity.sh`):
  `scripts/check-bom.sh` keeps the `.ps1` UTF-8 BOM and 5.1-safety checks. The
  bash test suites that only exercised the removed scripts are gone with them;
  the behavioural coverage that still applies now drives the `.ps1` files from
  `tests/run.ps1` fixtures. macOS and Linux are development checkouts for the
  logic tests, not installations: the Mac-only troubleshooting entries (split
  Node toolchains, Homebrew `fab`) and the bash 3.2 rule are retired.

### Changed

- `bin/coop` is a Git Bash forwarder: every argument goes to `bin/coop.ps1`
  under `pwsh`, `powershell.exe` or `powershell` (exit 127 with a pointer to
  `docs/install-windows.md` when none is installed). `coop release` is the one
  maintainer command that stays in bash (`scripts/release.sh`, reached through
  `./bin/coop release`); its gate now runs `tests/run.ps1` under `pwsh` when
  available and `scripts/check-bom.sh` instead of the parity check.
- `fabric_sql_query` resolves the Fabric Python through `lib/common.ps1`
  (`Get-CoopFabricPython`) on every platform: `powershell.exe` on Windows, `pwsh`
  on a macOS or Linux development box.
- CI: the macOS bash 3.2 job is retired; the `shell` job lints only the bash dev
  tooling (forwarder, release and check scripts, test harness) and runs the BOM
  check.

### Removed

- The SQL and DAX review wrappers (master plan ST1, decided by Aaron on
  2026-09-28 and 2026-09-30: no client pipeline runs them). The in-agent
  `sql_review` / `dax_review` tools, the `coop review`, `coop sql-review` and
  `coop dax-review` commands, the `coop-sql-review` / `coop-dax-review` pipx
  installs (install, update, doctor rows, `tested_with` pins, release-manifest
  pins), the two skills, their vibe pools, the CI scaffold's SQL and DAX jobs
  (`coop init --ci` now generates only the coop-data-doc lineage-docs gate and
  needs a `coop-data-doc.yml`), and the contract template's `coop_sql_review` /
  `coop_dax_review` entries are gone. Standards are enforced while coop writes:
  every SQL, DAX or semantic-model task already receives the active
  coop-standards wiki articles, and the workflow's review step becomes a
  self-check against those same articles that names any rule the change could
  not meet. `bpa_review` (Tabular Editor BPA) stays as the deterministic model
  check. `coop uninstall` still removes the two retired venvs when an older coop
  left them behind. The two CLI repositories are archived separately.
- The reviewer-discovered bundled fallback (`bundled_fallback`). It found a
  standard by running a reviewer CLI and binding its provenance, so it leaves
  with the reviewers, together with the `.coop/reviews` accepted-generation
  store, reviewer report validation and the `verify-report` / `promote-run` /
  `accepted-run` CLI subcommands. The per-domain snapshot file keeps its role as
  the resolution's content address; its header now reads "coop standards
  snapshot" instead of "reviewer-input cache". Its replacement is the bundled
  copy below.

### Added

- A bundled copy of the coop-standards wiki (`config/standards-bundle/`: the
  active articles at their wiki paths plus `bundle.json` with the source
  revision, capture time and per-article hashes), so a first run or an offline
  machine still works to the standards. Resolution order is now project
  override, canonical, stale last-known-good, bundled copy, unavailable. A
  domain served from the copy says so (`state=bundled`, the capture date and a
  "run coop sync when online" note in the agent's context; a `coop doctor`
  warning). Maintainers refresh it before a release with
  `node lib/standards-cli.mjs bundle-update <clean clone>`; `bundle-check`
  verifies it and the gate lane runs that check.
- The workflow now states the standards rule the self-check enforces: follow
  the standards; deviate only when the user has granted an exception or coop
  states a concrete reason, and say which in the summary.

### Added

- `sql_targets:` in the project contract (master plan section 8 item 1, row SQ1):
  one entry per environment (`dev`, `test`, `prod`) with a `kind`
  (`fabric_warehouse`, `fabric_lakehouse`, `fabric_sql_database`, `azure_sql`,
  `synapse_serverless`), a `server` + `database` for the kinds coop connects to
  by host, or the Fabric ids for the kinds whose host coop discovers, and a
  `default_environment` that is dev or test, never prod. `lib/sql_targets.py`
  reads and validates it (host pattern per kind, production never default,
  placeholders tolerated, credential keys rejected); `coop doctor` shows one
  Project-contract row per entry; `/setup-project` proposes the dev entry's kind
  from the machine's client platform and writes it; `.coop/project.example.yml`
  carries the shape.

- The guardrails' live-read scope follows `sql_targets:` (master plan section 8
  item 1, row SQ3). With that section in the contract, a `fabric_sql_query` call
  resolves its bounded session scope from the trusted contract snapshot: the ready
  dev or test default entry, the contract's client and the launch identity (its
  tenant must match `fabric.tenant_id` when set). The approval prompt now names
  that entry (`azure_sql/<host>/<database>`, or the Warehouse ids) instead of the
  managed Warehouse; a Warehouse named by ids shares the managed MCP grant. A prod
  default, a placeholder, an invalid entry, a missing client or a tenant mismatch
  resolve no scope, so every such read asks; mid-session contract edits never
  change the scope.

- `sql_impact`, read-only live impact tracing (master plan section 8 item 4, row
  SQ4). For one SQL object on the contract's default dev or test target it runs
  three fixed, parameterized catalog queries (dependents via
  `sys.dm_sql_referencing_entities`, references via `sys.sql_expression_dependencies`
  with a `sys.sql_modules` text check for unresolved ones, columns via
  `INFORMATION_SCHEMA.COLUMNS`) and reports each section as `ok` or `unavailable`
  with a reason, so an empty list never means "could not look". It shares
  `fabric_sql_query`'s connection path (`lib/sql_query.py` `open_connection`), runs
  without a prompt on a resolved dev/test target, asks on production or unresolved
  targets, and rejects any field beyond `object`. The `impact-analysis` prompt and
  the `coop-workflow` skill call it before any live SQL edit, then `data_doc` lineage
  for the same object. The fixed-context budget gate moves from 7000 to 7200
  estimated tokens for the new tool's compact metadata (`scripts/check-context-budget.*`).

- Verify with data (master plan section 8 item 5, row SQ5). The `coop-workflow`
  skill's live-data section and the `/slice-next` prompt now make a SQL slice's
  checks concrete: `sql_impact` for the dependents, a row count and a bounded sample
  through `fabric_sql_query` on the default dev target before the edit, the same
  queries after it, and the difference as the passing check; writes go only to dev,
  test asks first, production is never a verify target.

- Microsoft skill mapping for SQL targets (master plan section 8 item 6, row SQ6).
  `sqldw-cli` (Fabric Warehouse and Lakehouse SQL) and `sqldb-cli` (Fabric SQL
  database) are already in the pinned v0.3.18 baseline; the tool contract and the
  extending guide now say so and state that neither covers Azure SQL Database or
  Synapse serverless, where the resolved SQL standards (in context) and the
  `coop-workflow` guidance are the authority. The
  stale "`sqldw-operations-cli` deferred" wording is gone (that name no longer
  exists upstream; its guidance lives in `sqldw-cli`).

- The SQL executor reads `sql_targets:` (master plan section 8 item 1, row SQ2).
  `lib/fabric_sql_query.py` is now `lib/sql_query.py` (the in-agent tool keeps its
  `fabric_sql_query` name and contract). With a contract `sql_targets:` section it
  connects to the ready default entry: Azure SQL, Fabric SQL database and Synapse
  serverless by the contract's host (Azure SQL with a 60 s connect timeout for
  serverless auto-resume, and `ApplicationIntent=ReadOnly` when the entry sets
  `read_scale_replicas: true`), Fabric Warehouse and Lakehouse by REST discovery
  from the contract's ids. A production entry is never selected; an unconfigured or
  invalid default returns `target_invalid` before any token is minted; results
  carry a `target` summary without the host. Without `sql_targets:` the managed
  Fabric target path is unchanged. On an install with no managed Warehouse MCP
  server the launch token helper mints the SQL audience for the contract's tenant
  when the default entry is a direct kind, so the executor has an identity to pin to.

- Install-time client platform choice (master plan section 8 item 7, row SQ7;
  Aaron, 2026-09-30). `coop install --platform fabric|azure_sql|both` (or the
  first onboarding, which now asks once) saves the answer as `client.platform` in
  `~/.coop/config`; `coop onboard --platform <value>` changes it and
  `coop doctor --fix` asks once on a machine that predates the setting. The value
  is a machine default only: on an `azure_sql` machine onboarding defaults the
  Fabric and Warehouse SQL endpoint MCP servers off, the Fabric skill baseline
  stays off unless a contract sets `fabric_skills: policy: baseline` (a `fabric:`
  section alone no longer implies it there), `coop doctor` reports a missing `fab`
  as optional instead of red, and the launch sign-in check mints the SQL audience
  (`https://database.windows.net/`) instead of the Fabric and Power BI ones.
  `/setup-project` mentions the machine's platform on its Fabric question. The
  project contract still wins per repository; guardrails, approvals and the SQL
  executor never read the install choice.

- Sessions name themselves (master plan N1, row 9b). `@xl0/pi-lovely-rename`
  **0.1.5** joins the pinned extension set: after three user turns an unnamed
  session gets a short name from the session's own model (no extra key), `/rename`
  regenerates it, `/rename settings` changes the trigger, and a manual `/name`
  always wins (the extension never renames a named session). Coop's footer now
  shows the session name next to the branch, and the footer and terminal title
  pick up a rename without a restart. The naming request sends the last 60,000
  characters of the conversation, including tool-call arguments, to the same
  provider the session already uses; the trial on the development VM decides
  whether that scope stays or a coop-owned summary-only namer replaces it.
  Settings live in `~/.coop/agent/xl0-pi-lovely-rename.json`. Verified on the
  development VM: generated names show in `coop -r`'s resume list.
- The isolated extension tree is reproducible (issue #152, master plan U1).
  `config/extensions-lock.json` is npm's lockfile for the release's pinned
  extension set, resolved with pi-ai, pi-tui and the agent peer at the manifest's
  Pi. `coop sync` copies it next to the tree's `package.json` and installs with
  `npm ci`, so two machines on the same release get the same transitive
  dependency versions instead of "latest in range" on the day each one synced,
  and a bad upstream patch release no longer reaches the fleet without a coop
  release. The lock applies only when it can hold (the manifest's Pi is
  installed and the tree declares exactly the manifest's extensions); `--edge`,
  the Pi matrix and a tree carrying a personal extension still resolve live as
  before. Packages that ship their binary and declare `gypfile: false`
  (better-sqlite3 13 under pi-hermes-memory) carry that flag in their lock entry,
  because npm builds the nodes it installs from the lock and would otherwise run
  a bare `node-gyp rebuild` (it failed on the Windows VM, which has no compiler).
  A machine where the lock still fails to install falls back to the live install
  once and remembers that lock, so sync does not retry it until a release ships a
  new one. Maintainers regenerate it with `node lib/extlock.js generate` whenever
  a pin moves; the gate lane fails when the lock and the manifest disagree.

### Fixed

- coop's own footer renders again (issue #203). `pi-better-openai` 0.1.22
  defaults to `footer.mode: "replace"`, which installs its own footer on
  `session_start` and replaces coop-powerline's `⬢ Cooptimize` bar with Pi's
  built-in one. `coop sync` (run by `coop install` and `coop update`) now keeps
  that extension's `footer.mode` at `status` in
  `~/.coop/agent/extensions/pi-better-openai.json`, which is what coop's footer
  already consumes through `footerData.getExtensionStatuses()`; a deliberate
  `off` is left alone and every other key in that file is preserved. Existing
  installs pick it up on their next `coop update` or `coop sync`.

### Changed

- Power BI authoring tools (master plan U1, section 6 rows):
  `@microsoft/powerbi-report-authoring-cli` moves from 0.1.4 to **0.4.0** and
  `@microsoft/powerbi-desktop-bridge-cli` from 0.1.2 to **1.0.0**, together,
  because 0.4.0 depends on the Bridge library at `^1.0.0`. Every CLI verb the
  `power-bi-report-authoring` and `report-themes` skills call keeps its name;
  0.4.0 adds `preview` (Desktop status, reload and screenshot through the Bridge
  library), `pack`/`unpack` for Fabric report definitions, `scaffold`, `measure`,
  `text`, bookmark validation, and `.pbip` / `datasetReference` validation (new
  `PBIR_BOOKMARK_*`, `PBIR_PBIP_*` and `PBIR_DATASET_*` codes, so a report that
  validated clean on 0.1.4 can now report errors that Desktop or Fabric would
  have raised later). Bridge 1.0.0 keeps the same six commands; a reload Desktop
  accepts but does not apply now fails with `RELOAD_REJECTED` instead of printing
  `status: ok`, and `status` reports each instance's `hasUnsavedChanges`.
  `powerbi-desktop reload` still discards unsaved Desktop edits unconditionally,
  so the skills' status-first preflight stays. `coop update` and `coop install`
  install the new pins from the manifest. VM qualification (needs Power BI
  Desktop) pending.

## [0.25.0] — 2026-10-01

### Added

- Guardrails: Fabric and Azure REST writes issued from the shell now ask for
  approval like a mutating MCP call. `az rest` with a non-GET `--method`,
  `fab api -X post|patch|put|delete`, and the Fabric CLI's mutating subcommands
  (`fab deploy`, `mkdir`, `rm`, `cp`, `mv`, `set`, `import`, `assign`,
  `unassign`, `job`, `acl`, `label`, `start`, `stop`, `ln`) confirm before they
  run and fail closed headlessly. The official Microsoft Fabric skills drive item
  create/update/deploy/delete this way, outside the MCP gate. Reads
  (`--method get`, `fab api <path>`, `fab ls`/`get`/`export`) are unchanged.

### Changed

- Standards: a prompt that says PBIX, PBIP or PBIR now reaches the Power BI File
  Types article ("Convert the Sales report PBIX to a PBIP project"), the one
  coop-standards article no realistic prompt reached before. The classifier treats
  those words as "file", the way it already reads "dim" as dimension and "proc" as
  procedure; two golden rows stop being known failures.
- Simple Fabric reads go straight to the contract target. At session start coop
  now hands the agent the Warehouse/Lakehouse ids the nearest `.coop/project.yml`
  pins (`fabric.default_workspace_id`, `fabric.default_sql_endpoint`) in a hidden
  note, and the guardrails prompt plus the `team-knowledge` skill say a one-row
  query, listing, or connection check uses those ids directly — no team-knowledge
  search, memory search, skill load, or Fabric catalog discovery first. Seen on
  0.24.0: a `TOP 1` read ran two knowledge searches, a memory search, and MCP
  discovery before the query although the contract held the ids. The approval
  prompt before Warehouse SQL is unchanged.
- Microsoft skills catalog (master plan U1, the Fabric catalog row):
  `microsoft/skills-for-fabric` moves from v0.3.10 to **v0.3.18**
  (`6c11ad58c25992e5d1435ce7cd80d217d5598a31`) and the baseline now enables the
  **full Fabric skill set** (25 skills) instead of two Warehouse skills.
  Upstream v0.3.12 merged `sqldw-authoring-cli`, `sqldw-consumption-cli` and the
  deferred `sqldw-operations-cli` into one `sqldw-cli`; v0.3.17 merged the four
  Power BI report skills into `powerbi-report-cli`. A contract that allow-lists
  the old names loads nothing for them; use the new names. `microsoft/skills`
  is re-pinned to `3495f50ae0d7b69dcb19c6922db9f80aab6cf79c` (`kql` and
  `microsoft-docs` are byte-identical to the previous pin).
  - The catalog now ships a repository's **shared reference trees** (upstream
    `common/`) beside the skills, at the path their `../../common/...` links
    expect. Before this, every pinned Fabric skill linked shared files that
    the catalog never fetched. Shared trees are pinned by content hash and
    verified like skills; a generation missing one is refused.
  - `python3 lib/microsoft_skills.py check-refs` reports relative links the
    current generation cannot satisfy; `coop sync` stores the same list in
    `fetch-state.json` and `coop doctor` shows the count. Upstream's
    `mcp-setup/` guide is deliberately left out (Coop manages MCP itself).
  - The per-skill size cap rises from 750 KB to 1.5 MB for
    `powerbi-report-cli` (88 Markdown files, ~1.04 MB); the 500 KB per-file cap
    is unchanged.
- `pi-hermes-memory` moves to **0.9.9** (master plan U1, section 6 row). On Windows,
  0.7.17 could not run its own helper process: it launched `pi` through Pi's `exec`,
  which spawns without a shell, and `pi` is only an npm `.cmd`/`.ps1` shim there. So
  memory consolidation, background review, correction save and session flush all
  failed silently with `exited with code 1: unknown error`, and once a memory file
  reached its 5,000-character limit every new save was rejected (seen on Aaron's
  client VM on 2026-09-30, all four stores full). 0.9.9 resolves `pi.cmd` and starts
  `node` with Pi's `cli.js` directly, runs those jobs in-process first, lets
  policy-only saves exceed the Markdown cap instead of failing, raises the
  consolidation timeout to 180 s, warns in the session when an automatic
  consolidation fails, and adds `/memory-pin` for rules the agent must not rewrite.
  Existing memory files are read as before (same storage root under
  `~/.coop/agent`). VM-qualified 2026-10-01.
- `@azure-devops/mcp` moves to **2.10.0** (master plan U1, section 6 row). Read-only
  check of both published packages: the same 37 tool names, the same domains (coop
  still passes `core work work-items search`), and `--authentication azcli`
  unchanged, so the generated `azure-devops` entry is the same apart from the pin.
  2.10.0 updates `@azure/identity` and `@azure/msal-node` and adds
  `@azure/msal-node-extensions` and `open` for its own interactive sign-in, which
  coop does not use. `coop sync` regenerates the entry. VM-qualified 2026-10-01
  (one work-item query through the MCP).
- `mcp-remote` is gone (master plan U1, section 6.2). It only bridged the Microsoft
  Learn MCP, and `learn.microsoft.com/api/mcp` is unauthenticated Streamable HTTP
  that `pi-mcp-adapter` speaks directly. The generated `microsoft-learn` entry is now
  `{"url": "https://learn.microsoft.com/api/mcp", "auth": false, "lifecycle": "lazy",
  "requestTimeoutMs": 60000}`, the same shape as `fabric-sqlendpoint`, and like that
  entry it is replaced wholesale on every `coop sync`, so a coop-managed entry that
  still carries the old `npx mcp-remote` command line migrates on the next sync. The
  package leaves `config/release-manifest.json` and the Microsoft skills manifest's
  dependency list; `coop doctor` and the guardrails already treated the Learn server
  by name, not by package. VM-qualified 2026-10-01 (a live tools-list through the
  adapter).
- Vibes: seven new working lines (four crew lines in `coop-internal`, three
  client-safe classics in `professional`), and a `{user}` placeholder that
  `coop-powerline` fills from the COOP profile name, else the OS login, else `Dave`.
  Tips now cover the commands added since the last pass (`/setup-project`,
  `/standards-status`, `/coop-live-read`, `/coop-approvals`, `/share-learning`,
  `/mcp-adapter`, `/export`, `/resume`, `/session`, and the pi-hermes-memory 0.9.9
  commands `/memory-insights`, `/memory-pin`, `/memory-preview-context`,
  `/memory-consolidate`, `/memory-switch-project`) and per-repo skill enablement
  via `.coop/project.yml`; the vague skill-load-conflicts tip is gone. The vibes
  test now also checks `tips.txt`, the new commands, and keeps `{user}` and
  profanity out of the client-safe tips.
- `@microsoft/fabric-mcp` moves to **1.4.0** (master plan U1, section 6 row). Checked
  offline against both binaries: in coop's `--mode namespace`, 1.4.0 lists no tools
  at all unless each namespace is named, where 1.3.0 listed its four routers by
  default. The generated `fabric` entry now passes `--namespace docs --namespace
  onelake --namespace core --namespace datafactory`, so both versions expose the same
  four routers (`docs`, `onelake`, `core`, `datafactory`) with the same commands.
  1.4.0 spells its commands in kebab-case (`docs_workloads` is now
  `docs_list-item-types`, `docs_workload-api-spec` is `docs_item-api-spec`, and the
  `onelake_*` commands use hyphens); the guardrails already classify both spellings,
  and `onelake_get-principal-access`, a read the lists had missed, now passes
  without a prompt. `coop sync` regenerates the entry. VM-qualified 2026-10-01 (a
  live `docs` and `onelake` router call).
- `@juicesharp/rpiv-ask-user-question` moves to **2.12.0** (master plan U1, section 6
  row). The tool the setup wizards call is still `ask_user_question`, with the same
  parameters and the same answer envelope, and cancelling still returns the single
  "User declined to answer questions" line. Since 1.20.0: every question ends in a
  `Type something.` free-text row (the "Chat about this" row and its `kind: "chat"`
  answer are gone); `n` adds a note to any question, or a global note on the Submit
  tab; `Ctrl+]` collapses the dialog to read the transcript (`collapseKey` in
  `~/.config/rpiv-ask-user-question/config.json`, `"off"` disables it); non-interactive
  runs drop the tool from the model's list instead of failing every call; RPC hosts get
  their native dialogs; and a dialog that fails to load reports
  `session_load_failed` / `stale_module_cache` and asks the model to fall back to chat
  rather than counting as a decline. The plan named 2.11.0; 2.12.0 (published
  2026-09-30) differs only in declaring `typebox` as a peer again, so the extension
  shares Pi's own copy. Peers unchanged, no native code. VM-qualified 2026-10-01
  (`/setup-project` and `/setup-docs` dialogs, `Esc` cancellation).
- The test gate runs unchanged on a developer Mac. Test fixture roots resolve to
  their real path, since macOS keeps the temp dir under the `/var` -> `/private/var`
  symlink that the standards storage-root check rejects, and the standards
  `doctor-lines` / `coop doctor` / Support checks run with a PATH that carries no
  installed `coop-sql-review` / `coop-dax-review`, so a machine with the reviewers
  installed no longer reports `bundled_fallback` where CI expects `unavailable`.
  Tests only; no runtime change.
- Docs: master plan revision 3.7 is a status update only. Row 9 (U1) records
  Pi 0.87.1 + `pi-mcp-adapter` 3.3.0 as done at tag v0.24.0 (VM run passed,
  Warehouse approval prompt verified live) with #175 and #176 in review as
  drafts and #170 held; row 7 records S5 merged (#161). No scope or order change.

### Fixed

- Guardrails: a Fabric or Azure DevOps write called through pi-mcp-adapter's
  **direct tools** now asks for approval like the proxied call. The adapter can
  register every server tool as `<server>_<tool>` (`directTools` on a server
  entry, which its `/mcp-adapter` panel can switch on); such a call carries no
  `{server, tool, args}` envelope, so `fabric_onelake {command:
  onelake_create-directory}` or `azure-devops_wit_work_item_write` reached the
  server with no prompt (found on the VM during the v0.25.0 acceptance run; the
  same shape on 0.24.0). The guardrail now resolves a managed server's direct
  name to its server and remote tool, so Fabric router commands, deletes and
  name-based mutations are classified the same way on both paths, and
  `coop sync` writes `directTools: false` on every managed command server (a
  user-added `true` is switched back off, as `scriptMode` is). Reads are unchanged.
- `coop doctor` no longer reports the cached standards as degraded just because the
  15-minute freshness window expired since the last launch. Doctor never refreshes,
  so on an install last launched hours ago the sync row now reads `stale @ last
  checked N min ago; standards refresh at every coop launch, or now with: coop sync`
  and the domain rows stay green as "last known good @ <revision>". A refresh that
  actually failed reads `failed` with the reason, and every last-known-good row is
  then a warning as before. `/standards-status` JSON gains `last_attempt_ms`,
  `last_attempt_ok` and `detail`.

- Machines whose only Python is 3.14 no longer get a Fabric CLI they cannot fix.
  The Python prerequisite row (install and `coop doctor`) now passes with any pipx
  that can fetch a standalone Python (1.5+, both flag spellings; it accepted only
  the 1.12+ spelling before) and counts a pipx that is installed but not on PATH
  yet, as the pipx row already did. `coop doctor --fix` builds the Fabric CLI with
  the same interpreter plan as install and update — a local Python 3.10–3.13, or
  pipx's standalone 3.12 — instead of a bare `pipx install` that inherited 3.14
  and failed, and it rebuilds an existing Fabric environment that runs 3.14
  (re-injecting `fabric-cicd`). On Windows, when pipx is too old to fetch a
  Python, the row prints the admin-free repair (`python -m pip install --user
  --upgrade pipx`) instead of a winget Python install, and
  `coop install --prereqs auto` runs it. Bash and PowerShell in parity.
- `coop_version_lt` read a two-part version `X.Y` as `X.Y.Y`, so Python 3.14.2
  counted as older than 3.14 and passed the Fabric check it should have failed
  (and 3.10.5 counted as older than 3.10). Missing parts now read as 0.
- `coop install --prereqs auto` ran a two-step fix (`a then b`) as the single
  command `ab`: the newline that split the steps was lost inside a heredoc.
- `coop doctor` no longer reports a pipx environment as "stale/corrupt" when the
  executable it resolved on PATH is not the pipx one. A `pip install` copy, another
  tool manager's shim, or a leftover launcher earlier on PATH (a teammate's
  `coop-data-doc` reported 1.1.1 while the pipx venv held 1.2.0) is now a PATH
  shadow: the row names the resolved path and both versions, and the hint says to
  remove that copy or put pipx's bin dir first on PATH. The old hint,
  `pipx install --force`, rebuilt a venv that was never wrong and could not clear
  the row. When pipx has no copy at all, the row says so and leads with the pinned
  `pipx install`. The "Standalone Coop tools" section no longer gives such a copy a
  green tick. When pipx has the venv but nothing answers on PATH, the row says
  "not on PATH" with an `ensurepath` / `reinstall` hint, and a launcher that runs
  but prints nothing is named with its path, instead of the old catch-all
  "produced no version" with a `--force` hint. Genuine metadata/CLI disagreement
  inside the pipx venv is unchanged.
- A coop installed into a redirected profile (HOME / USERPROFILE / LOCALAPPDATA /
  APPDATA pointed at a sandbox folder, as the acceptance harness and the VM
  runbooks do) no longer spills onto the real account. `coop install` wrote the
  "coop" Desktop and Start Menu shortcuts through the Windows shell folders, so a
  sandbox install rewrote the real shortcuts to point at the sandbox, and it
  appended the sandbox launcher folder to the real user PATH in the registry.
  Shortcuts now land in the redirected profile's own Desktop and Start Menu, the
  persistent user PATH is left alone (the launcher is on PATH for that run only,
  and the install says so), and `coop update` / `coop uninstall` look in the same
  folders. A normal install still uses the shell folders, so a OneDrive-redirected
  Desktop keeps working. Windows only; the bash installer never had the problem.

## [0.24.0] — 2026-09-30

### Changed

- Pi moves to **0.87.1** and `pi-mcp-adapter` to **3.3.0** (master plan U1, the
  first dependency row). They move together because adapter 2.34.0 does not
  accept pi-ai 0.87. Pi 0.99 stays out of reach: adapter 3.3.0, the newest,
  still caps pi-ai at `^0.87`.
  - Adapter 3.0 stopped reading `<agent dir>/mcp.json`, which Pi's own MCP
    support owns from 0.99. Coop now generates `~/.coop/agent/mcp-adapter.json`
    (same format).
  - `coop sync` migrates once: servers, settings and `_coop` ownership carry
    over, and the old coop-owned `mcp.json` is removed. A legacy file coop
    doesn't own is left alone, and an unreadable one never blocks generation.
  - The generated config also sets `settings.allowInstall: false`, so the agent
    can't persist new remote MCP servers.
  - Every consumer follows: `sync`, `onboard`, the launch token helper
    (`bin/coop`, `bin/coop.ps1`), the Warehouse grant resolver in the guardrails,
    `lib/fabric_sql_query.py`, doctor's config discovery, and the Pi matrix.
  - The adapter's `/mcp` command is now `/mcp-adapter`.
  - Coop still launches the adapter with `PI_MCP_CONFIG_MODE=exclusive` (#165);
    in 3.x that reads only `~/.coop/agent/mcp-adapter.json`, so a work repo's
    `.mcp.json` is never read (3.x would otherwise hold it until the project is
    trusted and each server approved).
  - `coop doctor` (both platforms) checks only that file, the one the adapter
    reads. Before, it checked the first MCP file it found, starting with the
    current folder's `.mcp.json`. It now names a work repo's `.mcp.json`,
    `.pi/mcp-adapter.json` or `.pi/mcp.json` as not used.
  - Qualified locally with `scripts/test-pi-matrix.sh 0.87.1` against real npm
    (24 passed, 0 failed; the live model turn needs credentials) and on a
    Windows VM on 2026-09-30 (`test-pi-matrix.ps1`: 20 passed, 0 failed; sync,
    doctor and the `mcp-adapter.json` migration verified; a real session showed
    the system prompt projected once per turn, a single footer working
    indicator, `/mcp-adapter` listing only coop's servers, and a Fabric read
    with no prompt). The approval-gated Warehouse read was not exercised there
    (no SQL endpoint in that sandbox).
- Docs: `docs/install-windows.md` no longer describes the **coop** icon as a chat
  window that can't show the model sign-in, or a separate **coop (terminal)** icon;
  `docs/onboarding.md`'s ground rules say MCP changes ask first instead of "read-only
  by policy" (#160 follow-up).
- The browser chat (`coop web`) is removed (master plan S5; Aaron dropped the web
  on 2026-09-30). The installable desktop app in the plan's last phase replaces it
  and uses the unchanged `coop launch-spec --json`.
  - `coop web` now prints that it was removed and starts coop in the terminal,
    so old habits and shortcuts keep working. On Windows it also restores the
    console window that the old shortcut minimized.
  - The Windows **coop** shortcut opens the terminal agent. `coop update`
    rewrites existing shortcuts and removes the separate **coop (terminal)** one.
  - Removed: `web/`, and the web bridge, protocol, diff-model, stub-pi and web
    launch tests, including the web phases of `tests/fabric-mcp-launch.test.sh`.
    The terminal launch phases are unchanged.
- Approved edits can last for the session (#156). The approval prompt for an MCP
  edit offers **Allow once**, **Allow <server> edits for this session** or
  **Decline**, so a multi-step Fabric, Power BI or Azure DevOps change asks once
  instead of on every call.
  - A session approval covers that server's later create, update, write, upload,
    publish and refresh edits until `/new`, exit, or `/coop-approvals revoke`.
  - Deletes and drops, and anything that names prod or production, still ask every
    time.
  - For the managed Warehouse, a single dev/test `INSERT`, `UPDATE`, `CREATE` or
    `ALTER` can use its session approval. `DELETE`, `DROP`, `TRUNCATE`, `MERGE`,
    `EXEC`, permission changes and batches still ask.
  - Headless runs still fail closed, `mcpScript` stays blocked, and every decision
    is audited. `/coop-approvals status` shows what is approved.
- coop can edit semantic models after approval (#159). The Power BI Modeling MCP
  now starts `--readwrite`, and the guardrail reads each call's
  `request.operation`, because the server names its tools by object
  (`measure_operations`, `table_operations`, …) rather than by verb.
  - Reads run without asking: `Get`, `List`, `ExportTMDL`, connecting, traces, and
    DAX queries (which keep the live-read rules).
  - Edits ask: `Create`, `Update`, `Rename`, `Move`, refreshes, perspective and
    hierarchy changes, `Commit`, and exports to a folder or file. Choosing
    **Allow powerbi-modeling-mcp edits for this session** covers the rest of the
    task (#156).
  - These ask every time, with no session option: every `Delete` operation,
    `ImportFromTmdlFolder` / `ImportFromBimFile` (they replace the model),
    `DeployToFabric`, unknown or missing operations, and anything naming prod or
    production. Edits name only a connection, so once a session connects the
    server to anything naming prod or production, every later model edit in that
    session asks.
  - `coop doctor` reports `started, read-write; coop asks before each edit` and no
    longer warns that a missing `--readonly` is accidental; `--readonly` stays a
    supported stricter choice.
  - Verified against the real 1.0.0 server in read-write mode: it loaded a TMDL
    folder, created and updated a measure through `request.operation`, and
    `ExportToTmdlFolder` wrote it back to the file. Aaron shipped this ahead of
    the Windows VM check (Power BI Desktop and a PBIP, and a declined edit that
    changes nothing), which follows the release.
- Power BI Modeling MCP moves from 0.5.0-beta.12 to **1.0.0** (U1), now named
  the Power BI Authoring MCP by Microsoft.
  - 1.0.0 refuses every tool until its EULA is accepted. Aaron accepted
    Microsoft's EULA for Cooptimize on 2026-09-30, so coop's generated server
    entry adds `--accept-eula`, which applies per process and persists nothing.
  - Checked against the 1.0.0 binary: `--readonly` registers its tools in
    ReadOnly mode, and `--start` alone defaults to ReadWrite. coop now runs it
    `--readwrite` behind the operation-aware guardrail above (#159).
  - Other upstream changes since beta.12:
    - a local application folder renamed with automatic migration (coop does not
      reference it)
    - durable local audit logs under
      `%LOCALAPPDATA%\Microsoft\powerbi-authoring-mcp\Logs`, kept seven days
    - `dax_query_operations` returning up to 1,000 rows by default
  - The Windows VM check follows the release (see #159 above).
- `coop update --check` shows the repository move first (#107): `repo (coop-agent)
  v0.23.5-21-gabc1234  would move to release v0.23.6`, `... no newer release`, or the
  hold, local-commits or missing-origin state with its fix. It uses the same local
  helpers as step 1 and doctor, with no fetch, so `--check` still changes nothing.
- Tests and CI run in two lanes (T1, #96). `bash tests/run.sh` and `tests/run.ps1`
  now run the gate lane by default: deterministic logic tests with no sleep, poll,
  PTY, marker file, hang fixture or network, and no fixture that touches the
  checkout. Both runners give every gate test a temp home (`HOME`, `USERPROFILE`
  and the Coop, Pi and standards locations).
  `COOP_TEST_EXTENDED=1 bash tests/run.sh` adds the extended lane (the timing and
  process fixtures); the two lanes together are the previous full suite, and no
  assertion was removed or loosened. `ci.yml` runs the gate lane on every PR and
  push to `main` (ubuntu, Windows Git Bash, Windows PowerShell 5.1) with a
  read-only token, per-job timeouts, and a newer PR push cancelling the older run,
  and ends in one `gate` job that fails unless every other job succeeded. The new
  `extended.yml` runs the extended lane nightly and on demand (Actions -> extended
  -> Run workflow, any branch). The Pi compatibility matrix moved to
  `pi-matrix.yml` and runs nightly, on demand, and on a PR that touches Pi
  alignment (`scripts/sync.*`, `lib/_extdeps.py`, `config/release-manifest.json`,
  `extensions/**`, `scripts/test-pi-matrix.*`,
  `tests/guardrails-pi-runner.test.mjs`). `coop release` (bash and PowerShell)
  runs both lanes before it tags. Duplicate checks are gone: the focused Windows
  knowledge-search job (that test runs in the Windows Git Bash gate),
  `tests/bom.test.sh`, and the BOM section of `tests/run.ps1`;
  `scripts/check-parity.sh` is the one BOM check and now also checks that
  `bin/coop.ps1` and `scripts/sync-knowledge.ps1` start with a comment line after
  the BOM. Eight test files that nothing ran are wired into the gate lane:
  `fleet-digest`, `install-pipx-path`, `missing-common-guard`, `knowledge-read`,
  `knowledge-retrieve`, `knowledge-sources`, `support-center` and `tool-result`.
  The Windows terminal-workstation acceptance run still runs `tests/run.ps1` in
  both lanes, and `tests/run.ps1` now fails instead of reporting a pass when an
  error stops it before its last section. Lanes, fixture rules and the CI
  workflows are documented in `docs/ci.md`.
- The extended lane runs every terminal-workstation acceptance test (#133). It
  used to select 8 of the file's 39 tests by name, and no lane or workflow ran
  the other 27. `tests/run.sh` now runs the whole file. Tests that need pwsh
  skip themselves without it, and the native Windows lifecycle test runs only on
  Windows. `tests/run.ps1` keeps its subset so Windows doesn't run the file twice.
  The ubuntu extended job installs `jsonschema` 4.25.1, as the Windows jobs do,
  because the file treats the receipt schema validator as mandatory.
  Running it on Windows exposed a hang: the certification Python resolver
  executed whatever file `CERT_PYTHON` named, so a document such as `README.md`
  opened with its associated app and never returned. On Windows the resolver now
  refuses anything but an `.exe` before running it, and each resolver probe in
  the test is bounded to 2 minutes and names its `CERT_PYTHON` when it overruns.
  Like its neighbours, that test now skips itself where pwsh is not installed,
  so `COOP_TEST_EXTENDED=1 bash tests/run.sh` (and `coop release`) passes on a
  maintainer machine without PowerShell 7.
- The extended test lane no longer touches your real home or this checkout (#135).
  `tests/run.sh` keeps the gate lane's temp home for the extended block, except
  `home-guard`, which checks the real home on purpose. The fixtures that run
  doctor, update or a launch (`doctor`, `inventory`, `first-run`) work on a copy
  of the tree without `.git`, so doctor's daily fetch can't reach this checkout.
  `fabric-mcp-launch` pre-writes a fresh fetch stamp, and `update-guard` and
  `review` sandbox their own home. `review` used to write the real
  `~/.coop/standards`. The runner now fails if a test changed the caller's
  `~/.coop`, `~/.azure`, or this checkout's `HEAD`, refs or `FETCH_HEAD`.

- MCP: `powerbi-mcp-server` is retired (#93). It silently ignores `--readonly` and
  exposes `refresh_dataset` (a write that triggers a dataset refresh on the client
  tenant), which coop's guardrails do not classify as a mutation, while coop
  documented it as read-only. Coop no longer generates the `powerbi` MCP entry, and the
  `powerbi-mcp-server` pin is gone from the release manifest. `@microsoft/powerbi-modeling-mcp`
  (`--start --readonly`) is the only Power BI MCP. `coop sync` removes the `powerbi`
  entry coop generated (or its old `TODO-`/`@latest` placeholder); a `powerbi` entry
  you added yourself is left in place, and `coop doctor` (both platforms) warns about
  any `powerbi-mcp-server` entry and names the reason. The bundled contracts and both
  project wizards no longer write the `mcp.powerbi` block (`readonly_flag: true`); an
  existing contract keeps it untouched. `coop onboard` no longer asks "Enable Power BI
  MCP?", no longer lists it as enabled or omitted in the review summary, and no longer
  tells you to set a tenant for it; a saved `integrations.power_bi` value is dropped
  the next time onboarding saves the config.

- `coop update` follows release tags instead of the head of `main` (H5, #78). Step 1
  fast-forwards the coop-agent checkout to the newest `vX.Y.Z` tag on `main` that is
  ahead of it and never moves a checkout backwards, so merges to `main` reach teammates
  only through a tagged release, and the tools pin to that release's manifest. rc tags
  and tags off `main` are ignored. A branch that does not track `origin/main` is a hold
  that default update leaves alone (a per-machine pin); a renamed branch that tracks
  `origin/main` still follows releases. `--edge` is unchanged as the maintainer channel
  (head of `main` plus latest upstream) and now re-attaches a detached checkout to
  `main` when that loses nothing; `coop install --edge` stays tools-only. The doctor
  repo row and the daily launch notice count against the release the update would move
  to ("N commit(s) behind release vX.Y.Z"), so a checkout ahead of the newest release
  is no longer nudged. The doctor row shows `git describe`, and step 1 and doctor name
  the states the update cannot move (hold, local commits, no `origin/main`, no `origin`
  remote) with the command that fixes each. Doctor's newer-than-manifest hints now say to pin back with
  `coop update` (maintainers: `coop update --edge`). The update that installs this
  release still runs the old updater and pulls the head of `main` once; later updates
  follow tags.

- `coop version` and `coop doctor --publish` name the commit a machine runs (#108).
  `VERSION` reads the same at a release tag and at every commit past it, so machines on
  different commits past `v0.23.5` looked identical. In a git checkout, `coop version`
  (both launchers) now prints the same `git describe` as the doctor repo row, for example
  `coop 0.23.5 (v0.23.5-21-gdf91630)`; a copy that is not a git checkout still prints
  `VERSION` alone, with no error. The `doctor --publish` snapshot adds `coop_describe`
  next to `coop_version` (empty for a non-git copy), and the fleet digest shows it in the
  Versions column (Markdown and HTML); snapshots published by older versions render as
  before. This corrects the master plan's H5 note that the version report already
  carried the SHA.

- Docs: new one-page [Install coop on Windows](docs/install-windows.md) for teammates
  (master plan H6, #79). Its steps are the installer's prerequisite checklist in the
  order and wording the installer prints, then a full clone moved to the newest
  release (v0.23.6 or later; before that tag it stays on `main`), `Install coop.cmd`,
  a new terminal and `coop`, and what the Azure and model sign-ins look like. The
  README's Windows section is now that link plus the execution-policy and new-terminal
  notes; its launcher, project-setup and zip-copy notes moved to the install table,
  Commands and Updating sections.

- Standards: the wiki's own front matter now widens the prompt classifier (#88). A
  task that names a layer the domain's articles carry (silver, gold, report) or every
  word of an article's technology (fabric warehouse) selects that domain too, so
  "fix the silver indexing on the fabric warehouse table" reaches Silver Indexing and
  Fabric Warehouse Target instead of only the empty `fabric` domain. Decided by the
  cached wiki metadata; no new regex vocabulary. Model, lakehouse-only, and non-task
  prompts classify as before.
- Standards: the legacy self-authored `manifest.json` fixture seam is gone (#83).
  `lib/standards.mjs` no longer carries the `manifest.json` branch, `validateManifest`,
  `syncCanonicalLocal`, or the `fixtureRoot`/`staleRoot` test-only options, and
  `config/standards-registry.schema.json` (which validated that fixture, not the
  registry) is deleted. The Revision 9 suite now runs against a git-backed wiki
  fixture shaped like the real `cooptimize/coop-standards` repository, refreshed into
  the generation cache the way `coop sync` does. Every boundary assertion is kept
  (hash mismatch, path escape, symlink, dirty checkout, stale/bundled/unavailable/auth
  states, immutable snapshots); the assertions that only exercised the legacy shape
  (schema validation, local-sync bad hash) are covered by the live-sync suite's fault
  and corruption cases. No runtime behavior change for the wiki reader.
- Docs: master plan revision 3.4 sharpens Phase 5 (Azure SQL breadth): the four
  non-Fabric-warehouse target kinds and their host patterns, Azure SQL serverless
  compute tier versus Synapse serverless SQL pool, the connect-timeout and
  `ApplicationIntent` rules, and the three fixed parameterized catalog queries the
  live impact tracing uses.
- Docs: master plan revision 3.3 adds the Phase 3 pre-qualification (sections 6.1
  and 6.2): Pi 0.87.1 needs no extension source change and lists the exact pin and
  fixture edits; `pi-mcp-adapter` 3.x stops reading `mcp.json`, so coop's generated
  file becomes `mcp-adapter.json`; the exact `mcp-remote` replacement entry and its
  offline proof test; `powerbi-mcp-server` is dropped now (#93).
- Docs: master plan revision 3.2. H3 rewritten to what PR #85 shipped (coop reads
  the coop-standards Obsidian wiki directly); register rows moved to `merged`/`in
  review`/`in progress`; new H2b row (#91) for tenant-pinned token minting; rules
  added against improving retired surfaces and against timing fixtures in the PR
  gate; who moves register rows after a merge.

- Standards (H3): Coop reads the `cooptimize/coop-standards` Obsidian wiki directly.
  Every Markdown article with front matter and `status: active` is a standard. Articles
  map to Coop's SQL, DAX, and semantic-model domains by their `domain`/`artifact` front
  matter, and a new wiki domain resolves without a Coop release. Tasks receive whole
  articles, chosen by layer, artifact, technology, and title against the prompt, each
  with path, SHA-256, and repo revision. A task no article matches gets the domain's
  core-layer articles (for example `layer: semantic_model`), or a list of the domain's
  articles when it has none, never whichever files sort first. A byte-order mark before
  the front matter no longer hides an article. Two articles with the same `id` (an
  Obsidian "Make a copy") are both kept and reported by `coop doctor`, `coop sync`, and
  `/standards-status` with both paths. Coop no longer reads `standards.yml`,
  `standards/*.md`, or `scripts/assemble.py` (they stay in that repo for older clients),
  so the Silver Indexing, Schema Derivation, and Schema Manager articles, which the
  assembly skipped, now reach Coop. The SQL/DAX reviewers get a reviewer-input copy of
  the domain's articles built in Coop's own storage. Cached standards from earlier
  versions are re-fetched on the next sync. `config/standards-registry.json` is the only
  copy of the registry (the duplicate in `lib/standards.mjs`, the frozen domain list, and
  the anchor-commit/archive-hash pins are gone). Project overrides accept the nested
  `standards.<domain>.path` shape alongside the scalar one, at any consistent indent,
  and `coop init`, `/setup-project`, and the bundled contracts document it in a comment
  (no active override by default). Upgrade note: a review run accepted against the
  canonical standards before this update is bound to the `standards.yml`-era cache
  (schema-1 index), which no longer verifies, so the first `coop review --compare`
  afterwards reports no previous review and becomes the new baseline. This is not
  fixed in code because the SQL/DAX reviewers are being retired from Coop (master plan
  section 7, ST1).

- Docs: adopted the ordered [Coop master plan, revision 3.0](docs/COOP_MASTER_PLAN.md).
  It keeps the Windows-terminal plan's intention and reorders execution: rollout
  hotfixes first (installer prerequisite gate, automatic Azure sign-in, project
  contract aligned with the Cooptimize standards repos), then test right-sizing,
  Windows-first simplification, dependency reconciliation, standards alignment,
  Azure SQL breadth, common-workflows first run, the minimal beta channel, and last
  an installable Electron desktop. Revision 3.1 adds release-tag updates for
  `coop update`, a one-page Windows install doc, the fresh development VM as the
  qualification machine (the beta channel becomes conditional for a seven-person
  team), `pi-lovely-codex` evaluated whole against `pi-better-openai`, and the
  agent working model. Revision 2.0 stays as the per-package reference.
  Documentation only; no runtime change.

### Fixed

- Fabric MCP creates, uploads, pipeline runs and deletes ask again (#171). coop
  runs `@microsoft/fabric-mcp` in namespace mode, where four router tools
  (`onelake`, `core`, `datafactory`, `docs`) carry the operation in a `command`
  argument. The guardrails checked only the router's name, so a call such as
  `onelake` with `command: "onelake_delete_file"` ran with no prompt (v0.23.5 too).
  - The guardrails now read `command` and check it against the pinned server's
    own command list.
  - A known write is an edit that the per-server session approval can cover.
    Deletes always ask, and so does any command coop doesn't know.
  - Reads, `learn: true` and calls without a command pass; the server only lists
    its commands for those.
  - Row reads (`datafactory_execute-query`) and downloads still ask under the
    live-read rules.
- A work repo can no longer add or redefine coop's MCP servers (#165). Without
  `PI_MCP_CONFIG_MODE=exclusive`, pi-mcp-adapter 2.34.0 also merged the current
  repo's `.mcp.json` and `.pi/mcp.json`, ancestor configs and other tools'
  imported configs, so a project entry could add a server or replace a managed
  one such as `fabric`, and its command ran the first time the model used it.
  Both launchers now set `PI_MCP_CONFIG_MODE=exclusive`, so MCP servers come only
  from `~/.coop/agent/mcp.json`, which keeps the servers you added yourself. The
  `coop launch-spec --json` env carries it too.
- Pi's optional `powershell` tool asks before every command (#166). It is off by
  default, but user or trusted-project settings or `--tools` can turn it on, and
  the guardrails' shell checks (secret files, source commits, destructive
  commands) parse bash only, so a PowerShell command ran with none of them. Each
  one now shows the command and asks, with no session approval; headless runs
  are blocked; the audit records a fixed label, never the command.
- A fresh install no longer counts Pi's empty `{}` auth.json as a model login
  (#167). Pi writes `{}` on startup, and coop treated any non-empty auth.json as
  signed in, so the installer's sign-in step could close within seconds before
  the user signed in, and `coop doctor` and the launch login handoff believed a
  login existed. Now only a stored provider credential counts, in bash (with or
  without Python), PowerShell, the sign-in watcher and `coop doctor`, which
  checks both coop's and the shared `~/.pi/agent` auth.json.
- Guardrails ask before more Fabric MCP mutations (#154). The mutation check
  matched no verb in `onelake_upload_file`, `onelake_modify_diagnostics`,
  `onelake_modify_immutability_policy` or `onelake_reset_shortcut_cache`, or in
  Fabric MCP 1.4.0's `datafactory_run-pipeline`, so those ran without approval.
  The verb list adds `upload`, `modify`, `reset`, `upsert`, `insert`, `merge`,
  `move`, `import`, `restore`, `cancel` and `assign`. Running, triggering or
  starting a pipeline, job, notebook, dataflow or Spark job also asks first. A
  plain `run`/`execute` stays out, so SQL reads keep their live-read rules and
  don't get a second prompt. `tests/guardrails.test.mjs` now pins the Fabric MCP
  1.3.0 and 1.4.0 tool inventory as must-ask and must-not-ask.
- Users only get the release's tested versions (#151):
  - `coop doctor --fix` installs `coop-data-doc`, `coop-sql-review` and
    `coop-dax-review` at their manifest pins; it used to install PyPI's latest.
    The Fabric CLI repair no longer falls back to an unpinned `ms-fabric-cli`. A
    tool with no pin fails with "run: coop update".
  - The Power BI/Fabric authoring tools install drops its `npm update -g`
    fallback, which ignored the version and moved the tool to latest. A tool with
    no manifest pin fails instead of installing unpinned.
  - Hints no longer recommend `pi-coding-agent@latest`, an unversioned
    `npm install -g @earendil-works/pi-coding-agent`, `pipx install
    ms-fabric-cli`, or `uv tool install`. They say `coop install` / `coop update`,
    or print the pinned version.
  - A new gate test keeps `@latest` and `npm update -g` out of product code, and
    checks that the manifest holds only exact versions.
- `coop sync` no longer lets npm install the newest Pi into coop's extension tree
  (#122). Several extensions declare `@earendil-works/pi-coding-agent` as a peer,
  and coop's own convergence and realignment installs let npm auto-install peers,
  so the tree got whatever npm's `latest` said. On 2026-09-29 that was 0.99.1,
  fetched 16 seconds after it was published, which failed CI with E404, far
  past the tested pin. `lib/_extdeps.py` now pins the agent peer to the running Pi's
  version in the same npm `overrides` block as pi-ai and pi-tui. It treats any
  other agent version in the tree as skew, so sync's realignment replaces it. The
  convergence helpers in both twins write that pin before their own npm install.
  `pi install` was never affected: Pi passes `--legacy-peer-deps` for its managed
  installs. The Pi matrix now fails if the tree holds an agent other than the
  runtime's version, and a new gate test covers the pin.
- bash and PowerShell agree that a git worktree is a checkout (#106). bash tested for a
  `.git` directory and PowerShell for any `.git`, so in a linked worktree (where `.git`
  is a file) bash skipped the repo update step, doctor warned that skills would never
  update, and `coop version` showed no git describe, while PowerShell moved the
  checkout. Both twins now use one rule, a `.git` directory or a `.git` file naming
  its `gitdir:`, for the repo helpers, `coop update`, doctor and the knowledge sync.
- MCP: the adapter's `mcpScript` tool can no longer bypass the guardrails. It
  runs JavaScript that calls MCP tools inside `pi-mcp-adapter`, and those calls
  never reach Pi's `tool_call` hook. So a script could run a mutating Fabric,
  Power BI or Azure DevOps action, or Warehouse DDL/DML, with no approval prompt.
  Coop's generated MCP config now sets `settings.scriptMode: false`, which keeps
  any other adapter settings a user added. The guardrail blocks `mcpScript` in
  case a project or user config turns it back on. Single MCP calls through `mcp`
  are gated as before.
- `coop doctor --json` on Windows prints one JSON document again (#90). Three hints in
  the pipx tool check (stale environment, an executable that is not the pinned one,
  a Requires-Python violation) used bash's trailing-backslash line continuation,
  which PowerShell does not have: the warning recorded `\` as its hint and the real
  hint printed to stdout on its own, before the JSON that `coop doctor --publish`
  and the fleet digest parse. `scripts/check-parity.sh` now rejects a `.ps1` line
  that ends in a backslash continuation.
- `coop doctor` on Windows PowerShell 5.1 checks each tool's Requires-Python again
  (#140). The probe passed a program containing double quotes with `-c`, which 5.1
  mangles (the #81 bug class), so doctor always reported "no Requires-Python metadata
  found" and never warned about a tool environment on a Python it does not support.
  The program now goes to Python on stdin.
- Standards lookups no longer spawn git on every prompt (#138). Each prompt verified the
  standards checkout two or three times, at five git processes each, and asked git for
  the revision about eight more times: 28 git processes per prompt in the fixture,
  roughly a second on Windows. `git rev-parse HEAD` is now remembered for as long as
  `.git/HEAD` and its ref file are byte-identical, and a successful checkout
  verification is reused while a content fingerprint of the checkout (git metadata,
  refs, index, and every file's path, mode and bytes) is unchanged. Any edit, branch
  switch, ref move or mode change verifies again from scratch. A warm prompt now
  spawns no git process, and the golden standards test dropped from 4,396 git
  processes to 16.
- `release.yml` refuses a tag that is not `v` + `VERSION` or not on `origin/main`
  (#121), before it publishes anything. `coop release` already tags only from an
  up-to-date `main` (#105); this catches a tag pushed by hand, which teammates
  would otherwise receive through `coop update` (H5).
- Guardrails ask before an MCP refresh (#119). A tool call such as `refresh_dataset`
  (still exposed by a user-owned `powerbi-mcp-server` entry) triggers a refresh on the
  client tenant, but the MCP mutation check had no refresh verb, so it ran as a read.
  `refresh`, `refresh_*` and `*_refresh` tool names now ask first like other writes.
  A read that names a refresh, such as `get_refresh_history`, also asks: the check is
  name-based and errs toward asking.
- Windows PowerShell 5.1 finds a Fabric-compatible Python without the `py` launcher
  (#81). The version probe passed `print("%d.%d" % ...)` on the command line, and
  5.1 does not escape embedded double quotes for native programs, so Python got a
  SyntaxError and every candidate except the `py` launcher was skipped. Since H1
  that failed the install prerequisite gate on such a machine. The probe now
  carries no quotes, and the resolver fixture checks it against a real interpreter
  with 5.1-style argument passing.
- `coop init --migrate-legacy` runs on stock macOS bash 3.2 (#84). Without `--apply`,
  `--yes` or `--archive` (the default dry run) it failed with `migrate_args[@]: unbound
  variable`, because bash 3.2 treats an empty array as unset under `set -u`. The
  arguments now use the same guarded expansion as the Pi launch arguments.
- `scripts/ado-onboard.py` starts without PyYAML (#120). It imported `_yaml` before
  `lib/` was on the path, so on a fresh machine (no PyYAML) it failed at startup, and
  with PyYAML it loaded PyYAML's own `_yaml` module and fell back to a regex read of
  `clients.yml`. It now loads coop's dependency-free `lib/_yaml.py` through
  `ado_lib`, like `ado-digest.py`. `tests/ado.test.sh` now runs in `tests/run.sh`
  (it ran nowhere before) and passes native paths to Windows Python.
- Standards (#88): more prompts reach the wiki articles they need. "fix the silver
  indexing on the fabric warehouse table" now gets Silver Indexing and Fabric Warehouse
  Target instead of nothing. A Fabric warehouse, Schema Manager, `dim.`/`fact.` names,
  silver and gold tables or loads, and `SELECT *` count as SQL work, and SQL context wins
  over "fact table" or "dimension table", so gold SQL work no longer pulls in the Power
  BI table articles. A prompt that also names Power BI, DAX, a semantic or tabular model,
  a dataset, a visual or a sort by keeps them. Report pages, a theme for a report ("a
  theme file for the AP aging report"), drill-through and Power BI apps get the report
  articles without DAX;
  PBIX/PBIP/PBIR prompts now reach the Power BI (semantic model) standards. "A/the ...
  measure(s)" counts as DAX only next to a Power BI word, so "preventive measures" and "a
  test that measures latency" get no DAX standards, and key names near "relationship"
  must look like the wiki's FKDueDate or PKCustomer (not pkg or PKCE). A "reporting
  model" is not the report layer. Rewrite, convert, (re)format, replace, rename, set up,
  turn on/off and fails/failed/failing now count as requests.
- Standards (#101): the wiki-layer widening from #88 stays, as a recall floor under a
  sharper classifier, and a golden set holds both to account. The floor: a request that
  names a layer the wiki's articles carry (silver, gold, report) or both words of a
  multi-word technology (fabric warehouse) gets that domain even when the classifier
  misses it, so "Review this SP for gold - it's using a cursor", "Write the bronze ->
  silver dedupe for the custtable extract", "lakehouse to warehouse: build the load for the
  customer dimension in Fabric", "Update the report theme with the client's brand colors"
  and "Add a new page to the Inventory report with a card for on-hand qty" get their SQL or
  report articles. A missed standard on real coding work costs more than extra context on
  chatter, so the floor gives way only in an explicit list of known non-coding contexts,
  and only when the prompt has no SQL, DAX, Power BI or Fabric signal (a classified domain,
  or a word such as table, view, load, dedupe, dim, measure, Power BI or Fabric): a status,
  progress, incident, expense or annual report; a report generator, button, viewer, form or
  other app-code widget; gold or silver badges, medals, sponsors, tiers or colors; README,
  website, newsletter and marketing-site wording. "Write a status report for the client",
  "Fix the bug in the report generator script", "Add a silver badge to the website header"
  and "Change the button color from silver to gold" get nothing, while "Update the status
  report in Power BI" and "Update the README with the silver dedupe steps" keep the floor.
  So do subtotals, a page added to a Power BI report and naming conventions or standards
  ("Fix the matrix subtotals on the project status report", "Add a Marketing page to the
  Sales report", "Update the README with the silver and gold naming conventions"), and a
  title-case name before "Status report" is a report, not a status document ("Add a Risks
  page to the Project Status report"; "the Weekly Status Report" is still a document).
  Everyday prompts outside that list get what the floor gave them before: "Review the
  quarterly report with the client", "Fix the Visual Studio build and report the failing
  tests", "Add the weekly report to my browser bookmarks", "Update the warehouse stock
  levels for the fabric samples" and "Fix the silver merge conflict in the gold branch"
  still get the report or SQL articles. The classifier: a Power BI report, a visual, card,
  slicer, bookmark or tooltip near "report", a report theme, a gold or silver proc, sproc,
  merge or upsert, a D365 table name after the layer word ("Fix the duplicate rows in
  silver custtable"), "Add inventdim and inventlocation to silver", a sproc or stored proc
  anywhere, and the warehouse in a Fabric workspace are recognized directly; a report card,
  Visual Studio, a merge conflict and a file name before "view" ("accounts.py views") are
  not. A bare "model" no longer counts as Power BI context, so "how the churn model did
  against the success measures" and "the business model canvas with the key measures" get
  no DAX; Power BI, DAX, PBIX/PBIP/PBIR, a semantic or tabular model, or a dataset still
  do. A fact, dimension or date table next to a model or a measure keeps the Power BI model
  and DAX even with SQL words ("Create the gold fact table for budgets and add a Budget
  Amount measure", "relate it to the GL fact in the model"); only SQL-only table work drops
  them. Neither a template placeholder ("a project charter for [Project Name] with the
  success measures"), a visual for slides or a visual merchandising role, a measure table
  with no model or other measures ("a measure table for converting recipes"), nor a web
  domain before "views" ("example.com views") reads as DAX, model or SQL work.
  Debug, tune, troubleshoot, speed up and dedupe count as requests. Three more wiki
  rules now arrive: "fix the format strings on the currency measures" gets the DAX articles
  (Power BI Measures holds the format-string rules); "relate it to the Budget Version
  dimension" gets Power BI Relationships; and "change silver.custtable.creditmax ... to
  match the gold customer dimension" gets Silver Layer (do not change a Silver type for
  downstream convenience), because an object in a layer's schema ranks that layer's
  overview articles first. "proc" and "sproc" rank Gold Stored Procedures first. The golden
  set (`tests/fixtures/standards-golden-corpus.json`, scored through
  `buildStandardsContext` against the front matter of every active wiki article at
  a00c8cc) is a regression test: 48 of 52 prompts pass (main scored 23), and the 4 known
  failures are listed with how they fail, so a fix or a regression both fail the suite
  until the list is updated. 34 holdout rows (report, gold/silver and Fabric warehouse
  wording, the fresh prompts above, and two "model ... measures" prompts that must get
  nothing) all pass; 26 negatives get no standards (main leaked 13 of them); 6 floor-chatter
  rows get exactly main's domains. A title-case report name costs some chatter: "Write the
  Project Status Report for the steering committee" gets the report articles, as on main.
  Every prompt and holdout row records the domains `main`
  selected before #101 and fails if it loses one, except golden prompts 2-4, SQL fact and
  dimension table work that deliberately drops the Power BI model main's bare "fact table"
  and "dimension table" rule added. Still missed: PBIX/PBIP and `.gitignore` prompts never
  reach Power BI File Types, "chart" does not reach Power BI Report Visuals, a gold `dim.`
  index task also gets Silver Indexing, a named model with no Power BI word ("Add a YTD
  measure to the Finance model") gets no DAX articles (as on main), and a bare "proc" with
  no layer word ("Fix the proc that loads customers") gets nothing (as on main).
- `/setup-docs` no longer saves coop-data-doc's placeholder repo paths and then fails
  the build (#102). A teammate who pressed Enter through setup in a session started
  from the desktop shortcut (which opens coop in the home folder) saved `../pbi-repo`
  into `C:\Users\<user>\coop-data-doc.yml`, which resolves to `C:\Users\pbi-repo`, and
  every later build failed. Now:
  - `/setup-docs` and `/start` > *Document the data sources I have* stop in the home
    folder without writing anything, and explain how to open coop in the project
    folder (terminal: `cd` into it, then `coop`; chat window: change the chat's
    folder).
  - At a repo-path prompt whose suggested folder doesn't exist, Enter opens *Type or
    paste the folder path*; no folder is preselected and the placeholder is no longer
    offered. Browsing starts beside the suggestion only when a real repo is there,
    otherwise in the session folder. An existing suggestion stays the Enter choice.
  - "Use it anyway?" defaults to No, in the terminal and in the chat window: the
    wizard's yes/no default is shown first (Pi's own confirm always put Yes first).
  - A setup that saves a config that can't build yet ("Saved, but not runnable yet")
    is shown as a warning naming the repo path, and coop no longer asks "Build now?".
  - A build that fails because a repo path doesn't exist offers to re-run setup or to
    open `coop-data-doc.yml` in the editor and save the fix.
  - `coop init --seed-docs` shows `coop-data-doc config-set`'s status on both
    platforms instead of discarding it, as a warning when the config is saved but not
    runnable yet.
- `coop release` can no longer push a tag that is not on `main` (#105). It fetches
  `origin` and refuses, before changing anything, unless `HEAD` is the branch `main`
  at exactly `origin/main`; a detached HEAD, another branch, or unpushed or missing
  commits each stop it with the fix. It then pushes `main` and the tag in one atomic
  push (`git push --atomic origin main vX.Y.Z`), so when origin rejects the branch (for
  example, someone merged during the gate) the tag does not land either, and the
  release exits non-zero with the retry command. Before, a failed branch push still
  pushed the tag, and `coop update`, which follows only tags on `main` since H5,
  ignored it without a warning. `--no-push` now prints the same atomic push command.
- Incremental BI patterns are chosen by the repository's `layer:` front matter (the same
  front-matter reader as the standards wiki). The old
  path keyword filter matched the clone's own folder name (`incremental-bi`), so every
  file qualified and a semantic-model task received the wiki's editing guide and Bronze
  articles instead of the Power BI refresh article.
- `coop install` checks every prerequisite before installing anything (master plan
  H1, #76). It prints one ordered table (Git, Node.js, Python 3.10–3.13, pipx,
  Azure CLI, ODBC Driver 18, Tabular Editor CLI) with ✓/✗ and the exact install
  command for each missing row, then stops and asks for a new terminal instead of
  failing several steps later. It no longer runs silent `winget`/`brew`/`apt`
  installs whose output and exit code were discarded. `--prereqs auto` runs the
  printed commands visibly, re-checks, and still asks for a new terminal;
  `--no-prereqs` reports the table and continues. `coop doctor` shows the same rows
  with the same text, so Node.js and Azure CLI are now required there too.
- Windows: `Coop-Warn` prints its "how to fix" hint (the Node and ODBC hints were
  silently dropped). The Node minimum comes from `config/release-manifest.json`
  instead of a constant in both installers. A Python found off `PATH` (Python
  install manager, winget user scope) is added to `PATH` for the rest of the
  install, so pipx no longer reports "python missing" in the same window.
- On a first install, the prerequisite stop no longer says `run: coop install` before
  the `coop` launcher exists (#112). While `coop` is not on `PATH`, the stop line, its
  `--prereqs auto` hint, and the `--prereqs auto` re-check stop name a command that
  works from the clone, with the clone's absolute path: on Windows, double-click
  `Install coop.cmd` again (or run `& "<clone>\bin\coop.cmd" install`); in bash,
  `<clone>/bin/coop install`. Once `coop` is on `PATH` the wording is unchanged.
  README, `docs/onboarding.md`, and `docs/install-windows.md` now describe the same
  stop instead of telling first-time users to run `coop install`.
- README no longer says Azure CLI is both auto-installed and not auto-installed.
- Azure sign-in happens automatically (master plan H2, #77). The launch preflight
  (`coop`, `coop web`) takes the client tenant from one chain: the project's
  `fabric.tenant_id`, else `~/.coop/config` `azure.tenant_id` saved by onboarding,
  else nothing, in which case the launch stays silent. No default tenant ships. A
  tenant must be a GUID or a domain name; `TODO` counts as unset, and any other
  placeholder (such as `TBD`) is rejected with one line. The preflight checks the
  Fabric token and then the Power BI token. When az reports that the user is not
  signed in and the launch runs in an interactive console, coop runs
  `az login --tenant <id> --allow-no-subscriptions` itself, with no question and a
  5-minute limit; Ctrl-C cancels it. A token check that times out or fails with a
  non-authentication error never opens a sign-in, and piped or scheduled launches
  never open a browser. Any failure, including a cancelled or timed-out sign-in,
  prints one line with the exact command and the launch continues. On Windows,
  `coop web` (the minimized `coop` shortcut) opens the sign-in in its own window;
  if that sign-in fails, is cancelled or times out, a small window shows the same
  line until Enter. The project contract is found the way `coop doctor` finds it,
  so both always name the same tenant. The `.az-ok` cache is unchanged (30
  minutes, tenant-stamped) but now covers both tokens, and a launch whose Fabric
  token reports `auth_required` drops it.
- `coop doctor` has an **Azure sign-in** row: signed in to tenant X, not signed in
  (with the command), check timed out or failed, or no client tenant configured
  (run `coop onboard --config-only`). It only probes: it never signs in and never
  touches `.az-ok`. `COOP_SKIP_AZ=1` skips the row and the launch sign-in.
- Windows: onboarding and `coop init` now find and run `az.cmd`, including under
  `C:\Program Files (x86)`. The Python helpers looked for a bare `az` and split
  "(x86)" paths, so tenant discovery failed and users saw "Azure sign-in did not
  complete" before a browser opened. Their sign-in also turns off Azure CLI's
  subscription picker, which waited invisibly on captured output.
- Release note: Windows users who onboarded before this fix have no saved tenant
  and should run `coop onboard --config-only` once. H2 and its follow-up H2b
  (coop's own Fabric and SQL token minting pinned to the same tenant) must ship in
  the same tagged patch release.
- Coop's own Fabric and SQL tokens are minted for the client tenant (master plan
  H2b, #91; ships in the same tag as H2). A consultant who is a guest in the client
  tenant, with their home tenant as az's default account, passed the launch sign-in
  but got `auth_required` or `identity_mismatch` from every Fabric call, because the
  mints asked az for the default account's tenant. The launch token and the doctor
  Warehouse probe now pass `--tenant <id>` from the H2 tenant chain (the project's
  `fabric.tenant_id`, else `~/.coop/config` `azure.tenant_id`; the launch token uses
  the same contract as the launch sign-in). Each Warehouse MCP request and both
  `fabric_sql_query` tokens are pinned to the launch token's tenant; a token for a
  different principal or tenant still fails closed. With no tenant configured the
  launch and doctor mints run exactly the az command they ran before. `coop doctor`
  names the tenant its Warehouse probe minted for, and the `fabric` row says that
  `@microsoft/fabric-mcp` uses az's default account because coop cannot give it a
  tenant.
- Windows: the Azure DevOps digest and ADO onboarding (`scripts/ado_lib.py`) mint
  their token through the Azure CLI resolver that `coop onboard` uses
  (`lib/azure_auth.py`), so `az.cmd` starts, including under
  `C:\Program Files (x86)`. They ran a bare `az`, which Windows cannot start. A
  client `tenant_id` that is not a GUID or a domain name is now rejected before az
  runs.
- The fleet fixtures no longer fetch or move the checkout that runs them (#104).
  `tests/fleet-execution.test.sh`, `tests/home-guard.test.sh`,
  `tests/install-python-prereq.test.sh` and its Windows twin ran the real
  `scripts/update.*` (and home-guard `scripts/doctor.sh`) from the repository root,
  so step 1 of `coop update` fetched from the checkout's `origin` and could
  fast-forward it to a newer release, and doctor made its daily fetch there. They
  now run from a plain copy of the tree with no `.git`, and each fails if the update
  it runs sees a git checkout.
- The Azure DevOps digest reports a client with no `project` before it signs in
  (#103). It minted a token with az first, so `tests/ado.test.sh` ran the
  developer's real Azure CLI and credentials, and failed on a machine without az.
  The test's missing-project case now runs with a failing `az` first on `PATH` and
  as `COOP_AZ_BIN`, and fails if az is called.

## [0.23.5] — 2026-09-22

### Fixed

- Test suite no longer leaks orphaned fixture processes: the Fabric SQL
  launcher's cancel test intentionally leaves a TERM-ignoring busy-loop stub,
  and the resolver's probe grandchild (`sh "<tmp>/Python Runtime/python3"
  -c ...`) was orphaned mid-loop on every run, spinning at 100% CPU forever
  (real incident: 7 accumulated orphans held this VPS at load ~13, which
  load-flaked three unrelated timing tests). The test now reaps anything
  under its unique fixture root in `finally`.

- sync-knowledge hang fixtures: per-command timeouts 1s → 3s (5s for the
  interrupted-clone case), and case D now polls for the fixture's sleeper
  record instead of assuming a fixed 1s scheduling head start. Under load the
  background fake git could miss the 1s window entirely — sync's own timeout
  fired first and the sleeper never got recorded (real flake: "fake git never
  spawned its sleeper descendant" in full-suite runs, while the same test
  passed standalone).

- Setup wizard (`/setup-docs` JSONL bridge): when `coop-data-doc` exits without
  a terminal event (e.g. it dies right after emitting a prompt), the bridge now
  reports `coop-data-doc closed without a terminal event` instead of a
  `setup protocol contradiction (exit 0, event none)` — a silent close is not
  a protocol contradiction. A stdin `EPIPE` on the wizard answer is likewise
  reported with the same "closed before it accepted the wizard answer" wording
  as the pre-write check, instead of a bare `write EPIPE`. Both make the
  early-close message stable regardless of which OS event ordering wins the
  race (previously load-dependent — the integration test flaked ~40% on a
  loaded box).

### Changed

- CI: the Fabric MCP launch fixture's `pi-state` marker waits now allow 30s
  (was 8s) so a cold Node spawn on a loaded runner no longer flakes `main`
  (real incident: post-merge run `35662073009` failed on the identical tree
  that passed its PR run).

- `coop` now fails fast with a clear, actionable message when the dot-sourced
  helper library (`lib/common.ps1` / `lib/common.sh`) is missing — the
  signature of antivirus/Defender quarantining it on a fresh Windows clone —
  instead of cascading "not recognized" errors from every helper call.

## [0.23.4] — 2026-09-21

- Windows install: `Add-CoopUserPaths` now resolves the pipx launcher directory
  via `sysconfig.get_path('scripts', 'nt_user')` (e.g. `%APPDATA%\Python\Python312\Scripts`)
  instead of the nonexistent `%APPDATA%\Python\Scripts`, so a fresh-user install
  can actually see the pipx it just installed — step 4/9 (Microsoft Fabric CLI)
  no longer fails with `pipx not recognized`, and the `--fetch-python` fallback
  for machines without Python 3.12/3.13 engages as designed.

- Bounded Warehouse session approvals now support bracketed SQL identifiers,
  including escaped closing brackets, while keeping cross-database targets,
  mutations, batches and unsupported quoting separately gated.

- Guardrail MCP dispatch normalization now covers dynamic `mcp__<server>` wrappers,
  preventing inner mutations from bypassing classification. Verified bounded SQL
  grants are shared with central-proxy calls without repeated prompts; changed
  targets/limits and unverified controls require fresh approval. Offline regressions
  exercise Pi's real AgentSession and ExtensionRunner hooks in both matrix scripts.

### Fixed
- Block tool calls when a guardrail enforcement check or approval dialog throws,
  without exposing exception details. Record fixed audit classifications instead
  of command text, and suppress command details when displaying legacy audit entries.
- Run BPA reviews with the current Tabular Editor CLI, including built-in
  rules when no rule file is configured, and preserve JSON findings and diagnostics.
- Accept the pinned SQL/DAX reviewers' 12-character finding fingerprints in native
  review tools while retaining full SHA-256 validation for standards provenance.
- Set the Fabric SQL fallback query timeout on the pyodbc connection before
  creating a cursor, allowing bounded reads to execute with the real driver.
- Repair Windows test fixtures for virtual-environment Python runtimes and
  executable detection under Git Bash.

## [0.23.3] — 2026-09-17

### Fixed
- Added native Windows Azure CLI shim handling for Fabric Warehouse token discovery,
  invoking `az.CMD` through `cmd.exe /d /c` with bounded, token-safe failure handling.
- Kept injected standards-message details structured-clone-safe without dropping the
  resolved domains, records, or patterns consumed by the terminal agent.
- Stopped scaffolding legacy project-local standards mappings by default and added
  bounded, archive-before-edit migration and diagnostics for deliberate cleanup.
- Replaced the Fabric Warehouse SQL endpoint's incompatible `mcp-remote` dynamic
  OAuth flow with direct Streamable HTTP bearer authentication from a launch-time,
  non-persisted Azure CLI token; failures leave Coop and other MCP integrations usable.
- Marked only the synthetic Windows Git-Bash web/no-Python minimal-PATH fixture as
  unsupported; all terminal, token-persistence, PowerShell, and remaining web checks
  continue to run. Web retirement is deferred to separate cleanup.

## [0.23.2] — 2026-09-16

### Added
- P0 Warehouse MCP and Microsoft skills catalog fixtures: bounded MCP tool
  discovery, target mismatch classification, project-policy launch filtering, and
  a deterministic vertical-slice acceptance receipt with a single SQL executor.
- Team knowledge integration:
  - Optional `knowledge` configuration block in `~/.coop/config` prompted during onboarding, supporting multiple subscribed team repositories.
  - Fail-soft sync script (`scripts/sync-knowledge.sh` / `scripts/sync-knowledge.ps1`) wired into `coop sync` and `coop update`.
  - Subordinate team skills launch slot in `bin/coop` and `bin/coop.ps1`, surfacing external repository skills under first-party precedence.
  - New `team-knowledge` skill and `before_agent_start` recall note hook.
  - New `/share-learning` prompt with desktop-compatible frontmatter and quiet friction nudge on turn settle.
- Bounded, unattended git runner for knowledge sync (`scripts/knowledge-git.py`):
  hard process-tree deadline (default 30s, `COOP_KNOWLEDGE_GIT_TIMEOUT_SECONDS`),
  no interactive credential prompts, unattended BatchMode SSH that preserves
  host-key checking, and distinct timeout reporting. Sync now treats a failed or
  timed-out `git status` as UNKNOWN state (warn + skip) instead of reading empty
  output as a clean checkout, and clones land in a unique temporary sibling that
  is moved into place only on success — an interrupted clone can never leave a
  husk at the configured destination.
- Deterministic local keyword search across team-knowledge clones
  (`scripts/search-knowledge.py`): stdlib-only, case-insensitive literal match
  over Markdown files with `.git` pruned and symlinks never followed, emitting a
  single capped JSON document per run.
- New `tips` vibe set (`vibes/tips.txt`): a curated, tips-only rotation of practical
  Coop commands and working habits with no easter eggs. Select it inside Coop with
  `/coop-vibe tips`; it also joins the default `/coop-vibe all` rotation.

### Changed
- Official Microsoft skills now document `coop sync` + pinned immutable catalog as
  the operational path. Legacy `source`/`load_dir` fields and
  `scripts/fetch-microsoft-skills.sh` are compatibility-only, and launch never
  networks for Microsoft skills.
- The `/share-learning` friction nudge now fires only on repeated tool failures
  (>= 2 distinct failed tool results, deduplicated by tool call). Automatic
  user-steer/correction/retry detection is deferred — manual `/share-learning`
  still covers corrections and discoveries. The failure tally, dedupe set, and
  once-only nudge flags reset per session so a fresh session can be nudged
  again.
- Review corrections on the team-knowledge pass (PR #49):
  - Fixed a duplicate UTF-8 BOM in `bin/coop.ps1` and `scripts/sync-knowledge.ps1`
    that made PowerShell parse the shebang line as a command; a byte-level gate
    now rejects any `.ps1` with zero or duplicate BOMs (`scripts/check-parity.sh`,
    `tests/bom.test.sh`, `tests/run.ps1`).
  - `team-knowledge` skill and `/share-learning` prompt are bound to the
    supported workflow: the skill drives `scripts/search-knowledge.py` through
    its structured statuses and cites repository identity + note path; the
    TeamAI recall/push routes are removed; the prompt requires selecting the
    intended knowledge repository before publication (PR-only).
  - `scripts/knowledge-git.py` applies ONE deadline to the complete operation —
    after the child exits, the owned process group (identity captured at spawn)
    is bounded and killed on expiry so descendants can never hold a capturing
    caller open past the deadline. SSH: env transports stay untouched,
    `core.sshCommand` is honored (BatchMode only appended to plain `ssh`;
    non-ssh custom transports are preserved with an actionable warning).
  - `scripts/search-knowledge.py` captures traversal errors: an unreadable root
    is `unavailable` and never claimed searched; an accessible root with an
    unreadable subdirectory is a marked-partial search with an explicit warning.
  - Test fixtures on Windows are compiled to a real `git.exe` (an extensionless
    shell script is invisible to `CreateProcess`), and every bounded-git test
    asserts the fixture actually ran — a missing invocation log fails the test.
- Second review corrections on the team-knowledge pass (PR #49):
  - `Get-CoopSkillName` in `lib/common.ps1` no longer crashes the PowerShell
    launcher on a one-line or unreadable team skill (`Get-Content` returns a
    scalar string for one-line files; indexing it yielded a `[System.Char]`
    with no `.Trim()`) — empty, one-line, and multiline-without-name skills
    are rejected while valid skills still load.
  - `scripts/knowledge-git.py` bounds the COMPLETE operation on Windows too:
    the child spawns suspended, is assigned to a Job Object created with
    KILL_ON_JOB_CLOSE, then resumes — orphaned descendants holding the
    inherited output handles stay owned after the parent exits, job emptiness
    is the output-completion signal, and the job is terminated on deadline
    (taskkill fallback retained when job setup is unavailable).
  - The operation deadline is established BEFORE configuration discovery: the
    `core.sshCommand` probe runs through the same owned-process mechanism with
    the remaining time; a timed-out probe fails the operation (exit 124)
    instead of silently proceeding with a guessed default transport, and a
    probe that cannot start is distinguished from a key that is not set.
  - Windows timeout fixtures compile a real `git.exe` that receives its target
    paths through the environment, spawn a real child sleeper whose PID the
    tests verify terminated, and pass a standalone smoke test before any
    timeout assertion depends on them; the extensionless shim that shadowed
    `git.exe` (WinError 216) is removed.
  - `team-knowledge` skill: zero literal matches now mean "no matches for this
    query" with a simpler-keywords retry — a literal search is not a semantic
    search — not "the team has no note on the topic".
- Team-skill launch-slot parsing in `bin/coop` / `bin/coop.ps1` now validates
  frontmatter before adding any launch argument: an external skill that cannot
  identify itself is skipped with a warning instead of being added
  half-validated, and the loader always exits cleanly under `set -e`.
- Normal Coop startup now goes directly to the prompt instead of auto-opening the
  Start Here or missing-project wizard. `/start`, `/setup-project`, and
  `/setup-docs` remain available on demand, including all discovery, partial,
  mixed-repository, and connected-estate project options.
- Data-doc setup is now fully opt-in: Coop no longer opens the lineage wizard
  during session startup or after project setup. `/setup-docs`, the `/start`
  *Document my data* action, and `coop data-doc setup` remain available anytime.
- New project contracts now separate Warehouse/Lakehouse and semantic-model
  DEV/TEST/PROD workspace mappings under `fabric.environment_names` and
  `power_bi.environment_names`. Both terminal and in-Coop setup paths generate the
  same layout; updates leave existing client contracts unchanged.

## [0.23.1] — 2026-09-02

### Fixed
- Data-doc paths prefilled from `project.yml` now use portable forward slashes on
  Windows, so `/setup-docs` receives the same relative paths on every platform.

## [0.23.0] — 2026-09-02

### Changed
- New-client setup now supports discovery, partial, mixed-repo, and fully connected
  estates. The in-Coop project wizard can start with no local repository and records
  current coverage, while Coop uses read-only dev/test metadata to fill gaps and
  approval-gates live rows plus every production read.
- The release fleet now pins `coop-data-doc` 1.2.0 across the release manifest,
  tested compatibility metadata, and copy-paste CI pipelines so install/update/sync
  converge every workstation on the progressive-estate setup protocol.
- Fresh interactive installs now finish model setup in Coop itself: the real
  `/login openai-codex` command is prepared, successful browser authentication
  returns automatically to the final doctor check, and a plain unauthenticated
  `coop` launch provides the same fallback without affecting signed-in users.
- Fresh installation now uses a short first-run path: one Microsoft-cloud choice
  replaces the individual MCP toggles, recommended integrations are applied
  automatically, and advanced choices remain in `coop onboard --config-only`.
- `logging.require_task_log: true` is now enforced as a per-turn completion
  postcondition: Coop explicitly invokes `daily-logger` after meaningful work and
  warns if a settled task changed/reviewed/validated the project without updating
  today's configured log. Read-only Q&A and explicit per-task opt-outs stay quiet.
- Project setup no longer depends on users knowing `coop init` or editing YAML:
  Coop now offers a native wizard on first launch in an unconfigured Git repo,
  exposes it from `/start` and `/setup-project`, and safely edits existing
  contracts while preserving comments, custom policies, and unknown fields.
- Coop is now the single update voice: Pi and managed-extension self-update notices
  are suppressed, `context-mode` self-upgrades are redirected to manifest-safe
  `coop update`, and the useful daily checkout-behind nudge remains unchanged.
- Coop now enables Pi's quiet-startup setting in its isolated configuration, hiding
  the raw context/skills/prompts/extensions/themes inventory without disabling any
  resources or the branded Coop header.
- Terminal tabs now use `coop - <session> - <folder>` instead of Pi's `π` title and
  reassert the Coop title after startup checks and session changes. Existing terminal
  profile icons remain controlled by the terminal; Coop shortcuts keep `coop.ico`.
- Embedded `coop-data-doc` setup now discovers nearby repository folders in a
  type-to-filter path browser and reports early wizard exits cleanly.
- `coop init` can now run Azure CLI sign-in inside the project wizard and use
  the detected tenant immediately, without requiring a separate terminal step.
- Updated the tested `context-mode` extension pin from `1.0.162` to `1.0.169`,
  eliminating its stale-version warning and incorrect Pi source-build hint.
- Shared-library convergence now bypasses a broken user-level `npm` shim and
  uses the same verified managed fallback as extension-pin convergence.
- Reworked rotating vibes into in-agent `/commands` and practical "Ask Coop" / "Try"
  prompts grounded in recurring Power BI, Fabric, SQL, and lineage work. Restored The
  Office and Office Space to the internal pool, expanded every worker's rotation, and
  removed shell-only instructions that were not useful from an active Coop session.
  The client-safe sets cover every slash command documented by `coop-website`; the
  default rotation now also includes `coop-internal`, since Coop is an internal tool.

### Fixed
- Azure onboarding now preserves and parses the tenant returned directly by
  `az login --allow-no-subscriptions`, so Fabric-only and guest tenants work even
  when `az account show` has no default subscription. Multiple tenants get an
  explicit picker, failed browser auth offers device-code recovery, success is
  confirmed in place, and project launch verifies a Power BI token for the exact
  pinned tenant before caching the sign-in.
- Windows install/update now repairs a Fabric CLI pipx environment that inherited
  Python 3.14 even when the VM has no `winget`, `py`, or `pymanager`: pipx fetches
  an isolated standalone Python 3.12, rebuilds `ms-fabric-cli`, and reinjects the
  manifest-pinned `fabric-cicd` library.

## [0.22.5] — 2026-08-25

### Fixed
- Windows Python bootstrap: install/update try the Python launcher / install
  manager (`py install 3.12`) before winget, and the Fabric Python finder
  discovers side-by-side interpreters that are not on `PATH` (Python install
  manager `%LOCALAPPDATA%\Python\bin`, winget user and machine scopes), so
  pymanager-only machines find 3.12/3.13 and reject 3.14 (#46).
- pipx ownership check: pipx 1.x on Windows lists apps with their extension
  (`fab.exe`), so every healthy tool warned "does not belong to its pipx
  environment"; the check now matches both forms (#46).
- `coop update` surfaces pip's last `ERROR` line when a `fabric-cicd` inject fails
  (for example `Requires-Python <3.14` against a 3.14 venv) instead of failing
  silently (#46).

## [0.22.4] — 2026-08-25

### Fixed
- Fresh installs now bootstrap a Fabric-compatible Python alongside an existing
  Python 3.14 instead of treating any Python as sufficient and later failing to
  install `ms-fabric-cli`.
- `coop update` now installs missing manifest-pinned pipx tools instead of
  leaving incomplete workstations broken and directing users to a second command;
  it also bootstraps a Fabric-compatible Python when needed.
- Onboarding now offers Azure CLI sign-in and automatic tenant detection before
  asking for a tenant ID, with inline Azure Portal directions as a fallback.
- Onboarding now labels this identity explicitly as the client-resource tenant;
  current Fabric and Power BI integrations reject any differently marked tenant.
  The future Cooptimize Shared Knowledge identity remains a separate sign-in and
  token domain that cannot replace the client's Azure CLI session.

## [0.22.3] — 2026-08-24

### Fixed
- Shared Pi-library skew repair now replaces only exact `pi-ai`/`pi-tui`
  packages with lifecycle scripts disabled, so a repair cannot rebuild unrelated
  native dependencies such as `context-mode`'s `better-sqlite3` on Windows.
- Windows sync now preserves complete extension package names when stripping
  the `npm:` transport prefix; scoped packages no longer become invalid names
  during exact-pin/shared-library convergence.
- Repeat syncs now leave already-exact extensions untouched, avoiding needless
  network installs while still verifying every postcondition and repairing
  shared-library skew.
- Bash update inventory now consumes complete `pipx list` output under
  `pipefail`, preventing early-match SIGPIPE from misclassifying installed tools.
- `coop install` now preserves failed install and sync steps in its final exit
  status instead of allowing a warning-only Doctor result to report bootstrap
  success for an agent that still cannot launch.
- `coop update` now returns nonzero when any Pi/tool convergence, Fabric library
  injection, or sync step fails; it still runs Doctor for diagnostics, but no
  longer converts visible `upgrade failed` warnings into a successful exit.
- Fabric CLI install/update now creates its pipx environment with an explicitly
  supported Python 3.13 or 3.12 interpreter instead of inheriting Python 3.14
  and failing `ms-fabric-cli`'s `<3.14` requirement. If neither interpreter is
  available, Coop reports the exact prerequisite instead of a generic failure.
- The optional live coop-data-doc JSONL test now skips cleanly when the binary
  is absent and imports its generated extension bundle through a Windows-safe
  file URL.
- `coop release` now updates and stages `config/release-manifest.json` alongside
  `VERSION` and extension package versions, and refuses to start from an
  inconsistent checkout. This prevents publishing a tag whose manifest still
  identifies the previous Coop release.
- First-run onboarding through plain `coop` now continues into Pi with
  "Setup complete. Starting Coop…"; an explicit `coop onboard` ends with
  "Setup complete. Run 'coop' to start." A failed onboarding now stops the
  launcher instead of continuing with a partially generated MCP configuration.

### Changed
- Promoted the tested Pi release pin from **0.80.2** to **0.84.3**. A real
  clean-room Windows run proved that the current pinned extension fleet now
  requires `pi-ai >= 0.84.3`, so retaining 0.80.2 produced the same
  update-then-launch-abort seen on workstations. Coop now installs the coherent
  0.84.3 runtime and shared-library set; legacy runtimes fail with explicit
  upgrade guidance instead of leaving a mixed, unlaunchable tree.
- Added `scripts/test-pi-matrix.{sh,ps1}`: clean-room Pi compatibility matrix
  (temporary npm prefix + temporary agent dir; never touches the workstation).
  Each run installs a coherent fleet at exact manifest versions via dependency
  specs (npm rejects same-name overrides with EOVERRIDE — dependencies are the
  deterministic mechanism), verifies shared pi-ai/pi-tui against the runtime's
  own package metadata, loads first-party extensions through the real loader,
  exercises RPC startup/get_state/clean shutdown plus a live agent turn when
  credentials permit, proves second-sync idempotency, and reproduces+repairs a
  deliberate shared-lib skew (including the observed getOAuthApiKey class of
  failure). Pi 0.84.3 passes the full production-convergence matrix on macOS;
  Windows is enforced in CI. Older Pi releases remain covered by explicit
  incompatibility/upgrade-path tests rather than being advertised as supported.
- New live test drives the real coop-data-doc setup wizard over its JSONL
  transport end-to-end (hello first, every prompt answered, exactly one
  `complete`, exit 0, valid config, JSON-only stdout); skips cleanly when the
  installed tool predates the JSONL transport.
- Approved and pinned the verified Python tool trio after clean-room
  verification on Python 3.13 (isolated pipx home): `ms-fabric-cli` 1.6.1 →
  **1.7.0**, `fabric-cicd` 1.1.0 → **1.3.0** (injected into the Fabric CLI env;
  confirmed compatible pair via `pip check`), `coop-data-doc` stays at **1.1.1**
  (full scan/build/check/lineage/config-set + JSONL setup protocol contract
  re-verified). Read-only authenticated `fab ls`/`auth status` exercised.
- `coop sync` now verifies every core extension against the manifest pin AFTER
  installation and states the exact outcome ("Already at release version X" /
  "Installed release version X" / "Updated A → B"); a successful-looking install
  that leaves the wrong version or nothing in the isolated tree is reported as a
  postcondition failure and makes sync exit non-zero. Shared pi-ai/pi-tui work
  is worded as runtime alignment, distinct from release pins.
- `coop doctor` no longer trusts `pipx list` or a package name as the executable:
  the in-venv distribution metadata (`pipx runpip <venv> show <dist>`) is the
  authoritative version, cross-checked against the CLI's own `--version`, with
  ms-fabric-cli checked via its real `fab` executable (Paramiko collision check
  retained). Metadata/CLI disagreement is classified as a stale/corrupt pipx
  environment with an exact `pipx install --force` repair; when pipx itself is
  unreadable the CLI classification says so. Doctor now also reports the Python
  interpreter INSIDE each tool's venv and flags unsupported versions (≥3.14)
  with a recreate command.
- Doctor's Python-support verdict now comes from each distribution's own installed `Requires-Python` metadata (evaluated against the venv interpreter) instead of a hardcoded version cap.
- Onboarding no longer offers toggles it cannot honor: Power BI MCP is stored
  disabled (with the reason) when no Azure tenant is configured instead of
  enabled-but-silently-omitted; Azure DevOps MCP requires a valid organization
  (short name or `https://dev.azure.com/<org>` URL) and can be backed out of.
  The tenant prompt states that Coop accesses the tenant holding the Fabric and
  Power BI resources — normally the client's Microsoft Entra tenant, the
  Cooptimize tenant only for internal work — and prints a review summary
  (tenant, enabled/omitted integrations, destination) before saving.

## [0.22.2] — 2026-08-24

### Fixed
- Fixed `coop-profile` startup against Pi's real extension API. The extension now registers
  directly with `api.on(...)` instead of reading a nonexistent nested `api.pi`, which caused
  Coop to exit immediately after onboarding with `Cannot read properties of undefined`.
- Stabilized multi-command Git enforcement, repository-scoped commit policy, and headless approvals.
- Made install/update/sync and generated MCP entries manifest-pinned; Modeling MCP starts read-only.
- Unified `/setup-docs` on the native JSONL wizard and hardened onboarding, profile, and project init.
- `coop install` now CONVERGES drifted components to the manifest without `--force`: missing →
  install exact, matching → skip, drifted → force-install exact (Pi, pipx tools, Fabric CLI).
- `coop doctor` parses generated mcp.json structurally (pretty-printed args no longer misread as
  missing `--start`); the setup bridge enforces the JSONL hello handshake and protocol version
  (1.x) before the first prompt/terminal event; governance snapshot resets on Pi session switches
  (`/new`, `/resume`, `/fork`).

### Security
- Hard-blocked `git commit --amend` and `--pathspec-from-file` / `--pathspec-file-nul` commit forms.
- Closed a bypass where quoting or splitting the command name (`"git"`, `"gi"t`) evaded all Git
  enforcement; commands merely mentioning git as an argument (`grep git README.md`) are no longer
  falsely blocked. `rm -rf` classification is segment-scoped.

### Changed
- Repository governance policy is snapshotted once per session: in-session edits to
  `.coop/project.yml` cannot weaken active guardrails, sibling repositories resolve their
  configured policies from the session contract, and `.coop/project.yml` itself is no longer
  agent-committable by default.
- `coop update` has two fleet modes: normal pins everything to the release manifest (no registry
  queries or prompts); `--edge` is the only latest/upstream mode. The tested-version gates,
  their prompts, and `--pi-latest` (deprecated alias for `--edge`) are removed.
- `coop doctor` verifies every managed extension against its exact manifest pin and requires
  BOTH `--start` and `--readonly` to report Power BI Modeling MCP healthy.
- `context-mode` has one ownership path: native Pi extension only (no duplicate MCP server).
- Onboarding reports MCP-generation failures cleanly instead of tracebacking after saving config.
- Requires `coop-data-doc` 1.1.1 (JSONL protocol v1.1: hello handshake, typed answers, atomic
  config write); the setup bridge accepts the hello event.

### Added
- `coop context-budget` command with human-readable and `--json` output to report fixed startup context sizes; optional `--measure` falls back to static estimates until an explicit-approval provider measurement path is added.
- CI context-budget gate (`scripts/check-context-budget.sh` / `.ps1`) with thresholds based on the corrected optimized baseline: `docs/guardrails.md` ≤ 6,500 bytes and estimated fixed total ≤ 7,000 tokens.

### Changed
- Shrunk always-loaded `docs/guardrails.md` from ~13.7 KB to ~4.6 KB by moving detailed enforcement mechanics, tool guide, workflow steps, and communication norms to the new on-demand `docs/guardrails-reference.md`. Policy semantics, hard blocks, approval paths, and required phrases (`tests.live_data.enabled`, non-blocking slice progress) are preserved.
- Corrected `coop context-budget` classification: prompt template bodies are now reported as on-demand inventory rather than fixed startup context, and the user profile is measured as the instruction injected by `coop-profile` instead of raw `user.json` bytes. Updated baseline docs, completion report, and CI threshold accordingly.

## [0.22.1] — 2026-08-20

### Changed
- `coop install` gains `--no-prereqs` to skip auto-installing missing system prerequisites (they are still reported).
- `coop install` now automatically installs missing system prerequisites (Git, Python 3.12, Node.js LTS, Azure CLI, and pipx) via `winget` on Windows or `brew`/`apt`/`dnf` on macOS and Linux when package managers are available, dynamically adds their installation directories to `PATH` for the remainder of the setup, and checks for the cross-platform Tabular Editor CLI (`te`).
- `coop doctor` now detects the cross-platform `te` CLI on `PATH` and in standard tool directories (`~/.local/bin`, `%LOCALAPPDATA%\Programs\te`), and `coop doctor --fix` now auto-installs `ms-fabric-cli` and injects `fabric-cicd`.
- `coop update` now applies the same tested-version gate it uses for Pi to the pipx tools (`coop-data-doc`, `coop-sql-review`, `coop-dax-review`, `ms-fabric-cli`) and to the injected `fabric-cicd` library: a release crossing the tested MINOR asks before jumping, and declining (or a non-interactive shell without `--yes`) pins that tool to its tested version instead of silently upgrading past it. `coop update --check` now also shows the latest pipx version alongside current/tested.

### Fixed
- Approved vertical slices now run continuously through backup, related edits, review, authorized Dev/test validation, restoration, and the passing check. Backup, refactor, review, and ordinary progress updates are explicitly non-blocking internal steps; repeated `continue` prompts are reserved for genuine blockers or scope/safety changes.
- `bin/coop.ps1` now preserves a single trailing subcommand argument as an array. Previously, PowerShell split `coop update --check` into individual characters, ignored the flag, and entered the real update path instead of the documented dry run; the wrapper-level regression test now proves `--check` remains read-only.
- `lib/_bpa_runner.py` now drives the cross-platform `te` CLI with its native subcommand (`te bpa run <model> -r <rules> --non-interactive`, JSON output with a text fallback) — the previous TE2-style `-A`/`-V` invocation was rejected up front and produced zero findings. Legacy Tabular Editor 2/3 resolution is removed entirely; install/doctor check for `te` only, and docs point at `te auth login`.
- `lib/common.ps1` (and the tool-directory scans in `scripts/install.ps1` / `scripts/doctor.ps1`) no longer call `Join-Path` with env vars that are unset outside Windows (`ProgramFiles(x86)`, `LOCALAPPDATA`, `ProgramFiles`), which printed a `Join-Path` error on every PowerShell run under macOS/Linux pwsh or 32-bit Windows; the dead Tabular Editor desktop directory scans were dropped (the `te` binary just sits on PATH).
- Removed the unconsumed `tools.tabular_editor_cli.command` key from `config/defaults.yml` — the BPA runner reads only `executable_path`, `enabled`, and `bpa_rules_path`.
- Added `tests/bpa-runner.test.sh`: stubs `te` and asserts the runner invokes `bpa run` with `--non-interactive`, parses the JSON findings, and never resolves `TabularEditor.exe`.
- The `tabular-editor-bpa` skill's severity table is corrected to the te CLI semantics (1=info, 2=warning, 3=error) and notes the te rule-file schema.
- `scripts/install.sh` installed brew's keg-only `python@3.12` without putting its `libexec/bin` (where the unversioned `python3` symlinks live) on `PATH`, so a fresh macOS install still reported "python not found" and skipped pipx. It now adds the keg bin dir to `PATH` and falls back to `python@3.13` (never the unversioned 3.14+ formula, which `ms-fabric-cli` rejects).
- `scripts/install.{sh,ps1}` now check the Node version right after auto-installing it — package managers often deliver Node 18/20, which is older than Pi's >= 22.19 requirement — and warn instead of printing a misleading ✓.
- `scripts/doctor.{sh,ps1}` now warn when Python is older than the coop tools' >= 3.10 requirement (e.g. the 3.9 python3 that ships with macOS Command Line Tools).
- `scripts/install.ps1` no longer crashes on 32-bit Windows, where `${env:ProgramFiles(x86)}` is unset and `Join-Path` threw.
- Docs: Azure CLI is marked *optional* again (auto-installed if missing, but coop works without it for local SQL/DAX review), matching `coop doctor`.
- `tests/workflow.test.mjs` resolved the repo root via `new URL("..", import.meta.url).pathname`, which produces a mangled doubled-drive path on Windows (`D:\D:\a\...`) and crashed the Windows logic-tests CI job. It now uses `fileURLToPath` (same convention as `tests/webbridge.test.mjs`).
- `skills/custom-visuals/SKILL.md` had an unquoted `: ` in its frontmatter description ("Power BI reports: Deneb…"), which strict YAML parsers reject — skill loading failed with "Nested mappings are not allowed in compact mappings". The description is now quoted, and `scripts/validate-resources.sh` fails the build when a plain-style description contains `: ` so this class of bug can't ship again.

## [0.22.0] — 2026-08-13

### Added
- Vertical slices are now the default workflow for multi-step tasks. The
  `coop-workflow` skill requires a failing-check → change → passing-check template
  for each slice, plus explicit assumptions, early-warning signals, and
  stop-and-ask triggers so the model teaches its reasoning as it goes. Each
  slice now defines its own test; the configured live-data command is only an
  optional default runner.
- New `/slice-next` prompt to plan the next vertical slice before editing, with
  slice-specific failing/passing checks and exact data conditions.
- New `/explain` prompt for on-demand explanation of the current plan so an
  experienced teammate can catch drift early.
- Optional live-data test hook in `.coop/project.yml`:
  `tests.live_data.enabled` runs a configured command between slices with approval
  and dev/test workspace safety.
- `tests/workflow.test.mjs` validates the slice workflow, prompt, project contract
  schema, and guardrails reference.

## [0.21.0] — 2026-08-12

### Added
- Native Power BI/Fabric authoring skills that follow Cooptimize conventions and
  use the MIT-licensed Microsoft tooling already bundled with coop:
  - `power-bi-report-authoring`
  - `power-bi-report-review`
  - `custom-visuals`
  - `report-themes`
  - `tabular-editor-bpa`

### Fixed
- `coop init --ci github|ado` works again (function ordering and rc handling).
- `coop init --ci` without a value now prints a clear error.
- `coop doctor --publish` no longer references an undefined `coop_version`.
- `scripts/doctor.ps1` now checks whether allow-listed Microsoft/Fabric
  subordinate skills have been fetched.
- `coop review` removes a stale `bpa-review.json` before running the BPA step.
- `coop update` installs Power BI/Fabric npm tools if they were never present.
- `coop uninstall` removes the `@microsoft/powerbi-*` npm tools.
- `scripts/doctor.sh` no longer probes the network for `powerbi-modeling-mcp`.

### Changed
- `powerbi-report-author` is now a required dependency (four of the five new
  Power BI skills depend on it).
- `lib/_bpa_runner.py` now uses `lib/_yaml.py` for project.yml parsing.

## [0.20.0] — 2026-08-11

### Added
- `dax-patterns` skill: SUMX + SUMMARIZE reshape-to-grain DAX pattern guidance for
  entity-level logic (exchange rates, customers-with-balances, semi-additive,
  weighted averages, thresholds, de-duplication, performance). Loads every session
  and is cross-referenced from `dax-review` fix suggestions.

### Fixed
- Fabric skills now actually load: `coop launch` (via `coop_build_pi_args`) descends
  the `_microsoft_fabric` slot and surfaces the `fabric_skills.allow[]` list, with
  the same subordination and name-validation guards as `_microsoft`.

## [0.19.0] — 2026-08-11

### Added
- Official Microsoft **Skills for Fabric** (`github.com/microsoft/skills-for-fabric`) are
  now supported as a second skill source via `fabric_skills` in `.coop/project.yml`.
  Allow-listed skills are fetched into `skills/_microsoft_fabric/` and remain
  subordinate to Cooptimize skills.
- Added 13 Fabric/Power BI authoring skills to the default allow-list:
  `check-updates`, `powerbi-report-design`, `powerbi-report-planning`,
  `powerbi-report-authoring`, `powerbi-report-management`,
  `semantic-model-authoring`, `eventhouse-cli`, `sqldw-authoring-cli`,
  `sqldw-consumption-cli`, `dataflows-cli`, `e2e-medallion-architecture`,
  `spark-authoring-cli`, `fabriciq`.
- `coop install` / `coop update` now install/refresh the npm tools these skills
  need: `@microsoft/powerbi-report-authoring-cli`,
  `@microsoft/powerbi-modeling-mcp`, and (Windows only)
  `@microsoft/powerbi-desktop-bridge-cli`.
- `coop doctor` checks for the Power BI/Fabric authoring npm tools.
- Added `powerbi-modeling-mcp` to `config/mcp.example.json`.

### Changed
- `scripts/fetch-microsoft-skills.sh` now fetches from both
  `microsoft_skills` and `fabric_skills` source blocks.
- `docs/guardrails.md` and `skills/coop-workflow/SKILL.md` explicitly require
  Microsoft authoring skills to follow the coop workflow: plan-and-approve,
  back up, review, show diff, and **never commit source**.
- `scripts/check-parity.sh` ignores `.cache/*` so fetched Microsoft skill repos
  don't fail the PowerShell BOM check.

## [0.18.3] — 2026-08-10
### Added
- Vibes: `coop-internal` expanded with The Office (US), Office Space, and The 5th Element easter eggs; `professional.txt` gained a small client-safe seasoning section from the same sources.

## [0.18.2] — 2026-08-06

## [Unreleased]
### Changed
- Vibes: restored the D365 reference in the Monty Python line — D365 (Microsoft Dynamics 365) is a general product term, not client-specific

## [0.18.1] - 2026-08-06
### Changed
- Vibes: `coop-internal` expanded with more crew in-jokes (Joel, Eric, Tanner, Josh, Simar, April, Aaron) and heavier South Park / Star Trek / Monty Python & the Holy Grail (plus Star Wars) easter eggs; the four pooled sets (data-doc, dax-review, fabric, sql-review) gained client-safe "classics" sections. `professional.txt` stays client-safe.

## [0.18.0] - 2026-07-15
### Added
- `coop review --diff [ref]`: runs the review suite over only the files changed since `ref` (default: `HEAD`) in git-tracked roots, ignoring untouched files (issue #42)

## [0.17.0] - 2026-07-15
### Added
- Fleet health digest: `coop doctor --json --publish` writes state to `fleet.publish_dir`; `scripts/fleet-digest.sh` aggregates them into an email digest via Microsoft Graph (issue #41)

## [0.16.0] - 2026-07-15
### Added
- Generate CI pipelines (`.github/workflows/coop-gates.yml` or `azure-pipelines/coop-gates.yml`) using `coop init --ci github|ado` (issue #39)

## [0.15.0] - 2026-07-15
### Added
- Wire up `coop_review_core` HTML suite summaries in `coop review --html` (#33)
- Run Tabular Editor BPA as a fourth `coop review` gate when configured in `.coop/project.yml` (#38)

## [0.14.0] - 2026-07-14

### Added

- **`coop review --compare`** — after running both linters, diff each against the previous
  run's saved report and print a new / fixed / persisting delta ("12 new, 5 fixed, 210
  unchanged", with the new/fixed findings listed). Built on coop-review-core 0.6.0's delta
  engine via the linters' new `check --diff-against`: it snapshots the prior
  `.coop/reviews/<tool>.json`, hands it to each linter, and lets the linter render the
  delta; the first run simply becomes the baseline. Advisory — never changes the exit code.
  bash + PowerShell twins. Requires coop-sql-review >= 0.12.0 / coop-dax-review >= 0.15.0
  (the `--diff-against` flag); `tested_with` is bumped to match.
- **`coop review [paths...] [--strict] [--skip-docs]`** — one command for the whole
  advisory loop: runs `coop-sql-review` **and** `coop-dax-review` over the same
  scope (explicit paths win; else the nearest `.coop/project.yml`'s
  `repositories.*.local_path` entries, resolved against the contract's repo root
  with TODO/missing paths skipped — the same contract scoping the native
  `sql_review`/`dax_review` tools use; never a blind cwd scan), saves both JSON
  reports under `.coop/reviews/` next to the contract, then rebuilds the lineage
  docs with the findings composed in
  (`coop-data-doc build --non-interactive --reviews …`). Lineage docs not set up
  (data-doc's friendly exit 1) is a hint, not a failure; a hard data-doc failure
  propagates; `--strict` flows to both linters and exits 2 when either exits
  non-zero; `--skip-docs` runs the linters only. On both platforms, with a
  shimmed offline suite (`tests/review.test.sh`). To support the scoping,
  `lib/_yaml.py list` learned `*` fan-out for dotted keys
  (`repositories.*.local_path`).

### Fixed

- **`coop review` (and every YAML-driven path) now works on Windows.** The bash
  `coop_yaml_get`/`coop_yaml_list` helpers read `lib/_yaml.py`'s stdout, and
  Python's `print()` emits CRLF on Windows, so each value arrived with a trailing
  `\r`. A `repositories.*.local_path` of `sqlrepo` became `sqlrepo\r`, failed its
  `[ -e ]` path check, and `coop review` died with "nothing to review" on every
  Windows run — the reason `tests/review.test.sh` had been red on the Windows CI
  job since the feature landed. The helpers now strip `\r` from `_yaml.py` output.
- **`coop update` no longer crashes when the npm registry can't be queried** (#26).
  On Windows PowerShell 5.1, `Get-PiLatest` passed AutomationNull (npm produced no
  stdout — offline, registry/proxy error) into `[regex]::Match`, which threw
  `ArgumentNullException` at update.ps1:92 and aborted the whole update. It now
  returns `''`, matching `update.sh`'s silent-empty contract, so the tested-version
  gate simply skips and the update proceeds.

## [0.13.0] — 2026-07-09

### Added

- **Zip/shared-drive installs no longer silently never update** (#20). A coop-agent
  copy without `.git` had its skills/prompts/guardrails/themes frozen forever while
  every surface said "up to date" — `coop update` logged only an info-level skip.
  Now: `coop update` **and** `coop doctor` warn loudly ("… will NEVER update") with
  the remediation (git clone + `coop install`; `~/.coop` settings carry over), on
  both platforms. And for git checkouts, a **staleness nudge**: doctor and the
  launch path quietly `git fetch` origin at most once per day (marker in the agent
  dir; 5s watchdog so offline/VPN-black-holed machines never stall) and warn
  "coop-agent is N commit(s) behind — run: coop update". Silent when offline, when
  the fetch fails, or when up to date; the launch nudge fires at most once per day
  and never blocks the launch. New shared helpers
  `coop_repo_fetch_throttled`/`coop_repo_behind_count`/`coop_update_nudge`
  (+ PowerShell twins) with an offline test suite (`tests/staleness.test.sh`).
- **`coop uninstall [--keep-tools] [--yes]`** (#21) — clean teardown for VM churn
  and offboarding (`scripts/uninstall.{sh,ps1}`). Removes the PATH
  launcher/symlink, the Windows user-PATH registry entry (ExpandString-safe, with
  the WM_SETTINGCHANGE broadcast), the Start Menu + Desktop shortcuts, coop's
  isolated agent dir, and — by default — the npm-global Pi agent plus the pipx
  venvs (coop tools + `ms-fabric-cli`). `--keep-tools` spares the tool layer for
  fast re-installs and shared machines. Confirms before acting (`--yes` to skip),
  and never touches the repo clone, work repos' `.coop/project.yml`, the rest of
  `~/.coop` (private config lives there), or the personal `~/.pi/agent`.
  `coop uninstall <source>` still removes a Pi extension — the same
  bare-vs-source split `coop install` already uses.
- **`.coop/project.yml` now drives the native tools** (#25). When the model calls
  `sql_review`/`dax_review` without explicit paths, coop-tools finds the nearest
  contract and scopes the review to its `repositories.*.local_path` entries
  (TODO placeholders and missing paths skipped with a note) instead of
  blind-scanning the cwd; explicit paths always win, no contract falls back to
  `["."]`, and the scope used is surfaced in the tool result. And
  **`coop init --seed-docs`** generates/patches `coop-data-doc.yml` from the
  contract's `repositories:` (via the new `lib/_seeddocs.py` +
  `coop-data-doc config-set --from-json`), classifying filled repos into the
  sql/powerbi slots (`sql_root` honored) so repo paths are typed once —
  confirmed before writing, declining changes nothing, on both platforms.
  New Node suite cases (contract present/absent/all-TODO) and a shimmed
  end-to-end test (`tests/seeddocs.test.sh`).
- **`coop doctor --json`** (#22) — one machine-readable JSON document on stdout
  (`{"checks":[{name,section,status,hint}…],"fail":N,"warn":N}`,
  `status ∈ ok|warn|fail`), human output suppressed, exit code unchanged — the
  cheapest fleet-health signal: run it per machine and aggregate. Implemented at
  the ok/warn/bad + section choke points on both platforms (dependency-free JSON
  on the bash side, `ConvertTo-Json` on PowerShell); `--fix --json` runs the
  fixes then emits the re-check document. The doctor flag-parity gate covers the
  new flag.

### Changed

- **The az preflight is cached for ~30 minutes** (#18) — on tenant-pinned
  projects every `coop` / `coop web` launch paid `az`'s 1–3s cold start to
  re-verify a ~60-minute Power BI token. A successful probe now stamps the
  validated tenant into `<agent-dir>/.az-ok`; within 30 minutes for the same
  tenant the probe is skipped entirely. Tenant changes and stale/missing markers
  re-probe exactly as before, failed probes clear the marker, `COOP_SKIP_AZ=1`
  is unchanged, and marker I/O is best-effort (never fails a launch). The
  preflight moved into the shared libraries (`coop_az_preflight` in
  `lib/common.sh`, `Invoke-CoopAzPreflight` in `lib/common.ps1`) with a
  shimmed-`az` test suite (`tests/azcache.test.sh`).
- **Onboarding §3.5 documents the first-launch sign-in** (#19) — the one
  interactive fork in setup now has guidance: choose the **OpenAI (Codex)**
  provider and sign in with your **Cooptimize business account** (the
  no-training-on-our-data terms attach to the business subscription; a personal
  sign-in silently voids them), one-time, stored in `~/.coop/agent` (or shared in
  from a personal `~/.pi/agent`). Cross-linked from README's Quick start and from
  doctor's "no Pi login found yet" hint on both platforms.
- **Shared PowerShell helpers extracted into `lib/common.ps1`** — the dot-sourced
  twin of `lib/common.sh` (#17). The loggers, progress engine, `Coop-Unit`,
  `Test-Have`, `Get-CoopPython` (now the ONE python resolver —
  `install.ps1`'s identical `Get-CoopRealPython` folded in), `Get-CoopPiVersion`,
  `Get-CoopPiAgentDir`, `Get-CoopYamlValue`/`Get-CoopYamlList`,
  `Get-CoopSkillName`, `Find-CoopProjectYml`, `Test-CoopMinorNewer`,
  `Coop-Confirm`, and `Invoke-CoopScript` now live in one file, dot-sourced by
  `bin/coop.ps1` and every `scripts/*.ps1` — ~600 lines of per-script duplication
  (the structural cause of the WindowsApps-stub and stream-drift bug class)
  removed. Behavior-preserving; `scripts/check-parity.sh` now gates the
  `lib/common.sh` ↔ `lib/common.ps1` pairing (and the new file's BOM), and
  CONTRIBUTING.md/AGENTS.md document the new rule: helper changes go into
  `lib/common.ps1`, never per-script inline copies.

### Fixed

- **Small install/doctor/parity fixes** (#16):
  - `coop install` no longer prints a green "Bootstrap complete" line when the
    closing doctor run failed — it now closes with a warning pointing back at the
    ✗ items (both `install.sh` and `install.ps1`); the doctor exit code still
    propagates as before.
  - `coop doctor` now warns when the found `mcp.json` still contains `TODO-`
    placeholders (`TODO-tenant-id` / `TODO-org-name` from `config/mcp.example.json`),
    mirroring the existing `project.yml` TODO check, on both platforms.
  - `bin/coop.cmd` passes `-NoLogo -NoProfile` to PowerShell like every other
    invocation in the repo, so corporate PS profiles can't slow or pollute `coop`.
  - Windows: `coop update --check` writes its version table to **stdout**
    (was stderr), so `coop update --check > versions.txt` captures it — matching
    the bash behavior.
  - `install.sh` now resolves Python via `coop_python` (accepts `python3` **or**
    `python`), so a python-only host gets pipx installed instead of silently
    skipping it while doctor reports everything fine.

## [0.12.3] — 2026-07-09

### Added

- **`docs/ci.md` — the three-gate suite CI recipe**, in both GitHub Actions and Azure
  DevOps flavors: `coop-sql-review check --strict` with SARIF uploaded to code scanning
  (GitHub) / the CodeAnalysisLogs "Scans tab" convention (ADO); `coop-dax-review check
  --strict` as an exit-code gate with HTML/Markdown report artifacts (its SARIF output
  lands in an upcoming release); and `coop-data-doc check` (freshness) + `build
  --non-interactive --strict` (strict rebuild) with the built docs published as
  artifacts. Documents the advisory-by-default / `--strict`-opt-in philosophy, the
  family exit-code contract per gate (0 clean / 1 environment / 2 findings), the
  gate-ordering rationale, `.coop/project.yml` path reuse, and `==` version pinning.
  Linked from README ("Sharing with your team") and docs/onboarding.md. (#24)
- **`coop release` now verifies the `tested_with` coop-tool pins before tagging**
  (`coop_release_check_pins` in `bin/coop`, mirrored as `Test-CoopReleasePins` in
  `bin/coop.ps1`): the three `config/defaults.yml` pins must match the sibling
  `../coop-website/versions.json` — the suite's single source of truth for released
  version strings — so `coop update --check`'s "tested" column can't drift
  releases-stale again. A mismatch aborts the release with the fix named; a missing
  sibling checkout warns and asks instead of hard-failing (`--yes` continues with a
  note, `--no-check` skips the whole gate). Documented in RELEASE.md. (refs #23)

### Changed

- **`config/defaults.yml` `tested_with` pins refreshed** to the tool versions
  released 2026-07-09 — coop-data-doc **0.30.1** (was 0.26.1), coop-sql-review
  **0.8.0** (was 0.2.3), coop-dax-review **0.11.0** (was 0.6.2) — so
  `coop update --check`'s "tested" column no longer trails the released tools by
  several versions. (refs #23)
- **README opens with a "Part of the coop suite" pointer** — the hub side of the
  suite's cross-linking: the three tools are standalone, `coop install` /
  `coop update` manage them, `docs/ci.md` gates them in CI. (refs #23)

## [0.12.2] — 2026-07-09

### Fixed

- **Windows: the PATH launcher survives accented install paths.** `coop install`
  wrote `%LOCALAPPDATA%\coop\bin\coop.cmd` with `-Encoding ASCII`, so a repo path
  like `C:\Users\José\...` became `?` inside the launcher and every `coop` run from
  PATH failed while install reported success. cmd.exe parses batch files in the
  console OEM code page, so the launcher is now written with the OEM encoding and
  the embedded path is verified to round-trip; when the path cannot survive the OEM
  code page, install warns to clone coop-agent into an ASCII-safe path.
- **Windows: `Get-CoopPython` no longer picks the Windows Store `python3` stub.**
  python.org's installer never creates `python3.exe`, so on stock Windows `python3`
  resolves only to the Store App-Execution-Alias stub under `...\WindowsApps\` —
  `Get-Command` succeeds while `--version` prints nothing. The resolvers in
  `bin/coop.ps1`, `scripts/update.ps1`, `scripts/doctor.ps1`, `scripts/sync.ps1`,
  `scripts/ado-digest.ps1`, and `scripts/ado-onboard.ps1` preferred `python3`, so
  YAML reads silently returned their defaults (disabling the tested-Pi-version
  update guard on Windows) and the ADO launchers hard-failed. All six now use the
  proven stub filter from `scripts/install.ps1` (skip `\WindowsApps\` resolutions,
  probe `--version`), kept textually identical across files pending the
  `lib/common.ps1` extraction.
- **Docs: the documented Windows install command now survives the default execution
  policy.** README and onboarding said `.\bin\coop.ps1 install`, which fails on stock
  Windows (`Restricted` policy → "running scripts is disabled on this system"). The
  documented command everywhere is now `.\bin\coop.cmd install` (the shim already
  invokes PowerShell with `-ExecutionPolicy Bypass`); the bare `.ps1` path remains as
  a footnote with the explicit
  `powershell -ExecutionPolicy Bypass -File .\bin\coop.ps1 install` fallback.

## [0.12.1] — 2026-07-08

### Changed

- **`coop sync` now backfills MCP servers that are new in the example but missing from an
  existing config.** Previously `sync` wrote `mcp.json` only on a fresh install and never
  touched an existing one, so a `coop update` never picked up MCP servers added to
  `config/mcp.example.json` in a later release. It now merges in any example server absent
  from your live config — **adding only, never overwriting** your existing entries or their
  tenant ids (`lib/_mcpmerge.py`, stdlib only). `coop doctor --fix` inherits this (it runs
  `sync`), and `coop doctor` now also reports the `azure-devops` server.

## [0.12.0] — 2026-07-08

### Added

- **Azure DevOps Boards integration** — a new `azure-devops` skill plus batch tools to
  manage Boards from coop without the web UI:
  - `scripts/ado-digest.py` — read-only, per-client watchdog digest (open / stale /
    unassigned per work item type) with identity-merged grouping, "newly stale" and
    "assigned to inactive account" flags, week-over-week deltas, Markdown/HTML output,
    and Microsoft Graph email (`--send`). Paired `.sh`/`.ps1` launchers.
  - `scripts/ado-onboard.py` — guided, read-only client discovery (org → project → team →
    area paths, state-category-based exclude proposals, duplicate-identity grouping) that
    writes only the local config. Paired `.sh`/`.ps1` launchers.
  - `scripts/ado_lib.py` — shared, dependency-free (stdlib only) auth / REST / WIQL /
    identity core, built on the REST `wiql` → `workitemsbatch` flow (not the unreliable
    `az boards query`).
  - `config/devops.clients.example.yml` — example config (placeholders only); real client
    config stays private at `~/.coop/devops/clients.yml`.
  - `config/mcp.example.json` — added the official `@azure-devops/mcp` server (read-focused
    `core work work-items search` domains) for interactive natural-language board queries.

## [0.11.0] — 2026-07-08

### Added

- **`coop update` version-ceiling + `--check`** (#13). Guards against an untested Pi
  version: a tested-version ceiling plus a `--check` dry-run so an update can't silently
  produce a pinned-agent/extension mismatch. Ported to both dispatchers.
- **coop-guardrails audit log** (#14). An append-only log of blocked/confirmed actions,
  so the guardrail layer leaves a reviewable trail.

### Fixed

- **`coop --no-launch` no longer launches the agent** (#4) — it was doing the opposite of
  its name and silently dropping following args, in both the bash and PowerShell
  dispatchers. Covered by a new `tests/update-guard.test.sh`.
- **coop-guardrails: `cd <dir> && git commit -am …` no longer bypasses the
  never-commit-source gate** (#5) — the staged check was running against the wrong repo.
- **coop web Files panel no longer keeps a stale selection / attach target** across tab
  switches and folder changes (#3).
- **coop web History previews show the user's first message**, not the raw
  `<coop-viewing-context>` wrapper (#6).
- **coop web `/resume` normalizes `DEFAULT_CWD` and compares with `samePath()`** instead
  of a naive string compare (#10).
- **coop web `/rpc` timeout is no longer a one-size 30s** (#11) — a long compaction no
  longer reports a false failure.
- **Vibes: the static duplicate hexagon is gone** — only the animated mark remains.

### Performance

- **coop web streams markdown without O(n²) re-rendering** (#7) — a text_delta no longer
  re-parses and re-renders the entire message.
- **coop web tab-switch replay no longer storms RPCs** (#8) — `get_session_stats` and the
  Files/Changes refetch fire once per switch, not once per replayed `agent_end`.

### Security

- **coop web localhost-bridge hardening** (per `docs/web-security-fix-plan.md`): an
  `ANSWERED_UI_MAX` cap on buffered answered-question payloads and the companion input
  bound (fixes A + B of the 2026-07-07 review).

### Internal

- **`check-parity.sh` gates dispatch/flag parity** (#9), not just file existence + BOM, so
  bash↔PowerShell drift is caught mechanically.
- **Node test suite (webbridge, protocol, guardrails) now runs on Windows CI** (#12) — the
  primary deployment platform previously had zero logic-test coverage.

## [0.10.0] — 2026-07-06

### Added

- **coop web — Changes panel (git diff viewer).** A read-only `± Changes` panel
  shows the working tree's git changes: a changed-files list plus a rendered
  unified/side-by-side diff (line numbers, add/remove coloring, intraline emphasis,
  in-file search, base-ref comparison). Badge refreshes after each agent turn;
  degrades gracefully when git is absent or the folder isn't a repo. Bridge-local
  git reads, jailed to the working folder — no new pi RPC.
- **coop web — grouped session history + high-fidelity resume.** 🕘 History now
  spans every workspace coop has been used in (current folder first, others as
  collapsible groups) with one-click cross-folder resume (switch + resume together).
  Resuming rebuilds the transcript from the session file itself — thinking blocks,
  tool calls with arguments/outputs, and compaction markers in order — with a
  `get_messages` text fallback for oversized/corrupt files.
- **coop web — broader extension-UI bridging.** Extension status segments and
  widgets render in a dock above the composer; `setTitle` sets the tab title,
  `set_editor_text` prefills the composer, multi-line `notify` keeps its line
  breaks, and any unknown extension-UI method renders a deduplicated fallback card
  instead of being silently dropped.
- **coop web — multiple parallel chats.** A header tab strip runs several
  independent governed `pi` subprocesses at once, each with its own transcript,
  model, working folder, and Files/Changes view (default 4, env `COOP_WEB_MAX_CHATS`
  1–8; `=1` behaves like the old single-session UI). Background tabs keep streaming
  with busy/unread indicators; a crashed tab is contained (crash card) while the
  bridge and other tabs keep running. One multiplexed SSE stream with `{sid,n,ev}`
  envelopes; per-chat replay served by `/events-poll?sid`.

### Changed

- **coop web — Pi RPC protocol contract + drift detection.** The wire contract
  coop-web depends on is now pinned in `web/protocol.mjs` with a bridge-side drift
  detector (stderr log + one-time toast on an unknown/shape-changed pi event; the
  event is still forwarded verbatim). Also hardens the JSONL framer with a
  `StringDecoder` (fixes a multi-byte-UTF-8 chunk-boundary corruption bug) and an
  oversized-line cap.

## [0.9.3] — 2026-07-03

### Security

- **Guardrails: closed the `git commit <pathspec>` bypass.** `git commit src/app.py`
  commits working-tree content straight past the index, so the staged-files-only check
  used to allow it. The hook now also diffs any explicit pathspec (and `--`-separated
  paths) against HEAD and blocks source. The destructive-git detectors (`git push
  --force`, `reset --hard`, `clean -f`) now tolerate `git -C <dir>` and interspersed
  flags, catch a `+refspec` force push, and match case-insensitively; `rm -rf`/`git
  commit` are matched case-insensitively too (macOS/Windows). Secret-file access is now
  also gated on **bash** commands (`cat .env`, `curl -F f=@.env`), not just the
  read/edit/write tools.
- **Launcher: `microsoft_skills.allow[]` no longer allows path traversal.** A hostile
  work-repo `.coop/project.yml` could name `../../../evil` and inject an arbitrary
  `SKILL.md` into the model; both `bin/coop` and `bin/coop.ps1` now validate each name.
- **`context-mode` MCP is documented honestly as sandboxed-exec (not read-only) and
  pinned** to `context-mode@1.0.162` in `config/mcp.example.json`.

### Fixed

- **Dependency-free YAML reader (`lib/_yaml.py`) no longer silently corrupts files.** A
  block list at the SAME indent as its key (the default `yq`/Kubernetes/Prettier style)
  used to parse as `null` and discard the rest of the file; multi-key list items lost
  all but the first key and leaked the rest into the parent map. Both are fixed, a BOM
  is stripped (`utf-8-sig`, for Windows-edited files), bare `null`/`~` coerce to `None`,
  block scalars no longer leak child keys, and a genuine PyYAML syntax error no longer
  falls through to the fallback parser.
- **`coop install` / `coop update` now exit non-zero when doctor reports a required item
  missing** (bash always exited 0; PowerShell propagated an incidental code) — so a
  broken install is detectable by the double-click launcher and onboarding automation.
- **Ctrl-C during install/update now actually aborts** instead of cleaning up and
  resuming the run.
- **Launch preflight guards the tree Pi actually loads** — with `COOP_NO_ISOLATE=1` it
  now targets `~/.pi/agent` and warns rather than silently mutating the personal tree.
- **Extension-realignment no longer destroys the tree on an offline reinstall** — the
  old `node_modules` is moved aside and restored if `npm install` fails (bash + PS).
- **`coop release` stages only the files it touches** (VERSION, CHANGELOG, extension
  manifests) instead of `git add -A`, so a shared working tree can't sweep stray files
  into the release commit (bash + PS).
- **A flaky `npm prefix -g` no longer bricks every `coop` command** under `set -e`.
- **Windows:** `coop web` reaps the whole `pi` process tree (`taskkill /T`) instead of
  orphaning the agent behind its `cmd.exe` wrapper; the server now has global
  `uncaughtException`/`unhandledRejection` handlers; a Windows Store `python` alias stub
  no longer reads as a real Python; the persistent-PATH write now broadcasts
  `WM_SETTINGCHANGE`; and `coop new-skill`/`new-prompt` write LF/no-BOM files.
- Vibe rotation excludes the internal crew file from the default pool (opt-in only), so
  it can't surface during a client screen-share.
- CI now enforces bash-3.2 compatibility on a macOS stock-shell job; the third-party
  release action is SHA-pinned.

## [0.9.2] — 2026-07-02

### Fixed

- **`coop web` polling fallback now clears the transcript on New Chat / folder
  switch / resume.** The reset signal (`__hello`) was broadcast to SSE clients only
  and never reached clients on the `/events-poll` fallback (used where a proxy or
  endpoint protection blocks SSE), so a new/switched/resumed session was appended
  below the old one. The server now surfaces a monotonic `epoch` in every poll
  response and the polling client resets when it changes; it also applies `cwd`
  every poll so a folder switch updates the header on that path.
- **`coop web` `GET /file` no longer serves dotfiles the Files panel hides.** The
  listing hid `.env`, `.git/`, etc., but the read path applied only the folder jail,
  so `GET /file?p=.env` returned its contents. Listing and read now share one
  `isHidden()` rule (segment-checked on the resolved path, both separators).
- **Windows: `coop web` opens its app window for Brave, Vivaldi, and Chromium.**
  `browserCandidates()` only checked Brave under `Program Files` and omitted Vivaldi/
  Chromium on Windows, so those (per-user by default) fell back to a plain tab; the
  win32 list now includes their `%LOCALAPPDATA%` and system paths, matching the docs.
- **Windows: `coop release` fails closed when its test/parity gate can't run.** On a
  host without Git Bash the PowerShell path skipped the gate but still tagged/pushed;
  it now aborts a push unless `--no-check` is passed (or `--no-push`), and surfaces
  test output on failure.

## [0.9.1] — 2026-07-02

## [0.9.0] — 2026-07-02

### Added

- **`coop web` UX-breadth pass.** The browser UI gains rendered **thinking blocks**,
  **expandable tool activity** with live `tool_execution_update` output, richer
  markdown (tables, ordered lists, blockquotes, rules, italics), a header **context
  gauge** + live status line + per-response token/throughput stats
  (`get_session_stats`, `message_end` usage), a read-only **Files panel** (tree +
  markdown/code/sortable-table preview, jailed to the working folder by lexical
  *and* realpath checks) with an opt-in "you're viewing this file" prompt
  attachment, **recent-folder** quick-switching (from session headers),
  **name-this-chat** (`set_session_name`), and a crash card when the agent exits.
  All bridge additions (`/files`, `/file`, `/folders`, two read-only/session-scoped
  RPC allow-list entries) stay behind the existing token+CSRF gates, add no
  dependencies, and are covered by the stub-pi suite (56 tests). The TUI,
  extensions, skills, and guardrails are untouched.
- **`coop web` opens as a native app window.** Instead of a browser tab, `coop
  web` now launches the first Chromium-family browser it finds (Edge → Chrome →
  Brave → Vivaldi/Chromium, on Windows/macOS/Linux) in `--app` mode with a
  **dedicated coop profile** — a chromeless window with its own taskbar/dock
  entry, the coop icon, and full isolation from the user's real browser session,
  with no Electron, bundle, or dependency. Falls back to a normal tab when no
  Chromium browser is present; `COOP_WEB_NO_APP=1` forces a tab and
  `COOP_WEB_NO_OPEN=1` opens nothing. On Windows the existing double-click **coop**
  shortcut lands straight in this window.
- **`git-helper` skill + `/pr-description` prompt.** Drafts a Conventional-Commits
  message and a structured PR description (summary, changes, lineage impact,
  standards/validation, rollback) from the current diff — so the human's commit is
  one paste. Drafts only: it never runs `git commit`/`push`/`merge`, and the
  never-commit-source guardrail is unchanged.
- **Process prompts `/spec-first`, `/annotate`, `/handoff`.** Spec-first writes a
  short approved spec (goal, constraints, data model + lineage, edge cases, test
  plan) before editing; annotate applies only Markdown-annotated review feedback;
  handoff emits a resume-cold summary (what changed, tested, files, blockers, next
  todos). The `coop-workflow` skill and `docs/guardrails.md` now name these as the
  working habits for non-trivial tasks (vertical slices, codify mistakes,
  annotations, handoff).

### Changed

- **`coop release` now gates on the full test suite + parity, not just the
  transpile.** The pre-tag check previously ran only `esbuild` over each
  `extensions/*/index.ts`; it now also runs `bash tests/run.sh` and
  `bash scripts/check-parity.sh` against the (already-clean) tree and aborts
  before tagging if either fails — so a release can no longer tag red tests or a
  broken bash/PowerShell pairing. Still bypassable with `--no-check`; mirrored in
  `bin/coop.ps1` (which runs the bash suites when `bash` is available).

## [0.8.1] — 2026-07-01

### Security / governance

- **`coop-guardrails` now covers the common `git commit` bypasses.** The
  "never commit source" block previously only inspected *staged* files, so
  `git commit -a` / `-am` (which auto-stages tracked changes at commit time) and
  `git -C <dir> commit` (global options before the subcommand) slipped through. The
  block now folds in the tracked modifications `-a` will stage and tolerates git
  global options, and runs the check against the repo the commit actually targets.
- **`coop-guardrails` now enforces MCP as read-only, best-effort.** It **confirms**
  any Fabric/Power BI/MCP tool call whose name looks like a mutation
  (create/update/delete/deploy/publish). MCP tool names vary, so this complements —
  it does not replace — Pi's tool approval and the advisory prompt; enable the
  optional `pi-permissions` extension for hard per-tool gating. Docs/README updated to
  state plainly that the Fabric MCP is read-only *by policy* (no server-side flag,
  unlike `powerbi --readonly`).
- **`agent_allowed_to_commit` is now parsed in both YAML forms.** The guardrails
  extension previously read only the flow form (`[ ... ]`), but the shipped
  `project.example.yml` uses block form (`- "…"`), so a user's custom allow-prefix was
  silently ignored (and diverged from the bash side, which reads both). It now parses
  block and flow forms, across all per-repository occurrences.

### Fixed

- **`config/mcp.example.json` no longer hardcodes a macOS PATH.** The `fabric` server
  pinned `PATH=/opt/homebrew/bin:…`, which broke the Fabric MCP on Windows (no `npx`
  on that PATH) and even hid `az`/pipx binaries on macOS. It now inherits the
  environment `coop` already prepares.
- **`coop web` no longer loads whole session files to build the history list.**
  `scanSessionFile` read the entire file despite a "bounded chunk" comment; it now
  reads a bounded head (256 KB), matching the intent and avoiding multi-MB reads
  across up to 30 sessions.
- **`coop-tools` neutralizes argument injection in review paths.** A model-supplied
  path beginning with `-` was passed straight to `coop-sql-review` / `coop-dax-review`
  as a flag; such paths are now prefixed with `./` so they stay positional.

### Changed

- **CI now runs PSScriptAnalyzer (error severity) on all `.ps1`** in addition to the
  language parse check, so PowerShell logic issues — not just syntax — are caught.
- `scripts/sync.sh` matches installed extension names with `grep -qiF` (literal),
  matching `sync.ps1`'s `[regex]::Escape` behavior.

## [0.8.0] — 2026-07-01

### Added

- **🕘 History in `coop web`** — resume a previous conversation in the current
  folder, ChatGPT-style. The picker lists this folder's sessions newest-first
  (named sessions show their `/name`; unnamed ones show their first message);
  picking one restarts the governed agent with that session and **backfills the
  transcript** (user turns, assistant replies, tool calls) so you continue where
  you left off. Bridge side: `GET /sessions` mirrors pi's session-dir encoding
  and scans headers cheaply; `POST /resume` is path-jailed to the current
  folder's session dir and restarts pi with `--session`; the active branch is
  pulled via `get_messages` and replayed as synthetic events (so refresh /
  polling clients see it too).

## [0.7.0] — 2026-07-01

### Added

- **Clickable working folder in `coop web`** — the folder shown in the chat
  header is now a button: click it, paste a path (File Explorer address-bar
  friendly), and the bridge **restarts the governed agent in that folder** with a
  fresh conversation — so tools, lineage docs, and the header always agree.
  Rejects folders that don't exist with a friendly message.

### Fixed

- **"I asked coop to `cd` but the folder at the top didn't change"** — asking the
  agent to change directories in chat only moves its *shell*; coop's native tools
  (`sql_review`, `data_doc` lineage, config detection) keep operating in the
  session's working folder, which is what the header truthfully shows. The new
  folder button is the correct way to move coop (documented in `web/README.md`).
  Internally the bridge now uses a restartable pi child (generation-checked exit,
  per-child stream buffers, fast-failing in-flight toolbar calls) so a folder
  switch can't kill the server or bleed a replaced child's output into the new
  stream.

## [0.6.0] — 2026-07-01

### Added

- **`coop web` toolbar** — the chat header gains **＋ New chat**, a **model
  picker** (type-to-filter across every configured model), a **🧠 thinking-level**
  chip (click to cycle), and **♻ Compact** (reports before/after tokens). Powered
  by a new whitelisted **`/rpc` relay** in the bridge that correlates pi's RPC
  responses to requests (claimed responses are request-scoped: never recorded in
  replay history or broadcast). Starting a new chat resets the replay buffer and
  every connected window.
- **`coop web` usage meter** — when an OpenAI/Codex model is active, the header
  shows the `pi-better-openai` subscription snapshot (percent **remaining** in
  the 5h and 7d windows) as brand-styled mini bars + text, refreshed every two
  minutes via the extension's `/openai-usage` command (its TUI footer meter
  doesn't cross RPC; this is the same data by another path). Hover for reset
  times. Usage notifications render as the meter instead of toasts.

## [0.5.2] — 2026-07-01

### Added

- **`coop web` working folder** — `coop web --cwd <dir>` runs the agent in an
  explicit folder (default: where you ran it; the desktop icon defaults to your
  home folder — change it via the shortcut's *Start in* property). The chat
  header now **shows the working folder** so you always know where coop is
  operating.
- **`coop web` request log** — the server console prints every request
  (`GET /events -> 200`, …), so a misbehaving client is diagnosable at a glance.

### Fixed

- **`coop web` died seconds after launch → "reconnecting…" and messages that
  never send** (root cause). The Start Here menu (and the data-doc offer) were
  `await`ed inside the `session_start` extension hook; in RPC mode that dialog
  can only be answered by the browser, and with `session_start` blocked nothing
  else held pi's event loop yet — **pi 0.80.2 exited cleanly (~1.3s in) before
  serving a single command**, taking the `coop web` bridge down with it. The page
  (already loaded) then showed "reconnecting…" forever, and since the UI renders
  everything from the event stream, sends looked dead too. The front door is now
  fire-and-forget outside the TUI (TUI behavior unchanged). Reproduced and
  verified fixed end-to-end in a plain folder.
- **"reconnecting…" when streaming is blocked** — on machines where streaming
  responses are buffered or blocked (corporate proxies / endpoint protection,
  even on loopback), the SSE event stream never opens. The page now **falls back
  automatically to polling** (`/events-poll`, plain finite GETs) when the stream
  doesn't open within 4s, a 15s heartbeat keeps healthy streams from being idled
  out, and a stale window (cookie from a previous `coop web` run) gets an
  explicit "session expired — close this window and start coop again" message
  instead of retrying forever.

## [0.5.1] — 2026-07-01

### Changed

- **The desktop "coop" icon now opens the chat window** (`coop web`, ChatGPT-style,
  Edge app-mode) — the experience non-terminal members asked for. A second
  **"coop (terminal)"** shortcut keeps the classic TUI one click away. The `coop web`
  server console starts minimized; closing it stops coop.

### Fixed

- **Generic/gear shortcut icon** — `themes/coop.ico` is rewritten with classic
  BMP frames (some Windows shells refuse ICOs whose small frames are PNG-encoded,
  which is what the previous file used), and shortcuts now set `IconLocation`
  with an explicit `,0` index. Re-run `coop install` to refresh the shortcuts.
- **Double-launching the coop icon no longer dies on a busy port** — `coop web`
  walks to the next free port (default port only; an explicit `--port` /
  `COOP_WEB_PORT` is still respected strictly).

## [0.5.0] — 2026-07-01

### Added

- **"Start Here" menu** — a fresh interactive session now opens with a guided menu of
  common Cooptimize tasks (document data, SQL/DAX review, impact check, Fabric review,
  work logs) instead of a blank prompt. Run **`/start`** anytime. Strictly additive:
  one keypress ("Something else — I'll type it myself") drops to the normal prompt,
  auto-open only happens on the *initial* launch (never `/new`/`/resume`/`/fork`), and
  power users can disable it for good with `COOP_NO_START_MENU=1`, the `start-menu.off`
  marker, or the in-menu "Don't show this automatically" choice.
- **Windows double-click launcher** — `coop install` now creates a **coop** shortcut on
  the Start Menu and Desktop (icon: `themes/coop.ico`, the Cooptimize logo in a spy
  fedora + mustache). It runs `bin/coop-desktop.ps1`, which finds (or first-run
  installs) coop and keeps the window open on error so the message stays readable.
- **`Install coop.cmd`** (repo root) — no-terminal first-time setup: double-click it to
  run the same `coop install` bootstrap with a friendly window and a pause at the end.
- **`coop web` (experimental)** — a friendly localhost **browser UI** over the *same
  governed* agent the terminal runs (Edge app-mode window on Windows). A Node
  built-ins-only bridge spawns `pi --mode rpc -a` from the shared launch spec and
  relays events over SSE: streaming chat with markdown-lite rendering, the Start Here
  menu and guardrail confirmations as clickable cards, human-readable
  `sql_review`/`dax_review` result cards (raw-JSON fallback), tool activity chips, a
  Stop button, and reconnect transcript replay. Hardened for its localhost scope:
  one-time token → HttpOnly SameSite=Strict cookie (timing-safe compare), strict CSP
  with no inline script/style, `X-Coop-CSRF` header on all POSTs, Host-header
  rebinding guard, 127.0.0.1 bind only. See `web/README.md`.
- **`coop launch-spec [--json]`** (internal) — prints the exact resolved `pi`
  invocation (args + env). The flag assembly that was duplicated between `bin/coop`
  and `bin/coop.ps1` is now a single builder per dispatcher
  (`coop_build_pi_args` / `Build-CoopPiArgs`) consumed by both the terminal launch and
  `coop web`, so surfaces can never drift. Guarded by a new test in `tests/run.sh`.

### Changed

- The startup data-doc setup offer is folded into the Start Here menu on initial
  launch (the menu surfaces "Document my data"); `/resume`/`/fork`/`/reload` keep the
  original offer exactly as before.

### Tests

- `tests/startmenu.test.mjs` (menu wiring + opt-out) and `tests/webbridge.test.mjs` +
  `tests/stub-pi.mjs` — 16 integration tests that drive the `coop web` bridge against
  a stub Pi (auth, CSP, CSRF, rebinding guard, SSE replay semantics, prompt
  forwarding, answered-dialog skipping).

## [0.4.1] — 2026-06-30

### Fixed

- **`coop update` no longer freezes on untracked files** — step 1's "skip the pull if the
  tree is dirty" guard used `git status --porcelain`, which **counts untracked files**. A
  single stray file in the checkout (a downloaded skill drop-in such as `skills/te-cli/`, an
  editor artifact, etc.) made every `coop update` silently skip its `git pull`, leaving the
  machine stuck on an old version indefinitely. The guard now ignores untracked files
  (`--untracked-files=no`); only **uncommitted changes to tracked files** block the
  fast-forward (and `git pull --ff-only` still fails loudly on its own if an incoming tracked
  file would overwrite an untracked one). bash + PowerShell.

## [0.4.0] — 2026-06-30

### Added

- **`coop update` progress bar** — `coop update` now shows the same animated overall
  bar + per-item braille spinner that `coop install` does (bash and PowerShell).
- **Launch-time extension skew guard** — before launching, `coop` verifies the Pi agent
  satisfies every installed extension's `@earendil-works/pi-ai` requirement. If the agent
  is too old it aborts with a clear, named message (e.g. *"Pi agent 0.79.9 is too old —
  pi-hermes-memory needs pi-ai ≥ 0.80.2 — update the Pi agent: coop update"*) instead of
  crashing deep in pi's extension loader; a merely-stale extension tree is re-aligned
  automatically. Bypass with `COOP_SKIP_EXT_CHECK=1`. (bash + PowerShell)

### Changed

- **Generalized pi-ai skew detection** (`lib/_extdeps.py`) — the "agent too old" check now
  derives the required pi-ai floor from **all** installed extensions' declared
  dependency/peer ranges (not just `pi-web-access`) and names the offending extension +
  required version. The agent-too-old result (rc 11) now takes precedence over the
  reinstall-recommended result (rc 10), since re-pinning can't fix a too-old agent. The
  helper output gained two appended fields (`required_floor`, `offending_ext`); existing
  consumers are unaffected.

### Fixed

- **`coop` could exit silently (code 11) on a too-old agent** — the new launch preflight's
  `align --check` returns a non-zero rc, which tripped `bin/coop`'s `set -euo pipefail` and
  aborted before the helpful message printed. All rc captures in `coop_launch_preflight` and
  `coop_align_ext_deps` are now errexit-safe (`|| rc=$?`).
- **`Coop-Unit` (PowerShell) falsely reported every step as failed** when `coop install` /
  `coop update` output was redirected or piped (e.g. CI, `coop update > log.txt`) — the
  non-TTY branch didn't wait for the background job before reading its result. It now waits
  (`Wait-Job`), mirroring bash `coop_unit`. Fixed in `install.ps1` and `update.ps1`.
- **"Agent too old" diagnostics** in `coop doctor` and `coop sync` now name the specific
  offending extension and the pi-ai version it needs (bash + PowerShell).

## [0.3.5] — 2026-06-29

### Fixed

- **Guardrail `git clean` force-detection** — `git clean -d -f`, `git clean -df`, and
  `git clean --force` are now caught (previously only the single fused `-fd`-style cluster
  triggered the confirmation).
- **Guardrail `rm` label** — a force-only `rm -f` is no longer mislabeled "rm -rf"; the recursive
  warning now fires only when `-r`/`-R`/`--recursive` is actually present.
- **Guardrail destructive-SQL gate** — now also prompts on `DROP PROCEDURE/INDEX/FUNCTION/TRIGGER/
  SEQUENCE`, and the `git push` force check no longer false-positives on an unrelated standalone
  `-f` later in the same shell line.
- **`Test-CoopValidName` parity** — the PowerShell validator now rejects leading-dash and dot-only
  skill/prompt names, matching bash `coop_valid_name`.
- **`coop doctor` parity** — `doctor.sh` accepts `python` as well as `python3` (matching
  `coop_python` and `doctor.ps1`); removed a stray extra MCP token from `doctor.ps1`.
- **`coop_warn` hint separator** — two-arg calls now render `message — hint` (was a plain space).

### Docs

- Corrected `tool-contract.md` `coop data-doc` artifact-search list/order (adds the default
  `data-docs/*` entries); fixed `guardrails.md` ("three" runtime rules, adds `git clean -f`);
  fixed the guardrails README commit-allow defaults, a stray `coop sql-review` artifact in
  `extending.md`, the context-mode "local server" wording, and the stale CHANGELOG note in [0.3.4].

## [0.3.4] — 2026-06-25

### Added

- **More `coop-internal` working vibes** — extra sociocracy/consent one-liners in
  `vibes/coop-internal.txt` featuring the crew (Joel, Eric, Tanner, Josh, Simar,
  April, Aaron) plus South Park / Star Wars / Star Trek / *Monty Python and the
  Holy Grail* (the "constitutional peasants" anarcho-syndicalist-commune bit)
  easter eggs. They ride along in the default rotation (which draws from every set)
  and `/coop-vibe coop-internal`; `professional.txt` stays client-safe.
- **Native lineage awareness + a `lineage` command on the `data_doc` tool** — the
  `data_doc` native tool (`extensions/coop-tools`) gained `command="lineage"`
  (`object` + optional `depth`): it returns ONE object's upstream inputs,
  downstream dependents, and relationships as JSON from the built graph, so the
  agent looks up consequences before touching a SQL object / DAX measure /
  semantic model instead of re-deriving lineage by hand (ambiguous names return
  candidates to choose from). A `before_agent_start` hook detects BUILT
  coop-data-doc outputs (`graph.json` / `manifest.json` under the configured
  output dir) and injects an **agent-visible, human-hidden** (`display: false`)
  note — once per folder — telling the agent to consult that lineage first; it is
  **silent and degrades** when no built docs are present (the docs are an aid, not
  a gate). `guardrails.md` gains the matching lineage-grounding + auto-detect /
  degrade policy.
- **`/setup-docs` skill + prompt** — a `setup-docs` skill and `/setup-docs` prompt
  cover the in-agent data-doc bootstrap (the native-dialog quick wizard in
  `extensions/coop-tools` that writes/patches `coop-data-doc.yml` and offers to
  build), including an agent-driven link-resolution step.
- **Live install progress bar** — `coop install` now shows a determinate overall
  progress bar plus an animated active-item line (`lib/common.sh`
  `coop_progress_begin`/`coop_progress_end` with a braille spinner; the
  PowerShell installer mirrors it), so a long bootstrap shows what it's doing
  instead of going quiet.

### Changed

- **Windows install adds `coop` to PATH automatically + clearer first-run
  message** — `install.ps1` links a `coop.cmd` launcher into
  `%LOCALAPPDATA%\coop\bin` and adds that dir to the persistent **user PATH**
  (idempotent), prepending it to the current process so install + doctor can call
  `coop` immediately; the closing message tells first-timers to **open a new
  terminal** when `coop` isn't on PATH yet. `install.sh` mirrors the
  new-terminal / make-it-permanent guidance.
- **Launchers resolve freshly-installed tools** — `bin/coop` and `bin/coop.ps1`
  now prepend the npm-global bin (`pi`) and the pipx bin (`fab`, `coop-*`) at
  launch (best-effort, only dirs that exist), so tools installed in the same
  session resolve without a new shell.
- **`coop doctor` (Windows) hardening** — `doctor.ps1` accepts `python` (not just
  `python3`); it extracts a version-looking token before reporting, so a stray
  REPL banner (node's "Welcome to Node.js v…"), an `Unknown command: -`, or a
  version-prefix no longer leaks into the check; and the `fabric-cicd` check
  probes the `ms-fabric-cli` pipx venv interpreter directly (via `pipx runpip`,
  falling back to the venv `python`) instead of deriving it from the non-symlink
  `fab` shim, which falsely reported "not installed" on Windows.

### Fixed

- **`coop data-doc` exit code + artifact summary (cross-repo review)** — on Windows,
  `Invoke-DataDoc` now captures the tool's `$LASTEXITCODE` and `exit`s with it after the
  summary, so a `coop-data-doc` failure is no longer masked (bash already propagated via
  `set -e`). The machine-readable-output summary now also searches the **default** output
  dir (`./data-docs`), not just legacy locations. `coop release` VERSION validation is now
  strict X.Y.Z on both platforms (a malformed `VERSION` fails cleanly instead of crashing
  mid-release in bash arithmetic). Docs: documented `coop doctor --fix` and the
  `coop release` flags (`--yes`/`--no-push`/`--no-check`) in the README/onboarding; fixed
  the `tool-contract` exit-code example (advisory exits `0`, `--strict` exits `2`); added
  `check` to the `coop sql-review`/`coop dax-review` examples in onboarding; refreshed
  `config/defaults.yml` `tested_with` tool versions (data-doc 0.26.1 / sql-review 0.2.3 /
  dax-review 0.6.2).
- **Pi extension `pi-ai` / `pi-tui` version skew (broke `pi-web-access`)** — coop's
  isolated extension tree (`~/.coop/agent/npm`) could end up with `@earendil-works/pi-ai`
  (and `pi-tui`) pinned at `pi-mcp-adapter`'s `0.74.x` while the agent ran `0.80.x`,
  so `pi-web-access` (peer `*`) resolved the stale `0.74.x` and its
  `import "@earendil-works/pi-ai/compat"` failed (`Cannot find module …/pi-ai/dist/index.js/compat`).
  `coop sync` now writes an npm **`overrides`** block pinning `pi-ai`/`pi-tui` to the
  **agent's own version** (from `pi --version` — the agent, pi-ai and pi-tui publish
  in lockstep, so it always resolves) and, when the installed tree is skewed, drops
  the lockfile and reinstalls so the override takes effect. Because `coop update`
  runs `pi update --all` (which bumps the agent) **before** sync, the skew can't
  survive an update. New cross-platform helper `lib/_extdeps.py` does the
  `package.json` surgery; `coop doctor` reports any remaining skew and
  `coop doctor --fix` re-pins + reinstalls. If the agent itself pre-dates pi-ai's
  `/compat` (< 0.80.1 — e.g. the `legacy-node20` build) while an installed
  `pi-web-access` needs it, alignment can't help: sync/doctor say so explicitly
  ("agent too old — `coop update`") instead of reporting a false-green.
  (`sync.sh`/`sync.ps1`, `doctor.sh`/`doctor.ps1`, `lib/common.sh`.)
- **Windows: `pi update --all` no longer corrupts the agent when a session is open**
  — on Windows the in-place update replaces the global agent via an atomic rename,
  which fails (leaving a half-written tree + a leftover `.pi-coding-agent-*` npm
  staging dir) if a coop/pi process has those files open. `update.ps1` now removes
  stale staging dirs first and **skips** the in-place `pi update --all` while a
  coop/pi session is detected, telling you to close it and re-run. (POSIX can
  replace open files, so `update.sh` keeps the in-place update.)

### Removed

- **Dropped the `d365-migration-review` skill + `/d365-migration-review` prompt**
  — replaced by the data-doc / lineage flow (`setup-docs` skill + `/setup-docs`
  prompt, native lineage awareness); the example project config no longer
  references it.

## [0.3.2] — 2026-06-21

### Added

- **`coop-guardrails` now guards secret files** — confirms before the agent
  reads/edits/writes a secret-looking file (`.env` [not `.env.example`], `*.pem`/`*.key`/
  `*.p12`, `id_rsa`/`id_ed25519`, `credentials`, `.npmrc`, `secrets.*`); declining
  blocks. Completes guardrail rule #7 (never expose secrets) alongside never-commit-source
  and destructive-command confirmation. (`.pub` keys and `*.example` are excluded.)
- **Skill/prompt validation** (`scripts/validate-resources.sh`, run in CI) — every
  `SKILL.md` must have `name:` + `description:` frontmatter and every prompt must be
  non-empty, so an authoring typo can't silently break loading.

## [0.3.1] — 2026-06-21

### Added

- **Automated test suite** (`tests/`) + CI coverage — the real logic now in the repo
  gets actual tests: the data-doc config writer/parser (round-trip, in-place update
  preserving rich config, quote/comment handling, dir-conflict) and `coop-guardrails`
  enforcement (drives the real `tool_call` handler: blocks source commits / declined
  destructive ops, allows docs-only/safe, honours the kill-switch). Run with
  `bash tests/run.sh`; CI runs it as a `tests` job.
- **Windows CI job** — a `windows-latest` job parses every `.ps1` with the PowerShell
  language parser, so the PowerShell mirrors are syntax-validated automatically (they
  were previously hand-written without a `pwsh` to check them).

## [0.3.0] — 2026-06-21

### Added

- **`coop-guardrails` extension** — runtime **enforcement** of Cooptimize governance
  (vs. the advisory `docs/guardrails.md` prompt). A `tool_call` hook on the agent's bash
  tool: **blocks `git commit`** when staged files include source (anything outside the
  allow-listed docs/logs/site paths, read from `.coop/project.yml`), and **confirms
  destructive commands** (`rm -rf`, `git push --force`, `git reset --hard`, `git clean
  -f`, `DROP`/`TRUNCATE`). Fail-open, feature-detected, `COOP_NO_GUARDRAILS=1` to
  disable, `/coop-guardrails` to inspect. Your own shell is never intercepted — only the
  agent's tool calls.

### Removed

- **Dropped `@aliou/pi-guardrails`** from the recommended extensions — it's pinned to the
  deprecated `@mariozechner` Pi (and was never loaded into coop's isolated dir anyway);
  `coop-guardrails` supersedes it with coop-tailored rules on the current Pi. (Lets you
  `npm uninstall -g @aliou/pi-guardrails @mariozechner/pi-coding-agent` to clean globals.)

## [0.2.1] — 2026-06-21

### Added

- **`coop release [patch|minor|major]`** — one-command release cut: bumps `VERSION` +
  the extension manifests, rolls the CHANGELOG `[Unreleased]` section into a dated
  release heading, commits, tags `vX.Y.Z`, and pushes (commit + tag). Guards on a clean
  working tree; `--yes` skips the confirm, `--no-push` stops at the local tag,
  `--no-check` skips the pre-tag transpile gate. Mirrored in `bin/coop.ps1`.
- **`coop doctor --fix`** — applies the safe remediations (`coop sync` for
  extensions/MCP/assets, `pipx install` for missing Coop tools), then re-checks.
- **Release GitHub Action** (`.github/workflows/release.yml`) — on a `v*` tag, publishes
  a GitHub Release whose body is that version's `CHANGELOG.md` section.

### Changed

- **`coop doctor` now checks the Node version** (Pi requires ≥ 22.19) and warns clearly
  instead of letting teammates hit a cryptic pi failure; flags a lingering deprecated
  `@mariozechner/pi-coding-agent` global install; and nudges a first-run **Pi login** when
  none is found. `coop release` verifies the extensions transpile before tagging.
- **Guardrails teach the new tools** — the agent is told to use `pi-web-access` (read-only
  web) and `@juicesharp/rpiv-ask-user-question` (structured questions for consent rounds);
  `coop init` now also points you to `coop data-doc setup` / `/setup-docs`.

## [0.2.0] — 2026-06-21

### Added

- **`daily-logger` skill + `/daily-log` and `/weekly-log` prompts** — make the
  workflow's "Log" step (step 10) concrete: append a structured entry (tasks done,
  source changes awaiting review, standards findings, open questions, next actions) to
  `docs/agent/logs/daily/YYYY-MM-DD.md` (path from `.coop/project.yml` →
  `logging.daily_log_path`). The log is a documentation artifact — committed with
  approval, never source.
- **Two more default Pi extensions** — `coop install` / `coop sync` now also install
  **`pi-web-access`** (web search / URL fetch / GitHub clone / PDF / video — read-only,
  complements the Microsoft Learn MCP) and **`@juicesharp/rpiv-ask-user-question`**
  (structured, typed-option questions the model can put to you — fits consent rounds).
  `context-mode` remains available as a read-only **MCP** server (not a `pi install`
  extension). Teammates can still add or remove any extension with `coop add` / `coop
  remove`, exactly like stock Pi.
- **In-agent data-doc setup** — coop now bootstraps `coop-data-doc` without leaving the
  session: a launch-time offer (when the folder has no `coop-data-doc.yml` — *Yes / Not
  now / Don't ask again*) and a **`/setup-docs`** command run a native-dialog quick wizard
  that writes/patches `coop-data-doc.yml` and offers to build. Pi runs tool subprocesses
  non-interactively (no TTY), so the tool's own questionary `setup` can't be driven from
  inside a session; the native dialogs (in `extensions/coop-tools`) fill that gap. A
  **re-run patches only the managed fields in place**, preserving anything from the full
  wizard (layers, branding, schema→model mappings, globs, dialect); "Don't ask again"
  writes a `.coop-data-doc.skip` marker. The full shell wizard (`coop data-doc setup`) is
  unchanged. The agent is also guided (guardrails + the `data-doc-analysis` skill) to
  consult the built docs for up/downstream impact before touching SQL/DAX/semantic models.
- **Pi-config isolation** — coop now runs Pi against its own agent dir
  (`~/.coop/agent`; override with `COOP_AGENT_DIR`) via the `PI_CODING_AGENT_DIR` env
  var, so only Cooptimize's curated extensions/settings/theme/MCP load — your personal
  `pi` (its extensions, themes, splash) stays untouched. Your login (auth/models) is
  shared in from `~/.pi/agent`; settings/extensions/MCP are isolated. Provisioned by
  `coop install` / `coop sync`. Disable with `COOP_NO_ISOLATE=1`.
- **Authoring scaffolders** — `coop init` / `coop new-skill` / `coop new-prompt` for
  bootstrapping a project contract, skills, and prompt templates.

### Changed

- **`coop update` now runs `pi update --all`** so it updates the Pi agent **and every
  installed extension** in one step. Pi's CLI changed so that bare `pi update` updates
  the agent only (`--extensions` = packages only, `--all` = both); coop's previous
  two-call sequence had stopped updating extensions.
- **coop renders its OWN footer + splash** via `extensions/coop-powerline` and no longer
  uses a third-party powerline footer — `pi-powerline-footer` was **dropped** (its welcome
  overlay couldn't be disabled, Nerd Font glyphs showed as `?`, and it duplicated the bar).
  The footer shows `⬢ Cooptimize · <branch>` on the left and `<model> · ctx N% · tokens ·
  $cost · <plan usage limits>` on the right, in plain text + common Unicode (no Nerd Font
  glyphs). It surfaces other extensions' status text (e.g. `pi-better-openai`'s plan usage
  limits / 5h+7d windows) via `footerData.getExtensionStatuses()`, so everything is in one
  clean bar. The splash is the truecolor block-art Cooptimize logo.
- **`fabric-cicd` is treated as a Python LIBRARY** (no CLI). coop installs it via
  `pipx inject ms-fabric-cli fabric-cicd` so `fabric_cicd` is importable in the Fabric
  CLI's environment; it's used in deployment scripts (`import fabric_cicd`, validate-only
  by default), NOT as a `fabric-cicd` command. `coop doctor` checks it's importable.
- `coop data-doc` / `coop sql-review` / `coop dax-review` now **flow straight through**
  to the underlying tool — every subcommand (`rules`, `upgrade`, the
  `coop-data-doc setup` wizard, …) and the tools' own interactive prompts (e.g.
  `coop-sql-review`'s subfolder picker) work, and the exit code propagates. The CLI no
  longer captures/summarizes review output. Interactive `coop-data-doc` setup is now
  available both in a shell (`coop data-doc setup`) and in-agent (`/setup-docs`; see
  Added). The AI agent's structured-JSON path is unchanged (native `sql_review` /
  `dax_review` tools in `extensions/coop-tools`).
- **Pi package moved to `@earendil-works/pi-coding-agent`** — the original
  `@mariozechner/pi-coding-agent` is deprecated upstream ("please use
  @earendil-works/pi-coding-agent instead going forward"). coop now installs, version-
  checks, and imports the `@earendil-works` package everywhere (`bin/coop` +
  `bin/coop.ps1`, the install/doctor scripts, `config/defaults.yml`, and the
  `coop-tools` / `coop-powerline` extensions). This raises the Node requirement to
  **22.19+** (Pi's current `engines`); teammates still on Node 20 can pin Pi's
  `legacy-node20` build. Pi's CLI flags coop relies on are unchanged.

## [0.1.0] — 2026-06-17

Initial release. **coop** is a branded Cooptimize layer on Pi — not a fork.
(Shipped on `@mariozechner/pi-coding-agent`; migrated to its successor
`@earendil-works/pi-coding-agent` — see [Unreleased].)

### Added

- **`coop` wrapper** — `bin/coop` (bash, macOS/Linux) + `bin/coop.ps1` / `bin/coop.cmd`
  (Windows). Subcommands: `doctor`, `update`, `install`/`bootstrap`, `sync`,
  `data-doc`, `sql-review`, `dax-review`, `fabric`, `version`, `help`, plus
  authoring (`init`, `new-skill`, `new-prompt`) and Pi-management aliases
  (`list`, `config`, `add`, `remove`, `pi`).
- **Cooptimize workflow** (`coop-workflow` skill) — principles-first (read-only
  first, plan-and-approve, back up, review, document, never commit source) with a
  default step sequence to adapt.
- **Governance guardrails** (`docs/guardrails.md`) appended to Pi's system prompt;
  the agent explains its choices but defers when told it's not needed.
- **Native tools** (`extensions/coop-tools`) — `sql_review`, `dax_review`, `data_doc`
  (advisory, read-only). **Branding** (`extensions/coop-powerline`) — logo splash,
  footer segment, sociocracy × D365/Fabric working vibes.
- **Standalone tools** wired via pipx: `coop-data-doc`, `coop-sql-review`,
  `coop-dax-review`, `fabric-cicd`; **Microsoft Fabric CLI** (`ms-fabric-cli`) with
  `fab`-collision detection in `doctor`.
- **Read-only MCP** (optional, fetched via `npx`): Fabric, Power BI, Microsoft Learn,
  context-mode. **Persistent memory** via pi-hermes-memory.
- **Official Microsoft skills** (`github.com/microsoft/skills`) wired **subordinate**:
  allow-listed + conflict-skipped + gitignored, fetched on demand
  (`scripts/fetch-microsoft-skills.sh`).
- Six domain skills, five prompt templates, the `cooptimize` theme, a dependency-free
  YAML reader (`lib/_yaml.py`), CI (`.github/workflows/ci.yml`), and docs
  (architecture, tool-contract, guardrails, extending, READMEs).

### Security

- Reviewed for secret exposure, command injection, and supply-chain before release;
  no secrets committed; `.gitignore` blocks credentials/venv/node_modules/caches.
