#!/usr/bin/env pwsh
#
# coop update —
# keep the whole Cooptimize stack current:
#   1. Move coop-agent to the newest release tag (--edge: head of main)
#   2. Converge Pi to the release manifest (--edge: upstream latest)
#   3. Converge the Coop tools and the Microsoft Fabric CLI (pipx)
#   4. Converge the Power BI / Fabric authoring tools (npm)
#   5. Sync: the extension fleet at its pins, MCP config, brand assets
#   6. Run doctor
# Every convergence runs the same lib/common.ps1 function `coop install` uses
# (Invoke-Coop*Converge, master plan S2): a component already at its pin is an
# offline no-op.
#
$ErrorActionPreference = 'Continue'

# --- Shared helpers: dot-source lib/common.ps1 ---------------------------------
# Resolves COOP_ROOT/COOP_VERSION and defines the loggers, the progress engine
# (Coop-Prog*/Coop-Emit), Test-Have, Get-CoopPython, Get-CoopFleetPlan, the
# Invoke-Coop*Converge functions, the busy guard (Test-CoopPiConvergeAllowed),
# Coop-Unit, Invoke-CoopScript, etc.
. (Join-Path $PSScriptRoot '../lib/common.ps1')

# --- Parse flags -------------------------------------------------------------
$NO_FABRIC = $false
$CHECK = $false       # --check: dry-run — report current/expected, change nothing
$EDGE = $false        # --edge: head of main + latest upstream instead of the release tag and manifest
function Show-CoopUpdateUsage {
  Coop-Say 'Usage: coop update [--check] [--edge] [--no-fabric] [--yes]'
  Coop-Say '  --check      dry run: report the current and expected versions, change nothing'
  Coop-Say '  --edge       head of main and upstream latest instead of the release tag and manifest (developer clones)'
  Coop-Say '  --no-fabric  skip the Microsoft Fabric CLI (ms-fabric-cli)'
  Coop-Say '  --yes, -y    assume yes for prompts'
}
# Help anywhere on the line prints the usage and stops before anything is
# fetched, installed or written.
foreach ($a in $args) { if ($a -cin @('-h', '--help', '-?')) { Show-CoopUpdateUsage; exit 0 } }
foreach ($a in $args) {
  switch -CaseSensitive ($a) {
    '--no-fabric' { $NO_FABRIC = $true }
    '--yes'       { $env:COOP_ASSUME_YES = '1' }
    '-y'          { $env:COOP_ASSUME_YES = '1' }
    '--check'     { $CHECK = $true }
    '--pi-latest' { Coop-Warn '--pi-latest is deprecated - use --edge (normal update always pins to the release manifest)'; $EDGE = $true }
    '--edge'      { $EDGE = $true }
    # A flag this script does not know stops the update (exit 2): a mistyped
    # --check must never run the real update (a blank argument is no flag).
    default       { if (-not [string]::IsNullOrWhiteSpace($a)) { Coop-Err "update: unknown flag '$a'"; Show-CoopUpdateUsage; exit 2 } }
  }
}

