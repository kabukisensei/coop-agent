#!/usr/bin/env pwsh
#
# coop.ps1 — the Cooptimize terminal agent: the one dispatcher (bin/coop.cmd and the
# Git Bash forwarder bin/coop both run it).
#
# A thin, branded layer ON TOP OF Pi (@earendil-works/pi-coding-agent). coop never
# forks Pi: it launches `pi` with Cooptimize skills, prompts, theme, a powerline
# splash/footer extension, and a governance system prompt, and it shells out to
# the standalone Coop tool (coop-data-doc)
# and the Microsoft Fabric CLI (`fab`).
#
# Usage:
#   coop                      Launch the branded Pi agent (passes extra args to pi)
#   coop desktop [folder]     Open coop in a window on a folder (Electron over pi --mode rpc)
#   coop doctor [--fix]       Check dependencies and configuration
#   coop update               Update Pi, Coop tools, vibes, skills/prompts, then doctor
#   coop install              Fresh-install everything (idempotent); `coop install <source>` adds a Pi extension
#   coop uninstall            Remove coop from this machine (--keep-tools spares pi + tools)
#   coop onboard | profile | project | folders | cleanup | data-doc | catalog | schema | support | feedback | version | help
#   coop dev <cmd>            Maintainer commands (sync, init, new-skill, new-prompt, release, launch-spec,
#                             context-budget, teamai, fabric, list, config, add, remove, pi); the bare
#                             names still dispatch
#
# NB: deliberately NO param() block. With `powershell -File coop.ps1 <args>`, the
# absence of declared parameters routes EVERY token — including bare flags like
# `-c` or `@notes.md` — into the automatic $args verbatim, with no binder errors.
# That lets `coop -c` / `coop @file ...` pass straight through to pi.

# Don't let a single failing native command tear down the dispatcher; every
# subcommand propagates its exit code explicitly.
$ErrorActionPreference = 'Continue'

# Whether this process was started from inside a coop session (Pi passes these to
# every tool it runs; a person's own terminal has none of them). Read before the
# isolation block below sets PI_CODING_AGENT_DIR for this process.
$script:CoopFromSession = [bool]($env:PI_CODING_AGENT_DIR -or $env:COOP_MCP_CONFIG -or $env:COOP_PROJECT_YML -or $env:COOP_FABRIC_MCP_TOKEN)

# Runs a command that can regenerate the managed MCP config (sync and onboard,
# and update, install and doctor --fix, which run sync). That file says which
# environment every SQL call reaches, and a coop session can edit the
# .coop/project.yml it is generated from, so from a session the command still
# runs (coop's own skills ask for `coop sync` to fetch knowledge and assets) but
# leaves the config as it is: COOP_KEEP_MCP_CONFIG, read by
# Update-CoopManagedMcpConfig and scripts/onboard.py, for this call only.
function Invoke-CoopKeepingMcpConfig {
  param([scriptblock]$Run)
  if (-not $script:CoopFromSession) { & $Run; return }
  $prior = $env:COOP_KEEP_MCP_CONFIG
  $env:COOP_KEEP_MCP_CONFIG = '1'
  try { & $Run } finally {
    if ($null -eq $prior) { Remove-Item Env:COOP_KEEP_MCP_CONFIG -ErrorAction SilentlyContinue } else { $env:COOP_KEEP_MCP_CONFIG = $prior }
  }
}

# --- Shared helpers: dot-source lib/common.ps1 (coop's one helper library) ----
# Resolves COOP_ROOT/COOP_VERSION and defines the loggers, Test-Have,
# Get-CoopPython, YAML readers, Find-CoopProjectYml, Coop-Confirm, etc.
$CoopCommonPs1 = (Join-Path $PSScriptRoot '../lib/common.ps1')
if (-not (Test-Path -LiteralPath $CoopCommonPs1)) {
  # A fresh clone/install whose lib\common.ps1 vanishes before first launch was
  # almost always quarantined by antivirus/Defender (Mark-of-the-Web + AMSI
  # heuristics). Fail with the fix instead of cascading CommandNotFoundException.
  Write-Host ''
  Write-Host "coop: missing $CoopCommonPs1" -ForegroundColor Red
  Write-Host 'The helper library ships with the repo. If it disappeared right after a clone or install,' -ForegroundColor Yellow
  Write-Host 'endpoint security likely quarantined it: check Defender Protection history (or your AV),' -ForegroundColor Yellow
  Write-Host 'restore the file with:  git restore lib/common.ps1' -ForegroundColor Yellow
  Write-Host 'and add an exclusion for the repo directory, then re-run.' -ForegroundColor Yellow
  exit 1
}
. $CoopCommonPs1

# Isolate coop's Pi config (extensions, settings, themes, MCP) from the user's personal
# `pi` — for launching AND the coop add/remove/list/config/pi management aliases.
# Disable with COOP_NO_ISOLATE=1 (or true/yes/on).
if (-not (Test-CoopNoIsolate)) {
  $coopAgentDir = Get-CoopPiAgentDir
  $env:PI_CODING_AGENT_DIR = $coopAgentDir
  New-Item -ItemType Directory -Force -Path $coopAgentDir -ErrorAction SilentlyContinue | Out-Null
}

# Started from a shortcut (bin\coop-desktop.ps1): open the client folder rather
# than the user folder the shortcut starts in, so the window and Pi list the
# client's saved sessions (F1). Read once; Pi never inherits it. A fresh profile
# has nothing recorded yet: record what the user folder finds first
# (Initialize-CoopLaunch would, but only after the move), and carry an old
# home-project.json over, so the very first shortcut launch opens the client folder too.
if ($env:COOP_SHORTCUT) {
  Remove-Item Env:COOP_SHORTCUT -ErrorAction SilentlyContinue
  $recorded = Register-CoopHomeProjectFile (Get-Location).Path
  if ($recorded) { Coop-Notice (Get-CoopClientRecordedLine $recorded) }
  $null = Enter-CoopShortcutFolder
}

# Make tools in the npm global bin (`pi`) or the pipx bin (`fab`, coop-*) resolvable
# even when the current shell's persistent PATH predates their install — otherwise
# `coop` / `coop doctor` falsely report them "not installed" right after a fresh
# `coop install`. Best-effort, process-local: only PREPENDS dirs that exist.
function Add-CoopRuntimePaths {
  $dirs = @()
  if ($env:npm_config_prefix) {
    # npm itself answers `prefix -g` from this variable (the bundled runtime sets
    # it): the same answer without a node start.
    $p = $env:npm_config_prefix.Trim()
    if ($p) { $dirs += $p; $dirs += (Join-Path $p 'bin') }
  } elseif ((-not (Get-CoopPiShimPackage)) -and (Test-Have 'npm')) {
    # Skipped when the `pi` on PATH is already npm's own link into its package
    # (its prefix is on PATH): npm costs a node start per call.
    # npm can print a notice before the path (seen under Git Bash on the Windows
    # runner with a temp HOME): keep the last non-blank line, never an array.
    $lines = @(& npm prefix -g 2>$null | ForEach-Object { [string]$_ } | Where-Object { $_.Trim() -ne '' })
    $p = ''
    if ($lines.Count -gt 0) { $p = $lines[$lines.Count - 1].Trim() }
    if ($p) { $dirs += $p; $dirs += (Join-Path $p 'bin') }   # win: shims in prefix; *nix: prefix/bin
  }
  $dirs += (Join-Path $HOME '.local\bin')                    # pipx default PIPX_BIN_DIR
  foreach ($d in $dirs) {
    if ($d -and (Test-Path -LiteralPath $d) -and (($env:PATH -split $script:PathSep) -notcontains $d)) {
      $env:PATH = "$d$($script:PathSep)$env:PATH"
    }
  }
}

# --- Onboarding / profile ----------------------------------------------------
function Invoke-CoopOnboard {
  param([string[]]$Rest)
  $py = Get-CoopPython
  if (-not $py) { Coop-Die 'python3 is required for coop onboard' }
  Remove-Item -LiteralPath (Join-Path (Get-CoopEffectiveAgentDir) '.az-fail') -Force -ErrorAction SilentlyContinue
  & $py (Join-Path $script:CoopRoot 'scripts\onboard.py') onboard @Rest
  exit $LASTEXITCODE
}

function Invoke-CoopProfile {
  param([string[]]$Rest)
  $py = Get-CoopPython
  if (-not $py) { Coop-Die 'python3 is required for coop profile' }
  & $py (Join-Path $script:CoopRoot 'scripts\onboard.py') profile @Rest
  exit $LASTEXITCODE
}

# --- TeamAI shared knowledge (K1: isolated CLI, read-only recall) ------------
# Every operation goes through lib/teamai.py: the pinned teamai-cli lives only in
# <profile dir>\teamai\pkg, runs with its home redirected to <profile dir>\teamai\home
# and a disposable workspace, hooks disabled, a hard timeout, and reports one
# JSON document per call (state: disabled | not_installed | not_initialized |
# ok | no_match | partial | unavailable). Nothing here runs at launch.
function Invoke-CoopTeamai {
  param([string[]]$Rest)
  $py = Get-CoopPython
  if (-not $py) { Coop-Die 'python3 is required for coop teamai' }
  if (-not $Rest -or $Rest.Count -eq 0) { Coop-Die 'usage: coop teamai <status|install|init|pull|skills|maintenance|recall --query <text>|compare --query <text>|contribute --file <draft.md> [--title <text>] [--approve]>' }
  & $py (Join-Path $script:CoopRoot 'lib\teamai.py') @Rest
  exit $LASTEXITCODE
}

# coop catalog snapshot|status (master plan SQ9): the committed dev catalog
# snapshot, written by the pinned coop-schema-compare through
# lib/catalog_snapshot.py on the same read-only dev/test target as the native
# SQL tools (never production). The
# launch identity token is minted the way a session mints it, so the helper's
# tenant pinning holds outside a session too. Prints the helper's summary.
function Invoke-CoopCatalog {
  param([string[]]$Rest)
  # The helper resolves the target and the token the way a session does and
  # hands them to coop-schema-compare; status needs no connection.
  $py = Get-CoopFabricPython
  if (-not $py) { $py = Get-CoopPython }
  if (-not $py) { Coop-Die 'python3 is required for coop catalog' }
  # Run from a repository the client home repository lists (C1), the helper
  # reads that home repository's project file, as a session does.
  $null = Set-CoopProjectYmlEnv
  $cmd = if ($Rest -and $Rest.Count -ge 1) { $Rest[0] } else { '' }
  if ($cmd -notin @('snapshot', 'status')) { Coop-Die 'usage: coop catalog <snapshot|status>   (snapshot: read the dev/test catalog into the committed snapshot folder; status: is it there and how old)' }
  $helper = Join-Path $script:CoopRoot 'lib\catalog_snapshot.py'
  if ($cmd -eq 'snapshot') {
    Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
    $token = Get-CoopFabricMcpToken
    if ($token) { $env:COOP_FABRIC_MCP_TOKEN = $token }
  }
  $raw = (& $py $helper $cmd 2>$null | Out-String).Trim()
  $rc = $LASTEXITCODE
  if ($cmd -eq 'snapshot') { Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue }
  $info = $null
  try { if ($raw) { $info = $raw | ConvertFrom-Json } } catch { $info = $null }
  if (-not $info) { Coop-Die "coop catalog $cmd`: the helper printed no result (is python3 available?)" }
  $state = [string]$info.state
  if ($state -eq 'ok' -and $cmd -eq 'snapshot') {
    $o = $info.objects
    Coop-Ok "catalog snapshot written under $($info.path): $($o.tables) tables, $($o.views) views, $($o.procedures) procedures, $($o.functions) functions ($($info.target.environment) $($info.target.kind) $($info.target.database), taken $($info.taken_at))"
    foreach ($u in @($info.unavailable)) { if ($u) { Coop-Warn "unavailable: $u" } }
    if ($info.skipped -gt 0) { Coop-Warn "$($info.skipped) object(s) skipped (unsafe name or unreadable definition; see manifest.json)" }
    Coop-Info 'commit that folder with the client repository; coop reads it before writing SQL'
  } elseif ($cmd -eq 'status') {
    switch ($state) {
      'ok' { $o = $info.objects; Coop-Ok "catalog snapshot under $($info.path): $($o.tables) tables, $($o.views) views, $($o.procedures) procedures, $($o.functions) functions, $($info.age_days) day(s) old (max $($info.max_age_days))" }
      'stale' { Coop-Warn "catalog snapshot under $($info.path) is $($info.age_days) day(s) old (max $($info.max_age_days))" 'run: coop catalog snapshot' }
      'missing' { Coop-Warn "no catalog snapshot under $($info.path)" 'run: coop catalog snapshot' }
      default { Coop-Die "coop catalog status: $state" }
    }
  } else {
    $hint = switch ($state) {
      'output_not_snapshot' { " — $($info.path) holds files that are not a coop snapshot; move them or set catalog.path in .coop/project.yml" }
      'project_unavailable' { ' — no .coop/project.yml above this folder' }
      'pyodbc_unavailable' { ' — pyodbc is missing in the coop-schema-compare install (coop doctor)' }
      'tool_unavailable' { ' — the coop-schema-compare command is not installed (coop update, or coop doctor for the row that names it)' }
      'tool_timeout' { ' — coop-schema-compare did not answer within its time limit; try again' }
      'target_not_dev_or_test' { ' — the contract default must be a dev or test entry; production is never snapshotted' }
      default { '' }
    }
    Coop-Die "coop catalog snapshot failed: $state$hint"
  }
  exit $(if ($rc -eq 0 -or $state -in @('ok', 'stale', 'missing')) { 0 } else { 1 })
}

