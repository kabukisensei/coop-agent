#!/usr/bin/env pwsh
#
# coop uninstall — clean
# teardown of coop's footprint on this machine (VM churn, offboarding). Inverse
# of scripts/install.ps1.
#
# Removes (default): the PATH launcher %LOCALAPPDATA%\coop\bin\coop.cmd + that
# dir's entry on the persistent USER PATH (registry, ExpandString-safe, with the
# WM_SETTINGCHANGE broadcast), the Start Menu + Desktop shortcuts, coop's
# isolated Pi agent dir (~/.coop/agent), the coop window's runtime and settings
# (~/.coop/desktop), and the tool layer: the npm-global Pi
# agent plus the pipx venvs (coop-data-doc / ms-fabric-cli, plus the retired
# coop-sql-review / coop-dax-review venvs when an older coop left them behind).
#
# NEVER touches: this repo clone, any work repo's .coop\project.yml, the rest of
# ~/.coop (private config dirs live there), or your personal ~/.pi/agent (and
# its login — coop only ever linked/copied it in).
#
#   Flags:
#     --keep-tools   Keep pi + the pipx tools installed (fast re-install later;
#                    right for shared machines) — remove only coop's own footprint
#     --yes, -y      Assume yes for the confirmation
#     --help, -h, -? Print the usage and exit 0; a flag this script does not know
#                    prints it and exits 2. Neither removes anything.
#
#   Exit: 0 when everything selected is gone (removed now, or already absent);
#   1 when a step left something behind (every step still runs, and the summary
#   names each leftover) or the confirmation was declined; 2 for an unknown flag.
#
$ErrorActionPreference = 'Continue'

# --- Shared helpers: dot-source lib/common.ps1 ---------------------------------
. (Join-Path $PSScriptRoot '../lib/common.ps1')

$KEEP_TOOLS = $false
function Show-CoopUninstallUsage {
  Coop-Say 'Usage: coop uninstall [--keep-tools] [--yes]'
  Coop-Say "  --keep-tools  keep pi + the pipx tools (remove only coop's own footprint)"
  Coop-Say '  --yes, -y     assume yes for the confirmation'
}
# Help anywhere on the line prints the usage and stops before anything is removed.
foreach ($a in $args) { if ($a -cin @('-h', '--help', '-?')) { Show-CoopUninstallUsage; exit 0 } }
foreach ($a in $args) {
  switch -CaseSensitive ($a) {
    '--keep-tools' { $KEEP_TOOLS = $true }
    '--yes'        { $env:COOP_ASSUME_YES = '1' }
    '-y'           { $env:COOP_ASSUME_YES = '1' }
    # A flag this script does not know stops the uninstall (exit 2): a mistyped
    # --keep-tools must never remove the tools (a blank argument is no flag).
    default { if (-not [string]::IsNullOrWhiteSpace($a)) { Coop-Err "uninstall: unknown flag '$a'"; Show-CoopUninstallUsage; exit 2 } }
  }
}

# The tool layer to remove comes from the same manifest-driven plan install
# reads (Get-CoopFleetPlan): Pi, the pipx tools + Fabric CLI, the npm tools.
$PLAN = Get-CoopFleetPlan
$PI_NPM_PACKAGE = $PLAN.PiPackage
$PY_TOOLS = @($PLAN.PythonTools | ForEach-Object { $_.Name })
if ($PLAN.Fabric) { $PY_TOOLS += $PLAN.Fabric.Name }

Coop-Head "coop uninstall (v$($script:CoopVersion))"
$scope = "the coop launcher + user-PATH entry + Start Menu/Desktop shortcuts + coop's isolated agent dir ($(Get-CoopPiAgentDir))"
if (-not $KEEP_TOOLS) { $scope += ' + Pi (npm global) + the pipx tools (coop-*, ms-fabric-cli)' }
Coop-Info "will remove: $scope"
Coop-Info "never touched: this repo clone, work repos' .coop\project.yml, the rest of ~/.coop, your personal ~/.pi/agent"
if (-not (Coop-Confirm 'Remove coop from this machine?')) {
  Coop-Info 'uninstall cancelled — nothing changed.'
  exit 1
}

# Every step below runs (best effort): one that leaves something behind is named
# here, and the summary at the end then says "incomplete" and exits 1 (#652). A
# component that is already absent, or a tool kept by --keep-tools, is not one.
$FAILED = @()