# --- A machine install updates itself (F3) -----------------------------------
# The coop installed once for every account on this machine (the window package
# under %ProgramFiles%\coop) is moved by its "coop update" scheduled task
# (scripts\auto-update.ps1 as SYSTEM), never by hand: `coop update` reports the
# task's state, then brings THIS account's tools to the package's pins (the same
# per-account setup the window's first launch runs; doctor's "coop update" remedy
# for an old or missing tool, B6). --edge is for developer clones.
if (Test-CoopMachineInstall) {
  if ($EDGE) {
    Coop-Err 'coop update --edge is for developer clones: this coop is this machine''s install, which updates itself from the newest release'
    exit 1
  }
  if ($CHECK) {
    $machineState = Get-CoopUpdateState
    Write-Output ('  {0,-32} {1}' -f 'install', "this machine ($(Get-CoopPackageRoot)), version $($script:CoopVersion)")
    if ($machineState) {
      Write-Output ('  {0,-32} {1}' -f 'update task last run', (Format-CoopUpdateTime $machineState.last_run))
      Write-Output ('  {0,-32} {1}' -f 'update task result', [string]$machineState.last_result)
      Write-Output ('  {0,-32} {1}' -f 'installed by the task', [string]$machineState.installed_version)
      if ($machineState.pending_version) { Write-Output ('  {0,-32} {1}' -f 'waiting to install', [string]$machineState.pending_version) }
      if ($machineState.release_url) { Write-Output ('  {0,-32} {1}' -f 'release', [string]$machineState.release_url) }
    } else {
      Write-Output ('  {0,-32} {1}' -f 'update task', "has not run yet (state: $(Get-CoopUpdateStateFile))")
    }
    $newest = Get-CoopNewestReleaseVersion $machineState
    if ($newest) {
      $note = if (Test-CoopVersionNewer $newest ([string]$script:CoopVersion)) { ' (newer: the update task installs it once coop is closed in every account)' } else { '' }
      Write-Output ('  {0,-32} {1}' -f 'newest release', "$newest$note")
    }
    # This account's tools against the package's pins: what coop does by itself
    # (a launch converges them in the background) and what `coop update` does now.
    Write-Output ('  {0,-32} {1}' -f 'this account''s tools', (Get-CoopToolsFollowCheckLine))
    exit 0
  }
  Coop-Info (Get-CoopMachineUpdateSummary)
  # A newer release than this package (2026-11-12: a client VM's coop update
  # said "installed 0.40.1" a day after 0.41.0 shipped, then refreshed 0.40.1's
  # tools, and the user took that for the update): say it is out, why the task
  # has not installed it, and how to get it now. An administrator's coop update
  # starts the task. This account's tools then wait for the new package (its
  # first launch sets them up), so the old package's refresh is skipped.
  $machineState = Get-CoopUpdateState
  $newest = Get-CoopNewestReleaseVersion $machineState
  if (Test-CoopVersionNewer $newest ([string]$script:CoopVersion)) {
    $taskName = 'coop update'
    $info = Get-CoopMachineInstallInfo
    if ($info -and $info.task) { $taskName = [string]$info.task }
    $open = @(Get-CoopInstallProcessNames (Get-CoopPackageRoot))
    $started = $false
    if (Test-CoopProcessElevated) {
      $null = & schtasks.exe /Run /TN $taskName 2>&1
      $started = ($LASTEXITCODE -eq 0)
    }
    foreach ($line in (Get-CoopMachineUpdateNews -Installed ([string]$script:CoopVersion) -Latest $newest -State $machineState -OpenNames $open -TaskName $taskName -Started:$started)) {
      Coop-Warn $line
    }
    exit 0
  }
  # The full setup when this package's pins never reached this account, and
  # (#478) when a tool the marker says was installed is not there as pinned any
  # more: the marker records that a setup finished, not that its tools stayed, and
  # doctor sends a missing or wrong-version tool here. Else the extensions and
  # settings only (suite review pick 3).
  $mutex = Lock-CoopToolsFollow
  if (-not $mutex) { Coop-Info (Get-CoopToolsFollowBusyLine); exit 0 }
  try {
    $pending = Test-CoopBundledToolsPending
    $drifted = @()
    if (-not $pending) { $drifted = @(Get-CoopDriftedPythonTools -NoFabric:$NO_FABRIC) }
    if ($pending -or $drifted.Count -gt 0) {
      if ($pending) {
        Coop-Info "Bringing this account's tools to this package's pins (version $($script:CoopVersion))"
      } else {
        $names = @($drifted | ForEach-Object { "$($_.Name) ($($_.Reason), pin $($_.Pin))" }) -join ', '
        Coop-Info "Bringing this account's tools back to this package's pins: $names (version $($script:CoopVersion))"
      }
      $setupArgs = @('--prereqs', 'auto', '--unattended')
      if ($NO_FABRIC) { $setupArgs += '--no-fabric' }
      # The waiting parent owns the mutex. Only its synchronous install child
      # receives this handoff, and consumes it before it starts any children.
      $env:COOP_TOOLS_INSTALL_MUTEX = Get-CoopToolsFollowMutexName
      try { $accountRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\install.ps1') $setupArgs }
      finally { Remove-Item Env:COOP_TOOLS_INSTALL_MUTEX -ErrorAction SilentlyContinue }
    } else {
      Coop-Info "This package's tool pins are already installed for this account; refreshing extensions and settings (version $($script:CoopVersion))"
      $priorSkipFabricSync = $env:COOP_SKIP_FABRIC_SYNC
      if ($NO_FABRIC) { $env:COOP_SKIP_FABRIC_SYNC = '1' }
      $accountRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\sync.ps1')
      if ($null -eq $priorSkipFabricSync) { Remove-Item Env:COOP_SKIP_FABRIC_SYNC -ErrorAction SilentlyContinue } else { $env:COOP_SKIP_FABRIC_SYNC = $priorSkipFabricSync }
    }
    if ($accountRc -eq 0) { Set-CoopBundledSetupDone }
    else { Coop-Warn "this account's setup did not finish (the lines above say which tool); run: coop doctor" }
  } catch {
    Coop-Err "this account's setup did not finish; run: coop doctor"
    exit 1
  } finally { Unlock-CoopToolsFollow $mutex }
  exit $accountRc
}

# What update converges: the release manifest through Get-CoopFleetPlan (the
# same plan install, sync and uninstall read). Fabric CLI is included unless
# --no-fabric (matching `coop install --no-fabric`), so a fabric-less machine
# doesn't report a perpetual failed item on every update. --edge drops the Pi and
# tool pins; the extensions stay pinned (the sync child converges them).
$PLAN = Get-CoopFleetPlan -Edge:$EDGE -NoFabric:$NO_FABRIC

# Update coop's ISOLATED Pi agent dir (not the user's personal pi).
$env:PI_CODING_AGENT_DIR = Get-CoopPiAgentDir

# --- Fleet mode --------------------------------------------------------------
# Exactly two modes: NORMAL moves coop-agent to the newest release tag (never
# backwards) and pins Pi + every extension/tool to that release's manifest (no
# registry queries, no prompts); --edge takes head of main and latest upstream.
# The old tested-version gates (--pi-latest / "Jump to the untested ...?" prompts)
# are gone: they queried latest versions merely to ask about them, and normal
# update resolved back to manifest pins anyway.

# Per-item units: the convergence functions in lib/common.ps1, run through
# $script:CoopConvergeUnit (a background job whose fresh runspace dot-sources the
# library; every input is an argument). Same contract as install, so the bar
# animates identically and both commands converge the same way.

# --- coop update --check (dry-run: report versions, change NOTHING) ----------
if ($CHECK) {
  Coop-Head 'coop update --check (dry-run — nothing is installed)'
  # Step 1's move first (#107), after the same fetch step 1 makes: a release
  # tagged since the last fetch is not on the machine yet, and reading local tags
  # alone called it "no newer release" until something else fetched. Fetching
  # updates no file in the checkout, so --check still changes nothing.
  $null = Invoke-CoopRepoFetchOrigin
  $repoCheck = Get-CoopRepoCheckLine
  Write-Output ('  {0,-32} {1}' -f 'repo (coop-agent)', $repoCheck.Line)
  if ($repoCheck.Hint) { Write-Output ('  {0,-32} {1}' -f '', $repoCheck.Hint) }
  # When the repo row forecasts a move, the real update converges the tools to
  # THAT release's pins (it re-reads the plan after step 1, #280), so the expected
  # column must come from that release's manifest, read from the tag without moving
  # anything; otherwise every tool shows "matched" against the checkout the update is
  # about to leave (#618). When the manifest at the tag cannot be read, the table
  # says it shows the current pins instead of passing them off as the target's.
  $checkPlan = $PLAN
  if ($EDGE) {
    # --edge moves to the head of main and takes upstream latest, not a release's
    # pins: say so instead of passing a release's pins off as the target.
    Write-Output ('  {0,-32} {1}' -f 'expected pins', "this checkout (v$($script:CoopVersion)) for comparison only: --edge follows the head of main and the newest upstream versions, not a release, so it may install newer versions than shown")
  } elseif ($repoCheck.Target) {
    $targetPlan = Get-CoopFleetPlanAtRelease -Tag $repoCheck.Target -Edge:$EDGE -NoFabric:$NO_FABRIC
    if ($null -ne $targetPlan) {
      $checkPlan = $targetPlan
      Write-Output ('  {0,-32} {1}' -f 'expected pins', "release $($repoCheck.Target) (the release this update would move to)")
    } else {
      Write-Output ('  {0,-32} {1}' -f 'expected pins', "this checkout (v$($script:CoopVersion)); the manifest of release $($repoCheck.Target) could not be read, so the update may change more than shown")
    }
  }
  $piCur = if (Test-Have 'pi') { $v = Get-CoopPiVersion; if ($v) { $v } else { '?' } } else { 'not installed' }
  $piExp = $checkPlan.PiPin; if (-not $piExp) { $piExp = '?' }
  # The version-table rows go to STDOUT (Write-Output), so
  # `coop update --check > versions.txt` captures the table; status lines are stderr.
  Write-Output ('  {0,-32} current {1,-13} expected {2,-13} status {3}' -f "pi ($($checkPlan.PiPackage))", $piCur, $piExp, (Coop-ManifestStatus -Installed $piCur -Expected $piExp))
  # The same probes the convergence units use (Get-CoopPipxToolVersion from one
  # `pipx list`, Get-CoopNpmToolVersion from `npm ls -g`).
  $pipxList = if (Test-CoopPipxAvailable) { Get-CoopPipxOutput @('list') } else { '' }
  $checkTools = @($checkPlan.PythonTools); if ($checkPlan.Fabric) { $checkTools += $checkPlan.Fabric }
  foreach ($tool in $checkTools) {
    $tv = $tool.Pin; if (-not $tv) { $tv = '?' }
    $cur = Get-CoopPipxToolVersion -Package $tool.Name -ListText $pipxList
    if (-not $cur) { $cur = 'not installed' }
    Write-Output ('  {0,-32} current {1,-13} expected {2,-13} status {3}' -f $tool.Name, $cur, $tv, (Coop-ManifestStatus -Installed $cur -Expected $tv))
  }
  foreach ($tool in $checkPlan.NpmTools) {
    $tv = $tool.Pin; if (-not $tv) { $tv = '?' }
    $cur = Get-CoopNpmToolVersion $tool.Name
    if (-not $cur) { $cur = 'not installed' }
    Write-Output ('  {0,-32} current {1,-13} expected {2,-13} status {3}' -f $tool.Name, $cur, $tv, (Coop-ManifestStatus -Installed $cur -Expected $tv))
  }
  exit 0
}

Coop-Head "coop update (v$($script:CoopVersion))"

# --- 1. Update coop-agent itself ---------------------------------------------
Coop-Head '1/6  coop-agent repository'
if ((Test-CoopGitCheckout $script:CoopRoot) -and (Test-Have 'git')) {
  & git -C $script:CoopRoot remote get-url origin > $null 2>&1
  if ($LASTEXITCODE -eq 0) {
    # Fast-forward to the newest release tag, never backwards (--edge: head of
    # main). Only uncommitted changes to TRACKED files skip the move; untracked
    # files (stray skills, downloaded drop-ins) never block it, and git refuses on
    # its own a fast-forward that would overwrite one (ignored files excepted, see
    # RELEASE.md). A branch that does not track origin/main is a hold, left alone.
    Invoke-CoopRepoFollowRelease $EDGE
  } else {
    # Renamed or removed origin: warn with the fix (Get-CoopRepoStranded names it).
    if (-not (Write-CoopRepoStranded)) { Coop-Warn "no 'origin' remote configured — skipping repo update" }
  }
} elseif (Test-CoopBundledRuntime) {
  # The window package's snapshot (D1d): coop-agent, Node and Pi move together
  # with the package version; the tools below still converge.
  Coop-Info "this coop is the coop window package v$($script:CoopVersion): a newer installer from https://github.com/kabukisensei/coop-agent/releases/latest updates coop-agent, Node and Pi together"
} else {
  # A zip/shared-drive copy: Pi + pipx tools above still update, but the repo layer
  # (skills/prompts/guardrails/themes/scripts) is frozen forever — say so loudly.
  Coop-Warn "this coop-agent is not a git checkout — skills/prompts/guardrails will NEVER update — fix: git clone the repo, then run .\bin\coop.cmd install from the clone (your ~/.coop settings carry over)"
}

# The checkout may have just moved to a newer release: re-read the fleet plan from
# the manifest it now carries, so Pi, the pipx tools and the npm tools converge to
# THAT release's pins in this same run (a plan read before the move left them one
# release behind until the next update; #280). Only the manifest is re-read; the
# updater code running here stays the loaded version (RELEASE.md's second-update
# note covers releases that change the updater itself).
$PLAN = Get-CoopFleetPlan -Edge:$EDGE -NoFabric:$NO_FABRIC

# Busy guard (shared with install): clear any leftover staging dir from a prior
# interrupted update, and refuse the in-place Pi convergence while a coop/pi
# session has the agent files open (Windows locks open files). This decides
# whether the Pi item runs, so it must happen BEFORE we size the bar.
$script:UpdateFailures = 0
$RunPiUpdate = Test-CoopPiConvergeAllowed 'coop update'
if (-not $RunPiUpdate) { $script:UpdateFailures++ }

# Overall-bar denominator: the update ITEMS we attempt (Pi unless skipped + each
# pipx tool + the Fabric CLI + Power BI/Fabric authoring npm tools). Steps 1/5/6
# (repo move / sync / doctor) sit outside the bar, exactly as the install bar
# covers only its install items.
$TOTAL = @($PLAN.PythonTools).Count + 1
if ($PLAN.Fabric) { $TOTAL += 1 }
if ($RunPiUpdate) { $TOTAL += 1 }

# Pin the overall bar to the bottom for the update phase (steps 2–4); restore the
# cursor even on Ctrl-C / errors via finally.
try {
  Coop-ProgBegin $TOTAL

  # --- 2. Converge Pi --------------------------------------------------------
  # Probe, skip at the pin, else `npm install -g <spec>` (--edge: the unpinned
  # package). The extensions converge in the sync child (step 5), always pinned.
  Coop-Head "2/6  Pi ($($PLAN.PiPackage))"
  if ($RunPiUpdate) {
    Coop-Unit "pi ($($PLAN.PiPackage))" $script:CoopConvergeUnit @($script:CoopCommonPath, 'Invoke-CoopPiConverge', @{ Package = $PLAN.PiPackage; Pin = $PLAN.PiPin; Edge = $EDGE; Force = $false })
    if (-not $script:CoopUnitLastOk) { $script:UpdateFailures++ }
  }

  # --- 3. Converge the pipx tools --------------------------------------------
  Coop-Head '3/6  Coop tools + Fabric CLI (pipx)'
  foreach ($tool in $PLAN.PythonTools) {
    Coop-Unit $tool.Name $script:CoopConvergeUnit @($script:CoopCommonPath, 'Invoke-CoopPipxConverge', @{ Package = $tool.Name; Pin = $tool.Pin; Edge = $EDGE; Force = $false })
    if (-not $script:CoopUnitLastOk) { $script:UpdateFailures++ }
  }
  if ($PLAN.Fabric) {
    $fabricPython = Get-CoopFabricBootstrapPython
    $fabricFetchPython = ''
    if (-not $fabricPython) {
      # Ladder: the Python launcher/install manager first (`py install` covers both
      # the classic py.exe and the newer Python install manager), then winget.
      # Machines with only Python 3.14 (e.g. pymanager's pythoncore-3.14) get a
      # compatible side-by-side interpreter instead of an unrepairable warning.
      $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
      if ($pyLauncher) {
        Coop-Info 'Microsoft Fabric CLI needs Python 3.10–3.13; installing Python 3.12…'
        & $pyLauncher.Source install 3.12 *> $null
        $fabricPython = Get-CoopFabricBootstrapPython
      }
      if (-not $fabricPython -and (Get-Command winget -ErrorAction SilentlyContinue)) {
        Coop-Info 'Microsoft Fabric CLI needs Python 3.10–3.13; installing Python 3.12 via winget…'
        & winget install --id Python.Python.3.12 -e --source winget --accept-source-agreements --accept-package-agreements --silent --disable-interactivity *> $null
        foreach ($d in @(
          (Join-Path $env:ProgramFiles 'Python312'),
          (Join-Path $env:ProgramFiles 'Python312\Scripts'),
          (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312'),
          (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\Scripts')
        )) {
          if ((Test-Path -LiteralPath $d) -and (($env:PATH -split ';') -notcontains $d)) { $env:PATH = "$d;$env:PATH" }
        }
        $fabricPython = Get-CoopFabricBootstrapPython
      }
    }
    if (-not $fabricPython) {
      # pipx's standalone 3.12 (Get-CoopFabricPipxPlan, shared with install and
      # doctor --fix) when no local 3.10-3.13 could be found or installed above.
      $fabricPlan = Get-CoopFabricPipxPlan
      if ($fabricPlan -and $fabricPlan.FetchFlag) {
        $fabricPython = $fabricPlan.Python
        $fabricFetchPython = $fabricPlan.FetchFlag
        Coop-Info "Microsoft Fabric CLI will use pipx's standalone Python 3.12"
      }
    }
    Coop-Unit $PLAN.Fabric.Name $script:CoopConvergeUnit @($script:CoopCommonPath, 'Invoke-CoopFabricCliConverge', @{ Package = $PLAN.Fabric.Name; Pin = $PLAN.Fabric.Pin; Edge = $EDGE; Force = $false; Python = [string]$fabricPython; FetchPython = [string]$fabricFetchPython; Command = 'coop update' })
    if (-not $script:CoopUnitLastOk) { $script:UpdateFailures++ }
  }

  # --- 4. Converge the Microsoft Fabric / Power BI authoring tools (npm) -----
  Coop-Head '4/6  Fabric / Power BI authoring tools'
  Coop-Unit 'Power BI/Fabric authoring tools' $script:CoopConvergeUnit @($script:CoopCommonPath, 'Invoke-CoopNpmToolsConverge', @{ Names = [string[]]@($PLAN.NpmTools | ForEach-Object { $_.Name }); Pins = [string[]]@($PLAN.NpmTools | ForEach-Object { $_.Pin }); Edge = $EDGE; Force = $false })
  if (-not $script:CoopUnitLastOk) { $script:UpdateFailures++ }
}
finally {
  Coop-ProgEnd
}

# Exact runtime libraries are part of Fabric convergence, not standalone tools.
if ($PLAN.Fabric -and (Get-CoopPipxToolVersion $PLAN.Fabric.Name)) {
  if (Sync-CoopFabricPythonPackages $EDGE) { Coop-Ok 'Fabric Python runtime converged (fabric-cicd + pinned pyodbc)' }
  else { Coop-Warn 'failed to converge the Fabric Python runtime'; $script:UpdateFailures++ }
  if (-not (Ensure-CoopFabricOdbcDriver $true)) { Coop-Warn 'Fabric SQL fallback is not ready'; $script:UpdateFailures++ }
}

# --- 5. Sync: the extension fleet at its pins, MCP config, brand assets -------
# The sync child is the ONE extension convergence path (Sync-CoopExtensionFleet):
# update itself never runs `pi install` or `pi update`.
Coop-Head '5/6  Sync extensions and brand assets'
$priorSkipFabricSync = $env:COOP_SKIP_FABRIC_SYNC
$env:COOP_SKIP_FABRIC_SYNC = '1' # Fabric was converged (or explicitly skipped) above.
$syncRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\sync.ps1')
if ($null -eq $priorSkipFabricSync) { Remove-Item Env:COOP_SKIP_FABRIC_SYNC -ErrorAction SilentlyContinue } else { $env:COOP_SKIP_FABRIC_SYNC = $priorSkipFabricSync }
if ($syncRc -ne 0) { Coop-Warn 'sync reported issues'; $script:UpdateFailures++ }
# Repair the double-click launcher where one exists: older installs have a "coop"
# shortcut for the retired browser chat (S5) and a separate "coop (terminal)".
try { if (Set-CoopDesktopShortcuts -OnlyIfPresent) { Coop-Ok 'refreshed the "coop" double-click launcher' } } catch { }

# --- 6. Doctor ---------------------------------------------------------------
# Propagate doctor's verdict as the update's exit code.
Coop-Head '6/6  Doctor'
$doctorRc = Invoke-CoopScript (Join-Path $script:CoopRoot 'scripts\doctor.ps1')
if ($doctorRc -ne 0 -or $script:UpdateFailures -gt 0) {
  if ($script:UpdateFailures -gt 0) { Coop-Warn "update finished with $($script:UpdateFailures) failed convergence step(s) — see warnings above" }
  exit 1
}
exit 0