# coop schema compare [--source dev|test|prod|snapshot] [--target dev|test|prod]
# (master plan SQ10): the deterministic schema compare, run by the pinned
# coop-schema-compare through lib/schema_compare.py, which resolves each live side
# as the native SQL tools do (two catalog reads, production included, since reads
# need no approval), into .coop/schema-compare/<source>-to-<target>/report.md and
# deploy.sql. Nothing
# is applied to either side; the script is for a person to read and carry over.
function Invoke-CoopSchema {
  param([string[]]$Rest)
  $py = Get-CoopFabricPython
  if (-not $py) { $py = Get-CoopPython }
  if (-not $py) { Coop-Die 'python3 is required for coop schema' }
  $null = Set-CoopProjectYmlEnv
  $usage = 'usage: coop schema compare [--source dev|test|prod[@<set>]|snapshot|repo[:<name>[/<subfolder>]]] [--target dev|test|prod[@<set>]|repo[:<name>[/<subfolder>]]] [--schema <name>]... [--exclude-schema <name>]... [--rebuild-tables-in <schema>]... [--destructive runnable|commented]   (default: the contract''s default entry against prod, with the project file''s schema_compare choices; a repo side is the .sql files of a contract repositories entry; writes report.md and deploy.sql, applies nothing; <env>@<set> is an environment of a sql_targets.named set, for example dev@lakehouse)'
  $cmd = ''
  if ($Rest -and $Rest.Count -ge 1) { $cmd = $Rest[0] }
  if ($cmd -ne 'compare') { Coop-Die $usage }
  $helperArgs = @('--cli')
  $i = 1
  while ($i -lt $Rest.Count) {
    $flag = $Rest[$i]
    if ($flag -notin @('--source', '--target', '--schema', '--exclude-schema', '--rebuild-tables-in', '--destructive') -or ($i + 1) -ge $Rest.Count) { Coop-Die $usage }
    $value = $Rest[$i + 1]
    if ($flag -eq '--destructive') {
      if ($value -notin @('runnable', 'commented')) { Coop-Die $usage }
      $helperArgs += @($flag, $value)
      $i += 2
      continue
    }
    # A schema list (repeatable): plain names, checked again by the helper.
    if ($flag -in @('--schema', '--exclude-schema', '--rebuild-tables-in')) {
      if ($value -notmatch '^[^\[\];''"-][^\[\];''"]{0,127}$') { Coop-Die $usage }
      $helperArgs += @($flag, $value)
      $i += 2
      continue
    }
    # A live side is dev|test|prod, alone or as <env>@<set> (a sql_targets.named set).
    $isLive = $value -match '^(dev|test|prod)(@[a-z][a-z0-9_-]{0,31})?$'
    if ($flag -eq '--source' -and $value -eq 'snapshot') { $isLive = $true }
    $isRepo = ($value -match '^repo(:[A-Za-z0-9_.-]+(/[A-Za-z0-9_. -]+)*)?$') -and ($value -notmatch '\.\.')
    if ((-not $isLive) -and (-not $isRepo)) { Coop-Die $usage }
    $helperArgs += @($flag, $value)
    $i += 2
  }
  $helper = Join-Path $script:CoopRoot 'lib\schema_compare.py'
  Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
  $token = Get-CoopFabricMcpToken
  if ($token) { $env:COOP_FABRIC_MCP_TOKEN = $token }
  $raw = (& $py $helper @helperArgs 2>$null | Out-String).Trim()
  $rc = $LASTEXITCODE
  Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
  $info = $null
  try { if ($raw) { $info = $raw | ConvertFrom-Json } } catch { $info = $null }
  if (-not $info) { Coop-Die 'coop schema compare: the helper printed no result (is python3 available?)' }
  $state = [string]$info.state
  if ($state -eq 'ok') {
    $c = $info.counts
    $sideOf = { param($s) if ($s.set) { "$($s.environment)@$($s.set)" } else { "$($s.environment)" } }
    $cosmetic = ''
    if ($c.cosmetic) { $cosmetic = "; $($c.cosmetic) formatting or column-order only" }
    Coop-Ok "schema compare $(& $sideOf $info.source) -> $(& $sideOf $info.target): $($c.total) difference(s) ($($c.add) add, $($c.alter) alter, $($c.drop) drop, $($c.destructive) destructive$cosmetic)"
    Coop-Info "report: $($info.path)/report.md; script: $($info.path)/deploy.sql ($($info.script.objects) object(s), $($info.script.statements) statement(s) to run, $($info.script.commented) commented out, $($info.script.destructive) destructive)"
    foreach ($ch in @($info.choices)) { if ($ch) { Coop-Info "choice: $ch" } }
    foreach ($n in @($info.notes)) { if ($n) { Coop-Warn "$n" } }
    if ($info.complete -eq $false) { Coop-Warn 'partial: a side was not read whole; no difference listed does not mean none exists' }
    Coop-Info 'nothing was applied; read the script, destructive statements included, before running any of it against the target'
    exit 0
  }
  $hint = switch ($state) {
    'project_unavailable' { ' - no .coop/project.yml above this folder' }
    'pyodbc_unavailable' { ' - pyodbc is missing in the coop-schema-compare install (coop doctor)' }
    'tool_unavailable' { ' - the coop-schema-compare command is not installed (coop update, or coop doctor for the row that names it)' }
    'tool_timeout' { ' - coop-schema-compare did not answer within its time limit; try again or narrow the compare with --schema' }
    'target_invalid' { " - side $($info.side) is not a ready sql_targets entry in .coop/project.yml (add it with /setup-project or the Project pane; <env>@<set> needs sql_targets.named.<set>.<env>)" }
    'launch_identity_missing' { ' - coop was launched when .coop/project.yml named no SQL target or Fabric SQL endpoint, or the launch sign-in failed (a "live SQL sign-in unavailable" line at launch), so no sign-in token exists for this launch: fix the file or the sign-in, then exit and start coop again (a new session is not enough)' }
    'identity_mismatch' { ' - the signed-in Azure account is not the one coop was launched with: sign in with that account (az login) or exit and start coop again' }
    'snapshot_missing' { ' - no committed catalog snapshot; run: coop catalog snapshot' }
    'snapshot_incomplete' { ' - the catalog snapshot is damaged (a listed file is missing or unreadable); run: coop catalog snapshot' }
    'input_invalid' { ' - source and target must be different sides' }
    'setting_invalid' { " - $($info.setting) in .coop/project.yml must be a list of schema names (destructive: runnable or commented)" }
    default { '' }
  }
  Coop-Die "coop schema compare failed: $state$hint"
}

# coop project status|get|share [--root <dir>] [--force]: the shared project file
# (master plan C1). `share` is the one Git write coop performs on its own: it
# stages and commits .coop/project.yml alone and pushes the current branch, after
# the yes `coop init --template` or the user gave; everything runs in lib/project-share.mjs.
# `coop project home [<folder>]`: show, or set, this Windows user's client folder
# record (~/.coop/client.json, F1): the client, the client folder coop opens in
# every time, and the one .coop\project.yml, which every launch from any folder
# uses when none is above the folder. <folder> is the client folder: it becomes
# the root as given, and the project file is the one found in or above it.
function Invoke-CoopProjectHome {
  param([string[]]$Rest = @())
  if ($Rest.Count -gt 1) { Coop-Die 'usage: coop project home [<folder>]' }
  if ($Rest.Count -eq 0) {
    $record = Get-CoopClientRecord
    if (-not $record.Exists) {
      Coop-Info 'no client folder recorded yet: the next launch that finds a project file records it, or run: coop project home <folder>'
      return 0
    }
    $name = if ($record.Client) { $record.Client } else { 'unnamed' }
    $file = if ($record.ProjectFile) { $record.ProjectFile } else { 'none yet' }
    Coop-Say "client:        $name"
    Coop-Say "folder:        $($record.Root)"
    Coop-Say "project file:  $file"
    if ($record.ProjectFile -and -not (Test-CoopHomeProjectCandidate $record.ProjectFile)) { Coop-Warn "the recorded project file is gone: $($record.ProjectFile). Set it: coop project home <folder>"; return 1 }
    return 0
  }
  $folder = $Rest[0]
  if (-not (Test-Path -LiteralPath $folder -PathType Container)) { Coop-Die "folder not found: $folder" }
  $folder = (Resolve-Path -LiteralPath $folder).ProviderPath
  $found = Find-CoopContractAbove $folder
  if (-not $found) { $found = Find-CoopChildContract $folder }
  if (-not $found) { Coop-Die "no client project file (.coop\project.yml) in or above $folder. Choose the folder that holds the client's repositories." }
  $root = Save-CoopHomeProjectFile -Path $found -Root $folder
  if (-not $root) { Coop-Die "could not write the client folder record: $(Get-CoopClientRecordPath)" }
  Coop-Ok (Get-CoopClientRecordedLine $root)
  Coop-Info "project file: $([System.IO.Path]::GetFullPath($found))"
  Coop-Info 'Restart coop (or open a new window) to use it.'
  return 0
}

# `coop cleanup [status|now|days <N>|off]` (Aaron 2026-11-11): the saved sessions,
# backups and drafts older than the cleanup age (45 days by default) are removed
# once a day at launch; this command shows what is there, runs it now, or changes
# the age (Invoke-CoopCleanup, lib\common.ps1).
function Invoke-CoopCleanupCommand {
  param([string[]] $CleanupArgs = @())
  $usage = 'usage: coop cleanup [status|now|days <N>|off]'
  $verb = if ($CleanupArgs.Count -gt 0) { [string]$CleanupArgs[0] } else { 'status' }
  if (@('status', 'now', 'days', 'off') -cnotcontains $verb) { Coop-Die $usage }
  if ($verb -ceq 'days') {
    $n = 0
    if ($CleanupArgs.Count -ne 2 -or -not [int]::TryParse([string]$CleanupArgs[1], [ref]$n) -or $n -lt 1 -or $n -gt 3650) { Coop-Die "$usage   (N is 1 to 3650 days)" }
    try { Set-CoopCleanupDays $n } catch { Coop-Die "could not save the setting in $(Get-CoopConfigFile): $($_.Exception.Message)" }
    Coop-Ok "coop removes this client's sessions, backups and drafts once they are older than $n days (checked once a day when coop starts; run it now: coop cleanup now)"
    return
  }
  if ($CleanupArgs.Count -gt 1) { Coop-Die $usage }
  if ($verb -ceq 'off') {
    try { Set-CoopCleanupDays 0 } catch { Coop-Die "could not save the setting in $(Get-CoopConfigFile): $($_.Exception.Message)" }
    Coop-Ok "cleanup is off: coop keeps every session, backup and draft (turn it on: coop cleanup days $script:CoopCleanupDefaultDays)"
    return
  }
  $days = Get-CoopCleanupDays
  if ($verb -ceq 'now') {
    if ($days -le 0) { Coop-Die "cleanup is off (turn it on: coop cleanup days $script:CoopCleanupDefaultDays)" }
    $rows = @(Invoke-CoopCleanup -Days $days)
    foreach ($r in $rows) {
      $folders = if ($r.Folders -gt 0) { " and $($r.Folders) empty folder(s)" } else { '' }
      $line = "$($r.Name): removed $($r.Files) file(s) older than $($r.Days) days ($(Format-CoopBytes $r.Bytes))$folders; $($r.Kept) kept ($(Format-CoopBytes $r.KeptBytes))   $($r.Root)"
      if ($r.Failed -gt 0) { Coop-Warn "$line; $($r.Failed) could not be removed (in use?)" } else { Coop-Ok $line }
    }
    return
  }
  if ($days -le 0) { Coop-Info "cleanup is off: coop keeps every session, backup and draft (turn it on: coop cleanup days $script:CoopCleanupDefaultDays)" }
  else { Coop-Info "coop removes sessions, backups and drafts older than $days days, and its own leftovers, once a day when it starts (change: coop cleanup days <N>; off: coop cleanup off)" }
  foreach ($r in @(Get-CoopCleanupListing -Days $days)) {
    if ($r.Unreadable -and $r.Count -eq 0) { Coop-Warn "$($r.Name): unreadable ($($r.Unreadable))   $($r.Root)"; continue }
    $unit = if ($r.Whole) { 'folder(s)' } else { 'file(s)' }
    $rule = "older than $($r.Days) days"
    if ($r.Name -ceq 'large backups') { $rule = "of $(Format-CoopBytes (Get-CoopLargeBackupBytes)) or more $rule" }
    if ($r.Name -ceq 'old window data') { $rule = "not opened for $($r.Days) days and not the last one used" }
    $due = if ($days -gt 0) { "; $($r.Due) $rule ($(Format-CoopBytes $r.DueBytes))" } else { '' }
    if ($days -gt 0 -and $r.Folders -gt 0) { $due += "; $($r.Folders) empty folder(s) due" }
    if ($r.Note) { $due = "; $($r.Note)" }
    $line = "$($r.Name): $($r.Count) $unit, $(Format-CoopBytes $r.Bytes)$due   $($r.Root)"
    if ($r.Unreadable) { Coop-Warn "$line; $($r.Skipped) folder(s) could not be read" } else { Coop-Info $line }
  }
}

# `coop startup on|off|status` (Aaron 2026-11-04): open coop at every Windows
# sign-in, after the update and the Azure sign-in check (scripts\sign-in.ps1,
# started by one value in this account's Run key). On by default on a machine
# install (Enable-CoopStartupDefault); `off` remembers the opt-out.
function Invoke-CoopStartup {
  param([string[]] $StartupArgs = @())
  $usage = 'usage: coop startup [on|off|status]'
  $verb = if ($StartupArgs.Count -gt 0) { [string]$StartupArgs[0] } else { 'status' }
  if ($StartupArgs.Count -gt 1 -or @('on', 'off', 'status') -cnotcontains $verb) { Coop-Die $usage }
  if ($env:OS -ne 'Windows_NT') { Coop-Die 'coop startup is for Windows: it opens coop when you sign in to Windows' }
  $log = Join-Path (Get-CoopProfileDir) 'logs\sign-in.log'
  $optOut = Get-CoopStartupOptOutFile
  $current = Get-CoopStartupEntry
  if ($verb -ceq 'on') {
    try { Set-CoopStartupEntry (Get-CoopStartupCommand (Get-CoopStartupPowerShell) $script:CoopRoot) }
    catch { Coop-Die "could not write the sign-in entry: $($_.Exception.Message)" }
    Remove-Item -LiteralPath $optOut -Force -ErrorAction SilentlyContinue
    Coop-Ok 'coop opens when you sign in to Windows (this account): it waits for a newer coop to install, checks the Azure sign-in, then opens the window'
    Coop-Info "log: $log   turn it off: coop startup off"
    return
  }
  if ($verb -ceq 'off') {
    if ($current) {
      try { Remove-ItemProperty -LiteralPath $script:CoopStartupRunKey -Name $script:CoopStartupValueName -ErrorAction Stop }
      catch { Coop-Die "could not remove the sign-in entry: $($_.Exception.Message)" }
    }
    # Remembered, so a launch or an update never turns it back on.
    try {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $optOut) | Out-Null
      [System.IO.File]::WriteAllText($optOut, "coop startup off`n")
    } catch { Coop-Die "could not record the opt-out at ${optOut}: $($_.Exception.Message)" }
    Coop-Ok 'coop no longer opens when you sign in to Windows (this account); updates keep it off. Turn it back on: coop startup on'
    return
  }
  if (-not $current) {
    if (Test-Path -LiteralPath $optOut) { Coop-Info 'coop does not open at sign-in: turned off for this account (turn it on: coop startup on)' }
    else { Coop-Info 'coop does not open at sign-in yet (turn it on: coop startup on)' }
    return
  }
  Coop-Ok 'coop opens when you sign in to Windows (this account)'
  Coop-Info "entry: $current"
  Coop-Info "log: $log   turn it off: coop startup off"
}

# `coop settings [--json] | set <key> on|off` (FEATURES-DESIGN, the Features
# list): this client's feature switches (each on or off by its default until set), and its other
# settings. New, so `coop config` stays Pi's command. Every change goes through
# the one ~/.coop/config writer, lib\features.mjs (Invoke-CoopFeaturesCli); the
# window's Settings call the same module directly.
# `coop settings ... --json`: the writer's JSON as it is, or, when it gave none
# (node missing, a crash), {"ok":false,"error":...}, never silence. Exits.
function Write-CoopFeaturesJson($Reply, $Parsed) {
  if ($null -ne $Parsed.Data) { Write-Output $Reply.Out }
  else { Write-Output (ConvertTo-Json -Compress -InputObject @{ ok = $false; error = [string]$Parsed.Error }) }
  $rc = $Reply.Rc
  if ($Parsed.Error -and $rc -eq 0) { $rc = 1 }
  exit $rc
}

function Invoke-CoopSettings {
  param([string[]] $SettingsArgs = @())
  $usage = 'usage: coop settings [--json] | coop settings set <key> on|off [--json]'
  $json = @($SettingsArgs) -ccontains '--json'
  $words = @($SettingsArgs | Where-Object { $_ -cne '--json' })
  if ($words.Count -gt 0 -and $words[0] -ceq 'set') {
    if ($words.Count -ne 3 -or @('on', 'off') -notcontains ([string]$words[2]).ToLowerInvariant()) { Coop-Die $usage }
    $r = Invoke-CoopFeaturesCli @('set', [string]$words[1], ([string]$words[2]).ToLowerInvariant(), '--json')
    $reply = ConvertFrom-CoopFeaturesReply $r
    if ($json) { Write-CoopFeaturesJson $r $reply }
    if (-not $reply.Error) { Coop-Ok ([string]$reply.Data.text); return }
    Coop-Err "could not change the setting: $($reply.Error)"
    if ($r.Rc -eq 2) { Coop-Info 'coop settings lists the features and their keys' }
    exit $(if ($r.Rc -ne 0) { $r.Rc } else { 1 })
  }
  if ($words.Count -gt 1 -or ($words.Count -eq 1 -and $words[0] -cne 'show')) { Coop-Die $usage }
  $r = Invoke-CoopFeaturesCli @('show', '--json')
  $reply = ConvertFrom-CoopFeaturesReply $r
  if ($json) { Write-CoopFeaturesJson $r $reply }
  $list = $reply.Data
  if ($reply.Error -or $null -eq $list) { Coop-Die "could not read the settings: $($reply.Error)" }
  Write-Host "Settings for this client ($($list.file))"
  Write-Host ''
  Write-Host 'Features (SQL source control starts off, the others on; coop settings set <key> on|off)'
  foreach ($f in @($list.features)) {
    $state = if ($f.on -eq $true) { 'on' } else { 'off' }
    $note = if ($f.available -eq $true) { '' } else { '  (not in this version yet)' }
    Write-Host ('  {0,-24}{1,-5}{2}{3}' -f $f.label, $state, $f.key, $note)
  }
  if ($list.ok -ne $true) {
    # Only a file that does not parse is the person's to fix; one that could not
    # be opened just now (a lock, an antivirus scan, a permission) is not.
    if ([string]$list.errorKind -eq 'io') { Coop-Warn "$($list.file) could not be read just now ($($list.error)): every feature reads as off; try again in a moment" }
    else { Coop-Warn "$($list.file) is not valid JSON ($($list.error)): every feature reads as off, and coop leaves the file as it is until you fix or remove it" }
  }
  Write-Host ''
  Write-Host 'Other settings'
  # The same read as the features above (lib\features.mjs reads cleanup.days as
  # Get-CoopCleanupDays does), not a second read of ~/.coop/config.
  $days = [int]$list.cleanup.days
  $cleanup = if ($days -gt 0) { "$days days" } else { 'off' }
  Write-Host ('  {0,-10}{1,-10}{2}' -f 'cleanup', $cleanup, '(coop cleanup days <N>|off)')
  $startup = 'n/a'
  if ($env:OS -eq 'Windows_NT') { $startup = if (Get-CoopStartupEntry) { 'on' } else { 'off' } }
  Write-Host ('  {0,-10}{1,-10}{2}' -f 'startup', $startup, '(coop startup on|off)')
  Write-Host ''
  Write-Host 'Change one: coop settings set comments on'
}