# --- 1. PATH launcher + persistent user-PATH entry (inverse of install.ps1) ----
$LOCALBIN = Join-Path $env:LOCALAPPDATA 'coop\bin'
$launcher = Join-Path $LOCALBIN 'coop.cmd'
if (Test-Path -LiteralPath $launcher -PathType Leaf) {
  # NB: if THIS run was started via that launcher, cmd.exe may print a harmless
  # "The batch file cannot be found." once when the call returns — teardown is done.
  Remove-Item -LiteralPath $launcher -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $launcher)) { Coop-Ok "removed $launcher" } else { Coop-Warn "could not remove $launcher"; $FAILED += "the launcher $launcher" }
} else {
  Coop-Info "no launcher at $launcher (already gone)"
}
# Remove the now-empty %LOCALAPPDATA%\coop\bin (and \coop, if nothing else lives there).
foreach ($d in @($LOCALBIN, (Split-Path -Parent $LOCALBIN))) {
  if ((Test-Path -LiteralPath $d) -and -not (Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue)) {
    Remove-Item -LiteralPath $d -Force -ErrorAction SilentlyContinue
  }
}
# Persistent user PATH: read/write the RAW value via the registry as ExpandString
# (mirror of install.ps1 — [Environment]::SetEnvironmentVariable would expand and
# freeze %VAR% tokens), then broadcast WM_SETTINGCHANGE via a throwaway var so
# open shells/Explorer refresh their environment. An isolated install (redirected
# profile) never wrote there, so it is left alone (mirror of install.ps1).
try {
  $envKey = if (Test-CoopProfileRedirected) {
    Coop-Info "isolated profile ($(Get-CoopProfileInUse)): leaving your user PATH alone"
    $null
  } else {
    [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  }
  if ($envKey) {
    $userPath = [string]$envKey.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $newUserPath = (@($userPath -split ';' | Where-Object { $_ -and $_ -ne $LOCALBIN })) -join ';'
    if ($newUserPath -ne $userPath) {
      $envKey.SetValue('Path', $newUserPath, [Microsoft.Win32.RegistryValueKind]::ExpandString)
      [Environment]::SetEnvironmentVariable('COOP_PATH_SYNC', '1', 'User')
      [Environment]::SetEnvironmentVariable('COOP_PATH_SYNC', $null, 'User')
      Coop-Ok "removed $LOCALBIN from your user PATH"
    } else {
      Coop-Info 'user PATH has no coop entry (already clean)'
    }
    $envKey.Close()
  }
} catch {
  Coop-Warn "couldn't update the user PATH automatically — remove $LOCALBIN by hand (System Properties > Environment Variables)."
  $FAILED += "the user PATH entry $LOCALBIN"
}
$env:PATH = (($env:PATH -split ';') | Where-Object { $_ -ne $LOCALBIN }) -join ';'

# --- 2. Start Menu + Desktop shortcuts (inverse of install.ps1) ----------------
# Same folders install wrote to: the shell folders, or the sandbox profile's own
# Desktop / Start Menu for an isolated install (Get-CoopShortcutDirs).
$removedLnk = @()
$leftLnk = 0
foreach ($name in @('coop.lnk', 'coop (window).lnk', 'coop (terminal).lnk')) {
  foreach ($dir in (Get-CoopShortcutDirs)) {
    if (-not $dir) { continue }   # special folder can be empty off-Windows
    $lnk = Join-Path $dir $name
    if (Test-Path -LiteralPath $lnk) {
      Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
      if (-not (Test-Path -LiteralPath $lnk)) { $removedLnk += $lnk }
      else { Coop-Warn "could not remove $lnk"; $FAILED += "the shortcut $lnk"; $leftLnk++ }
    }
  }
}
if ($removedLnk.Count -gt 0) { Coop-Ok "removed $($removedLnk.Count) shortcut(s) (Start Menu / Desktop)" }
elseif ($leftLnk -eq 0) { Coop-Info 'no coop shortcuts found (already gone)' }
# `coop startup on`'s sign-in entry, when this account has one.
if ($env:OS -eq 'Windows_NT' -and (Get-CoopStartupEntry)) {
  try {
    Remove-ItemProperty -LiteralPath $script:CoopStartupRunKey -Name $script:CoopStartupValueName -ErrorAction Stop
    Coop-Ok 'removed the open-at-sign-in entry (coop startup)'
  } catch {
    Coop-Warn "could not remove the open-at-sign-in entry: $($_.Exception.Message)" 'run: coop startup off'
    $FAILED += 'the open-at-sign-in entry (coop startup)'
  }
}

# --- 3. The isolated Pi agent dir ----------------------------------------------
# ONLY the agent dir — the rest of ~/.coop can hold private, non-coop-agent config.
$agentDir = Get-CoopPiAgentDir
if (-not $agentDir -or $agentDir -eq $HOME -or $agentDir -eq (Get-CoopProfileDir) -or $agentDir -eq (Join-Path $HOME '.coop')) {
  Coop-Warn "suspicious agent dir '$agentDir' — not removing"
  $FAILED += "the agent dir $agentDir (not removed: not a folder coop may delete)"
} elseif (Test-Path -LiteralPath $agentDir) {
  Remove-Item -LiteralPath $agentDir -Recurse -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $agentDir)) { Coop-Ok "removed $agentDir (extensions, settings, MCP config, session state)" }
  else { Coop-Warn "could not fully remove $agentDir — close any running coop/pi session and re-run"; $FAILED += "the agent dir $agentDir" }
} else {
  Coop-Info "no agent dir at $agentDir (already gone)"
}