# `coop folders`: the three places coop uses, read-only (F1). Other rows build on it.
function Invoke-CoopFolders {
  $record = Get-CoopClientRecord
  $file = if ($record.ProjectFile) { $record.ProjectFile } else { Find-CoopLaunchContract (Get-Location).Path }
  $repoDir = if ($file) { Split-Path -Parent ([System.IO.Path]::GetFullPath($file)) } else { 'not set yet' }
  $rows = @(
    @('this machine', (Get-CoopMachineProfileDir), 'the program, the standards, your name and preferences'),
    @('this client', (Get-CoopProfileDir), 'sessions, memory, backups, drafts, the client folder record (client.json)'),
    @('the repository', $repoDir, 'the team''s project file, client skills and prompts'))
  $width = 0
  foreach ($row in $rows) { if ($row[1].Length -gt $width) { $width = $row[1].Length } }
  foreach ($row in $rows) { Write-Host ('{0,-15}{1}  {2}' -f $row[0], $row[1].PadRight($width), $row[2]) }
}

function Invoke-CoopProject {
  param([string[]]$Rest = @())
  $sub = if ($Rest.Count) { $Rest[0] } else { 'status' }
  if ($sub -eq 'home') { return (Invoke-CoopProjectHome @($Rest | Select-Object -Skip 1)) }
  if (@('status', 'get', 'share') -notcontains $sub) { Coop-Die "usage: coop project <status|get|share|home> [--root <dir>] [--force]" }
  if (-not (Test-Have 'node')) { Coop-Die 'Node.js is required for: coop project. Run: coop install' }
  $root = (Get-Location).Path
  $extra = @()
  for ($i = 1; $i -lt $Rest.Count; $i++) {
    if ($Rest[$i] -eq '--root' -and $i + 1 -lt $Rest.Count) { $root = $Rest[$i + 1]; $i++ }
    elseif ($Rest[$i] -eq '--force') { $extra += '--force' }
  }
  $contract = Find-CoopProjectYml $root
  $bundled = Join-Path $script:CoopRoot '.coop\project.yml'
  if ($contract -and $contract -ne $bundled) { $root = Split-Path -Parent (Split-Path -Parent $contract) }
  $name = ''
  try {
    $profileFile = Get-CoopUserProfileFile
    if (Test-Path -LiteralPath $profileFile -PathType Leaf) { $name = [string]((Get-Content -LiteralPath $profileFile -Raw | ConvertFrom-Json).name) }
  } catch { $name = '' }
  $cliArgs = @((Join-Path $script:CoopRoot 'lib\project-share.mjs'), $sub, '--root', $root)
  if ($name) { $cliArgs += @('--name', $name) }
  $cliArgs += $extra
  $raw = & node @cliArgs 2>&1
  $rc = $LASTEXITCODE
  $json = $null
  try { $json = ($raw | Out-String) | ConvertFrom-Json } catch { $json = $null }
  if (-not $json) { Coop-Die "coop project $sub failed: $(($raw | Out-String).Trim())" }
  switch ($sub) {
    'status' {
      switch ($json.state) {
        'shared'      { Coop-Ok "$($json.path) is shared with the team (same as origin/$($json.defaultBranch))." }
        'not-shared'  { Coop-Warn "$($json.path) differs from the team's copy (not shared yet). Share it: coop project share" }
        'team-newer'  { Coop-Warn "The team's project file on origin is newer than your unmodified copy. Get it: coop project get" }
        'team-has-it' { Coop-Warn "The team already has a project file on origin and this checkout does not. Get it: coop project get" }
        'none'        { Coop-Info 'No project file here or on origin yet: /setup-project inside coop creates one.' }
        'no-remote'   { Coop-Info "$($json.root) has no origin remote: the project file cannot be shared from here." }
        default       { Coop-Info "Not a Git repository: $($json.root). The team's project file belongs in a repository the team clones." }
      }
    }
    'get' {
      if ($json.ok) {
        if ($json.state -eq 'shared') { Coop-Ok 'Your project file already matches the team''s.' }
        elseif ($json.method -eq 'pull') { Coop-Ok "Got the team's project file (fast-forward pull): $($json.path)" }
        else { Coop-Ok "Got the team's project file (only .coop/project.yml changed): $($json.path)$(if ($json.backup) { "  (backup: $($json.backup))" })" }
        Coop-Info 'Start a new coop session so the guardrails use it.'
      } else { Coop-Warn "could not get the team's project file: $($json.reason)"; return 1 }
    }
    'share' {
      if ($json.ok) {
        if ($json.state -eq 'already-shared') { Coop-Ok 'Your project file already matches the team''s; nothing to share.' }
        else { Coop-Ok "Shared .coop/project.yml with the team (commit $($json.commit) pushed to $($json.branch))." }
      } elseif ($json.state -eq 'other-branch') {
        Coop-Warn $json.reason
        Coop-Info "Push it to $($json.branch) anyway with: coop project share --force   (or switch to $($json.defaultBranch) first)"
        return 1
      } else { Coop-Warn "could not share the project file: $($json.reason)"; return 1 }
    }
  }
  return $rc
}

# --- Production writes: the human-only unlock (master plan G1) ----------------
# Run by a person at their own console (never from a coop session, never with piped
# input, the client name typed back), it writes a time-bounded grant for ONE client
# to <profile dir>\prod-unlock.json; while it holds and the session's contract names
# that client, each production write asks yes/no at the desk, audited with the grant
# id. Deliberately absent from `coop help`, the `/` menu, the window and the docs.
function Invoke-CoopUnlockProd {
  param([string[]]$Rest)
  $file = Join-Path (Get-CoopProfileDir) 'prod-unlock.json'
  $argv = @()
  if ($Rest) { $argv = @($Rest) }
  if ($argv -contains '--status') {
    if (-not (Test-Path -LiteralPath $file)) { Coop-Say 'Production writes: no unlock (they are blocked).'; return }
    try {
      $g = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
      $exp = [DateTime]::Parse([string]$g.expires_at, $null, [System.Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
      $left = [int][Math]::Ceiling(($exp - (Get-Date).ToUniversalTime()).TotalMinutes)
      $until = $exp.ToString('o')
      if ($left -le 0) { Coop-Say "Production writes: no unlock (the one for $($g.client) expired at $until)."; return }
      Coop-Warn "Production writes UNLOCKED for $($g.client): grant $($g.id), $left min left (until $until). Each production write still asks yes/no at the desk and is audited."
    } catch { Coop-Say 'Production writes: no unlock (the unlock file is unreadable and is ignored).' }
    return
  }
  # Both changes require an external terminal. Check before either mutation (#343).
  if ($script:CoopFromSession) { Coop-Die 'this command runs only in your own terminal, outside coop' }
  if ($argv -contains '--revoke') {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
    Coop-Say 'Production writes: unlock removed (they are blocked again).'
    return
  }
  $client = ''
  $minutes = 30
  for ($i = 0; $i -lt $argv.Count; $i++) {
    $a = [string]$argv[$i]
    if ($a -eq '--minutes') {
      if ($i + 1 -ge $argv.Count) { Coop-Die 'usage: coop unlock-prod <client> [--minutes <1-480>] | --status | --revoke' }
      $i++
      $minutes = 0
      if (-not [int]::TryParse([string]$argv[$i], [ref]$minutes)) { Coop-Die '--minutes takes a whole number from 1 to 480' }
    } elseif ($a.StartsWith('--minutes=')) {
      $minutes = 0
      if (-not [int]::TryParse($a.Substring(10), [ref]$minutes)) { Coop-Die '--minutes takes a whole number from 1 to 480' }
    } elseif ($a.StartsWith('-')) {
      Coop-Die "unknown option $a. usage: coop unlock-prod <client> [--minutes <1-480>] | --status | --revoke"
    } elseif (-not $client) {
      $client = $a.Trim()
    } else {
      Coop-Die 'usage: coop unlock-prod <client> [--minutes <1-480>] | --status | --revoke'
    }
  }
  if (-not $client) { Coop-Die 'usage: coop unlock-prod <client> [--minutes <1-480>] | --status | --revoke  (the client is the contract''s profile.client)' }
  if ($client.Length -gt 160) { Coop-Die 'the client name is longer than 160 characters' }
  if ($minutes -lt 1 -or $minutes -gt 480) { Coop-Die '--minutes takes a whole number from 1 to 480 (eight hours at most)' }
  # A person at their own console only: never from a coop session or with piped input,
  # and the client name typed back.
  $interactive = $false
  try { $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { $interactive = $false }
  if (-not $interactive) { Coop-Die 'this command needs an interactive terminal' }
  $typed = Read-Host "Type $client to confirm"
  if (([string]$typed).Trim() -ine $client) { Coop-Die 'not confirmed; nothing changed' }
  $grant = Write-CoopProdUnlock -File $file -Client $client -Minutes $minutes
  $id = $grant.id
  Coop-Warn "Production writes UNLOCKED for $client for $minutes min (grant $id, until $($grant.expires_at))."
  Coop-Say 'Only a session whose .coop/project.yml names this client is covered. Each production write still asks yes/no at the desk and is audited; coop unlock-prod --revoke ends it now.'
}

function Invoke-CoopContextBudget {
  param([string[]]$Rest)
  $py = Get-CoopPython
  if (-not $py) { Coop-Die 'python3 is required for coop context-budget' }
  & $py (Join-Path $script:CoopRoot 'scripts\context-budget.py') @Rest
  exit $LASTEXITCODE
}

function Invoke-CoopSummarizeDataDocJson {
  param([string]$File)
  $py = Get-CoopPython
  if (-not $py) { return }
  $pyScript = @'
import sys, json
try:
    d = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    sys.exit(0)
def n(*keys):
    for k in keys:
        v = d.get(k)
        if isinstance(v, list): return len(v)
        if isinstance(v, dict): return len(v)
    return None
parts=[]
for label,keys in [("nodes",("nodes","objects","entities")),("edges",("edges","links","lineage")),("docs",("documents","docs","pages"))]:
    c=n(*keys)
    if c is not None: parts.append("{} {}".format(c, label))
if parts: print("  " + ", ".join(parts))
'@
  ($pyScript | & $py - $File 2>$null) | ForEach-Object { [Console]::Error.WriteLine($_) }
}

function Show-Usage {
  $v = $script:CoopVersion
  Write-Host @"
$(Coop-Bold)$(Coop-Navy)coop$(Coop-Rst) $(Coop-Dim)v$v$(Coop-Rst) — the Cooptimize terminal agent (a branded layer on Pi)

$(Coop-Bold)Usage$(Coop-Rst)
  coop                      Launch the branded Pi agent
  coop desktop [folder]     Open coop in a window on a folder (default: here; installs the window on first use;
                            --app <exe> opens it in the installed coop window package instead)
  coop doctor [--fix]       Check dependencies and configuration (--fix applies the safe repairs)
  coop update               Update Pi + Coop tools + vibes/skills, then run doctor
  coop install              Fresh-install everything (idempotent)
  coop uninstall            Remove coop from this machine (--keep-tools spares pi + tools)
  coop onboard              First-run global onboarding (creates ~/.coop/user.json)
  coop onboard --machine    Write the machine-level profile (name, communication) once per VM, from an elevated terminal
  coop onboard --platform <fabric|azure_sql|both>   Switch the client platform (a fresh machine onboards with that answer)
  coop profile              Show your COOP user profile (edit | reset)
  coop project status|get|share
                            The team's .coop/project.yml: compare with origin, get it, or share it
                            (share commits that one file and pushes; --force on a non-default branch)
  coop project home [folder]
                            Show or set this Windows user's client folder (and its project file), where coop opens every time
  coop settings [set <key> on|off]
                            This client's features (on by default; SQL source control off) and other settings
  coop folders              Show the three places coop uses: this machine, this client, the repository
  coop startup on|off       Open coop when you sign in to Windows: update, Azure sign-in, then the window
  coop cleanup [now|days N|off]  Old sessions, backups and drafts: what is there, remove them now, or change the 45-day age
                            (on by default on a machine install; off is remembered)
  coop data-doc [args]      Run coop-data-doc (default: build) and summarize outputs
                            (--strict: exit 2 on a failing linter; --skip-docs: linters only)
  coop catalog <cmd>        Committed dev catalog snapshot: snapshot (read the dev/test catalog
                            into the contract's snapshot folder, read-only) | status
  coop schema compare       Compare two sql_targets entries (or the committed snapshot) and write
                            an ordered promotion script, nothing applied (--source, --target;
                            a side is dev|test|prod, or <env>@<set> for a sql_targets.named set)
  coop support [--json]     Collect a sanitized support bundle (health, versions, events)
                            (--incident: incident record; --export PATH: write bundle)
  coop feedback             Report a bug or send an idea to the coop team: a redacted report you
                            check, then a pre-filled issue on the private feedback repo in your browser
  coop version              Print coop + pi versions
  coop help                 Show this help
  coop dev <cmd>            Maintainer commands (coop dev help lists them)

Anything after ``coop`` that is not a known subcommand is passed straight to pi,
e.g. ``coop -c`` resumes the last session, ``coop @notes.md "review this"``.
A single word that is a letter or two off a command (``coop docter``) is treated as a typo.
"@
}

# Maintainer commands (suite review 2026-10-26, pick 9): the worker help above
# lists the day-to-day verbs; these sit under `coop dev <cmd>`. The bare names
# still dispatch (release scripts and fixtures call them), they are just not shown.
function Show-DevUsage {
  Write-Host @"
$(Coop-Bold)coop dev <cmd>$(Coop-Rst) — maintainer commands (each also runs as ``coop <cmd>``)

  coop dev sync             Ensure Pi extensions + place read-only MCP config + verify assets
                            (coop update and coop doctor --fix run this themselves)
  coop dev init --seed-docs [dir]
                            Generate coop-data-doc.yml from the project file's repositories:
                            (the project file itself: /setup-project inside coop; --template copies the example)
  coop dev init --migrate-legacy [dir]
                            Inspect legacy project configuration (dry run; add --apply to confirm changes)
  coop dev new-skill <name> Scaffold skills/<name>/SKILL.md (shipped tier)
                            (--client: .coop/skills beside the contract; --personal: ~/.coop/skills)
  coop dev new-prompt <name>
                            Scaffold prompts/<name>.md (shipped tier; --client / --personal as above)
  coop dev release [level]  Cut a release: bump version + roll CHANGELOG + commit + tag + push
                            (level = patch|minor|major, default patch; --yes, --no-push)
  coop dev launch-spec      Print the resolved pi invocation (--json for machine output); coop --no-launch
                            runs the launch preflights first
  coop dev context-budget   Report fixed startup context sizes (use --json for machine output)
  coop dev teamai <cmd>     TeamAI shared-knowledge trial, isolated (status|install|init|pull|
                            skills|maintenance|recall --query <text>|compare --query <text>|
                            contribute --file <draft.md> [--approve]); off until
                            knowledge.teamai.enabled is true
  coop dev fabric [args]    Pass through to the Microsoft Fabric CLI (fab)
  coop dev list             List installed Pi extensions   (pi list)
  coop dev config           Open Pi's resource TUI         (pi config)
  coop dev add <source>     Install a Pi extension         (pi install <source>)
  coop dev remove <source>  Remove a Pi extension          (pi remove <source>)
  coop dev pi <args...>     Raw escape hatch to pi
"@
}

# The Azure sign-in preflight (Fabric + Power BI token check for the client
# tenant, automatic bounded sign-in in an interactive console, cached ~30 min)
# lives in lib/common.ps1 (Invoke-CoopAzPreflight) — called below by
# Invoke-LaunchPi.

# --- Launch the branded Pi agent ---------------------------------------------
# Launch-time skew guard (Invoke-CoopLaunchPreflight): refuse to exec
# pi into a known-broken extension load. If the Pi agent is too old for an installed
# extension (rc 11), aligning the tree can't help — abort with instructions instead
# of crashing in pi's loader. If the tree is merely skewed but fixable (rc 10), run
# sync to re-pin + reinstall, then continue. Read-only + fast. Bypass with
# COOP_SKIP_EXT_CHECK=1.
# It also refuses a Pi that is not the release manifest's pin: the pin acts in
# `coop install` / `coop update`, and a later `pi update` or `npm install -g`
# puts another Pi first on PATH, which the skew repair below would then align
# the (shared) extension tree to. Every dependency is pinned (master plan), so
# the launch stops with the pin-back command instead; a maintainer who runs an
# `--edge` Pi on purpose sets COOP_ALLOW_UNPINNED_PI=1.
function Invoke-CoopLaunchPreflight {
  if ($env:COOP_SKIP_EXT_CHECK -eq '1') { return }
  # The dir Pi will ACTUALLY load (with COOP_NO_ISOLATE Pi uses the personal
  # ~/.pi/agent, so guarding coop's isolated dir would be wrong).
  $agentDir = Get-CoopEffectiveAgentDir
  # A `coop sync` (or the window's first launch) still writing the tree: wait for
  # it rather than load a half-written tree (Lock-CoopExtensionTree).
  if (-not (Wait-CoopExtensionTreeIdle -AgentDir $agentDir)) {
    Coop-Die 'launch aborted — another coop process is still updating the extension tree; wait for it to finish, then re-run: coop'
  }
  if (-not (Test-Have 'pi')) { return }
  $ver = Get-CoopLaunchPiVersion
  if (-not $ver) { return }
  $pin = Coop-ManifestGet -Key 'pi.version'
  if ($pin -and $ver -ne $pin -and $env:COOP_ALLOW_UNPINNED_PI -ne '1') {
    Coop-Warn "pi $ver is not this coop's pinned Pi $pin — pin it back: coop update   (a maintainer on an --edge Pi sets COOP_ALLOW_UNPINNED_PI=1)"
    Coop-Die 'launch aborted — coop runs the pinned Pi only, so the extension tree never follows an unpinned one   (bypass once with COOP_SKIP_EXT_CHECK=1)'
  }
  $py = Get-CoopPython; if (-not $py) { return }
  if (-not (Test-Path -LiteralPath (Join-Path $agentDir 'npm\package.json') -PathType Leaf)) { return }
  $extScript = Join-Path $script:CoopRoot 'lib/_extdeps.py'
  # Capture output BEFORE reading $LASTEXITCODE (piping a native command can leave it unset).
  $out = (& $py $extScript align $agentDir $ver --check 2>$null)
  $rc = $LASTEXITCODE
  $line = if ($out) { @($out)[0] } else { '' }
  $parts = if ($line) { $line -split '\s+' } else { @() }
  if ($rc -eq 11) {
    $req = if ($parts.Count -ge 7) { $parts[6] } else { '-' }
    $ext = if ($parts.Count -ge 8) { $parts[7] } else { '-' }
    $need = if ($ext -and $ext -ne '-' -and $req -and $req -ne '-') { "$ext needs pi-ai >= $req" } else { 'an installed extension needs a newer pi-ai' }
    Coop-Warn "Pi agent $ver is too old — $need — update the Pi agent: coop update   (or move off the legacy-node20 build)"
    Coop-Die 'launch aborted — update the Pi agent above, then re-run: coop   (bypass once with COOP_SKIP_EXT_CHECK=1)'
  }
  elseif ($rc -eq 10) {
    if (Test-CoopNoIsolate) {
      # Isolation off → Pi is loading the user's personal ~/.pi/agent. Don't silently
      # mutate the personal tree at launch; tell them how to align it deliberately.
      Coop-Warn "your Pi extension tree needs realignment to pi $ver (isolation is off) — align it deliberately: coop doctor --fix   (or unset COOP_NO_ISOLATE to use coop's isolated tree)"
    } else {
      # Fixable tree skew in coop's OWN dir — re-pin + reinstall ONLY pi-ai/pi-tui, then
      # launch. Call the shared Sync-CoopExtDeps against the SAME effective agent dir we
      # detected the skew in (not the whole sync.ps1 child, which would also reinstall
      # deliberately-removed core extensions, re-merge MCP config, and never clear the
      # skew under a custom PI_CODING_AGENT_DIR). Mirrors bash coop_align_ext_deps.
      Sync-CoopExtDeps -AgentDir $agentDir
    }
  }
}

# --- Assemble the exact Pi launch spec (args + brand env) --------------------
# SINGLE SOURCE OF TRUTH for how coop launches Pi. Both Invoke-LaunchPi (the terminal agent) and
# Invoke-CoopLaunchSpec (`coop launch-spec`, JSON for the future desktop app)
# consume this, so the terminal and any other surface can NEVER drift. Returns the
# pi args array and exports the brand env. Read-only; never launches pi.
function Build-CoopPiArgs {
  $piArgs = @()
  # Governance system prompt (read-only-first guardrails). Appended, not replaced.
  $guardrails = Join-Path $script:CoopRoot 'docs\guardrails.md'
  if (Test-Path -LiteralPath $guardrails -PathType Leaf) { $piArgs += @('--append-system-prompt', $guardrails) }
  # Cooptimize skills — load each first-party folder individually. Official
  # Microsoft skills are resolved separately from the pinned immutable catalog.
  $skills = Join-Path $script:CoopRoot 'skills'
  $subordinateSlots = @('_microsoft', '_microsoft_fabric')
  if (Test-Path -LiteralPath $skills -PathType Container) {
    $ownNames = New-Object System.Collections.Generic.HashSet[string]
    Get-ChildItem -LiteralPath $skills -Directory | Where-Object { $_.Name -notin $subordinateSlots } | ForEach-Object {
      $sk = Join-Path $_.FullName 'SKILL.md'
      if (Test-Path -LiteralPath $sk -PathType Leaf) {
        $piArgs += @('--skill', $_.FullName)
        [void]$ownNames.Add($_.Name)
        $fm = Get-CoopSkillName $sk
        if ($fm) { [void]$ownNames.Add($fm) }
      }
    }
    # Client and personal skills (master plan PR1): .coop\skills beside the
    # committed contract, then <profile>\skills. Shipped wins a name clash, then
    # the client's, then the user's; a shadowed skill is skipped with a warning
    # (coop doctor names it too). Get-CoopResourceTiers is the one list.
    foreach ($tier in (Get-CoopResourceTiers | Where-Object { $_.Tier -ne 'shipped' })) {
      foreach ($ts in (Get-CoopTierSkills $tier.Skills)) {
        if ($ownNames.Contains($ts.Folder) -or $ownNames.Contains($ts.Name)) {
          Coop-Warn "skipping $($tier.Tier) skill '$($ts.Folder)' (name '$($ts.Name)' is already loaded by a higher tier)"
          continue
        }
        $piArgs += @('--skill', $ts.Dir)
        [void]$ownNames.Add($ts.Folder)
        [void]$ownNames.Add($ts.Name)
      }
    }
    $effectiveAgentDir = Get-CoopEffectiveAgentDir
    # No current catalog: launch-dirs would print nothing, so no Python start.
    $catPy = $null
    if (Test-Path -LiteralPath (Join-Path $effectiveAgentDir 'catalogs\microsoft\current.json') -PathType Leaf) { $catPy = Get-CoopPython }
    if ($catPy) {
      $catArgs = @((Join-Path $script:CoopRoot 'lib\microsoft_skills.py'))
      $proj = Find-CoopProjectYml
      if ($proj) { $catArgs += @('--project', $proj) }
      $catArgs += 'launch-dirs'
      foreach ($msDir in (& $catPy @catArgs 2>$null)) {
        if ([string]::IsNullOrWhiteSpace($msDir)) { continue }
        $expectedPrefix = Join-Path $effectiveAgentDir 'catalogs\microsoft\generations'
        if ($msDir.StartsWith($expectedPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
          $piArgs += @('--skill', $msDir)
        } else {
          Coop-Warn "ignoring Microsoft catalog path outside agent catalog: $msDir"
        }
      }
    }
    # Team skills roots: every knowledge repo's skills\ plus, when the TeamAI
    # trial's distribution is enabled (K3), the isolated clone's skills\. Same
    # subordinate rules for all of them: a Cooptimize skill always wins.
    $teamSkillRoots = @()
    if (Test-CoopKnowledgeEnabled) {
      foreach ($repo in (Get-CoopKnowledgeRepos)) {
        if ($repo.LocalPath) { $teamSkillRoots += (Join-Path $repo.LocalPath 'skills') }
      }
    }
    $teamaiSkills = Get-CoopTeamaiSkillsRoot
    if ($teamaiSkills) { $teamSkillRoots += $teamaiSkills }
    if ($teamSkillRoots.Count -gt 0) {
      foreach ($teamSkills in $teamSkillRoots) {
        if (-not (Test-Path -LiteralPath $teamSkills -PathType Container)) { continue }
        # Parse the frontmatter name BEFORE adding any launch argument; an
        # optional external skill that can't identify itself is skipped, never
        # added half-validated.
        foreach ($skillDir in (Get-ChildItem -LiteralPath $teamSkills -Directory)) {
          $sk = Join-Path $skillDir.FullName 'SKILL.md'
          if (-not (Test-Path -LiteralPath $sk -PathType Leaf)) { continue }
          if ($ownNames.Contains($skillDir.Name)) {
            Coop-Warn "skipping team skill '$($skillDir.Name)' (conflicts with a Cooptimize, client or personal skill)"
            continue
          }
          $fm = Get-CoopSkillName $sk
          if (-not $fm) {
            Coop-Warn "skipping team skill '$($skillDir.Name)' (missing frontmatter name)"
            continue
          }
          if ($ownNames.Contains($fm)) {
            Coop-Warn "skipping team skill '$($skillDir.Name)' (name '$fm' conflicts with a Cooptimize, client or personal skill)"
            continue
          }
          $piArgs += @('--skill', $skillDir.FullName)
          [void]$ownNames.Add($skillDir.Name)
          [void]$ownNames.Add($fm)
        }
      }
    }
  }
  # Prompt templates, one --prompt-template per tier in precedence order
  # (shipped, client, personal): Pi keeps the first /name it loads and reports
  # the later one as a collision, so the same rule holds for prompts.
  foreach ($tier in (Get-CoopResourceTiers)) {
    if (Test-Path -LiteralPath $tier.Prompts -PathType Container) { $piArgs += @('--prompt-template', $tier.Prompts) }
  }
  $theme = Join-Path $script:CoopRoot 'themes\cooptimize.json'
  if (Test-Path -LiteralPath $theme -PathType Leaf) { $piArgs += @('--theme', $theme) }
  # Cooptimize companion extensions: branding/splash/vibes, native tools, governance,
  # and the local user profile hidden instruction.
  $extPowerline = Join-Path $script:CoopRoot 'extensions\coop-powerline'
  if (Test-Path -LiteralPath $extPowerline) { $piArgs += @('-e', $extPowerline) }
  $extTools = Join-Path $script:CoopRoot 'extensions\coop-tools'
  if (Test-Path -LiteralPath $extTools) { $piArgs += @('-e', $extTools) }
  $extGuardrails = Join-Path $script:CoopRoot 'extensions\coop-guardrails'
  if (Test-Path -LiteralPath $extGuardrails) { $piArgs += @('-e', $extGuardrails) }
  $extProfile = Join-Path $script:CoopRoot 'extensions\coop-profile'
  if (Test-Path -LiteralPath $extProfile) { $piArgs += @('-e', $extProfile) }
  # Pi 1.x adds a built-in MCP client, codemode and tool_search, and opens in a
  # fullscreen TUI. MCP stays with the managed adapter, tool_search stays off and
  # coop-powerline is built for scrollback (master plan U2 step 2). codemode is
  # on (step 3), as coop's own copy: extensions\coop-codemode replaces Pi's
  # built-in one with script model calls off, and coop-guardrails checks every
  # call a script makes and refuses any other codemode. Launch flags, not
  # settings, so a work repo's .pi/settings.json cannot turn them back on
  # (--exclude-tools applies after every other tool selection). Pi 0.x rejects
  # these flags, so they follow the installed Pi until `coop update` moves it.
  # coop's router (master plan R1) registers the coop/auto virtual model over the
  # Codex models; Pi 0.x has no virtual models, so it loads on Pi 1.x only too.
  $piVer = Get-CoopLaunchPiVersion
  if ($piVer -and ([int]($piVer.Split('.')[0]) -ge 1)) {
    $extCodemode = Join-Path $script:CoopRoot 'extensions\coop-codemode'
    $excluded = 'codemode,tool_search'
    if (Test-Path -LiteralPath $extCodemode) {
      $piArgs += @('-e', $extCodemode, '--tools', '+codemode')
      $excluded = 'tool_search'
    }
    $extRouter = Join-Path $script:CoopRoot 'extensions\coop-router'
    if (Test-Path -LiteralPath $extRouter) { $piArgs += @('-e', $extRouter) }
    $piArgs += @('--no-mcp', '--exclude-tools', $excluded, '--tui-mode', 'regular')
  }
  # Coop owns fleet updates. Hide Pi's upstream self-update banner so users do not
  # drift Pi away from the release-manifest pins; Invoke-CoopUpdateNudge still
  # reports when THIS checkout is behind and directs the user to `coop update`.
  if ($env:COOP_SHOW_UPSTREAM_UPDATE_NOTICES -ne '1') {
    $env:PI_SKIP_VERSION_CHECK = '1'
  }
  # MCP servers come only from coop's managed agent-dir mcp-adapter.json (#165). Without
  # this, pi-mcp-adapter also merges a work repo's .mcp.json / .pi/mcp.json and
  # other tools' configs, so a repo could add a server or redefine a coop one.
  $env:PI_MCP_CONFIG_MODE = 'exclusive'
  # pi-mcp-adapter 6+ on Pi 1.x also registers every MCP tool as a Pi deferred tool
  # (`mcp__<server>__<tool>`) that codemode scripts can call directly, and hands each
  # `mcp` call to it as a nested call. `__none__` registers none of them, so every
  # MCP call stays one `{tool, args}` call to `mcp`, the shape coop's guardrails gate.
  $env:MCP_DIRECT_TOOLS = '__none__'
  # This launch folder's own copy of it (Initialize-CoopLaunch), when written.
  if ($script:CoopMcpConfig -and (Test-Path -LiteralPath $script:CoopMcpConfig -PathType Leaf)) {
    $piArgs += @('--mcp-config', $script:CoopMcpConfig)
    $env:COOP_MCP_CONFIG = $script:CoopMcpConfig
  } else {
    Remove-Item Env:COOP_MCP_CONFIG -ErrorAction SilentlyContinue
  }
  # Pi's built-in /bug uploads a report (optionally the whole session transcript)
  # to Earendil's gateway at radius.pi.dev. coop runs on client VMs where no
  # session content may leave for a third-party service, so point the gateway at
  # a host that never resolves (.invalid, RFC 6761): the upload fails fast and Pi
  # offers its local "Export as Zip" instead. An explicit PI_RADIUS_GATEWAY wins.
  if (-not $env:PI_RADIUS_GATEWAY) {
    $env:PI_RADIUS_GATEWAY = 'https://radius.coop.invalid'
  }
  # Point the extension at our vibe files and brand splash.
  $env:COOP_VIBES_DIR = Join-Path $script:CoopRoot 'vibes'
  $env:COOP_SPLASH_FILE = Join-Path $script:CoopRoot 'extensions\coop-powerline\assets\splash.ansi'
  return ,$piArgs
}

# --- Launch the branded Pi agent ---------------------------------------------
# The launch token for the managed Warehouse MCP (child-only, never argv or disk).
# lib/fabric_token_runner.mjs is the one validator of the helper's framed stdout:
# it exits 0 and forwards the frame only when it is exactly `token<TAB>...<TAB>end`
# or `warning<TAB><state><TAB>end` with a state from lib/warehouse_mcp.py
# WARNING_STATES. This function only splits that validated frame and keeps the
# state-to-message table.
function Get-CoopFabricMcpToken {
  $py = Get-CoopPython
  if (-not $py) { return '' }
  $agentDir = Get-CoopEffectiveAgentDir
  $config = Join-Path $agentDir 'mcp-adapter.json'
  if ($script:CoopMcpConfig -and (Test-Path -LiteralPath $script:CoopMcpConfig -PathType Leaf)) { $config = $script:CoopMcpConfig }
  if (-not (Test-Have 'node')) {
    Coop-Warn 'live SQL sign-in unavailable: token helper supervisor is unavailable'
    return ''
  }
  # Only skip when the absence of Azure CLI makes the result unambiguous.
  if (-not (Test-Have 'az')) {
    $skip = 'run'
    try { $skip = Get-CoopFabricTokenAzSkip } catch { $skip = 'run' }
    if (Write-CoopFabricTokenAzSkip $skip) { return '' }
  }
  $previousEap = $ErrorActionPreference
  $records = @()
  $rc = 1
  try {
    # The Node supervisor captures both native streams byte-for-byte in memory,
    # rejects any stderr, and forwards only one exact framed stdout record.
    $ErrorActionPreference = 'Continue'
    $runner = Join-Path $script:CoopRoot 'lib\fabric_token_runner.mjs'
    $helper = Join-Path $script:CoopRoot 'lib\warehouse_mcp.py'
    $records = @(& node $runner $py $helper $config 2>&1)
    $rc = $LASTEXITCODE
  } catch {
    $rc = 1
  } finally {
    $ErrorActionPreference = $previousEap
  }
  if ($rc -ne 0) {
    Coop-Warn 'live SQL sign-in unavailable: token helper failed'
    return ''
  }
  $stdout = @()
  $stderrFound = $false
  foreach ($record in $records) {
    if ($record -is [System.Management.Automation.ErrorRecord]) {
      $stderrFound = $true
    } else {
      $stdout += $record.ToString()
    }
  }
  if ($stderrFound) {
    Coop-Warn 'live SQL sign-in unavailable: token helper returned invalid output'
    return ''
  }
  $protocol = ($stdout -join "`n")
  if (-not $protocol) { return '' }
  $fields = @($protocol -split "`t")
  if ($fields.Count -eq 3 -and $fields[2] -eq 'end' -and $fields[0] -eq 'token') { return $fields[1] }
  if ($fields.Count -eq 3 -and $fields[2] -eq 'end' -and $fields[0] -eq 'warning') {
    $state = $fields[1]
    $warnings = @{
      config_invalid = 'managed configuration is invalid; run coop sync'
      azure_cli_unavailable = 'Azure CLI is not installed or not on PATH'
      token_launch_failed = 'Azure CLI could not be launched'
      token_timeout = 'Azure CLI token acquisition timed out'
      auth_required = 'Azure authentication is required; run az login'
      token_command_failed = 'Azure CLI token acquisition failed'
      token_output_invalid = 'Azure CLI returned no usable Fabric token'
    }
    $message = $warnings[$state]
    if (-not $message) { $message = 'token helper returned invalid output' }
    if ($state -eq 'auth_required') {
      # The preflight's cached success is stale: drop it so the next launch
      # checks again (and signs in) instead of trusting the marker.
      Remove-Item -LiteralPath (Join-Path $agentDir '.az-ok') -Force -ErrorAction SilentlyContinue
    }
    Coop-Warn "live SQL sign-in unavailable: $message"
    return ''
  }
  Coop-Warn 'live SQL sign-in unavailable: token helper returned invalid output'
  return ''
}

function Invoke-CoopPiProcess {
  param([string[]] $PiArgs = @())
  Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
  # C1: a contract in the client home repository beside this folder, or in the
  # one repository inside it, travels as COOP_PROJECT_YML so Pi's extensions and
  # the Python helpers read the same file.
  $sibling = Set-CoopProjectYmlEnv
  # F2: this client's backups and drafts folders for the launch folder's repository.
  [void](Set-CoopClientFolderEnv)
  if ($sibling) {
    $searched = Find-CoopSearchedContract (Get-Location).Path
    if (-not $searched -or ([System.IO.Path]::GetFullPath($searched) -ne [System.IO.Path]::GetFullPath($sibling))) { Coop-Info "project file: $sibling (this Windows user's project file, remembered by coop; change it with: coop project home <folder>)" }
    elseif (-not (Find-CoopGitRoot (Get-Location).Path)) { Coop-Info "project file: $sibling (the repository $(Get-CoopChildRepositoryName $sibling) inside this folder holds it)" }
    else { Coop-Info "project file: $sibling (the client home repository beside this one lists this repository)" }
  } else {
    Write-CoopSeveralContractsWarning (Get-Location).Path
  }
  $token = Get-CoopFabricMcpToken
  if ($token) { $env:COOP_FABRIC_MCP_TOKEN = $token }
  try {
    # $LASTEXITCODE is set only when Pi actually ran; cleared first, a stale value
    # from an earlier native call can never pass for Pi's.
    $global:LASTEXITCODE = $null
    & pi @PiArgs
    $piOk = $?
    if ($null -ne $global:LASTEXITCODE) {
      # Pi started. A non-zero exit (no model signed in, a failed -p turn) is Pi's
      # own result, already explained by Pi: pass it through without a launch
      # warning ($? is false for any non-zero native exit, so it cannot tell).
      $script:CoopPiRc = $global:LASTEXITCODE
    } elseif ($piOk) {
      $script:CoopPiRc = 0
    } else {
      # Process failed to start (Windows PowerShell 5.1 with -ErrorActionPreference
      # Continue records the error instead of throwing, and sets no exit code).
      $launchCode = -1
      $startError = $error[0]
      if ($startError -and $startError.Exception) {
        $ex = $startError.Exception
        if ($ex.PSObject.Properties['NativeErrorCode']) { $launchCode = $ex.NativeErrorCode }
        elseif ($ex.InnerException -and $ex.InnerException.PSObject.Properties['NativeErrorCode']) { $launchCode = $ex.InnerException.NativeErrorCode }
        elseif ($ex.PSObject.Properties['HResult']) { $launchCode = $ex.HResult }
      }
      Coop-Warn "Pi launch failed (code=$launchCode)"
      $script:CoopPiRc = 1
    }
  } catch {
    $launchCode = $_.Exception.HResult
    $inner = $_.Exception.InnerException
    if ($inner -and $inner.PSObject.Properties['NativeErrorCode']) {
      $launchCode = $inner.NativeErrorCode
    }
    Coop-Warn "Pi launch failed (code=$launchCode)"
    $script:CoopPiRc = 1
  } finally {
    Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
  }
}

# The launch preparation `coop` and `coop desktop` share, in this order. Nothing
# here can stop a launch except the skew guard's own abort.
function Initialize-CoopLaunch {
  param([switch] $Window)
  # First launch (master plan FR1): no wizard and nothing that can stop the launch.
  # The first interactive launch hands coop-tools COOP_FIRST_RUN=1 so the Start
  # Here menu of common workflows opens once Pi is up; `coop onboard` stays on demand.
  # -Window (`coop desktop`) counts as interactive whatever stdin is.
  $timing = [System.Diagnostics.Stopwatch]::StartNew()
  # The standards refresh is a network call that depends on nothing below: it
  # starts now and is awaited where it always ran.
  $standardsRefresh = $null
  if (Test-Have 'node') { $standardsRefresh = Start-CoopStandardsRefresh }
  Set-CoopFirstRunLaunch -Window:$Window

  # Guard against launching into a known-broken extension load (agent/extension skew).
  Invoke-CoopLaunchPreflight
  Write-CoopLaunchTiming 'extension check' $timing

  # A terminal launch never runs the account's setup in this console (it takes
  # minutes); the window's first launch or `coop update` does. On a machine
  # install whose pins have not reached this account yet, the tools follow the
  # package in the background (Write-CoopToolsFollowLines says so, below); the
  # lines here cover what that does not: nothing recorded for the account yet,
  # or the extensions and settings of a new version (B6; Aaron 2026-10-21).
  $script:CoopToolsFollowPlan = Get-CoopToolsFollowLaunchPlan
  $setupHint = ''
  if (-not $Window -and (Test-CoopBundledSetupPending)) {
    if (@('due', 'running', 'wait') -contains $script:CoopToolsFollowPlan.Action) { }
    elseif (Test-CoopBundledToolsPending) {
      $setupHint = 'new tool pins for this coop: open the coop window once, or run: coop update'
    } elseif (Test-CoopBundledSyncPending) {
      $setupHint = 'new coop version: run coop update   (refreshes the extensions and settings; no reinstall)'
    }
    if ($setupHint) { Coop-Warn $setupHint }
    # Else both halves are there (the follow finished after the window's refresh): the window's next launch records it.
  }

  # Point the managed Warehouse MCP entry at THIS folder's project: the shared
  # config keeps one target, and the last `coop sync` may have run elsewhere
  # (`coop update`, the window's first launch). Fail-soft: the token helper
  # below reports whatever the config still says.
  $script:CoopMcpConfig = ''
  # The client folder (one Windows user per client, F1): the first launch that
  # finds a project file records it, an old home-project.json is carried over
  # once, and every launch says where it is.
  $recorded = Register-CoopHomeProjectFile (Get-Location).Path
  if ($recorded) { Coop-Notice (Get-CoopClientRecordedLine $recorded) }
  Coop-Info (Get-CoopClientLine (Get-Location).Path)
  $remembered = Get-CoopHomeProjectRecorded
  if ($remembered -and -not (Get-CoopHomeProjectFile) -and -not (Find-CoopSearchedContract (Get-Location).Path)) {
    Coop-Warn "the recorded project file is gone: $remembered. Open coop in the client's folder, or run: coop project home <folder>. Until then the Warehouse target is blank and writes are refused."
  }
  # The window shows this as a notice (its console closes); the terminal prints it
  # just before Pi starts (Invoke-CoopPiProcess).
  if ($Window) { Write-CoopSeveralContractsWarning (Get-Location).Path }
  Write-CoopLaunchTiming 'client folder and project file' $timing
  # F3: on a machine install, the lines about an update that installed since this account's last launch, or one waiting (console and the window's notices).
  Write-CoopUpdateLines -DeferInstalled:([bool]$setupHint)
  # coop at Windows sign-in: on by default on a machine install, once, unless this account opted out.
  Enable-CoopStartupDefault
  # Sessions, backups and drafts older than the cleanup age (45 days): once a day, fail-soft.
  Invoke-CoopDailyCleanup
  # The window's first launch wrote the profile with the account's name: say so once.
  if ($Window) { Write-CoopProfileDefaultedLine }
  Write-CoopLaunchTiming 'update lines, sign-in startup and daily cleanup' $timing
  # Then this account's tools following the package (the plan was decided above):
  # what starts in the background once Pi or the window is up
  # (Start-CoopToolsFollowAtLaunch), or how the last run went, once (console and
  # the window's notices). Its own timing line: the up-to-date path is a few
  # milliseconds (three small files, no process).
  Write-CoopToolsFollowLines
  Write-CoopLaunchTiming 'this account''s tools follow the package' $timing
  # The shared mcp-adapter.json plus this launch's own copy, so a coop started
  # later on another folder never retargets this one (Get-CoopFolderMcpConfigPath),
  # from one generator run.
  $folderConfig = Get-CoopFolderMcpConfigPath
  $mcpState = Update-CoopManagedMcpConfig -AlsoOutputPath $folderConfig -Quiet
  if ($mcpState -eq 'failed') {
    Coop-Warn 'could not refresh the MCP config for this folder; run: coop sync   (from this folder)'
  } elseif ($mcpState -eq 'ok' -and (Test-Path -LiteralPath $folderConfig -PathType Leaf)) {
    $script:CoopMcpConfig = $folderConfig
  }

  Write-CoopLaunchTiming 'MCP config for this folder' $timing
  # Once-a-day fleet-staleness nudge: warn when this checkout is behind the next
  # release tag (throttled fetch, bounded wait — never blocks or fails the launch).
  Invoke-CoopUpdateNudge
  Write-CoopLaunchTiming 'update nudge' $timing

  # Bounded, noninteractive and fail-soft. Native stderr is suppressed so
  # PowerShell 5.1 cannot turn an offline credential diagnostic into a launch error.
  if ($standardsRefresh) {
    Wait-CoopStandardsRefresh $standardsRefresh
  } elseif (Test-Have 'node') {
    try { & node (Join-Path $script:CoopRoot 'lib\standards-cli.mjs') refresh 2>$null | Out-Null } catch { }
  }
  # F2: one line the first time this user's launches read the standards from this machine.
  Write-CoopStandardsPlaceNote
  Write-CoopLaunchTiming 'standards refresh' $timing

  Invoke-CoopAzPreflight
  Write-CoopLaunchTiming 'Azure sign-in check' $timing
}

function Invoke-LaunchPi {
  param([string[]] $PassArgs = @())

  if (-not (Test-Have 'pi')) {
    Coop-Die 'pi is not installed. Run: coop install   (installs the release''s tested Pi)'
  }

  Initialize-CoopLaunch

  # A plain interactive launch with no stored provider credential should lead
  # directly into the real Pi login command. The coop-tools extension fills the
  # command into Pi's editor (CLI positional arguments would incorrectly send it
  # to the model as a prompt). Explicit Pi arguments are never overridden.
  if ($PassArgs.Count -eq 0 -and
      -not [Console]::IsInputRedirected -and
      -not [Console]::IsOutputRedirected -and
      $env:COOP_NO_MODEL_LOGIN -ne '1' -and
      -not (Test-CoopPiLoginPresent)) {
    $env:COOP_PRIME_MODEL_LOGIN = '1'
  }

  $piArgs = Build-CoopPiArgs
  $allArgs = @($piArgs + $PassArgs)
  # The Daily lineage refresh (on by default): scheduled now that the launch
  # checks are done, 20 minutes out, in a detached waiter (Pi then runs in this
  # console until it exits). The waiter never gets the launch token or the
  # first-run marker (scripts\docs-refresh.ps1 Start-CoopDocsRefreshWaiter).
  [void](Start-CoopDocsRefreshAtLaunch)
  # This account's tools follow the package (a machine install whose pins are
  # behind): the detached worker starts now, as Pi takes this console.
  [void](Start-CoopToolsFollowAtLaunch)
  try {
    Invoke-CoopPiProcess -PiArgs $allArgs
  } finally {
    Remove-Item Env:COOP_FIRST_RUN -ErrorAction SilentlyContinue
  }
  exit $script:CoopPiRc
}

# The brand environment Build-CoopPiArgs exported, as the launch spec carries it.
function Get-CoopLaunchEnvMap {
  $envMap = [ordered]@{}
  if ($env:PI_CODING_AGENT_DIR) { $envMap['PI_CODING_AGENT_DIR'] = $env:PI_CODING_AGENT_DIR }
  if ($env:PI_SKIP_VERSION_CHECK) { $envMap['PI_SKIP_VERSION_CHECK'] = $env:PI_SKIP_VERSION_CHECK }
  if ($env:PI_MCP_CONFIG_MODE)    { $envMap['PI_MCP_CONFIG_MODE']    = $env:PI_MCP_CONFIG_MODE }
  if ($env:MCP_DIRECT_TOOLS)      { $envMap['MCP_DIRECT_TOOLS']      = $env:MCP_DIRECT_TOOLS }
  if ($env:COOP_MCP_CONFIG)       { $envMap['COOP_MCP_CONFIG']       = $env:COOP_MCP_CONFIG }
  if ($env:PI_RADIUS_GATEWAY)     { $envMap['PI_RADIUS_GATEWAY']     = $env:PI_RADIUS_GATEWAY }
  if ($env:COOP_VIBES_DIR)      { $envMap['COOP_VIBES_DIR']      = $env:COOP_VIBES_DIR }
  if ($env:COOP_SPLASH_FILE)    { $envMap['COOP_SPLASH_FILE']    = $env:COOP_SPLASH_FILE }
  if ($env:COOP_PROJECT_YML)    { $envMap['COOP_PROJECT_YML']    = $env:COOP_PROJECT_YML }
  # F2: this client's backups and drafts folders for the launch folder's repository.
  if ($env:COOP_BACKUP_DIR)     { $envMap['COOP_BACKUP_DIR']     = $env:COOP_BACKUP_DIR }
  if ($env:COOP_DRAFTS_DIR)     { $envMap['COOP_DRAFTS_DIR']     = $env:COOP_DRAFTS_DIR }
  # coop-guardrails finds coop's own codemode (and the Fabric header helper) under it.
  if ($env:COOP_ROOT)           { $envMap['COOP_ROOT']           = $env:COOP_ROOT }
  return $envMap
}

# --- Emit the launch spec (for the future desktop app) -----------------------
# Internal/advanced. `coop launch-spec` prints the resolved pi invocation;
# `--json` emits {"bin","args","env"} for a programmatic consumer — e.g. the
# future desktop app, which spawns `pi --mode rpc` with the SAME governed spec the
# terminal uses. Read-only: builds the spec, never launches pi.
function Invoke-CoopLaunchSpec {
  param([string[]] $SpecArgs = @())
  $piArgs = Build-CoopPiArgs
  if ($SpecArgs -contains '--json') {
    $envMap = Get-CoopLaunchEnvMap
    # The JSON SHAPE ({bin,args,env}) is the contract with programmatic consumers — the
    # formatting (bash pretty-prints, this compresses) intentionally is not.
    [pscustomobject]@{ bin = 'pi'; args = @($piArgs); env = $envMap } | ConvertTo-Json -Depth 5 -Compress
  } else {
    # Mirror bash's %q-quoted human output: quote any arg containing whitespace.
    'pi ' + (($piArgs | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' ')
  }
}

# --- coop desktop: the rendered window (master plan D1b) ---------------------
# Opens the coop window on a folder (default: here). It runs the same launch
# preparation as `coop` (Initialize-CoopLaunch), the same Build-CoopPiArgs and
# the same Warehouse MCP token helper, and hands all of it to the window as one
# launch spec in the window's environment (the token separately, never in the
# spec). The window runs `node <Pi entry> --mode rpc <args>` from that spec and
# adds nothing to Pi's arguments: no `--approve`, so a work repo's project-local
# Pi files stay untrusted exactly as in a terminal that has not trusted them.
# The window's runtime (Electron) is installed on first use; launch warnings go
# into the spec, because this console closes once the window opens.
# --print-spec prints the spec as JSON and starts nothing: no launch checks, no
# token, no install.
# --app <exe> opens the window in that executable instead of the runtime tree:
# the installed package (master plan D1c, the unsigned per-user installer)
# passes itself here, so it gets the same spec and token without a second
# Electron; nothing is installed for it. Run from the package's own coop
# snapshot (D1d: Node, Pi and the extension tree ship with it), the package's
# exe is the default window, and the first launch on a profile without this
# release's extension tree runs `coop install` in this console first (the
# prerequisite table with its winget lines, the pipx tools, the sync and the
# sign-ins, exactly as the terminal install), then opens the window.
function Invoke-CoopDesktop {
  param([string[]] $DesktopArgs = @())
  # PowerShell's own start and loading coop's scripts, from the process start.
  try {
    $since = [int]((Get-Date) - [System.Diagnostics.Process]::GetCurrentProcess().StartTime).TotalMilliseconds
    if ($env:COOP_BOOT_LOG) { [System.IO.File]::AppendAllText($env:COOP_BOOT_LOG, ((Get-Date -Format 'HH:mm:ss') + " timing: PowerShell start and loading coop $since ms`r`n")) }
  } catch { }
  $usage = 'usage: coop desktop [folder] [--print-spec] [--app <exe>]'
  $folder = ''
  $printSpec = $false
  $appExe = ''
  $setupNote = ''
  for ($i = 0; $i -lt $DesktopArgs.Count; $i++) {
    $a = $DesktopArgs[$i]
    if ($a -ceq '--print-spec') { $printSpec = $true }
    elseif ($a -ceq '--app') {
      $i++
      if ($i -ge $DesktopArgs.Count -or -not $DesktopArgs[$i]) { Coop-Die "--app needs the window executable — $usage" }
      $appExe = $DesktopArgs[$i]
      if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) { Coop-Die "window executable not found: $appExe" }
      $appExe = (Resolve-Path -LiteralPath $appExe).ProviderPath
    }
    elseif ($a.StartsWith('-')) { Coop-Die "unknown option '$a' — $usage" }
    elseif (-not $folder) { $folder = $a }
    else { Coop-Die $usage }
  }
  if (-not $folder) { $folder = $PWD.ProviderPath }
  if (-not (Test-Path -LiteralPath $folder -PathType Container)) { Coop-Die "folder not found: $folder" }
  $cwd = (Resolve-Path -LiteralPath $folder).ProviderPath
  # The project contract, tenant and Microsoft skill selection are read from here.
  Set-Location -LiteralPath $cwd
  if (-not $appExe -and $script:CoopWindowExe) { $appExe = $script:CoopWindowExe }
  $setupWatch = [System.Diagnostics.Stopwatch]::StartNew()
  # An account this package's setup never ran on (nothing recorded) gets the full
  # setup below; on a machine install, an account set up by an earlier version is
  # refreshed in seconds, once per version, and its tools follow the package in
  # the background once the window is open (a per-account package has no follow:
  # its new pins still run the full setup here). Resolve-CoopBundledSetupAction
  # decides, from the setup marker, the sync record and the follow's record.
  $setup = if ($printSpec) { [pscustomobject]@{ Action = 'none'; ToolsPending = $false; ToolsFollow = $false } } else { Resolve-CoopBundledSetupAction }
  if ($setup.Action -eq 'sync') {
    # A new version (an upgrade): the extensions and settings are refreshed now,
    # nothing is reinstalled here, and the window opens in seconds instead of
    # minutes (suite review pick 3). With the tool pins this account already has
    # (most releases) that is all; with new pins, the tools follow once the window
    # is open (Start-CoopToolsFollowAtLaunch; the dev VM, 2026-12-02: until then
    # the full setup ran here, minutes before the window, and a terminal-only
    # account never got it), and the setup marker is written when they are there.
    # The refresh is recorded for this version when it finishes, so a worker
    # still behind at the next launch does not run it again.
    $toolsPending = [bool]$setup.ToolsPending
    Coop-Head 'New coop version: refreshing this account'
    if ($toolsPending) {
      Coop-Info 'the extensions and settings are refreshed now; this version''s tools are updated in the background once the window is open (coop stays usable)'
      Set-CoopSetupPhase 1 1 "Refreshing this account for coop $($script:CoopVersion)" 'the extensions and settings; the tools follow once the window is open'
    } else {
      Coop-Info 'the tool pins are the ones already installed here, so only the extensions and settings are refreshed; the window opens once that finishes'
      Set-CoopSetupPhase 1 1 "Refreshing this account for coop $($script:CoopVersion)" 'the extensions and settings; the tools installed here are already current'
    }
    # With the tools left to the worker, the Fabric runtime (the Fabric CLI's
    # fabric-cicd and pyodbc, a pip run) is the worker's too: the sync skips it
    # rather than do it here, before the window, and again there.
    $priorSkipFabricSync = $env:COOP_SKIP_FABRIC_SYNC
    if ($toolsPending) { $env:COOP_SKIP_FABRIC_SYNC = '1' }
    $setupRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\sync.ps1')
    Reset-CoopLaunchPiVersion
    if ($null -eq $priorSkipFabricSync) { Remove-Item Env:COOP_SKIP_FABRIC_SYNC -ErrorAction SilentlyContinue } else { $env:COOP_SKIP_FABRIC_SYNC = $priorSkipFabricSync }
    if ($setupRc -ne 0) {
      Coop-Warn ('the refresh did not finish (the lines above say why; they are also in ' + (Join-Path (Get-CoopProfileDir) 'desktop\launch.log') + '). The window opens anyway; the next launch tries again, or run: coop doctor')
    } elseif (-not (Test-CoopBundledToolsPending)) {
      # Asked again after the sync (a follow may have finished meanwhile): the
      # tools are there too, so the account matches the package.
      Set-CoopBundledSetupDone
    } else {
      # The refresh is done for this version; the worker writes the setup marker
      # once the tools are there.
      Set-CoopBundledSyncDone
    }
  }
  elseif ($setup.Action -eq 'install') {
    Coop-Head 'First launch of the coop window: setting up this computer'
    # The installer is the user's "yes" (D1k): the package carries Git, Python,
    # the Azure CLI and every coop tool, so this installs from the package with
    # no network; the ODBC driver is the installer's own, elevated, step (F3), so
    # nothing here asks for an administrator (this console has no keyboard, and
    # a standard user could not answer). An older package without them falls
    # back to winget for a missing prerequisite.
    if ($script:CoopBundledOdbc) {
      Coop-Info 'everything comes from this package and nothing here needs an administrator (the installer already set up this computer). The window opens once setup finishes'
    } else {
      Coop-Info 'anything still missing is installed below with winget (Windows may ask for permission); the window opens once setup finishes'
    }
    Set-CoopSetupPhase 0 8 "Setting up coop $($script:CoopVersion) for this account" 'starting the setup'
    $setupRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\install.ps1') @('--prereqs', 'auto', '--unattended')
    Reset-CoopLaunchPiVersion
    if ($setupRc -eq 3) {
      $setupNote = Get-CoopToolsFollowBusyLine
      Coop-Info $setupNote
    } elseif ($setupRc -ne 0) {
      # Not the end of the launch (the dev VM, 2026-10-20: three tool installs
      # failed and the window never opened, with the reason in a console that
      # closed at once). When Pi and Node are there the window opens anyway,
      # the set-up card carries this line, and the setup runs again next time
      # because the done marker is not written.
      $setupNote = 'setup did not finish: some tools are missing (the console lines above say which; they are also in ' + (Join-Path (Get-CoopProfileDir) 'desktop\launch.log') + '). The window opens anyway; the next launch tries again, or run: coop doctor'
      Coop-Warn $setupNote
    } else {
      Set-CoopBundledSetupDone
    }
  }
  if (-not $printSpec) { Write-CoopLaunchTiming 'account setup for this version (none when already done)' $setupWatch }
  if ($env:COOP_BOOT_STATUS -and $env:COOP_BOOT_PHASE) { Set-CoopSetupPhase 0 0 'Opening the coop window' 'the launch checks and the Warehouse sign-in' }
  if (-not (Test-Have 'pi')) { Coop-Die 'pi is not installed. Run: coop install   (installs the release''s tested Pi)' }
  # The window starts node directly (no shell), so on Windows only node.exe will do.
  $nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue |
    Where-Object { $env:OS -ne 'Windows_NT' -or $_.Source -like '*.exe' } | Select-Object -First 1
  if (-not $nodeCmd) { Coop-Die 'Node.js is not installed. Run: coop install' }
  $entry = Get-CoopPiEntry
  if (-not $entry) { Coop-Die 'could not find the Pi package in the npm global folder. Run: coop install' }

  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  if ($setupNote) { [void]$script:CoopWarnSink.Add($setupNote) }
  [void](Set-CoopProjectYmlEnv)
  $token = ''
  if (-not $printSpec) {
    Initialize-CoopLaunch -Window
    Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
    $tokenWatch = [System.Diagnostics.Stopwatch]::StartNew()
    $token = Get-CoopFabricMcpToken
    Write-CoopLaunchTiming 'Warehouse token' $tokenWatch
  }
  [void](Set-CoopClientFolderEnv)
  $piArgs = Build-CoopPiArgs
  $envMap = Get-CoopLaunchEnvMap
  # The profile location travels too, so a second window handed to an
  # already-open coop process (one process per coop checkout) keeps this one's.
  foreach ($k in @('COOP_DIR', 'COOP_AGENT_DIR', 'COOP_FIRST_RUN')) {
    $v = [Environment]::GetEnvironmentVariable($k)
    if ($v) { $envMap[$k] = $v }
  }
  $spec = [ordered]@{
    schema       = 1
    version      = $script:CoopVersion
    node         = $nodeCmd.Source
    entry        = $entry
    cwd          = $cwd
    coop         = (Join-Path $script:CoopRoot 'bin\coop.ps1')
    args         = @($piArgs)
    env          = $envMap
    loginPresent = [bool](Test-CoopPiLoginPresent)
    notices      = @($script:CoopWarnSink | Select-Object -First 8)
    clientLine   = (Get-CoopClientLine $cwd)
  }
  $script:CoopWarnSink = $null
  $json = $spec | ConvertTo-Json -Depth 6 -Compress
  if ($printSpec) { $json; return }
  # One environment variable holds at most 32767 characters on Windows.
  if ($json.Length -gt 32000) { Coop-Die "the launch spec is too large for the window ($($json.Length) characters)" }

  $exeArgs = @()
  if ($appExe) {
    # The installed package carries the window's code: no runtime tree, no argument.
    $exe = $appExe
  } else {
    if ((Get-CoopDesktopRuntimeState) -ne 'current') {
      $firstInstall = ((Get-CoopDesktopRuntimeState) -eq 'missing')
      if (Install-CoopDesktopRuntime) {
        if ($firstInstall -and (Set-CoopWindowShortcut)) { Coop-Ok 'the "coop" shortcut now opens the window; "coop (terminal)" opens the terminal' }
      } elseif (-not (Get-CoopDesktopElectronExe)) {
        Coop-Die 'the coop window runtime is not installed (see above)'
      } else {
        Coop-Warn 'opening the window on the runtime already installed'
      }
    }
    $exe = Get-CoopDesktopElectronExe
    $exeArgs = @('"' + (Join-Path $script:CoopRoot 'desktop') + '"')
  }
  $dataDir = Get-CoopDesktopDataDir
  New-Item -ItemType Directory -Force -Path $dataDir -ErrorAction SilentlyContinue | Out-Null
  $env:COOP_DESKTOP_SPEC = $json
  $env:COOP_DESKTOP_DATA = $dataDir
  if ($token) { $env:COOP_FABRIC_MCP_TOKEN = $token }
  try {
    if ($env:OS -eq 'Windows_NT') {
      # A GUI process. It does not stay attached to this console; this process
      # exits 0 below once the start has succeeded, which is what closes the
      # shortcut's window. A failure still exits 1, so the shortcut can pause.
      if ($exeArgs.Count) { Start-Process -FilePath $exe -ArgumentList $exeArgs -WorkingDirectory $cwd -ErrorAction Stop | Out-Null }
      else { Start-Process -FilePath $exe -WorkingDirectory $cwd -ErrorAction Stop | Out-Null }
    } else {
      # Start-Process returns at once but leaves the window in this terminal's
      # session, so closing the terminal delivers SIGHUP and kills it. Node's
      # detached spawn calls setsid (macOS has no setsid binary). Stdin is
      # /dev/null; stdout and stderr append to the launch log. The helper exits
      # 0 only after the process has actually started.
      $launchLog = $env:COOP_BOOT_LOG
      if (-not $launchLog) { $launchLog = Join-Path (Get-CoopDesktopDir) 'launch.log' }
      $logParent = Split-Path -Parent $launchLog
      if ($logParent) { New-Item -ItemType Directory -Force -Path $logParent -ErrorAction SilentlyContinue | Out-Null }
      $env:COOP_WINDOW_LOG = $launchLog
      $detach = Join-Path $script:CoopRoot 'desktop\lib\detach-window.mjs'
      $detachArgs = @($detach, $exe)
      if (-not $appExe) { $detachArgs += (Join-Path $script:CoopRoot 'desktop') }
      $detachOut = & $nodeCmd.Source @detachArgs 2>&1
      $detachRc = $LASTEXITCODE
      if ($detachRc -ne 0) {
        $detachMsg = (@($detachOut | ForEach-Object { "$_" }) | Where-Object { $_.Trim() }) -join ' '
        $detachMsg = $detachMsg.Trim()
        if (-not $detachMsg) { $detachMsg = "exit $detachRc" }
        Coop-Die "could not open the coop window: $detachMsg"
      }
    }
    Coop-Ok "opened the coop window on $cwd"
  } catch {
    Coop-Die "could not open the coop window: $($_.Exception.Message)"
  } finally {
    Remove-Item Env:COOP_DESKTOP_SPEC -ErrorAction SilentlyContinue
    Remove-Item Env:COOP_DESKTOP_DATA -ErrorAction SilentlyContinue
    Remove-Item Env:COOP_FABRIC_MCP_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:COOP_FIRST_RUN -ErrorAction SilentlyContinue
    Remove-Item Env:COOP_WINDOW_LOG -ErrorAction SilentlyContinue
  }
  # The Daily lineage refresh (on by default): scheduled now the window is
  # open, once the token and the launch spec have left this environment.
  # Already its own hidden process, so this console can exit.
  [void](Start-CoopDocsRefreshAtLaunch)
  # This account's tools follow the package: the detached worker starts now the
  # window is open (its notice went into the spec above).
  [void](Start-CoopToolsFollowAtLaunch)
  # Explicit exit 0: both Windows PowerShell 5.1 and pwsh then report success.
  # A script that merely ends can keep an earlier native command's code, and
  # the shortcut would treat that as a failed launch and wait for Enter.
  # Failures above already called Coop-Die (exit 1). The tools worker and the
  # docs refresh are already separate processes, so this console can exit.
  exit 0
}

# --- coop web (retired) --------------------------------------------------------
# The browser UI was removed (master plan S5); the installable desktop app comes
# later. Older 'coop' shortcuts still run `coop web` in a minimized console, so
# restore that window and start the terminal agent instead of failing. `coop update`
# rewrites those shortcuts.
function Invoke-CoopWebRetired {
  if ($env:OS -eq 'Windows_NT') {
    try {
      Add-Type -Namespace CoopWin -Name Console -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n);' -ErrorAction Stop
      $h = [CoopWin.Console]::GetConsoleWindow()
      if ($h -ne [System.IntPtr]::Zero) { [void][CoopWin.Console]::ShowWindow($h, 9) }  # SW_RESTORE
    } catch { }
  }
  Coop-Warn 'coop web was removed; starting coop in this terminal' 'run: coop update (it refreshes the coop shortcut)'
  Invoke-LaunchPi
}

# --- Tool wrapper ------------------------------------------------------------
# Flow straight through to coop-data-doc: every subcommand and its own interactive
# prompts work, and the exit code propagates. The AI agent gets structured JSON
# via the native data_doc tool.
function Invoke-DataDoc {
  param([string[]] $RestArgs = @())
  if (-not (Test-Have 'coop-data-doc')) { Coop-Die 'coop-data-doc is not installed. Run: coop install' }
  if ($RestArgs.Count -eq 0) { $RestArgs = @('build') }
  Coop-Head "coop-data-doc $($RestArgs -join ' ')"
  & coop-data-doc @RestArgs
  $rc = $LASTEXITCODE   # capture before the summary so the tool's exit code propagates
  # Summarize the graph a successful build/update/scan just wrote. Other
  # subcommands (setup, check, lineage, --help) write none, so they get no summary.
  if ($rc -eq 0 -and $RestArgs[0] -in @('build', 'update', 'scan')) {
    $graph = Get-CoopDataDocGraphPath $RestArgs
    if ($graph) {
      Coop-Ok "Machine-readable output: $graph"
      Invoke-CoopSummarizeDataDocJson $graph
    }
  }
  exit $rc   # a coop-data-doc failure must not be masked by the summary
}

# The built graph.json for the config coop-data-doc itself selects: `show-config`
# applies the companion's --config / COOP_DATA_DOC_CONFIG / parent-folder
# discovery, and output.dir resolves against the config's folder. So a build run
# from a subfolder, or with a custom output dir, summarizes the graph it wrote,
# never an unrelated manifest.json. $null when there is no config or no graph.
function Get-CoopDataDocGraphPath {
  param([string[]] $RestArgs = @())
  $cfgArgs = @()
  for ($i = 0; $i -lt $RestArgs.Count; $i++) {
    if ($RestArgs[$i] -eq '--config' -and ($i + 1) -lt $RestArgs.Count) { $cfgArgs = @('--config', $RestArgs[$i + 1]) }
    elseif ($RestArgs[$i] -like '--config=*') { $cfgArgs = @($RestArgs[$i]) }
  }
  try {
    $json = (& coop-data-doc show-config @cfgArgs 2>$null | Out-String)
    if ($LASTEXITCODE -ne 0) { return $null }
    $cfg = $json | ConvertFrom-Json
  } catch { return $null }
  if (-not $cfg -or -not $cfg.exists -or -not $cfg.path -or -not $cfg.output -or -not $cfg.output.dir) { return $null }
  $dir = [string]$cfg.output.dir
  if (-not [System.IO.Path]::IsPathRooted($dir)) { $dir = Join-Path (Split-Path -Parent ([string]$cfg.path)) $dir }
  $graph = Join-Path $dir 'graph.json'
  if (Test-Path -LiteralPath $graph -PathType Leaf) { return (Resolve-Path -LiteralPath $graph).ProviderPath }
  return $null
}

# --- Authoring scaffolders ---------------------------------------------------
function Test-CoopValidName { param([string]$Name) if ($Name -in @('.', '..') -or $Name.StartsWith('-')) { return $false }; return ($Name -and $Name -notmatch '[^a-zA-Z0-9._-]') }

function Invoke-CoopInit {
  param([string[]]$RestArgs = @())
  # The project wizard is /setup-project inside coop (and the window's Project
  # pane), the one wizard (suite review 2026-10-26, pick 10). `coop init` keeps the
  # jobs that are not the wizard:
  # coop init --template [dir]   copy the full documented example (legacy raw template)
  # coop init --migrate-legacy [dir] [--apply] [--archive .pi/path]
  #                              inspect first; apply only exact safe cleanup
  # coop init --seed-docs [dir]  generate/patch coop-data-doc.yml from an EXISTING
  #                              contract's repositories: (paths typed once, not twice)
  # coop init --ci github|ado    generate CI pipeline
  $seed = $false; $dir = ''; $ciType = ''; $template = $false
  $migrate = $false; $apply = $false; $archiveArgs = @()
  for ($i = 0; $i -lt $RestArgs.Count; $i++) {
    $a = $RestArgs[$i]
    switch -Regex ($a) {
      '^--seed-docs$' { $seed = $true }
      '^--template$'  { $template = $true }
      '^--migrate-legacy$' { $migrate = $true }
      '^--apply$' { $apply = $true }
      '^--archive$' {
        if ($i + 1 -lt $RestArgs.Count) { $archiveArgs += @('--archive', $RestArgs[++$i]) }
        else { Coop-Die '--archive requires a project-relative .pi file' }
      }
      '^--ci$' {
        if ($i + 1 -lt $RestArgs.Count) { $ciType = $RestArgs[++$i] }
        else { Coop-Die "--ci requires an argument (github or ado)" }
      }
      '^--yes$'       { $env:COOP_ASSUME_YES = '1' }
      '^-y$'          { $env:COOP_ASSUME_YES = '1' }
      default {
        if ($a -like '-*') { Coop-Die "unknown flag '$a' — usage: coop init [dir] --template | --seed-docs | --migrate-legacy [--apply] [--archive .pi/path] | --ci github|ado  [--yes]" }
        $dir = $a
      }
    }
  }
  if (-not $dir) { $dir = (Get-Location).Path }
  if ($migrate) {
    $py = Get-CoopPython
    if (-not $py) { Coop-Die 'python is required for: coop init --migrate-legacy' }
    $migrateArgs = @((Join-Path $script:CoopRoot 'lib/project_health.py'), 'migrate', $dir)
    if ($apply) { $migrateArgs += '--apply' }
    if ($env:COOP_ASSUME_YES -eq '1') { $migrateArgs += '--yes' }
    $migrateArgs += $archiveArgs
    & $py @migrateArgs
    exit $LASTEXITCODE
  }
  if ($seed) { Invoke-CoopInitSeedDocs $dir; return }
  if ($ciType) { Invoke-CoopInitCi $dir $ciType; return }
  if (-not $template) {
    Coop-Die "the project wizard runs inside coop: open coop at the client's Git root and run /setup-project (or use the coop window's Project pane). It asks only what applies, finds a contract the team already has, and never writes a second copy. coop init keeps --template, --seed-docs, --ci and --migrate-legacy."
  }
  $dst = Join-Path $dir '.coop\project.yml'
  if (Test-Path -LiteralPath $dst) { Coop-Die "$dst already exists — not overwriting.  (seed coop-data-doc.yml from it with: coop init --seed-docs)" }
  # C1: one committed contract at the client's Git root. A contract above this
  # folder already covers it, so no second copy is created below it; with none,
  # the folder that holds the client's repositories is proposed.
  $where = Get-CoopContractRootProposal $dir
  if ($where.Kind -eq 'existing') {
    Coop-Die "a contract already covers this folder: $($where.Path). One project file per client: edit it with /setup-project inside coop (or edit the file) instead of creating a second one."
  }
  $interactive = ($env:COOP_ASSUME_YES -eq '1' -or -not [Console]::IsInputRedirected)
  if ($where.Kind -eq 'home-repo') {
    # The team's project file goes in the client home repository beside the
    # client's repositories (the shared project file design), never in the
    # folder between them, which is in no repository.
    Coop-Info "No contract yet. This repository is one of $($where.Repos.Count) side by side ($($where.Repos -join ', ')), so the team's project file goes in a small client home repository beside them (<client>-coop): it holds the project file, the lineage docs, the catalog snapshot and the client's prompts and skills, and the whole team clones it."
    if ($interactive) {
      $client = if ($env:COOP_INIT_CLIENT) { $env:COOP_INIT_CLIENT } else { (Read-Host 'Client / engagement (names the home repository <client>-coop)') }
      $client = ([string]$client).Trim()
      if ($client) {
        $where = Get-CoopContractRootProposal $dir $client
        if (Coop-Confirm "Create the client home repository $($where.Root) (git init) and put .coop/project.yml there?") {
          if (-not (New-CoopHomeRepository $where.Root $client)) { Coop-Die "could not create $($where.Root)" }
          $dir = $where.Root
          $dst = Join-Path $dir '.coop\project.yml'
          if (Test-Path -LiteralPath $dst) { Coop-Die "$dst already exists — not overwriting." }
        } else {
          Coop-Info "Keeping the project file in this repository only: $dir"
        }
      }
    }
  } elseif ($where.Kind -ne 'folder' -and $where.Root -ne [System.IO.Path]::GetFullPath($dir).TrimEnd('\', '/')) {
    Coop-Info "No contract yet. The committed .coop/project.yml belongs at the repository root, $($where.Root), where everyone who opens coop at or below it reads it."
    if ($interactive) {
      if (Coop-Confirm "Create .coop/project.yml at $($where.Root) instead of $dir?") {
        $dir = $where.Root
        $dst = Join-Path $dir '.coop\project.yml'
      }
    }
  }
  $example = Join-Path (Join-Path $script:CoopRoot '.coop') 'project.example.yml'
  if (-not (Test-Path -LiteralPath $example -PathType Leaf)) { Coop-Die "template not found: $example" }
  New-Item -ItemType Directory -Force -Path (Join-Path $dir '.coop') | Out-Null
  # Write the bytes ourselves: under Windows PowerShell 5.1 the `>` operator is
  # Out-File with its UTF-16 default, which lib/_yaml.py (utf-8-sig) and the Node
  # contract readers cannot parse.
  [System.IO.File]::WriteAllText($dst, [System.IO.File]::ReadAllText($example, [System.Text.Encoding]::UTF8), (New-Object System.Text.UTF8Encoding($false)))
  Coop-Ok "Wrote $dst"
  Coop-Info "Open coop at or below $dir, or in a repository the file lists, so it is found."
  # The share offer: the one Git write coop performs on its own, after a yes.
  $hasOrigin = $false
  if ((Test-Have 'git') -and (Test-Path -LiteralPath (Join-Path $dir '.git'))) {
    & git -C $dir remote get-url origin 2>$null | Out-Null
    $hasOrigin = ($LASTEXITCODE -eq 0)
  }
  if ($interactive -and $hasOrigin -and (Test-Have 'node') -and (Coop-Confirm 'Share .coop/project.yml with the team now? (coop commits that one file and pushes the current branch; nothing else)')) {
    [void](Invoke-CoopProject @('share', '--root', $dir))
  } elseif ($hasOrigin) {
    Coop-Info "Share it with the team when ready: coop project share (or /project-share inside coop, or the window's Project pane)."
  } elseif (Test-Path -LiteralPath (Join-Path $dir '.git')) {
    Coop-Info "Not shared yet: $dir has no origin remote. Add one (for example cooptimize/$(Split-Path -Leaf $dir)), then: coop project share"
  } else {
    Coop-Info "Not shared yet: $dir is not a Git repository, and the team's project file belongs in a repository the team clones."
  }
  Coop-Info 'Fill in the TODOs (repo paths, Fabric/Power BI workspaces, tenant), then: coop doctor'
  Coop-Info 'Once repositories: is filled, seed the lineage-docs config from it: coop init --seed-docs'
  Coop-Info 'Run the same native lineage wizard via `coop data-doc setup` or /setup-docs inside coop.'
}

# Seed coop-data-doc.yml's repos: from the contract's repositories: (issue #25).
# `coop init --seed-docs` runs this after the contract exists: lib/_seeddocs.py
# classifies the filled repos into coop-data-doc's sql/powerbi slots (TODO
# placeholders skipped with a note) and prints the JSON patch; `coop-data-doc
# config-set --from-json -` applies it non-destructively. Declining changes nothing.
function Invoke-CoopInitSeedDocs {
  param([string]$Dir)
  $proj = Join-Path $Dir '.coop\project.yml'
  if (-not (Test-Path -LiteralPath $proj -PathType Leaf)) { Coop-Die "no $proj — create it with /setup-project inside coop first, with its repositories: filled." }
  $py = Get-CoopPython
  if (-not $py) { Coop-Die 'python is required for: coop init --seed-docs' }
  if (-not (Test-Have 'coop-data-doc')) { Coop-Die 'coop-data-doc is not installed. Run: coop install' }
  # The mapping summary (and any skip notes) print to stderr; the patch is stdout.
  $patch = (& $py (Join-Path $script:CoopRoot 'lib/_seeddocs.py') $proj | Out-String)
  $rc = $LASTEXITCODE
  if ($rc -eq 3) {
    Coop-Warn "nothing to seed yet — fill repositories.*.local_path in $proj (TODO placeholders are skipped), then re-run: coop init --seed-docs"
    exit 1
  }
  if ($rc -ne 0 -or -not $patch.Trim()) { Coop-Die "could not read repositories from $proj" }
  if (-not (Coop-Confirm "Write these repos into $Dir\coop-data-doc.yml?")) {
    Coop-Info 'seed cancelled — nothing changed.'
    exit 1
  }
  $cfg = Join-Path $Dir 'coop-data-doc.yml'
  # config-set prints one status line: "Wrote <path> (validated)." or, when a slot
  # can't validate yet (a placeholder repo path), "... (saved, not runnable yet (...))."
  # Show it; the second is a warning, never silence (#102).
  # Through a file, not a pipe: Windows PowerShell 5.1 pipes text to a native
  # program in $OutputEncoding, which can lead with a byte order mark the JSON
  # reader rejects. The file is UTF-8 without one.
  $patchFile = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($patchFile, $patch, (New-Object System.Text.UTF8Encoding($false)))
    $status = (& coop-data-doc config-set --config $cfg --from-json $patchFile | Out-String).Trim()
    $setRc = $LASTEXITCODE
  } finally {
    Remove-Item -LiteralPath $patchFile -Force -ErrorAction SilentlyContinue
  }
  if ($setRc -eq 0) {
    Coop-Ok "seeded $cfg from project.yml (repos)"
    if ($status -like '*not runnable yet*') {
      Coop-Warn $status 'fix the repo path it names (or run: coop data-doc setup), then build: coop data-doc'
    } else {
      if ($status) { Coop-Info $status }
      Coop-Info 'review it, then build the lineage docs: coop data-doc   (or /setup-docs inside the agent)'
    }
  } else {
    Coop-Die "coop-data-doc config-set failed — apply the patch by hand: $py $(Join-Path $script:CoopRoot 'lib/_seeddocs.py') $proj | coop-data-doc config-set --from-json -"
  }
}

# The tier a scaffold command writes to: shipped (default, this repository),
# --client (.coop\ beside the committed contract; needs a real contract) or
# --personal (<profile>). Returns the tier object from Get-CoopResourceTiers.
function Get-CoopScaffoldTier {
  param([string[]]$RestArgs = @(), [string]$Command)
  $want = 'shipped'
  foreach ($a in $RestArgs) {
    if ($a -eq '--client') { $want = 'client' }
    elseif ($a -eq '--personal') { $want = 'personal' }
    elseif ($a -like '--*') { Coop-Die "Usage: coop $Command <name> [--client|--personal]" }
  }
  $tier = Get-CoopResourceTiers | Where-Object { $_.Tier -eq $want } | Select-Object -First 1
  if (-not $tier) { Coop-Die "no committed .coop/project.yml found above $((Get-Location).Path) — run coop init (or /setup-project) in the client repository first, then retry with --client" }
  return $tier
}

function New-CoopSkill {
  param([string[]]$RestArgs = @())
  $name = if ($RestArgs.Count -ge 1 -and $RestArgs[0] -notlike '--*') { $RestArgs[0] } else { '' }
  if (-not (Test-CoopValidName $name)) { Coop-Die 'Usage: coop new-skill <name> [--client|--personal]  (letters, digits, . _ - only)' }
  if ($name -in @('_microsoft', '_microsoft_fabric')) { Coop-Die "'$name' is reserved for subordinate skill slots." }
  $tier = Get-CoopScaffoldTier $RestArgs 'new-skill'
  $dir = Join-Path $tier.Skills $name
  $shown = if ($tier.Tier -eq 'shipped') { "skills/$name" } else { "$($tier.Tier) tier $dir" }
  if (Test-Path -LiteralPath $dir) { Coop-Die "$shown already exists." }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $body = @"
---
name: $name
description: TODO one-line summary of when to use this skill.
---

# $name skill

TODO: when to use this skill.

## Checklist
- TODO
- TODO

## Tools
- Use the native tools (data_doc / bpa_review) and read-only MCP as needed.
- Operates under the coop-workflow skill and docs/guardrails.md (advisory, read-only first).

## Output
- Pass/fail summary, findings by severity, suggested fixes (advisory — never auto-edit).
"@
  # Write LF, no BOM (Set-Content -Encoding UTF8 emits BOM+CRLF on Windows PowerShell
  # 5.1, which breaks the bash-side frontmatter parser `coop_skill_name`). Same
  # [IO.File]::WriteAllText path the release code uses.
  [System.IO.File]::WriteAllText((Join-Path $dir 'SKILL.md'), ($body -replace "`r`n", "`n"))
  Coop-Ok "Created $shown/SKILL.md"
  switch ($tier.Tier) {
    'client'   { Coop-Info 'Edit it, test with: coop  — then commit it with the client repository so the client team gets it.' }
    'personal' { Coop-Info 'Edit it, test with: coop  — it is yours alone (shipped and client skills win a name clash).' }
    default    { Coop-Info 'Edit it, test with: coop  — then commit & push so the team gets it.' }
  }
}

function New-CoopPrompt {
  param([string[]]$RestArgs = @())
  $name = if ($RestArgs.Count -ge 1 -and $RestArgs[0] -notlike '--*') { $RestArgs[0] } else { '' }
  if (-not (Test-CoopValidName $name)) { Coop-Die 'Usage: coop new-prompt <name> [--client|--personal]  (letters, digits, . _ - only)' }
  $tier = Get-CoopScaffoldTier $RestArgs 'new-prompt'
  if (-not (Test-Path -LiteralPath $tier.Prompts -PathType Container)) { New-Item -ItemType Directory -Force -Path $tier.Prompts | Out-Null }
  $f = Join-Path $tier.Prompts "$name.md"
  $shown = if ($tier.Tier -eq 'shipped') { "prompts/$name.md" } else { "$($tier.Tier) tier $f" }
  if (Test-Path -LiteralPath $f) { Coop-Die "$shown already exists." }
  $body = @"
# $name

Use the ``coop-workflow`` skill.

Task: TODO describe the task for {{subject}}.
Goal: {{goal}}

Steps:
1. Read .coop/project.yml and use COOP's resolved standards task authority.
2. TODO …
3. Keep read-only first; present a PLAN and get approval before any edit.
4. Never commit source — show the diff and let a human commit.
"@
  # Write LF, no BOM (see New-CoopSkill).
  [System.IO.File]::WriteAllText($f, ($body -replace "`r`n", "`n"))
  Coop-Ok "Created $shown"
  Coop-Info "Edit it, then it loads as /$name next time you run: coop  (a shipped or client prompt of the same name wins)"
}

# --- Release: the one implementation is scripts/release.sh (bash dev tooling) ----
# The bump is a pull request (Actions -> release-pr, or scripts/bump-version.sh);
# `coop release` verifies main and pushes the tag. Both are bash (RELEASE.md), so
# on Windows this forwards to Git Bash's bash when there is one.
function Invoke-CoopRelease {
  param([string[]]$Rest = @())
  # Forward slashes: bash's dirname on a backslash path is '.', and release.sh
  # finds its checkout from its own location.
  $sh = (Join-Path $script:CoopRoot 'scripts\release.sh').Replace('\', '/')
  $bash = $null
  if ($env:OS -eq 'Windows_NT') {
    # Git's own bash, not the WSL launcher that System32 puts first on PATH.
    $git = Get-Command git.exe -ErrorAction SilentlyContinue
    if ($git) {
      $gitBash = Join-Path (Split-Path (Split-Path $git.Source -Parent) -Parent) 'bin\bash.exe'
      if (Test-Path -LiteralPath $gitBash -PathType Leaf) { $bash = $gitBash }
    }
  }
  if (-not $bash) {
    $cmd = Get-Command bash -ErrorAction SilentlyContinue
    if ($cmd) { $bash = $cmd.Source }
  }
  if (-not $bash) { Coop-Die "coop release runs scripts/release.sh under bash (Git Bash on Windows): open Git Bash and run  ./bin/coop release" }
  & $bash $sh @Rest
  exit $LASTEXITCODE
}

function Invoke-CoopInitCi {
  param([string]$Dir, [string]$CiType)
  if ($CiType -notin @('github','ado')) { Coop-Die "unknown CI type '$CiType' — usage: coop init --ci github|ado" }
  $projYml = Join-Path $Dir '.coop\project.yml'
  # The generated pipelines pin the coop tools at the release manifest's versions.
  $manifest = $script:CoopReleaseManifest

  if (-not (Test-Path -LiteralPath $projYml -PathType Leaf)) { Coop-Die "$projYml not found. Run ``coop init`` first." }

  $pyCmd = Get-CoopPython
  if ($pyCmd) {
    $script = Join-Path $script:CoopRoot 'lib\_ciscaffold.py'
    $outFile = (& $pyCmd $script $CiType $projYml $manifest $Dir)
    $rc = $LASTEXITCODE
    if ($rc -eq 0) {
      Coop-Ok "Wrote $outFile"
    } elseif ($rc -eq 3) {
      Coop-Warn "No CI gates generated: no coop-data-doc.yml in $Dir" 'set up lineage docs first: coop data-doc setup   (or /setup-docs in the agent)'
    } else {
      Coop-Die "CI scaffolding failed"
    }
  } else {
    Coop-Die "Python 3 required to scaffold CI"
  }
}

# --- Dispatch ----------------------------------------------------------------
$argList = @()
if ($null -ne $args) { $argList = @($args) }
$cmd = if ($argList.Count -ge 1) { $argList[0] } else { '' }
# Everything after the subcommand. Guard the count<=1 case: PowerShell ranges like
# 1..0 count DOWNWARDS (1,0) and would wrongly re-include element 0.
$rest = @()
if ($argList.Count -gt 1) { $rest = @($argList[1..($argList.Count - 1)]) }

# Surface freshly-installed tools (npm-global `pi`, pipx `fab`/coop-*) on PATH for
# this process so a shell whose persistent PATH predates the install still finds them.
Add-CoopRuntimePaths

# `coop dev <cmd>` unwraps to the bare maintainer command (Show-DevUsage lists
# them); `coop dev` alone, or `coop dev help`, prints that list.
if ($cmd -ceq 'dev') {
  if ($rest.Count -eq 0 -or $rest[0] -ceq 'help' -or $rest[0] -ceq '--help' -or $rest[0] -ceq '-h') { Show-DevUsage; exit 0 }
  $cmd = [string]$rest[0]
  if ($rest.Count -gt 1) { $rest = @($rest[1..($rest.Count - 1)]) } else { $rest = @() }
}

# The documented command a mistyped word most likely meant ('' when none is
# close). Only the commands `coop help` lists are ever suggested. A short word
# may be one edit away, a longer one two, so a one-word message such as
# "hello" is still a message.
function Get-CoopNearCommand([string]$Word) {
  if ($Word -cnotmatch '^[a-z][a-z-]{2,}$') { return '' }
  $known = @('desktop', 'doctor', 'update', 'install', 'uninstall', 'onboard', 'profile', 'project', 'folders',
    'startup', 'settings', 'cleanup', 'data-doc', 'catalog', 'schema', 'support', 'feedback', 'version', 'help', 'sync', 'dev')
  $best = ''
  $bestDistance = 99
  foreach ($name in $known) {
    $a = $Word.Length
    $b = $name.Length
    if ([Math]::Abs($a - $b) -gt 2) { continue }
    # Edit distance where swapping two neighbouring letters is one edit (`hepl`).
    # A flat table (row * width + column): Windows PowerShell 5.1 cannot parse a
    # two-index lookup inside a method call's arguments.
    $w = $b + 1
    $d = New-Object 'int[]' (($a + 1) * $w)
    for ($i = 0; $i -le $a; $i++) { $d[$i * $w] = $i }
    for ($j = 0; $j -le $b; $j++) { $d[$j] = $j }
    for ($i = 1; $i -le $a; $i++) {
      for ($j = 1; $j -le $b; $j++) {
        $cost = 1
        if ($Word[$i - 1] -ceq $name[$j - 1]) { $cost = 0 }
        $value = $d[($i - 1) * $w + $j] + 1
        $insert = $d[$i * $w + $j - 1] + 1
        $swap = $d[($i - 1) * $w + $j - 1] + $cost
        if ($insert -lt $value) { $value = $insert }
        if ($swap -lt $value) { $value = $swap }
        if ($i -gt 1 -and $j -gt 1 -and $Word[$i - 1] -ceq $name[$j - 2] -and $Word[$i - 2] -ceq $name[$j - 1]) {
          $turn = $d[($i - 2) * $w + $j - 2] + 1
          if ($turn -lt $value) { $value = $turn }
        }
        $d[$i * $w + $j] = $value
      }
    }
    $distance = $d[$a * $w + $b]
    if ($distance -lt $bestDistance) { $bestDistance = $distance; $best = $name }
  }
  $allowed = 1
  if ($Word.Length -ge 6) { $allowed = 2 }
  if ($bestDistance -ge 1 -and $bestDistance -le $allowed) { return $best }
  return ''
}

switch -CaseSensitive ($cmd) {
  '' { Invoke-LaunchPi; break }
  # --no-launch is a dry-run: run the preflights, then PRINT the resolved pi
  # invocation instead of launching (the flag used to launch — the opposite of its name).
  # Same stdout as `coop launch-spec`; trailing args (e.g. --json) pass through.
  '--no-launch' { Invoke-CoopLaunchPreflight; Invoke-CoopLaunchSpec $rest; break }
  'doctor' { Invoke-CoopKeepingMcpConfig { & (Join-Path $script:CoopRoot 'scripts\doctor.ps1') @rest }; exit $LASTEXITCODE }
  'update' { Invoke-CoopKeepingMcpConfig { & (Join-Path $script:CoopRoot 'scripts\update.ps1') @rest }; exit $LASTEXITCODE }
  'install' {
    # Bare `coop install` (or with bootstrap flags) bootstraps the whole stack.
    # `coop install <source>` adds a Pi extension (alias of `coop add`).
    if ($rest.Count -eq 0 -or $rest[0].StartsWith('-')) {
      Invoke-CoopKeepingMcpConfig { & (Join-Path $script:CoopRoot 'scripts\install.ps1') @rest }
      exit $LASTEXITCODE
    }
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed. Run: coop install' }
    & pi install @rest
    exit $LASTEXITCODE
  }
  'sync' { Invoke-CoopKeepingMcpConfig { & (Join-Path $script:CoopRoot 'scripts\sync.ps1') @rest }; exit $LASTEXITCODE }
  'web' { Invoke-CoopWebRetired; break }
  'launch-spec' { Invoke-CoopLaunchSpec $rest; break }
  'desktop' { Invoke-CoopDesktop $rest; break }
  'onboard' { Invoke-CoopKeepingMcpConfig { Invoke-CoopOnboard $rest }; break }
  'profile' { Invoke-CoopProfile $rest; break }
  'teamai' { Invoke-CoopTeamai $rest; break }
  'context-budget' { Invoke-CoopContextBudget $rest; break }
  'unlock-prod' { Invoke-CoopUnlockProd $rest; break }
  'init' { Invoke-CoopInit $rest; break }
  'project' { $projectRc = Invoke-CoopProject $rest; exit $projectRc }
  'folders' { Invoke-CoopFolders; break }
  'startup' { Invoke-CoopStartup $rest; break }
  'cleanup' { Invoke-CoopCleanupCommand $rest; break }
  'settings' { Invoke-CoopSettings $rest; break }
  'new-skill' { New-CoopSkill $rest; break }
  'new-prompt' { New-CoopPrompt $rest; break }
  'release' { Invoke-CoopRelease $rest; break }
  'data-doc' { Invoke-DataDoc $rest; break }
  'catalog' { Invoke-CoopCatalog $rest; break }
  'schema' { Invoke-CoopSchema $rest; break }
  'support' { & (Join-Path $script:CoopRoot 'scripts\support-center.ps1') @rest; exit $LASTEXITCODE }
  'feedback' { & (Join-Path $script:CoopRoot 'scripts\feedback.ps1') @rest; exit $LASTEXITCODE }
  { $_ -ceq 'fabric' -or $_ -ceq 'fab' } {
    if (-not (Test-Have 'fab')) { Coop-Die 'Microsoft Fabric CLI (fab) not found. Run: coop install' }
    & fab @rest
    exit $LASTEXITCODE
  }
  # --- Pi management, aliased under coop ---
  'add' {
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed. Run: coop install' }
    & pi install @rest
    exit $LASTEXITCODE
  }
  'remove' {
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed.' }
    & pi remove @rest
    exit $LASTEXITCODE
  }
  'uninstall' {
    # Bare `coop uninstall` (or with flags) removes coop's footprint from this
    # machine (scripts\uninstall.ps1; --keep-tools spares pi + the pipx tools).
    # `coop uninstall <source>` removes a Pi extension (alias of `coop remove`) —
    # the same bare-vs-source split `coop install` uses.
    if ($rest.Count -eq 0 -or $rest[0].StartsWith('-')) {
      & (Join-Path $script:CoopRoot 'scripts\uninstall.ps1') @rest
      exit $LASTEXITCODE
    }
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed.' }
    & pi remove @rest
    exit $LASTEXITCODE
  }
  'list' {
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed.' }
    & pi list @rest
    exit $LASTEXITCODE
  }
  'config' {
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed.' }
    & pi config @rest
    exit $LASTEXITCODE
  }
  'pi' {
    if (-not (Test-Have 'pi')) { Coop-Die 'pi not installed.' }
    Invoke-CoopPiProcess -PiArgs $rest
    exit $script:CoopPiRc
  }
  { $_ -ceq 'version' -or $_ -ceq '--version' -or $_ -ceq '-V' } {
    # A git checkout also prints its `git describe` (v0.23.5-21-gdf91630), since
    # VERSION reads the same at a tag and at every commit past it; a non-git copy
    # prints VERSION only.
    $describe = Get-CoopRepoDescribe
    Write-Host ("coop {0}{1}" -f $script:CoopVersion, $(if ($describe) { " ($describe)" } else { '' }))
    if (Test-Have 'pi') {
      $pv = (& pi --version 2>$null)
      if (-not $pv) { $pv = '?' }
      Write-Host ("pi   {0}" -f $pv)
    } else {
      Write-Host 'pi   (not installed)'
    }
    break
  }
  { $_ -ceq 'help' -or $_ -ceq '--help' -or $_ -ceq '-h' } { Show-Usage; break }
  # A retired command answers with where it went instead of falling through to
  # Pi, which would read the word as a message and open a session (a scripted
  # `coop router-trial` hung on the dev VM's pre-tag check of v0.37.0).
  'router-trial' { Coop-Die 'coop router-trial was removed in v0.37.0 (the Jev classifier trial, master plan J0: no token saving over the rule). coop/auto routes by its rule alone; nothing to run. See CHANGELOG 0.37.0.' }
  default {
    # One bare word a letter or two off a coop command is a typo, not a message:
    # say so instead of opening a session on it (`coop docter`). Everything else
    # (flags, files, a quoted message) goes straight to pi as before.
    $near = ''
    if ($argList.Count -eq 1) { $near = Get-CoopNearCommand $cmd }
    if ($near) { Coop-Die ("unknown command '{0}'. Did you mean: coop {1}   (coop help lists the commands; to send the word to coop as a message: coop -p {0})" -f $cmd, $near) }
    Invoke-LaunchPi -PassArgs $argList
    break
  }
}