# --- 3b. The coop window's runtime and data (<profile dir>\desktop) -------------
$desktopDir = Get-CoopDesktopDir
if (Test-Path -LiteralPath $desktopDir) {
  Remove-Item -LiteralPath $desktopDir -Recurse -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $desktopDir)) { Coop-Ok "removed $desktopDir (the coop window's runtime and settings)" }
  else { Coop-Warn "could not fully remove $desktopDir — close every coop window and re-run"; $FAILED += "the coop window's folder $desktopDir" }
}

# --- 4. The tool layer (skipped with --keep-tools) -------------------------------
if ($KEEP_TOOLS) {
  Coop-Info 'kept pi + the pipx tools (--keep-tools)'
} else {
  # The window package's Pi and npm tools live inside the package (D1d);
  # Add or remove programs removes them with it, never npm here.
  $globals = if ((Test-Have 'npm') -and -not (Test-CoopBundledRuntime)) { (& npm ls -g --depth=0 2>$null | Out-String) } else { '' }
  if (Test-CoopBundledRuntime) { Coop-Info 'pi and the Power BI tools are part of the coop window package: remove it from Add or remove programs' }
  if ($globals -match [regex]::Escape($PI_NPM_PACKAGE)) {
    & npm uninstall -g $PI_NPM_PACKAGE *> $null
    if ($LASTEXITCODE -eq 0) { Coop-Ok "removed pi ($PI_NPM_PACKAGE)" }
    else { Coop-Warn "could not npm-uninstall pi — remove by hand: npm uninstall -g $PI_NPM_PACKAGE"; $FAILED += "pi ($PI_NPM_PACKAGE, npm)" }
  } elseif (-not (Test-CoopBundledRuntime)) {
    Coop-Info 'pi not installed via npm globally (nothing to remove)'
  }
  if (Test-CoopPipxAvailable) {
    # The same pipx probe install/update/doctor use (PATH, COOP_PIPX_BIN, or
    # `python -m pipx`), so a pipx that only answers through Python still cleans up.
    $pipxList = Get-CoopPipxOutput @('list')
    foreach ($pkg in $PY_TOOLS) {
      if ($pipxList -match ("package " + [regex]::Escape($pkg) + " ")) {
        $rc = Invoke-CoopPipx @('uninstall', $pkg)
        if ($rc -eq 0) { Coop-Ok "removed $pkg (pipx)" }
        else { Coop-Warn "could not pipx-uninstall $pkg — remove by hand: pipx uninstall $pkg"; $FAILED += "$pkg (pipx)" }
      }
    }
  } else {
    Coop-Info 'pipx not found — no pipx tools to remove'
  }
  # Power BI / Fabric authoring npm tools that install.ps1 adds globally.
  foreach ($pkg in @($PLAN.NpmTools | ForEach-Object { $_.Name })) {
    if ($globals -match [regex]::Escape($pkg)) {
      & npm uninstall -g $pkg *> $null
      if ($LASTEXITCODE -eq 0) { Coop-Ok "removed $pkg (npm)" }
      else { Coop-Warn "could not npm-uninstall $pkg — remove by hand: npm uninstall -g $pkg"; $FAILED += "$pkg (npm)" }
    }
  }
}

[Console]::Error.WriteLine('')
if ($FAILED.Count -gt 0) {
  Coop-Err "uninstall incomplete: $($FAILED.Count) item(s) could not be removed:"
  foreach ($item in $FAILED) { Coop-Say "    - $item" }
  Coop-Info 'see the warnings above for each, then re-run:  coop uninstall'
  exit 1
}
Coop-Ok 'uninstall complete.'
Coop-Info 're-install any time from a coop-agent clone:  .\bin\coop.cmd install'
exit 0
