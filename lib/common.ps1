#!/usr/bin/env pwsh
#
# coop-agent shared PowerShell library — coop's one helper library (master plan S1).
# Dot-sourced by bin/coop.ps1 and scripts/*.ps1:
#
#   . (Join-Path $PSScriptRoot '../lib/common.ps1')   # from scripts/ or bin/
#
# Defines helpers only; never calls `exit` except via Coop-Die. Dot-sourcing runs
# this file in the CALLER's script scope, so every $script:* variable and function
# here lands in (and binds to) the calling script. scripts/check-bom.ps1 gates this
# file's UTF-8 BOM (Windows PowerShell 5.1 reads a BOM-less file as ANSI).

# --- Resolve COOP_ROOT (the directory that contains bin/, lib/, scripts/) -----
# $PSScriptRoot inside a dot-sourced file is THIS file's directory (lib/), so the
# repo root is one level up.
$script:CoopRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$env:COOP_ROOT = $script:CoopRoot

$script:CoopVersion = '0.0.0'
$coopVerFile = Join-Path $script:CoopRoot 'VERSION'
if (Test-Path -LiteralPath $coopVerFile -PathType Leaf) {
  $coopVerRaw = (Get-Content -LiteralPath $coopVerFile -Raw -ErrorAction SilentlyContinue)
  if ($coopVerRaw) { $script:CoopVersion = $coopVerRaw.Trim() }
}
$env:COOP_VERSION = $script:CoopVersion

# Release manifest: single source of truth for exact versions installed together.
$script:CoopReleaseManifest = if ($env:COOP_RELEASE_MANIFEST) { $env:COOP_RELEASE_MANIFEST } else { Join-Path $script:CoopRoot 'config\release-manifest.json' }
$env:COOP_RELEASE_MANIFEST = $script:CoopReleaseManifest

# --- The coop window package's bundled runtime (master plan D1d) --------------
# The installed window package carries a snapshot of this repository under
# <app>\resources\coop and, beside it, <app>\resources\runtime: the pinned Node
# (runtime\node), an npm global prefix holding the pinned Pi and the Power BI
# tools (runtime\npm) and the extension tree installed from the shipped lock
# (runtime\extensions), named by runtime\coop-runtime.json. When this library
# runs from such a snapshot, that Node and that prefix come first on PATH and
# npm's global prefix is the bundled one, so `node`, `npm`, `pi` and every helper
# below resolve to the package's own copies and nothing is downloaded for them.
# D1k adds the rest of a teammate's tools: MinGit (runtime\git\cmd), the NuGet
# Python with pipx (runtime\python, runtime\python\Scripts\pipx.cmd), the Azure
# CLI zip (runtime\az\bin) also first on PATH, the wheel folder every pipx install
# reads offline (COOP_BUNDLED_WHEELS, Use-CoopBundledWheels), and the ODBC Driver
# 18 MSI with the VC++ runtime (Install-CoopBundledOdbc). Each is optional in the
# marker, so a D1d package without them still loads.
# Detected by location (the runtime folder beside the checkout);
# COOP_BUNDLED_RUNTIME names another folder for the tests.
$script:CoopBundledRuntime = ''
$script:CoopBundledRuntimeInfo = $null
$script:CoopBundledOdbc = $null
$script:CoopWindowExe = ''
function Initialize-CoopBundledRuntime {
  $dir = if ($env:COOP_BUNDLED_RUNTIME) { $env:COOP_BUNDLED_RUNTIME } else { Join-Path (Split-Path -Parent $script:CoopRoot) 'runtime' }
  $marker = Join-Path $dir 'coop-runtime.json'
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return }
  $info = $null
  try { $info = Get-Content -LiteralPath $marker -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop } catch { return }
  if (-not $info -or $info.schema -ne 1 -or -not $info.node -or -not $info.npm) { return }
  $nodeDir = Join-Path $dir ([string]$info.node.dir)
  $prefix = Join-Path $dir ([string]$info.npm.prefix)
  if (-not (Test-Path -LiteralPath $nodeDir -PathType Container) -or -not (Test-Path -LiteralPath $prefix -PathType Container)) { return }
  $script:CoopBundledRuntime = $dir
  $script:CoopBundledRuntimeInfo = $info
  $sep = [System.IO.Path]::PathSeparator
  $first = @()
  if ($info.git -and $info.git.dir) { $first += (Join-Path (Join-Path $dir ([string]$info.git.dir)) 'cmd') }
  if ($info.python -and $info.python.dir) {
    $pyDir = Join-Path $dir ([string]$info.python.dir)
    $first += @($pyDir, (Join-Path $pyDir 'Scripts'))
    if ($info.python.wheels) {
      $wheels = Join-Path $dir ([string]$info.python.wheels)
      if (Test-Path -LiteralPath $wheels -PathType Container) { $env:COOP_BUNDLED_WHEELS = $wheels }
    }
  }
  if ($info.azureCli -and $info.azureCli.dir) { $first += (Join-Path (Join-Path $dir ([string]$info.azureCli.dir)) 'bin') }
  if ($info.odbc -and $info.odbc.dir) {
    $msi = Join-Path (Join-Path $dir ([string]$info.odbc.dir)) ([string]$info.odbc.msi)
    $vc = Join-Path (Join-Path $dir ([string]$info.odbc.dir)) ([string]$info.odbc.vcRedist)
    if ((Test-Path -LiteralPath $msi -PathType Leaf) -and (Test-Path -LiteralPath $vc -PathType Leaf)) {
      $script:CoopBundledOdbc = [pscustomobject]@{ Version = [string]$info.odbc.version; Msi = $msi; VcRedist = $vc }
    }
  }
  # Prepended in reverse, so PATH reads prefix, node, git, python, az, then the rest.
  $all = @($prefix, $nodeDir) + @($first | Where-Object { Test-Path -LiteralPath $_ -PathType Container })
  [array]::Reverse($all)
  foreach ($d in $all) {
    if (($env:PATH -split $sep) -notcontains $d) { $env:PATH = "$d$sep$env:PATH" }
  }
  $env:npm_config_prefix = $prefix
  # The package's own window: coop.exe two levels above the snapshot
  # (<app>\resources\coop), which `coop desktop` opens instead of a runtime tree.
  $exe = Join-Path (Split-Path -Parent (Split-Path -Parent $script:CoopRoot)) 'coop.exe'
  if (Test-Path -LiteralPath $exe -PathType Leaf) { $script:CoopWindowExe = $exe }
}
Initialize-CoopBundledRuntime
function Test-CoopBundledRuntime { return [bool]$script:CoopBundledRuntime }
# Is <Path> inside the bundled runtime? (A prerequisite row says "bundled with the
# coop window" only for the package's own copy, not a machine install on PATH.)
function Test-CoopBundledPath([string]$Path) {
  if (-not $script:CoopBundledRuntime -or -not $Path) { return $false }
  return (Test-CoopPathInside -Path $Path -Root $script:CoopBundledRuntime)
}
# The bundled Python (D1k), or '' outside the package.
function Get-CoopBundledPython {
  $info = $script:CoopBundledRuntimeInfo
  if (-not $script:CoopBundledRuntime -or -not $info -or -not $info.python -or -not $info.python.dir) { return '' }
  $exe = Join-Path (Join-Path $script:CoopBundledRuntime ([string]$info.python.dir)) 'python.exe'
  if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
  return ''
}
# pipx and pip read the package's wheel folder instead of the internet (D1k):
# PIP_NO_INDEX and PIP_FIND_LINKS for one pipx call that installs or injects
# exact pins (`name==version`), so the first launch works offline. Anything else
# (an --edge install of the latest, `pipx upgrade`, COOP_PIP_ONLINE=1) keeps the
# index. Returns the previous values for Restore-CoopBundledWheels, or $null when
# nothing changed. The variables are set only around coop's own pipx calls, never
# for the session, so a pip the user runs inside coop still reaches PyPI.
# The wheel folder as pip must receive it: pip splits PIP_FIND_LINKS on
# whitespace, so a folder under "C:\Program Files" (the machine install, F3)
# arrived as two ignored locations and every pipx install failed with "No
# matching distribution" (the dev VM, 2026-10-20, a standard user's first
# launch). A file: URL carries the space as %20.
function Get-CoopPipFindLink([string]$Dir) {
  try { return (New-Object System.Uri ([System.IO.Path]::GetFullPath($Dir))).AbsoluteUri } catch { return $Dir }
}
function Use-CoopBundledWheels([string[]]$PipxArgs) {
  $wheels = [string]$env:COOP_BUNDLED_WHEELS
  if (-not $wheels -or $env:COOP_PIP_ONLINE -eq '1' -or -not (Test-Path -LiteralPath $wheels -PathType Container)) { return $null }
  $a = @($PipxArgs)
  if ($a.Count -lt 2 -or @('install', 'inject') -notcontains $a[0]) { return $null }
  # Options that take the next word as their value: that word is never a
  # package. `--suffix _coopnext` (the #441 interpreter-move probe) read as a
  # spec sent sqlsc's probe to PyPI, where sqlsc is not published, so the first
  # launch never finished (the dev VM, 2026-10-29). `--opt=value` is one word.
  $valued = @('--python', '--suffix', '--pip-args', '--index-url', '-i', '--preinstall', '--backend')
  $positional = @()
  for ($i = 1; $i -lt $a.Count; $i++) {
    if ($valued -contains [string]$a[$i]) { $i++; continue }
    if ([string]$a[$i] -like '-*') { continue }
    $positional += [string]$a[$i]
  }
  $specs = if ($a[0] -eq 'inject') { @($positional | Select-Object -Skip 1) } else { $positional }
  if ($specs.Count -eq 0) { return $null }
  foreach ($spec in $specs) { if ($spec -notmatch '^[A-Za-z0-9._-]+==[^=]+$') { return $null } }
  $saved = @{ PIP_NO_INDEX = $env:PIP_NO_INDEX; PIP_FIND_LINKS = $env:PIP_FIND_LINKS }
  $env:PIP_NO_INDEX = '1'
  $env:PIP_FIND_LINKS = Get-CoopPipFindLink $wheels
  return $saved
}
function Restore-CoopBundledWheels($Saved) {
  if ($null -eq $Saved) { return }
  foreach ($k in @('PIP_NO_INDEX', 'PIP_FIND_LINKS')) {
    if ($null -eq $Saved[$k]) { Remove-Item -LiteralPath "Env:$k" -ErrorAction SilentlyContinue }
    else { Set-Item -LiteralPath "Env:$k" -Value $Saved[$k] }
  }
}
# A terminal install that already owns the `coop` command and the "coop"
# double-click launcher keeps them when the coop window package (D1d) runs its
# first-launch install from the snapshot: the package never retargets either at
# itself. The link is %LOCALAPPDATA%\coop\bin\coop.cmd forwarding to
# <root>\bin\coop.cmd (scripts\install.ps1); it belongs to another install when
# that target exists and is not this checkout's.
function Get-CoopLinkedLauncherTarget {
  param([string]$LauncherDir = (Join-Path $env:LOCALAPPDATA 'coop\bin'))
  if (-not $LauncherDir) { return $null }
  $launcher = Join-Path $LauncherDir 'coop.cmd'
  if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { return $null }
  $body = ''
  try { $body = [System.IO.File]::ReadAllText($launcher) } catch { return $null }
  if ($body -match 'call\s+"([^"]+)"') {
    $target = $Matches[1]
    if (Test-Path -LiteralPath $target -PathType Leaf) { return $target }
  }
  return $null
}
function Test-CoopForeignLauncherLink {
  param([string]$LauncherDir = (Join-Path $env:LOCALAPPDATA 'coop\bin'))
  $target = Get-CoopLinkedLauncherTarget -LauncherDir $LauncherDir
  if (-not $target) { return $false }
  $mine = Join-Path $script:CoopRoot 'bin\coop.cmd'
  return ((ConvertTo-CoopComparablePath $target) -ne (ConvertTo-CoopComparablePath $mine))
}
# The "coop" or "coop (terminal)" shortcut (Start Menu or Desktop) of another
# install: one that exists and does not start this checkout's
# bin\coop-desktop.ps1. The package's own "coop" (its exe, no arguments) is not
# foreign. "coop (terminal)" counts too: the package's installer has already
# replaced a terminal install's "coop" with its exe by the first launch, so
# that shortcut is how the window tells a terminal install is there (D1k).
function Test-CoopForeignTerminalShortcut {
  if ($env:OS -ne 'Windows_NT') { return $false }
  $mine = ConvertTo-CoopComparablePath (Join-Path $script:CoopRoot 'bin\coop-desktop.ps1')
  $ws = $null
  foreach ($dir in (Get-CoopShortcutDirs)) {
    if (-not $dir) { continue }
    foreach ($name in @('coop.lnk', 'coop (terminal).lnk')) {
      $lnk = Join-Path $dir $name
      if (-not (Test-Path -LiteralPath $lnk -PathType Leaf)) { continue }
      try {
        if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }
        $lnkArgs = [string]$ws.CreateShortcut($lnk).Arguments
      } catch { continue }
      if ($lnkArgs -match '-File\s+"([^"]+)"') {
        if ((ConvertTo-CoopComparablePath $Matches[1]) -ne $mine) { return $true }
      } elseif ($lnkArgs) { return $true }
    }
  }
  return $false
}
# An older terminal install this account linked (`coop install` from a git
# checkout, the way coop was installed before the window): the checkout's root
# when %LOCALAPPDATA%\coop\bin\coop.cmd calls a checkout whose VERSION is older
# than this coop's, else ''. The machine shim lets an account's link win (a
# developer's clone), so after an upgrade to the machine install such a link
# kept `coop` and its shortcuts on the old release (Aaron's client VM,
# 2026-10-22: the pin opened 0.35.0 over the machine's 0.38.1). A checkout at
# this version or newer is a developer's and stays.
function Get-CoopOlderCloneRoot {
  param([string]$LauncherDir = (Join-Path $env:LOCALAPPDATA 'coop\bin'))
  $target = Get-CoopLinkedLauncherTarget -LauncherDir $LauncherDir
  if (-not $target) { return '' }
  $root = Split-Path -Parent (Split-Path -Parent $target)
  if (Test-CoopOlderCloneRoot $root) { return $root }
  return ''
}
# A checkout older than this coop: not this coop's own root, and its VERSION is
# older. -AllowMissing also counts a folder that is gone (a shortcut into a
# deleted checkout); a checkout with no VERSION file is left alone.
function Test-CoopOlderCloneRoot([string]$Root, [switch]$AllowMissing) {
  if (-not $Root) { return $false }
  if ((ConvertTo-CoopComparablePath $Root) -eq (ConvertTo-CoopComparablePath $script:CoopRoot)) { return $false }
  if ($AllowMissing -and -not (Test-Path -LiteralPath $Root)) { return $true }
  $verFile = Join-Path $Root 'VERSION'
  if (-not (Test-Path -LiteralPath $verFile -PathType Leaf)) { return $false }
  $ver = ''
  try { $ver = ([System.IO.File]::ReadAllText($verFile)).Trim() } catch { return $false }
  return [bool](Test-CoopVersionNewer $script:CoopVersion $ver)
}
# The checkout a terminal install's shortcut starts: <root> from its arguments
# (-File "<root>\bin\coop-desktop.ps1"), else ''.
function Get-CoopShortcutCloneRoot([string]$Arguments) {
  if ([string]$Arguments -match '(?i)-File\s+"([^"]+)\\bin\\coop-desktop\.ps1"') { return $Matches[1] }
  return ''
}
# The older checkouts this account's "coop" shortcuts still start, even when
# its `coop` link is gone (Aaron's client VM, 2026-11-03: the link was retired
# earlier, so Get-CoopOlderCloneRoot found nothing and "coop (terminal)" kept
# opening 0.35.0 over the machine's 0.38.13). Unique roots, possibly none.
function Get-CoopOlderCloneShortcutRoots {
  $roots = @()
  if ($env:OS -ne 'Windows_NT') { return $roots }
  $ws = $null
  foreach ($dir in (Get-CoopShortcutDirs)) {
    if (-not $dir) { continue }
    foreach ($name in @('coop.lnk', 'coop (window).lnk', 'coop (terminal).lnk')) {
      $lnk = Join-Path $dir $name
      if (-not (Test-Path -LiteralPath $lnk -PathType Leaf)) { continue }
      try {
        if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }
        $root = Get-CoopShortcutCloneRoot ([string]$ws.CreateShortcut($lnk).Arguments)
      } catch { continue }
      if (-not $root -or -not (Test-CoopOlderCloneRoot $root -AllowMissing)) { continue }
      if (-not ($roots | Where-Object { (ConvertTo-CoopComparablePath $_) -eq (ConvertTo-CoopComparablePath $root) })) { $roots += $root }
    }
  }
  return $roots
}
# The "coop" shortcuts this account's older terminal install wrote (Start Menu
# and Desktop, a console running <checkout>\bin\coop-desktop.ps1): "coop" and
# "coop (window)" go (the machine install's all-users "coop" opens the window),
# "coop (terminal)" now runs this coop's terminal. Returns one line per change.
function Repair-CoopOlderCloneShortcuts([string]$CloneRoot) {
  $changed = @()
  if ($env:OS -ne 'Windows_NT' -or -not $CloneRoot) { return $changed }
  $desktopLauncher = Join-Path $script:CoopRoot 'bin\coop-desktop.ps1'
  $icon = Join-Path $script:CoopRoot 'themes\coop.ico'
  $ws = $null
  foreach ($dir in (Get-CoopShortcutDirs)) {
    if (-not $dir) { continue }
    foreach ($name in @('coop.lnk', 'coop (window).lnk', 'coop (terminal).lnk')) {
      $lnk = Join-Path $dir $name
      if (-not (Test-Path -LiteralPath $lnk -PathType Leaf)) { continue }
      try {
        if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }
        $sc = $ws.CreateShortcut($lnk)
        if (-not ([string]$sc.Arguments -match '-File\s+"([^"]+)"') -or -not (Test-CoopPathInside -Path $Matches[1] -Root $CloneRoot)) { continue }
        if ($name -eq 'coop (terminal).lnk' -and (Test-Path -LiteralPath $desktopLauncher -PathType Leaf)) {
          $sc.Arguments = Get-CoopDesktopShortcutArguments -Launcher $desktopLauncher
          if (Test-Path -LiteralPath $icon -PathType Leaf) { $sc.IconLocation = "$icon,0" }
          $sc.Save()
          $changed += "the `"coop (terminal)`" shortcut now opens this machine's coop ($lnk)"
        } else {
          Remove-Item -LiteralPath $lnk -Force -ErrorAction Stop
          $changed += "removed the older coop's shortcut $lnk"
        }
      } catch { $changed += "could not update $lnk`: $($_.Exception.Message)" }
    }
  }
  return $changed
}
# The package's first launch on this profile: the agent dir does not carry this
# release's extension lock yet (a fresh machine, or a profile an older coop set
# up), or this package version has not finished its setup here yet (an upgrade
# over an older window: its uninstaller removed the `coop` link and "coop
# (terminal)" shortcut, and new tool pins need installing even when the
# extension lock is unchanged), so `coop desktop` runs the install first (D1d, D1k).
# The marker holds the package version AND a hash of the manifest sections this
# account installs (Pi, the extensions, the Python and npm tools, the bundled
# Python): a package whose tool pins changed under the same version (a build
# installed over another, the dev VM 2026-10-20: coop-data-doc stayed at the old
# pin and the new tool never arrived) re-runs the setup for this account too
# (B6). A release that moved no pin (most of them) only refreshes the
# extensions and settings (sync) instead of reinstalling every tool: the hash
# is of those sections, not of the whole file, so coop_version, the Electron or
# ODBC pins and a comment never cost the account a reinstall (suite review pick 3).
function Get-CoopBundledSetupMarker { return (Join-Path (Get-CoopProfileDir) 'desktop\window-setup-version') }
function Get-CoopBundledToolsHash {
  if (-not (Test-Path -LiteralPath $script:CoopReleaseManifest -PathType Leaf)) { return '' }
  try { $m = [System.IO.File]::ReadAllText($script:CoopReleaseManifest) | ConvertFrom-Json } catch { return '' }
  $parts = New-Object System.Collections.Generic.List[string]
  foreach ($key in @('pi', 'extensions', 'python_tools', 'python_tool_sources', 'npm_tools')) {
    $v = $m.$key
    if ($null -ne $v) { $parts.Add($key + '=' + (ConvertTo-Json -InputObject $v -Compress -Depth 6)) }
  }
  if ($m.desktop -and $m.desktop.python) { $parts.Add('desktop.python=' + (ConvertTo-Json -InputObject $m.desktop.python -Compress -Depth 4)) }
  if ($parts.Count -eq 0) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($parts -join "`n"))
    return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').Substring(0, 16).ToLower()
  } finally { $sha.Dispose() }
}
function Get-CoopBundledSetupStamp {
  $tools = Get-CoopBundledToolsHash
  if (-not $tools) { return [string]$script:CoopVersion }
  return ([string]$script:CoopVersion + '+' + $tools)
}
# The tools half of a stamp: the manifest hash after the '+', or the whole stamp
# when it carries none (a marker an older coop wrote). Whether this account's
# tools are current is judged by this key alone, never by the version in front
# of it: a release that moved no pin (most of them; 0.46.0 to 0.46.1) leaves the
# tools current under the new version, and only the version's sync is pending.
# Test-CoopBundledToolsPending, the launch decision, the worker and `coop update
# --check` all read it, so they agree.
function Get-CoopStampToolsKey([string]$Stamp) {
  if (-not $Stamp) { return '' }
  $i = $Stamp.IndexOf('+')
  if ($i -ge 0) { return $Stamp.Substring($i + 1) }
  return $Stamp
}
function Get-CoopBundledSetupDoneStamp {
  $marker = Get-CoopBundledSetupMarker
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return '' }
  try { return ([System.IO.File]::ReadAllText($marker)).Trim() } catch { return '' }
}
# The setup has two halves with their own records: the version's refresh of the
# extensions, settings, MCP config, standards and skills (scripts\sync.ps1, which
# install.ps1 runs as a child too), recorded in desktop\window-sync-version as
# the version it last finished for, and the tool pins, recorded in the setup
# marker's hash by install.ps1 or by a finished background follow (below). The
# marker names the package only once both are there; it is written by the
# install and update paths after a sync ran, and by the worker only when the
# sync already ran for this version (a terminal-first follow never stands in
# for the window's refresh), so the window's launch runs the sync once per
# version, not on every launch while a worker is still behind.
function Get-CoopBundledSyncMarker { return (Join-Path (Get-CoopProfileDir) 'desktop\window-sync-version') }
function Get-CoopBundledSyncDoneVersion {
  $marker = Get-CoopBundledSyncMarker
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return '' }
  try { return ([System.IO.File]::ReadAllText($marker)).Trim() } catch { return '' }
}
function Set-CoopBundledSyncDone {
  if (-not $script:CoopBundledRuntime) { return }
  $marker = Get-CoopBundledSyncMarker
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $marker) | Out-Null
  [System.IO.File]::WriteAllText($marker, [string]$script:CoopVersion)
}
# The checks below ask Pi's version through Get-CoopLaunchPiVersion: `pi --version`
# costs about a second, and a launch asks it once (Reset-CoopLaunchPiVersion after
# anything that can move Pi).
# Something of this package has not reached this account: a new version (sync
# refreshes the extensions and settings) or new tool pins (the full setup).
function Test-CoopBundledSetupPending {
  if (-not $script:CoopBundledRuntime) { return $false }
  if (Test-CoopExtensionsLockPending -AgentDir (Get-CoopPiAgentDir) -PiVersion (Get-CoopLaunchPiVersion)) { return $true }
  return ((Get-CoopBundledSetupDoneStamp) -ne (Get-CoopBundledSetupStamp))
}
# The version's refresh (sync.ps1) has not finished for this account: never for
# this version, or the extension tree does not carry the package's lock yet.
function Test-CoopBundledSyncPending {
  if (-not $script:CoopBundledRuntime) { return $false }
  if (Test-CoopExtensionsLockPending -AgentDir (Get-CoopPiAgentDir) -PiVersion (Get-CoopLaunchPiVersion)) { return $true }
  return ((Get-CoopBundledSyncDoneVersion) -ne [string]$script:CoopVersion)
}
# The tool pins this package carries differ from the ones last installed for
# this account (or nothing was ever installed): the full setup is needed, not
# only a sync. A background follow that finished for this package (below) counts
# as installed: the window's next launch and `coop update` then refresh the
# extensions and settings only. The extension lock is the sync's, not a tool pin
# (Test-CoopBundledSyncPending): a tree behind the lock never costs a reinstall.
# An account with nothing recorded is pending whatever a record says: the first
# setup installs everything once, and no background follow stands in for it.
function Test-CoopBundledToolsPending {
  if (-not $script:CoopBundledRuntime) { return $false }
  $tools = Get-CoopBundledToolsHash
  if (-not $tools) { return $true }
  $done = Get-CoopBundledSetupDoneStamp
  if (-not $done) { return $true }
  if ((Get-CoopStampToolsKey $done) -eq $tools) { return $false }
  return (-not (Test-CoopToolsFollowDone))
}
# What the window's launch does for this account before it opens (Invoke-CoopDesktop):
#   install  nothing recorded for this account, or new tool pins where no
#            background follow runs (a per-account package, COOP_NO_TOOLS_FOLLOW):
#            the full setup, minutes
#   sync     the version's refresh, once per version (ToolsPending says whether
#            the tools then follow in the background)
#   none     nothing to do before the window; when both halves are there and the
#            marker is still the old one (the follow finished after the window's
#            refresh), the marker is written here
# @{ Action; ToolsPending; ToolsFollow }.
function Resolve-CoopBundledSetupAction {
  $toolsPending = $false; $toolsFollow = $false
  $action = 'none'
  if (Test-CoopBundledSetupPending) {
    $toolsPending = Test-CoopBundledToolsPending
    $toolsFollow = $toolsPending -and [bool](Get-CoopBundledSetupDoneStamp) -and (Test-CoopMachineInstall) -and ($env:COOP_NO_TOOLS_FOLLOW -ne '1')
    if ($toolsPending -and -not $toolsFollow) { $action = 'install' }
    elseif (Test-CoopBundledSyncPending) { $action = 'sync' }
    elseif (-not $toolsPending) { Set-CoopBundledSetupDone }
  }
  return [pscustomobject]@{ Action = $action; ToolsPending = $toolsPending; ToolsFollow = $toolsFollow }
}
# The Python tools this package pins that this account does not have as pinned
# (#478): not installed, another version, or (the coop tools) an environment
# built on another interpreter than coop's pipx default, the same judgement
# Invoke-CoopPipxConverge makes before it reinstalls. The setup marker says the
# pins were installed once; a tool uninstalled or moved since is found here, so
# `coop update` on a machine install runs the full setup for it instead of a
# sync alone. Without pipx nothing can be installed, so nothing is drifted.
# Each row: Name, Pin, Installed ('' when absent), Reason (one short phrase).
function Get-CoopDriftedPythonTools {
  param([switch]$NoFabric)
  if (-not (Test-CoopPipxAvailable)) { return @() }
  $plan = Get-CoopFleetPlan -NoFabric:$NoFabric
  $rows = @($plan.PythonTools)
  if ($plan.Fabric) { $rows += $plan.Fabric }
  $listText = Get-CoopPipxOutput @('list')
  $defaultPython = ''
  $out = @()
  foreach ($row in $rows) {
    if (-not $row.Pin) { continue }
    $installed = Get-CoopPipxToolVersion $row.Name $listText
    $reason = ''
    if (-not $installed) { $reason = 'not installed' }
    elseif ($installed -ne $row.Pin) { $reason = "$installed installed" }
    elseif ($row.Name -ne $script:CoopFabricCliPackage) {
      # The Fabric CLI's interpreter is the plan's (a local 3.10-3.13 or pipx's
      # standalone one), judged by its own converge unit; the coop tools belong
      # on coop's pipx default.
      if ($defaultPython -eq '') { $defaultPython = [string](Get-CoopPipxDefaultPython) }
      $venvInfo = if ($defaultPython) { Get-CoopVenvInterpreter $row.Name } else { $null }
      if ($venvInfo -and -not (Test-CoopVenvOnPython $venvInfo $defaultPython)) { $reason = "built on $($venvInfo.Label), not coop's Python" }
    }
    if ($reason) { $out += [pscustomobject]@{ Name = [string]$row.Name; Pin = [string]$row.Pin; Installed = [string]$installed; Reason = $reason } }
  }
  return @($out)
}
# Record that this package (version and manifest) finished its setup on this
# profile: its tools are at the pins and its sync ran (every caller ran install.ps1
# or sync.ps1 to the end, or found both recorded), so the sync record is written too.
# A follow record for other tool pins is obsolete from here on (the tools are at
# these pins now, whatever a run before said) and is removed, so that after a
# downgrade or a `coop update` by hand an old "ok" never passes for the tools of
# the day; a record for these pins stays (the next launch still tells its outcome).
function Set-CoopBundledSetupDone {
  if (-not $script:CoopBundledRuntime) { return }
  $marker = Get-CoopBundledSetupMarker
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $marker) | Out-Null
  $stamp = Get-CoopBundledSetupStamp
  [System.IO.File]::WriteAllText($marker, $stamp)
  Set-CoopBundledSyncDone
  try {
    $state = Get-CoopToolsFollowState
    if ($state -and ((Get-CoopToolsFollowRecordTools $state) -ne (Get-CoopStampToolsKey $stamp))) { Remove-Item -LiteralPath (Get-CoopToolsFollowFile) -Force -ErrorAction SilentlyContinue }
  } catch { }
}

# --- This account's tools follow the package (F3; the dev VM, 2026-12-02) ------
# The "coop update" task installs a new window package for every account and, by
# design, touches nothing under any %USERPROFILE%\.coop; the pipx tools and the
# Fabric CLI with its runtime libraries live per account. Until 0.46.0 only the
# window's first launch of a version (the full setup, minutes, before the window
# opened) or a `coop update` by hand brought them to the new pins, so an account
# that let the task run and used the terminal stayed on the old tools
# (coop-data-doc 1.6.4 under a 0.46.0 package).
# Now every launch on a machine install decides, from the setup marker, the
# manifest hash it already carries and one small record, whether this account's
# tools are behind the package; when they are, it says so once and, once Pi or
# the window is started, starts one detached worker below normal priority
# (scripts\tools-follow.ps1) that runs the same convergence functions install and
# update run, one component at a time (a component at its pin is an offline
# no-op; nothing beyond the manifest's exact pins is ever installed), and records
# the outcome in <profile>\desktop\tools-follow.json. The next launch says how it
# went. A failed or partial run is tried again at a later launch, not sooner
# than an hour after it (doubling up to a day while it keeps failing), so a bad
# network never loops. Pi and the Power BI/Fabric authoring npm tools are not
# per-account tools on a machine install (the package carries them in its
# bundled npm prefix, D1d; the update task replaces them with the package, and a
# standard user could not write there), and the extension tree with the
# settings is the sync's (the window's version refresh, once per version, or
# `coop update`): none of them is touched here, and a finished follow never
# stands in for that refresh (Resolve-CoopBundledSetupAction). Nothing happens on a developer clone, a per-account
# package or a copy, and nothing while nothing was ever recorded for the account
# (the window's first launch runs the full setup; a second run of the same work
# would be waste). COOP_NO_TOOLS_FOLLOW=1 decides and starts nothing (the test
# runners set it, as COOP_NO_DOCS_REFRESH).
$script:CoopToolsFollowRetryMinutes = 60
$script:CoopToolsFollowRetryCapMinutes = 1440
# How long a launch's claim (running, pid 0) counts as a worker starting before it
# counts as one that died without writing its pid.
$script:CoopToolsFollowClaimMinutes = 2
function Get-CoopToolsFollowFile { return (Join-Path (Get-CoopProfileDir) 'desktop\tools-follow.json') }
function Get-CoopToolsFollowLogFile { return (Join-Path (Get-CoopProfileDir) 'logs\tools-follow.log') }
# The record (schema_version 1: stamp, tools, version, result 'running' | 'ok' |
# 'failed' | 'busy', pid, pid_started, started, finished, attempts, pending[],
# reported), or $null when there is none or it cannot be read (an unreadable
# record is no record: the launch decides from the marker alone). `tools` is the
# manifest hash the run was for, the key the record is compared by; `stamp` and
# `version` say which package it ran under.
function Get-CoopToolsFollowState([string]$File = '') {
  if (-not $File) { $File = Get-CoopToolsFollowFile }
  if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $null }
  try {
    $text = [System.IO.File]::ReadAllText($File)
    if (-not $text.Trim().StartsWith('{')) { return $null }
    $state = $text | ConvertFrom-Json -ErrorAction Stop
    if ($null -eq $state -or $state.schema_version -ne 1 -or -not [string]$state.stamp -or -not [string]$state.result) { return $null }
    return $state
  } catch { return $null }
}
# The tool pins a record is for: its `tools` field, else the hash in its stamp.
function Get-CoopToolsFollowRecordTools($State) {
  if ($null -eq $State) { return '' }
  $tools = ''
  try { $tools = [string]$State.tools } catch { $tools = '' }
  if ($tools) { return $tools }
  return (Get-CoopStampToolsKey ([string]$State.stamp))
}
# The record's pid as a number; 0 when it has none or holds junk (a hand-edited
# or corrupt record must never stop a launch or a worker).
function Get-CoopToolsFollowPid($State) {
  if ($null -eq $State) { return 0 }
  try { return [int]$State.pid } catch { return 0 }
}
# Written whole to a temp file beside it and put in place in one step
# (File.Replace over a record, File.Move for the first), so a reader never sees
# half of it; Windows refuses for a moment while another process has the record
# open, so the step is tried for half a second (the pattern of
# scripts\docs-refresh.ps1). Never a direct write, never a temp file left: when
# the step keeps failing the temp file is removed and the error raised.
function Write-CoopToolsFollowState($State, [string]$File = '') {
  if (-not $File) { $File = Get-CoopToolsFollowFile }
  $dir = Split-Path -Parent $File
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $json = ConvertTo-Json -InputObject $State -Depth 6 -Compress
  $tmp = $File + '.tmp-' + $PID + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding $false))
  for ($try = 1; ; $try++) {
    try {
      if (Test-Path -LiteralPath $File -PathType Leaf) { [System.IO.File]::Replace($tmp, $File, [System.Management.Automation.Language.NullString]::Value) } else { [System.IO.File]::Move($tmp, $File) }
      return
    } catch {
      if ($try -ge 10) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; throw }
      Start-Sleep -Milliseconds 50
    }
  }
}
# A time from the record as a local DateTime (pwsh 7's ConvertFrom-Json hands a
# DateTime, Windows PowerShell 5.1 the ISO string), or $null. Only a UTC value is
# converted: a Local one is local already and a zone-less one (Unspecified kind)
# is taken as local, where .NET's ToLocalTime would shift it as if it were UTC
# (the product writes its own zone, so this guards other writers and the tests).
function ConvertTo-CoopToolsFollowTime($Value) {
  if ($null -eq $Value) { return $null }
  $t = $null
  if ($Value -is [datetime]) { $t = $Value }
  else {
    $s = [string]$Value
    if (-not $s) { return $null }
    try { $t = [datetime]::Parse($s, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind) } catch { return $null }
  }
  if ($t.Kind -eq [System.DateTimeKind]::Utc) { return $t.ToLocalTime() }
  return $t
}
function Format-CoopToolsFollowClock($Value) {
  $t = ConvertTo-CoopToolsFollowTime $Value
  if ($null -eq $t) { return '?' }
  return $t.ToString('HH:mm', [System.Globalization.CultureInfo]::InvariantCulture)
}
# How long after a failed or partial run the next launch may try again: an hour,
# doubling with each failed attempt for the same package, at most a day.
function Get-CoopToolsFollowRetryMinutes($State) {
  $attempts = 1
  try { if ($State -and $null -ne $State.attempts) { $attempts = [Math]::Max(1, [int]$State.attempts) } } catch { $attempts = 1 }
  $minutes = $script:CoopToolsFollowRetryMinutes * [Math]::Pow(2, [Math]::Min(10, $attempts - 1))
  return [int][Math]::Min($script:CoopToolsFollowRetryCapMinutes, $minutes)
}
# The worker the record names is alive: a PowerShell with that pid, started when
# the record says (a pid reused after a sign-out or a reboot is not it).
function Test-CoopToolsFollowWorkerAlive($State) {
  $procId = Get-CoopToolsFollowPid $State
  if ($procId -le 0) { return $false }
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not ($p -and $p.ProcessName -match '^(powershell|pwsh)')) { return $false }
  $started = 0
  try { $started = [long]$State.pid_started } catch { $started = 0 }
  if ($started -le 0) { return $false }
  try { return ([Math]::Abs((New-Object System.DateTimeOffset($p.StartTime)).ToUnixTimeSeconds() - $started) -le 2) } catch { return $false }
}
# Pure. What a launch does about this account's tools:
#   off        COOP_NO_TOOLS_FOLLOW=1 (the test runners)
#   clone      not a machine install: nothing (a developer clone, a per-account
#              package, a copy keep today's behaviour)
#   first-run  nothing recorded for this account: the window's first launch runs
#              the full setup (the terminal says to open it or run coop update)
#   current    the setup marker, or a finished follow, carries this package's
#              tool pins (the manifest hash; the version in front of it does not
#              count: a release that moved no pin leaves the tools current)
#   running    a worker for this package is alive, or a launch claimed the run
#              less than two minutes ago and its worker has not written its pid
#              yet (the window and the terminal started together)
#   wait       the last run for this package failed or found a tool in use less
#              than the backoff ago (a record left "running" by a worker that
#              died counts as failed at its start)
#   due        behind: start the worker
function Get-CoopToolsFollowDecision {
  param([bool]$Machine, [string]$DoneStamp, [string]$WantStamp, $State, [datetime]$Now, [bool]$WorkerAlive = $false, [bool]$Off = $false)
  if ($Off) { return 'off' }
  if (-not $Machine) { return 'clone' }
  if (-not $WantStamp) { return 'current' }
  $wantTools = Get-CoopStampToolsKey $WantStamp
  if ((Get-CoopStampToolsKey $DoneStamp) -eq $wantTools) { return 'current' }
  if (-not $DoneStamp) { return 'first-run' }
  if ($null -eq $State -or (Get-CoopToolsFollowRecordTools $State) -ne $wantTools) { return 'due' }
  $result = [string]$State.result
  if ($result -eq 'ok') { return 'current' }
  $since = $null
  if ($result -eq 'running') {
    if ($WorkerAlive) { return 'running' }
    $since = ConvertTo-CoopToolsFollowTime $State.started
    $claimPid = Get-CoopToolsFollowPid $State
    if ($claimPid -eq 0 -and $null -ne $since -and ($Now - $since).TotalMinutes -lt $script:CoopToolsFollowClaimMinutes -and ($Now - $since).TotalMinutes -gt -5) { return 'running' }
  } else {
    $since = ConvertTo-CoopToolsFollowTime $State.finished
    if ($null -eq $since) { $since = ConvertTo-CoopToolsFollowTime $State.started }
  }
  if ($null -ne $since -and ($Now - $since).TotalMinutes -lt (Get-CoopToolsFollowRetryMinutes $State) -and ($Now - $since).TotalMinutes -gt -5) { return 'wait' }
  return 'due'
}
# A finished follow for THIS package's tool pins (Test-CoopBundledToolsPending reads it).
function Test-CoopToolsFollowDone {
  $state = Get-CoopToolsFollowState
  return [bool]($state -and ((Get-CoopToolsFollowRecordTools $state) -eq (Get-CoopBundledToolsHash)) -and ([string]$state.result -eq 'ok'))
}
# What a launch reads and decides: the marker, the manifest hash and the record
# (three small files, no process; the up-to-date path costs a few milliseconds).
# @{ Action; Stamp; State; Machine }.
function Get-CoopToolsFollowLaunchPlan([datetime]$Now = (Get-Date)) {
  $machine = [bool]($script:CoopBundledRuntime -and (Test-CoopMachineInstall))
  $want = ''; $done = ''; $state = $null; $alive = $false
  if ($machine) {
    $want = Get-CoopBundledSetupStamp
    $done = Get-CoopBundledSetupDoneStamp
    $state = Get-CoopToolsFollowState
    if ($state -and [string]$state.result -eq 'running') { $alive = Test-CoopToolsFollowWorkerAlive $state }
  }
  $action = Get-CoopToolsFollowDecision -Machine $machine -DoneStamp $done -WantStamp $want -State $state -Now $Now -WorkerAlive $alive -Off ($env:COOP_NO_TOOLS_FOLLOW -eq '1')
  return [pscustomobject]@{ Action = $action; Stamp = $want; State = $state; Machine = $machine }
}
# The tools the worker converges, named with their pins, for the launch line
# (the manifest's exact pins: the same text whatever is installed). One read of
# the manifest; the plan itself (Get-CoopFleetPlan) is the worker's.
function Get-CoopToolsFollowNames {
  $names = @()
  try {
    $m = [System.IO.File]::ReadAllText($script:CoopReleaseManifest) | ConvertFrom-Json
    $fabric = ''
    if ($m.python_tools) {
      foreach ($p in $m.python_tools.PSObject.Properties) {
        if ($script:CoopFabricRuntimeLibraries -contains $p.Name) { continue }
        if ($p.Name -eq $script:CoopFabricCliPackage) { $fabric = "Microsoft Fabric CLI $($p.Value)".Trim(); continue }
        $names += "$($p.Name) $($p.Value)".Trim()
      }
    }
    if ($fabric) { $names += $fabric }
  } catch { }
  return ($names -join ', ')
}
# The record's pending list as one short phrase (what is still behind and why).
function Get-CoopToolsFollowPendingText($State, [int]$Max = 160) {
  $items = @()
  foreach ($p in @($State.pending)) {
    if ($null -eq $p) { continue }
    $s = ([string]$p -replace '\s+', ' ').Trim()
    if ($s.Length -gt $Max) { $s = $s.Substring(0, $Max - 1) + '…' }
    if ($s) { $items += $s }
  }
  if ($items.Count -eq 0) { return 'see the log' }
  return ($items -join '; ')
}
# Pure: the launch lines for the decision. 'due' says what starts; the first
# launch after a finished run says how it went (once: $Report is the record whose
# outcome has not been told yet); 'running' says it is under way. @() otherwise.
function Get-CoopToolsFollowLines {
  param([string]$Action, [string]$Version, $State, [datetime]$Now, [string]$Names = '', [bool]$Report = $false)
  $lines = @()
  $log = Get-CoopToolsFollowLogFile
  switch ($Action) {
    'due' {
      $again = ''
      if ($State -and $Report -and ([string]$State.result -ne 'ok')) {
        $again = " The run at $(Format-CoopToolsFollowClock $State.started) did not finish ($(Get-CoopToolsFollowPendingText $State)); this is the next try."
      }
      $what = if ($Names) { " ($Names)" } else { '' }
      $lines += "Updating this account's coop tools to match coop $Version in the background$what. coop stays usable; the next launch says how it went, and coop update does it now.$again"
    }
    'running' {
      $lines += "coop is still updating this account's tools to match coop $Version (started $(Format-CoopToolsFollowClock $State.started)); the next launch says how it went."
    }
    'current' {
      if ($State -and $Report -and ([string]$State.result -eq 'ok')) {
        $lines += "This account's coop tools now match coop $Version (updated in the background at $(Format-CoopToolsFollowClock $State.finished))."
      }
    }
    'wait' {
      if ($State -and $Report) {
        $retryAt = $null
        $since = ConvertTo-CoopToolsFollowTime $State.finished
        if ($null -eq $since) { $since = ConvertTo-CoopToolsFollowTime $State.started }
        if ($null -ne $since) { $retryAt = $since.AddMinutes((Get-CoopToolsFollowRetryMinutes $State)) }
        $when = if ($null -ne $retryAt) { "at the next launch after $(Format-CoopToolsFollowClock $retryAt)" } else { 'at a later launch' }
        if ([string]$State.result -eq 'busy') {
          $lines += "This account's coop tools are still behind coop ${Version}: a tool was in use ($(Get-CoopToolsFollowPendingText $State)). coop tries again $when; to do it now, close coop and run: coop update"
        } else {
          $lines += "This account's coop tools are still behind coop ${Version}: $(Get-CoopToolsFollowPendingText $State) (log: $log). coop tries again $when; to do it now: coop update"
        }
      }
    }
  }
  return @($lines)
}
# At launch (both surfaces): decide once, print the lines (the window's notices
# through Coop-Notice), and mark an outcome told. Keeps the plan for
# Start-CoopToolsFollowAtLaunch. Fail-soft: never stops a launch.
function Write-CoopToolsFollowLines {
  try {
    # The launch decided once already (Initialize-CoopLaunch); else decide here.
    $plan = $script:CoopToolsFollowPlan
    if (-not $plan) { $plan = Get-CoopToolsFollowLaunchPlan; $script:CoopToolsFollowPlan = $plan }
    if (@('due', 'running', 'wait', 'current') -notcontains $plan.Action) { return }
    if (-not $plan.Machine) { return }
    $state = $plan.State
    # Only a record for this package's tool pins is news; an outcome is told once.
    $report = [bool]($state -and ((Get-CoopToolsFollowRecordTools $state) -eq (Get-CoopStampToolsKey $plan.Stamp)) -and -not ($state.reported -eq $true))
    $names = if ($plan.Action -eq 'due') { Get-CoopToolsFollowNames } else { '' }
    $lines = @(Get-CoopToolsFollowLines -Action $plan.Action -Version ([string]$script:CoopVersion) -State $state -Now (Get-Date) -Names $names -Report $report)
    foreach ($line in $lines) { Coop-Notice $line }
    # An outcome (finished, failed, a tool in use, a worker that died) is told once;
    # 'due' replaces the record with the new claim and 'running' is not an outcome.
    if ($report -and $lines.Count -gt 0 -and (@('wait', 'current') -contains $plan.Action)) { [void](Set-CoopToolsFollowReported $state) }
  } catch { }
}
# Mark the record's outcome told. The plan was decided earlier in the launch
# (Initialize-CoopLaunch) and the record may have moved since (a worker started by
# hand, a backoff that ran out and another launch's claim): the write is taken
# under the profile's mutex, without waiting, over the record as it is now, and
# only when it is still the outcome that was told. When the mutex is held or the
# record moved, nothing is written: at worst the line is told once more at the
# next launch, and no worker's claim or outcome is ever overwritten.
function Set-CoopToolsFollowReported($Told) {
  $mutex = Lock-CoopToolsFollow
  if (-not $mutex) { return $false }
  try {
    $now = Get-CoopToolsFollowState
    if (-not $now) { return $false }
    foreach ($f in @('stamp', 'result', 'started', 'finished')) { if ([string]$now.$f -ne [string]$Told.$f) { return $false } }
    $now | Add-Member -NotePropertyName reported -NotePropertyValue $true -Force
    Write-CoopToolsFollowState $now
    return $true
  } finally { Unlock-CoopToolsFollow $mutex }
}
# The variables a launch keeps for its own children that a background worker must
# never inherit: the sign-in token and the window's spec (the list
# scripts\docs-refresh.ps1 strips for its waiter), and the window's setup console
# files (COOP_BOOT_LOG, the launch log coop.exe shows on a failed start, and the
# status file with its phase: a worker that kept them would append its warnings
# there for as long as it ran).
$script:CoopLaunchPrivateEnv = @('COOP_FABRIC_MCP_TOKEN', 'COOP_DATA_DOC_ACCESS_TOKEN', 'COOP_DESKTOP_SPEC', 'COOP_DESKTOP_DATA', 'COOP_FIRST_RUN', 'COOP_PRIME_MODEL_LOGIN',
  'COOP_BOOT_LOG', 'COOP_BOOT_STATUS', 'COOP_BOOT_PHASE', 'COOP_BOOT_STEP', 'COOP_BOOT_STEPS')
# One argument as a Windows command line parses it back (CommandLineToArgvW's
# rules): as it is when it holds no space, tab or quote; else quoted, with each
# inner quote escaped and the backslashes before a quote or the closing quote
# doubled. An empty argument is "".
function ConvertTo-CoopWindowsArgument([string]$Value) {
  if ($null -eq $Value) { $Value = '' }
  if ($Value -ne '' -and $Value -notmatch '[\s"]') { return $Value }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $slashes = 0
  foreach ($ch in $Value.ToCharArray()) {
    if ($ch -eq '\') { $slashes++; continue }
    if ($ch -eq '"') { [void]$sb.Append([char]'\', ($slashes * 2 + 1)); [void]$sb.Append('"'); $slashes = 0; continue }
    if ($slashes -gt 0) { [void]$sb.Append([char]'\', $slashes); $slashes = 0 }
    [void]$sb.Append($ch)
  }
  if ($slashes -gt 0) { [void]$sb.Append([char]'\', ($slashes * 2)) }
  [void]$sb.Append('"')
  return $sb.ToString()
}
# The built-in Windows PowerShell (never one from coop's install folder, which the
# update task would count as coop in use); elsewhere this PowerShell.
# COOP_BUILTIN_POWERSHELL is the fixtures' stand-in.
function Get-CoopBuiltinPowerShellPath {
  if ($env:COOP_BUILTIN_POWERSHELL) { return [string]$env:COOP_BUILTIN_POWERSHELL }
  if ($env:OS -eq 'Windows_NT') { return (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') }
  return (Get-Process -Id $PID).Path
}
# Start a coop script detached from this console, hidden, below normal priority,
# without the launch's private variables, and return at once. Windows: ShellExecute
# (no handle of this console is inherited; the window's launcher reads this
# console's output). Elsewhere: sh puts it in the background with its own output
# file. Throws when it cannot start.
function Start-CoopBackgroundScript {
  param([string]$Script, [string[]]$Arguments = @(), [string]$WorkingDirectory, [string]$OutFile = '')
  $ps = Get-CoopBuiltinPowerShellPath
  if (-not $ps -or -not (Test-Path -LiteralPath $ps -PathType Leaf)) { throw "no PowerShell at '$ps'" }
  if (-not (Test-Path -LiteralPath $Script -PathType Leaf)) { throw "no script at '$Script'" }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.WorkingDirectory = $WorkingDirectory
  $kept = @{}
  foreach ($name in $script:CoopLaunchPrivateEnv) {
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($null -ne $value) { $kept[$name] = $value; [Environment]::SetEnvironmentVariable($name, $null) }
  }
  try {
    if ($env:OS -eq 'Windows_NT') {
      $psi.FileName = $ps
      $psi.Arguments = ((@('-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', $Script) + @($Arguments)) | ForEach-Object { ConvertTo-CoopWindowsArgument $_ }) -join ' '
      $psi.UseShellExecute = $true
      $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
      $p = [System.Diagnostics.Process]::Start($psi)
      if (-not $p) { throw 'the worker did not start' }
      try { $p.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal } catch { }
      $p.Dispose()
    } else {
      if (-not $OutFile) { $OutFile = '/dev/null' }
      else {
        $outDir = Split-Path -Parent $OutFile
        if (-not (Test-Path -LiteralPath $outDir -PathType Container)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
        try { if ((Test-Path -LiteralPath $OutFile -PathType Leaf) -and (Get-Item -LiteralPath $OutFile).Length -gt 1MB) { Remove-Item -LiteralPath $OutFile -Force } } catch { }
      }
      $psi.FileName = '/bin/sh'
      foreach ($a in (@('-c', 'exec "$0" "$@" </dev/null >>"$COOP_BG_OUT" 2>&1 &', $ps, '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $Script) + @($Arguments))) { $psi.ArgumentList.Add($a) }
      foreach ($name in $script:CoopLaunchPrivateEnv) { [void]$psi.Environment.Remove($name) }
      $psi.Environment['COOP_BG_OUT'] = $OutFile
      $psi.UseShellExecute = $false
      $p = [System.Diagnostics.Process]::Start($psi)
      [void]$p.WaitForExit(5000)
      $p.Dispose()
    }
  } finally {
    foreach ($name in $kept.Keys) { [Environment]::SetEnvironmentVariable($name, $kept[$name]) }
  }
}
# One claimant or worker at a time for this profile's tools: a named mutex (one
# per profile dir, the pattern of Lock-CoopExtensionTree). The window and the
# terminal started together both decide 'due' before either claims; the claim is
# taken under the mutex and decided again from the record as it is then, and the
# worker holds it for its whole run, so two never converge the same pipx
# environments at once. Never waits: the held mutex, or $null when another
# launch or worker holds it. A mutex a crashed process left behind counts as
# acquired. One Windows refuses to open (UnauthorizedAccessException: an elevated
# coop of the same account created it in this session with its own access list,
# or the other way round) is one another process of this account holds: $null,
# never an error out of a launch or a worker.
function Get-CoopToolsFollowMutexName {
  $key = ConvertTo-CoopComparablePath (Get-CoopProfileDir)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hex = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($key)) | ForEach-Object { $_.ToString('x2') }) }
  finally { $sha.Dispose() }
  return 'coop-tools-follow-' + $hex.Substring(0, 16)
}
# The named mutex itself (its own function so a fixture can stand in for Windows).
function New-CoopToolsFollowMutex { return (New-Object System.Threading.Mutex($false, (Get-CoopToolsFollowMutexName)) -ErrorAction Stop) }
function Lock-CoopToolsFollow {
  $mutex = $null
  try { $mutex = New-CoopToolsFollowMutex }
  catch {
    $inner = $_.Exception
    while ($inner -and -not ($inner -is [System.UnauthorizedAccessException]) -and $inner.InnerException) { $inner = $inner.InnerException }
    if ($inner -is [System.UnauthorizedAccessException]) { return $null }
    throw
  }
  if (-not $mutex) { return $null }
  $got = $false
  try { $got = $mutex.WaitOne(0) }
  catch [System.Threading.AbandonedMutexException] { $got = $true }
  catch { $mutex.Dispose(); throw }
  if (-not $got) { $mutex.Dispose(); return $null }
  return $mutex
}
function Unlock-CoopToolsFollow($Mutex) {
  if (-not $Mutex) { return }
  try { $Mutex.ReleaseMutex() } catch { }
  $Mutex.Dispose()
}
# The mutex can already be held before the worker has written its running record.
function Get-CoopToolsFollowBusyLine($State = (Get-CoopToolsFollowState)) {
  $since = if ($State -and $State.result -eq 'running' -and $State.started) { " (started $(Format-CoopToolsFollowClock $State.started))" } else { '' }
  return "coop is updating this account's tools right now${since}; check again in a few minutes"
}
# Once Pi or the window is started: when the launch decided 'due', claim the run
# under the profile's mutex, deciding again from the record as it is now (a
# launch that decided 'due' at the same moment finds this claim, a fresh
# running record with pid 0, and starts nothing; a worker at work holds the
# mutex), and start scripts\tools-follow.ps1. Returns 'started', 'none' or
# 'failed' (the claim is taken back; the next launch tries).
function Start-CoopToolsFollowAtLaunch {
  $plan = $script:CoopToolsFollowPlan
  if (-not $plan -or $plan.Action -ne 'due') { return 'none' }
  $claimed = $false
  $mutex = $null
  try {
    $mutex = Lock-CoopToolsFollow
    if (-not $mutex) { return 'none' }
    $plan = Get-CoopToolsFollowLaunchPlan
    if ($plan.Action -ne 'due') { return 'none' }
    $attempts = 1
    if ($plan.State -and ((Get-CoopToolsFollowRecordTools $plan.State) -eq (Get-CoopStampToolsKey $plan.Stamp))) { try { $attempts = [int]$plan.State.attempts + 1 } catch { $attempts = 2 } }
    $record = [ordered]@{
      schema_version = 1; stamp = [string]$plan.Stamp; tools = (Get-CoopStampToolsKey $plan.Stamp); version = [string]$script:CoopVersion; result = 'running'
      pid = 0; pid_started = 0; started = (Get-Date).ToString('o'); finished = ''; attempts = $attempts; pending = @(); reported = $false
    }
    Write-CoopToolsFollowState $record
    $claimed = $true
    # The worker takes the mutex itself; released before it starts.
    Unlock-CoopToolsFollow $mutex
    $mutex = $null
    Start-CoopBackgroundScript -Script (Join-Path $script:CoopRoot 'scripts\tools-follow.ps1') -Arguments @('-Run') -WorkingDirectory (Get-CoopProfileDir) -OutFile (Join-Path (Get-CoopProfileDir) 'logs\tools-follow.out')
    return 'started'
  } catch {
    if ($claimed) {
      # The claim of a worker that never started would hold the next launch off for an hour.
      $now = Get-CoopToolsFollowState
      if ($now -and ((Get-CoopToolsFollowPid $now) -eq 0) -and ([string]$now.result -eq 'running')) {
        if ($plan.State) { try { Write-CoopToolsFollowState $plan.State } catch { } }
        else { Remove-Item -LiteralPath (Get-CoopToolsFollowFile) -Force -ErrorAction SilentlyContinue }
      }
    }
    return 'failed'
  } finally { Unlock-CoopToolsFollow $mutex }
}
# One timestamped line appended to a log kept under $MaxBytes: past it the file
# is cut to its newest half, at a line start (the rule scripts\auto-update.ps1
# keeps for update.log; that script stays standalone, so the worker has its own
# copy here and loads nothing of it: its Get-CoopFileSha256 runs on Get-FileHash,
# which a Windows PowerShell 5.1 started with pwsh 7's PSModulePath cannot
# load, and would have replaced this library's .NET one).
function Add-CoopBoundedLogLine([string]$File, [string]$Text, [int]$MaxBytes = 1048576) {
  $dir = Split-Path -Parent $File
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $Text + "`r`n"
  if ((Test-Path -LiteralPath $File -PathType Leaf) -and ((Get-Item -LiteralPath $File).Length + $line.Length -gt $MaxBytes)) {
    $bytes = [System.IO.File]::ReadAllBytes($File)
    $keep = [Math]::Floor($MaxBytes / 2)
    if ($bytes.Length -gt $keep) {
      $tail = New-Object byte[] $keep
      [Array]::Copy($bytes, $bytes.Length - $keep, $tail, 0, $keep)
      $text = $utf8.GetString($tail)
      $nl = $text.IndexOf("`n")
      if ($nl -ge 0) { $text = $text.Substring($nl + 1) }
      [System.IO.File]::WriteAllText($File, $text, $utf8)
    }
  }
  [System.IO.File]::AppendAllText($File, $line, $utf8)
}
# One line to <profile>\logs\tools-follow.log (kept under 1 MB). Fail-soft.
function Write-CoopToolsFollowLog([string]$Text) {
  try { Add-CoopBoundedLogLine (Get-CoopToolsFollowLogFile) $Text } catch { }
}
# The running processes as rows (Name, ProcessId, ExecutablePath, CommandLine):
# Win32_Process where it answers (Windows), else Get-Process (no command line).
function Get-CoopProcessRows {
  try { return @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Select-Object Name, ProcessId, ExecutablePath, CommandLine) } catch { }
  try { return @(Get-Process -ErrorAction Stop | Select-Object @{ n = 'Name'; e = { $_.ProcessName } }, @{ n = 'ProcessId'; e = { $_.Id } }, @{ n = 'ExecutablePath'; e = { $_.Path } }, @{ n = 'CommandLine'; e = { '' } }) } catch { return @() }
}
# The plan's pipx tools a running process holds open (Windows locks the files a
# process runs from, so a pipx reinstall over them fails or leaves a half-written
# environment): a tool when a process runs from its environment
# (<pipx venvs>\<tool>\...). Pure given $Processes rows (a fixture's fakes); by
# default Get-CoopProcessRows. Names, in the order asked.
function Get-CoopToolsInUse {
  param([string[]]$PipxTools = @(), $Processes = $null, [string]$VenvsDir = '')
  if ($null -eq $Processes) { $Processes = Get-CoopProcessRows }
  if (-not $VenvsDir) { $VenvsDir = Get-CoopPipxVenvsDir }
  $venvKey = ConvertTo-CoopPathKey $VenvsDir
  $busy = @()
  foreach ($p in @($Processes)) {
    if ($null -eq $p) { continue }
    try { if ($p.ProcessId -and ([int]$p.ProcessId -eq $PID)) { continue } } catch { }
    $exe = ConvertTo-CoopPathKey ([string]$p.ExecutablePath)
    foreach ($t in @($PipxTools)) {
      if (-not $t -or -not $venvKey -or -not $exe) { continue }
      if ($exe.StartsWith($venvKey + '\' + $t.ToLowerInvariant() + '\') -and ($busy -notcontains $t)) { $busy += $t }
    }
  }
  return @($busy)
}
function New-CoopToolsFollowRow([string]$Name, [bool]$Ok, [string]$Message, [bool]$Busy = $false) {
  return [pscustomobject]@{ Name = $Name; Ok = $Ok; Busy = $Busy; Message = $Message }
}
# The worker's work: the fleet plan's per-account tools (the pipx tools, the
# Fabric CLI), each through the same convergence function install and update run
# (Invoke-CoopPipxConverge with Sync-CoopToolLibraries inside it,
# Invoke-CoopFabricCliConverge then Sync-CoopFabricPythonPackages), independent
# of one another: one failure stops nothing else. A tool a running process holds
# is left alone, and what that means depends on whether it needs replacing (the
# judgement Get-CoopDriftedPythonTools makes, the one coop update makes, and the
# libraries injected into its environment against their pins,
# Get-CoopDriftedToolLibraries: pyodbc in coop-data-doc, fabric-cicd and pyodbc
# in the Fabric CLI, which its converge would bring along): a tool with all of
# that at its pin is ok as it is (a running tool is the common case, not a
# fault: the window's own MCP servers, a data_doc scan), a tool or a library of
# its behind the pin is reported busy and tried again later. The check runs per
# tool, right before its converge, so a tool started a moment ago is seen. Not here: Pi and the npm
# authoring tools (the package's bundled npm prefix carries them, machine-wide),
# the extension tree (the sync's), the ODBC driver (the installer's elevated
# step; doctor reports it), and no Python is installed (coop update's py/winget
# ladder needs a console). Returns rows @{ Name; Ok; Busy; Message }.
function Invoke-CoopToolsFollowConverge {
  $plan = Get-CoopFleetPlan
  $rows = @()
  $drifted = @(Get-CoopDriftedPythonTools | ForEach-Object { $_.Name })
  foreach ($tool in $plan.PythonTools) {
    if (@(Get-CoopToolsInUse -PipxTools @($tool.Name)).Count) {
      $libs = @(Get-CoopDriftedToolLibraries $tool.Name)
      if ($drifted -notcontains $tool.Name -and $libs.Count -eq 0) { $rows += New-CoopToolsFollowRow $tool.Name $true "$($tool.Name) $($tool.Pin) matches manifest (in use by a running process; left as it is)"; continue }
      $rows += New-CoopToolsFollowRow $tool.Name $false "$($tool.Name) is in use by a running process; skipped$(Format-CoopDriftedToolLibraries $libs)" $true; continue
    }
    $r = $null
    try { $r = Invoke-CoopPipxConverge -Package $tool.Name -Pin $tool.Pin -Edge $false -Force $false } catch { $r = Coop-UnitResult $false "$($tool.Name): $($_.Exception.Message)" }
    $rows += New-CoopToolsFollowRow $tool.Name ([bool]$r.ok) ([string]$r.msg)
  }
  if ($plan.Fabric) {
    $fab = $plan.Fabric
    if (@(Get-CoopToolsInUse -PipxTools @($fab.Name)).Count) {
      $libs = @(Get-CoopDriftedToolLibraries $fab.Name)
      if ($drifted -notcontains $fab.Name -and $libs.Count -eq 0) { $rows += New-CoopToolsFollowRow $fab.Name $true "Microsoft Fabric CLI $($fab.Pin) matches manifest (in use by a running process; left as it is)" }
      else { $rows += New-CoopToolsFollowRow $fab.Name $false "the Microsoft Fabric CLI is in use by a running process; skipped$(Format-CoopDriftedToolLibraries $libs)" $true }
    }
    else {
      $fabricPlan = Get-CoopFabricPipxPlan
      if (-not $fabricPlan) { $rows += New-CoopToolsFollowRow $fab.Name $false 'Microsoft Fabric CLI needs Python 3.10-3.13 (coop update installs one)' }
      else {
        $r = $null
        try { $r = Invoke-CoopFabricCliConverge -Package $fab.Name -Pin $fab.Pin -Edge $false -Force $false -Python ([string]$fabricPlan.Python) -FetchPython ([string]$fabricPlan.FetchFlag) -Command 'coop update' } catch { $r = Coop-UnitResult $false "$($fab.Name): $($_.Exception.Message)" }
        $rows += New-CoopToolsFollowRow $fab.Name ([bool]$r.ok) ([string]$r.msg)
        if ($r.ok -and (Get-CoopPipxToolVersion $fab.Name)) {
          $libsOk = $false
          try { $libsOk = [bool](Sync-CoopFabricPythonPackages $false) } catch { $libsOk = $false }
          $rows += New-CoopToolsFollowRow 'Fabric Python runtime' $libsOk $(if ($libsOk) { 'fabric-cicd and pyodbc at their pins' } else { 'the Fabric Python runtime (fabric-cicd, pyodbc) did not converge' })
        }
      }
    }
  }
  return @($rows)
}
# One worker run (scripts\tools-follow.ps1 -Run): under the profile's mutex,
# record running with this pid, converge, record the outcome; on a clean outcome,
# when this version's sync already ran for the account, the setup marker too
# (the account then matches the package: nothing pending). Returns the
# result: 'clone', 'first-run' (nothing recorded for the account: the window's
# first launch installs everything once, and a record from here would make it
# take a sync for that setup), 'current' (the marker or the record carries this
# package's tool pins), 'running' (another worker holds the mutex or is alive),
# 'ok', 'failed' or 'busy'.
function Invoke-CoopToolsFollowRun {
  if (-not ($script:CoopBundledRuntime -and (Test-CoopMachineInstall))) { return 'clone' }
  $want = Get-CoopBundledSetupStamp
  if (-not $want) { return 'current' }
  $done = Get-CoopBundledSetupDoneStamp
  if (-not $done) { return 'first-run' }
  if ((Get-CoopStampToolsKey $done) -eq (Get-CoopStampToolsKey $want)) { return 'current' }
  $mutex = Lock-CoopToolsFollow
  if (-not $mutex) { return 'running' }
  try { return (Invoke-CoopToolsFollowRunLocked $want) } finally { Unlock-CoopToolsFollow $mutex }
}
function Invoke-CoopToolsFollowRunLocked([string]$want) {
  $state = Get-CoopToolsFollowState
  $wantTools = Get-CoopStampToolsKey $want
  $attempts = 1
  if ($state -and ((Get-CoopToolsFollowRecordTools $state) -eq $wantTools)) {
    if ([string]$state.result -eq 'ok') { return 'current' }
    $statePid = Get-CoopToolsFollowPid $state
    if ([string]$state.result -eq 'running' -and ($statePid -ne 0) -and ($statePid -ne $PID) -and (Test-CoopToolsFollowWorkerAlive $state)) { return 'running' }
    try { $attempts = [Math]::Max(1, [int]$state.attempts) } catch { $attempts = 1 }
    # The launch that started this worker counted the attempt; a worker run by hand counts its own.
    if ([string]$state.result -ne 'running') { $attempts++ }
  }
  $myStart = 0
  try { $myStart = (New-Object System.DateTimeOffset([System.Diagnostics.Process]::GetCurrentProcess().StartTime)).ToUnixTimeSeconds() } catch { $myStart = 0 }
  $record = [ordered]@{
    schema_version = 1; stamp = $want; tools = $wantTools; version = [string]$script:CoopVersion; result = 'running'
    pid = $PID; pid_started = $myStart; started = (Get-Date).ToString('o'); finished = ''; attempts = $attempts; pending = @(); reported = $false
  }
  Write-CoopToolsFollowState $record
  Write-CoopToolsFollowLog "started for coop $($script:CoopVersion) ($want), attempt $attempts"
  $rows = @()
  try { $rows = @(Invoke-CoopToolsFollowConverge) } catch { $rows = @(New-CoopToolsFollowRow 'tools' $false "the run stopped: $($_.Exception.Message)") }
  # A plan with nothing in it is not a clean run: the manifest names tools for every
  # account, so none read means the manifest could not be read. Recorded, retried.
  if ($rows.Count -eq 0) { $rows = @(New-CoopToolsFollowRow 'tools' $false 'nothing to converge: the release manifest named no tool for this account (could it not be read?)') }
  $pending = @()
  $busyCount = 0
  foreach ($row in $rows) {
    Write-CoopToolsFollowLog ("{0}: {1} {2}" -f $row.Name, $(if ($row.Ok) { 'ok' } elseif ($row.Busy) { 'busy' } else { 'failed' }), $row.Message)
    if (-not $row.Ok) { $pending += "$($row.Name): $($row.Message)"; if ($row.Busy) { $busyCount++ } }
  }
  $result = if ($pending.Count -eq 0) { 'ok' } elseif ($busyCount -eq $pending.Count) { 'busy' } else { 'failed' }
  $record['result'] = $result
  $record['pending'] = @($pending)
  $record['finished'] = (Get-Date).ToString('o')
  Write-CoopToolsFollowState $record
  if ($result -eq 'ok') {
    # The tools are the marker's one half; the version's sync (the window's
    # launch, coop update) is the other, and the marker is written by whichever
    # finishes second (Resolve-CoopBundledSetupAction when it is the sync).
    Reset-CoopLaunchPiVersion
    if (-not (Test-CoopBundledSyncPending)) { Set-CoopBundledSetupDone }
  }
  Write-CoopToolsFollowLog "finished: $result ($($rows.Count) component(s), $($pending.Count) behind)"
  return $result
}
# The `coop update --check` row for this account's tools on a machine install.
function Get-CoopToolsFollowCheckLine {
  $plan = Get-CoopToolsFollowLaunchPlan
  switch ($plan.Action) {
    'current' { return "at this package's pins (version $($script:CoopVersion)); coop update refreshes the extensions and settings" }
    'due' { return "behind this package's pins; coop updates them by itself at the next coop launch, in the background; coop update does it now" }
    'running' { return "being updated right now (started $(Format-CoopToolsFollowClock $plan.State.started)); check again in a few minutes" }
    'wait' { return "behind this package's pins; $(Get-CoopToolsFollowNote); coop update does it now" }
    'first-run' { return "not set up for this account yet; the coop window's first launch does it, or now: coop update" }
    'off' { return 'automatic updates are off in this environment (COOP_NO_TOOLS_FOLLOW); coop update does it now' }
  }
  return 'not a machine install'
}
# The one phrase doctor's "older than manifest" rows and `coop update --check`
# add on a machine install: what coop does about it by itself. '' elsewhere, and
# when nothing is pending.
function Get-CoopToolsFollowNote {
  try {
    $plan = Get-CoopToolsFollowLaunchPlan
    switch ($plan.Action) {
      'due' { return 'on this machine''s install coop updates this account''s tools by itself at the next coop launch' }
      'running' { return (Get-CoopToolsFollowBusyLine $plan.State) }
      'wait' {
        $since = ConvertTo-CoopToolsFollowTime $plan.State.finished
        if ($null -eq $since) { $since = ConvertTo-CoopToolsFollowTime $plan.State.started }
        $retry = if ($null -ne $since) { $since.AddMinutes((Get-CoopToolsFollowRetryMinutes $plan.State)) } else { $null }
        return "coop's automatic tool update at $(Format-CoopToolsFollowClock $plan.State.started) did not finish ($(Get-CoopToolsFollowPendingText $plan.State 100)); it tries again at a coop launch after $(Format-CoopToolsFollowClock $retry)"
      }
      'first-run' { return 'this account''s tools are set up by the coop window''s first launch, or now by coop update' }
    }
  } catch { }
  return ''
}
# npm's global package root inside the bundled prefix (npm's own layout:
# <prefix>\node_modules on Windows, <prefix>/lib/node_modules elsewhere).
function Get-CoopBundledNpmRoot {
  if (-not $script:CoopBundledRuntime) { return '' }
  $prefix = Join-Path $script:CoopBundledRuntime ([string]$script:CoopBundledRuntimeInfo.npm.prefix)
  if ($env:OS -eq 'Windows_NT') { return (Join-Path $prefix 'node_modules') }
  return (Join-Path $prefix 'lib/node_modules')
}

# --- One install per machine (master plan F3; Aaron 2026-10-20) ---------------
# The coop window package installs once per machine (electron-builder's NSIS
# per-machine installer under %ProgramFiles%\coop, one administrator prompt) and
# every Windows account shares it; each account's data stays in its own
# %USERPROFILE%\.coop. scripts\machine-install.ps1, run elevated by the installer,
# writes runtime\machine-install.json beside coop-runtime.json (the marker the
# helpers below read), the machine shim <app>\bin\coop.cmd on the machine PATH
# and the "coop update" scheduled task, which runs scripts\auto-update.ps1 as
# SYSTEM and keeps %ProgramData%\coop\update-state.json. Vocabulary everywhere
# coop speaks: "this machine" (%ProgramData%\coop and the program under
# %ProgramFiles%\coop), "this client" (%USERPROFILE%\.coop), "the repository"
# (<repo>\.coop).
function Get-CoopBundledRuntimeDir {
  if ($script:CoopBundledRuntime) { return $script:CoopBundledRuntime }
  if ($env:COOP_BUNDLED_RUNTIME) { return [string]$env:COOP_BUNDLED_RUNTIME }
  return (Join-Path (Split-Path -Parent $script:CoopRoot) 'runtime')
}
function Get-CoopMachineInstallMarker { return (Join-Path (Get-CoopBundledRuntimeDir) 'machine-install.json') }
# The marker's content (schema_version 1: install_dir, version, installed_at), or
# $null when this coop is not a machine install or the marker is unreadable.
function Get-CoopMachineInstallInfo {
  $marker = Get-CoopMachineInstallMarker
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return $null }
  try {
    $info = Get-Content -LiteralPath $marker -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    if ($info -and $info.schema_version -eq 1) { return $info }
  } catch { }
  return $null
}
# The package root <app> (two levels above the snapshot <app>\resources\coop).
function Get-CoopPackageRoot { return (Split-Path -Parent (Split-Path -Parent $script:CoopRoot)) }
function Test-CoopUnderProgramFiles([string]$Path) {
  if (-not $Path) { return $false }
  foreach ($name in @('ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)')) {
    $pf = [Environment]::GetEnvironmentVariable($name)
    if ($pf -and (Test-CoopPathInside -Path $Path -Root $pf)) { return $true }
  }
  return $false
}
# This coop is the machine install: the marker is there, or the checkout sits
# under %ProgramFiles% (an installer that could not write the marker).
function Test-CoopMachineInstall {
  if ($null -ne (Get-CoopMachineInstallInfo)) { return $true }
  return (Test-CoopUnderProgramFiles $script:CoopRoot)
}
# Where coop is installed: 'machine' (this machine), 'account' (the per-user
# window package: this account only), 'clone' (a git checkout, a developer's) or
# 'copy' (a zip or shared-drive copy).
function Get-CoopInstallKind {
  if (Test-CoopMachineInstall) { return 'machine' }
  if (Test-CoopBundledRuntime) { return 'account' }
  if (Test-CoopGitCheckout $script:CoopRoot) { return 'clone' }
  return 'copy'
}
# The update task's state (scripts\auto-update.ps1): %ProgramData%\coop\update-state.json.
function Get-CoopUpdateStateFile { return (Join-Path (Get-CoopMachineProfileDir) 'update-state.json') }
function Get-CoopUpdateState {
  $file = Get-CoopUpdateStateFile
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $null }
  try {
    $state = Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    if ($state -and $state.schema_version -eq 1) { return $state }
  } catch { }
  return $null
}
# Is $Candidate a newer x.y.z than $Than? $false when either is not a version.
function Test-CoopVersionNewer([string]$Candidate, [string]$Than) {
  try { return ([version]$Candidate -gt [version]$Than) } catch { return $false }
}
# A time from the state file as "yyyy-MM-dd HH:mm" (pwsh 7's ConvertFrom-Json
# hands a DateTime, Windows PowerShell 5.1 the ISO string), or $Default.
function Format-CoopUpdateTime($Value, [string]$Default = 'never') {
  if ($null -eq $Value -or [string]$Value -eq '') { return $Default }
  try { return ([datetime]$Value).ToString('yyyy-MM-dd HH:mm') } catch { return [string]$Value }
}
# The doctor row for where coop is installed. @{ Level ('ok'|'warn'); Message; Hint }.
function Get-CoopInstallDoctorRow {
  $kind = Get-CoopInstallKind
  $ver = [string]$script:CoopVersion
  if ($kind -eq 'machine') {
    $state = Get-CoopUpdateState
    $detail = 'updates itself (no run yet)'
    if ($state) {
      $last = Format-CoopUpdateTime $state.last_run
      $installed = if ($state.installed_version) { [string]$state.installed_version } else { $ver }
      $detail = "updates itself (last run $last, installed $installed, result: $($state.last_result))"
    }
    $msg = "install: this machine ($(Get-CoopPackageRoot)), version $ver, $detail"
    if ($state -and ([string]$state.last_result).StartsWith('failed')) {
      return @{ Level = 'warn'; Message = $msg; Hint = "see $(Join-Path (Get-CoopMachineProfileDir) 'logs\update.log'); the task retries within the hour" }
    }
    return @{ Level = 'ok'; Message = $msg; Hint = '' }
  }
  if ($kind -eq 'account') {
    return @{ Level = 'ok'; Message = "install: this account only ($(Get-CoopPackageRoot)), version $ver; the installer from https://github.com/kabukisensei/coop-agent/releases/latest, run once by an administrator, installs coop for every account on this machine and keeps it updated"; Hint = '' }
  }
  if ($kind -eq 'clone') {
    return @{ Level = 'ok'; Message = "install: developer clone ($($script:CoopRoot)), version $ver; coop update moves it to the newest release"; Hint = '' }
  }
  return @{ Level = 'ok'; Message = "install: a copy of coop-agent ($($script:CoopRoot)), version $ver"; Hint = '' }
}
# What `coop update` says on a machine install: the update task does the work.
# The task's last result rides along, so "waiting: coop is open" or a failure is
# not hidden behind "installed <old version>" (a client VM, 2026-11-12: coop
# update said "installed 0.40.1" a day after 0.41.0 shipped and then only
# refreshed 0.40.1).
function Get-CoopMachineUpdateSummary {
  $state = Get-CoopUpdateState
  $checked = if ($state) { Format-CoopUpdateTime $state.last_run 'not yet' } else { 'not yet' }
  $installed = if ($state -and $state.installed_version) { [string]$state.installed_version } else { [string]$script:CoopVersion }
  $line = "This coop updates itself (this machine): last checked $checked, installed $installed"
  if ($state -and $state.last_result) { $line += " (task: $([string]$state.last_result))" }
  return $line
}
# The newest coop-agent release's x.y.z for `coop update` on a machine install:
# COOP_AUTO_UPDATE_LATEST (the tests), else github.com (the API's latest-release
# record, else the /releases/latest redirect: the lookup scripts\auto-update.ps1
# makes, which stays standalone), else what the task last saw. '' when nothing
# answers. COOP_SKIP_UPDATE_CHECK=1 skips github.com.
function Get-CoopNewestReleaseVersion($State = $null) {
  if ($env:COOP_AUTO_UPDATE_LATEST) { return [string]$env:COOP_AUTO_UPDATE_LATEST }
  $fromState = ''
  if ($State -and $State.latest_version) { $fromState = [string]$State.latest_version }
  if ($env:COOP_SKIP_UPDATE_CHECK -eq '1') { return $fromState }
  $repo = 'kabukisensei/coop-agent'
  $headers = @{ 'User-Agent' = 'coop-update' }
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  try {
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -UseBasicParsing -Headers $headers -TimeoutSec 15 -ErrorAction Stop
    if ([string]$rel.tag_name -match '^v(\d+\.\d+\.\d+)$') { return $Matches[1] }
  } catch { }
  try {
    $location = ''
    try {
      $r = Invoke-WebRequest -Uri "https://github.com/$repo/releases/latest" -UseBasicParsing -MaximumRedirection 0 -Headers $headers -TimeoutSec 15 -ErrorAction Stop
      $location = [string]$r.Headers['Location']
    } catch {
      $resp = $_.Exception.Response
      if ($resp) { try { $location = [string]$resp.Headers['Location'] } catch { $location = '' } }
      if (-not $location -and $resp -and $resp.Headers) { try { $location = [string]$resp.Headers.Location } catch { } }
    }
    if ($location -match '/releases/tag/v(\d+\.\d+\.\d+)$') { return $Matches[1] }
  } catch { }
  return $fromState
}
# The processes this account can see running from the install folder (the
# check the task makes before it installs; another account's are hidden from a
# standard account). Names, '' entries dropped.
function Get-CoopInstallProcessNames([string]$InstallDir) {
  $root = ([string]$InstallDir).Trim().TrimEnd('\', '/')
  if (-not $root) { return @() }
  $procs = @()
  try { $procs = @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Select-Object Name, ExecutablePath) } catch {
    try { $procs = @(Get-Process -ErrorAction Stop | Select-Object @{ n = 'Name'; e = { $_.ProcessName } }, @{ n = 'ExecutablePath'; e = { $_.Path } }) } catch { $procs = @() }
  }
  $names = @()
  foreach ($p in $procs) {
    $exe = [string]$p.ExecutablePath
    if (-not $exe) { continue }
    if ($exe.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase) -or $exe.StartsWith($root + '/', [System.StringComparison]::Ordinal)) {
      $name = if ($p.Name) { [string]$p.Name } else { [System.IO.Path]::GetFileName($exe) }
      if ($name -and ($names -notcontains $name)) { $names += $name }
    }
  }
  return @($names)
}
# What `coop update` adds on a machine install when a newer release is out than
# the one installed (pure; @() when none is): why the task has not installed it
# and how to get it now. $Started: the update task was started just now.
function Get-CoopMachineUpdateNews {
  param([string]$Installed, [string]$Latest, $State, [string[]]$OpenNames = @(), [string]$TaskName = 'coop update', [switch]$Started)
  if (-not (Test-CoopVersionNewer $Latest $Installed)) { return @() }
  $page = "https://github.com/kabukisensei/coop-agent/releases/tag/v$Latest"
  $result = if ($State) { [string]$State.last_result } else { '' }
  $open = @($OpenNames | Where-Object { $_ })
  $lines = @("coop v$Latest is out; this machine still has v$Installed. The update task installs it for every account; coop update does not install it itself.")
  if ($open.Count -gt 0) {
    $lines += "coop is open ($($open -join ', ')): the update task waits until every coop window and coop terminal is closed, in every account on this machine."
  } elseif ($result -like 'waiting*') {
    $lines += "The task's last run waited because coop was open ($result). Close every coop window and coop terminal, in every account on this machine."
  } elseif ($result -like 'failed*') {
    $lines += "The task's last run failed: $(($result -replace '^failed:\s*', '').Trim()) (log: $(Join-Path (Get-CoopMachineProfileDir) 'logs\update.log'))."
  } else {
    $lines += 'The task has not tried this release yet.'
  }
  if ($Started) {
    $lines += "Started the `"$TaskName`" task now; it installs v$Latest once coop is closed everywhere."
  } else {
    $lines += "It tries again every hour and at each Windows sign-in. To install it now: run the installer from $page, or ask an administrator to run: schtasks /Run /TN `"$TaskName`""
  }
  return @($lines)
}
# Is this PowerShell an elevated administrator? $false off Windows.
function Test-CoopProcessElevated {
  if ([System.IO.Path]::DirectorySeparatorChar -ne '\') { return $false }
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}
# --- coop at Windows sign-in (`coop startup`) ---------------------------------
# One value in the account's Run key starts scripts\sign-in.ps1 from this coop at
# every Windows sign-in: it waits for a newer release to install, checks the
# Azure sign-in, then opens the window (Aaron 2026-11-04). On by default on a
# machine install: a launch turns it on once for the account unless the account
# opted out (`coop startup off` leaves <profile>\startup-off, which `coop startup
# on` removes), so an update never turns it back on.
$script:CoopStartupRunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$script:CoopStartupValueName = 'coop at sign-in'
# The Run value: the built-in powershell.exe (never a process from the install
# folder, which would make the update task wait) running this coop's sign-in.ps1
# in a normal console window, so the account sees coop starting, and updating
# when it is (Aaron 2026-11-09; until 0.40.0 it started minimized).
function Get-CoopStartupCommand([string]$PowerShellExe, [string]$Root) {
  # String concatenation, not Join-Path: the tests render Windows paths on any OS.
  $file = $Root.TrimEnd('\') + '\scripts\sign-in.ps1'
  return ('"' + $PowerShellExe + '" -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Normal -File "' + $file + '"')
}
# An account's entry written by an older release of THIS coop (the same
# sign-in.ps1, other flags): a launch brings it to the current command. Another
# checkout's entry, or none, is left alone.
function Test-CoopStartupEntryStale([string]$Entry, [string]$Wanted) {
  if (-not $Entry -or -not $Wanted -or ($Entry -eq $Wanted)) { return $false }
  if (-not ($Wanted -match '-File "([^"]+)"$')) { return $false }
  $file = $Matches[1]
  return ($Entry -match ('(?i)-File "' + [regex]::Escape($file) + '"$'))
}
# The account's current Run value for coop, or ''.
function Get-CoopStartupEntry {
  try {
    $item = Get-ItemProperty -LiteralPath $script:CoopStartupRunKey -Name $script:CoopStartupValueName -ErrorAction Stop
    return [string]$item.($script:CoopStartupValueName)
  } catch { return '' }
}

function Get-CoopStartupPowerShell { return (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') }
function Get-CoopStartupOptOutFile { return (Join-Path (Get-CoopProfileDir) 'startup-off') }
# Write the account's Run value (throws on failure).
function Set-CoopStartupEntry([string]$Value) {
  if (-not (Test-Path -LiteralPath $script:CoopStartupRunKey)) { New-Item -Path $script:CoopStartupRunKey -Force | Out-Null }
  Set-ItemProperty -LiteralPath $script:CoopStartupRunKey -Name $script:CoopStartupValueName -Value $Value -ErrorAction Stop
}
# Does a launch turn it on by itself? Only on Windows, on a machine install (a
# developer clone's sign-in would move its checkout), when the account has no
# entry and did not opt out, and never on a CI runner or for a sandboxed profile
# ($Skip): the Run key is the real account's, whatever HOME a test set.
function Test-CoopStartupDefaultWanted([bool]$Windows, [bool]$Machine, [string]$Entry, [bool]$OptedOut, [bool]$Skip) {
  return ($Windows -and $Machine -and -not $Entry -and -not $OptedOut -and -not $Skip)
}
# A CI runner, or a profile other than this Windows account's own ~\.coop (a
# test's HOME or COOP_DIR).
function Test-CoopStartupDefaultSkipped {
  if ($env:CI -eq 'true') { return $true }
  $real = [Environment]::GetFolderPath('UserProfile')
  if (-not $real) { return $true }
  $want = [System.IO.Path]::GetFullPath((Join-Path $real '.coop')).TrimEnd('\', '/')
  $have = [System.IO.Path]::GetFullPath((Get-CoopProfileDir)).TrimEnd('\', '/')
  return (-not [string]::Equals($want, $have, [System.StringComparison]::OrdinalIgnoreCase))
}
# At launch: the default, once per account, with one line saying how to stop it.
# Fail-soft: never stops a launch.
function Enable-CoopStartupDefault {
  try {
    $optedOut = Test-Path -LiteralPath (Get-CoopStartupOptOutFile)
    $entry = Get-CoopStartupEntry
    $wanted = Get-CoopStartupCommand (Get-CoopStartupPowerShell) $script:CoopRoot
    if ($env:OS -eq 'Windows_NT' -and (Test-CoopStartupEntryStale $entry $wanted)) { Set-CoopStartupEntry $wanted; return }
    if (-not (Test-CoopStartupDefaultWanted ($env:OS -eq 'Windows_NT') (Test-CoopMachineInstall) $entry $optedOut (Test-CoopStartupDefaultSkipped))) { return }
    Set-CoopStartupEntry $wanted
    Coop-Notice 'coop now opens ready when you sign in to Windows (the newest coop, the Azure sign-in, then the window). To stop that: coop startup off'
  } catch { }
}

# The per-account marker of the version this account last launched.
function Get-CoopLastSeenVersionFile { return (Join-Path (Get-CoopProfileDir) 'last-seen-version') }
# Claim before printing so two simultaneous launches cannot announce a version
# twice. Each kind of notice has its own per-account claim.
function New-CoopUpdateNoticeClaim([ValidateSet('ready', 'updated', 'nudge')][string]$Kind, [string]$Version) {
  if ($Version -notmatch '^\d+\.\d+\.\d+$') { return $false }
  $claim = $null
  try {
    $dir = Join-Path (Get-CoopProfileDir) 'update-notices' -ErrorAction Stop
    $claim = Join-Path $dir "$Kind-$Version" -ErrorAction Stop
    [void][IO.Directory]::CreateDirectory($dir)
    $file = [IO.File]::Open($claim, 'CreateNew', 'Write', 'None')
    $file.Dispose()
    return $true
  } catch {
    # An existing claim belongs to another launch. If storage failed, show the notice.
    return (-not [IO.File]::Exists($claim))
  }
}
# Only a recorded release followed by a newer release is an installed update.
function Test-CoopInstalledUpdate([string]$Installed, [string]$LastSeen) {
  $release = '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
  return ($LastSeen -match $release -and $Installed -match $release -and (Test-CoopVersionNewer $Installed $LastSeen))
}
# The launch lines about updates, pure: the installed version changed since this
# account's last launch, and an update waiting for coop to close. @() otherwise.
function Get-CoopUpdateLines {
  param([string]$Installed, [string]$LastSeen, $State, [string]$ReleaseUrl = '', [switch]$Brief)
  $lines = @()
  if (Test-CoopInstalledUpdate $Installed $LastSeen) {
    $url = if ($ReleaseUrl) { $ReleaseUrl } else { "https://github.com/kabukisensei/coop-agent/releases/tag/v$Installed" }
    $line = "coop updated to v$Installed (this machine): $url."
    if (-not $Brief) { $line += " Your client's sessions and settings are unchanged." }
    $lines += $line
  }
  if ($State -and $State.pending_version -and (([string]$State.last_result) -like 'waiting*') -and (Test-CoopVersionNewer ([string]$State.pending_version) $Installed)) {
    $lines += "An update to v$($State.pending_version) is ready; it installs within the hour after coop closes."
  }
  return @($lines)
}
# On a machine install: the console lines (and the window's notices, through the
# warn sink) about an update that installed since this account's last launch, or
# one waiting; then the per-account marker moves to this version. Fail-soft and
# silent on the account's very first launch (nothing to compare with).
function Write-CoopUpdateLines {
  param([switch]$DeferInstalled)
  if (-not (Test-CoopMachineInstall)) { return }
  try {
    $file = Get-CoopLastSeenVersionFile
    $seen = ''
    $unread = $false
    # A history that exists but cannot be read now stays for a later launch.
    try { $seen = ([IO.File]::ReadAllText($file)).Trim() } catch { $unread = [IO.File]::Exists($file) }
    $state = Get-CoopUpdateState
    $url = ''
    $installed = [string]$script:CoopVersion
    # The task may already be linking to the next release while it waits.
    if ($state -and ([string]$state.installed_version -eq $installed) -and
        ([string]$state.release_url).EndsWith("/releases/tag/v$installed", [StringComparison]::Ordinal)) {
      $url = [string]$state.release_url
    }
    $lines = @(Get-CoopUpdateLines -Installed $installed -LastSeen $seen -State $state -ReleaseUrl $url -Brief)
    $changed = Test-CoopInstalledUpdate $installed $seen
    $pending = $state -and ([string]$state.last_result -like 'waiting*') -and (Test-CoopVersionNewer ([string]$state.pending_version) $installed)
    if ($pending -and (New-CoopUpdateNoticeClaim 'ready' $state.pending_version)) {
      Coop-Notice $lines[-1]
      # Keep the installed notice eligible for the next launch.
      if ($changed) { return }
    } elseif ($changed) {
      if ($DeferInstalled) { return }
      if (New-CoopUpdateNoticeClaim 'updated' $installed) { Coop-Notice $lines[0] }
    }
    if (-not $unread -and $seen -ne [string]$script:CoopVersion) {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
      [System.IO.File]::WriteAllText($file, [string]$script:CoopVersion)
    }
  } catch { }
}

function Coop-ManifestGet([string]$Key, [string]$Default = '') {
  try {
    $m = Get-Content -LiteralPath $script:CoopReleaseManifest -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $parts = $Key -split '\.'
    $v = $m
    foreach ($p in $parts) { if ($v -is [System.Collections.IDictionary]) { $v = $v[$p] } elseif ($v -and $v.PSObject.Properties[$p]) { $v = $v.$p } else { return $Default } }
    if ($null -eq $v) { return $Default }
    return [string]$v
  } catch { return $Default }
}

function Coop-ManifestObjectGet([string]$Object, [string]$Key, [string]$Default = '') {
  try {
    $m = Get-Content -LiteralPath $script:CoopReleaseManifest -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $o = $m.PSObject.Properties[$Object].Value
    $p = $o.PSObject.Properties[$Key]
    if ($null -eq $p -or $null -eq $p.Value) { return $Default }
    return [string]$p.Value
  } catch { return $Default }
}
function Coop-ManifestExtensionSpec([string]$Package) { $v = Coop-ManifestObjectGet 'extensions' $Package; if ($v) { return "npm:${Package}@${v}" }; return '' }
function Coop-ManifestPythonSpec([string]$Package) { $v = Coop-ManifestObjectGet 'python_tools' $Package; if ($v) { return "${Package}==${v}" }; return '' }
function Coop-ManifestNpmToolSpec([string]$Package) { $v = Coop-ManifestObjectGet 'npm_tools' $Package; if ($v) { return "${Package}@${v}" }; return '' }

# Every installed version `pi list` reports for one managed extension. Only real
# package specs count: an extension's install path also contains its name (and
# often a version), and counting those lines made one installed version read as
# ambiguous — which failed the fleet-pin proof closed for a correct machine.
# The name is exact-matched, so `pi-mcp-adapter-tools` is never mistaken for
# `pi-mcp-adapter`. `pi list` lines look like:
#   npm:pi-mcp-adapter@2.10.0
#     C:\...\npm\node_modules\pi-mcp-adapter
function Get-CoopPiExtensionVersions([string]$PiList, [string]$Package) {
  if (-not $Package -or -not $PiList) { return @() }
  $text = ($PiList -split "`r?`n") -join "`n"
  $core = '(?:0|[1-9][0-9]*)'
  $identifier = '(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)'
  $prerelease = "-$identifier(?:\.$identifier)*"
  $build = '\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*'
  $semver = "$core\.$core\.$core(?:$prerelease)?(?:$build)?"
  $pattern = "^\s*(?:npm:)?$([regex]::Escape($Package))@(?<ver>$semver)\s*$"
  $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  $versions = @()
  foreach ($match in [regex]::Matches($text, $pattern, 'Multiline')) {
    $version = $match.Groups['ver'].Value
    if ($seen.Add($version)) { $versions += $version }
  }
  return @($versions)
}

function Coop-ManifestKeys([string]$Key) {
  try {
    $m = Get-Content -LiteralPath $script:CoopReleaseManifest -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $parts = $Key -split '\.'
    $v = $m
    foreach ($p in $parts) { if ($v -is [System.Collections.IDictionary]) { $v = $v[$p] } elseif ($v -and $v.PSObject.Properties[$p]) { $v = $v.$p } else { return @() } }
    if ($v -is [System.Collections.IDictionary]) { return $v.Keys }
    if ($v -and $v.PSObject.Properties) { return @($v.PSObject.Properties.Name) }
    return @()
  } catch { return @() }
}

# --- Fleet plan: the one manifest-driven list of what coop installs -----------
# Every lifecycle script (install, update, sync, uninstall, doctor --fix) reads
# this plan instead of carrying its own copy of the fleet (master plan S2, #222).
# Pins come from config/release-manifest.json. -Edge drops the Pi and tool pins
# (an unpinned spec means upstream latest); extensions stay pinned regardless,
# because sync has no --edge. fabric-cicd and pyodbc are libraries injected into
# the Fabric CLI environment (Sync-CoopFabricPythonPackages), not standalone
# tools, and powerbi-desktop-bridge needs Power BI Desktop, so it is a
# Windows-only npm tool. Returns
#   @{ PiPackage; PiPin; PiSpec; Extensions; PythonTools; Fabric; FabricRuntime; NpmTools }
# where every Extensions / PythonTools / NpmTools row (and Fabric, $null under
# -NoFabric) is @{ Name; Pin; Spec }. An npm tool without a pin has Spec '' in
# normal mode: it fails to converge rather than falling back to npm's latest.
$script:CoopFabricCliPackage = 'ms-fabric-cli'
$script:CoopFabricRuntimeLibraries = @('fabric-cicd', 'pyodbc')
$script:CoopWindowsOnlyNpmTools = @('@microsoft/powerbi-desktop-bridge-cli')
function Get-CoopFleetPlan {
  param([switch]$Edge, [switch]$NoFabric)
  $piPackage = Coop-ManifestGet -Key 'pi.package' -Default '@earendil-works/pi-coding-agent'
  $piPin = Coop-ManifestGet -Key 'pi.version'
  $piSpec = if (-not $Edge -and $piPin) { "${piPackage}@${piPin}" } else { $piPackage }
  $extensions = @()
  foreach ($name in @(Coop-ManifestKeys 'extensions')) {
    $extensions += [pscustomobject]@{ Name = [string]$name; Pin = [string](Coop-ManifestObjectGet 'extensions' $name); Spec = [string](Coop-ManifestExtensionSpec $name) }
  }
  $pythonTools = @()
  $fabric = $null
  foreach ($name in @(Coop-ManifestKeys 'python_tools')) {
    if ($script:CoopFabricRuntimeLibraries -contains $name) { continue }
    $pin = [string](Coop-ManifestObjectGet 'python_tools' $name)
    # A tool that is not on PyPI (python_tool_sources) has no "latest": its pin is the release.
    $source = Get-CoopPythonToolSource $name
    $spec = if ((-not $Edge -or $source) -and $pin) { "${name}==${pin}" } else { [string]$name }
    $row = [pscustomobject]@{ Name = [string]$name; Pin = $pin; Spec = $spec; Source = $(if ($source) { "$($source.Repo) $($source.Tag)" } else { '' }) }
    if ($name -eq $script:CoopFabricCliPackage) { if (-not $NoFabric) { $fabric = $row } }
    else { $pythonTools += $row }
  }
  $npmTools = @()
  foreach ($name in @(Coop-ManifestKeys 'npm_tools')) {
    if (($script:CoopWindowsOnlyNpmTools -contains $name) -and ($env:OS -ne 'Windows_NT')) { continue }
    $pin = [string](Coop-ManifestObjectGet 'npm_tools' $name)
    $spec = if ($Edge) { [string]$name } elseif ($pin) { "${name}@${pin}" } else { '' }
    $npmTools += [pscustomobject]@{ Name = [string]$name; Pin = $pin; Spec = $spec }
  }
  return [pscustomobject]@{
    PiPackage     = [string]$piPackage
    PiPin         = [string]$piPin
    PiSpec        = [string]$piSpec
    Extensions    = @($extensions)
    PythonTools   = @($pythonTools)
    Fabric        = $fabric
    FabricRuntime = @($script:CoopFabricRuntimeLibraries)
    NpmTools      = @($npmTools)
  }
}

function Coop-VersionLessThan([string]$A, [string]$B) {
  if (-not $A -or -not $B) { return $false }
  $aParts = @($A -replace '^v','' -split '\.' | Select-Object -First 3 | ForEach-Object { [int]($_ -replace '[^0-9].*$','') })
  $bParts = @($B -replace '^v','' -split '\.' | Select-Object -First 3 | ForEach-Object { [int]($_ -replace '[^0-9].*$','') })
  for ($i = 0; $i -lt 3; $i++) { $av = if ($i -lt $aParts.Count) { $aParts[$i] } else { 0 }; $bv = if ($i -lt $bParts.Count) { $bParts[$i] } else { 0 }; if ($av -lt $bv) { return $true }; if ($av -gt $bv) { return $false } }
  return $false
}

function Coop-MinorNewer([string]$A, [string]$B) {
  if (-not $A -or -not $B) { return $false }
  $aParts = @($A -replace '^v','' -split '\.' | ForEach-Object { $_ -replace '[^0-9].*$','' })
  $bParts = @($B -replace '^v','' -split '\.' | ForEach-Object { $_ -replace '[^0-9].*$','' })
  if ($aParts.Count -lt 2 -or $bParts.Count -lt 2) { return $false }
  $aMaj = [int]$aParts[0]; $aMin = [int]$aParts[1]; $bMaj = [int]$bParts[0]; $bMin = [int]$bParts[1]
  return ($aMaj -gt $bMaj) -or (($aMaj -eq $bMaj) -and ($aMin -gt $bMin))
}

function Coop-ManifestStatus([string]$Installed, [string]$Expected) {
  if ([string]::IsNullOrWhiteSpace($Installed)) { return 'missing' }
  if ([string]::IsNullOrWhiteSpace($Expected)) { return 'not-applicable' }
  if ($Installed -eq $Expected) { return 'ok' }
  $i = $Installed -replace '^v',''; $e = $Expected -replace '^v',''
  if (Coop-VersionLessThan $i $e) { return 'older' }
  if (Coop-MinorNewer $i $e) { return 'newer-than-tested' }
  return 'wrong-version'
}

# --- pipx inventory probes (truthful tool inventory) --------------------------
# `pipx list` output is NEVER authoritative: its cache can be stale and the
# command can even be shadowed. The source of truth is distribution metadata
# read INSIDE each venv via `pipx runpip`.

function Get-CoopPipxVenvsDir {
  # Resolution order (authoritative first):
  #   COOP_PIPX_HOME      test hook — point at fixtures without touching the box
  #   PIPX_HOME           user override, honored by pipx itself
  #   pipx environment    the selected pipx binary's OWN resolved value
  #   platform defaults   modern Windows %LOCALAPPDATA%\pipx\pipx,
  #                       legacy Windows ~\pipx, unix ~/.local/pipx
  # Defaulting straight to ~/.local/pipx misses Windows installs entirely.
  if ($env:COOP_PIPX_HOME) { return (Join-Path $env:COOP_PIPX_HOME 'venvs') }
  if ($env:PIPX_HOME) { return (Join-Path $env:PIPX_HOME 'venvs') }
  # PIPX_LOCAL_VENVS is ALREADY the complete venvs directory - never append
  # another "venvs" (that produced .../venvs/venvs and broke every probe).
  $cmd = Get-CoopPipxCmd
  if (Get-Command $cmd -ErrorAction SilentlyContinue) {
    $v = [string]((& $cmd environment --value PIPX_LOCAL_VENVS 2>$null | Out-String)).Trim()
    if ($v) { return $v }
  }
  $candidates = @()
  if ($IsWindows -or $env:OS -eq 'Windows_NT') {
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'pipx\pipx') }
    $candidates += (Join-Path $HOME 'pipx')
  } else {
    $candidates += (Join-Path $HOME '.local\pipx')
    $candidates += (Join-Path $HOME '.local/pipx')
  }
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c)) { return (Join-Path $c 'venvs') }
  }
  return (Join-Path $HOME '.local\pipx\venvs')
}

# Installed version of a pipx-managed distribution from in-venv metadata.
# The pipx command used for inventory probes. COOP_PIPX_BIN lets callers pin an
# exact binary — useful when PATH carries shadows/stubs, and in tests.
function Get-CoopPipxCmd {
  if ($env:COOP_PIPX_BIN) { return $env:COOP_PIPX_BIN }
  return 'pipx'
}

function Get-CoopVenvDistVersion([string]$Venv, [string]$Distribution) {
  $pipx = Get-CoopPipxCmd
  # No pipx yet (a fresh machine, the coop window package before its first
  # setup): no version, and no raw "term 'pipx' is not recognized" on the console.
  if (-not (Get-Command $pipx -ErrorAction SilentlyContinue)) { return '' }
  $out = (& $pipx runpip $Venv show $Distribution 2>$null | Out-String)
  if (-not $out) { return '' }
  foreach ($line in ($out -split "`r?`n")) {
    if ($line -match '^Version:\s*(.+)$') { return $matches[1].Trim() }
  }
  return ''
}

# Python version inside a pipx venv, resolved directly.
function Get-CoopVenvPythonVersion([string]$Venv) {
  $py = Get-CoopVenvPythonPath $Venv
  if (-not $py) { return }
  & $py -c 'import platform;print(platform.python_version())' 2>$null
}

# --- Which interpreter a pipx environment runs on (#430) ----------------------
# A pipx tool installed by hand on another Python (the dev VM, 2026-10-23: a
# `pipx install --force coop-sql-source-control==<pin>` from a shell whose pipx
# ran on Python 3.12) reports the right version, so a version-only convergence
# kept it on an interpreter coop never installed or pinned. The venv's own
# pyvenv.cfg says what it was built on: `home` (the base interpreter's folder)
# and, from Python 3.11, `executable` (its full path).
function Get-CoopVenvInterpreter([string]$Venv) {
  $cfg = Join-Path (Join-Path (Get-CoopPipxVenvsDir) $Venv) 'pyvenv.cfg'
  if (-not (Test-Path -LiteralPath $cfg -PathType Leaf)) { return $null }
  $baseDir = ''; $exe = ''; $ver = ''
  $lines = @()
  try { $lines = @(Get-Content -LiteralPath $cfg -ErrorAction Stop) } catch { return $null }
  foreach ($line in $lines) {
    if ($line -match '^\s*home\s*=\s*(.+?)\s*$') { $baseDir = $Matches[1] }
    elseif ($line -match '^\s*executable\s*=\s*(.+?)\s*$') { $exe = $Matches[1] }
    elseif ($line -match '^\s*version(?:_info)?\s*=\s*(.+?)\s*$') { $ver = $Matches[1] }
  }
  if (-not $baseDir -and -not $exe) { return $null }
  $label = if ($exe) { $exe } else { $baseDir }
  return [pscustomobject]@{ Home = $baseDir; Executable = $exe; Version = $ver; Label = $label }
}
# The interpreter coop's pipx installs tools with: the window package's bundled
# Python (D1k), else the default of the pipx coop itself invokes. '' when neither
# can be named (then no environment is judged wrong).
function Get-CoopPipxDefaultPython {
  $bundled = Get-CoopBundledPython
  if ($bundled) { return $bundled }
  if (-not (Test-CoopPipxAvailable)) { return '' }
  $v = ([string](Get-CoopPipxOutput @('environment', '--value', 'PIPX_DEFAULT_PYTHON'))).Trim()
  if ($v -and [System.IO.Path]::IsPathRooted($v) -and (Test-Path -LiteralPath $v -PathType Leaf)) { return $v }
  return ''
}
# One path form for comparing interpreters: full path, one separator, no
# trailing separator, case folded (Windows paths; a Unix pipx on a case-sensitive
# volume with two pythons differing only by case is not a real layout).
function ConvertTo-CoopComparablePath([string]$Path) {
  if (-not $Path) { return '' }
  $p = $Path
  try { $p = [System.IO.Path]::GetFullPath($Path) } catch { $p = $Path }
  return ($p -replace '[\\/]+', '/').TrimEnd('/').ToLowerInvariant()
}
# Was the environment described by $Info (Get-CoopVenvInterpreter) built on
# $Python? $true when either side is unknown: an unreadable pyvenv.cfg is never a
# reason to rebuild. A symlinked interpreter (Unix `python3` -> `python3.12`)
# matches through its target.
function Test-CoopVenvOnPython($Info, [string]$Python) {
  if (-not $Python -or -not $Info) { return $true }
  $want = @((ConvertTo-CoopComparablePath $Python))
  try {
    $item = Get-Item -LiteralPath $Python -ErrorAction Stop
    if ($item.LinkType -and $item.Target) {
      $target = [string]@($item.Target)[0]
      if ($target -and -not [System.IO.Path]::IsPathRooted($target)) { $target = Join-Path (Split-Path -Parent $Python) $target }
      if ($target) { $want += (ConvertTo-CoopComparablePath $target) }
    }
  } catch { }
  $wantDirs = @($want | ForEach-Object { ConvertTo-CoopComparablePath (Split-Path -Parent $_) })
  if ($Info.Executable -and ($want -contains (ConvertTo-CoopComparablePath $Info.Executable))) { return $true }
  if ($Info.Home -and ($wantDirs -contains (ConvertTo-CoopComparablePath $Info.Home))) { return $true }
  return $false
}

# Resolve a bootstrap interpreter supported by ms-fabric-cli (<3.14, >=3.10).
# Live Fabric Python is resolved separately from the managed pipx environment.
# Last ERROR line of captured pip output, trimmed — for actionable warnings.
function Coop-PipErrorTail([string]$Out) {
  $reason = ''
  foreach ($line in ($Out -split "`r?`n")) {
    if ($line -match 'ERROR:') { $reason = $line.Trim() }
  }
  if (-not $reason) { return '' }
  if ($reason.Length -gt 160) { $reason = $reason.Substring(0, 157) + '...' }
  return $reason
}

# "3.12"-style major.minor of an interpreter, or '' when it can't say. The probe
# carries no quotes or spaces: Windows PowerShell 5.1 (coop.cmd's runtime) does not
# escape embedded double quotes when it builds a native command line, so the old
# print("%d.%d" % ...) probe reached Python as a SyntaxError and every candidate
# but the py launcher was skipped (#81).
function Get-CoopPythonMinorVersion([string]$Exe) {
  return [string]((& $Exe -c 'import sys;print(*sys.version_info[:2],sep=chr(46))' 2>$null | Out-String)).Trim()
}

function Get-CoopFabricBootstrapPython {
  # The coop window package's own Python (D1k) wins: its wheel folder holds the
  # Fabric CLI for exactly this interpreter.
  $bundled = Get-CoopBundledPython
  if ($bundled -and ((Get-CoopPythonMinorVersion $bundled) -match '^3\.(10|11|12|13)$')) { return $bundled }
  foreach ($name in @('python3.13', 'python3.12')) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $cmd -or -not $cmd.Source -or $cmd.Source -match '\\WindowsApps\\') { continue }
    $version = Get-CoopPythonMinorVersion $cmd.Source
    if ($version -match '^3\.(10|11|12|13)$') { return $cmd.Source }
  }
  # Side-by-side interpreters that are NOT on PATH:
  #   Python install manager: %LOCALAPPDATA%\Python\bin\python3.1x.exe
  #   winget user-scope:      %LOCALAPPDATA%\Programs\Python\Python31x\python.exe
  #   winget machine-scope:   %ProgramFiles%\Python31x\python.exe
  # A stale or broken launcher shim on PATH cannot shadow these direct probes.
  $direct = @()
  foreach ($minor in @('13', '12')) {
    if ($env:LOCALAPPDATA) {
      $direct += (Join-Path $env:LOCALAPPDATA "Python\bin\python3.$minor.exe")
      $direct += (Join-Path $env:LOCALAPPDATA "Programs\Python\Python3$minor\python.exe")
    }
    if ($env:ProgramFiles) { $direct += (Join-Path $env:ProgramFiles "Python3$minor\python.exe") }
  }
  foreach ($candidate in $direct) {
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
    $version = Get-CoopPythonMinorVersion $candidate
    if ($version -match '^3\.(10|11|12|13)$') { return $candidate }
  }
  $launcher = Get-Command py -ErrorAction SilentlyContinue
  if ($launcher) {
    foreach ($version in @('3.13', '3.12')) {
      $resolved = [string]((& $launcher.Source "-$version" -c 'import sys;print(sys.executable)' 2>$null | Out-String)).Trim()
      if ($LASTEXITCODE -eq 0 -and $resolved) { return $resolved }
    }
  }
  foreach ($name in @('python3', 'python')) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $cmd -or ($cmd.Source -and $cmd.Source -match '\\WindowsApps\\')) { continue }
    $version = Get-CoopPythonMinorVersion $cmd.Source
    if ($version -match '^3\.(10|11|12|13)$') { return $cmd.Source }
  }
  return $null
}

# The `pipx install` flag that makes pipx download a standalone Python when the
# requested version is not installed: pipx 1.12+ spells it --fetch-python=missing,
# pipx 1.5-1.11 --fetch-missing-python (still accepted by newer pipx as a deprecated
# alias, so the current spelling is tried first). '' when this pipx cannot fetch a
# Python (pipx < 1.5, or no pipx). $PipxCommand is the pipx invocation to probe
# (e.g. @('python', '-m', 'pipx') for a pipx installed but not on PATH yet);
# default: Get-CoopPipxCmd. Twin of coop_pipx_fetch_python_flag.
function Get-CoopPipxFetchPythonFlag([string[]]$PipxCommand = @()) {
  if (-not $PipxCommand -or $PipxCommand.Count -eq 0) { $PipxCommand = @((Get-CoopPipxCmd)) }
  $exe = $PipxCommand[0]
  if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { return '' }
  $rest = @($PipxCommand | Select-Object -Skip 1) + @('install', '--help')
  $help = (& $exe @rest 2>&1 | Out-String)
  if ($help -match '--fetch-python') { return '--fetch-python=missing' }
  if ($help -match '--fetch-missing-python') { return '--fetch-missing-python' }
  return ''
}

# How the Fabric CLI's pipx environment gets a supported interpreter: an object
# { Python; FetchFlag } — a local 3.10-3.13 interpreter (FetchFlag ''), or '3.12'
# plus the flag from Get-CoopPipxFetchPythonFlag when only pipx's standalone
# download can supply one. $null when neither is possible — then prerequisite
# row 3 (Get-CoopPrereqs) says what to install. Shared by install, update and
# `coop doctor --fix`, so every path builds the environment the same way:
#   pipx install [--force] [<FetchFlag>] --python <Python> ms-fabric-cli==<pin>
# Twin of coop_fabric_pipx_plan.
function Get-CoopFabricPipxPlan {
  $py = Get-CoopFabricBootstrapPython
  $flag = ''
  if (-not $py) {
    $flag = Get-CoopPipxFetchPythonFlag
    if (-not $flag) { return $null }
    $py = '3.12'
  }
  return [pscustomobject]@{ Python = [string]$py; FetchFlag = [string]$flag }
}

function Get-CoopVenvPythonPath([string]$Venv) {
  $base = Join-Path (Get-CoopPipxVenvsDir) $Venv
  foreach ($py in @((Join-Path $base 'Scripts\python.exe'), (Join-Path $base 'bin\python'), (Join-Path $base 'bin/python'))) {
    if (Test-Path -LiteralPath $py) { return $py }
  }
  return $null
}

# Exact runtime for live Fabric SQL. The managed ms-fabric-cli environment is
# the default; COOP_FABRIC_PYTHON is operator-managed and never mutated.
function Get-CoopFabricPython {
  $py = if ($env:COOP_FABRIC_PYTHON) { $env:COOP_FABRIC_PYTHON } else { Get-CoopVenvPythonPath 'ms-fabric-cli' }
  if (-not $py -or -not [System.IO.Path]::IsPathRooted($py) -or -not (Test-Path -LiteralPath $py -PathType Leaf)) { return $null }
  & $py -c 'import sys; raise SystemExit(0 if sys.executable else 1)' *> $null
  if ($LASTEXITCODE -ne 0) { return $null }
  return $py
}

function Get-CoopFabricSqlRuntimeStatus {
  $py = Get-CoopFabricPython
  if (-not $py) { return [pscustomobject]@{ state = 'runtime_missing'; version = ''; driver = 0 } }
  $pin = Coop-ManifestGet -Key 'python_tools.pyodbc'
  $probe = @'
import importlib.metadata as m,re,sys
pin=sys.argv[1]
try:
 v=m.version("pyodbc")
except Exception:
 print("pyodbc_missing"); raise SystemExit(2)
if v != pin:
 print("pyodbc_wrong\t"+v); raise SystemExit(3)
try:
 import pyodbc
except Exception:
 print("pyodbc_unloadable"); raise SystemExit(4)
majors=[int(x.group(1)) for d in pyodbc.drivers() for x in [re.fullmatch(r"ODBC Driver ([0-9]+) for SQL Server",d)] if x]
if not majors or max(majors) < 18:
 print("driver_missing\t"+v); raise SystemExit(5)
print("ready\t"+v+"\t"+str(max(majors)))
'@
  # Pass Python source on stdin, not through PowerShell 5.1 native quoting.
  try {
    $probeLines = @($probe | & $py - $pin 2>$null)
    $probeRc = $LASTEXITCODE
  } catch {
    return [pscustomobject]@{ state = 'pyodbc_unloadable'; version = ''; driver = 0 }
  }
  $line = [string]($probeLines | Select-Object -First 1)
  $parts = @($line -split "`t")
  $expectedExit = @{ ready = 0; pyodbc_missing = 2; pyodbc_wrong = 3; pyodbc_unloadable = 4; driver_missing = 5 }
  if ($probeLines.Count -ne 1 -or -not $expectedExit.ContainsKey($parts[0]) -or $probeRc -ne $expectedExit[$parts[0]]) {
    return [pscustomobject]@{ state = 'pyodbc_unloadable'; version = ''; driver = 0 }
  }
  return [pscustomobject]@{ state = $(if ($parts.Count) { $parts[0] } else { 'pyodbc_unloadable' }); version = $(if ($parts.Count -gt 1) { $parts[1] } else { '' }); driver = $(if ($parts.Count -gt 2) { [int]$parts[2] } else { 0 }) }
}

# Converge the runtime libraries inside the Fabric CLI venv. A library whose
# installed version already equals its manifest pin is left alone, so a sync
# with everything present makes no pipx inject call and needs no network; only a
# missing or drifted library (or fabric-cicd under -Edge, which means upstream
# latest) is re-injected, with --force so a drifted one is replaced (#186). When
# pip fails, its last ERROR line rides on the warning so the cause is visible.
function Sync-CoopFabricPythonPackages([bool]$Edge = $false) {
  if (-not $env:COOP_FABRIC_PYTHON) {
    $pipx = Get-CoopPipxCmd
    foreach ($pkg in $script:CoopFabricRuntimeLibraries) {
      $pin = Coop-ManifestGet -Key "python_tools.$pkg"
      if (-not $pin) { return $false }
      $wantLatest = ($Edge -and $pkg -eq 'fabric-cicd')
      if (-not $wantLatest) {
        $installed = Get-CoopVenvDistVersion 'ms-fabric-cli' $pkg
        if ($installed -eq $pin) { continue }
      }
      $spec = if ($wantLatest) { $pkg } else { "$pkg==$pin" }
      # pip's errors arrive on stderr; keep them as text rather than letting a
      # caller's $ErrorActionPreference = 'Stop' turn the first line terminating.
      $previousEap = $ErrorActionPreference
      $wheelEnv = Use-CoopBundledWheels @('inject', 'ms-fabric-cli', $spec, '--force')
      try {
        $ErrorActionPreference = 'Continue'
        $out = (& $pipx inject ms-fabric-cli $spec --force 2>&1 | Out-String)
        $rc = $LASTEXITCODE
      } finally { $ErrorActionPreference = $previousEap; Restore-CoopBundledWheels $wheelEnv }
      if ($rc -ne 0) { Coop-Warn "failed to install $spec in the ms-fabric-cli environment" (Coop-PipErrorTail $out); return $false }
    }
  }
  $status = Get-CoopFabricSqlRuntimeStatus
  return ($status.state -eq 'ready' -or $status.state -eq 'driver_missing')
}

# The coop window package's ODBC Driver 18 (D1k, Aaron 2026-10-06 "ask"): its
# VC++ runtime, then the MSI with the license accepted, in ONE elevated cmd.exe so
# Windows asks for administrator permission once. Returns 'ok', 'declined' (the
# permission prompt was refused) or 'failed'. msiexec 0 and 3010 (restart later)
# are success; the VC++ runtime's own code is ignored (1638 = a newer one is
# already installed), the driver check afterwards is the verdict.
function Install-CoopBundledOdbc {
  $b = $script:CoopBundledOdbc
  if (-not $b) { return 'failed' }
  $inner = '"' + $b.VcRedist + '" /install /quiet /norestart & msiexec.exe /i "' + $b.Msi + '" /quiet /norestart IACCEPTMSODBCSQLLICENSETERMS=YES'
  $p = $null
  try {
    $p = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/d', '/s', '/c', ('"' + $inner + '"')) -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop
  } catch {
    return 'declined'
  }
  if ($p -and @(0, 3010) -notcontains $p.ExitCode) { return 'failed' }
  return 'ok'
}

function Ensure-CoopFabricOdbcDriver([bool]$AllowPrereqs = $true, [bool]$Auto = $false) {
  $status = Get-CoopFabricSqlRuntimeStatus
  if ($status.state -eq 'ready') { return $true }
  if ($status.state -ne 'driver_missing') { return $false }
  if ($env:OS -ne 'Windows_NT') {
    Coop-Warn 'ODBC Driver 18+ for SQL Server is missing' 'install Microsoft ODBC Driver 18 for SQL Server, then run: coop doctor'
    return $true
  }
  if (-not $AllowPrereqs) { Coop-Warn 'ODBC Driver 18+ is missing (--no-prereqs)' 'install Microsoft.msodbcsql.18, then run: coop doctor'; return $false }
  if ($script:CoopBundledOdbc) {
    # The window's first launch (--prereqs auto) never asks Windows for an
    # administrator: the driver is a machine prerequisite the installer put on
    # this computer (scripts/machine-install.ps1, F3), and a standard user's
    # console has no one to answer the prompt (the dev VM, 2026-10-20: it hung
    # there with nothing printed). Live SQL waits; everything else works.
    if ($Auto) {
      Coop-Warn 'ODBC Driver 18 for SQL Server is not installed on this computer: live SQL waits until it is; everything else works' 'ask whoever installed coop to run the coop installer again (it installs the driver for every account), or an administrator runs: coop install --yes'
      return $true
    }
    # At a keyboard: the Windows administrator prompt is the ask, and the docs
    # name the license.
    if (-not (Coop-Confirm 'Install Microsoft ODBC Driver 18 for SQL Server from the coop window package and accept its license?')) {
      Coop-Warn 'ODBC Driver 18+ is required for live SQL; license was not accepted' 're-run with --yes, or start the coop window again'
      return $false
    }
    Coop-Info "installing ODBC Driver $($script:CoopBundledOdbc.Version) for SQL Server from the coop window package: Windows asks for administrator permission once, and installing it accepts Microsoft's license for the driver"
    $result = Install-CoopBundledOdbc
    if ($result -eq 'declined') { Coop-Warn 'ODBC Driver 18 was not installed: the administrator prompt was declined' 'live SQL needs it; run coop install --yes again and choose Yes, or ask whoever installed coop to run the coop installer again (it installs the driver for every account)'; return $false }
    if ($result -ne 'ok') { Coop-Warn 'ODBC Driver 18 installation failed' 'start the coop window again, or install Microsoft ODBC Driver 18 for SQL Server yourself, then run: coop doctor'; return $false }
    $after = Get-CoopFabricSqlRuntimeStatus
    if ($after.state -ne 'ready') { Coop-Warn 'ODBC Driver 18 installation completed but the selected Fabric runtime cannot see it' 'open a new terminal, then run: coop doctor'; return $false }
    Coop-Ok 'ODBC Driver 18 for SQL Server installed'
    return $true
  }
  if (-not (Coop-Confirm 'Install Microsoft ODBC Driver 18 for SQL Server and accept its license?')) {
    Coop-Warn 'ODBC Driver 18+ is required; license was not accepted' 're-run with --yes or install Microsoft.msodbcsql.18 manually'
    return $false
  }
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) { Coop-Warn 'winget is required to install ODBC Driver 18 automatically' 'install Microsoft.msodbcsql.18 manually, then run: coop doctor'; return $false }
  & $winget.Source install --id Microsoft.msodbcsql.18 -e --source winget --accept-source-agreements --accept-package-agreements --silent --disable-interactivity *> $null
  if ($LASTEXITCODE -ne 0) { Coop-Warn 'ODBC Driver 18 installation failed' 'run an elevated terminal or install Microsoft.msodbcsql.18 manually, then run: coop doctor'; return $false }
  $after = Get-CoopFabricSqlRuntimeStatus
  if ($after.state -ne 'ready') { Coop-Warn 'ODBC Driver 18 installation completed but the selected Fabric runtime cannot see it' 'open a new terminal, then run: coop doctor'; return $false }
  return $true
}

# The installed distribution's own Requires-Python metadata, read from inside
# its venv. The probe program carries a marker so fixture interpreters can
# recognise it in tests.
function Get-CoopVenvRequiresPython([string]$Venv, [string]$Distribution) {
  $py = Get-CoopVenvPythonPath $Venv
  if (-not $py) { return '' }
  $probe = @'
# coop-requires-python-probe
import sys
from importlib.metadata import metadata
print(metadata(sys.argv[1]).get("Requires-Python") or "")
'@
  # Pass the program on stdin: Windows PowerShell 5.1 does not escape the double quotes
  # in a native argument, so `-c $probe` reached Python as a SyntaxError and doctor
  # silently skipped the Requires-Python check.
  $out = (($probe | & $py - $Distribution 2>$null) | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { return '' }
  return $out
}

# Evaluate <Version> against a PEP 440 Requires-Python specifier subset:
# comma-separated <, <=, >, >=, ==, != tokens (optionally "X.Y.*" wildcards).
# Anything unparseable counts as matching — never warn on uncertainty.
function Test-CoopPythonSpec([string]$PyVer, [string]$Spec) {
  if (-not $Spec) { return $true }
  function Key([string]$v) {
    $v = $v.TrimStart('v') -replace '[^0-9.].*$', ''
    $p = ($v -split '\.') + @('0','0','0')
    return [int]$p[0] * 1000000 + [int]$p[1] * 1000 + [int]($p[2] -as [int])
  }
  $keyPy = Key $PyVer
  foreach ($tok in ($Spec -split ',')) {
    $t = $tok.Trim()
    if (-not $t) { continue }
    if ($t.StartsWith('~=')) { return $true }                       # not approximated here
    if ($t -notmatch '[0-9]') { return $true }                      # no version -> no verdict
    $op = ''; $want = ''
    foreach ($candidate in @('==','!=','>=','<=','>','<')) {
      if ($t.StartsWith($candidate)) { $op = $candidate; $want = $t.Substring($candidate.Length); break }
      elseif ($t.StartsWith($candidate.Substring(0,1)) -and $candidate.Length -eq 1) { $op = $candidate; $want = $t.Substring(1); break }
    }
    if (-not $op) { return $true }
    $wild = $false
    if ($want.EndsWith('.*') -or $want.EndsWith('*')) { $wild = $true; $want = $want.TrimEnd('*').TrimEnd('.') }
    $want = $want.TrimStart('v')
    if (-not $want -or $want -match '[^0-9.]') { return $true }
    $keyWant = Key $want
    if ($wild) {
      $parts = ($want -split '\.').Count
      $scale = 1
      for ($i = 3; $i -gt $parts; $i--) { $scale *= 1000 }
      $modW = [math]::Floor($keyWant / $scale); $modP = [math]::Floor($keyPy / $scale)
      if ($op -eq '==' -and $modP -ne $modW) { return $false }
      if ($op -eq '!=' -and $modP -eq $modW) { return $false }
      continue
    }
    switch ($op) {
      '<'  { if (-not ($keyPy -lt $keyWant)) { return $false } }
      '<=' { if (-not ($keyPy -le $keyWant)) { return $false } }
      '>'  { if (-not ($keyPy -gt $keyWant)) { return $false } }
      '>=' { if (-not ($keyPy -ge $keyWant)) { return $false } }
      '==' { if ($keyPy -ne $keyWant) { return $false } }
      '!=' { if ($keyPy -eq $keyWant) { return $false } }
    }
  }
  return $true
}

# Which pipx venv does <command> resolve to? Returns venv name or $null.
function Get-CoopExePipxVenv([string]$Command) {
  # Ownership probe: which pipx venv exposes <command>?
  #   1. follow the full symlink chain (unix shims),
  #   2. compare against raw AND physically-resolved venv prefixes,
  #   3. fall back to pipx's own application metadata (`pipx list --json`),
  #      the only reliable source for Windows .exe launchers exposed OUTSIDE
  #      the venv (binary stubs carry no readable path).
  $cmd = Get-Command $Command -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  $p = $cmd.Source

  $vdir = (Get-CoopPipxVenvsDir)
  $vdirReal = $vdir
  try { $vdirReal = (Resolve-Path -LiteralPath $vdir -ErrorAction Stop).Path } catch {}
  $isUnder = {
    param($path, $base)
    if (-not $path) { return $false }
    $np = $path.Replace('\', '/'); $nb = $base.Replace('\', '/')
    return $np.StartsWith($nb + '/', [System.StringComparison]::OrdinalIgnoreCase)
  }

  # 1-2. Path membership across the symlink chain.
  $cur = $p
  for ($hop = 0; $hop -lt 4 -and $cur; $hop++) {
    if (& $isUnder $cur $vdir) {
      $rest = $cur.Replace('\', '/').Substring(($vdir.Replace('\', '/')).Length).TrimStart('/')
      return ($rest -split '/')[0]
    }
    if (& $isUnder $cur $vdirReal) {
      $rest = $cur.Replace('\', '/').Substring(($vdirReal.Replace('\', '/')).Length).TrimStart('/')
      return ($rest -split '/')[0]
    }
    $item = Get-Item -LiteralPath $cur -Force -ErrorAction SilentlyContinue
    if (-not $item) { break }
    $tgt = $null
    if ($item.PSObject.Properties['Target'] -and $item.Target) { $tgt = @($item.Target)[0] }
    if (-not $tgt) { break }
    if (-not [System.IO.Path]::IsPathRooted($tgt)) { $tgt = Join-Path (Split-Path -Parent $cur) $tgt }
    $cur = $tgt
  }

  # 3. pipx application metadata: map an executable exposed in PIPX_BIN_DIR
  # back to the venv whose main package declares that app name. Windows launchers
  # are binary .exe files outside the venv, so neither shebang nor target-path
  # inspection can establish their ownership.
  $pipxBin = Get-CoopPipxCmd
  if (Get-Command $pipxBin -ErrorAction SilentlyContinue) {
    $pipxBinDir = [string]((& $pipxBin environment --value PIPX_BIN_DIR 2>$null | Out-String)).Trim()
    if (-not $pipxBinDir) { return $null }
    $pipxBinDirReal = $pipxBinDir
    try { $pipxBinDirReal = (Resolve-Path -LiteralPath $pipxBinDir -ErrorAction Stop).Path } catch {}
    $parent = Split-Path -Parent $p
    $parentReal = $parent
    try { $parentReal = (Resolve-Path -LiteralPath $parent -ErrorAction Stop).Path } catch {}
    $normParent = $parent.Replace('\', '/').TrimEnd('/')
    $normParentReal = $parentReal.Replace('\', '/').TrimEnd('/')
    $normBin = $pipxBinDir.Replace('\', '/').TrimEnd('/')
    $normBinReal = $pipxBinDirReal.Replace('\', '/').TrimEnd('/')
    $inPipxBin = $normParent.Equals($normBin, [System.StringComparison]::OrdinalIgnoreCase) -or
                 $normParentReal.Equals($normBinReal, [System.StringComparison]::OrdinalIgnoreCase)
    if (-not $inPipxBin) { return $null }

    $json = [string]((& $pipxBin list --json 2>$null | Out-String))
    if ($json.Trim()) {
      try { $data = $json | ConvertFrom-Json } catch { $data = $null }
      if ($data -and $data.venvs) {
        # pipx 1.x on Windows lists apps WITH their extension ("fab.exe") while
        # older installs / unix list bare names — compare both forms (-eq is
        # case-insensitive in PowerShell) so a healthy install never false-warns.
        $app = [System.IO.Path]::GetFileNameWithoutExtension($p)
        $raw = [System.IO.Path]::GetFileName($p)
        foreach ($venv in $data.venvs.PSObject.Properties) {
          foreach ($a in @($venv.Value.metadata.main_package.apps)) {
            if ([System.IO.Path]::GetFileNameWithoutExtension([string]$a) -eq $app -or [string]$a -eq $raw) { return $venv.Name }
          }
        }
      }
    }
  }
  return $null
}

# Select an npm that actually WORKS: some workstation shims exit 0 while doing
# nothing (observed with a broken ~/.hermes/node/bin/npm), which silently
# no-ops convergence. Requires real version output.
function Get-CoopWorkingNpm {
  # Windows commonly exposes BOTH npm.ps1 and npm.cmd. Without Select-Object,
  # `.Source` becomes an array and `& $cand --version` passes the second launcher
  # as argv[0] (effectively `npm npm --version`). Prefer the native .cmd shim on
  # Windows only: pwsh on Linux/macOS also resolves an `npm.cmd` on PATH and
  # cannot run it ("Cannot run a document in the middle of a pipeline").
  $npmCommand = $null
  if ($env:OS -eq 'Windows_NT') { $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if (-not $npmCommand) { $npmCommand = Get-Command npm -ErrorAction SilentlyContinue | Select-Object -First 1 }
  $cand = if ($npmCommand) { $npmCommand.Source } else { $null }
  if ($cand) {
    $v = [string]((& $cand --version 2>$null | Out-String)).Trim()
    if ($v) { return $cand }
  }
  $candidates = @('/opt/homebrew/bin/npm')
  if (${env:ProgramFiles}) { $candidates += (Join-Path ${env:ProgramFiles} 'nodejs\npm.cmd') }
  if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\npm.cmd') }
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c)) {
      $v = [string]((& $c --version 2>$null | Out-String)).Trim()
      if ($v) { return $c }
    }
  }
  return $null
}

# Converge the isolated tree's recorded extension dependencies to EXACT
# versions and reinstall. PRODUCTION
# convergence: the compatibility matrix relies on this same path.
function Sync-CoopExtensionPins([string]$AgentDir, [string[]]$Specs) {
  # NOTE: forward slashes throughout — backslashes leak into node/npm argv on
  # any host and corrupt paths (observed as ENOENT on POSIX).
  $npmDir = Join-Path $AgentDir 'npm'
  if (-not (Test-Path -LiteralPath (Join-Path $npmDir 'package.json'))) {
    # Bootstrap the npm project exactly like the bash helper does.
    New-Item -ItemType Directory -Force -Path $npmDir | Out-Null
    Set-Content -LiteralPath (Join-Path $npmDir 'package.json') -Value "{`n  `"name`": `"pi-extensions`",`n  `"private`": true`n}"
  }
  if (-not (Test-Have 'node')) { return $false }
  # Skip the reinstall when every extension is already at its exact pin.
  $need = $false
  foreach ($spec in $Specs) {
    $i = $spec.LastIndexOf('@')
    $got = Get-CoopExtInstalledVersion -AgentDir $AgentDir -Name $spec.Substring(0, $i)
    if ($got -ne $spec.Substring($i + 1)) { $need = $true; break }
  }
  # `pi install` already lands every extension at its exact pin, so the fast
  # path alone would never reach the lockfile (seen on the VM, #152): a tree
  # whose package-lock.json is not the shipped lock still needs the npm ci.
  $piVer = Get-CoopPiVersion
  if (-not $need -and (Test-CoopExtensionsLockPending -AgentDir $AgentDir -PiVersion $piVer)) { $need = $true }
  if (-not $need) { return $true }
  $npm = Get-CoopWorkingNpm
  if (-not $npm) { return $false }
  node (Join-Path $script:CoopRoot 'lib\pins.js') $AgentDir @Specs
  if ($LASTEXITCODE -ne 0) { return $false }
  # This npm install auto-installs peers. Pin the agent peer (and pi-ai/pi-tui) to
  # the running Pi first (#122); unpinned, npm fetched the newest agent into the
  # tree seconds after upstream published it. Best-effort, like the alignment.
  $py = Get-CoopPython
  if ($piVer -and $py) {
    & $py (Join-Path $script:CoopRoot 'lib\_extdeps.py') align $AgentDir $piVer *> $null
  }
  # Reproducible path (#152): the release ships npm's lockfile for this exact
  # extension set, so `npm ci` installs the same transitive versions on every
  # machine. Falls back to a plain install when the lock cannot apply.
  if (Install-CoopExtensionsLock -AgentDir $AgentDir -Npm $npm -PiVersion $piVer) { return $true }
  Push-Location $npmDir
  $npmOut = @(& $npm install --silent --no-audit --no-fund 2>&1)
  $rc = $LASTEXITCODE
  Pop-Location
  if ($rc -ne 0) {
    $detail = ((@($npmOut | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ }) | Select-Object -Last 8) -join ' | ')
    Coop-Warn ("npm extension convergence failed via {0}{1}" -f $npm, $(if ($detail) { ": $detail" } else { '' }))
  }
  return ($rc -eq 0)
}

# Install the isolated tree from the release lockfile (config/extensions-lock.json,
# generated by `node lib/extlock.js generate`; issue #152). Applies only when the
# lock can hold: the installed Pi is the manifest's Pi (the lock resolves pi-ai /
# pi-tui / the agent peer to that version, so an --edge or matrix Pi needs a live
# resolution) and the tree's package.json declares exactly the lock's root
# dependencies (`npm ci` refuses anything else). Returns $true when the tree was
# installed from the lock; $false when the lock does not apply (caller resolves
# live) or `npm ci` failed (the caller's install then repairs the tree). Mirror
# of coop_apply_extensions_lock. Lifecycle scripts run as they do for a plain
# install (better-sqlite3 and sharp build or fetch their binaries).
# SHA-256 of a file as an upper-case hex string, through .NET rather than
# Get-FileHash: Windows PowerShell 5.1 started by coop.cmd from a PowerShell 7
# window inherits pwsh's PSModulePath and cannot load Microsoft.PowerShell.Utility's
# Get-FileHash ("not recognized", seen on the VM 2026-10-01); the .NET type is
# always there. Returns '' for a missing file.
function Get-CoopFileSha256([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($Path)
  try {
    return ([System.BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '')
  } finally {
    $stream.Dispose(); $sha.Dispose()
  }
}

# True when the shipped lock applies to this install (lock present, installed Pi
# is the manifest's Pi) but the tree does not carry it yet: no package-lock.json
# beside the tree's package.json, or one that differs from
# config\extensions-lock.json.
function Test-CoopExtensionsLockPending([string]$AgentDir, [string]$PiVersion) {
  $lock = Join-Path $script:CoopRoot 'config\extensions-lock.json'
  if (-not (Test-Path -LiteralPath $lock)) { return $false }
  $want = Coop-ManifestGet -Key 'pi.version'
  if (-not $want -or $PiVersion -ne $want) { return $false }
  $a = Get-CoopFileSha256 $lock
  # A lock this machine could not install is not retried until a new one ships.
  $failed = Join-Path $AgentDir 'npm\.coop-lock-failed.json'
  if ((Test-Path -LiteralPath $failed) -and ((Get-CoopFileSha256 $failed) -eq $a)) { return $false }
  $treeLock = Join-Path $AgentDir 'npm\package-lock.json'
  if (-not (Test-Path -LiteralPath $treeLock)) { return $true }
  $b = Get-CoopFileSha256 $treeLock
  return ($a -ne $b)
}

function Install-CoopExtensionsLock([string]$AgentDir, [string]$Npm, [string]$PiVersion) {
  $lock = Join-Path $script:CoopRoot 'config\extensions-lock.json'
  if (-not (Test-Path -LiteralPath $lock)) { return $false }
  if (-not (Test-Have 'node')) { return $false }
  $want = Coop-ManifestGet -Key 'pi.version'
  if (-not $want -or $PiVersion -ne $want) { return $false }
  # Native stderr (extlock's "tree declares X" line, npm warnings) is a
  # NativeCommandError under Windows PowerShell 5.1 when redirected, and a
  # terminating one in a caller running with $ErrorActionPreference = 'Stop';
  # the exit code is the only signal these two commands carry.
  $previousEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    node (Join-Path $script:CoopRoot 'lib\extlock.js') matches $AgentDir $lock *> $null
    $matchRc = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousEap }
  if ($matchRc -ne 0) { return $false }
  $npmDir = Join-Path $AgentDir 'npm'
  $treeLock = Join-Path $npmDir 'package-lock.json'
  # A lock this machine already failed to install is not retried (even on a
  # wiped tree) until a new lock ships; the caller's plain install converges.
  $failed = Join-Path $npmDir '.coop-lock-failed.json'
  if ((Test-Path -LiteralPath $failed) -and ((Get-CoopFileSha256 $failed) -eq (Get-CoopFileSha256 $lock))) { return $false }
  try { Copy-Item -LiteralPath $lock -Destination $treeLock -Force } catch { return $false }
  # Lifecycle scripts run as in a plain install. npm builds the nodes it installs
  # from the lock entries, so lib/extlock.js carries `gypfile: false` into the
  # lock for packages that ship their binary (better-sqlite3 13); without it npm
  # ran a bare `node-gyp rebuild` on the Windows VM and failed.
  Push-Location $npmDir
  try {
    $ErrorActionPreference = 'Continue'
    & $Npm ci --no-audit --no-fund *> $null
    $rc = $LASTEXITCODE
  } catch { $rc = 1 } finally { $ErrorActionPreference = $previousEap; Pop-Location }
  if ($rc -eq 0) {
    Remove-Item -LiteralPath $failed -Force -ErrorAction SilentlyContinue
    return $true
  }
  # Remember this lock as failed so the next sync does not tear the tree down
  # again; the caller's plain install repairs the tree now.
  Remove-Item -LiteralPath $treeLock -Force -ErrorAction SilentlyContinue
  try { Copy-Item -LiteralPath $lock -Destination $failed -Force } catch {}
  return $false
}

# Copy a folder tree: robocopy on Windows (it copies tens of thousands of
# node_modules files far faster than Copy-Item; exit codes below 8 are success),
# Copy-Item elsewhere. Returns $true when the copy succeeded.
function Copy-CoopTree([string]$Source, [string]$Destination) {
  if ($env:OS -eq 'Windows_NT' -and (Test-Have 'robocopy')) {
    & robocopy $Source $Destination /E /NFL /NDL /NJH /NJS /NP /R:2 /W:1 *> $null
    return ($LASTEXITCODE -lt 8)
  }
  try { Copy-Item -LiteralPath $Source -Destination $Destination -Recurse -Force -ErrorAction Stop; return $true } catch { return $false }
}

# Seed the isolated extension tree from the window package (master plan D1d):
# when the package's bundled tree was installed from THIS release's lock and the
# agent dir does not carry that lock yet, copy package.json, package-lock.json
# and node_modules into <agent dir>\npm and declare each manifest extension in
# settings.json the way `pi install` records it, so Pi loads the tree without
# a network or an npm run. Returns $true when the tree was seeded; $false when
# there is no bundle, it was built for another lock, or the tree already carries
# the lock (nothing to do; the regular convergence then sees every pin in place).
function Restore-CoopBundledExtensions([string]$AgentDir) {
  if (-not $script:CoopBundledRuntime -or -not $script:CoopBundledRuntimeInfo.extensions) { return $false }
  $src = Join-Path $script:CoopBundledRuntime ([string]$script:CoopBundledRuntimeInfo.extensions.dir)
  $lock = Join-Path $script:CoopRoot 'config\extensions-lock.json'
  if (-not (Test-Path -LiteralPath (Join-Path $src 'node_modules') -PathType Container) -or -not (Test-Path -LiteralPath $lock -PathType Leaf)) { return $false }
  if ((Get-CoopFileSha256 (Join-Path $src 'package-lock.json')) -ne (Get-CoopFileSha256 $lock)) { return $false }
  if (-not (Test-CoopExtensionsLockPending -AgentDir $AgentDir -PiVersion (Get-CoopPiVersion))) { return $false }
  $npmDir = Join-Path $AgentDir 'npm'
  Coop-Info "seeding the extension tree from the coop window package into $npmDir..."
  try {
    New-Item -ItemType Directory -Force -Path $npmDir | Out-Null
    Remove-Item -LiteralPath (Join-Path $npmDir 'node_modules') -Recurse -Force -ErrorAction SilentlyContinue
    if (-not (Copy-CoopTree (Join-Path $src 'node_modules') (Join-Path $npmDir 'node_modules'))) { throw 'the copy failed' }
    Copy-Item -LiteralPath (Join-Path $src 'package.json') -Destination (Join-Path $npmDir 'package.json') -Force -ErrorAction Stop
    Copy-Item -LiteralPath (Join-Path $src 'package-lock.json') -Destination (Join-Path $npmDir 'package-lock.json') -Force -ErrorAction Stop
    Remove-Item -LiteralPath (Join-Path $npmDir '.coop-lock-failed.json') -Force -ErrorAction SilentlyContinue
  } catch {
    Coop-Warn "could not seed the extension tree from the package: $($_.Exception.Message)" 'coop sync installs it from the lock instead'
    return $false
  }
  $sources = @()
  foreach ($ext in (Get-CoopFleetPlan).Extensions) { if ($ext.Spec) { $sources += [string]$ext.Spec } }
  $py = Get-CoopPython
  if (-not $py) { Coop-Warn 'could not declare the bundled extensions in settings.json (Python not found)' 'run: coop sync'; return $false }
  if ($sources.Count -gt 0) {
    & $py (Join-Path $script:CoopRoot 'lib\pi_settings.py') ensure-packages (Join-Path $AgentDir 'settings.json') @sources
    if ($LASTEXITCODE -ne 0) { Coop-Warn 'could not declare the bundled extensions in settings.json' 'run: coop sync'; return $false }
  }
  Coop-Ok "extension tree seeded from the coop window package ($($sources.Count) extension(s) at their pins)"
  return $true
}

# --- One writer for the extension tree ---------------------------------------
# `coop sync`, `coop install`, `coop update` and the coop window's first launch
# (Restore-CoopBundledExtensions, then the same convergence) all rewrite
# <agent dir>\npm. Two at once leave a half-written tree: on 2026-10-05 the
# window's first launch deleted node_modules and copied the bundled tree while a
# `coop sync` ran `npm ci` in the same folder, and Pi then failed to load
# pi-mcp-adapter and pi-hermes-memory ("Cannot find module"). One named mutex per
# agent dir (machine-wide for this user session): a second writer waits for the
# first to finish, and a launch waits the same way before Pi loads the tree.
# COOP_EXT_TREE_LOCK_TIMEOUT (seconds) overrides the wait, for the tests.
function Get-CoopExtensionTreeMutexName([string]$AgentDir) {
  $key = ConvertTo-CoopComparablePath $AgentDir
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hex = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($key)) | ForEach-Object { $_.ToString('x2') }) }
  finally { $sha.Dispose() }
  return 'coop-extension-tree-' + $hex.Substring(0, 16)
}
# Returns the held mutex (pass it to Unlock-CoopExtensionTree), or $null when the
# other writer did not finish within the timeout. A mutex a crashed process left
# behind counts as acquired.
function Lock-CoopExtensionTree {
  param([string]$AgentDir, [int]$TimeoutSeconds = 900, [string]$Who = 'another coop process')
  if ($env:COOP_EXT_TREE_LOCK_TIMEOUT -match '^\d+$') { $TimeoutSeconds = [int]$env:COOP_EXT_TREE_LOCK_TIMEOUT }
  $mutex = New-Object System.Threading.Mutex($false, (Get-CoopExtensionTreeMutexName $AgentDir))
  $got = $false
  try { $got = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $got = $true }
  if (-not $got) {
    Coop-Info "$Who is updating the extension tree in $AgentDir; waiting for it to finish (up to $TimeoutSeconds s)..."
    try { $got = $mutex.WaitOne([TimeSpan]::FromSeconds($TimeoutSeconds)) } catch [System.Threading.AbandonedMutexException] { $got = $true }
  }
  if (-not $got) { $mutex.Dispose(); return $null }
  return $mutex
}
function Unlock-CoopExtensionTree($Mutex) {
  if (-not $Mutex) { return }
  try { $Mutex.ReleaseMutex() } catch { }
  $Mutex.Dispose()
}
# Before Pi loads the tree: wait for a writer that is still at work (the half-
# written tree is what Pi would otherwise load). $true when the tree is free.
function Wait-CoopExtensionTreeIdle([string]$AgentDir) {
  $m = Lock-CoopExtensionTree -AgentDir $AgentDir -Who 'coop sync'
  if (-not $m) { return $false }
  Unlock-CoopExtensionTree $m
  return $true
}

# Version of an installed Pi extension inside an isolated agent dir, read from
# its package.json. Empty when absent or unreadable — callers treat that as a
# failed postcondition, never as success.
function Get-CoopExtInstalledVersion([string]$AgentDir, [string]$Name) {
  $f = Join-Path $AgentDir "npm\node_modules\$Name\package.json"
  if (-not (Test-Path -LiteralPath $f)) { return '' }
  try {
    $pkg = Get-Content -LiteralPath $f -Raw | ConvertFrom-Json
    if ($pkg.version -and -not [string]::IsNullOrWhiteSpace($pkg.version)) { return [string]$pkg.version }
  } catch {}
  return ''
}

# Ensure user tool bins (pipx, Azure CLI) are on PATH in-process
$script:PathSep = [System.IO.Path]::PathSeparator
$pipxBin = Join-Path $HOME '.local\bin'
if ((Test-Path -LiteralPath $pipxBin) -and (($env:PATH -split $script:PathSep) -notcontains $pipxBin)) {
  $env:PATH = "$pipxBin$script:PathSep$env:PATH"
}
foreach ($d in (@(
  $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\wbin' }),
  $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Microsoft SDKs\Azure\CLI2\wbin' }),
  $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\Microsoft\Azure CLI\wbin' })
) | Where-Object { $_ })) {
  if ((Test-Path -LiteralPath $d) -and (($env:PATH -split $script:PathSep) -notcontains $d)) {
    $env:PATH = "$env:PATH$script:PathSep$d"
  }
}

# --- Colors (respect NO_COLOR and non-TTY) -----------------------------------
# Cooptimize brand palette (truecolor). Folds "is stderr a real console" in, so
# redirected output gets plain text.
$script:CoopColor = ($null -eq $env:NO_COLOR -or $env:NO_COLOR -eq '') -and -not [Console]::IsErrorRedirected
$e = [char]27
if ($script:CoopColor) {
  $script:C_NAVY   = "$e[38;2;0;65;107m"
  $script:C_FOREST = "$e[38;2;66;120;60m"
  $script:C_OLIVE  = "$e[38;2;130;170;67m"
  $script:C_LIME   = "$e[38;2;178;210;53m"
  $script:C_RED    = "$e[38;2;239;65;45m"
  $script:C_BOLD   = "$e[1m"
  $script:C_DIM    = "$e[2m"
  $script:C_RST    = "$e[0m"
} else {
  $script:C_NAVY = ''; $script:C_FOREST = ''; $script:C_OLIVE = ''; $script:C_LIME = ''; $script:C_RED = ''
  $script:C_BOLD = ''; $script:C_DIM = ''; $script:C_RST = ''
}
function Coop-Navy { $script:C_NAVY }
function Coop-Bold { $script:C_BOLD }
function Coop-Dim  { $script:C_DIM }
function Coop-Rst  { $script:C_RST }

# Status glyphs (defined with [char] codepoints for Windows PowerShell 5.1 compat).
$script:G_BULLET = [char]0x2022   # •
$script:G_CHECK  = [char]0x2713   # ✓
$script:G_CROSS  = [char]0x2717   # ✗
# A stock Windows console writes in the OEM code page (437 on an English box), so
# those glyphs reach the screen and every pipe as their best-fit neighbours: ✓
# prints as √, ✗ and — as ?, and a program reading coop's output as UTF-8 (the
# tests, the window, Git Bash) sees U+FFFD. Both PowerShell editions switch to
# UTF-8 cleanly (Windows Terminal and conhost render it), so coop's own output
# goes out as UTF-8 wherever it runs; $OutputEncoding does the same for text
# coop pipes into native programs. Nothing reads the console's input encoding.
if ($env:OS -eq 'Windows_NT') {
  try {
    if ([Console]::OutputEncoding.CodePage -ne 65001) { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false }
    $OutputEncoding = New-Object System.Text.UTF8Encoding $false
  } catch {}
}

# --- Progress: one determinate "overall" bar + an animated active-item line ---
# Built for installers where each item (npm/pipx/pi install)
# takes a while and its own % is unknowable. The bar is determinate at the ITEM
# level (total known up front); the active item shows a braille spinner + elapsed
# seconds so it is obviously alive. Animates only when stderr is a real console;
# otherwise the loggers fall through to plain lines and units print "<label>…".
$script:ProgActive   = $false
$script:ProgTotal    = 0
$script:ProgDone     = 0
$script:ProgW        = 22
$script:ProgCols     = 80
$script:ProgSpinline = ''
$script:SpinFrames   = @(
  [char]0x280B, [char]0x2819, [char]0x2839, [char]0x2838, [char]0x283C,
  [char]0x2834, [char]0x2826, [char]0x2827, [char]0x2807, [char]0x280F
)
$script:UseThreadJob = [bool](Get-Command Start-ThreadJob -ErrorAction SilentlyContinue)

function Test-ProgTty { $script:CoopColor }   # already folds in -not IsErrorRedirected

function Coop-ProgBar {
  $total = if ($script:ProgTotal -gt 0) { $script:ProgTotal } else { 1 }
  $done  = [Math]::Min([int]$script:ProgDone, [int]$total)
  $w     = $script:ProgW
  $fill  = [int][Math]::Floor($done * $w / $total)
  $pct   = [int][Math]::Floor($done * 100 / $total)
  $on    = ([string][char]0x2588) * $fill
  $off   = ([string][char]0x2591) * ($w - $fill)
  "  [$($script:C_LIME)$on$($script:C_DIM)$off$($script:C_RST)] $done/$total  $pct%"
}

function Coop-ProgSpin {
  param([string]$Glyph, [string]$Label, [int]$Elapsed)
  $max = $script:ProgCols - 14
  if ($max -lt 8)  { $max = 8 }
  if ($max -gt 48) { $max = 48 }
  if ($Label.Length -gt $max) { $Label = $Label.Substring(0, $max - 1) + [char]0x2026 }
  "  $($script:C_LIME)$Glyph$($script:C_RST) $Label $($script:C_DIM)(${Elapsed}s)$($script:C_RST)"
}

# Draw the 2-line region (bar + active item), parking the cursor back at the start
# of the bar line. Relative moves only, so scrolling at the bottom edge stays sane.
function Coop-ProgDraw {
  if (-not (Test-ProgTty)) { return }
  $x = [char]27
  [Console]::Error.Write("`r$x[2K" + (Coop-ProgBar) + "`n")
  [Console]::Error.Write("$x[2K" + $script:ProgSpinline)
  [Console]::Error.Write("$x[1A`r")
}

# Erase the 2-line region, leaving the cursor at the (now empty) bar line, col 0.
function Coop-ProgLift {
  if (-not (Test-ProgTty)) { return }
  $x = [char]27
  [Console]::Error.Write("`r$x[2K")
  [Console]::Error.Write("`n$x[2K")
  [Console]::Error.Write("$x[1A`r")
}

function Coop-ProgBegin {
  param([int]$Total)
  $script:ProgTotal = $Total; $script:ProgDone = 0; $script:ProgSpinline = ''; $script:ProgActive = $true
  try { $script:ProgCols = [Console]::WindowWidth } catch { $script:ProgCols = 80 }
  if ($script:ProgCols -lt 1) { $script:ProgCols = 80 }
  if (Test-ProgTty) { [Console]::Error.Write("$([char]27)[?25l"); Coop-ProgDraw }   # hide cursor, draw 0%
}

function Coop-ProgEnd {
  if ($script:ProgActive -and (Test-ProgTty)) {
    Coop-ProgLift
    $script:ProgSpinline = ''
    [Console]::Error.WriteLine((Coop-ProgBar))            # leave a permanent completed bar
    [Console]::Error.Write("$([char]27)[?25h")            # restore cursor
  }
  $script:ProgActive = $false
}

# --- Logging (progress-aware: lift the pinned bar, print above it, redraw) -----
# All log lines go to stderr. When no progress region is active (the common case —
# doctor/sync/dispatcher) this is a plain WriteLine, exactly as before.
# How long each launch step took, for the window's launch log only (never the
# console): "timing: <step> <ms> ms". -Watch is restarted, so consecutive calls
# time consecutive steps. COOP_LAUNCH_TIMINGS=1 prints them in a terminal too.
function Write-CoopLaunchTiming {
  param([string]$Step, [System.Diagnostics.Stopwatch]$Watch)
  if (-not $Watch) { return }
  $ms = [int]$Watch.Elapsed.TotalMilliseconds
  $Watch.Reset(); $Watch.Start()
  $line = "timing: $Step $ms ms"
  if ($env:COOP_BOOT_LOG) {
    try { [System.IO.File]::AppendAllText($env:COOP_BOOT_LOG, ((Get-Date -Format 'HH:mm:ss') + ' ' + $line + "`r`n")) } catch { }
  }
  if ($env:COOP_LAUNCH_TIMINGS -eq '1') { try { [Console]::Error.WriteLine($line) } catch { } }
}

function Coop-Emit {
  param([string]$Line)
  # The window's launch log (COOP_BOOT_LOG, set by coop.exe for its setup
  # console): every line also lands there with the time, colours stripped,
  # because the console may close at once and nothing else records its stderr.
  if ($env:COOP_BOOT_LOG) {
    try { [System.IO.File]::AppendAllText($env:COOP_BOOT_LOG, ((Get-Date -Format 'HH:mm:ss') + ' ' + ($Line -replace "$([char]27)\[[0-9;?]*[A-Za-z]", '') + "`r`n")) } catch { }
  }
  # Non-TTY branch. The [Console]::Error contract is load-bearing: callers and
  # fixtures replace it via [Console]::SetError($writer) to capture output, so
  # emission MUST go through [Console]::Error. But on Windows PowerShell 5.1 in
  # a nested `powershell -File` context (CI legs invoke fixtures this way)
  # [Console]::Error.WriteLine can throw System.IO.FileLoadException ("assembly
  # name or codebase ... was invalid", observed on GitHub Actions run
  # 34696119275: fresh-install prerequisite leg at this line, and inside the
  # knowledge-timeout fixture's Start-Job). Emission is cosmetic status output:
  # never let it crash install/update/doctor, so fall back in tiers —
  #   1. [Console]::Error.WriteLine  (normal, honors SetError capture)
  #   2. the replaced TextWriter via the [Console]::Error property (same
  #      contract, avoids the method that fails to JIT on those hosts)
  #   3. the PowerShell host API (redirectable; last resort)
  # TTY redraw branch below is unchanged.
  if ($script:ProgActive -and (Test-ProgTty)) {
    Coop-ProgLift
    [Console]::Error.WriteLine($Line)
    Coop-ProgDraw
  } else {
    $emitted = $false
    try { [Console]::Error.WriteLine($Line); $emitted = $true } catch { }
    if (-not $emitted) {
      try { $writer = [Console]::Error; $writer.WriteLine($Line); $emitted = $true } catch { }
    }
    if (-not $emitted) {
      if ($Host.UI -and $Host.UI.WriteErrorLine) { $Host.UI.WriteErrorLine($Line) }
    }
  }
}
function Coop-Say  { param([string]$m) Coop-Emit $m }
function Coop-Info { param([string]$m) Coop-Emit "$($script:C_LIME)$($script:G_BULLET)$($script:C_RST) $m" }
function Coop-Ok   { param([string]$m) Coop-Emit "$($script:C_FOREST)$($script:G_CHECK)$($script:C_RST) $m" }
# Optional second argument is the "how to fix" hint. `coop desktop` also collects
# its launch warnings in $script:CoopWarnSink (a List[string]; $null elsewhere) and
# hands them to the window, whose console closes once the window opens.
$script:CoopWarnSink = $null
function Coop-Warn {
  param([string]$m, [string]$Hint = '')
  $text = $m + $(if ($Hint) { " — $Hint" } else { '' })
  Coop-Emit "$($script:C_OLIVE)!$($script:C_RST) $text"
  if ($null -ne $script:CoopWarnSink) { [void]$script:CoopWarnSink.Add($text) }
}
# A launch note the window shows too (the client folder record, F1): printed like
# Coop-Info and collected with the warnings for `coop desktop`.
function Coop-Notice { param([string]$m) Coop-Info $m; if ($null -ne $script:CoopWarnSink) { [void]$script:CoopWarnSink.Add($m) } }
function Coop-Err  { param([string]$m) Coop-Emit "$($script:C_RED)$($script:G_CROSS)$($script:C_RST) $m" }
function Coop-Die  { param([string]$m) Coop-Err $m; exit 1 }
function Coop-Head { param([string]$m) Coop-Emit "`n$($script:C_BOLD)$($script:C_NAVY)$m$($script:C_RST)" }

# --- The window's setup progress (COOP_BOOT_STATUS) ---------------------------
# coop.exe sets COOP_BOOT_STATUS for its setup console: a small JSON file its
# "Setting up coop" window reads twice a second, so a first launch that takes
# minutes says what it is doing ("Step 4 of 8: Installing coop's Python tools",
# "Python tools (3 of 7): coop-sql-source-control 1.0.12"). The phase travels
# in COOP_BOOT_PHASE/_STEP/_STEPS too, so a child script (sync.ps1 under
# install.ps1) names its items under its parent's step. Written whole to a temp
# file and moved over, so the window never reads half of it; best effort and
# silent, so nothing here can fail a setup. No file without COOP_BOOT_STATUS.
function Write-CoopSetupStatus([string]$Detail) {
  $path = [string]$env:COOP_BOOT_STATUS
  if (-not $path) { return }
  $step = 0; $steps = 0
  [void][int]::TryParse([string]$env:COOP_BOOT_STEP, [ref]$step)
  [void][int]::TryParse([string]$env:COOP_BOOT_STEPS, [ref]$steps)
  $status = [ordered]@{
    schema = 1
    step   = $step
    steps  = $steps
    phase  = [string]$env:COOP_BOOT_PHASE
    detail = $Detail
    since  = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
  }
  try {
    $json = $status | ConvertTo-Json -Compress
    $tmp = "$path.$PID.tmp"
    [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding $false))
    try { Move-Item -LiteralPath $tmp -Destination $path -Force -ErrorAction Stop }
    catch { [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding $false)); Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  } catch { }
}
# A new step: "Step $Step of $Steps: $Phase" (0 of 0 is a phase with no count).
function Set-CoopSetupPhase([int]$Step, [int]$Steps, [string]$Phase, [string]$Detail = '') {
  if (-not $env:COOP_BOOT_STATUS) { return }
  $env:COOP_BOOT_STEP = [string]$Step
  $env:COOP_BOOT_STEPS = [string]$Steps
  $env:COOP_BOOT_PHASE = $Phase
  Write-CoopSetupStatus $Detail
}
# The item inside the current step, e.g. "Python tools (3 of 7): sqlsc 1.0.12".
function Set-CoopSetupDetail([string]$Detail) { Write-CoopSetupStatus $Detail }

# --- Small utilities ----------------------------------------------------------
# Is a command available on PATH?
function Test-Have { param([string]$Name) [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

# macOS, decided without throwing: `& uname` is a terminating error when uname
# is not on PATH (a fixture that strips PATH, or a bare shell), and Windows
# never asks. Windows PowerShell 5.1 has no $IsMacOS, so this stays explicit.
function Test-CoopIsMac {
  if ($env:OS -eq 'Windows_NT') { return $false }
  if (-not (Test-Have 'uname')) { return $false }
  try { return ([string](& uname -s 2>$null) -eq 'Darwin') } catch { return $false }
}

# Pick a usable python interpreter that ACTUALLY runs — not the Windows Store
# App-Execution-Alias stub. python.org's installer never creates python3.exe, so
# on stock Windows `python3` resolves ONLY to the Store stub under
# ...\WindowsApps\: Get-Command succeeds while `--version` prints nothing.
# Prefer python3, fall back to python; $null when neither is real.
# THE one python resolver; don't re-add per-script copies.
# The answer is kept per exact PATH (a launch asks six or more times, and each
# `--version` is a process start); a changed PATH asks again.
$script:CoopPythonCacheSet = $false
$script:CoopPythonCachePath = $null
$script:CoopPythonCacheValue = $null
function Get-CoopPython {
  if ($script:CoopPythonCacheSet -and ([string]$env:PATH -ceq $script:CoopPythonCachePath)) { return $script:CoopPythonCacheValue }
  $found = $null
  foreach ($name in @('python3', 'python')) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $c) { continue }
    if ($c.Source -and $c.Source -match '\\WindowsApps\\') { continue }
    $v = (& $c.Source --version 2>&1 | ForEach-Object { $_.ToString() }) -join ' '
    if ($v -match '\d+\.\d+') { $found = $c.Source; break }
  }
  $script:CoopPythonCachePath = [string]$env:PATH
  $script:CoopPythonCacheValue = $found
  $script:CoopPythonCacheSet = $true
  return $found
}
# After installing Python (PATH may be unchanged): ask afresh.
function Reset-CoopPythonCache { $script:CoopPythonCacheSet = $false }

# Is Microsoft ODBC Driver 18+ for SQL Server registered? Windows reads the ODBC
# driver list in the registry; elsewhere `odbcinst -q -d` (unixODBC).
function Test-CoopOdbcDriver18 {
  $names = @()
  if ($env:OS -eq 'Windows_NT') {
    $key = Get-Item -LiteralPath 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers' -ErrorAction SilentlyContinue
    if ($key) { $names = @($key.GetValueNames()) }
  } elseif (Test-Have 'odbcinst') {
    $names = @(& odbcinst -q -d 2>$null | ForEach-Object { ([string]$_).Trim('[', ']', ' ') })
  }
  foreach ($n in $names) {
    if ($n -match '^ODBC Driver (\d+) for SQL Server$' -and [int]$Matches[1] -ge 18) { return $true }
  }
  return $false
}

# --- Prerequisite gate: ONE ordered table shared by install and doctor ----------
# Rows are in dependency order. Each row: Order, Name, Required, Ok, Detail, Fix.
# Fix is the exact command to print; ' then ' separates two steps. Install stops
# when a Required row is not Ok; doctor reports the same rows with the same text.
function Get-CoopPrereqs([bool]$NoFabric = $false) {
  $win = ($env:OS -eq 'Windows_NT')
  $mac = (-not $win) -and (Test-CoopIsMac)
  if ($win) {
    $fix = @{
      git = 'winget install --id Git.Git -e'; node = 'winget install --id OpenJS.NodeJS.LTS -e'
      python = 'winget install --id Python.Python.3.12 -e'
      pipx = 'py -3.12 -m pip install --user pipx then py -3.12 -m pipx ensurepath'
      az = 'winget install --id Microsoft.AzureCLI -e'; odbc = 'winget install --id Microsoft.msodbcsql.18 -e'
      pipxUpgrade = $true
    }
  } elseif ($mac) {
    $fix = @{
      git = 'xcode-select --install'; node = 'brew install node'; python = 'brew install python@3.12'
      pipx = 'brew install pipx then pipx ensurepath'; az = 'brew install azure-cli'
      odbc = 'brew tap microsoft/mssql-release https://github.com/Microsoft/homebrew-mssql-release then brew install msodbcsql18'
      pipxUpgrade = $false
    }
  } else {
    $fix = @{
      git = 'sudo apt-get install -y git'; node = 'see https://nodejs.org/en/download'
      python = 'sudo apt-get install -y python3.12 python3.12-venv'
      pipx = 'sudo apt-get install -y pipx then pipx ensurepath'
      az = 'curl -sL https://aka.ms/InstallAzureCLIDeb | sudo bash'
      odbc = 'see https://learn.microsoft.com/sql/connect/odbc/linux-mac/installing-the-microsoft-odbc-driver-for-sql-server'
      pipxUpgrade = $false
    }
  }
  $ver = { param([string]$Exe) $o = (& $Exe --version 2>&1 | Out-String); $m = [regex]::Match($o, '\d+\.\d+(\.\d+)?'); if ($m.Success) { $m.Value } else { '' } }
  $rows = @()
  $row = { param($o, $n, $req, $ok, $det, $f) [pscustomobject]@{ Order = $o; Name = $n; Required = $req; Ok = [bool]$ok; Detail = $det; Fix = $f } }

  # The window package carries Git, Python with pipx, and the Azure CLI (D1k): a
  # row met by the package's own copy says so.
  $bundledNote = {
    param([string]$Name, [string]$Detail)
    $c = Get-Command $Name -ErrorAction SilentlyContinue
    if ($c -and $c.Source -and (Test-CoopBundledPath $c.Source)) { if ($Detail) { return "$Detail, bundled with the coop window" } else { return 'bundled with the coop window' } }
    return $Detail
  }
  $gitOk = Test-Have 'git'
  $rows += & $row 1 'Git' $true $gitOk $(if ($gitOk) { & $bundledNote 'git' (& $ver 'git') } else { 'not found' }) $fix.git

  $nodeMin = Coop-ManifestGet -Key 'node.min' -Default '22.19.0'
  $nodeOk = $false; $nodeDet = 'not found'
  if (Test-Have 'node') {
    $nv = & $ver 'node'
    if ($nv -and ([version]$nv -ge [version]$nodeMin)) { $nodeOk = $true; $nodeDet = $nv }
    else { $nodeDet = "$(if ($nv) { $nv } else { 'unknown version' }) is older than $nodeMin" }
  }
  # The window package carries its own Node (D1d), so the row is never a fix there.
  if ($nodeOk -and (Test-CoopBundledRuntime)) { $nodeDet = "$nodeDet, bundled with the coop window" }
  $rows += & $row 2 "Node.js $nodeMin or newer" $true $nodeOk $nodeDet $fix.node

  # The Fabric CLI cannot run on 3.14, so it needs 3.10-3.13. A pipx that can
  # fetch a standalone Python (1.5+, Get-CoopPipxFetchPythonFlag) supplies its own
  # 3.12 for the Fabric CLI, so 3.14 plus that pipx also passes. pipx counts here
  # exactly as row 4 counts it: on PATH, or reachable as `<python> -m pipx`.
  $pyOk = $false; $pyDet = 'not found'; $pyFix = $fix.python
  $fabPy = if (-not $NoFabric) { Get-CoopFabricBootstrapPython } else { $null }
  $genPy = Get-CoopPython
  $genVer = if ($genPy) { & $ver $genPy } else { '' }
  $genOk = $genVer -and ([version]$genVer -ge [version]'3.10')
  $pipxDet = 'not found'; $pipxVia = @()
  if (Test-Have 'pipx') { $pipxDet = & $ver 'pipx'; $pipxVia = @('pipx') }
  else {
    foreach ($p in @($fabPy, $genPy)) {
      if (-not $p) { continue }
      if (Test-CoopPythonModulePipx $p) { $pipxDet = "via $p -m pipx"; $pipxVia = @($p, '-m', 'pipx'); break }
    }
  }
  # A general Python that is itself 3.10-3.13 is Fabric-compatible even when the
  # Fabric resolver's probe misses it (#81: Windows PowerShell 5.1 quoting). pipx
  # is probed only when it is the deciding factor (a 3.14+ Python and nothing
  # older), so the row stays cheap.
  $genFabOk = $genOk -and ([version]$genVer -lt [version]'3.14')
  if ($fabPy) { $pyOk = $true; $pyDet = & $ver $fabPy }
  elseif ($genOk -and ($NoFabric -or $genFabOk)) { $pyOk = $true; $pyDet = $genVer }
  elseif ($genOk -and $pipxVia.Count -gt 0 -and (Get-CoopPipxFetchPythonFlag $pipxVia)) {
    $pyOk = $true; $pyDet = "$genVer; pipx fetches 3.12 for the Fabric CLI"
  } elseif ($genOk) {
    $pyDet = "$genVer only; the Fabric CLI needs 3.10-3.13"
    # Windows: a pipx that is present but too old to fetch a Python is repaired
    # without winget or an administrator — upgrading pipx (1.12+) lets it download
    # a standalone 3.12 for the Fabric CLI. Elsewhere the package manager's Python
    # stays the fix (pip --user is refused on Debian-family Pythons, PEP 668).
    if ($pipxVia.Count -gt 0 -and $fix.pipxUpgrade) { $pyFix = "$genPy -m pip install --user --upgrade pipx then $genPy -m pipx ensurepath" }
  }
  elseif ($genVer) { $pyDet = "$genVer is older than 3.10" }
  if ($pyOk -and $fabPy -and (Test-CoopBundledPath $fabPy)) { $pyDet = "$pyDet, bundled with the coop window" }
  $rows += & $row 3 'Python 3.10-3.13 (3.12 recommended)' $true $pyOk $pyDet $pyFix

  if ($pipxVia.Count -gt 0 -and $pipxVia[0] -eq 'pipx') { $pipxDet = & $bundledNote 'pipx' $pipxDet }
  $rows += & $row 4 'pipx' $true ($pipxVia.Count -gt 0) $pipxDet $fix.pipx

  $azOk = Test-Have 'az'
  $rows += & $row 5 'Azure CLI' $true $azOk $(if ($azOk) { & $bundledNote 'az' '' } else { 'not found' }) $fix.az

  # Not blocking here: install offers ODBC with its license prompt after the
  # Fabric CLI, and doctor checks that the Fabric runtime can load it. The window
  # package installs its own copy there with one administrator prompt (D1k).
  $odbcOk = Test-CoopOdbcDriver18
  $odbcFix = $fix.odbc
  if ($script:CoopBundledOdbc) { $odbcFix = 'see below: this setup installs it from the coop window package (Windows asks for administrator permission once)' }
  $rows += & $row 6 'ODBC Driver 18 for SQL Server' $false $odbcOk $(if ($odbcOk) { '' } else { 'not found; needed for live SQL' }) $odbcFix

  $teOk = Test-Have 'te'
  $rows += & $row 7 'Tabular Editor CLI (optional, BPA reviews)' $false $teOk $(if ($teOk) { '' } else { 'not found' }) 'download te from https://tabulareditor.com/product/features-and-tools/tabular-editor-cli, put it on PATH, then: te auth login'
  return $rows
}

# --- One profile root (master plan S3) ----------------------------------------
# The ONE meaning of the location variables, mirrored by lib/coop_paths.py and
# lib/paths.mjs:
#   COOP_DIR is the PARENT of .coop: the profile dir is $COOP_DIR\.coop, default
#   $HOME\.coop (config, user.json, agent\, support\, standards\, devops\).
#   The agent dir Pi ACTUALLY loads is one chain everywhere: PI_CODING_AGENT_DIR
#   -> COOP_NO_ISOLATE truthy (1|true|yes|on, any case) -> $HOME\.pi\agent
#   -> COOP_AGENT_DIR -> <profile dir>\agent.
# With no variables set every helper yields the historical ~/.coop/... path.
# Write the production unlock grant (master plan G1) for one client; returns the grant.
# The caller has already checked that a person asked for it at their own console.
function Write-CoopProdUnlock {
  param([string]$File, [string]$Client, [int]$Minutes)
  $now = (Get-Date).ToUniversalTime()
  $grant = [ordered]@{
    schema_version = 1
    id             = ([guid]::NewGuid().ToString('N')).Substring(0, 8)
    client         = $Client
    minutes        = $Minutes
    created_at     = $now.ToString('o')
    expires_at     = $now.AddMinutes($Minutes).ToString('o')
  }
  $dir = Split-Path -Parent $File
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $json = [pscustomobject]$grant | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($File, $json, (New-Object System.Text.UTF8Encoding $false))
  return $grant
}

function Get-CoopProfileDir {
  $base = if ($env:COOP_DIR) { $env:COOP_DIR } else { $HOME }
  return (Join-Path $base '.coop')
}

# The fleet/integration config written by scripts/onboard.py.
function Get-CoopConfigFile { return (Join-Path (Get-CoopProfileDir) 'config') }

# The local user profile written by scripts/onboard.py.
function Get-CoopUserProfileFile { return (Join-Path (Get-CoopProfileDir) 'user.json') }

# The machine-level profile (master plan P1): one user.json per machine for the
# team's VMs, where every client is its own Windows user and one person owns the
# machine. COOP_MACHINE_DIR names its folder (tests, sandboxes); else
# %ProgramData%\coop on Windows and /etc/coop elsewhere. It holds only the
# person's name and communication preference, never anything client-shaped; the
# per-user file wins field by field (mirror of lib/paths.mjs machineProfilePath).
function Get-CoopMachineProfileDir {
  if ($env:COOP_MACHINE_DIR) { return [string]$env:COOP_MACHINE_DIR }
  if ($env:ProgramData) { return (Join-Path $env:ProgramData 'coop') }
  if ([System.IO.Path]::DirectorySeparatorChar -eq '\') { return 'C:\ProgramData\coop' }
  return '/etc/coop'
}
function Get-CoopMachineProfileFile { return (Join-Path (Get-CoopMachineProfileDir) 'user.json') }

# --- File tiers (F2, Aaron 2026-10-20) -----------------------------------------
# coop keeps its files in three places, named the same way everywhere coop speaks:
#   this machine   Get-CoopMachineProfileDir (%ProgramData%\coop): the program,
#                  the standards, the person's name and preferences
#   this client    Get-CoopProfileDir (%USERPROFILE%\.coop; one Windows user is
#                  one client): sessions, memory, backups, drafts
#   the repository <repo>\.coop: the team's project file, client skills and prompts
# Mirrors of lib/paths.mjs (standardsLocation, backupDirFor, draftsDirFor,
# repositoryCoopDir) and lib/coop_paths.py. Task logs stay in the repository.

# True when $Dir exists and this process can create a file in it (the one honest
# test on Windows, where an ACL check says yes to every existing folder).
function Test-CoopDirWritable {
  param([string]$Dir)
  if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { return $false }
  $probe = Join-Path $Dir ('.coop-write-probe-' + $PID + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  try {
    [System.IO.File]::WriteAllText($probe, '')
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    return $true
  } catch { return $false }
}

# Where the standards live: @{ Root; Tier } with Tier 'override' (COOP_STANDARDS_ROOT
# names the canonical checkout, as it always has, so the root is its parent),
# 'machine' (<machine dir>\standards exists and is writable by this process: once
# per machine, refreshed with every update) or 'client' (<profile dir>\standards,
# the place before F2). canonical\ and snapshots\ live under the root.
function Get-CoopStandardsLocation {
  if ($env:COOP_STANDARDS_ROOT) {
    $full = [System.IO.Path]::GetFullPath([string]$env:COOP_STANDARDS_ROOT).TrimEnd('\', '/')
    return @{ Root = (Split-Path -Parent $full); Tier = 'override' }
  }
  $machine = Join-Path (Get-CoopMachineProfileDir) 'standards'
  if (Test-CoopDirWritable $machine) { return @{ Root = $machine; Tier = 'machine' } }
  return @{ Root = (Join-Path (Get-CoopProfileDir) 'standards'); Tier = 'client' }
}
function Get-CoopStandardsRoot { return [string](Get-CoopStandardsLocation).Root }

# The words doctor and the launcher use for a tier.
function Get-CoopTierLabel {
  param([string]$Tier)
  switch ($Tier) {
    'machine' { return 'this machine' }
    'client' { return 'this client' }
    'override' { return 'COOP_STANDARDS_ROOT' }
    default { return $Tier }
  }
}

# The one launch line the first time this user's launches use the machine
# standards folder (marker <profile dir>\standards-moved). Silent otherwise.
function Write-CoopStandardsPlaceNote {
  $loc = Get-CoopStandardsLocation
  if ($loc.Tier -ne 'machine') { return }
  $marker = Join-Path (Get-CoopProfileDir) 'standards-moved'
  if (Test-Path -LiteralPath $marker -PathType Leaf) { return }
  Coop-Info "Standards now live once on this machine: $($loc.Root), refreshed with every update."
  try {
    $dir = Split-Path -Parent $marker
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [System.IO.File]::WriteAllText($marker, ((Get-Date).ToUniversalTime().ToString('o') + "`n"), (New-Object System.Text.UTF8Encoding $false))
  } catch { }
}

# This client's backups and drafts: one folder per repository under each.
function Get-CoopBackupsRoot { return (Join-Path (Get-CoopProfileDir) 'backups') }
function Get-CoopDraftsRoot { return (Join-Path (Get-CoopProfileDir) 'drafts') }

# The name of the repository holding $StartDir: the project file's `repositories`
# key whose local_path is that repository (COOP_PROJECT_YML, else the nearest
# project file at or above the repository), else the git root's folder name,
# else the folder's own name (a folder in no repository).
function Get-CoopRepositoryName {
  param([string]$StartDir = (Get-Location).Path)
  $full = [System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')
  if (Test-Path -LiteralPath $full -PathType Leaf) { $full = Split-Path -Parent $full }
  $gitRoot = Find-CoopGitRoot $full
  if (-not $gitRoot) {
    # No git: the folder whose .coop\project.yml is nearest above, else the folder itself.
    $above = Find-CoopContractAbove $full
    $folder = if ($above) { Split-Path -Parent (Split-Path -Parent $above) } else { $full }
    $leaf = Split-Path -Leaf $folder
    if ($leaf) { return $leaf } else { return 'root' }
  }
  $contract = ''
  if ($env:COOP_PROJECT_YML -and (Test-Path -LiteralPath $env:COOP_PROJECT_YML -PathType Leaf)) { $contract = [string]$env:COOP_PROJECT_YML }
  else { $contract = Find-CoopContractAbove $gitRoot }
  if ($contract) {
    $root = Split-Path -Parent (Split-Path -Parent $contract)
    $target = [System.IO.Path]::GetFullPath($gitRoot).TrimEnd('\', '/')
    foreach ($entry in @(Get-CoopContractRepositories $contract)) {
      $value = [string]$entry.LocalPath
      if ($value -match '^~([\\/]|$)') { $value = (Join-Path $HOME $value.Substring(1).TrimStart('\', '/')) }
      $resolved = [System.IO.Path]::GetFullPath((Join-Path $root $value)).TrimEnd('\', '/')
      if ([string]::Equals($resolved, $target, [System.StringComparison]::OrdinalIgnoreCase)) { return [string]$entry.Name }
    }
  }
  $leaf = Split-Path -Leaf $gitRoot
  if ($leaf) { return $leaf } else { return 'root' }
}

# <profile dir>\backups\<repository name> and <profile dir>\drafts\<repository name>
# for the repository holding $StartDir.
function Get-CoopBackupDir {
  param([string]$StartDir = (Get-Location).Path)
  return (Join-Path (Get-CoopBackupsRoot) (Get-CoopRepositoryName $StartDir))
}
function Get-CoopDraftsDir {
  param([string]$StartDir = (Get-Location).Path)
  return (Join-Path (Get-CoopDraftsRoot) (Get-CoopRepositoryName $StartDir))
}

# Hand the launch folder's backup and drafts folders to Pi and the window
# (COOP_BACKUP_DIR, COOP_DRAFTS_DIR), so the agent, the extensions and the
# Changes pane name the same places. Called right after Set-CoopProjectYmlEnv
# (the repository name reads COOP_PROJECT_YML when it is set).
function Set-CoopClientFolderEnv {
  param([string]$StartDir = (Get-Location).Path)
  $name = Get-CoopRepositoryName $StartDir
  $env:COOP_BACKUP_DIR = Join-Path (Get-CoopBackupsRoot) $name
  $env:COOP_DRAFTS_DIR = Join-Path (Get-CoopDraftsRoot) $name
  return $name
}

# --- Cleanup (Aaron 2026-11-11) -------------------------------------------------
# coop's own files that would otherwise grow without end: this client's saved
# sessions (<agent dir>\sessions, Pi's *.jsonl), backups and drafts. A file goes
# once it is older than the cleanup age (default 45 days; ~/.coop/config
# "cleanup": {"days": N}, 0 turns it off). Its age is the NEWER of its creation
# and last-write times, because a backup copied with Copy-Item keeps the source
# file's old write time. Emptied folders go too; the three roots stay. Links and
# junctions are never followed or removed. It runs once a day at launch (so the
# first launch after the update clears what built up before it) and on demand with
# `coop cleanup`. Logs cap themselves (Add-CoopUpdateLogLine, the guardrails audit,
# the window's launch log) and the updates folder is emptied by each update.
$script:CoopCleanupDefaultDays = 45

# The cleanup age in days: 0 means off. A missing, unreadable or invalid setting
# is the default.
function Get-CoopCleanupDays {
  $f = Get-CoopConfigFile
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return $script:CoopCleanupDefaultDays }
  try {
    $cfg = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($null -eq $cfg -or -not $cfg.PSObject.Properties['cleanup'] -or $null -eq $cfg.cleanup) { return $script:CoopCleanupDefaultDays }
    if (-not $cfg.cleanup.PSObject.Properties['days']) { return $script:CoopCleanupDefaultDays }
    $raw = [string]$cfg.cleanup.days
    $n = 0
    if ([int]::TryParse($raw, [ref]$n) -and $n -ge 0 -and $n -le 3650) { return $n }
  } catch { }
  return $script:CoopCleanupDefaultDays
}

# The one writer of ~/.coop/config is lib\features.mjs (FEATURES-DESIGN, the
# Features list): a lock file, a re-read, a temp file renamed over, every other
# key kept, and a file that does not parse left as it is. PowerShell runs its
# CLI on Get-CoopConfigFile instead of rewriting the file itself (no
# ConvertTo-Json round trip under Windows PowerShell 5.1). Returns
# @{ Rc; Out; Err } with the CLI's exit code, stdout and stderr as text.
function Invoke-CoopFeaturesCli {
  param([string[]]$CliArgs = @())
  if (-not (Test-Have 'node')) { return @{ Rc = 127; Out = ''; Err = 'Node.js is not on PATH (coop needs it; run coop doctor)' } }
  $cli = Join-Path $script:CoopRoot 'lib\features.mjs'
  $all = @($CliArgs) + @('--file', (Get-CoopConfigFile))
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $items = @(& node $cli @all 2>&1)
    $rc = $LASTEXITCODE
  } finally { $ErrorActionPreference = $eap }
  $outLines = @()
  $errLines = @()
  foreach ($item in $items) {
    if ($item -is [System.Management.Automation.ErrorRecord]) { $errLines += [string]$item.Exception.Message }
    else { $outLines += [string]$item }
  }
  return @{ Rc = $rc; Out = ($outLines -join "`n"); Err = (($errLines -join "`n").Trim()) }
}

# Client instructions (CW1): what lib\client-rules.mjs (the one loader) would load
# for -Cwd, as @{ Data; Error }. Data carries `line` (the session-start line) and
# `problems` (lines or files left out and why). Its JSON is ASCII (non-ASCII is
# escaped), so no console code page garbles a path in it.
function Get-CoopClientRulesStatus([string]$Cwd) {
  if (-not $Cwd) { $Cwd = (Get-Location).ProviderPath }
  # A trailing backslash before the closing quote PS 5.1 adds around a path with
  # spaces escapes that quote for node; keep a drive root (C:\) as it is.
  if ($Cwd.Length -gt 3) { $Cwd = $Cwd.TrimEnd('\', '/') }
  return (Invoke-CoopNodeJsonStatus 'lib\client-rules.mjs' @('status', '--json', '--cwd', $Cwd))
}

# Change history (CW2) for doctor: lib\action-history.mjs status --json (ASCII
# JSON): @{ Data = { root, stores, months, bytes, cap, linked }; Error }.
function Get-CoopHistoryStatus {
  return (Invoke-CoopNodeJsonStatus 'lib\action-history.mjs' @('status', '--json'))
}

# One of coop's Node status CLIs (ASCII JSON on stdout) as @{ Data; Error }: Data
# the parsed object ($null when there is none), Error why not ("" when it worked).
function Invoke-CoopNodeJsonStatus([string]$Script, [string[]]$CliArgs) {
  if (-not (Test-Have 'node')) { return @{ Data = $null; Error = 'Node.js is not on PATH (coop needs it; run coop doctor)' } }
  $cli = Join-Path $script:CoopRoot $Script
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $items = @(& node $cli @CliArgs 2>&1)
    $rc = $LASTEXITCODE
  } finally { $ErrorActionPreference = $eap }
  $out = @($items | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_ }) -join "`n"
  $err = (@($items | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { [string]$_.Exception.Message }) -join "`n").Trim()
  $data = $null
  if ($rc -eq 0 -and $out) { try { $data = $out | ConvertFrom-Json } catch { $data = $null } }
  if ($null -ne $data) { return @{ Data = $data; Error = '' } }
  if (-not $err) { $err = "$Script exited $rc" }
  return @{ Data = $null; Error = $err }
}

# The writer's --json answer as @{ Data; Error }: Data is the parsed object
# ($null when there is none), Error the reason a call failed ("" when it did
# not). Its JSON is ASCII, so no console code page garbles a path in it.
function ConvertFrom-CoopFeaturesReply($Reply) {
  $data = $null
  if ($Reply.Out) { try { $data = $Reply.Out | ConvertFrom-Json } catch { $data = $null } }
  if ($Reply.Rc -eq 0 -and $null -ne $data) { return @{ Data = $data; Error = '' } }
  $why = ''
  if ($null -ne $data -and $data.PSObject.Properties['error'] -and $data.error) { $why = [string]$data.error }
  elseif ($Reply.Err) { $why = [string]$Reply.Err }
  else { $why = "the settings writer (lib\features.mjs) exited $($Reply.Rc)" }
  return @{ Data = $data; Error = $why }
}

# Save the cleanup age in ~/.coop/config, keeping every other key (through the
# one writer). Throws with the writer's reason when it could not be saved.
function Set-CoopCleanupDays([int]$Days) {
  $reply = ConvertFrom-CoopFeaturesReply (Invoke-CoopFeaturesCli @('cleanup-days', [string]$Days, '--json'))
  if ($reply.Error) { throw $reply.Error }
}

# The kinds of thing the cleanup removes in this setup, by target name, in the
# order it takes them. A target whose name is not here is not cleaned.
function Get-CoopCleanupKinds {
  $kinds = @('sessions', 'backups', 'large backups', 'drafts', 'memory copies', 'temp files', 'old coop web profile', 'old standards copies', 'old backups', 'stray NUL files', 'stray %SystemDrive% folders', 'old window data', 'old change history', 'old live SQL history')
  $not = @()
  if (Test-CoopNoIsolate) { $not += @('sessions', 'memory copies') }
  if (-not (Test-CoopWindowsHost)) { $not += 'stray NUL files' }
  if (-not (Test-CoopHistoryOn)) { $not += 'old live SQL history' }
  return @($kinds | Where-Object { $not -notcontains $_ })
}

# The folders the cleanup looks in, with the files it may remove there. Sessions
# only when coop runs isolated: a personal ~/.pi agent dir is never touched.
# The first three are what the person's age (cleanup.days) is about. The rest
# (Extra) are things coop or its parts leave behind and nobody reads again, found
# on a real machine on 2026-11-24; a row for one shows only when something is there.
#   Filter   file-name patterns, any depth under Root
#   Entries  when set, only Root's direct children with these names are looked in
#   Days     a fixed age for this target (0: the person's age)
#   DropRoot the emptied Root goes too
# -Kinds limits it to those names. -Listing (Get-CoopCleanupListing, never a
# removal) adds what is looked at but not due, marked Held, so a row can say what
# is there.
function Get-CoopCleanupTargets {
  param([string]$StartDir = (Get-Location).Path, [int]$Days = (Get-CoopCleanupDays), [datetime]$Now = [datetime]::UtcNow, [string[]]$Kinds = @(Get-CoopCleanupKinds), [switch]$Listing)
  $targets = @()
  $isolated = -not (Test-CoopNoIsolate)
  $profileDir = Get-CoopProfileDir
  if ($isolated) { $targets += [pscustomobject]@{ Name = 'sessions'; Root = (Join-Path (Get-CoopPiAgentDir) 'sessions'); Filter = @('*.jsonl'); Entries = @(); Days = 0; Extra = $false; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false } }
  $big = Get-CoopLargeBackupBytes
  $targets += [pscustomobject]@{ Name = 'backups'; Root = (Get-CoopBackupsRoot); Filter = @('*'); Entries = @(); Days = 0; Extra = $false; DropRoot = $false; MinBytes = 0; MaxBytes = $big; FilesOnly = $false; All = $false }
  # A backup of $big bytes or more (an installer, an archive, a report file) is
  # kept a week, not the cleanup age: two of them were 216 MB of one client's
  # backups (Aaron, 2026-11-24).
  $targets += [pscustomobject]@{ Name = 'large backups'; Root = (Get-CoopBackupsRoot); Filter = @('*'); Entries = @(); Days = 7; Extra = $true; DropRoot = $false; MinBytes = $big; MaxBytes = 0; FilesOnly = $false; All = $false }
  $targets += [pscustomobject]@{ Name = 'drafts'; Root = (Get-CoopDraftsRoot); Filter = @('*'); Entries = @(); Days = 0; Extra = $false; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false }
  # The memory extension's own safety copies (.failures.md.recovery-<n>,
  # .USER.md.retired-<n>): about 95 MB in one week, never read again after a
  # week. The memory files themselves and its database are not matched.
  if ($isolated) { $targets += [pscustomobject]@{ Name = 'memory copies'; Root = (Join-Path (Get-CoopPiAgentDir) 'pi-hermes-memory'); Filter = @('.*.md.recovery-*', '.*.md.retired-*'); Entries = @(); Days = 7; Extra = $true; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false } }
  # Pi's per-call temp files: left after every tool call that used one.
  $targets += [pscustomobject]@{ Name = 'temp files'; Root = ([System.IO.Path]::GetTempPath().TrimEnd('\', '/')); Filter = @('*'); Entries = @('pi-codemode-*', 'pi-mcp-output-*', 'pi-bash-*'); Days = 2; Extra = $true; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false }
  # The browser profile of the retired `coop web`.
  $targets += [pscustomobject]@{ Name = 'old coop web profile'; Root = (Join-Path $profileDir 'web-app-profile'); Filter = @('*'); Entries = @(); Days = 0; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false }
  # This user's standards copies, once launches use the machine's folder (the
  # standards-moved marker, Write-CoopStandardsPlaceNote).
  try {
    $moved = ($Kinds -contains 'old standards copies') -and (Get-CoopStandardsLocation).Tier -ceq 'machine' -and (Test-Path -LiteralPath (Join-Path $profileDir 'standards-moved') -PathType Leaf)
    if ($moved -or $Listing) {
      $targets += [pscustomobject]@{ Name = 'old standards copies'; Root = (Join-Path $profileDir 'standards'); Filter = @('*'); Entries = @(); Days = 7; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false; Held = (-not $moved); Note = 'not old yet: launches may still use them' }
    }
  } catch { if ($Listing) { throw } }
  # Backups from before v0.38.0, when they were written to a .backups folder in
  # the repository or in the client folder beside it (Aaron, 2026-11-24: the same
  # age rule as today's backups). A .backups folder with a file git tracks is
  # someone's own and is left alone.
  $legacyRoots = @(if ($Kinds -contains 'old backups') { Get-CoopLegacyBackupRoots $StartDir })
  foreach ($legacy in $legacyRoots) {
    $targets += [pscustomobject]@{ Name = 'old backups'; Root = $legacy; Filter = @('*'); Entries = @(); Days = 0; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false }
  }
  if ($Listing -and $Kinds -contains 'old backups') {
    # Looked for, but not there or not coop's: no Filter, so none of it is counted.
    foreach ($other in @(Get-CoopLegacyBackupRoots $StartDir -Candidates | Where-Object { $legacyRoots -notcontains $_ })) {
      $targets += [pscustomobject]@{ Name = 'old backups'; Root = $other; Filter = @(); Entries = @(); Days = 0; Extra = $true; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false; Held = $true; Note = 'git tracks files there: left alone' }
    }
  }
  # A file named NUL: a shell that is not cmd (Git Bash, PowerShell) wrote one
  # for a command's `> NUL`. Windows reserves the name, so nobody keeps work in
  # one, and Explorer cannot delete it. Windows only; a file, never a folder.
  if ((Test-CoopWindowsHost) -and $Kinds -contains 'stray NUL files') {
    foreach ($dir in @(Get-CoopStrayNulDirs $StartDir)) {
      $targets += [pscustomobject]@{ Name = 'stray NUL files'; Root = $dir; Filter = @('*'); Entries = @('NUL'); Days = 1; Extra = $true; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $true; All = $false }
    }
  }
  # A folder literally named %SystemDrive% (with ProgramData\Microsoft\Windows\
  # Caches inside): a program that could not expand the variable made it in its
  # working folder. Which program is not known: coop's taskkill, started with
  # only SystemRoot, was tested on the dev VM (2026-11-24) and does not.
  # Nobody keeps work under that name. Same folders as NUL.
  foreach ($dir in @(if ($Kinds -contains 'stray %SystemDrive% folders') { Get-CoopStrayNulDirs $StartDir })) {
    $literal = Join-Path $dir '%SystemDrive%'
    if ($Listing -or (Test-Path -LiteralPath (Join-Path $literal 'ProgramData') -PathType Container)) {
      $targets += [pscustomobject]@{ Name = 'stray %SystemDrive% folders'; Root = $literal; Filter = @('*'); Entries = @('ProgramData'); Days = 1; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false; DropEmptyRoot = $true }
    }
  }
  # The window keeps one data folder per coop checkout (desktop\main.mjs). One
  # that no window has opened for the cleanup age goes whole; the one used last
  # always stays.
  foreach ($stale in @(if ($Kinds -contains 'old window data') { Get-CoopStaleDesktopDataDirs -Days $Days -Now $Now })) {
    $targets += [pscustomobject]@{ Name = 'old window data'; Root = $stale; Filter = @('*'); Entries = @(); Days = 0; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $true }
  }
  # Change history (FEATURES-DESIGN CW2, Aaron 2026-11-26: the cleanup age): a
  # month folder whose whole month is older than the age goes whole, never a
  # single file inside a month (its log names the blobs beside it).
  foreach ($month in @(if ($Kinds -contains 'old change history') { Get-CoopStaleHistoryMonthDirs -Days $Days -Now $Now })) {
    $targets += [pscustomobject]@{ Name = 'old change history'; Root = $month; Filter = @('*'); Entries = @(); Days = 0; Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $true; DropEmptyRoot = $true }
  }
  # Live SQL rows (Aaron 2026-11-30: not kept forever): their own day folders go
  # whole after 30 days, or cleanup.days when that is shorter. Only while Change
  # history is on: off removes nothing it did not remove before.
  if ($Kinds -contains 'old live SQL history') {
    foreach ($day in @(Get-CoopStaleHistoryLiveDayDirs -Days $Days -Now $Now)) {
      $targets += [pscustomobject]@{ Name = 'old live SQL history'; Root = $day; Filter = @('*'); Entries = @(); Days = (Get-CoopLiveHistoryDays -Days $Days); Extra = $true; DropRoot = $true; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $true; DropEmptyRoot = $true }
    }
  }
  if ($Listing) {
    # The folders of the three whole-folder kinds that are not due.
    $held = @()
    if ($Kinds -contains 'old window data') { $held += @(Get-CoopStaleDesktopDataDirs -Days $Days -Now $Now -Held | ForEach-Object { @{ Name = 'old window data'; Root = $_; Days = 0 } }) }
    if ($Kinds -contains 'old change history') { $held += @(Get-CoopStaleHistoryMonthDirs -Days $Days -Now $Now -Held | ForEach-Object { @{ Name = 'old change history'; Root = $_; Days = 0 } }) }
    if ($Kinds -contains 'old live SQL history') { $held += @(Get-CoopStaleHistoryLiveDayDirs -Days $Days -Now $Now -Held | ForEach-Object { @{ Name = 'old live SQL history'; Root = $_; Days = (Get-CoopLiveHistoryDays -Days $Days) } }) }
    foreach ($h in $held) {
      $targets += [pscustomobject]@{ Name = $h.Name; Root = $h.Root; Filter = @('*'); Entries = @(); Days = $h.Days; Extra = $true; DropRoot = $false; MinBytes = 0; MaxBytes = 0; FilesOnly = $false; All = $false; Held = $true }
    }
  }
  return @($targets | Where-Object { $Kinds -contains $_.Name })
}

# Live SQL rows are kept 30 days, or cleanup.days when that is shorter
# (lib\action-history.mjs liveRetentionDays). 0 (cleanup off) keeps 30.
$script:CoopLiveHistoryDays = 30
function Get-CoopLiveHistoryDays {
  param([int]$Days = (Get-CoopCleanupDays))
  if ($Days -gt 0 -and $Days -lt $script:CoopLiveHistoryDays) { return $Days }
  return $script:CoopLiveHistoryDays
}

# Change history's switch as lib\features.mjs reads it: on unless the config says
# features.history false; a config that does not parse is off (fail safe).
function Test-CoopHistoryOn {
  $f = Get-CoopConfigFile
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return $true }
  try {
    # -ErrorAction Stop: a locked or unreadable config is off, even under
    # bin\coop.ps1's $ErrorActionPreference = 'Continue'.
    $raw = Get-Content -LiteralPath $f -Raw -Encoding UTF8 -ErrorAction Stop
    if ($null -eq $raw -or -not $raw.Trim()) { return $true }
    $cfg = $raw | ConvertFrom-Json -ErrorAction Stop
    # Only a JSON object (lib\features.mjs): an array or a bare value is off.
    if ($null -eq $cfg -or $cfg -isnot [System.Management.Automation.PSCustomObject]) { return $false }
    if (-not $cfg.PSObject.Properties['features'] -or $null -eq $cfg.features) { return $true }
    if (-not $cfg.features.PSObject.Properties['history']) { return $true }
    return ($cfg.features.history -is [bool] -and $cfg.features.history)
  } catch { return $false }
}

# The live SQL day folders (<profile dir>\history\<repo>-<hash8>\live\<yyyy-MM-dd>)
# older than the live limit. Links and junctions are never followed: the history
# folder, a store, its live folder or a day folder. A name that is no real day is
# left alone; today never goes. -Held returns the day folders that stay instead.
function Get-CoopStaleHistoryLiveDayDirs {
  param([int]$Days = (Get-CoopCleanupDays), [datetime]$Now = [datetime]::UtcNow, [switch]$Held)
  $stale = @()
  if ($Days -le 0 -and -not $Held) { return $stale }
  $keep = Get-CoopLiveHistoryDays -Days $Days
  $root = Join-Path (Get-CoopProfileDir) 'history'
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { return $stale }
  $rootItem = $null
  try { $rootItem = Get-Item -LiteralPath $root -Force -ErrorAction Stop } catch { Add-CoopCleanupUnreadable $root $_; return $stale }
  if (Test-CoopReparsePoint $rootItem) { return $stale }
  $cutoff = $Now.ToUniversalTime().AddDays(-1 * $keep).ToString('yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture)
  foreach ($store in @(Get-CoopCleanupChildren $root -Directory)) {
    if (Test-CoopReparsePoint $store) { continue }
    $live = Join-Path $store.FullName 'live'
    if (-not (Test-Path -LiteralPath $live -PathType Container)) { continue }
    $liveItem = $null
    try { $liveItem = Get-Item -LiteralPath $live -Force -ErrorAction Stop } catch { Add-CoopCleanupUnreadable $live $_; continue }
    if (Test-CoopReparsePoint $liveItem) { continue }
    foreach ($d in @(Get-CoopCleanupChildren $live -Directory)) {
      if ((Test-CoopReparsePoint $d) -or $d.Name -notmatch '^\d{4}-\d{2}-\d{2}$') { continue }
      $parsed = [datetime]::MinValue
      if (-not [datetime]::TryParseExact($d.Name, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$parsed)) { continue }
      $due = ($Days -gt 0) -and ([string]::CompareOrdinal($d.Name, $cutoff) -lt 0)
      if ($due -ne [bool]$Held) { $stale += $d.FullName }
    }
  }
  return $stale
}

# The change history's month folders (<profile dir>\history\<repo>-<hash8>\<yyyy-MM>)
# whose month ended more than $Days days ago. Links and junctions are never
# followed, the history folder itself included (a linked history folder could
# lead outside coop's own); a folder with another name, or a month name that is
# no real month (0000-01, 2026-13), is left alone; the current month never goes.
# -Held returns the month folders that stay instead.
function Get-CoopStaleHistoryMonthDirs {
  param([int]$Days = (Get-CoopCleanupDays), [datetime]$Now = [datetime]::UtcNow, [switch]$Held)
  $stale = @()
  if ($Days -le 0 -and -not $Held) { return $stale }
  $root = Join-Path (Get-CoopProfileDir) 'history'
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { return $stale }
  $rootItem = $null
  try { $rootItem = Get-Item -LiteralPath $root -Force -ErrorAction Stop } catch { Add-CoopCleanupUnreadable $root $_; return $stale }
  if (Test-CoopReparsePoint $rootItem) { return $stale }
  $cutoff = $Now.ToUniversalTime().AddDays(-1 * $Days)
  $current = $Now.ToUniversalTime().ToString('yyyy-MM')
  foreach ($store in @(Get-CoopCleanupChildren $root -Directory)) {
    if (Test-CoopReparsePoint $store) { continue }
    foreach ($m in @(Get-CoopCleanupChildren $store.FullName -Directory)) {
      if ((Test-CoopReparsePoint $m) -or $m.Name -notmatch '^(\d{4})-(\d{2})$') { continue }
      $year = [int]$Matches[1]; $mon = [int]$Matches[2]
      if ($year -lt 1 -or $year -gt 9998 -or $mon -lt 1 -or $mon -gt 12) { continue }
      try {
        $end = (New-Object System.DateTime($year, $mon, 1, 0, 0, 0, [System.DateTimeKind]::Utc)).AddMonths(1)
      } catch { continue }
      $due = ($Days -gt 0) -and ($m.Name -ne $current) -and ($end -lt $cutoff)
      if ($due -ne [bool]$Held) { $stale += $m.FullName }
    }
  }
  return $stale
}

# Backups this size or larger are kept a week (the 'large backups' target).
function Get-CoopLargeBackupBytes { return [long]50MB }

function Test-CoopWindowsHost { return [bool]($IsWindows -or $env:OS -eq 'Windows_NT') }

# The folders a launch in $StartDir looks in for a stray NUL file: the launch
# folder, the repository, the project file's folder, the client folder and the
# user's home folder. Only the folder itself, never below it.
function Get-CoopStrayNulDirs {
  param([string]$StartDir = (Get-Location).Path)
  $dirs = @()
  $seen = @{}
  $bases = @($StartDir)
  try {
    $gitRoot = Find-CoopGitRoot $StartDir
    if ($gitRoot) { $bases += $gitRoot }
    $above = Find-CoopContractAbove $StartDir
    if ($above) { $bases += (Split-Path -Parent (Split-Path -Parent $above)) }
    $record = Get-CoopClientRecord
    if ($record.Exists -and $record.Root) { $bases += [string]$record.Root }
  } catch { }
  # The folder that holds the profile: the home folder, or COOP_DIR's.
  $bases += (Split-Path -Parent (Get-CoopProfileDir))
  foreach ($base in $bases) {
    try {
      $full = [System.IO.Path]::GetFullPath([string]$base).TrimEnd('\', '/')
      if (-not $full -or $seen.ContainsKey($full.ToLowerInvariant())) { continue }
      $seen[$full.ToLowerInvariant()] = $true
      if (Test-Path -LiteralPath $full -PathType Container) { $dirs += $full }
    } catch { }
  }
  return $dirs
}

# The window's data folders (<profile dir>\desktop\data\<12 hex>) that nothing
# has touched for $Days days. Age is the newest of the folder's own entries
# (Chromium rewrites several each time the window opens). The newest folder is
# never listed, so the window in use keeps its settings however long it rests.
# -Held returns the data folders that stay instead.
function Get-CoopStaleDesktopDataDirs {
  param([int]$Days = (Get-CoopCleanupDays), [datetime]$Now = [datetime]::UtcNow, [switch]$Held)
  $stale = @()
  if ($Days -le 0 -and -not $Held) { return $stale }
  $root = Get-CoopDesktopDataDir
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { return $stale }
  $found = @()
  foreach ($d in @(Get-CoopCleanupChildren $root -Directory)) {
    if ((Test-CoopReparsePoint $d) -or $d.Name -notmatch '^[0-9a-f]{12}$') { continue }
    $newest = $d.LastWriteTimeUtc
    foreach ($child in @(Get-ChildItem -LiteralPath $d.FullName -Force -ErrorAction SilentlyContinue)) {
      if ($child.LastWriteTimeUtc -gt $newest) { $newest = $child.LastWriteTimeUtc }
    }
    $found += [pscustomobject]@{ Path = $d.FullName; Newest = $newest }
  }
  $ordered = @($found | Sort-Object -Property Newest -Descending)
  $cutoff = $Now.ToUniversalTime().AddDays(-1 * $Days)
  for ($i = 0; $i -lt $ordered.Count; $i++) {
    $due = ($i -gt 0) -and ($Days -gt 0) -and ($ordered[$i].Newest -lt $cutoff)
    if ($due -ne [bool]$Held) { $stale += $ordered[$i].Path }
  }
  return $stale
}

# The .backups folders coop wrote before v0.38.0 that a launch in $StartDir can
# see: in the repository, in the folder of the project file, and in the client
# folder. Never the user's home folder's own, never one git tracks a file in.
# -Candidates returns every place looked in, there or not, tracked or not.
function Get-CoopLegacyBackupRoots {
  param([string]$StartDir = (Get-Location).Path, [switch]$Candidates)
  $roots = @()
  $seen = @{}
  $homeFull = ''
  try { $homeFull = [System.IO.Path]::GetFullPath($HOME).TrimEnd('\', '/') } catch { }
  $bases = @()
  try {
    $gitRoot = Find-CoopGitRoot $StartDir
    if ($gitRoot) { $bases += $gitRoot }
    $above = Find-CoopContractAbove $StartDir
    if ($above) { $bases += (Split-Path -Parent (Split-Path -Parent $above)) }
    $record = Get-CoopClientRecord
    if ($record.Exists -and $record.Root) { $bases += [string]$record.Root }
  } catch { }
  foreach ($base in $bases) {
    try {
      $full = [System.IO.Path]::GetFullPath([string]$base).TrimEnd('\', '/')
      if (-not $full -or $seen.ContainsKey($full.ToLowerInvariant())) { continue }
      $seen[$full.ToLowerInvariant()] = $true
      if ($homeFull -and [string]::Equals($full, $homeFull, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
      $dir = Join-Path $full '.backups'
      if ($Candidates) { $roots += $dir; continue }
      if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
      if (Test-CoopGitTracksUnder $full '.backups') { continue }
      $roots += $dir
    } catch { Add-CoopCleanupUnreadable $base $_ }
  }
  return $roots
}

# True when the repository holding $Dir tracks a file under $Dir\$Relative, or
# when git cannot say (a repository is there but git did not answer).
function Test-CoopGitTracksUnder([string]$Dir, [string]$Relative) {
  if (-not (Find-CoopGitRoot $Dir)) { return $false }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $true }
  $previous = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $out = @(& git -C $Dir ls-files -- $Relative 2>$null)
    if ($LASTEXITCODE -ne 0) { return $true }
    return (@($out | Where-Object { $_ }).Count -gt 0)
  } catch { return $true }
  finally { $ErrorActionPreference = $previous }
}

function Test-CoopReparsePoint($Item) {
  return (($Item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

# What the cleanup could not read since the last Invoke-CoopCleanup began, by path.
# A removal skips it, as it always has; the listing says so.
$script:CoopCleanupUnreadable = @{}
function Add-CoopCleanupUnreadable([string]$Path, $Problem) {
  $script:CoopCleanupUnreadable[$Path] = [string]$Problem.Exception.Message
}

# What is in one folder for the cleanup, noting a folder it could not read (one
# that is simply gone by now is no problem).
function Get-CoopCleanupChildren([string]$Path, [switch]$Directory) {
  $problems = $null
  Get-ChildItem -LiteralPath $Path -Directory:$Directory -Force -ErrorAction SilentlyContinue -ErrorVariable problems
  foreach ($p in $problems) {
    if ($p.CategoryInfo.Category -ne [System.Management.Automation.ErrorCategory]::ObjectNotFound) { Add-CoopCleanupUnreadable $Path $p }
  }
}

# Every file under $Root whose name matches one of $Filter, without following
# links or junctions. With $Entries, only inside Root's direct children with one
# of those names (a matching child that is a file is itself the file).
function Get-CoopCleanupFiles([string]$Root, [string[]]$Filter = @('*'), [string[]]$Entries = @(), [bool]$FilesOnly = $false) {
  $files = New-Object System.Collections.Generic.List[object]
  $dirs = New-Object System.Collections.Generic.List[object]
  if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return [pscustomobject]@{ Files = $files; Dirs = $dirs } }
  $top = Get-Item -LiteralPath $Root -Force -ErrorAction SilentlyContinue
  if ($null -eq $top -or (Test-CoopReparsePoint $top)) { return [pscustomobject]@{ Files = $files; Dirs = $dirs } }
  $queue = New-Object System.Collections.Generic.Queue[string]
  if ($Entries.Count -gt 0) {
    foreach ($child in @(Get-CoopCleanupChildren $top.FullName)) {
      if (Test-CoopReparsePoint $child) { continue }
      $named = $false
      foreach ($pattern in $Entries) { if ($child.Name -like $pattern) { $named = $true; break } }
      if (-not $named) { continue }
      if ($child.PSIsContainer) { if (-not $FilesOnly) { $dirs.Add($child); $queue.Enqueue($child.FullName) } } else { $files.Add($child) }
    }
  } else {
    $queue.Enqueue($top.FullName)
  }
  while ($queue.Count -gt 0) {
    $dir = $queue.Dequeue()
    foreach ($child in @(Get-CoopCleanupChildren $dir)) {
      if (Test-CoopReparsePoint $child) { continue }
      if ($child.PSIsContainer) { $dirs.Add($child); $queue.Enqueue($child.FullName); continue }
      foreach ($pattern in $Filter) { if ($child.Name -like $pattern) { $files.Add($child); break } }
    }
  }
  return [pscustomobject]@{ Files = $files; Dirs = $dirs }
}

# A file's age for the cleanup: the newer of its creation and last-write times.
function Get-CoopCleanupStamp($File) {
  $c = $File.CreationTimeUtc
  $w = $File.LastWriteTimeUtc
  if ($c -gt $w) { return $c } else { return $w }
}

# Delete one file. A name Windows reserves for a device (NUL) only goes through
# the \\?\ form of its full path; Remove-Item would address the device.
function Remove-CoopCleanupFile($File) {
  if ((Test-CoopWindowsHost) -and $File.Name -match '^nul$' -and $File.FullName -match '^[A-Za-z]:\\') {
    [System.IO.File]::Delete('\\?\' + $File.FullName)
    return
  }
  Remove-Item -LiteralPath $File.FullName -Force -ErrorAction Stop
}

# Remove the files older than $Days in every target (with -DryRun, only count
# them). Returns one row per target: Name, Root, Files, Bytes (removed or to
# remove), Kept, KeptBytes (what stays), Failed (files that could not go) and
# Folders (empty folders removed, or already empty and due in a dry run). Paths
# and FolderPaths name the files and folders those two count. -Listing is a dry
# run that also returns what is there but not due, and the empty rows.
function Invoke-CoopCleanup {
  param([int]$Days = (Get-CoopCleanupDays), [switch]$DryRun, [datetime]$Now = [datetime]::UtcNow, [string]$StartDir = (Get-Location).Path, [string[]]$Kinds = @(Get-CoopCleanupKinds), [switch]$Listing)
  if ($Listing) { $DryRun = [switch]$true }
  $script:CoopCleanupUnreadable = @{}
  $rows = @()
  foreach ($t in @(Get-CoopCleanupTargets -StartDir $StartDir -Days $Days -Now $Now -Kinds $Kinds -Listing:$Listing)) {
    # A target's own age applies only while the cleanup is on (Days 0 = off).
    $age = if ($Days -gt 0 -and $t.Days -gt 0) { [int]$t.Days } else { $Days }
    $cutoff = $Now.ToUniversalTime().AddDays(-1 * $age)
    $row = [pscustomobject]@{ Name = $t.Name; Root = $t.Root; Files = 0; Bytes = [long]0; Kept = 0; KeptBytes = [long]0; Failed = 0; Folders = 0; Days = $age; Extra = [bool]$t.Extra; Held = $false; Note = ''; Paths = (New-Object System.Collections.Generic.List[string]); FolderPaths = (New-Object System.Collections.Generic.List[string]) }
    # Looked at for the listing only: nothing in it is due, whatever its age.
    if ($t.PSObject.Properties['Held'] -and $t.Held) {
      $row.Held = $true
      if ($t.PSObject.Properties['Note'] -and (Test-Path -LiteralPath $t.Root -PathType Container)) { $row.Note = [string]$t.Note }
      $age = 0
    }
    $found = Get-CoopCleanupFiles $t.Root $t.Filter $t.Entries ([bool]$t.FilesOnly)
    $dropEmpty = [bool]($t.PSObject.Properties['DropEmptyRoot'] -and $t.DropEmptyRoot)
    # The folders this run took something out of (a file, or an emptied folder).
    $emptied = @{}
    foreach ($f in $found.Files) {
      # Read once, before anything is removed: clearing the read-only attribute
      # drops the cached size, and a removed file then has none to report (the dev
      # VM, 2026-11-24: 13.2 MB of git's read-only files were reported as 6.9 MB).
      $bytes = [long]$f.Length
      $parent = [string]$f.DirectoryName
      # A size band leaves the other files to the target that owns them.
      if ($t.MinBytes -gt 0 -and $bytes -lt [long]$t.MinBytes) { continue }
      if ($t.MaxBytes -gt 0 -and $bytes -ge [long]$t.MaxBytes) { continue }
      $old = ($age -gt 0) -and ($t.All -or ((Get-CoopCleanupStamp $f) -lt $cutoff))
      if (-not $old) { $row.Kept++; $row.KeptBytes += $bytes; continue }
      if ($DryRun) { $row.Files++; $row.Bytes += $bytes; $row.Paths.Add($f.FullName); continue }
      $removed = $false
      try {
        # git marks its pack and object files read-only; -Force alone clears that
        # on Windows, and the attribute is cleared first for the cases it does not.
        if ($f.IsReadOnly) { try { $f.IsReadOnly = $false } catch { } }
        Remove-CoopCleanupFile $f
        $removed = $true
      } catch { }
      if ($removed) { $row.Files++; $row.Bytes += $bytes; $row.Paths.Add($f.FullName); if ($parent) { $emptied[$parent] = $true } }
      else { $row.Failed++; $row.Kept++; $row.KeptBytes += $bytes }
    }
    if ($age -gt 0) {
      # Deepest first, so a parent emptied by its children goes too; the root
      # only where the target says so. An empty folder goes when this run emptied
      # it or when it is itself past the age: one a running program made a moment
      # ago stays. Each one is counted, so the report says what went.
      $byDepth = @($found.Dirs | Sort-Object -Property @{ Expression = { $_.FullName.Length } } -Descending)
      foreach ($d in $byDepth) {
        if (-not (Test-Path -LiteralPath $d.FullName -PathType Container)) { continue }
        if (@(Get-ChildItem -LiteralPath $d.FullName -Force -ErrorAction SilentlyContinue).Count -ne 0) { continue }
        if (-not ($t.All -or $dropEmpty -or $emptied.ContainsKey($d.FullName) -or $d.LastWriteTimeUtc -lt $cutoff)) { continue }
        if ($DryRun) {
          # A folder that cannot be read only looks empty.
          if (-not $script:CoopCleanupUnreadable.ContainsKey($d.FullName)) { $row.Folders++; $row.FolderPaths.Add($d.FullName) }
          continue
        }
        Remove-Item -LiteralPath $d.FullName -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path -LiteralPath $d.FullName)) {
          $row.Folders++
          $row.FolderPaths.Add($d.FullName)
          $up = Split-Path -Parent $d.FullName
          if ($up) { $emptied[$up] = $true }
        }
      }
    }
    if (-not $DryRun -and $age -gt 0) {
      if ($t.DropRoot -and ($row.Files -gt 0 -or $dropEmpty) -and (Test-Path -LiteralPath $t.Root -PathType Container) -and @(Get-ChildItem -LiteralPath $t.Root -Force -ErrorAction SilentlyContinue).Count -eq 0) {
        Remove-Item -LiteralPath $t.Root -Force -ErrorAction SilentlyContinue
      }
    }
    if (-not $Listing -and $t.Extra -and ($row.Files + $row.Kept + $row.Folders) -eq 0) { continue }
    $rows += $row
  }
  return $rows
}

# What `coop cleanup` shows: one row per kind the cleanup removes in this setup,
# also when there is none of it. It asks Invoke-CoopCleanup itself, in its dry
# run, so what a row says is due is what the next run removes. It removes
# nothing, and a kind that cannot be read is a row that says so.
#   Whole       Count and Due are folders that go whole, not files
#   Unreadable  why something could not be read ('' when all was)
#   Skipped     how many folders that was
function Get-CoopCleanupListing {
  param([int]$Days = (Get-CoopCleanupDays), [datetime]$Now = [datetime]::UtcNow, [string]$StartDir = (Get-Location).Path)
  $ErrorActionPreference = 'Stop'
  $claimed = @{}
  foreach ($kind in @(Get-CoopCleanupKinds)) {
    $age = $Days
    $parent = ''
    switch ($kind) {
      'old window data' { $parent = Get-CoopDesktopDataDir }
      'old change history' { $parent = Join-Path (Get-CoopProfileDir) 'history' }
      'old live SQL history' { $parent = Join-Path (Get-CoopProfileDir) 'history'; if ($Days -gt 0) { $age = Get-CoopLiveHistoryDays -Days $Days } }
    }
    $row = [pscustomobject]@{ Name = $kind; Whole = [bool]$parent; Count = 0; Bytes = [long]0; Due = 0; DueBytes = [long]0; Folders = 0; Days = $age; Root = $parent; Note = ''; Unreadable = ''; Skipped = 0; Paths = (New-Object System.Collections.Generic.List[string]); FolderPaths = (New-Object System.Collections.Generic.List[string]) }
    try {
      $found = @(Invoke-CoopCleanup -Days $Days -DryRun -Now $Now -StartDir $StartDir -Kinds $kind -Listing)
      foreach ($r in $found) {
        $row.Days = $r.Days
        $row.Bytes += $r.Bytes + $r.KeptBytes
        $row.DueBytes += $r.Bytes
        foreach ($p in $r.Paths) { $row.Paths.Add($p) }
        if ($parent) {
          $row.Count++
          if (-not $r.Held) { $row.Due++; $row.FolderPaths.Add($r.Root) }
          continue
        }
        $row.Count += $r.Files + $r.Kept
        $row.Due += $r.Files
        # Two kinds look in the backups folder: an empty folder there goes once.
        foreach ($p in $r.FolderPaths) { if (-not $claimed.ContainsKey($p)) { $claimed[$p] = $true; $row.Folders++; $row.FolderPaths.Add($p) } }
      }
      if (-not $parent) {
        # The places that hold something, or every place looked in.
        $shown = @($found | Where-Object { ($_.Files + $_.Kept + $_.Folders) -gt 0 })
        if ($shown.Count -eq 0) { $shown = $found }
        $row.Root = @($shown | ForEach-Object { $_.Root }) -join ', '
        $row.Note = @($shown | ForEach-Object { $_.Note } | Where-Object { $_ } | Select-Object -Unique) -join '; '
        if ($found.Count -eq 0) { $row.Root = '(no repository or client folder here)' }
      }
      $row.Skipped = $script:CoopCleanupUnreadable.Count
      $row.Unreadable = [string](@($script:CoopCleanupUnreadable.Values) | Select-Object -First 1)
    } catch { $row.Skipped++; $row.Unreadable = [string]$_.Exception.Message }
    $row
  }
}

# Bytes as one short phrase: 512 B, 3.4 MB, 1.2 GB.
function Format-CoopBytes([long]$Bytes) {
  if ($Bytes -ge 1GB) { return ('{0:0.0} GB' -f ($Bytes / 1GB)) }
  if ($Bytes -ge 1MB) { return ('{0:0.0} MB' -f ($Bytes / 1MB)) }
  if ($Bytes -ge 1KB) { return ('{0:0} KB' -f ($Bytes / 1KB)) }
  return "$Bytes B"
}

function Get-CoopCleanupStampFile { return (Join-Path (Get-CoopProfileDir) 'cleanup-last.txt') }

# The launch's cleanup: at most once a day per client, never when it is off,
# never a failed launch. One line when something went.
function Invoke-CoopDailyCleanup {
  param([datetime]$Now = [datetime]::UtcNow)
  try {
    $days = Get-CoopCleanupDays
    if ($days -le 0) { return }
    $stamp = Get-CoopCleanupStampFile
    $today = $Now.ToUniversalTime().ToString('yyyy-MM-dd')
    if (Test-Path -LiteralPath $stamp -PathType Leaf) {
      if (([System.IO.File]::ReadAllText($stamp)).Trim() -ceq $today) { return }
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $stamp) | Out-Null
    [System.IO.File]::WriteAllText($stamp, $today + "`n")
    $rows = @(Invoke-CoopCleanup -Days $days -Now $Now)
    $files = 0; $bytes = [long]0
    foreach ($r in $rows) { $files += $r.Files; $bytes += $r.Bytes }
    $extraFiles = 0
    foreach ($r in $rows) { if ($r.Extra) { $extraFiles += $r.Files } }
    $what = if ($extraFiles -gt 0) { "this client's sessions, backups and drafts and coop's own leftovers" } else { "this client's sessions, backups and drafts" }
    if ($files -gt 0) { Coop-Info "cleanup: removed $files file(s) older than $days days ($(Format-CoopBytes $bytes)) from $what   (settings: coop cleanup status)" }
  } catch { }
}

# The repository's .coop folder for a launch in $StartDir: the folder of the
# project file coop uses there (the nearest one at or above, else COOP_PROJECT_YML
# or the launch lookup), else <git root>\.coop, else <StartDir>\.coop. The folder
# may not exist yet (doctor says so).
function Get-CoopRepositoryCoopDir {
  param([string]$StartDir = (Get-Location).Path)
  $above = Find-CoopContractAbove $StartDir
  if ($above) { return (Split-Path -Parent $above) }
  if ($env:COOP_PROJECT_YML -and (Test-Path -LiteralPath $env:COOP_PROJECT_YML -PathType Leaf)) { return (Split-Path -Parent ([System.IO.Path]::GetFullPath([string]$env:COOP_PROJECT_YML))) }
  $launch = Find-CoopLaunchContract $StartDir
  if ($launch) { return (Split-Path -Parent $launch) }
  $gitRoot = Find-CoopGitRoot $StartDir
  if ($gitRoot) { return (Join-Path $gitRoot '.coop') }
  return (Join-Path ([System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')) '.coop')
}

# The name coop calls the person and the file that supplied it: @{ Name; Source }
# with Source 'user', 'machine' or '' (no usable name anywhere). Same resolution
# as lib/user-profile.mjs effectiveProfile; a malformed file counts as absent.
function Get-CoopEffectiveProfileName {
  foreach ($pair in @(@('user', (Get-CoopUserProfileFile)), @('machine', (Get-CoopMachineProfileFile)))) {
    $file = $pair[1]
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
    try {
      $raw = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -eq $raw -or $raw.schema_version -ne 1) { continue }
      $name = [string]$raw.name
      $name = ($name -replace '[\x00-\x1f\x7f-\x9f\u2028\u2029]+', ' ') -replace '\s+', ' '
      $name = $name.Trim()
      if ($name.Length -gt 100) { $name = $name.Substring(0, 100) }
      if ($name) { return @{ Name = $name; Source = $pair[0] } }
    } catch { }
  }
  return @{ Name = ''; Source = '' }
}

# True when COOP_NO_ISOLATE asks for the personal ~/.pi/agent (1|true|yes|on).
function Test-CoopNoIsolate { return ([string]$env:COOP_NO_ISOLATE).Trim() -match '^(1|true|yes|on)$' }

# The user's own Pi agent dir: the one Pi loads with COOP_NO_ISOLATE, and the
# one coop shares the login (auth/models) in from.
function Get-CoopPersonalPiAgentDir { return (Join-Path (Join-Path $HOME '.pi') 'agent') }

# coop runs Pi against an ISOLATED agent dir so coop's extensions/settings/theme
# never mix with the user's personal `pi`. Override with COOP_AGENT_DIR.
# (the same chain as lib/coop_paths.py coop_agent_dir and lib/paths.mjs coopAgentDir)
function Get-CoopPiAgentDir { if ($env:COOP_AGENT_DIR) { $env:COOP_AGENT_DIR } else { Join-Path (Get-CoopProfileDir) 'agent' } }

# The agent dir Pi will ACTUALLY load: PI_CODING_AGENT_DIR when set; with
# COOP_NO_ISOLATE truthy Pi falls back to the personal ~/.pi/agent.
# (the same chain as lib/coop_paths.py agent_dir and lib/paths.mjs agentDir)
function Get-CoopEffectiveAgentDir {
  if ($env:PI_CODING_AGENT_DIR) { return $env:PI_CODING_AGENT_DIR }
  if (Test-CoopNoIsolate) { return (Get-CoopPersonalPiAgentDir) }
  return (Get-CoopPiAgentDir)
}

# The Daily lineage refresh (FEATURES-DESIGN CW6, on by default): once a launch
# has started Pi or the window, schedule today's refresh 20 minutes after this
# coop process started, unless it already ran today or is already waiting
# (scripts\docs-refresh.ps1 Start-CoopDocsRefresh). The starter reads the
# switch itself (Test-CoopDocsRefreshOn there, the one PowerShell reader, as
# lib\features.mjs reads it; scripts\sign-in.ps1 calls the same starter), so
# there is no quicker look here that could disagree with it. Nothing starts and
# nothing is written while it is off. Never fails a launch.
function Start-CoopDocsRefreshAtLaunch {
  try {
    # COOP_NO_DOCS_REFRESH=1 schedules nothing from this process (the test
    # runners set it so a launch fixture never leaves a waiter behind).
    if ($env:COOP_NO_DOCS_REFRESH -eq '1') { return 'off' }
    . (Join-Path $script:CoopRoot 'scripts\docs-refresh.ps1')
    $started = Get-Date
    try { $started = [System.Diagnostics.Process]::GetCurrentProcess().StartTime } catch { }
    return (Start-CoopDocsRefresh -ProfileDir (Get-CoopProfileDir) -From 'coop' -StartedAt $started)
  } catch { return 'off' }
}

# The Daily lineage refresh's last result (~/.coop/docs-refresh/state.json, written
# by scripts\docs-refresh.ps1): the parsed state, its `line` being what doctor
# and the next session start show; $null when it never ran or cannot be read.
function Get-CoopDocsRefreshState {
  $file = Join-Path (Join-Path (Get-CoopProfileDir) 'docs-refresh') 'state.json'
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $null }
  try { return ([System.IO.File]::ReadAllText($file) | ConvertFrom-Json) } catch { return $null }
}

# The managed MCP config (mcp-adapter.json in the agent dir Pi loads) carries the
# Warehouse target of ONE project: the contract above the folder it was generated
# in. `coop sync` writes it, and every launch rewrites it for the folder coop
# starts in (same generator, ownership-aware, non-destructive), so a `coop update`
# or the window's first launch run from the home folder never leaves the project
# folder pointed at the global endpoint ("target_mismatch", no execute_query tool;
# seen 2026-10-05). Returns 'ok', 'no_python' or 'failed'; -Quiet keeps the
# generator's stderr off the console (the launch prints its own one-line warning).
# The file also says which environment (dev, test or production) every SQL call
# reaches, and a coop session can edit the .coop/project.yml it is generated
# from, so a command run from a session never rewrites it: bin/coop.ps1 sets
# COOP_KEEP_MCP_CONFIG for those (Invoke-CoopKeepingMcpConfig), and this returns
# 'kept' with the file as it was.
function Update-CoopManagedMcpConfig {
  param(
    [string]$OutputPath = (Join-Path (Get-CoopEffectiveAgentDir) 'mcp-adapter.json'),
    [string]$ProjectCwd = (Get-Location).Path,
    [string]$ExistingPath = '',
    # A second file written from the same generation, with -OutputPath as its
    # --existing (one Python start instead of two). 'partial': OutputPath was
    # written but this one was not.
    [string]$AlsoOutputPath = '',
    [switch]$Quiet
  )
  if ($env:COOP_KEEP_MCP_CONFIG -eq '1') { return 'kept' }
  $py = Get-CoopPython
  if (-not $py) { return 'no_python' }
  $generator = Join-Path $script:CoopRoot 'lib\mcp_config.py'
  $previousEap = $ErrorActionPreference
  $rc = 1
  try {
    # Native stderr under Windows PowerShell 5.1 would otherwise become a
    # terminating error; capture it and decide below.
    $ErrorActionPreference = 'Continue'
    $genArgs = @('--config', (Get-CoopConfigFile), '--output', $OutputPath, '--project-cwd', $ProjectCwd)
    # The project file the launch itself finds (above the folder, the client home
    # repository beside it, or the one repository inside it), so coop opened from
    # the user folder above a client repository gets that repository's Warehouse
    # target, not a blank one (2026-10-07). None or several found: no --project,
    # and the generator keeps the blank target, which the guardrails refuse.
    $contract = Find-CoopLaunchContract $ProjectCwd
    if ($contract) { $genArgs += @('--project', $contract) }
    if ($ExistingPath) { $genArgs += @('--existing', $ExistingPath) }
    if ($AlsoOutputPath) { $genArgs += @('--also-output', $AlsoOutputPath) }
    $out = @(& $py $generator @genArgs 2>&1)
    $rc = $LASTEXITCODE
  } catch {
    $rc = 1
  } finally {
    $ErrorActionPreference = $previousEap
  }
  # The generator's stderr is shown either way unless -Quiet: on success it is a
  # note worth reading (an invalid contract timeout running on the default,
  # 2026-10-20), on failure the reason.
  if (-not $Quiet) { foreach ($line in $out) { Write-Host ([string]$line) } }
  if ($rc -eq 0) { return 'ok' }
  if ($AlsoOutputPath -and $rc -eq 3) { return 'partial' }
  return 'failed'
}

# One managed MCP config per launch folder (several coop windows or terminals at
# once, 2026-10-06). The shared mcp-adapter.json keeps the last launch's target
# for doctor and sync, but a coop already running on another folder would read
# it again at its next session start (pi-mcp-adapter reloads on /new), and the
# guardrails read the Warehouse environment from it. So each launch also writes
# <agent dir>\mcp\<key>.json for its own folder and hands that one path to Pi
# (--mcp-config) and to coop's own readers (COOP_MCP_CONFIG). The key is the
# first 12 hex characters of the SHA-256 of the lower-cased full folder path.
function Get-CoopFolderMcpConfigPath {
  param([string]$ProjectCwd = (Get-Location).Path)
  $full = [System.IO.Path]::GetFullPath($ProjectCwd).TrimEnd([char[]]@('\', '/')).ToLowerInvariant()
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = -join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($full)) | ForEach-Object { $_.ToString('x2') })
  } finally {
    $sha.Dispose()
  }
  return (Join-Path (Join-Path (Get-CoopEffectiveAgentDir) 'mcp') ($hash.Substring(0, 12) + '.json'))
}

# True when Pi has a stored provider credential in the agent tree Coop will
# actually load. Environment-only credentials intentionally do not count: this
# helper gates the one-time interactive /login handoff requested by onboarding.
# Pi writes an empty `{}` auth.json on startup, so a non-empty file is not proof
# of a login (#167): at least one provider entry must be an object.
function Test-CoopPiLoginPresent {
  return (Test-CoopAuthHasCredential (Join-Path (Get-CoopEffectiveAgentDir) 'auth.json'))
}

# True when the given auth.json holds a stored provider credential (#167). Pi
# writes `{}` on startup, so a non-empty file alone is not a login.
function Test-CoopAuthHasCredential {
  param([string]$authPath)
  if (-not $authPath -or -not (Test-Path -LiteralPath $authPath -PathType Leaf)) { return $false }
  try {
    if ((Get-Item -LiteralPath $authPath).Length -eq 0) { return $false }
    $data = Get-Content -LiteralPath $authPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    if ($null -eq $data -or $data -isnot [System.Management.Automation.PSCustomObject]) { return $false }
    foreach ($prop in $data.PSObject.Properties) {
      if ($prop.Value -is [System.Management.Automation.PSCustomObject] -and @($prop.Value.PSObject.Properties).Count -gt 0) { return $true }
    }
    return $false
  } catch { return $false }
}

# Third-party classifier keys (master plan J0, section 6.6): until a signed DPA
# (and TypeSafe's zero data retention) covers client data, no TypeSafe, OpenRouter
# or Cloudflare key belongs in a client profile, because code mode's
# models.classify() would reach that vendor outside the adapter's allowed
# servers. Returns one line per sign found: an environment variable that is
# set, or a provider entry stored in one of the auth.json files given. '' lines
# never; an empty array means none.
function Get-CoopThirdPartyClassifierSigns {
  param([string[]]$AuthPaths = @())
  $signs = @()
  foreach ($name in @('TYPESAFE_API_KEY', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'OPENROUTER_API_KEY')) {
    if ([Environment]::GetEnvironmentVariable($name)) { $signs += "$name is set" }
  }
  foreach ($authPath in @($AuthPaths)) {
    if (-not $authPath -or -not (Test-Path -LiteralPath $authPath -PathType Leaf)) { continue }
    try {
      $data = Get-Content -LiteralPath $authPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
      if ($null -eq $data -or $data -isnot [System.Management.Automation.PSCustomObject]) { continue }
      foreach ($prop in $data.PSObject.Properties) {
        if ($prop.Name -in @('typesafe', 'cloudflare-workers-ai', 'openrouter') -and $prop.Value -is [System.Management.Automation.PSCustomObject] -and @($prop.Value.PSObject.Properties).Count -gt 0) {
          $signs += "$($prop.Name) sign-in stored in $authPath"
        }
      }
    } catch { continue }
  }
  return @($signs)
}

# Align coop's ISOLATED extension tree's @earendil-works/pi-ai + pi-tui to the Pi
# agent's OWN version. coop's
# extensions load INTO the running agent, so they must share one pi-ai/pi-tui with
# it; we write an npm `overrides` pin via lib/_extdeps.py and reinstall only when
# the installed tree doesn't already match. Best-effort; never fatal. Lives in the
# shared lib (not sync.ps1) so `coop sync` AND the launch preflight can both call
# the SAME targeted re-pin without the preflight spawning the full sync.
# -AgentDir defaults to the dir Pi will actually load (honors COOP_NO_ISOLATE),
# mirroring the bash helper's internal coop_effective_agent_dir call.
function Sync-CoopExtDeps {
  param([string]$AgentDir = (Get-CoopEffectiveAgentDir))
  if (-not (Test-Have 'pi')) { return }
  $py = Get-CoopPython
  if (-not $py) { return }
  $npmDir = Join-Path $AgentDir 'npm'
  if (-not (Test-Path -LiteralPath (Join-Path $npmDir 'package.json') -PathType Leaf)) { return }
  $ver = Get-CoopPiVersion
  if (-not $ver) { return }
  $extdeps = Join-Path $script:CoopRoot 'lib/_extdeps.py'

  function Read-AlignField {
    param([string[]]$Parts, [int]$Index, [string]$Default = '-')
    if ($Parts.Count -gt $Index) { return $Parts[$Index] } else { return $Default }
  }
  function Invoke-Align {
    param([switch]$Check)
    $a = @($extdeps, 'align', $AgentDir, $ver); if ($Check) { $a += '--check' }
    # Capture the whole output BEFORE reading $LASTEXITCODE — piping a native command
    # into `Select-Object -First 1` terminates it early and leaves $LASTEXITCODE unset.
    $out = (& $py @a 2>$null)
    $code = $LASTEXITCODE
    $line = if ($out) { @($out)[0] } else { '' }
    return @{ rc = $code; parts = $(if ($line) { $line -split '\s+' } else { @() }) }
  }

  # Build the "agent too old" warning from _extdeps.py fields 7 (required floor) and
  # 8 (offending extension); fall back to a generic line when they're absent ('-').
  function Format-TooOld {
    param([string[]]$Parts)
    $req = Read-AlignField $Parts 6; $ext = Read-AlignField $Parts 7
    $need = if ($ext -and $ext -ne '-' -and $req -and $req -ne '-') { "$ext needs pi-ai >= $req" } else { 'an installed extension needs a newer pi-ai' }
    "Pi agent $ver is too old — $need — update the Pi agent: coop update   (or move off the legacy-node20 build)"
  }

  # Branch on the helper's exit code (so an unexpected failure is a clean no-op).
  $r = Invoke-Align
  $treeAi = Read-AlignField $r.parts 0
  if ($r.rc -eq 0) { Coop-Ok "extension pi-ai / pi-tui aligned to pi $ver"; return }
  if ($r.rc -eq 11) { Coop-Warn (Format-TooOld $r.parts); return }
  if ($r.rc -ne 10) { return }   # 2 (nothing) or unexpected — no-op

  $npm = Get-CoopWorkingNpm
  if (-not $npm) {
    Coop-Warn "extension pi-ai/pi-tui need realignment to pi $ver but npm is missing — install Node.js, then: coop sync"
    return
  }
  # Skewed: replace ONLY the two shared libraries. Removing npm's root and hidden
  # lock inventories prevents a manually damaged tree from being credited as the
  # locked version. --ignore-scripts guarantees this repair cannot rebuild an
  # unrelated native dependency such as pi-hermes-memory's better-sqlite3.
  Coop-Info "aligning extension pi-ai / pi-tui to the agent ($ver; tree has $treeAi)…"
  $scope = Join-Path $npmDir 'node_modules\@earendil-works'
  $ai = Join-Path $scope 'pi-ai'
  $tui = Join-Path $scope 'pi-tui'
  $bak = Join-Path $npmDir '.coop-extdeps-backup'
  Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $bak | Out-Null
  if (Test-Path -LiteralPath $ai) { Move-Item -LiteralPath $ai -Destination (Join-Path $bak 'pi-ai') -Force }
  if (Test-Path -LiteralPath $tui) { Move-Item -LiteralPath $tui -Destination (Join-Path $bak 'pi-tui') -Force }
  Remove-Item -LiteralPath (Join-Path $npmDir 'package-lock.json'), (Join-Path $npmDir 'node_modules\.package-lock.json') -Force -ErrorAction SilentlyContinue
  $npmOut = @(); $reinstallOk = $false
  Push-Location $npmDir
  try {
    $npmOut = @(& $npm install --no-save --ignore-scripts --no-audit --no-fund ("@earendil-works/pi-ai@" + $ver) ("@earendil-works/pi-tui@" + $ver) 2>&1)
    $reinstallOk = ($LASTEXITCODE -eq 0)
  } catch { $npmOut = @($_) } finally { Pop-Location }
  if ($reinstallOk) {
    Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Remove-Item -LiteralPath $ai, $tui -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $scope | Out-Null
    if (Test-Path -LiteralPath (Join-Path $bak 'pi-ai')) { Move-Item -LiteralPath (Join-Path $bak 'pi-ai') -Destination $ai -Force }
    if (Test-Path -LiteralPath (Join-Path $bak 'pi-tui')) { Move-Item -LiteralPath (Join-Path $bak 'pi-tui') -Destination $tui -Force }
    Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue
    $detail = ((@($npmOut | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ }) | Select-Object -Last 8) -join ' | ')
    Coop-Warn ("extension realignment reinstall failed — restored the previous shared libraries{0} — check your network, then: coop doctor --fix" -f $(if ($detail) { ": $detail" } else { '' }))
  }
  $r = Invoke-Align -Check
  if ($r.rc -eq 0) { Coop-Ok "extension pi-ai / pi-tui aligned to $ver" }
  elseif ($r.rc -eq 11) { Coop-Warn (Format-TooOld $r.parts) }
  else { Coop-Warn "could not fully align extension pi-ai/pi-tui to $ver — close any running coop session, then: coop doctor --fix" }
}

# Extensions an earlier release installed and this one no longer ships. Leaving a
# manifest does not uninstall: its `npm:<name>@<pin>` entry stays in the agent
# dir's settings.json `packages` (Pi loads it, and reinstalls it if the tree lost
# it) and in npm/package.json (lib/pins.js only adds). `pi remove` drops both.
#   context-mode: dropped in U1 (its ctx_* tools ran shell commands the
#   guardrails never saw, and its tool schemas cost ~7k tokens per request).
$script:CoopRetiredExtensions = @('context-mode')

# Remove every retired extension still present in the isolated agent dir, through
# `pi remove` (the caller has PI_CODING_AGENT_DIR pointed at $AgentDir). Returns
# the failure count; absent extensions are a silent no-op.
function Remove-CoopRetiredExtensions([string]$AgentDir) {
  $failures = 0
  $settingsPath = Join-Path $AgentDir 'settings.json'
  $settingsText = ''
  if (Test-Path -LiteralPath $settingsPath) {
    try { $settingsText = Get-Content -LiteralPath $settingsPath -Raw } catch { $settingsText = '' }
  }
  foreach ($name in $script:CoopRetiredExtensions) {
    $listed = $settingsText -match ('"npm:' + [regex]::Escape($name) + '(@[^"]*)?"')
    $installed = [bool](Get-CoopExtInstalledVersion -AgentDir $AgentDir -Name $name)
    if (-not $listed -and -not $installed) { continue }
    Coop-Info "Removing $name (no longer part of coop)…"
    & pi remove "npm:$name" > $null 2>&1
    if ($LASTEXITCODE -ne 0 -or (Get-CoopExtInstalledVersion -AgentDir $AgentDir -Name $name)) {
      Coop-Warn "could not remove $name from the isolated tree" "run: pi remove npm:$name (with PI_CODING_AGENT_DIR=$AgentDir)"
      $failures++
    } else {
      Coop-Ok "Removed $name"
    }
  }
  return $failures
}

# --- The todo panel's key (@juicesharp/rpiv-todo) --------------------------------
# rpiv-todo collapses its task panel with Ctrl+Shift+T by default, which is also
# Pi's `app.session.tree` key; Pi's editor runs extension shortcuts first, so the
# tree would never open from that key in a coop terminal. The extension reads only
# `~/.config/rpiv-todo/config.json` (no agent-dir setting), so sync seeds that file
# once with Alt+T, free in Pi, Windows Terminal and the coop window, which binds
# the same key (desktop/PARITY.md). A file the user already has is never
# rewritten. Best-effort: returns $true only when it wrote the file.
function Set-CoopTodoConfig {
  param([string]$HomeDir = $HOME)
  $dir = Join-Path (Join-Path $HomeDir '.config') 'rpiv-todo'
  $file = Join-Path $dir 'config.json'
  if (Test-Path -LiteralPath $file) { return $false }
  try {
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $json = "{`n  `"collapseKey`": `"alt+t`"`n}`n"
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding $false))
    return $true
  } catch {
    Coop-Warn "could not write $file ($($_.Exception.Message))" 'the todo panel keeps Ctrl+Shift+T until collapseKey is set there'
    return $false
  }
}

# --- Extension fleet convergence (the ONE `pi install` path; S2, #222) ---------
# Converge every manifest extension INTO the isolated agent dir, idempotently:
#   1. `pi install <npm:name@pin>` for each extension whose installed version
#      (package.json in the tree) differs from the pin — an exact installed pin
#      needs no network or package-manager mutation, so repeat runs are offline
#      no-ops;
#   2. Sync-CoopExtensionPins (exact pins in package.json, the shipped lockfile
#      via npm ci, else npm install) — pins FIRST, then
#   3. Sync-CoopExtDeps (pi-ai / pi-tui aligned to the installed Pi) LAST, so its
#      overrides are what ships and no later reinstall recreates the startup skew;
#   4. postconditions: every extension present at its pin (a `pi install` that
#      exited 0 proves nothing on its own), then `_extdeps.py align --check`
#      (rc 10 = skew remains, rc 11 = an extension needs a newer pi-ai).
# Returns the failure count; the caller (`coop sync`, which install and update
# run as a child) turns a non-zero count into its exit code. Every Pi operation
# targets $AgentDir through PI_CODING_AGENT_DIR, never the personal ~/.pi; the
# caller's value is restored afterwards. Extensions are always pinned: --edge is
# a Pi and tools channel, not an extension one.
function Sync-CoopExtensionFleet {
  param([string]$AgentDir = (Get-CoopPiAgentDir))
  $failures = 0
  # One writer at a time (Lock-CoopExtensionTree): a `coop sync` and the window's
  # first launch that overlap would otherwise interleave their writes.
  $treeLock = Lock-CoopExtensionTree -AgentDir $AgentDir
  if (-not $treeLock) {
    Coop-Err "another coop process is still updating the extension tree in $AgentDir — wait for it to finish (or close it), then run: coop sync"
    return 1
  }
  $priorAgentDir = $env:PI_CODING_AGENT_DIR
  try {
    $env:PI_CODING_AGENT_DIR = $AgentDir
    if (-not (Test-Have 'pi')) {
      # No runtime means NO fleet convergence happened at all: per contract that
      # is a failure, not a warning.
      Coop-Err 'pi is not installed — no extensions were converged or verified' 'install Pi first: coop install'
      return 1
    }
    $failures += Remove-CoopRetiredExtensions -AgentDir $AgentDir
    # The window package ships the tree installed from the lock (D1d): seeded
    # here, every pin below is already in place and no `pi install` runs.
    Set-CoopSetupDetail 'Extensions: copying the tested extension set from this package'
    [void](Restore-CoopBundledExtensions -AgentDir $AgentDir)
    $fleetSpecs = @(); $fleetNames = @(); $fleetPins = @(); $preVers = @{}
    $fleetPlan = @((Get-CoopFleetPlan).Extensions)
    $fleetIndex = 0
    foreach ($ext in $fleetPlan) {
      $fleetIndex++
      Set-CoopSetupDetail "Extensions ($fleetIndex of $($fleetPlan.Count)): $($ext.Name) $($ext.Pin)".TrimEnd()
      if (-not $ext.Spec -or -not $ext.Pin) { Coop-Warn "manifest pin missing for $($ext.Name)"; $failures++; continue }
      # Strip only the literal four-character `npm:` transport prefix (a longer
      # cut once produced `juicesharp/...` for scoped packages).
      $fleetSpecs += ($ext.Spec -replace '^npm:', '')
      $fleetNames += $ext.Name
      $fleetPins += $ext.Pin
      $pre = Get-CoopExtInstalledVersion -AgentDir $AgentDir -Name $ext.Name
      $preVers[$ext.Name] = $pre
      Coop-Info "Ensuring isolated $($ext.Name) is version $($ext.Pin)…"
      if ($pre -ne $ext.Pin) {
        & pi install $ext.Spec > $null 2>&1
        if ($LASTEXITCODE -ne 0) { Coop-Warn "could not install $($ext.Name) (pin $($ext.Pin))"; $failures++ }
      }
    }

    if ($fleetSpecs.Count -gt 0) {
      # Sync-CoopExtensionPins runs lib/pins.js un-redirected, so its output can
      # carry node's lines ahead of the verdict: the last Boolean is the verdict.
      $pinsOk = $false
      foreach ($item in @(Sync-CoopExtensionPins -AgentDir $AgentDir -Specs $fleetSpecs)) { if ($item -is [bool]) { $pinsOk = $item } }
      if (-not $pinsOk) {
        Coop-Warn "could not enforce exact extension pins in $AgentDir\npm" 'run: coop sync'
        $failures++
      }
    }

    $piRuntime = Get-CoopPiVersion
    if ($piRuntime) { Coop-Info "Aligning shared Pi libraries with the installed Pi runtime ${piRuntime}…" }
    Sync-CoopExtDeps -AgentDir $AgentDir

    for ($k = 0; $k -lt $fleetNames.Count; $k++) {
      $ext = $fleetNames[$k]; $extPin = $fleetPins[$k]; $pre = $preVers[$ext]
      $postVer = Get-CoopExtInstalledVersion -AgentDir $AgentDir -Name $ext
      if (-not $postVer) {
        Coop-Warn "postcondition failed: pi install reported success, but $ext is MISSING from the isolated tree (wanted $extPin)" 'run: coop sync'
        $failures++
        continue
      }
      if ($postVer -ne $extPin) {
        Coop-Warn "postcondition failed: pi install reported success, but $ext is version $postVer, not the pinned $extPin" 'run: coop sync'
        $failures++
        continue
      }
      switch ($pre) {
        ''             { Coop-Ok "Installed release version $extPin ($ext)" }
        $extPin        { Coop-Ok "Already at release version $extPin ($ext)" }
        default {
          if (Coop-VersionLessThan $extPin $pre) { Coop-Ok "Downgraded untested $pre → release version $extPin ($ext)" }
          else { Coop-Ok "Updated $pre → $extPin ($ext)" }
        }
      }
    }

    if ($piRuntime) {
      $py = Get-CoopPython
      if ($py) {
        & $py (Join-Path $script:CoopRoot 'lib\_extdeps.py') align $AgentDir $piRuntime --check *> $null
        $alignRc = $LASTEXITCODE
        if ($alignRc -eq 10) {
          Coop-Err "shared-library skew remains after alignment (wanted pi-ai/pi-tui for pi $piRuntime)"
          $failures++
        } elseif ($alignRc -eq 11) {
          Coop-Err "an installed extension needs newer pi-ai libraries than pi $piRuntime provides — run: coop update (moves Pi to this release's tested version), then: coop sync"
          $failures++
        }
      }
    }
  }
  finally {
    Unlock-CoopExtensionTree $treeLock
    if ($null -ne $priorAgentDir) { $env:PI_CODING_AGENT_DIR = $priorAgentDir }
    else { Remove-Item Env:PI_CODING_AGENT_DIR -ErrorAction SilentlyContinue }
  }
  return $failures
}

# --- Azure sign-in preflight (non-fatal) ---------------------------------------
# Before a launch, make sure the Azure CLI can mint the Fabric token, then the
# Power BI token, for the client tenant. The tenant comes from one chain
# (Get-CoopTenant): the project contract's fabric.tenant_id, else ~/.coop/config
# azure.tenant_id (client resources only), else nothing, and then the launch is
# silent and `coop doctor` says what to set. Skipped entirely when
# COOP_SKIP_AZ=1.
#
# When az reports an authentication failure and the launch runs in an
# interactive console (stdin and stderr not redirected, or COOP_ASSUME_YES=1),
# coop runs `az login --tenant <id>` itself: no question, bounded to 5 minutes,
# and Ctrl-C cancels it (read as a key, so it does not stop the launch). A
# timeout or a non-authentication error never opens a sign-in. Any failure
# prints ONE line naming the command to run (Get-CoopAzLoginHint /
# Get-CoopAzTokenHint, the same pair `coop doctor` prints), and the launch
# continues.
#
# Cached: a verified check stamps the tenant id into <agent-dir>/.az-ok. Tokens
# live ~60 minutes and `az` cold-starts in ~1-3s, so within 30 minutes of a
# success for the SAME tenant no az call is made. Failures have a separate
# ten-minute retry window, invalidated by onboarding or changed CLI login state.

# Resolve the client Azure tenant. The chain and its
# rules live in one place, `lib/warehouse_mcp.py tenant`. Returns
# [pscustomobject]@{ Rc; Tenant }: Rc 0 resolved, 1 none set, 2 not a GUID or a
# domain name (a rejected value is never returned). The contract is the one
# Find-CoopProjectYml finds, the same one `coop doctor` shows.
function Get-CoopTenant {
  $py = Get-CoopPython
  if (-not $py) { return [pscustomobject]@{ Rc = 1; Tenant = '' } }
  $previousEap = $ErrorActionPreference
  $out = ''
  $rc = 1
  try {
    $ErrorActionPreference = 'Continue'
    # One "--project=<path>" token: Windows PowerShell 5.1 drops an empty
    # native argument, and an empty value means "no contract found".
    $proj = Find-CoopProjectYml
    $out = (& $py (Join-Path $script:CoopRoot 'lib\warehouse_mcp.py') tenant "--project=$proj" 2>$null | Out-String).Trim()
    $rc = $LASTEXITCODE
  } catch {
    $out = ''
    $rc = 1
  } finally {
    $ErrorActionPreference = $previousEap
  }
  if ($rc -ne 0 -and $rc -ne 1 -and $rc -ne 2) { $rc = 1 }
  if ($rc -ne 0) { $out = '' }
  # Defence in depth: the value goes into az argv and the cache marker.
  if ($out -and $out -notmatch '^[A-Za-z0-9.-]+$') { $out = ''; $rc = 2 }
  if ($rc -eq 0 -and -not $out) { $rc = 1 }
  return [pscustomobject]@{ Rc = $rc; Tenant = $out }
}

# End a bounded az call and everything it started. Windows: taskkill /T /F,
# because Kill() would leave az.cmd's python.exe running. Elsewhere pwsh 7 can
# kill the whole tree (the az wrapper script runs Python as a child).
function Stop-CoopAzTree {
  param($Process)
  try { if ($Process.HasExited) { return } } catch { return }
  if ($env:OS -eq 'Windows_NT') {
    $taskkill = Join-Path $env:SystemRoot 'System32\taskkill.exe'
    & $taskkill /PID $Process.Id /T /F *> $null
  } else {
    try { $Process.Kill($true) } catch { try { $Process.Kill() } catch { } }
  }
}

# Run az with a hard time limit. Returns
# [pscustomobject]@{ Rc; Err }: az's exit code, 124 when az was stopped (the
# timeout, or any code above 128 as in bash), 127 when az is missing or its path
# has cmd.exe metacharacters. The child sees AZURE_CORE_LOGIN_EXPERIENCE_V2=off,
# so `az login` never waits on its subscription picker. -AzArgs are literal
# flags plus a validated tenant; Start-Process joins them unquoted, which is
# safe because no argument has spaces or quotes.
#   -Quiet      probes: stdin empty, stdout discarded, stderr read into Err
#               (only classified, never shown; --output none keeps tokens out)
#   (default)   sign-in in this console: stderr stays visible for the browser,
#               WAM and device-code text. Ctrl-C is read as a key while az
#               runs, so it cancels the sign-in (az is ended, Rc 124) instead
#               of stopping coop, as the bash twin's INT trap does.
function Invoke-CoopAz {
  param([int]$Seconds, [string[]]$AzArgs, [switch]$Quiet)
  $result = [pscustomobject]@{ Rc = 127; Err = '' }
  # Application only: PowerShell never runs az from the current folder.
  $cmd = Get-Command az -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd -or -not $cmd.Source -or $cmd.Source -match "[`"&|<>^%!`r`n]") { return $result }
  $az = $cmd.Source
  $previousEap = $ErrorActionPreference
  $previousLxv2 = $env:AZURE_CORE_LOGIN_EXPERIENCE_V2
  $previousCtrlC = $null
  $temps = @()
  $errFile = ''
  $errTask = $null
  $p = $null
  try {
    $ErrorActionPreference = 'Continue'
    # Start-Process on Windows PowerShell 5.1 cannot set a child-only variable.
    $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = 'off'
    if (-not $Quiet) {
      # Throws when there is no console input (redirected, CI): Ctrl-C then
      # keeps its default and stops coop, and the finally block ends az.
      try {
        $previousCtrlC = [Console]::TreatControlCAsInput
        [Console]::TreatControlCAsInput = $true
      } catch { $previousCtrlC = $null }
    }
    if ($env:OS -eq 'Windows_NT') {
      $inFile = [System.IO.Path]::GetTempFileName()
      $outFile = [System.IO.Path]::GetTempFileName()
      $temps += $inFile, $outFile
      $start = @{
        FilePath = $az; ArgumentList = $AzArgs; NoNewWindow = $true; PassThru = $true
        RedirectStandardInput = $inFile; RedirectStandardOutput = $outFile; ErrorAction = 'Stop'
      }
      if ($Quiet) {
        $errFile = [System.IO.Path]::GetTempFileName()
        $temps += $errFile
        $start['RedirectStandardError'] = $errFile
      }
      $p = Start-Process @start
      $null = $p.Handle   # Windows PowerShell 5.1: keeps ExitCode readable after exit
    } else {
      # Linux/macOS (pwsh 7): Start-Process writes -RedirectStandardInput into the
      # child's stdin only after it has started, so a child that exits first (the
      # fast fake az in CI) fails that write with "Broken pipe" and the process
      # object is lost (Rc 127, "not an auth error"). .NET starts az directly
      # instead: stdin is closed at once, stdout is drained and dropped, and
      # stderr is drained into Err for -Quiet (else it stays on the console).
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $az
      foreach ($a in $AzArgs) { $psi.ArgumentList.Add($a) }
      $psi.UseShellExecute = $false
      $psi.RedirectStandardInput = $true
      $psi.RedirectStandardOutput = $true
      $psi.RedirectStandardError = [bool]$Quiet
      $p = [System.Diagnostics.Process]::Start($psi)
      $p.StandardInput.Close()
      $null = $p.StandardOutput.ReadToEndAsync()
      if ($Quiet) { $errTask = $p.StandardError.ReadToEndAsync() }
    }
    # Short waits, so a Ctrl-C is noticed promptly: as a key during an
    # in-console sign-in, else it stops this script and the finally block
    # below ends az.
    $deadline = (Get-Date).AddSeconds($Seconds)
    $cancelled = $false
    while (-not $p.WaitForExit(200)) {
      if ($null -ne $previousCtrlC) {
        try {
          while ([Console]::KeyAvailable) {
            $key = [Console]::ReadKey($true)
            if ($key.KeyChar -eq [char]3 -or ($key.Key -eq [ConsoleKey]::C -and ($key.Modifiers -band [ConsoleModifiers]::Control))) { $cancelled = $true }
          }
        } catch { }
        if ($cancelled) { break }
      }
      if ((Get-Date) -ge $deadline) { break }
    }
    if ($p.HasExited) {
      $rc = [int]$p.ExitCode
      if ($rc -gt 128) { $rc = 124 }
      $result.Rc = $rc
    } else {
      Stop-CoopAzTree $p
      $result.Rc = 124
    }
    if ($errTask) {
      # EOF once az (or the tree Stop-CoopAzTree ended) has closed its stderr.
      try { if ($errTask.Wait(5000)) { $result.Err = $errTask.Result } } catch { }
    } elseif ($errFile) {
      try { $result.Err = [System.IO.File]::ReadAllText($errFile) } catch { }
    }
  } catch {
    $result.Rc = 127
  } finally {
    if ($p) { Stop-CoopAzTree $p }
    if ($null -ne $previousCtrlC) { try { [Console]::TreatControlCAsInput = $previousCtrlC } catch { } }
    if ($null -eq $previousLxv2) { Remove-Item Env:\AZURE_CORE_LOGIN_EXPERIENCE_V2 -ErrorAction SilentlyContinue }
    else { $env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = $previousLxv2 }
    foreach ($t in $temps) { Remove-Item -LiteralPath $t -Force -ErrorAction SilentlyContinue }
    $ErrorActionPreference = $previousEap
  }
  return $result
}

# The az stderr markers that mean "a sign-in is needed". The one other copy is
# the `authError` list in lib/fabric_request_headers.mjs (the Node token helper
# cannot load this file); tests/warehouse-mcp.test.py asserts the two are equal.
$script:CoopAzAuthMarkers = @('az login', 'not logged in', 'login required', 'authentication required',
                              'interaction_required', 'interactionrequired', 'invalid_grant',
                              'aadsts50058', 'aadsts50076', 'aadsts50078', 'aadsts50079', 'aadsts50158')

# True when az's stderr reports an authentication failure (a sign-in is needed).
function Test-CoopAzAuthError {
  param([string]$Text)
  if (-not $Text) { return $false }
  $lower = $Text.ToLowerInvariant()
  foreach ($marker in $script:CoopAzAuthMarkers) {
    if ($lower.Contains($marker)) { return $true }
  }
  return $false
}

# The one pair of "what to run" hints for a client tenant, printed by the launch
# preflight and by `coop doctor`'s Azure sign-in row.
function Get-CoopAzLoginHint([string]$Tenant) {
  "run: az login --tenant $Tenant --allow-no-subscriptions"
}
function Get-CoopAzTokenHint([string]$Tenant) {
  # The platform's first audience: Fabric REST, or SQL on an Azure SQL-only machine.
  $resource = @(Get-CoopAzTokenResources)[0]
  "run: az account get-access-token --tenant $Tenant --resource $resource"
}

# Check that az can mint the Fabric token, then the Power BI token, for -Tenant
#. 15 seconds each; stops at the first failure.
# Returns 0 when both mint, 1 when az reports an authentication failure, 2 for
# any other failure, 124 on timeout.
# The token audiences the client platform needs (mirror of coop_az_token_resources):
# Fabric REST then Power BI for a Fabric client, the SQL audience alone for an
# Azure SQL-only client. An unset platform means Fabric (today's behavior).
function Get-CoopAzTokenResources {
  if ((Get-CoopClientPlatform) -ceq 'azure_sql') { return @('https://database.windows.net/') }
  return @('https://api.fabric.microsoft.com', 'https://analysis.windows.net/powerbi/api')
}

# The last non-authentication failure Get-CoopAzTokenRc saw, as one short line
# (az's own "ERROR: ..." text, or why az could not start), so the launch and
# doctor can say what went wrong instead of only "not an auth error".
$script:CoopAzLastError = ''

# One printable line of az's stderr: a tenant that does not exist (AADSTS90002)
# in plain words, else the first "ERROR:" line, else the first AADSTS message,
# else the first line that is not traceback noise; without the prefix, control
# characters or more than 200 characters. --output none keeps tokens off
# stdout; stderr never carries one.
function Get-CoopAzErrorLine {
  param([string]$Text)
  if (-not $Text) { return '' }
  if ($Text -match 'AADSTS90002|invalid_tenant') { return 'this tenant id does not exist (AADSTS90002); the configured tenant id is wrong' }
  $lines = @($Text -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $pick = @($lines | Where-Object { $_ -match '^ERROR:' } | Select-Object -First 1)
  if ($pick.Count -eq 0 -and $Text -match '(AADSTS\d+:[^."]*)') { $pick = @($Matches[1]) }
  if ($pick.Count -eq 0) {
    $pick = @($lines | Where-Object { $_ -notmatch '^(Traceback|File |During handling|The command failed with an unexpected error|To check existing issues)' } | Select-Object -First 1)
  }
  if ($pick.Count -eq 0) { return '' }
  $line = ($pick[0] -replace '^ERROR:\s*', '') -replace '[\x00-\x1f\x7f]', ''
  if ($line.Length -gt 200) { $line = $line.Substring(0, 200) + '...' }
  return $line
}

function Get-CoopAzTokenRc {
  param([string]$Tenant)
  $script:CoopAzLastError = ''
  foreach ($resource in (Get-CoopAzTokenResources)) {
    $r = Invoke-CoopAz -Seconds 15 -Quiet -AzArgs @('account', 'get-access-token', '--tenant', $Tenant, '--resource', $resource, '--output', 'none')
    if ($r.Rc -eq 0) { continue }
    if ($r.Rc -eq 124) { return 124 }
    if (Test-CoopAzAuthError $r.Err) { return 1 }
    if ($r.Rc -eq 127) { $script:CoopAzLastError = 'Azure CLI could not be started (az missing, or its path has a character coop will not pass to cmd.exe)' }
    else { $script:CoopAzLastError = Get-CoopAzErrorLine $r.Err }
    return 2
  }
  return 0
}

# What to run after a non-authentication failure: fix the tenant id when it does
# not exist (the contract's fabric.tenant_id wins over ~/.coop/config), else the
# token command that shows az's full error.
function Get-CoopAzFailureHint {
  param([string]$Tenant, [bool]$InvalidTenant = ($script:CoopAzLastError -like '*AADSTS90002*'))
  if ($InvalidTenant) {
    return 'fix the tenant id: run coop onboard --config-only (or fabric.tenant_id in the project''s .coop/project.yml)'
  }
  return (Get-CoopAzTokenHint $Tenant)
}

# The "not an auth error" warning text for -Tenant, with az's reason when known.
function Get-CoopAzFailureText {
  param([string]$Tenant)
  $text = "token check failed for tenant $Tenant (not an auth error)"
  if ($script:CoopAzLastError) { $text += ": $($script:CoopAzLastError)" }
  return $text
}

# The launch-token helper's no-`az` answer, without starting node or python.
# lib/warehouse_mcp.py `launch-token` reaches Azure only when a ready sql_targets
# default or a registered managed Warehouse entry needs a token. With no `az` on
# PATH that call's only Azure result is azure_cli_unavailable. Anything this
# check cannot classify (a sql_targets section, an entry whose helper path is
# another install's byte-identical copy) returns 'run' and the helper still starts.
# 'silent': nothing to sign in for. 'config_invalid': the managed entry is present
# and not registered. 'azure': the helper would warn that Azure CLI is missing.
function Get-CoopFabricTokenAzSkip {
  $project = Find-CoopContractAbove
  if (-not $project -and $env:COOP_PROJECT_YML -and (Test-Path -LiteralPath $env:COOP_PROJECT_YML -PathType Leaf)) {
    $project = [string]$env:COOP_PROJECT_YML
  }
  if (-not $project) {
    $bundled = Join-Path $script:CoopRoot '.coop\project.yml'
    if (Test-Path -LiteralPath $bundled -PathType Leaf) { $project = $bundled }
  }
  if ($project) {
    try {
      $text = [System.IO.File]::ReadAllText($project)
    } catch { return 'run' }
    if ([regex]::IsMatch($text, '(?m)^sql_targets[ \t]*:')) { return 'run' }
  }
  $config = Join-Path (Get-CoopEffectiveAgentDir) 'mcp-adapter.json'
  if ($script:CoopMcpConfig -and (Test-Path -LiteralPath $script:CoopMcpConfig -PathType Leaf)) { $config = $script:CoopMcpConfig }
  $doc = $null
  if (Test-Path -LiteralPath $config -PathType Leaf) {
    try { $doc = [System.IO.File]::ReadAllText($config) | ConvertFrom-Json } catch { $doc = $null }
  }
  $entry = Get-CoopManagedSqlEndpointEntry $doc
  if ($null -eq $entry) { return 'silent' }
  $status = Get-CoopSqlEndpointEntryStatus $entry
  if ($status -eq 'registered') { return 'azure' }
  if ($status -eq 'unsure') { return 'run' }
  return 'config_invalid'
}

# Prints the warning Get-CoopFabricMcpToken prints for a short-circuit and returns
# $true. 'run' (and anything else) prints nothing and returns $false.
function Write-CoopFabricTokenAzSkip([string]$Skip) {
  if ($Skip -eq 'silent') { return $true }
  if ($Skip -eq 'azure') {
    Coop-Warn 'live SQL sign-in unavailable: Azure CLI is not installed or not on PATH'
    return $true
  }
  if ($Skip -eq 'config_invalid') {
    Coop-Warn 'live SQL sign-in unavailable: managed configuration is invalid; run coop sync'
    return $true
  }
  return $false
}

function Get-CoopPsProp($Obj, [string]$Name) {
  if ($null -eq $Obj -or $Obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  foreach ($p in $Obj.PSObject.Properties) {
    if ($p.Name -eq $Name) { return $p.Value }
  }
  return $null
}

function Get-CoopManagedSqlEndpointEntry($Doc) {
  $meta = Get-CoopPsProp $Doc '_coop'
  $managed = Get-CoopPsProp $meta 'managed_servers'
  if ($null -eq $managed) { return $null }
  $found = $false
  foreach ($name in @($managed)) {
    if ([string]$name -eq 'fabric-sqlendpoint') { $found = $true }
  }
  if (-not $found) { return $null }
  $servers = Get-CoopPsProp $Doc 'mcpServers'
  return (Get-CoopPsProp $servers 'fabric-sqlendpoint')
}

function Test-CoopWholeMillis($Value, [int64]$Min, [int64]$Max) {
  if ($null -eq $Value -or $Value -is [bool]) { return $false }
  $n = [int64]0
  if ($Value -is [int] -or $Value -is [long]) { $n = [int64]$Value }
  elseif ($Value -is [double] -or $Value -is [decimal] -or $Value -is [float]) {
    $d = [double]$Value
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d) -or $d -ne [math]::Floor($d)) { return $false }
    $n = [int64]$d
  } else { return $false }
  return ($n -ge $Min -and $n -le $Max)
}

# 'registered', 'unavailable', or 'unsure' (helper path is another coop install's
# copy; warehouse_mcp.same_request_headers_helper may still accept it).
function Get-CoopSqlEndpointEntryStatus($Entry) {
  if ($null -eq $Entry -or $Entry -isnot [System.Management.Automation.PSCustomObject]) { return 'unavailable' }
  $names = @($Entry.PSObject.Properties.Name | Sort-Object)
  $want = @('_coop_target', 'auth', 'lifecycle', 'requestHeadersCommand', 'requestTimeoutMs', 'url')
  if (($names -join '|') -ne ($want -join '|')) { return 'unavailable' }
  $auth = Get-CoopPsProp $Entry 'auth'
  if (-not ($auth -is [bool]) -or $auth) { return 'unavailable' }
  if ([string](Get-CoopPsProp $Entry 'lifecycle') -ne 'lazy') { return 'unavailable' }
  if (-not (Test-CoopWholeMillis (Get-CoopPsProp $Entry 'requestTimeoutMs') 1000 3600000)) { return 'unavailable' }
  $url = Get-CoopPsProp $Entry 'url'
  if ($url -isnot [string]) { return 'unavailable' }
  $header = Get-CoopPsProp $Entry 'requestHeadersCommand'
  if ($null -eq $header -or $header -isnot [System.Management.Automation.PSCustomObject]) { return 'unavailable' }
  $headerNames = @($header.PSObject.Properties.Name | Sort-Object)
  if (($headerNames -join '|') -ne 'args|command|timeoutMs') { return 'unavailable' }
  if ([string](Get-CoopPsProp $header 'command') -ne 'node') { return 'unavailable' }
  $headerArgs = @(Get-CoopPsProp $header 'args')
  if ($headerArgs.Count -ne 2) { return 'unavailable' }
  if ([string]$headerArgs[1] -ne $url) { return 'unavailable' }
  $timeoutMs = Get-CoopPsProp $header 'timeoutMs'
  if ($timeoutMs -is [bool] -or -not (Test-CoopWholeMillis $timeoutMs 10000 10000)) { return 'unavailable' }
  $target = Get-CoopPsProp $Entry '_coop_target'
  if ($null -eq $target -or $target -isnot [System.Management.Automation.PSCustomObject]) { return 'unavailable' }
  $targetNames = @($target.PSObject.Properties.Name | Sort-Object)
  $targetWant = @('client', 'environment', 'item_id', 'item_name', 'item_type', 'reason', 'scope', 'tenant_id', 'workspace_id')
  if (($targetNames -join '|') -ne ($targetWant -join '|')) { return 'unavailable' }
  foreach ($key in $targetWant) {
    if ((Get-CoopPsProp $target $key) -isnot [string]) { return 'unavailable' }
  }
  $globalUrl = 'https://api.fabric.microsoft.com/v1/mcp/dataPlane/sqlEndpoint'
  $shapeOk = $false
  if ($url -eq $globalUrl) {
    if ((Get-CoopPsProp $target 'scope') -eq 'global' -and (Get-CoopPsProp $target 'workspace_id') -eq '' -and (Get-CoopPsProp $target 'item_id') -eq '') { $shapeOk = $true }
  } else {
    $m = [regex]::Match($url, '^https://api\.fabric\.microsoft\.com/v1/mcp/dataPlane/workspaces/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/items/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/sqlEndpoint$')
    if ($m.Success) {
      $ws = $m.Groups[1].Value.ToLowerInvariant()
      $id = $m.Groups[2].Value.ToLowerInvariant()
      $tws = ([string](Get-CoopPsProp $target 'workspace_id')).Trim().ToLowerInvariant()
      $tid = ([string](Get-CoopPsProp $target 'item_id')).Trim().ToLowerInvariant()
      if ((Get-CoopPsProp $target 'scope') -eq 'item' -and $tws -eq $ws -and $tid -eq $id) { $shapeOk = $true }
    }
  }
  if (-not $shapeOk) { return 'unavailable' }
  $ours = [System.IO.Path]::GetFullPath((Join-Path $script:CoopRoot 'lib\fabric_request_headers.mjs'))
  $theirs = [string]$headerArgs[0]
  if ($theirs -eq $ours) { return 'registered' }
  try {
    if ([System.IO.Path]::IsPathRooted($theirs) -and ([System.IO.Path]::GetFullPath($theirs) -eq $ours)) { return 'registered' }
  } catch { }
  if ([System.IO.Path]::GetFileName($theirs) -eq 'fabric_request_headers.mjs' -and [System.IO.Path]::IsPathRooted($theirs)) { return 'unsure' }
  return 'unavailable'
}

# Watch the directory az selects with AZURE_CONFIG_DIR or Python's expanduser("~").
# Only metadata enters the key. An uncertain path disables the failure shortcut.
function Get-CoopAzFailureKey([string]$Tenant, [bool]$CanLogin) {
  try {
    $dir = $env:AZURE_CONFIG_DIR
    if (-not $dir) {
      if ($env:OS -eq 'Windows_NT') {
        $cliHome = $env:USERPROFILE
        if (-not $cliHome -and $env:HOMEPATH) { $cliHome = $env:HOMEDRIVE + $env:HOMEPATH }
      } else {
        $cliHome = $env:HOME
        if (-not $cliHome) { $cliHome = [Environment]::GetFolderPath('UserProfile') }
      }
      if (-not $cliHome) { return '' }
      $dir = [IO.Path]::Combine($cliHome, '.azure')
    }
    # Relative overrides resolve against az's working directory. Start-Process
    # on Windows uses the current PowerShell location. Process.Start on Unix
    # inherits the process working directory. A literal tilde stays literal.
    if ($env:OS -eq 'Windows_NT') { $dir = [IO.Path]::Combine((Get-Location).ProviderPath, $dir) }
    $dir = [IO.Path]::GetFullPath($dir)
    $parts = @($Tenant, $CanLogin, (Get-CoopClientPlatform), $dir)
    foreach ($name in @('azureProfile.json', 'msal_token_cache.bin', 'msal_token_cache.json', 'service_principal_entries.bin', 'service_principal_entries.json', 'accessTokens.json', 'config', 'clouds.config')) {
      try {
        $file = Get-Item -LiteralPath (Join-Path $dir $name) -Force -ErrorAction Stop
        $parts += "$($file.LastWriteTimeUtc.Ticks)/$($file.Length)"
      } catch [System.Management.Automation.ItemNotFoundException] { $parts += '-' }
    }
    return ($parts -join "`n")
  } catch { return '' }
}

# Store only the failure kind. Keep CLI stderr in the original warning only.
function Write-CoopAzFailureWarning([string]$Kind, [string]$Tenant, [switch]$Cached) {
  $ending = if ($Cached) { '; not re-checked.' } else { '; continuing.' }
  switch ($Kind) {
    'timeout' {
      Coop-Warn "Azure token check timed out for tenant $Tenant (network or VPN?)$ending" (Get-CoopAzTokenHint $Tenant)
    }
    { $_ -in 'token', 'invalid-tenant' } {
      $reason = if (-not $Cached) { Get-CoopAzFailureText $Tenant }
        elseif ($Kind -eq 'invalid-tenant') { "token check failed for tenant $Tenant (AADSTS90002): the configured tenant id was invalid" }
        else { "token check failed for tenant $Tenant (not an auth error)" }
      Coop-Warn "Azure $reason$ending" (Get-CoopAzFailureHint $Tenant ($Kind -eq 'invalid-tenant'))
    }
    default {
      $reason = if ($Cached) { "Azure sign-in for tenant $Tenant was not verified at the last check" }
        elseif ($Kind -eq 'login') { "Azure sign-in for tenant $Tenant is not verified" }
        else { "Azure: not signed in to tenant $Tenant" }
      Coop-Warn "$reason$ending" (Get-CoopAzLoginHint $Tenant)
    }
  }
}

function Invoke-CoopAzPreflight {
  if ($env:COOP_SKIP_AZ -eq '1') { return }
  if (-not (Test-Have 'az')) { return }
  $resolved = Get-CoopTenant
  if ($resolved.Rc -eq 2) {
    Coop-Warn 'Azure tenant id is not a GUID or domain name; skipping Azure sign-in.' 'fix fabric.tenant_id in .coop/project.yml or run: coop onboard --config-only'
    return
  }
  $tenant = $resolved.Tenant
  if (-not $tenant) { return }
  $agentDir = Get-CoopEffectiveAgentDir
  $marker = Join-Path $agentDir '.az-ok'
  # -Force: pwsh on macOS/Linux treats the dot-prefixed marker as hidden.
  $mi = Get-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
  if ($mi -and (((Get-Date) - $mi.LastWriteTime).TotalMinutes -lt 30)) {
    $cached = ''
    try { $cached = ([System.IO.File]::ReadAllText($marker)).Trim() } catch { }
    if ($cached -ceq $tenant) { return }
  }
  $failure = Join-Path $agentDir '.az-fail'
  $tried = $false
  $interactive = $false
  try { $interactive = (-not [Console]::IsInputRedirected) -and (-not [Console]::IsErrorRedirected) } catch { }
  $canLogin = $interactive -or $env:COOP_ASSUME_YES -eq '1'
  $key = Get-CoopAzFailureKey $tenant $canLogin
  try {
    $last = Get-Item -LiteralPath $failure -Force -ErrorAction Stop
    $age = ([datetime]::UtcNow - $last.LastWriteTimeUtc).TotalMinutes
    if ($key -and $age -ge 0 -and $age -lt 10) {
      $kind, $savedKey = [IO.File]::ReadAllText($failure) -split "`n", 2
      if ($savedKey -ceq $key -and $kind -cin 'login', 'signed-out', 'timeout', 'invalid-tenant', 'token') {
        Write-CoopAzFailureWarning $kind $tenant -Cached
        return
      }
    }
  } catch { }
  $rc = Get-CoopAzTokenRc -Tenant $tenant
  if ($rc -eq 1 -and $canLogin) {
    $tried = $true
    Coop-Info "Opening Azure sign-in for tenant $tenant..."
    $login = Invoke-CoopAz -Seconds 300 -AzArgs @('login', '--tenant', $tenant, '--allow-no-subscriptions', '--output', 'none')
    $rc = $login.Rc
    # A zero login exit is not enough: tenant-only and conditional-access flows
    # can finish without the tokens coop needs, so check both again.
    if ($rc -eq 0) { $rc = Get-CoopAzTokenRc -Tenant $tenant }
  }
  if ($rc -eq 0) {
    try {
      New-Item -ItemType Directory -Force -Path $agentDir -ErrorAction SilentlyContinue | Out-Null
      Remove-Item -LiteralPath $failure -Force -ErrorAction SilentlyContinue
      [System.IO.File]::WriteAllText($marker, $tenant)
    } catch { }
    if ($tried) { Coop-Ok "Signed in to Azure for tenant $tenant." }
    return
  }
  Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
  $kind = if ($tried) { 'login' }
    elseif ($rc -eq 124) { 'timeout' }
    elseif ($rc -eq 1) { 'signed-out' }
    elseif ($script:CoopAzLastError -like '*AADSTS90002*') { 'invalid-tenant' }
    else { 'token' }
  # Keep the snapshot from before the probe. A login during the probe must
  # invalidate this failure just as one after it would.
  if ($key) {
    try {
      [void][IO.Directory]::CreateDirectory($agentDir)
      [IO.File]::WriteAllText($failure, "$kind`n$key")
    } catch { }
  }
  Write-CoopAzFailureWarning $kind $tenant
}

# --- Repo staleness (fleet drift) ---------------------------------------------
# coop-agent updates arrive when `coop update` fast-forwards the checkout to the
# newest release tag (H5; --edge: head of main); a zip/shared-drive copy (no .git)
# silently never updates, and even a git checkout has no signal between updates.
# These helpers power step 1 of `coop update` and the doctor / launch nudge.

# Is <Dir> a git checkout: a clone (.git directory) or a linked worktree or
# submodule (.git file naming its gitdir). Both twins use this one rule (#106), so
# bash and PowerShell agree on a worktree; a plain copy, or a .git file that names
# no gitdir, is not a checkout. No git process is started.
function Test-CoopGitCheckout([string]$Dir) {
  $g = Join-Path $Dir '.git'
  if (Test-Path -LiteralPath $g -PathType Container) { return $true }
  if (-not (Test-Path -LiteralPath $g -PathType Leaf)) { return $false }
  try { $first = ([System.IO.File]::ReadAllText($g) -split "`r?`n", 2)[0] } catch { return $false }
  return ($first.StartsWith('gitdir: ') -and $first.Length -gt 8)
}

# Quietly refresh origin — at most once per day (marker in the effective agent
# dir) and bounded by a 5s wait, so an offline or VPN-black-holed fetch can never
# stall doctor or a launch. Stamps BEFORE fetching, so an offline machine pays
# the wait at most once a day. Returns $true when THIS call attempted the (daily)
# fetch; $false when throttled or not applicable (non-git copy / no git / no
# origin remote).
function Invoke-CoopRepoFetchThrottled {
  if (-not (Test-CoopGitCheckout $script:CoopRoot)) { return $false }
  $agentDir = Get-CoopEffectiveAgentDir
  $marker = Join-Path $agentDir '.coop-fetch-stamp'
  # -Force: pwsh on macOS/Linux treats the dot-prefixed marker as hidden and
  # Get-Item won't return it otherwise (Windows has no Hidden attribute on it).
  # The stamp is read first: a throttled launch starts no git process.
  $mi = Get-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
  if ($mi -and (((Get-Date) - $mi.LastWriteTime).TotalHours -lt 24)) { return $false }
  if (-not (Test-Have 'git')) { return $false }
  & git -C $script:CoopRoot remote get-url origin *> $null
  if ($LASTEXITCODE -ne 0) { return $false }
  New-Item -ItemType Directory -Force -Path $agentDir -ErrorAction SilentlyContinue | Out-Null
  New-Item -ItemType File -Force -Path $marker -ErrorAction SilentlyContinue | Out-Null
  # Watchdog via a raw child process (mirrors bash's bg-fetch + 5s killer).
  # Deliberately NOT a PowerShell job: Stop-Job can block indefinitely while a
  # native command is mid-flight inside the job, which would hang doctor/launch —
  # Process.WaitForExit(ms) + Kill() can't.
  $oldPrompt = $env:GIT_TERMINAL_PROMPT
  $env:GIT_TERMINAL_PROMPT = '0'
  $so = [System.IO.Path]::GetTempFileName(); $se = [System.IO.Path]::GetTempFileName()
  try {
    # Start-Process joins -ArgumentList unquoted: quote the path ourselves so a
    # checkout under a profile with a space in it still fetches.
    $p = Start-Process -FilePath 'git' -ArgumentList @('-C', ('"' + $script:CoopRoot + '"'), 'fetch', '--quiet', 'origin') `
          -NoNewWindow -PassThru -RedirectStandardOutput $so -RedirectStandardError $se -ErrorAction Stop
    if (-not $p.WaitForExit(5000)) { try { $p.Kill() } catch { } }
  } catch { }
  finally {
    Remove-Item $so, $se -Force -ErrorAction SilentlyContinue
    if ($null -eq $oldPrompt) { Remove-Item Env:\GIT_TERMINAL_PROMPT -ErrorAction SilentlyContinue }
    else { $env:GIT_TERMINAL_PROMPT = $oldPrompt }
  }
  return $true
}

# How many commits HEAD is behind the release `coop update` would move it to
# (Get-CoopRepoNextRelease) — purely local and instant (last-fetched refs; no
# network). 0 when there is no newer release, this is not a git checkout, git is
# missing, or the count is unknowable, so a checkout that is ahead, diverged or
# held is never told to run an update that would not move it.
function Get-CoopRepoBehindCount {
  param([string]$Tag = (Get-CoopRepoNextRelease))
  $ErrorActionPreference = 'Continue'
  if (-not $tag) { return 0 }
  $out = Get-CoopRepoGitLine @('rev-list', '--count', "HEAD..refs/tags/$tag")
  if ($out -match '^\d+$') { return [int]$out }
  return 0
}

# Launch-time staleness nudge: at most once per day (it fires only when this call
# performed the daily fetch), warn when a newer release is waiting for this
# checkout. Never blocks or fails the launch; silent offline / non-git / current.
# Stranded checkouts stay quiet here; step 1 and doctor name them.
function Invoke-CoopUpdateNudge {
  if (-not (Invoke-CoopRepoFetchThrottled)) { return }
  $tag = Get-CoopRepoNextRelease
  if (-not $tag) { return }
  $behind = Get-CoopRepoBehindCount -Tag $tag
  if ($behind -gt 0 -and (New-CoopUpdateNoticeClaim 'nudge' $tag.Substring(1))) {
    Coop-Warn "coop-agent is $behind commit(s) behind release $tag — run: coop update"
  }
}

# First output line of a read-only git query against the coop-agent checkout; ''
# when git fails. Function-local Continue: redirected git stderr can never become
# a terminating error for a caller running with EAP=Stop on Windows PowerShell 5.1.
function Get-CoopRepoGitLine {
  param([string[]]$GitArgs)
  $ErrorActionPreference = 'Continue'
  $out = @(& git -C $script:CoopRoot @GitArgs 2>$null)
  if ($LASTEXITCODE -ne 0) { return '' }
  foreach ($o in $out) { if ($null -ne $o) { return ([string]$o).Trim() } }
  return ''
}

# The checked-out branch name; '' when HEAD is detached. Strips refs/heads/ from
# the full ref, not --short: a tag named like the branch (a stray 'main' tag,
# which every fetch auto-follows) turns --short into 'heads/main'.
function Get-CoopRepoBranch {
  $ErrorActionPreference = 'Continue'
  $ref = Get-CoopRepoGitLine @('symbolic-ref', '-q', 'HEAD')
  if ($ref -cmatch '^refs/heads/(.+)$') { return $Matches[1] }
  return ''
}

# True when HEAD follows release tags: a detached HEAD, or a branch whose upstream
# is origin/main (main, or a renamed branch that tracks it). Any other branch,
# including one with no upstream, is a hold.
function Test-CoopRepoFollowsReleases {
  $ErrorActionPreference = 'Continue'
  $branch = Get-CoopRepoBranch
  if (-not $branch) { return $true }
  if ((Get-CoopRepoGitLine @('config', '--get', "branch.$branch.remote")) -cne 'origin') { return $false }
  return ((Get-CoopRepoGitLine @('config', '--get', "branch.$branch.merge")) -ceq 'refs/heads/main')
}

# Newest vX.Y.Z tag merged into origin/main whose VERSION file equals that number.
# lstrip=2 so a same-named branch cannot hide a tag.
function Get-CoopRepoNewestRelease {
  param([string[]]$Filter = @())
  $ErrorActionPreference = 'Continue'
  $gitArgs = @('-C', $script:CoopRoot, 'for-each-ref') + $Filter + @('--merged', 'refs/remotes/origin/main', '--sort=-v:refname', '--format=%(refname:lstrip=2)', 'refs/tags/v[0-9]*')
  $out = @(& git @gitArgs 2>$null)
  if ($LASTEXITCODE -ne 0) { return '' }
  foreach ($t in $out) {
    if ($null -eq $t) { continue }
    $s = ([string]$t).Trim()
    if ($s -cnotmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') { continue }
    $shown = @(& git -C $script:CoopRoot show "${s}:VERSION" 2>$null)
    if ($LASTEXITCODE -ne 0) { continue }
    $ver = ($shown | Out-String) -replace '\s', ''
    if ($ver -ceq $s.Substring(1)) { return $s }
  }
  return ''
}

# The release `coop update` would move this checkout to: the newest strict vX.Y.Z
# tag merged into the last-fetched origin/main that contains HEAD, unless HEAD is
# already on it. Read-only and local. '' for a non-git copy, missing git, a hold,
# or no newer release, so nothing is ever moved backwards.
function Get-CoopRepoNextRelease {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Have 'git')) { return '' }
  if (-not (Test-CoopGitCheckout $script:CoopRoot)) { return '' }
  if (-not (Test-CoopRepoFollowsReleases)) { return '' }
  $tag = Get-CoopRepoNewestRelease -Filter @('--contains', 'HEAD')
  if (-not $tag) { return '' }
  if ((Get-CoopRepoGitLine @('rev-list', '-n', '1', "refs/tags/$tag")) -ceq (Get-CoopRepoGitLine @('rev-parse', 'HEAD'))) { return '' }
  return $tag
}

# `git describe` of the checkout against release tags (rc tags and tags not
# shaped vX.Y.Z, such as v1 or v0.10.0.1, skipped; a bare short SHA when no
# release is reachable) for the doctor row and step 1. No --dirty, so the index
# is never touched. '' for a non-git copy or unexpected output.
function Get-CoopRepoDescribe {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Have 'git')) { return '' }
  if (-not (Test-CoopGitCheckout $script:CoopRoot)) { return '' }
  $d = Get-CoopRepoGitLine @('describe', '--tags', '--match', 'v[0-9]*.[0-9]*.[0-9]*', '--exclude', '*-*', '--exclude', 'v*.*.*.*', '--always')
  if ($d -cmatch '^(v[0-9]|[0-9a-f]{4})[0-9A-Za-z.-]*$') { return $d }
  return ''
}

# The remote a missing origin was renamed to, or '' when that is not certain:
# the checked-out branch's remote, unless a different remote points at the
# canonical repo; else the one remote that points at the canonical repo. Never
# the first name `git remote` lists: it is sorted, so a fork added next to a
# renamed origin would come first.
function Get-CoopRepoOriginCandidate {
  $ErrorActionPreference = 'Continue'
  $root = $script:CoopRoot
  $br = ''
  $branch = Get-CoopRepoBranch
  if ($branch) {
    $br = Get-CoopRepoGitLine @('config', '--get', "branch.$branch.remote")
    # '.' (a local upstream) or a remote that no longer exists is no candidate.
    if ($br) {
      & git -C $root remote get-url $br *> $null
      if ($LASTEXITCODE -ne 0) { $br = '' }
    }
  }
  $canon = @()
  foreach ($r in @(& git -C $root remote 2>$null)) {
    if ($null -eq $r) { continue }
    $name = ([string]$r).Trim()
    if (-not $name) { continue }
    $url = Get-CoopRepoGitLine @('remote', 'get-url', $name)
    if ($url -cmatch '[/:]kabukisensei/coop-agent(\.git)?/?$') { $canon += $name }
  }
  if ($br) {
    if ($canon.Count -eq 0 -or $canon -ccontains $br) { return $br }
    return ''
  }
  if ($canon.Count -eq 1) { return $canon[0] }
  return ''
}

# A state in which `coop update` cannot move this checkout, as
# @{ Message; Hint } (what is wrong, then the command that fixes it); $null when
# the checkout follows releases normally. Local only. Step 1 and doctor use it so
# a stranded machine is never silent.
function Get-CoopRepoStranded {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Have 'git')) { return $null }
  $root = $script:CoopRoot
  if (-not (Test-CoopGitCheckout $root)) { return $null }
  & git -C $root remote get-url origin *> $null
  if ($LASTEXITCODE -ne 0) {
    # Renamed (origin -> upstream) or removed: name it before it reads as a hold.
    # Suggest a rename only for a certain candidate; otherwise add the canonical one.
    $remote = Get-CoopRepoOriginCandidate
    $fix = if ($remote) { "git -C `"$root`" remote rename $remote origin" } else { "git -C `"$root`" remote add origin https://github.com/kabukisensei/coop-agent.git; git -C `"$root`" fetch origin" }
    return [pscustomobject]@{ Message = 'coop-agent has no origin remote, so coop update cannot move it'; Hint = "fix: $fix" }
  }
  if (-not (Test-CoopRepoFollowsReleases)) {
    $branch = Get-CoopRepoBranch
    $fix = if ($branch -ceq 'main') { "git -C `"$root`" branch --set-upstream-to=origin/main main" } else { "git -C `"$root`" switch main" }
    return [pscustomobject]@{ Message = "coop-agent is held on branch '$branch' (it does not track origin/main); coop update leaves it alone"; Hint = "to follow releases again: $fix" }
  }
  & git -C $root rev-parse -q --verify refs/remotes/origin/main *> $null
  if ($LASTEXITCODE -ne 0) {
    return [pscustomobject]@{ Message = 'coop-agent has no origin/main to follow (for example a single-branch clone of a tag)'; Hint = "fix: git -C `"$root`" remote set-branches origin '*'; git -C `"$root`" fetch origin" }
  }
  $tag = Get-CoopRepoNewestRelease
  if ($tag -and -not (Get-CoopRepoNextRelease)) {
    & git -C $root merge-base --is-ancestor "refs/tags/$tag" HEAD *> $null
    if ($LASTEXITCODE -ne 0) {
      # Name the aside branch after HEAD so a leftover from an earlier rejoin never
      # collides, and run the reset only if the branch was made: Windows
      # PowerShell 5.1 has no &&, and ';' would reset anyway and orphan the commits.
      $aside = 'my-work'
      $sha = Get-CoopRepoGitLine @('rev-parse', '--short', 'HEAD')
      if ($sha -cmatch '^[0-9a-f]+$') { $aside = "my-work-$sha" }
      return [pscustomobject]@{ Message = "coop-agent has commits that release $tag does not contain, so coop update cannot move it (push them, or set them aside)"; Hint = "set them aside and rejoin: git -C `"$root`" branch $aside; if (`$LASTEXITCODE -eq 0) { git -C `"$root`" reset --keep $tag }" }
    }
  }
  return $null
}

# Coop-Warn the Get-CoopRepoStranded state; $false when there is none.
function Write-CoopRepoStranded {
  $s = Get-CoopRepoStranded
  if ($null -eq $s) { return $false }
  Coop-Warn $s.Message $s.Hint
  return $true
}

# The repo line of `coop update --check` (#107), as @{ Line; Hint } (Hint '' when
# none): what step 1 would do to this checkout. Local only, no fetch, so --check
# still changes nothing.
# `Target` is the release tag step 1 would move to ('' when the checkout stays
# where it is), so --check can read THAT release's pins (#618).
function Get-CoopRepoCheckLine {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Have 'git') -or -not (Test-CoopGitCheckout $script:CoopRoot)) {
    return @{ Line = 'not a git checkout: coop update never moves it'; Hint = ''; Target = '' }
  }
  $at = Get-CoopRepoDescribe; if (-not $at) { $at = 'checkout' }
  $next = Get-CoopRepoNextRelease
  if ($next) { return @{ Line = "$at  would move to release $next"; Hint = ''; Target = $next } }
  $s = Get-CoopRepoStranded
  if ($null -ne $s) { return @{ Line = $s.Message; Hint = $s.Hint; Target = '' } }
  return @{ Line = "$at  no newer release"; Hint = ''; Target = '' }
}

# The fleet plan a release's manifest describes, read from the tag with `git show`
# (HEAD, the index and every tracked file stay untouched): for `coop update
# --check`, whose repo row forecasts a move to that release, so the expected tool
# pins are the ones the real update converges to after it moves (#618; the update
# itself re-reads the plan after step 1, #280). $null when the tag's manifest cannot
# be read or parsed; the caller then says it is showing the current pins.
function Get-CoopFleetPlanAtRelease {
  param([Parameter(Mandatory = $true)][string]$Tag, [switch]$Edge, [switch]$NoFabric)
  $ErrorActionPreference = 'Continue'
  if (-not $Tag -or -not (Test-Have 'git') -or -not (Test-CoopGitCheckout $script:CoopRoot)) { return $null }
  # The blob's raw bytes, decoded here as UTF-8: `& git` would decode stdout with
  # [Console]::OutputEncoding, which stays an ANSI/OEM code page on Windows
  # PowerShell 5.1 with no console (CI, Task Scheduler, the desktop's child
  # processes), turning a BOM or any non-ASCII text into mojibake. The repo is the
  # working directory, so no path needs quoting; a tag name cannot hold a space or
  # a backslash, only a `"` needs escaping.
  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = [string](Get-Command git -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $psi.Arguments = 'show "refs/tags/' + $Tag.Replace('"', '\"') + ':config/release-manifest.json"'
    $psi.WorkingDirectory = $script:CoopRoot
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    try {
      $null = $p.StandardError.ReadToEndAsync()   # drained, so a full stderr pipe cannot stall git
      $buf = New-Object System.IO.MemoryStream
      $p.StandardOutput.BaseStream.CopyTo($buf)
      $p.WaitForExit()
      if ($p.ExitCode -ne 0) { return $null }
    } finally { $p.Dispose() }
    $bytes = $buf.ToArray()
  } catch { return $null }
  # `git show` keeps a UTF-8 BOM (Get-Content -Raw on disk drops it), and
  # ConvertFrom-Json rejects one on 5.1 and 7: skip it.
  $skip = 0
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { $skip = 3 }
  if ($bytes.Length -le $skip) { return $null }
  $text = (New-Object System.Text.UTF8Encoding $false).GetString($bytes, $skip, $bytes.Length - $skip)
  # Whitespace, `null`, `[]`, `{}` or any other JSON that is not a manifest object
  # parses without an error but would give an EMPTY plan ("expected ?" rows):
  # only a manifest (a non-null schema_version and a non-blank pi.version) counts.
  try { $doc = $text | ConvertFrom-Json -ErrorAction Stop } catch { return $null }
  if ($doc -isnot [System.Management.Automation.PSCustomObject] -or $null -eq $doc.PSObject.Properties['schema_version'] -or $null -eq $doc.schema_version -or $null -eq $doc.PSObject.Properties['pi']) { return $null }
  if ($doc.pi -isnot [System.Management.Automation.PSCustomObject] -or $null -eq $doc.pi.PSObject.Properties['version'] -or [string]::IsNullOrWhiteSpace([string]$doc.pi.version)) { return $null }
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-manifest-' + [System.IO.Path]::GetRandomFileName() + '.json')
  $priorManifest = $script:CoopReleaseManifest
  $priorEnv = $env:COOP_RELEASE_MANIFEST
  try {
    # With a BOM, so the readers' Get-Content (no -Encoding) reads it as UTF-8 on
    # 5.1 too, not as the ANSI code page.
    [System.IO.File]::WriteAllText($tmp, $text, (New-Object System.Text.UTF8Encoding $true))
    # The manifest readers (Coop-ManifestGet and friends) read $script:CoopReleaseManifest
    # on every call: point them at the tag's copy for this one plan, then put it back.
    $script:CoopReleaseManifest = $tmp
    $env:COOP_RELEASE_MANIFEST = $tmp
    return (Get-CoopFleetPlan -Edge:$Edge -NoFabric:$NoFabric)
  } catch {
    return $null
  } finally {
    $script:CoopReleaseManifest = $priorManifest
    if ($null -eq $priorEnv) { Remove-Item Env:\COOP_RELEASE_MANIFEST -ErrorAction SilentlyContinue } else { $env:COOP_RELEASE_MANIFEST = $priorEnv }
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  }
}

# The doctor's "coop-agent repository" row for a git checkout, as
# @{ Level; Message; Hint } (Level 'ok' or 'warn'; Hint '' for ok). Local only
# (no network; doctor refreshes origin first). A newer release to move to comes
# first; else a stranded state is named with its fix; else the checkout is ok.
function Get-CoopRepoDoctorRow {
  $ErrorActionPreference = 'Continue'
  $next = Get-CoopRepoNextRelease
  $behind = Get-CoopRepoBehindCount
  if ($next -and $behind -gt 0) {
    return [pscustomobject]@{ Level = 'warn'; Message = "coop-agent is $behind commit(s) behind release $next"; Hint = 'run: coop update' }
  }
  $s = Get-CoopRepoStranded
  if ($null -ne $s) { return [pscustomobject]@{ Level = 'warn'; Message = $s.Message; Hint = $s.Hint } }
  $at = Get-CoopRepoDescribe
  if (-not $at) { $at = 'git checkout' }
  return [pscustomobject]@{ Level = 'ok'; Message = "coop-agent $at (follows release tags via: coop update)"; Hint = '' }
}

# Refresh origin so the release helpers see every tag pushed since the last
# fetch: `git fetch origin` (branches and the tags on them), never a prompt.
# Shared by step 1 of `coop update` and `coop update --check`, which otherwise
# read the tags already on the machine and call a fresh release "no newer
# release" until something else fetches. Warn-and-continue: offline, the
# releases already fetched are used. $true when the fetch succeeded. Fetching
# changes no file in the checkout, so --check still changes nothing.
function Invoke-CoopRepoFetchOrigin {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Have 'git') -or -not (Test-CoopGitCheckout $script:CoopRoot)) { return $false }
  $root = $script:CoopRoot
  & git -C $root remote get-url origin *> $null
  if ($LASTEXITCODE -ne 0) { return $false }
  $oldPrompt = $env:GIT_TERMINAL_PROMPT
  $env:GIT_TERMINAL_PROMPT = '0'
  try {
    $fetchOut = @(& git -C $root fetch --quiet origin 2>&1)
    if ($LASTEXITCODE -eq 0) { return $true }
    $line = 'fetch failed'
    foreach ($o in $fetchOut) { $s = ([string]$o).Trim(); if ($s) { $line = $s; break } }
    Coop-Warn 'could not fetch from origin — using the releases already on this machine' "git: $line"
    return $false
  } finally {
    if ($null -eq $oldPrompt) { Remove-Item Env:\GIT_TERMINAL_PROMPT -ErrorAction SilentlyContinue }
    else { $env:GIT_TERMINAL_PROMPT = $oldPrompt }
  }
}

# Step 1 of `coop update`: move the coop-agent checkout. Default: fast-forward to
# Get-CoopRepoNextRelease, never backwards, never a tag checkout or reset. -Edge:
# head of main, via today's `git pull --ff-only` on a branch, or a guarded
# re-attach of a detached HEAD to main. Tracked-file changes skip the move; a hold
# is not fetched or moved. Warn-and-continue: never touches the update's failure
# count.
function Invoke-CoopRepoFollowRelease {
  param([bool]$Edge = $false)
  $ErrorActionPreference = 'Continue'
  $root = $script:CoopRoot
  $status = (& git -C $root status --porcelain --untracked-files=no 2>$null | Out-String)
  if ($status.Trim()) {
    Coop-Warn 'uncommitted changes to tracked files in coop-agent — skipping the coop-agent move (commit/stash first).'
    return
  }
  $before = Get-CoopRepoDescribe
  if (-not $before) { $before = 'checkout' }
  $branch = Get-CoopRepoBranch
  $oldPrompt = $env:GIT_TERMINAL_PROMPT
  $env:GIT_TERMINAL_PROMPT = '0'
  try {
    if ($Edge -and $branch) {
      # A branch with no upstream (e.g. a hold made from a tag) has nothing to pull.
      if (-not (Get-CoopRepoGitLine @('config', '--get', "branch.$branch.merge"))) { $null = Write-CoopRepoStranded; return }
      Coop-Info "git pull --ff-only (--edge: head of $branch)"
      & git -C $root pull --ff-only *> $null
      if ($LASTEXITCODE -eq 0) { Coop-Ok "coop-agent moved from $before to head of $branch ($(Get-CoopRepoDescribe))" }
      else { Coop-Warn 'git pull failed (continuing)' "see: git -C `"$root`" status" }
      return
    }
    if (-not (Test-CoopRepoFollowsReleases)) { $null = Write-CoopRepoStranded; return }
    $null = Invoke-CoopRepoFetchOrigin
    if ($Edge) {
      # Detached HEAD: re-attach to main only when that is forward-only and loses
      # nothing — HEAD and any existing local main must both be ancestors of
      # origin/main. Never a plain `git checkout main` (a stale local main would
      # move HEAD backwards and strand the machine if the pull then failed).
      & git -C $root rev-parse -q --verify refs/remotes/origin/main *> $null
      if ($LASTEXITCODE -ne 0) { $null = Write-CoopRepoStranded; return }
      & git -C $root merge-base --is-ancestor HEAD refs/remotes/origin/main *> $null
      if ($LASTEXITCODE -ne 0) {
        Coop-Warn "--edge: this detached coop-agent has commits that are not on origin/main — staying at $before" "see: git -C `"$root`" log --oneline origin/main..HEAD"
        return
      }
      & git -C $root rev-parse -q --verify refs/heads/main *> $null
      if ($LASTEXITCODE -eq 0) {
        & git -C $root merge-base --is-ancestor refs/heads/main refs/remotes/origin/main *> $null
        if ($LASTEXITCODE -ne 0) {
          Coop-Warn "--edge: local branch main has commits that are not on origin/main — staying at $before" "see: git -C `"$root`" log --oneline refs/remotes/origin/main..refs/heads/main"
          return
        }
      }
      & git -C $root checkout -q -B main --track refs/remotes/origin/main *> $null
      if ($LASTEXITCODE -eq 0) { Coop-Ok "coop-agent moved from $before to head of main ($(Get-CoopRepoDescribe))" }
      else { Coop-Warn 'could not switch coop-agent to main (continuing)' "see: git -C `"$root`" status" }
      return
    }
    $tag = Get-CoopRepoNextRelease
    if ($tag) {
      # merge --ff-only, never checkout: git itself refuses anything that is not a
      # fast-forward, or that would overwrite an untracked file.
      & git -C $root merge --ff-only --quiet "refs/tags/$tag" *> $null
      if ($LASTEXITCODE -eq 0) { Coop-Ok "coop-agent moved from $before to release $tag" }
      else { Coop-Warn "could not fast-forward coop-agent to $tag (continuing)" "see: git -C `"$root`" status" }
      return
    }
    if (-not (Write-CoopRepoStranded)) { Coop-Ok "coop-agent ${before}: no newer release to move to (--edge follows main)" }
  } finally {
    if ($null -eq $oldPrompt) { Remove-Item Env:\GIT_TERMINAL_PROMPT -ErrorAction SilentlyContinue }
    else { $env:GIT_TERMINAL_PROMPT = $oldPrompt }
  }
}

# The Pi agent's own semver, e.g. '0.80.2' (from `pi --version`). '' if unknown.
function Get-CoopPiVersion {
  if (-not (Test-Have 'pi')) { return '' }
  # npm's own `pi` link carries its package's version on disk: no node start.
  # Anything else named pi (a wrapper, a test stub) is still asked directly.
  $pkg = Get-CoopPiShimPackage
  if ($pkg) {
    try {
      $v = [string]((Get-Content -LiteralPath (Join-Path $pkg 'package.json') -Raw | ConvertFrom-Json).version)
      $m = [regex]::Match($v, '^\d+\.\d+\.\d+')
      if ($m.Success) { return $m.Value }
    } catch { }
  }
  $raw = (& pi --version 2>$null | Select-Object -First 1)
  $m = [regex]::Match([string]$raw, '\d+\.\d+\.\d+')
  if ($m.Success) { return $m.Value } else { return '' }
}

# The pi-coding-agent package directory behind the `pi` on PATH, when that `pi`
# is npm's own link into it (Windows shim in <prefix>, *nix link in <prefix>/bin,
# or node_modules/.bin); '' for anything else (a wrapper, a test stub).
function Get-CoopPiShimPackage {
  $c = Get-Command pi -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c -or -not $c.Source) { return '' }
  $src = [string]$c.Source
  $dir = Split-Path -Parent $src
  if (-not $dir) { return '' }
  $up = Split-Path -Parent $dir
  $cands = @((Join-Path $dir 'node_modules\@earendil-works\pi-coding-agent'))
  if ($up) {
    $cands += (Join-Path $up 'lib\node_modules\@earendil-works\pi-coding-agent')
    if ((Split-Path -Leaf $dir) -eq '.bin') { $cands += (Join-Path $up '@earendil-works\pi-coding-agent') }
  }
  foreach ($pkg in $cands) {
    if (-not (Test-Path -LiteralPath (Join-Path $pkg 'package.json') -PathType Leaf)) { continue }
    try {
      $item = Get-Item -LiteralPath $src -Force -ErrorAction Stop
      if ($item.LinkType -eq 'SymbolicLink') {
        $target = [string]($item.Target | Select-Object -First 1)
        if (-not $target) { continue }
        if (-not [System.IO.Path]::IsPathRooted($target)) { $target = Join-Path $dir $target }
        if (Test-CoopPathInside -Path ([System.IO.Path]::GetFullPath($target)) -Root ([System.IO.Path]::GetFullPath($pkg))) { return $pkg }
      } elseif ($item.Length -lt 65536) {
        $text = [System.IO.File]::ReadAllText($src)
        if ($text -match 'node_modules[\\/]@earendil-works[\\/]pi-coding-agent[\\/]') { return $pkg }
      }
    } catch { }
  }
  return ''
}

# Get-CoopPiVersion, asked once per coop process: the launch arguments depend
# on it, and Pi does not change under a launch (sync, which moves Pi, asks
# Get-CoopPiVersion afresh).
# The probe must not leak its exit code: launch-spec and --no-launch end on
# $LASTEXITCODE, and Select-Object -First 1 in Get-CoopPiVersion stops `pi`
# early, which Windows PowerShell 5.1 reports as -1.
# After a step that can move Pi (sync, the first-launch setup): ask again.
function Reset-CoopLaunchPiVersion { $script:CoopLaunchPiVersion = $null }

# The launch's standards refresh, started early so it runs beside the launch's
# other checks instead of after them: the same command, bounded by its own
# timeout, awaited where the launch always ran it (Wait-CoopStandardsRefresh).
# Returns the process, or $null when it could not start this way (no node.exe
# on PATH: a shim, or no Node), and the caller then runs it in place.
function Start-CoopStandardsRefresh {
  try {
    $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { return $null }
    $exe = [string]$node.Source
    if ($env:OS -eq 'Windows_NT' -and $exe -notlike '*.exe') { return $null }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $exe
    $psi.Arguments = '"' + (Join-Path $script:CoopRoot 'lib\standards-cli.mjs') + '" refresh'
    $psi.WorkingDirectory = (Get-Location).ProviderPath
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    # Read and drop both streams, so a full pipe can never hold the refresh.
    $p.BeginOutputReadLine()
    $p.BeginErrorReadLine()
    return $p
  } catch { return $null }
}
# Waits for the refresh Start-CoopStandardsRefresh started (it ends itself: a
# 12 second network timeout; 60 seconds here is only a last resort).
function Wait-CoopStandardsRefresh {
  param($Process)
  if (-not $Process) { return }
  try {
    if (-not $Process.WaitForExit(60000)) { try { $Process.Kill() } catch { } }
  } catch { }
  try { $Process.Dispose() } catch { }
}

function Get-CoopLaunchPiVersion {
  if ($null -eq $script:CoopLaunchPiVersion) {
    $rcBefore = $global:LASTEXITCODE
    $script:CoopLaunchPiVersion = Get-CoopPiVersion
    $global:LASTEXITCODE = $rcBefore
  }
  return $script:CoopLaunchPiVersion
}

# --- Fleet convergence (install / update share these; master plan S2, #222) ----
# One probe and one install branch per component. Each Invoke-Coop*Converge
# returns the Coop-Unit result contract, @{ ok = <bool>; msg = <string> }, and
# takes every input as an argument, so the same function runs inside a Coop-Unit
# job (a fresh runspace that dot-sources this library; see $script:CoopConvergeUnit)
# and in-process from `coop doctor --fix`.
function Coop-UnitResult([bool]$Ok, [string]$Message) { return [pscustomobject]@{ ok = $Ok; msg = $Message } }

# The Coop-Unit body every convergence unit uses: dot-source lib/common.ps1 in the
# job's runspace, then call one convergence function with splatted parameters.
#   Coop-Unit <label> $script:CoopConvergeUnit @($script:CoopCommonPath, 'Invoke-CoopPiConverge', @{ Package = ...; Pin = ...; Edge = $false; Force = $false })
$script:CoopCommonPath = Join-Path $script:CoopRoot 'lib\common.ps1'
$script:CoopConvergeUnit = {
  param([string]$Common, [string]$Function, [hashtable]$Params)
  . $Common
  return (& $Function @Params)
}

# Windows in-place Pi updates (`npm install -g` over an installed agent) replace the
# global package via an atomic rename. If a coop/pi session has those files open,
# the rename fails and leaves a half-written tree plus a leftover
# `.pi-coding-agent-*` staging dir (see the pi-ai/pi-tui skew issue). So install
# and update both clean stale staging dirs and refuse the in-place Pi convergence
# while a session is open.
function Get-CoopNpmGlobalRoots {
  $roots = @()
  # The window package's bundled prefix holds its Pi (D1d): no npm call needed.
  $bundledRoot = Get-CoopBundledNpmRoot
  if ($bundledRoot) { $roots += $bundledRoot }
  try { $r = (& npm root -g 2>$null | Select-Object -First 1); if ($r) { $roots += $r.Trim() } } catch { }
  if ($env:APPDATA) { $roots += (Join-Path $env:APPDATA 'npm\node_modules') }
  return @($roots | Where-Object { $_ } | Select-Object -Unique)
}

function Remove-CoopPiStagingDirs {
  foreach ($root in (Get-CoopNpmGlobalRoots)) {
    $ew = Join-Path $root '@earendil-works'
    if (Test-Path -LiteralPath $ew) {
      Get-ChildItem -LiteralPath $ew -Directory -Filter '.pi-coding-agent-*' -Force -ErrorAction SilentlyContinue | ForEach-Object {
        $name = $_.Name
        Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path -LiteralPath $_.FullName)) { Coop-Info "removed leftover npm staging dir: $name" }
      }
    }
  }
}

# Path text for a substring match: lowercase, `\` separators, no trailing
# separator. Win32_Process.CommandLine carries paths as the launcher wrote them
# (npm's .cmd shims use backslashes; `npm root -g` may not).
function ConvertTo-CoopPathKey([string]$Path) {
  return ([string]$Path).Trim().Replace('/', '\').TrimEnd('\').ToLowerInvariant()
}

# True when one node.exe command line is a Pi session run from THIS install's npm
# tree (#234): it names pi-coding-agent under one of $Roots, the npm global roots
# this install converges (Get-CoopNpmGlobalRoots). A session launched from
# another install has another root (a daily C: install while a sandbox installs
# into a redirected E: profile) and is no reason to skip the convergence here.
# With no root known (npm did not answer) every pi-coding-agent session counts,
# as before.
function Test-CoopPiCommandLineOwned([string]$CommandLine, [string[]]$Roots) {
  if (-not $CommandLine -or $CommandLine -notmatch 'pi-coding-agent') { return $false }
  $known = @($Roots | Where-Object { $_ })
  if ($known.Count -eq 0) { return $true }
  $cmd = ConvertTo-CoopPathKey $CommandLine
  foreach ($r in $known) {
    $key = ConvertTo-CoopPathKey $r
    if ($key -and $cmd.Contains($key + '\')) { return $true }
  }
  return $false
}

# A coop/pi session of THIS install is open: a node.exe (not this process) whose
# command line Test-CoopPiCommandLineOwned accepts. $Rows / $Roots let a fixture
# pass fake process rows (ProcessId, CommandLine) and roots; by default the rows
# come from Win32_Process and the roots from Get-CoopNpmGlobalRoots.
function Test-CoopPiRunning([object[]]$Rows = $null, [string[]]$Roots = $null) {
  if ($null -eq $Roots) { $Roots = @(Get-CoopNpmGlobalRoots) }
  try {
    if ($null -eq $Rows) { $Rows = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue) }
    foreach ($p in $Rows) {
      if ($null -eq $p) { continue }
      if ($p.ProcessId -eq $PID) { continue }
      if (Test-CoopPiCommandLineOwned ([string]$p.CommandLine) $Roots) { return $true }
    }
  } catch { }
  return $false
}

# The busy guard install and update share: clear leftover staging dirs, then say
# whether Pi may be converged in place. $false (with the warning printed) when a
# coop/pi session of this install has the agent files open (sessions from another
# install's npm tree do not count, #234); the caller skips the Pi unit and counts
# a failure. $Command names the lifecycle command to re-run.
function Test-CoopPiConvergeAllowed([string]$Command = 'coop update') {
  if (-not (Test-Have 'pi')) { return $true }
  Remove-CoopPiStagingDirs
  if (-not (Test-CoopPiRunning)) { return $true }
  Coop-Warn 'a coop/pi session appears to be running — skipping the in-place Pi convergence (Windows locks open files, which can corrupt the agent install and leave a `.pi-coding-agent-*` staging dir).'
  Coop-Say  "      Close all coop/pi windows, then re-run: $Command"
  return $false
}

# --- Pi's own dependency tree (config\pi-lock.json; master plan row U3) --------
# `npm install -g <package>@<pin>` pins Pi alone: Pi stopped shipping its
# npm-shrinkwrap.json in 1.0.1, so npm resolves Pi's dependencies on the day of
# the install (pi-codemode 1.2.0 broke every fresh Pi 1.1.0 install on 2026-10-12
# that way). lib\pilock.js installs the lock's tree beside Pi with `npm ci` and
# moves it into Pi's node_modules, so every machine on a release runs the same
# tree. The installed Pi package: the first npm global root (bundled prefix first)
# that holds @earendil-works\pi-coding-agent\package.json; '' when none does.
function Get-CoopPiPackageDir {
  foreach ($root in (Get-CoopNpmGlobalRoots)) {
    $dir = Join-Path $root '@earendil-works\pi-coding-agent'
    if (Test-Path -LiteralPath (Join-Path $dir 'package.json') -PathType Leaf) { return $dir }
  }
  return ''
}

function Get-CoopPiLockPath { return (Join-Path $script:CoopRoot 'config\pi-lock.json') }

# True when the shipped Pi lock applies to the installed Pi (lock present, Pi at
# the manifest's pin) but its tree does not carry it yet: no marker under Pi's
# node_modules, or one written from another lock.
function Test-CoopPiLockPending([string]$PiDir, [string]$PiVersion) {
  $lock = Get-CoopPiLockPath
  if (-not $PiDir -or -not (Test-Path -LiteralPath $lock -PathType Leaf)) { return $false }
  $want = Coop-ManifestGet -Key 'pi.version'
  if (-not $want -or $PiVersion -ne $want) { return $false }
  $marker = Join-Path (Join-Path $PiDir 'node_modules') '.coop-pi-lock.json'
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return $true }
  try { $applied = [string]((Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).lock_sha256) } catch { return $true }
  return ($applied.ToUpperInvariant() -ne (Get-CoopFileSha256 $lock))
}

# `node lib\pilock.js apply <pi-dir>`: Coop-UnitResult. Native stderr is the
# only signal under Windows PowerShell 5.1 (see Install-CoopExtensionsLock).
function Invoke-CoopPiLockApply([string]$PiDir) {
  if (-not (Test-Have 'node')) { return (Coop-UnitResult $false 'cannot pin pi dependencies (node missing)') }
  $previousEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $out = @(& node (Join-Path $script:CoopRoot 'lib\pilock.js') apply $PiDir (Get-CoopPiLockPath) 2>&1 | ForEach-Object { $_.ToString() })
    $rc = $LASTEXITCODE
  } catch { $rc = 1; $out = @("$_") } finally { $ErrorActionPreference = $previousEap }
  if ($rc -eq 0) { return (Coop-UnitResult $true 'dependency tree from config/pi-lock.json') }
  $detail = ((@($out | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^npm (warn|notice)' }) | Select-Object -Last 2) -join ' | ')
  return (Coop-UnitResult $false ("pi dependency tree not pinned{0} — try: coop update" -f $(if ($detail) { ": $detail" } else { '' })))
}

# After Pi is at the pin: apply the shipped lock when it is pending. Folds the
# lock's result into the unit's message; a failed apply fails the unit (Pi still
# runs on the tree npm resolved, as before the lock existed).
function Complete-CoopPiConverge([bool]$Ok, [string]$Message, [string]$Pin) {
  if (-not $Ok) { return (Coop-UnitResult $false $Message) }
  $piDir = Get-CoopPiPackageDir
  if (-not (Test-CoopPiLockPending $piDir $Pin)) { return (Coop-UnitResult $true $Message) }
  $lockResult = Invoke-CoopPiLockApply $piDir
  return (Coop-UnitResult $lockResult.ok "$Message; $($lockResult.msg)")
}

# Pi: probe `pi --version`; skip at the pin; else `npm install -g <spec>`; then
# the dependency lock (above) when Pi is at the pin.
# -Edge converges an existing install to the unpinned package (upstream latest)
# and leaves its dependencies as npm resolved them; -Force reinstalls the spec
# even at the pin.
function Invoke-CoopPiConverge {
  param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false)
  $spec = if (-not $Edge -and $Pin) { "${Package}@${Pin}" } else { $Package }
  $cur = Get-CoopPiVersion
  $hasNpm = Test-Have 'npm'
  if ($cur -and -not $Force) {
    if ($Edge) {
      # Edge means upstream/latest for EXISTING installs too.
      if (-not $hasNpm) { return (Coop-UnitResult $false 'cannot update pi (npm missing) — install Node.js, then re-run: coop install') }
      & npm install -g $Package *> $null
      if ($LASTEXITCODE -eq 0) { return (Coop-UnitResult $true "pi updated to latest ($(Get-CoopPiVersion))") }
      return (Coop-UnitResult $false "failed to update pi to latest (npm install -g $Package)")
    }
    if (-not $Pin) { return (Coop-UnitResult $true "pi present ($cur) — no manifest pin") }
    if ($cur -eq $Pin) { return (Complete-CoopPiConverge $true "pi $cur matches manifest" $Pin) }
    if (-not $hasNpm) { return (Coop-UnitResult $false 'cannot converge pi (npm missing) — install Node.js, then re-run: coop install') }
    & npm install -g $spec *> $null
    if ($LASTEXITCODE -eq 0) { return (Complete-CoopPiConverge $true "pi converged $cur -> $Pin" $Pin) }
    return (Coop-UnitResult $false "failed to converge pi to $spec — try: npm install -g $spec")
  }
  if (-not $hasNpm) { return (Coop-UnitResult $false 'cannot install pi (npm missing) — install Node.js, then re-run: coop install') }
  & npm install -g $spec *> $null
  if ($LASTEXITCODE -eq 0) { return (Complete-CoopPiConverge $true "pi installed ($spec)" $Pin) }
  return (Coop-UnitResult $false "npm install of pi failed — try: npm install -g $spec")
}

# --- pipx runner and probe (one copy; the install units used to carry three) --
# The pipx to run: COOP_PIPX_BIN when set (tests pin one), else `pipx` on PATH,
# else `python -m pipx` for a pipx that `pip install --user pipx` put in a Scripts
# dir not on PATH yet (the Windows Store alias is skipped). @() when none answers.
# `<python> -m pipx --version` writes "No module named pipx" to stderr where pipx
# is absent; under Windows PowerShell 5.1 with $ErrorActionPreference = 'Stop'
# that stderr line is a terminating NativeCommandError even through *> $null, so
# the caller (coop version, doctor, a test fixture) died instead of reading "no".
# Probe with the preference relaxed and every byte of output discarded.
function Test-CoopPythonModulePipx([string]$Python) {
  if (-not $Python) { return $false }
  $eap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $null = & $Python -m pipx --version 2>&1
    return ($LASTEXITCODE -eq 0)
  } catch { return $false } finally { $ErrorActionPreference = $eap }
}

function Get-CoopPipxInvocation {
  if ($env:COOP_PIPX_BIN) {
    if (Get-Command $env:COOP_PIPX_BIN -ErrorAction SilentlyContinue) { return @([string]$env:COOP_PIPX_BIN) }
    return @()
  }
  if (Get-Command pipx -ErrorAction SilentlyContinue) { return @('pipx') }
  foreach ($name in @('python3', 'python')) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $c -or ($c.Source -and $c.Source -match '\\WindowsApps\\')) { continue }
    if (Test-CoopPythonModulePipx $c.Source) { return @($c.Source, '-m', 'pipx') }
  }
  return @()
}
function Test-CoopPipxAvailable { return ((@(Get-CoopPipxInvocation)).Count -gt 0) }
# The install's pipx unit (Coop-Unit body, runs in a job): a pipx that answers
# (on PATH, COOP_PIPX_BIN, or `python -m pipx`, the same probe every other pipx
# step uses) is present; else `pip install --user pipx` with the generic Python
# and `pipx ensurepath` for the next shell. The verdict is whether pipx answers
# afterwards, not the exit codes alone: a pipx that `pip install --user` put in
# a Scripts dir off PATH is fine (Add-CoopUserPaths and `python -m pipx` reach
# it). Before this, the unit saw only `pipx` on PATH, so such a pipx was
# "missing" and re-installed on every install run.
function Invoke-CoopPipxBootstrap {
  $ErrorActionPreference = 'Continue'
  if (Test-CoopPipxAvailable) { return (Coop-UnitResult $true 'pipx present') }
  $py = Get-CoopPython
  if (-not $py) { return (Coop-UnitResult $false 'skipping pipx (python missing)') }
  & $py -m pip install --user pipx *> $null
  if ($LASTEXITCODE -ne 0) { return (Coop-UnitResult $false "could not install pipx automatically (`"$py`" -m pip install --user pipx failed) — see https://pipx.pypa.io") }
  & $py -m pipx ensurepath *> $null
  $pathNote = if ($LASTEXITCODE -eq 0) { 'open a new shell for PATH changes' } else { 'pipx ensurepath failed: add the pipx bin dir to PATH yourself' }
  if (Test-CoopPipxAvailable) { return (Coop-UnitResult $true "pipx installed ($pathNote)") }
  return (Coop-UnitResult $false "pipx was installed but does not answer (`"$py`" -m pipx --version) — see https://pipx.pypa.io")
}
# Run pipx quietly; the exit code (1 when no pipx answers). A failure's reason
# (pipx's or pip's ERROR line, else the first line that explains a failure, else
# the last line) is kept in
# $script:CoopPipxLastFailure for the unit's message: "could not install X" alone
# sent the dev VM (2026-10-20) looking for the cause by hand. pipx's last line is
# often not the reason: its refusal to install over an older environment ends
# with the informational "Installing to existing venv '<tool>'", which is all
# the tools follow showed (the dev VM, 2026-12). The whole output
# of a failed call stays in $script:CoopPipxLastOutput ('' after a call that
# worked) for the one caller that has to tell one refusal from another
# (Test-CoopPipxRefusedForce).
$script:CoopPipxLastFailure = ''
$script:CoopPipxLastOutput = ''
function Coop-PipxFailureTail([string]$Out) {
  $reason = Coop-PipErrorTail $Out
  if (-not $reason) {
    $last = ''
    foreach ($line in ($Out -split "`r?`n")) {
      $text = $line.Trim()
      if (-not $text) { continue }
      $last = $text
      # Not the two trailer lines Windows PowerShell 5.1 adds when it wraps a
      # native command's first stderr line in an error record ("+ CategoryInfo",
      # "+ FullyQualifiedErrorId : NativeCommandError"): they say "Error" about
      # every such line, whatever pipx wrote.
      if (-not $reason -and $text -notmatch '^\+ (CategoryInfo|FullyQualifiedErrorId)\b' -and $text -match '(?i)error|failed|cannot|could not|no matching|requires|refus|this record|not found|denied') { $reason = $text }
    }
    if (-not $reason) { $reason = $last }
    if ($reason.Length -gt 160) { $reason = $reason.Substring(0, 157) + '...' }
  }
  return $reason
}
function Invoke-CoopPipx([string[]]$PipxArgs) {
  $inv = @(Get-CoopPipxInvocation)
  if ($inv.Count -eq 0) { $script:CoopPipxLastFailure = 'no pipx answers'; $script:CoopPipxLastOutput = ''; return 1 }
  $exe = $inv[0]
  $rest = @($inv | Select-Object -Skip 1) + @($PipxArgs)
  $wheelEnv = Use-CoopBundledWheels $PipxArgs
  $out = ''
  try { $out = [string](& $exe @rest 2>&1 | Out-String); $rc = $LASTEXITCODE }
  finally { Restore-CoopBundledWheels $wheelEnv }
  $script:CoopPipxLastFailure = if ($rc -ne 0) { Coop-PipxFailureTail $out } else { '' }
  $script:CoopPipxLastOutput = if ($rc -ne 0) { $out } else { '' }
  return $rc
}
# Did the last Invoke-CoopPipx fail because pipx will not install over the
# environment that is there? pipx 1.19 refuses `install --force` over an
# environment an older pipx made: its record (pipx_metadata.json) has no
# preinstall history ("<tool>: this record has no preinstall history. Set
# preinstall_packages ..."), exit 1, nothing changed. The window package's 0.47.0
# brought that pipx, and every tool an earlier coop had installed stayed behind
# (the dev VM, 2026-12). The whole output is read, not the one line kept for the
# message: pipx wraps its text, so the word can sit on any line.
function Test-CoopPipxRefusedForce {
  return ([string]$script:CoopPipxLastOutput -match '(?i)preinstall')
}
# ": <reason>" for a unit message after a failed Invoke-CoopPipx, '' when none.
function Get-CoopPipxFailureSuffix {
  if ($script:CoopPipxLastFailure) { return ": $($script:CoopPipxLastFailure)" } else { return '' }
}
# pipx's stdout as one string ('' when no pipx answers).
function Get-CoopPipxOutput([string[]]$PipxArgs) {
  $inv = @(Get-CoopPipxInvocation)
  if ($inv.Count -eq 0) { return '' }
  $exe = $inv[0]
  $rest = @($inv | Select-Object -Skip 1) + @($PipxArgs)
  return [string](& $exe @rest 2>$null | Out-String)
}
# Installed version of a pipx tool per `pipx list` ('' when absent). The
# convergence probe; doctor's inventory rows keep reading in-venv metadata.
# $ListText lets a caller probe several tools from one `pipx list`.
function Get-CoopPipxToolVersion([string]$Package, [string]$ListText = '') {
  if (-not $ListText) { $ListText = Get-CoopPipxOutput @('list') }
  if (-not $ListText) { return '' }
  $m = [regex]::Match([string]$ListText, ('(?i)package ' + [regex]::Escape($Package) + ' (\d+\.\d+\.\d+)'))
  if ($m.Success) { return $m.Groups[1].Value } else { return '' }
}

# --- Python tools that are not on PyPI (manifest python_tool_sources, SQ12) ---
# coop-sql-source-control is a GitHub release, not a PyPI package: the window
# package carries its wheel (desktop/scripts/build-installer.mjs fetches it and
# checks its SHA-256), so a packaged install reads it offline like every other
# tool. A terminal install from a checkout has no wheel folder: coop fetches the
# release asset itself (anonymously from the public download URL, or through the
# API with the token named by token_env when that variable is set, for a private
# repository), checks the hash, and installs that file; when it cannot, it skips
# the tool and says so (coop works as before; sql_source reports "not installed").
function Get-CoopPythonToolSource([string]$Package) {
  $repo = Coop-ManifestGet -Key "python_tool_sources.$Package.github_release"
  if (-not $repo) { return $null }
  return [pscustomobject]@{
    Package  = $Package
    Repo     = [string]$repo
    Tag      = [string](Coop-ManifestGet -Key "python_tool_sources.$Package.tag")
    Asset    = [string](Coop-ManifestGet -Key "python_tool_sources.$Package.asset")
    Sha256   = ([string](Coop-ManifestGet -Key "python_tool_sources.$Package.sha256")).ToLowerInvariant()
    TokenEnv = [string](Coop-ManifestGet -Key "python_tool_sources.$Package.token_env")
  }
}
# Is a wheel of $Package at exactly $Pin in the package's wheel folder? (PEP 427: `-`/`.` read as `_`.)
function Test-CoopBundledWheel([string]$Package, [string]$Pin) {
  $wheels = [string]$env:COOP_BUNDLED_WHEELS
  if (-not $wheels -or -not $Pin -or -not (Test-Path -LiteralPath $wheels -PathType Container)) { return $false }
  $normal = ($Package.ToLowerInvariant() -replace '[-_.]+', '_')
  foreach ($f in @(Get-ChildItem -LiteralPath $wheels -Filter '*.whl' -File -ErrorAction SilentlyContinue)) {
    $parts = $f.Name -split '-'
    if ($parts.Count -ge 5 -and (($parts[0].ToLowerInvariant() -replace '[-_.]+', '_') -eq $normal) -and $parts[1] -eq $Pin) { return $true }
  }
  return $false
}
# The release wheel of a sourced tool as a local file: the bundled folder's copy
# ('bundled'), else a hash-checked download into <profile>\wheels (the path),
# else '' (no network, a private release without the token, a wrong hash:
# nothing is installed).
function Get-CoopSourcedWheel($Source, [string]$Pin) {
  if (Test-CoopBundledWheel $Source.Package $Pin) { return 'bundled' }
  if (-not $Source.Asset -or $Source.Sha256.Length -ne 64) { return '' }
  $dir = Join-Path (Get-CoopProfileDir) 'wheels'
  $file = Join-Path $dir $Source.Asset
  if ((Test-Path -LiteralPath $file -PathType Leaf) -and ((Get-CoopFileSha256 $file).ToLowerInvariant() -eq $Source.Sha256)) { return $file }
  $token = ''
  if ($Source.TokenEnv) { $token = [string][Environment]::GetEnvironmentVariable($Source.TokenEnv) }
  $headers = @{ 'X-GitHub-Api-Version' = '2022-11-28'; 'User-Agent' = 'coop-agent' }
  try {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $tmp = "$file.part"
    if ($token) {
      $headers['Authorization'] = "Bearer $token"
      $release = Invoke-RestMethod -Uri ("https://api.github.com/repos/{0}/releases/tags/{1}" -f $Source.Repo, [uri]::EscapeDataString($Source.Tag)) -Headers ($headers + @{ Accept = 'application/vnd.github+json' }) -ErrorAction Stop
      $asset = @($release.assets | Where-Object { $_.name -eq $Source.Asset }) | Select-Object -First 1
      if (-not $asset -or -not $asset.url) { Coop-Warn "the $($Source.Repo) release $($Source.Tag) has no asset $($Source.Asset)"; return '' }
      Invoke-WebRequest -Uri $asset.url -Headers ($headers + @{ Accept = 'application/octet-stream' }) -OutFile $tmp -UseBasicParsing -ErrorAction Stop
    } else {
      $url = "https://github.com/{0}/releases/download/{1}/{2}" -f $Source.Repo, [uri]::EscapeDataString($Source.Tag), [uri]::EscapeDataString($Source.Asset)
      Invoke-WebRequest -Uri $url -Headers $headers -OutFile $tmp -UseBasicParsing -ErrorAction Stop
    }
  } catch {
    $hint = if ($token) { $_.Exception.Message } else { "$($_.Exception.Message) (a private repository needs a token in $($Source.TokenEnv))" }
    Coop-Warn "could not fetch $($Source.Asset) from the $($Source.Repo) release $($Source.Tag)" $hint
    return ''
  }
  $sum = (Get-CoopFileSha256 $tmp).ToLowerInvariant()
  if ($sum -ne $Source.Sha256) {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Coop-Warn "$($Source.Asset): SHA-256 $sum does not match the manifest's $($Source.Sha256); not installed"
    return ''
  }
  Move-Item -LiteralPath $tmp -Destination $file -Force
  return $file
}

# pipx tool: probe `pipx list`; skip at the pin; drifted (or a matching package
# that must be rebuilt on pipx's standalone Python, $FetchPython set) ->
# `pipx install --force <spec>`; missing -> `pipx install <spec>`; -Force ->
# `pipx install --force <spec>`; -Edge on an existing tool -> `pipx upgrade`, or a
# forced unpinned reinstall when the tool runs on an explicit interpreter
# ($Python, the Fabric CLI), so an unsupported venv is repaired. A tool whose
# environment was built on another interpreter than coop's (#430) is removed and
# installed again on coop's Python before any of that (version alone proves
# nothing). When pipx refuses the `install --force` over an environment an older
# pipx made (Test-CoopPipxRefusedForce), the tool is removed and installed fresh
# instead, its replacement proven first (Invoke-PipxFreshInstall below); every
# other failed install leaves the tool as it is and reports pipx's reason (the
# two --edge messages name none).
# Postcondition: outside --edge the installed version must equal the
# pin afterwards, so an old launcher left on PATH never reads as a converged tool.
# Libraries a tool needs inside its own pipx environment beyond what it declares:
# coop-data-doc reads a live dev database (`snapshot`, /setup-docs) with pyodbc,
# an optional extra of the package; the pin is python_tools.pyodbc, the one the
# Fabric CLI environment carries, so the coop window package's wheel serves both.
$script:CoopToolLibraries = @{ 'coop-data-doc' = @('pyodbc') }
# The libraries a tool's environment carries beyond the tool: its own
# (CoopToolLibraries) and, for the Fabric CLI, the Fabric Python runtime
# (fabric-cicd, pyodbc; Sync-CoopFabricPythonPackages converges those).
function Get-CoopToolLibraryNames([string]$Package) {
  $libs = @($script:CoopToolLibraries[$Package] | Where-Object { $_ })
  if ($Package -eq $script:CoopFabricCliPackage) { $libs += @($script:CoopFabricRuntimeLibraries) }
  return @($libs)
}
# The libraries of a tool's environment that are not at their manifest pin: not
# there, or another version (one metadata read each; a library without a pin is
# not judged). Rows @{ Name; Pin; Installed }, in the order of the names. The
# judgement Sync-CoopToolLibraries and Sync-CoopFabricPythonPackages act on, and
# the one the tools follow makes before it leaves a running tool as it is.
function Get-CoopDriftedToolLibraries([string]$Package) {
  $out = @()
  foreach ($lib in (Get-CoopToolLibraryNames $Package)) {
    $pin = Coop-ManifestGet -Key "python_tools.$lib"
    if (-not $pin) { continue }
    $installed = [string](Get-CoopVenvDistVersion $Package $lib)
    if ($installed -ne $pin) { $out += [pscustomobject]@{ Name = [string]$lib; Pin = [string]$pin; Installed = $installed } }
  }
  return @($out)
}
# The drift rows as one phrase for a message: '' when none, else
# " (<lib> <installed or 'not installed'>, pin <pin>; ...)".
function Format-CoopDriftedToolLibraries($Rows) {
  $parts = @()
  foreach ($r in @($Rows)) { if ($null -ne $r) { $parts += "$($r.Name) $(if ($r.Installed) { $r.Installed } else { 'not installed' }), pin $($r.Pin)" } }
  if ($parts.Count -eq 0) { return '' }
  return " ($($parts -join '; '))"
}
# Converge them after the tool itself: a library already at its pin costs one
# metadata read and no pipx inject. '' when all are in place, else what failed.
function Sync-CoopToolLibraries([string]$Package) {
  foreach ($lib in @($script:CoopToolLibraries[$Package])) {
    if (-not $lib) { continue }
    $pin = Coop-ManifestGet -Key "python_tools.$lib"
    if (-not $pin) { continue }
    if ((Get-CoopVenvDistVersion $Package $lib) -eq $pin) { continue }
    if ((Invoke-CoopPipx @('inject', $Package, "$lib==$pin", '--force')) -ne 0) { return "$lib $pin could not be added to its environment$(Get-CoopPipxFailureSuffix)" }
  }
  return ''
}
function Invoke-CoopPipxConverge {
  param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false, [string]$Python = '', [string]$FetchPython = '')
  $r = Invoke-CoopPipxConvergeTool -Package $Package -Pin $Pin -Edge $Edge -Force $Force -Python $Python -FetchPython $FetchPython
  if (-not $r.ok -or -not $script:CoopToolLibraries.ContainsKey($Package) -or -not (Get-CoopPipxToolVersion $Package)) { return $r }
  # The tool is usable without its library (only the live read needs it), so a
  # failed inject is said on the unit's line and does not fail the unit.
  $missing = Sync-CoopToolLibraries $Package
  if ($missing) { return (Coop-UnitResult $true "$($r.msg); $missing (docs from a live dev database wait for it; coop update tries again)") }
  return $r
}
function Invoke-CoopPipxConvergeTool {
  param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false, [string]$Python = '', [string]$FetchPython = '')
  if (-not (Test-CoopPipxAvailable)) { return (Coop-UnitResult $false "skipping $Package (pipx missing)") }
  $source = Get-CoopPythonToolSource $Package
  if ($source) { $Edge = $false }   # not on PyPI: the pinned release is the only version
  $spec = if (-not $Edge -and $Pin) { "${Package}==${Pin}" } else { $Package }
  $installed = Get-CoopPipxToolVersion $Package
  # The interpreter this tool belongs on (#430): the explicit one ($Python, the
  # Fabric CLI), else coop's pipx default; none when pipx fetches a standalone
  # runtime ($FetchPython names a version, not a path). An environment built on
  # another interpreter is wrong whatever its version says.
  $expectedPython = ''
  if (-not $FetchPython) { $expectedPython = if ($Python) { $Python } else { Get-CoopPipxDefaultPython } }
  $venvInfo = if ($installed -and $expectedPython) { Get-CoopVenvInterpreter $Package } else { $null }
  $wrongPython = [bool]($venvInfo -and -not (Test-CoopVenvOnPython $venvInfo $expectedPython))
  if ($source -and $Pin) {
    $present = $installed
    if ($present -eq $Pin -and -not $Force -and -not $FetchPython -and -not $wrongPython) { return (Coop-UnitResult $true "$Package $present matches manifest") }
    $wheel = Get-CoopSourcedWheel $source $Pin
    if (-not $wheel) {
      if ($present) { return (Coop-UnitResult $true "$Package $present present; its release wheel is not at hand, so it stays (the coop window package carries $Pin)") }
      return (Coop-UnitResult $true "$Package skipped: its release wheel could not be fetched; the coop window package carries it")
    }
    if ($wheel -ne 'bundled') { $spec = $wheel }   # pip installs the file; its dependencies come from the index
  }
  function New-PipxInstallArgs([bool]$WithForce) {
    $a = @('install')
    if ($WithForce) { $a += '--force' }
    if ($FetchPython) { $a += $FetchPython }
    if ($Python) { $a += @('--python', $Python) }
    $a += $spec
    return $a
  }
  # The way round pipx's refusal (Test-CoopPipxRefusedForce): a plain install
  # into no environment works where `install --force` over the old one does
  # not. The same safe order as the wrong-Python move below (#441), its steps
  # repeated here because that branch's calls and messages name coop's Python:
  # a probe install under a suffix (its own environment, nothing of the real one
  # touched) proves the spec can be had right now, the probe goes, then the tool
  # is removed and installed fresh. When that last install fails the version
  # the tool had is installed again, and the message says whether the tool
  # still runs. '' when the tool is installed, else what to add to the unit's
  # failure message.
  function Invoke-PipxFreshInstall {
    $fresh = @(New-PipxInstallArgs $false)
    $probe = "${Package}_coopnext"
    $null = Invoke-CoopPipx @('uninstall', $probe)   # a probe a cut-short run left behind; absent is fine
    $probeRc = Invoke-CoopPipx (@('install', '--suffix', '_coopnext') + @($fresh | Select-Object -Skip 1))
    $suffix = Get-CoopPipxFailureSuffix
    $null = Invoke-CoopPipx @('uninstall', $probe)
    if ($probeRc -ne 0) { return "a fresh install could not be prepared either, so $Package stays as it is$suffix" }
    if ((Invoke-CoopPipx @('uninstall', $Package)) -ne 0) { return "$Package could not be removed to install it fresh$(Get-CoopPipxFailureSuffix)" }
    if ((Invoke-CoopPipx $fresh) -eq 0) { return '' }
    # The probe passed moments ago, so this is rare; put back the version the
    # tool had rather than leave none.
    $suffix = Get-CoopPipxFailureSuffix
    $restored = $false
    if ($installed) {
      $back = @($fresh)
      $back[$back.Count - 1] = "${Package}==${installed}"
      $restored = ((Invoke-CoopPipx $back) -eq 0)
    }
    $tail = if ($restored) { "; $Package $installed was installed again, so it still runs (coop update tries again)" } else { "; $Package is not installed now (coop update installs it again)" }
    return "the fresh install failed$suffix$tail"
  }
  $outcome = ''
  if ($wrongPython) {
    # `pipx install --force` keeps the environment's interpreter (the dev VM,
    # 2026-10-23), so the environment goes first, then a fresh install on the
    # right one. --edge takes the unpinned package, as its plain path does.
    # The working tool is not removed until its replacement is proven (#441): a
    # probe install under a suffix (its own environment, `<package>_coopnext`,
    # nothing of the real one touched) shows the package and its dependencies
    # can be had on coop's Python right now; when that fails (offline, an index
    # outage, a dependency the interpreter cannot take) the tool stays as it
    # is, usable, and the unit reports the failure. The probe costs one extra
    # install, once per migrated tool.
    $was = $venvInfo.Label
    $probe = "${Package}_coopnext"
    $null = Invoke-CoopPipx @('uninstall', $probe)   # a probe a cut-short run left behind; absent is fine
    if ((Invoke-CoopPipx @('install', '--suffix', '_coopnext', '--python', $expectedPython, $spec)) -ne 0) {
      $null = Invoke-CoopPipx @('uninstall', $probe)
      return (Coop-UnitResult $false "could not prepare $Package ($spec) on coop's Python $expectedPython, so the installation on $was stays as it is$(Get-CoopPipxFailureSuffix)")
    }
    $null = Invoke-CoopPipx @('uninstall', $probe)
    if ((Invoke-CoopPipx @('uninstall', $Package)) -ne 0) { return (Coop-UnitResult $false "could not remove $Package (on $was) to reinstall it on coop's Python $expectedPython$(Get-CoopPipxFailureSuffix)") }
    if ((Invoke-CoopPipx @('install', '--python', $expectedPython, $spec)) -ne 0) {
      # The probe passed moments ago, so this is rare; put the tool back where
      # it was rather than leave none (the old interpreter is still there).
      $suffix = Get-CoopPipxFailureSuffix
      $restored = $false
      if ($venvInfo.Executable -and (Test-Path -LiteralPath $venvInfo.Executable -PathType Leaf)) {
        $restored = ((Invoke-CoopPipx @('install', '--python', $venvInfo.Executable, $spec)) -eq 0)
      }
      $tail = if ($restored) { "; it was installed again on $was, so it still runs (coop update tries the move again)" } else { "; $Package is not installed now (coop update installs it again)" }
      return (Coop-UnitResult $false "failed to reinstall $Package ($spec) on coop's Python $expectedPython$suffix$tail")
    }
    # Name the version now installed, not the one the move replaced (the dev
    # VM, 2026-10-29: a pin bump read "1.0.12 reinstalled" over 1.0.13).
    $now = Get-CoopPipxToolVersion $Package
    $outcome = "$Package $(if ($now) { $now } elseif ($installed) { $installed } else { $spec }) reinstalled on coop's Python $expectedPython (it was on $was)"
  } elseif ($Force) {
    if ((Invoke-CoopPipx (New-PipxInstallArgs $true)) -ne 0) {
      $failed = "failed to reinstall $Package ($spec)$(Get-CoopPipxFailureSuffix)"
      if (-not (Test-CoopPipxRefusedForce)) { return (Coop-UnitResult $false $failed) }
      $why = Invoke-PipxFreshInstall
      if ($why) { return (Coop-UnitResult $false "$failed; $why") }
    }
    $outcome = "$Package reinstalled ($spec)"
  } elseif ($installed) {
    if ($Edge) {
      # Edge means upstream/latest for EXISTING installs too.
      if ($Python) {
        if ((Invoke-CoopPipx (New-PipxInstallArgs $true)) -ne 0) {
          # The same refusal as the pinned paths (the Fabric CLI's environment
          # can carry an older pipx's record too), the same way round.
          $failed = "failed to update $Package with Python $Python"
          if (-not (Test-CoopPipxRefusedForce)) { return (Coop-UnitResult $false $failed) }
          $failed += Get-CoopPipxFailureSuffix
          $why = Invoke-PipxFreshInstall
          if ($why) { return (Coop-UnitResult $false "$failed; $why") }
        }
      } elseif ((Invoke-CoopPipx @('upgrade', $Package)) -ne 0) { return (Coop-UnitResult $false "failed to upgrade $Package to latest") }
      $now = Get-CoopPipxToolVersion $Package
      return (Coop-UnitResult $true "$Package updated to latest ($(if ($now) { $now } else { '?' }))")
    }
    if (-not $Pin) { return (Coop-UnitResult $true "$Package present ($installed) — no manifest pin") }
    if ($installed -eq $Pin -and -not $FetchPython) { return (Coop-UnitResult $true "$Package $installed matches manifest") }
    if ((Invoke-CoopPipx (New-PipxInstallArgs $true)) -ne 0) {
      $failed = if ($installed -eq $Pin) { "failed to rebuild $Package with standalone Python $Python$(Get-CoopPipxFailureSuffix)" } else { "failed to converge $Package to $Pin$(Get-CoopPipxFailureSuffix)" }
      if (-not (Test-CoopPipxRefusedForce)) { return (Coop-UnitResult $false $failed) }
      $why = Invoke-PipxFreshInstall
      if ($why) { return (Coop-UnitResult $false "$failed; $why") }
    }
    $outcome = if ($installed -eq $Pin) { "$Package $Pin rebuilt with Python $Python" } else { "$Package converged $installed -> $Pin" }
  } else {
    if ((Invoke-CoopPipx (New-PipxInstallArgs $false)) -ne 0) { return (Coop-UnitResult $false "could not install $Package ($spec)$(Get-CoopPipxFailureSuffix)") }
    $outcome = "$Package installed ($spec)"
  }
  if (-not $Edge -and $Pin) {
    $now = Get-CoopPipxToolVersion $Package
    if ($now -ne $Pin) {
      $nowDisp = if ($now) { $now } else { 'none' }
      return (Coop-UnitResult $false "$Package remains at $nowDisp; expected $Pin")
    }
  }
  return (Coop-UnitResult $true $outcome)
}

# Microsoft Fabric CLI: the pipx convergence on the interpreter the plan chose
# (Get-CoopFabricPipxPlan: a local 3.10-3.13, or pipx's standalone 3.12 via
# $FetchPython), then the `fab` identity check: Python Fabric (SSH) on PATH is
# not the Microsoft Fabric CLI. Runtime-library convergence (fabric-cicd, pyodbc)
# is the caller's Sync-CoopFabricPythonPackages, after this unit.
function Invoke-CoopFabricCliConverge {
  param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false, [string]$Python = '', [string]$FetchPython = '', [string]$Command = 'coop install')
  if (-not (Test-CoopPipxAvailable)) { return (Coop-UnitResult $false 'skipping Fabric CLI (pipx missing)') }
  if (-not $Python) { return (Coop-UnitResult $false "Microsoft Fabric CLI needs Python 3.10-3.13 — install Python 3.12 or upgrade pipx (1.12+ fetches one), then re-run: $Command") }
  $r = Invoke-CoopPipxConverge -Package $Package -Pin $Pin -Edge $Edge -Force $Force -Python $Python -FetchPython $FetchPython
  if (-not $r.ok) { return $r }
  if (Get-Command fab -ErrorAction SilentlyContinue) {
    $fv = ((& fab --version 2>&1) -join ' ')
    if ($fv -match '(?i)paramiko|invoke') {
      return (Coop-UnitResult $false "'fab' is Python Fabric (SSH), not Microsoft Fabric CLI — put the pipx Scripts dir first on PATH, then: fab --version")
    }
    $v = (& fab --version 2>$null | Select-Object -First 1)
    return (Coop-UnitResult $true "Microsoft Fabric CLI ready ($v)")
  }
  $localFab = Join-Path $HOME '.local\bin\fab.exe'
  if (Test-Path -LiteralPath $localFab) {
    $v = (& $localFab --version 2>$null | Select-Object -First 1)
    return (Coop-UnitResult $true "Microsoft Fabric CLI ready ($v)")
  }
  return (Coop-UnitResult $false "$Package installed but 'fab' not on PATH yet — open a new shell")
}

# Installed version of a global npm tool per `npm ls -g --depth=0` ('' when absent).
function Get-CoopNpmToolVersion([string]$Package) {
  if (-not (Test-Have 'npm')) { return '' }
  $text = [string](& npm ls -g --depth=0 $Package 2>$null | Out-String)
  if (-not $text) { return '' }
  $m = [regex]::Match($text, ([regex]::Escape($Package) + '@(\d+\.\d+\.\d+[^\s]*)'))
  if (-not $m.Success) { $m = [regex]::Match($text, ([regex]::Escape($Package) + '@(\S+)')) }
  if ($m.Success) { return $m.Groups[1].Value } else { return '' }
}

# npm tool (Power BI / Fabric authoring): probe `npm ls -g`; skip at the pin; else
# `npm install -g <spec>`. Normal mode installs the pin only: a tool without one
# is a failure, never npm's latest, and there is no `npm update -g` fallback
# (it ignores the version). -Edge takes the bare package for an existing install.
function Invoke-CoopNpmToolConverge {
  param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false)
  if (-not (Test-Have 'npm')) { return (Coop-UnitResult $false "skipping $Package (npm missing)") }
  if (-not $Edge -and -not $Pin) { return (Coop-UnitResult $false "no manifest pin for $Package (normal mode installs pins only)") }
  $spec = if ($Edge) { $Package } else { "${Package}@${Pin}" }
  $cur = Get-CoopNpmToolVersion $Package
  if ($cur -and -not $Force) {
    if ($Edge) {
      & npm install -g $Package *> $null
      if ($LASTEXITCODE -eq 0) { $now = Get-CoopNpmToolVersion $Package; return (Coop-UnitResult $true "$Package updated to latest ($(if ($now) { $now } else { '?' }))") }
      return (Coop-UnitResult $false "failed to update $Package to latest (npm install -g $Package)")
    }
    if ($cur -eq $Pin) { return (Coop-UnitResult $true "$Package $cur matches manifest") }
    & npm install -g $spec *> $null
    if ($LASTEXITCODE -eq 0) { return (Coop-UnitResult $true "$Package converged $cur -> $Pin") }
    return (Coop-UnitResult $false "failed to converge $Package to $spec — try: npm install -g $spec")
  }
  & npm install -g $spec *> $null
  if ($LASTEXITCODE -eq 0) { return (Coop-UnitResult $true "$Package installed ($spec)") }
  return (Coop-UnitResult $false "could not install $Package — try: npm install -g $spec")
}

# All npm tools of the plan as one unit result (install and update show one
# "Power BI/Fabric authoring tools" item). $Names and $Pins are parallel.
function Invoke-CoopNpmToolsConverge {
  param([string[]]$Names, [string[]]$Pins, [bool]$Edge = $false, [bool]$Force = $false)
  if (-not (Test-Have 'npm')) { return (Coop-UnitResult $false 'skipping Power BI/Fabric authoring tools (npm missing)') }
  $ok = 0; $failed = 0; $problems = @()
  for ($i = 0; $i -lt @($Names).Count; $i++) {
    $pin = if ($i -lt @($Pins).Count) { [string]$Pins[$i] } else { '' }
    $r = Invoke-CoopNpmToolConverge -Package $Names[$i] -Pin $pin -Edge $Edge -Force $Force
    if ($r.ok) { $ok++ } else { $failed++; $problems += $r.msg }
  }
  if ($failed -eq 0) { return (Coop-UnitResult $true "$ok Power BI/Fabric authoring tool(s) ready") }
  return (Coop-UnitResult $false "$ok ready, $failed failed: $($problems -join '; ')")
}

# Read a dotted scalar key from a YAML file via lib/_yaml.py (coop's own
# dependency-free parser on every machine; a bool prints as true / false).
function Get-CoopYamlValue {
  param([string]$File, [string]$Key, [string]$Default = '')
  if (-not $File -or -not (Test-Path -LiteralPath $File -PathType Leaf)) { return $Default }
  $py = Get-CoopPython
  if (-not $py) { return $Default }
  $yamlPy = Join-Path $script:CoopRoot 'lib/_yaml.py'
  try {
    $out = (& $py $yamlPy get $File $Key $Default 2>$null)
    if ($null -eq $out) { return $Default }
    $out = ($out | Out-String).TrimEnd("`r", "`n")
    if ($out -eq '') { return $Default }
    return $out
  } catch { return $Default }
}

# Read a dotted key that is a YAML list of scalars, returning a string array.
function Get-CoopYamlList {
  param([string]$File, [string]$Key)
  if (-not $File -or -not (Test-Path -LiteralPath $File -PathType Leaf)) { return @() }
  $py = Get-CoopPython
  if (-not $py) { return @() }
  $yamlPy = Join-Path $script:CoopRoot 'lib/_yaml.py'
  try {
    $out = (& $py $yamlPy list $File $Key 2>$null)
    if ($null -eq $out) { return @() }
    return @($out -split "`r?`n" | Where-Object { $_ -ne '' })
  } catch { return @() }
}

# --- Team knowledge config (~/.coop/config "knowledge" block) -----------------
# The fleet config JSON (schema_version 1, written by scripts/onboard.py) carries
# an OPTIONAL "knowledge" block: { "enabled": bool, "repos": [{url, local_path}] }.
# Absent/disabled/unreadable is a clean no-op everywhere. The file is
# Get-CoopConfigFile (<profile dir>\config; COOP_DIR is the parent of .coop).

# The machine's client platform from the fleet config (client.platform, written
# by scripts/onboard.py): 'fabric', 'azure_sql' or 'both'. Empty when the config
# or the key is absent or malformed; every caller treats empty as Fabric, which
# is what a machine that predates the setting ran as.
function Get-CoopClientPlatform {
  $f = Get-CoopConfigFile
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return '' }
  try {
    $cfg = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    $v = [string]$cfg.client.platform
    if ($v -cin @('fabric', 'azure_sql', 'both')) { return $v }
  } catch { return '' }
  return ''
}

# True when this machine is an Azure SQL-only client, so Fabric-only rows and
# defaults step aside (master plan section 8 item 7).
function Test-CoopAzureSqlOnly { return ((Get-CoopClientPlatform) -ceq 'azure_sql') }

function Get-CoopKnowledgeBlock {
  $f = Get-CoopConfigFile
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return $null }
  try {
    $cfg = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cfg.knowledge) { return $cfg.knowledge }
  } catch { return $null }
  return $null
}

# K3: the TeamAI trial's team skills root for the subordinate team-skills launch
# slot. Only when knowledge.teamai.enabled AND knowledge.teamai.skills are truthy
# and lib/teamai.py recorded the isolated clone (state.json clone_path at init).
# Returns the <clone>\skills path or '' (never throws: a malformed state file is
# "no team skills", not a launcher abort).
function Get-CoopTeamaiSkillsRoot {
  $k = Get-CoopKnowledgeBlock
  if (-not $k -or -not $k.teamai) { return '' }
  $t = $k.teamai
  $on = [string]$t.enabled; $sk = [string]$t.skills
  if (@('1','true','yes','on') -notcontains $on.Trim().ToLowerInvariant()) { return '' }
  if (@('1','true','yes','on') -notcontains $sk.Trim().ToLowerInvariant()) { return '' }
  $stateFile = Join-Path (Join-Path (Get-CoopProfileDir) 'teamai') 'state.json'
  if (-not (Test-Path -LiteralPath $stateFile -PathType Leaf)) { return '' }
  try {
    $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $clone = [string]$st.clone_path
  } catch { return '' }
  if (-not $clone) { return '' }
  $skills = Join-Path $clone 'skills'
  if (Test-Path -LiteralPath $skills -PathType Container) { return $skills }
  return ''
}

# True when knowledge.enabled is truthy in the fleet config.
function Test-CoopKnowledgeEnabled {
  $k = Get-CoopKnowledgeBlock
  return [bool]($k -and $k.enabled)
}

# One PSCustomObject per configured knowledge repo (Url, LocalPath with ~ expanded),
# only when knowledge.enabled. Empty array when disabled/absent/malformed.
function Get-CoopKnowledgeRepos {
  if (-not (Test-CoopKnowledgeEnabled)) { return @() }
  $k = Get-CoopKnowledgeBlock
  $repos = @()
  foreach ($r in @($k.repos)) {
    $url = [string]$r.url
    $path = [string]$r.local_path
    if (-not $url -or -not $path) { continue }
    if ($path -eq '~') { $path = $HOME }
    elseif ($path.StartsWith('~/') -or $path.StartsWith('~\')) { $path = Join-Path $HOME $path.Substring(2) }
    $repos += [pscustomobject]@{ Url = $url.Trim(); LocalPath = $path }
  }
  return $repos
}

# Extract the YAML frontmatter `name:` from a SKILL.md (first match), or '' if none.
function Get-CoopSkillName {
  param([string]$File)
  if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return '' }
  # Get-Content returns a SCALAR STRING for a one-line file, not an array:
  # $lines[0] would then be the first CHARACTER (a [System.Char] has no
  # .Trim()), which crashed the launcher on a malformed one-line team skill.
  # @(...) forces an array so $lines[0] is always the first LINE. -ErrorAction
  # Stop + try/catch: an unreadable file is a rejected skill (''), never a
  # launcher abort.
  try {
    $lines = @(Get-Content -LiteralPath $File -Encoding UTF8 -ErrorAction Stop)
  }
  catch {
    return ''
  }
  if (-not $lines -or $lines.Count -eq 0 -or $lines[0].Trim() -ne '---') { return '' }
  for ($i = 1; $i -lt $lines.Count; $i++) {
    if ($lines[$i].Trim() -eq '---') { break }
    if ($lines[$i] -match '^\s*name:\s*(.+?)\s*$') {
      return ($matches[1].Trim() -replace '^["'']|["'']$', '')
    }
  }
  return ''
}

# Test whether a tool is enabled in .coop/project.yml. Returns $true when the key
# is absent or set to true/yes/1; returns $false only for explicit false/0/no.
# Falls back to enabled if no project.yml exists.
function Test-CoopToolEnabled {
  param([string]$Proj, [string]$Key)
  $v = Get-CoopYamlValue $Proj "tools.$Key.enabled"
  switch -Regex ($v) {
    '^(false|0|no|nope)$' { return $false }
    default { return $true }
  }
}

# Locate the active project contract: nearest .coop/project.yml walking up from
# $PWD, else the bundled one at COOP_ROOT/.coop/project.yml.
function Find-CoopProjectYml {
  param([string]$StartDir = (Get-Location).Path)
  $dir = $StartDir
  while ($dir) {
    $candidate = Join-Path $dir '.coop\project.yml'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    $parent = Split-Path -Parent $dir
    if ($parent -eq $dir -or -not $parent) { break }
    $dir = $parent
  }
  # C1: the contract this launch resolved, else the client home repository
  # beside this one (its contract lists this repository).
  if ($env:COOP_PROJECT_YML -and (Test-Path -LiteralPath $env:COOP_PROJECT_YML -PathType Leaf)) { return $env:COOP_PROJECT_YML }
  # This Windows user's remembered project file (the client's one file).
  $remembered = Get-CoopHomeProjectFile
  if ($remembered) { return $remembered }
  $sibling = Find-CoopSiblingContract $StartDir
  if ($sibling) { return $sibling }
  $child = Find-CoopChildContract $StartDir
  if ($child) { return $child }
  $bundled = Join-Path $script:CoopRoot '.coop\project.yml'
  if (Test-Path -LiteralPath $bundled -PathType Leaf) { return $bundled }
  return ''
}

# Prompt and skill tiers (master plan PR1). Three places hold prompts and
# skills, with one precedence rule, shipped > client > personal:
#   shipped  — this repository's prompts\ and skills\ (as always)
#   client   — .coop\prompts and .coop\skills beside the committed contract (C1),
#              so a client's own travel with its repository
#   personal — <profile>\prompts and <profile>\skills (~/.coop by default)
# Returns the tiers in precedence order. The client tier is listed only when a
# real contract is found (the bundled .coop/project.yml is coop's own, not a
# client's). A tier's folders may be missing; callers test them.
function Get-CoopResourceTiers {
  param([string]$StartDir = (Get-Location).Path)
  $tiers = @()
  $tiers += [pscustomobject]@{ Tier = 'shipped'; Root = $script:CoopRoot; Skills = (Join-Path $script:CoopRoot 'skills'); Prompts = (Join-Path $script:CoopRoot 'prompts') }
  $proj = Find-CoopProjectYml -StartDir $StartDir
  $bundled = [System.IO.Path]::GetFullPath((Join-Path $script:CoopRoot '.coop\project.yml'))
  if ($proj -and ([System.IO.Path]::GetFullPath($proj) -ne $bundled)) {
    $coopDir = Split-Path -Parent $proj
    $tiers += [pscustomobject]@{ Tier = 'client'; Root = (Split-Path -Parent $coopDir); Skills = (Join-Path $coopDir 'skills'); Prompts = (Join-Path $coopDir 'prompts') }
  }
  $profileDir = Get-CoopProfileDir
  $tiers += [pscustomobject]@{ Tier = 'personal'; Root = $profileDir; Skills = (Join-Path $profileDir 'skills'); Prompts = (Join-Path $profileDir 'prompts') }
  return @($tiers)
}

# The skills one tier folder holds: every <dir>\SKILL.md, as @{ Folder; Dir; Name }
# where Name is the frontmatter name, or the folder name when the file has none
# (Pi falls back the same way). Subordinate slot folders are never a tier skill.
function Get-CoopTierSkills {
  param([string]$SkillsDir)
  $out = @()
  if (-not (Test-Path -LiteralPath $SkillsDir -PathType Container)) { return @() }
  foreach ($d in (Get-ChildItem -LiteralPath $SkillsDir -Directory | Where-Object { $_.Name -notin @('_microsoft', '_microsoft_fabric') })) {
    $sk = Join-Path $d.FullName 'SKILL.md'
    if (-not (Test-Path -LiteralPath $sk -PathType Leaf)) { continue }
    $fm = Get-CoopSkillName $sk
    $out += [pscustomobject]@{ Folder = $d.Name; Dir = $d.FullName; Name = $(if ($fm) { $fm } else { $d.Name }) }
  }
  return @($out)
}

# The prompt templates one tier folder holds: every top-level *.md, as
# @{ Name; File } where Name is the /command (the file name without .md).
function Get-CoopTierPrompts {
  param([string]$PromptsDir)
  $out = @()
  if (-not (Test-Path -LiteralPath $PromptsDir -PathType Container)) { return @() }
  foreach ($f in (Get-ChildItem -LiteralPath $PromptsDir -File -Filter '*.md')) {
    $out += [pscustomobject]@{ Name = ($f.Name -replace '\.md$', ''); File = $f.FullName }
  }
  return @($out)
}

# The nearest folder at or above $StartDir with a .git entry, or ''.
function Find-CoopGitRoot {
  param([string]$StartDir = (Get-Location).Path)
  $dir = [System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')
  while ($dir) {
    if (Test-Path -LiteralPath (Join-Path $dir '.git')) { return $dir }
    $parent = Split-Path -Parent $dir
    if ($parent -eq $dir -or -not $parent) { break }
    $dir = $parent
  }
  return ''
}

# The `repositories:` entries of a block-YAML contract as @{ Name; LocalPath }
# objects, quotes stripped, TODO placeholders and entries without a local_path
# skipped. The ONE PowerShell line scan of the contract (no Python needed at
# launch): Get-CoopRepositoryName and Get-CoopContractLocalPaths read through it.
function Get-CoopContractRepositories {
  param([string]$File)
  $entries = @()
  $inRepos = $false
  $name = ''
  $nameIndent = 0
  foreach ($line in (Get-Content -LiteralPath $File -ErrorAction SilentlyContinue)) {
    if ($line -match '^\S') { $inRepos = ($line -match '^repositories:\s*(#.*)?$'); $name = ''; continue }
    if (-not $inRepos) { continue }
    if ($line -match '^\s+([A-Za-z0-9_.-]+):\s*(#.*)?$' -and $line -notmatch '^\s+-') {
      $keyIndent = $line.Length - $line.TrimStart().Length
      if (-not $name -or $keyIndent -le $nameIndent) { $name = $Matches[1]; $nameIndent = $keyIndent }
      continue
    }
    if ($name -and $line -match '^\s+local_path:\s*(.+?)\s*$') {
      $value = $Matches[1].Trim()
      if ($value.Length -ge 2 -and (($value[0] -eq '"' -and $value[-1] -eq '"') -or ($value[0] -eq "'" -and $value[-1] -eq "'"))) { $value = $value.Substring(1, $value.Length - 2) }
      if ($value -and $value -notmatch '^TODO') { $entries += New-Object PSObject -Property @{ Name = $name; LocalPath = $value } }
    }
  }
  return $entries
}

# The `repositories.*.local_path` values of a contract (Get-CoopContractRepositories).
function Get-CoopContractLocalPaths {
  param([string]$File)
  return @(@(Get-CoopContractRepositories $File) | ForEach-Object { [string]$_.LocalPath })
}

# True when $Dir is a coop-agent checkout (coop's own install, by default
# C:\Users\<you>\coop-agent, or any clone of it). Its .coop/project.yml is coop's
# sample contract, never a client's project file, so the sibling and one-level-
# down lookups skip it: opened from the home folder, coop must not take its own
# checkout for the team project. Mirrors isCoopCheckout in lib/project-contract.mjs.
function Test-CoopCheckout {
  param([string]$Dir)
  if (-not $Dir) { return $false }
  return (Test-Path -LiteralPath (Join-Path $Dir 'bin\coop.ps1') -PathType Leaf) -and
         (Test-Path -LiteralPath (Join-Path $Dir 'lib\common.ps1') -PathType Leaf)
}

# C1: the client home repository beside the repository holding $StartDir, when
# its .coop/project.yml lists that repository (one level up only; the folder
# between the repositories is never a home). Returns the contract path or ''.
function Find-CoopSiblingContract {
  param([string]$StartDir = (Get-Location).Path)
  $gitRoot = Find-CoopGitRoot $StartDir
  if (-not $gitRoot) { return '' }
  $parent = Split-Path -Parent $gitRoot
  if (-not $parent -or $parent -eq $gitRoot) { return '' }
  $target = [System.IO.Path]::GetFullPath($gitRoot).TrimEnd('\', '/')
  foreach ($child in (Get-ChildItem -LiteralPath $parent -Directory -ErrorAction SilentlyContinue | Where-Object { -not $_.Name.StartsWith('.') } | Sort-Object Name)) {
    if ($child.FullName -eq $gitRoot) { continue }
    if (Test-CoopCheckout $child.FullName) { continue }
    $contract = Join-Path $child.FullName '.coop\project.yml'
    if (-not (Test-Path -LiteralPath $contract -PathType Leaf)) { continue }
    foreach ($rel in (Get-CoopContractLocalPaths $contract)) {
      $expanded = $rel
      if ($expanded -match '^~([\\/]|$)') { $expanded = (Join-Path $HOME $expanded.Substring(1).TrimStart('\', '/')) }
      $resolved = [System.IO.Path]::GetFullPath((Join-Path $child.FullName $expanded)).TrimEnd('\', '/')
      if ($resolved -eq $target) { return $contract }
    }
  }
  return ''
}

# The nearest .coop/project.yml at or above $StartDir, or ''.
function Find-CoopContractAbove {
  param([string]$StartDir = (Get-Location).Path)
  $dir = $StartDir
  while ($dir) {
    $candidate = Join-Path $dir '.coop\project.yml'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    $parent = Split-Path -Parent $dir
    if ($parent -eq $dir -or -not $parent) { break }
    $dir = $parent
  }
  return ''
}

# C1: coop opened in the folder that holds the client's repositories, or the
# folder above that ($StartDir in no repository): the repositories with a
# committed .coop/project.yml directly inside it, then those one folder further
# down inside a plain folder (<user>\devops\fabric opened from the user folder).
# Hidden folders, AppData, node_modules and coop checkouts are skipped, and a
# repository is never searched inside. Find-CoopChildContract uses the one found
# ('' when none or several). Mirrors childContracts in lib/project-contract.mjs.
function Get-CoopChildContracts {
  param([string]$StartDir = (Get-Location).Path)
  $found = @()
  foreach ($child in (Get-ChildItem -LiteralPath $StartDir -Directory -ErrorAction SilentlyContinue | Where-Object { -not $_.Name.StartsWith('.') } | Sort-Object Name)) {
    if (Test-Path -LiteralPath (Join-Path $child.FullName '.git')) {
      if (Test-CoopCheckout $child.FullName) { continue }
      $contract = Join-Path $child.FullName '.coop\project.yml'
      if (Test-Path -LiteralPath $contract -PathType Leaf) { $found += $contract }
      continue
    }
    if (@('appdata', 'node_modules') -contains $child.Name.ToLowerInvariant()) { continue }
    foreach ($inner in (Get-ChildItem -LiteralPath $child.FullName -Directory -ErrorAction SilentlyContinue | Where-Object { -not $_.Name.StartsWith('.') } | Sort-Object Name)) {
      if (-not (Test-Path -LiteralPath (Join-Path $inner.FullName '.git'))) { continue }
      if (Test-CoopCheckout $inner.FullName) { continue }
      $contract = Join-Path $inner.FullName '.coop\project.yml'
      if (Test-Path -LiteralPath $contract -PathType Leaf) { $found += $contract }
    }
  }
  return $found
}
# The repository holding a contract found below $StartDir, as a path relative to
# it ('fabric', or 'devops\fabric' two levels down), for the launch notes.
function Get-CoopChildRepositoryName {
  param([string]$Contract, [string]$StartDir = (Get-Location).Path)
  $repo = Split-Path -Parent (Split-Path -Parent $Contract)
  $base = [System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')
  $full = [System.IO.Path]::GetFullPath($repo)
  if ($full.StartsWith($base + [System.IO.Path]::DirectorySeparatorChar)) { return $full.Substring($base.Length + 1) }
  return (Split-Path -Leaf $repo)
}
function Find-CoopChildContract {
  param([string]$StartDir = (Get-Location).Path)
  if (Find-CoopGitRoot $StartDir) { return '' }
  $found = @(Get-CoopChildContracts $StartDir)
  if ($found.Count -eq 1) { return $found[0] }
  return ''
}

# The client folder (master plan F1; Aaron, 2026-10-20). coop's folder model is
# three places, named the same way everywhere coop speaks: this machine
# (%ProgramData%\coop), this client (%USERPROFILE%\.coop: one Windows user is one
# client) and the repository (<repo>\.coop). One client is one folder, the client
# folder, holding all of its repositories (the home repository with the team's
# project file, the sql repository, the powerbi repository...): parts of one
# codebase, listed under `repositories` in the home repository's
# .coop\project.yml. coop always opens in the client folder, finds the one
# project file from there and edits in whichever repository the task names.
# The record is <profile dir>\client.json:
#   { schema_version: 1, client: <profile.client or ''>, root: <client folder>, project_file: <...\.coop\project.yml or ''> }
# It replaces home-project.json (2026-10-08), which stays on disk, harmless: a
# profile with only the old file carries it over once, at the next launch
# (Register-CoopHomeProjectFile), and says so in one line. The window's one
# question and `coop project home <folder>` set the record; a terminal launch
# that finds a project file records it when nothing is recorded yet.
function Get-CoopClientRecordPath { return (Join-Path (Get-CoopProfileDir) 'client.json') }
function Get-CoopHomeProjectRecordPath { return (Join-Path (Get-CoopProfileDir) 'home-project.json') }

# True when $Path is a client project file coop may remember: an existing
# <repo>\.coop\project.yml outside any coop-agent checkout (whose file is coop's
# own sample contract).
function Test-CoopHomeProjectCandidate {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
  $full = [System.IO.Path]::GetFullPath($Path)
  if ((Split-Path -Leaf $full) -ne 'project.yml') { return $false }
  $coopDir = Split-Path -Parent $full
  if ((Split-Path -Leaf $coopDir) -ne '.coop') { return $false }
  if (Test-CoopCheckout (Split-Path -Parent $coopDir)) { return $false }
  return $true
}

# The client a project file names (`profile.client`; a line scan like
# Get-CoopContractLocalPaths, so no Python is needed at launch), quotes
# stripped, or ''.
function Get-CoopContractClientName {
  param([string]$File)
  if (-not $File -or -not (Test-Path -LiteralPath $File -PathType Leaf)) { return '' }
  $inProfile = $false
  foreach ($line in (Get-Content -LiteralPath $File -ErrorAction SilentlyContinue)) {
    if ($line -match '^\S') { $inProfile = ($line -match '^profile:\s*(#.*)?$'); continue }
    if (-not $inProfile) { continue }
    if ($line -match '^\s+client:\s*(.+?)\s*$') {
      $value = $Matches[1].Trim()
      if ($value -match '^"([^"]*)"') { $value = $Matches[1] }
      elseif ($value -match "^'([^']*)'") { $value = $Matches[1] }
      elseif ($value -match '^(.*?)\s+#.*$') { $value = $Matches[1].Trim() }
      if (-not $value -or $value -match '^TODO') { return '' }
      return $value
    }
  }
  return ''
}

# Where the client folder is for a project file: the one rule, mirrored by
# clientRootFor in lib/client-folder.mjs. $StartDir is the launch folder whose
# search found the file ('' when carrying an old record over, or when the user
# chose the folder):
#   - found at or above the launch folder: the repository, or its parent when
#     the file's `repositories` list points to siblings (a local_path starting '..');
#   - found in the home repository beside the launch folder's repository: that parent;
#   - found in a repository inside the launch folder: the launch folder.
function Get-CoopClientRootForRaw {
  param([string]$ProjectFile, [string]$StartDir = '')
  $repo = [System.IO.Path]::GetFullPath((Split-Path -Parent (Split-Path -Parent $ProjectFile))).TrimEnd('\', '/')
  $parent = Split-Path -Parent $repo
  if (-not $parent) { $parent = $repo }
  $sepChar = [string][System.IO.Path]::DirectorySeparatorChar
  if ($StartDir) {
    $start = [System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')
    $startInRepo = [string]::Equals($start, $repo, [System.StringComparison]::OrdinalIgnoreCase) -or $start.StartsWith($repo + $sepChar, [System.StringComparison]::OrdinalIgnoreCase)
    if (-not $startInRepo) {
      if ($repo.StartsWith($start + $sepChar, [System.StringComparison]::OrdinalIgnoreCase)) { return $start }
      return $parent
    }
  }
  foreach ($rel in (Get-CoopContractLocalPaths $ProjectFile)) {
    if ($rel -match '^\.\.([\\/]|$)') { return $parent }
  }
  return $repo
}

# The user folder is never the client folder: a shortcut launch starts there,
# and a repository sitting directly in it holds the client, not the profile.
# Wraps the rule above so every caller records a real client folder.
function Get-CoopClientRootFor {
  param([string]$ProjectFile, [string]$StartDir = '', [string]$UserHome = $HOME)
  $root = Get-CoopClientRootForRaw $ProjectFile $StartDir
  $userHome = [System.IO.Path]::GetFullPath($UserHome).TrimEnd('\', '/')
  if ([string]::Equals($root.TrimEnd('\', '/'), $userHome, [System.StringComparison]::OrdinalIgnoreCase)) {
    $root = Get-CoopClientRootForRaw $ProjectFile
    if ([string]::Equals($root.TrimEnd('\', '/'), $userHome, [System.StringComparison]::OrdinalIgnoreCase)) {
      $root = [System.IO.Path]::GetFullPath((Split-Path -Parent (Split-Path -Parent $ProjectFile))).TrimEnd('\', '/')
    }
  }
  return $root
}

# The client record: @{ Client; Root; ProjectFile; Carried; Exists }. Reads
# client.json; with only the old home-project.json it carries that over in
# memory (Carried = $true; the launch writes it) with the root the rule gives
# without a launch folder. Exists is $false when neither file is there.
function Get-CoopClientRecord {
  $empty = @{ Client = ''; Root = ''; ProjectFile = ''; Carried = $false; Exists = $false }
  $record = Get-CoopClientRecordPath
  if (Test-Path -LiteralPath $record -PathType Leaf) {
    try {
      $doc = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
      return @{ Client = [string]$doc.client; Root = [string]$doc.root; ProjectFile = [string]$doc.project_file; Carried = $false; Exists = $true }
    } catch { return $empty }
  }
  $old = Get-CoopHomeProjectRecordPath
  if (-not (Test-Path -LiteralPath $old -PathType Leaf)) { return $empty }
  try { $file = [string]((Get-Content -LiteralPath $old -Raw | ConvertFrom-Json).project_file) } catch { return $empty }
  if (-not $file) { return $empty }
  return @{ Client = (Get-CoopContractClientName $file); Root = (Get-CoopClientRootFor $file); ProjectFile = $file; Carried = $true; Exists = $true }
}

# Write client.json. Returns $true when written.
function Save-CoopClientRecord {
  param([string]$ProjectFile, [string]$Root, [string]$Client = '')
  if (-not $Root) { return $false }
  $record = Get-CoopClientRecordPath
  try {
    $dir = Split-Path -Parent $record
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $file = if ($ProjectFile) { [System.IO.Path]::GetFullPath($ProjectFile) } else { '' }
    $json = ([ordered]@{ schema_version = 1; client = [string]$Client; root = [System.IO.Path]::GetFullPath($Root); project_file = $file } | ConvertTo-Json -Compress)
    [System.IO.File]::WriteAllText($record, $json + "`n", (New-Object System.Text.UTF8Encoding $false))
    return $true
  } catch { return $false }
}

# The remembered project file, or '' when none is recorded or it is gone.
function Get-CoopHomeProjectFile {
  $value = (Get-CoopClientRecord).ProjectFile
  if (Test-CoopHomeProjectCandidate $value) { return [System.IO.Path]::GetFullPath($value) }
  return ''
}

# The recorded path even when its file is gone (for the notes), or ''.
function Get-CoopHomeProjectRecorded { return [string](Get-CoopClientRecord).ProjectFile }

# Remember $Path as this Windows user's project file, with the client folder the
# rule gives for $StartDir, or $Root when the user chose the folder. Returns the
# client folder recorded, or ''.
function Save-CoopHomeProjectFile {
  param([string]$Path, [string]$StartDir = '', [string]$Root = '')
  if (-not (Test-CoopHomeProjectCandidate $Path)) { return '' }
  $full = [System.IO.Path]::GetFullPath($Path)
  if (-not $Root) { $Root = Get-CoopClientRootFor $full $StartDir }
  if (Save-CoopClientRecord -ProjectFile $full -Root $Root -Client (Get-CoopContractClientName $full)) { return [System.IO.Path]::GetFullPath($Root) }
  return ''
}

# The project file a search from $StartDir finds, without the remembered one: the
# nearest one at or above it, else the client home repository beside it, else
# the one repository inside it. '' when none, or several inside it (no guessing).
function Find-CoopSearchedContract {
  param([string]$StartDir = (Get-Location).Path)
  $above = Find-CoopContractAbove $StartDir
  if ($above) { return $above }
  $sibling = Find-CoopSiblingContract $StartDir
  if ($sibling) { return $sibling }
  return (Find-CoopChildContract $StartDir)
}

# The project file a launch from $StartDir uses: the one at or above it (a
# repository opened directly keeps its own file), else this Windows user's
# remembered one, else the home repository beside it or the one repository inside it.
function Find-CoopLaunchContract {
  param([string]$StartDir = (Get-Location).Path)
  $above = Find-CoopContractAbove $StartDir
  if ($above) { return $above }
  $remembered = Get-CoopHomeProjectFile
  if ($remembered) { return $remembered }
  return (Find-CoopSearchedContract $StartDir)
}

# At launch: carry an old home-project.json over to client.json once; else, with
# no project file recorded yet (nothing, or a folder chosen without one), record
# the one this launch's search finds (a chosen folder stays the root). Returns
# the client folder this launch recorded, or '' when the record is unchanged.
function Register-CoopHomeProjectFile {
  param([string]$StartDir = (Get-Location).Path)
  $record = Get-CoopClientRecord
  if ($record.Carried) {
    if (Save-CoopClientRecord -ProjectFile $record.ProjectFile -Root $record.Root -Client $record.Client) { return [System.IO.Path]::GetFullPath($record.Root) }
    return ''
  }
  if ($record.Exists -and (Test-CoopHomeProjectCandidate $record.ProjectFile)) { return '' }
  $found = Find-CoopSearchedContract $StartDir
  if (-not $found) { return '' }
  if ($record.Exists -and $record.Root -and (Test-Path -LiteralPath $record.Root -PathType Container)) {
    if (Save-CoopClientRecord -ProjectFile $found -Root $record.Root -Client (Get-CoopContractClientName $found)) { return [System.IO.Path]::GetFullPath($record.Root) }
    return ''
  }
  return (Save-CoopHomeProjectFile -Path $found -StartDir $StartDir)
}

# The one line a launch prints when it records (or carries over) the client folder.
function Get-CoopClientRecordedLine {
  param([string]$Root)
  return "coop now opens this client's folder every time: $Root   (File > Switch client, or: coop project home <folder>, changes it)"
}

# The one line every launch prints saying where coop is (console, and the
# window's welcome): `Client: <client> · folder <root> · project file <path>`,
# or `Client: not set yet · folder <cwd>` before a client is recorded. F2/F3
# and doctor reuse it.
function Get-CoopClientLine {
  param([string]$StartDir = (Get-Location).Path)
  $record = Get-CoopClientRecord
  if (-not $record.Exists -or -not $record.Root) { return "Client: not set yet · folder $StartDir" }
  $name = if ($record.Client) { $record.Client } else { 'unnamed' }
  $file = if ($record.ProjectFile) { $record.ProjectFile } else { 'none yet' }
  return "Client: $name · folder $($record.Root) · project file $file"
}

# The "coop" and "coop (terminal)" shortcuts start in the user folder (their
# WorkingDirectory is $HOME; bin\coop-desktop.ps1 sets COOP_SHORTCUT). Pi keeps
# saved sessions per folder, so a shortcut launch that stayed there listed the
# user folder's old sessions, not the client's (2026-10-08). When coop has this
# Windows user's client folder recorded, a shortcut launch opens it instead.
# Returns the folder entered, or ''.
function Enter-CoopShortcutFolder {
  $here = [System.IO.Path]::GetFullPath((Get-Location).ProviderPath).TrimEnd('\', '/')
  $userHome = [System.IO.Path]::GetFullPath($HOME).TrimEnd('\', '/')
  if (-not [string]::Equals($here, $userHome, [System.StringComparison]::OrdinalIgnoreCase)) { return '' }
  $root = (Get-CoopClientRecord).Root
  if (-not $root -or -not (Test-Path -LiteralPath $root -PathType Container)) { return '' }
  Set-Location -LiteralPath $root
  return [System.IO.Path]::GetFullPath($root)
}

# Warn when $StartDir is in no repository and several repositories inside it have
# a project file: coop cannot tell which one is meant, so the Warehouse target
# stays blank and writes are refused until coop is opened in one of them.
function Write-CoopSeveralContractsWarning {
  param([string]$StartDir = (Get-Location).Path)
  if (Find-CoopContractAbove $StartDir) { return }
  if (Find-CoopGitRoot $StartDir) { return }
  if (Get-CoopHomeProjectFile) { return }
  $several = @(Get-CoopChildContracts $StartDir)
  if ($several.Count -le 1) { return }
  $names = (@($several | ForEach-Object { Get-CoopChildRepositoryName $_ $StartDir })) -join ', '
  Coop-Warn "no project file for this folder: several repositories inside it have one ($names). Open coop once in the client's home repository (coop remembers it), or run: coop project home <folder>. Until then the Warehouse target is blank and writes are refused."
}

# Hand the resolved contract to Pi and the window (COOP_PROJECT_YML) when it
# lives in the client home repository beside the launch folder, or in the one
# repository inside it (opened in the folder that holds the repositories), so every finder
# (coop-tools, the guardrails, the Python helpers) reads the same file.
function Set-CoopProjectYmlEnv {
  param([string]$StartDir = (Get-Location).Path)
  Remove-Item Env:COOP_PROJECT_YML -ErrorAction SilentlyContinue
  if (Find-CoopContractAbove $StartDir) { return '' }
  $sibling = Find-CoopLaunchContract $StartDir
  if ($sibling) { $env:COOP_PROJECT_YML = $sibling }
  return $sibling
}

# Confirm a potentially-destructive action unless --yes / COOP_ASSUME_YES is set.
# C1: where a project contract belongs for a folder (the shared project file
# design: one committed contract per client, in a repository the team clones).
# Mirrors proposeContractRoot in lib/project-contract.mjs. Returns a hashtable
# with Kind ('existing' | 'home-repo' | 'git-root' | 'folder'), Root, Path, Repos
# and, for home-repo, Parent (the folder holding the repositories; Root is the
# home repository <Parent>\<client>-coop once -Client is known, else a placeholder).
function Get-CoopContractRootProposal {
  param([string]$StartDir = (Get-Location).Path, [string]$Client = '')
  $start = [System.IO.Path]::GetFullPath($StartDir).TrimEnd('\', '/')
  if (-not $start) { $start = $StartDir }
  $dir = $start
  $gitRoot = ''
  while ($dir) {
    $candidate = Join-Path $dir '.coop\project.yml'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      return @{ Kind = 'existing'; Root = $dir; Path = $candidate; Repos = @(); Sibling = $false }
    }
    if (-not $gitRoot -and (Test-Path -LiteralPath (Join-Path $dir '.git'))) { $gitRoot = $dir }
    $parent = Split-Path -Parent $dir
    if ($parent -eq $dir -or -not $parent) { break }
    $dir = $parent
  }
  $sibling = Find-CoopSiblingContract $start
  if ($sibling) {
    return @{ Kind = 'existing'; Root = (Split-Path -Parent (Split-Path -Parent $sibling)); Path = $sibling; Repos = @(); Sibling = $true }
  }
  $child = Find-CoopChildContract $start
  if ($child) {
    return @{ Kind = 'existing'; Root = (Split-Path -Parent (Split-Path -Parent $child)); Path = $child; Repos = @(); Sibling = $false; Child = $true }
  }
  if ($gitRoot) {
    $parent = Split-Path -Parent $gitRoot
    if ($parent -and $parent -ne $gitRoot) {
      $repos = @(Get-ChildItem -LiteralPath $parent -Directory -ErrorAction SilentlyContinue |
        Where-Object { -not $_.Name.StartsWith('.') -and (Test-Path -LiteralPath (Join-Path $_.FullName '.git')) -and -not (Test-CoopCheckout $_.FullName) } |
        Sort-Object Name | ForEach-Object { $_.Name })
      if ($repos.Count -ge 2 -and $repos -contains (Split-Path -Leaf $gitRoot)) {
        $slug = Get-CoopClientSlug $Client
        $homeRepo = if ($Client) { Join-Path $parent ($slug + '-coop') } else { Join-Path $parent '<client>-coop' }
        $others = @($repos | Where-Object { $_ -ne (Split-Path -Leaf $homeRepo) })
        return @{ Kind = 'home-repo'; Root = $homeRepo; Path = (Join-Path $homeRepo '.coop\project.yml'); Repos = $others; Parent = $parent; Pending = (-not $Client) }
      }
    }
    return @{ Kind = 'git-root'; Root = $gitRoot; Path = (Join-Path $gitRoot '.coop\project.yml'); Repos = @() }
  }
  # Opened in the folder that holds the client's repositories (itself in no
  # repository): the same home repository beside them, never the folder.
  $inside = @(Get-ChildItem -LiteralPath $start -Directory -ErrorAction SilentlyContinue |
    Where-Object { -not $_.Name.StartsWith('.') -and (Test-Path -LiteralPath (Join-Path $_.FullName '.git')) -and -not (Test-CoopCheckout $_.FullName) } |
    Sort-Object Name | ForEach-Object { $_.Name })
  if ($inside.Count -ge 2 -and @(Get-CoopChildContracts $start).Count -eq 0) {
    $slug = Get-CoopClientSlug $Client
    $homeRepo = if ($Client) { Join-Path $start ($slug + '-coop') } else { Join-Path $start '<client>-coop' }
    $others = @($inside | Where-Object { $_ -ne (Split-Path -Leaf $homeRepo) })
    return @{ Kind = 'home-repo'; Root = $homeRepo; Path = (Join-Path $homeRepo '.coop\project.yml'); Repos = $others; Parent = $start; Pending = (-not $Client) }
  }
  return @{ Kind = 'folder'; Root = $start; Path = (Join-Path $start '.coop\project.yml'); Repos = @() }
}

# A short, safe slug of the client name for folder names (mirrors clientSlug).
function Get-CoopClientSlug {
  param([string]$Client)
  $slug = ([string]$Client).ToLowerInvariant() -replace '[^a-z0-9]+', '-'
  $slug = $slug.Trim('-')
  if (-not $slug) { $slug = 'client' }
  return $slug
}

# Create the client home repository (folder, `git init`, README and .gitignore
# from templates\client-home) when it does not exist yet. Returns $true on success.
function New-CoopHomeRepository {
  param([string]$Root, [string]$Client)
  if (-not (Test-Path -LiteralPath $Root)) { New-Item -ItemType Directory -Force -Path $Root | Out-Null }
  if (-not (Test-Path -LiteralPath (Join-Path $Root '.git'))) {
    if (-not (Test-Have 'git')) { Coop-Warn 'git is not installed: the home repository folder was created without `git init`'; }
    else {
      & git -C $Root init --quiet 2>$null
      if ($LASTEXITCODE -ne 0) { Coop-Warn "git init failed in $Root"; return $false }
    }
  }
  $readme = Join-Path $Root 'README.md'
  if (-not (Test-Path -LiteralPath $readme)) {
    $template = Join-Path $script:CoopRoot 'templates\client-home\README.md'
    $text = if (Test-Path -LiteralPath $template -PathType Leaf) { [System.IO.File]::ReadAllText($template) } else { "# $(Split-Path -Leaf $Root)`n`nThe coop client home repository for $Client.`n" }
    $text = $text.Replace('<client>', $Client).Replace('<slug>', (Get-CoopClientSlug $Client))
    [System.IO.File]::WriteAllText($readme, $text, (New-Object System.Text.UTF8Encoding($false)))
  }
  # The .gitignore keeps the project file's local backup (.coop\project.yml.bak) out of commits.
  $ignore = Join-Path $Root '.gitignore'
  if (-not (Test-Path -LiteralPath $ignore)) {
    $template = Join-Path $script:CoopRoot 'templates\client-home\gitignore'
    $text = if (Test-Path -LiteralPath $template -PathType Leaf) { [System.IO.File]::ReadAllText($template).Replace("`r`n", "`n") } else { ".coop/*.bak`n" }
    [System.IO.File]::WriteAllText($ignore, $text, (New-Object System.Text.UTF8Encoding($false)))
  }
  return $true
}

function Coop-Confirm {
  param([string]$Prompt = 'Proceed?')
  if ($env:COOP_ASSUME_YES -eq '1') { return $true }
  if ([Console]::IsInputRedirected) { Coop-Warn 'Non-interactive shell; refusing without --yes.'; return $false }
  [Console]::Error.Write("$($script:C_OLIVE)$Prompt$($script:C_RST) [y/N] ")
  $ans = [Console]::In.ReadLine()
  if ($ans -match '^(y|yes)$') { return $true } else { return $false }
}

# Test whether a COOP user profile exists: the per-user file (in the profile dir
# onboarding writes to, so COOP_DIR is honoured) or the machine-level file
# (master plan P1), which stands in for it on a one-user-per-client VM.
function Test-CoopUserProfileMissing {
  if (Test-Path -LiteralPath (Get-CoopUserProfileFile) -PathType Leaf) { return $false }
  return -not (Test-Path -LiteralPath (Get-CoopMachineProfileFile) -PathType Leaf)
}

function Test-CoopOnboardingMissing {
  return (Test-CoopUserProfileMissing) -or -not (Test-Path -LiteralPath (Get-CoopConfigFile) -PathType Leaf)
}

# The launch line for an incomplete profile, naming what is missing: with the
# machine profile (P1) supplying the name, only this user's settings are.
function Get-CoopOnboardingMissingMessage {
  $what = if (Test-CoopUserProfileMissing) { 'user.json or config missing' } else { 'config missing: client platform and settings for this Windows user' }
  return "COOP onboarding is incomplete ($what). Run: coop onboard"
}

# The stamp coop writes the first time an interactive launch hands the Start Here
# menu to coop-tools (master plan FR1): `<profile dir>/first-run`.
function Get-CoopFirstRunStampFile { return (Join-Path (Get-CoopProfileDir) 'first-run') }

# First launch (master plan FR1): a plain `coop` never runs the onboarding wizard
# and nothing here can stop the launch. An incomplete profile gets one line that
# names where the questions now live (the Start Here menu's project item, or
# `coop onboard`). The first interactive launch per profile dir also sets
# COOP_FIRST_RUN=1 so coop-tools opens the Start Here menu once Pi is up; the
# stamp keeps later launches at the plain prompt (`/start` any time).
# $Interactive defaults to the real terminal state; fixtures pass it explicitly.
# -Window is `coop desktop`: a person is about to see the window whatever this
# console's stdin is (the installed package starts coop with no console input),
# so the first launch counts as interactive, and the onboarding line goes out as
# a warning because the window's set-up card is built from the launch warnings.
function Set-CoopFirstRunLaunch {
  param([bool] $Interactive = (-not [Console]::IsInputRedirected), [switch] $Window)
  $script:CoopOnboardRc = 0
  if ($Window) { $Interactive = $true }
  if (Test-CoopOnboardingMissing) {
    if ($Interactive -and -not $Window) {
      Coop-Info 'First run: no COOP profile yet. Pick "Start a client project" in the menu to set your name, or run: coop onboard'
    } else {
      Coop-Warn (Get-CoopOnboardingMissingMessage)
    }
  }
  if (-not $Interactive) { return }
  $stamp = Get-CoopFirstRunStampFile
  if (Test-Path -LiteralPath $stamp -PathType Leaf) { return }
  try {
    $dir = Split-Path -Parent $stamp
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [System.IO.File]::WriteAllText($stamp, ((Get-Date).ToUniversalTime().ToString('o') + "`n"))
  } catch {
    # A read-only profile dir must not block the launch; the menu simply opens again next time.
  }
  $env:COOP_FIRST_RUN = '1'
}

# The name the Windows account shows (its full name, else the user name); off
# Windows the login name. '' when nothing answers.
function Get-CoopAccountDisplayName {
  $login = if ($env:USERNAME) { [string]$env:USERNAME } elseif ($env:USER) { [string]$env:USER } else { '' }
  if ($env:OS -eq 'Windows_NT' -and $login) {
    try {
      $acct = Get-CimInstance -ClassName Win32_UserAccount -Filter "Name='$($login.Replace("'", "''"))' AND LocalAccount=True" -ErrorAction Stop | Select-Object -First 1
      if ($acct -and $acct.FullName -and ([string]$acct.FullName).Trim()) { return ([string]$acct.FullName).Trim() }
    } catch { }
  }
  return $login
}
# The marker the window's first launch leaves when it wrote the default profile
# (<profile>\desktop\profile-defaulted, holding the name); the next window launch
# says so once (Write-CoopProfileDefaultedLine).
function Get-CoopProfileDefaultedFile { return (Join-Path (Get-CoopProfileDir) 'desktop\profile-defaulted') }
# The coop window's first launch (F3; the dev VM, 2026-10-20): no one is at the
# console's keyboard, so the profile questions cannot be asked there. The profile
# is written with the Windows account's name and the default settings, said so on
# the console and, through the marker, in the window's set-up card; `coop
# onboard` changes it any time. $script:CoopOnboardRc as Invoke-CoopMaybeOnboard.
function Invoke-CoopDefaultOnboard {
  $script:CoopOnboardRc = 0
  if (-not (Test-CoopOnboardingMissing)) { return }
  if ($env:COOP_NO_ONBOARD -eq '1') { return }
  $py = Get-CoopPython
  if (-not $py) { Coop-Warn 'python3 required for the COOP profile. Run: coop onboard once python is available.'; return }
  $name = Get-CoopAccountDisplayName
  if (-not $name) { Coop-Warn (Get-CoopOnboardingMissingMessage); return }
  Coop-Info "First launch: writing your COOP profile with the default settings (no keyboard here to ask; Azure sign-in comes later, from: coop onboard --config-only)"
  $onboardArgs = @('onboard', '--name', $name, '--no-sign-in')
  if ($env:COOP_CLIENT_PLATFORM) { $onboardArgs += @('--platform', $env:COOP_CLIENT_PLATFORM) }
  & $py (Join-Path $script:CoopRoot 'scripts\onboard.py') @onboardArgs 2>&1 | Out-Null
  $script:CoopOnboardRc = $LASTEXITCODE
  if ($script:CoopOnboardRc -ne 0 -or (Test-CoopUserProfileMissing)) {
    Coop-Warn "could not write the default COOP profile (onboard.py exited $($script:CoopOnboardRc))" 'run: coop onboard'
    return
  }
  Coop-Ok "COOP calls you $name (your Windows account's name) and uses the default settings; change them any time with: coop onboard"
  try {
    $f = Get-CoopProfileDefaultedFile
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f) | Out-Null
    [System.IO.File]::WriteAllText($f, $name)
  } catch { }
}
# The window launch after the default profile was written: one notice naming the
# name and how to change it (console, and the set-up card through the warn sink).
function Write-CoopProfileDefaultedLine {
  try {
    $f = Get-CoopProfileDefaultedFile
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return }
    $name = ([System.IO.File]::ReadAllText($f)).Trim()
    Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
    if (-not $name) { return }
    $line = "COOP calls you $name, your Windows account's name, with the default settings; change them any time with: coop onboard"
    Coop-Info $line
    if ($null -ne $script:CoopWarnSink) { [void]$script:CoopWarnSink.Add($line) }
  } catch { }
}

# Interactive onboarding wizard (name, communication preference, client platform,
# tenant, integrations). Run by `coop install` and `coop onboard`; the launch
# never calls it (Set-CoopFirstRunLaunch).
function Invoke-CoopMaybeOnboard {
  # Exit code contract for callers: $script:CoopOnboardRc is 0 when onboarding
  # ran (or was legitimately skipped) and the wizard's exit code when it failed.
  $script:CoopOnboardRc = 0
  if (-not (Test-CoopOnboardingMissing)) { return }
  if ([Console]::IsInputRedirected) {
    Coop-Warn (Get-CoopOnboardingMissingMessage)
    return
  }
  if ($env:COOP_NO_ONBOARD -eq '1') { return }
  $py = Get-CoopPython
  if (-not $py) {
    Coop-Warn 'python3 required for onboarding. Run: coop onboard once python is available.'
    return
  }
  Coop-Info "First run: let's set up your COOP profile."
  & $py (Join-Path $script:CoopRoot 'scripts\onboard.py') onboard
  $script:CoopOnboardRc = $LASTEXITCODE
}

# --- Background units (install/update items) ----------------------------------
function Start-CoopJob {
  param([scriptblock]$Sb, [object[]]$JobArgs)
  if ($script:UseThreadJob) { Start-ThreadJob -ScriptBlock $Sb -ArgumentList $JobArgs }
  else {
    Initialize-CoopJobPersistencePath
    Start-Job -ScriptBlock $Sb -ArgumentList $JobArgs
  }
}

# Windows PowerShell 5.1's process-backed jobs keep their startup data under
# %LOCALAPPDATA%\Microsoft\Windows\PowerShell. On a profile that has never
# run a job (a fresh user, or an install whose profile variables point at a new
# folder) that directory does not exist yet, the first job fails with "The
# Persistence Path does not exist" and returns nothing — which is how the first
# install unit (pipx) came back with no result on every fresh profile while pipx
# itself was fine. Create it before the first job. No-op when LOCALAPPDATA is
# unset (pwsh on macOS/Linux) or the directory exists.
function Initialize-CoopJobPersistencePath {
  if (-not $env:LOCALAPPDATA) { return }
  $dir = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\PowerShell'
  if (Test-Path -LiteralPath $dir -PathType Container) { return }
  New-Item -ItemType Directory -Force -Path $dir -ErrorAction SilentlyContinue | Out-Null
}

# Coop-Unit <label> <scriptblock> [args]
#   Runs the scriptblock in a background job (it returns @{ok=<bool>; msg=<string>}).
#   While it runs, the active-item line animates under the overall bar; on completion
#   the bar advances by one and a permanent ✓/! line is printed. NB: the scriptblock
#   runs in a FRESH runspace — it sees none of these functions/variables, so units
#   must be self-contained and take their inputs as arguments.
# Why a finished job produced no result object: the job's failure reason, else
# its first error record, else its state. '' when nothing is known.
function Get-CoopJobFailure($Job) {
  $reason = ''
  try {
    $jobs = @($Job.ChildJobs); if ($jobs.Count -eq 0) { $jobs = @($Job) }
    foreach ($j in $jobs) {
      $r = $j.JobStateInfo.Reason
      if ($r -and $r.Message) { $reason = [string]$r.Message; break }
      foreach ($e in @($j.Error)) { if ($e) { $reason = [string]$e; break } }
      if ($reason) { break }
    }
    if (-not $reason -and $Job.State -and $Job.State -ne 'Completed') { $reason = "job $($Job.State)" }
  } catch { }
  return ($reason -replace '\s+', ' ').Trim()
}

# -Verify: an optional parent-side check run after the job with the job's
# verdict ($ok, $msg); it returns a Coop-UnitResult to replace that verdict, or
# $null to keep it. For a unit whose outcome the parent can observe (pipx
# answers, a file exists), the observation wins over a job that died or
# returned nothing — on Windows PowerShell 5.1 the pipx bootstrap job came back
# empty on machines where pipx then worked (v0.23.5 to v0.29.0).
function Coop-Unit {
  param([string]$Label, [scriptblock]$Work, [object[]]$WorkArgs = @(), [scriptblock]$Verify = $null)
  $sw  = [System.Diagnostics.Stopwatch]::StartNew()
  $job = Start-CoopJob $Work $WorkArgs
  if ((Test-ProgTty) -and $script:ProgActive) {
    $i = 0
    while ($job.State -eq 'Running') {
      $g = $script:SpinFrames[$i % $script:SpinFrames.Count]
      $script:ProgSpinline = (Coop-ProgSpin $g $Label ([int]$sw.Elapsed.TotalSeconds))
      Coop-ProgDraw
      $i++
      Start-Sleep -Milliseconds 120
    }
  } else {
    Coop-Info "$Label…"          # non-console: at least show the slow step started
  }
  # Wait for the job to FINISH before reading it. The TTY branch's poll loop already
  # blocks until completion; the non-TTY branch does not, so without this Receive-Job
  # could read an empty (still-running) result and falsely report failure. Mirrors the
  # `wait "$pid"` in bash coop_unit.
  $null = Wait-Job $job -ErrorAction SilentlyContinue
  $res = $null
  try { $res = Receive-Job $job -ErrorAction SilentlyContinue | Select-Object -Last 1 } catch {}
  $why = if ($null -eq $res) { Get-CoopJobFailure $job } else { '' }
  Remove-Job $job -Force -ErrorAction SilentlyContinue
  if ($null -eq $res) {
    # The job came back with nothing: it never started (a job child that could
    # not load) or died before returning its result. Units are self-contained
    # and idempotent, so run the same unit once more in this process and report
    # THAT result — a working tool must not be reported as a failed step because
    # the job runner broke. Continue, not Stop: a unit's native commands redirect
    # stderr, which under Stop is a terminating error on Windows PowerShell 5.1.
    $ErrorActionPreference = 'Continue'
    try { $res = & $Work @WorkArgs | Select-Object -Last 1 } catch { $res = $null; if (-not $why) { $why = ([string]$_.Exception.Message -replace '\s+', ' ').Trim() } }
  }
  $ok = $false; $msg = $Label
  if ($null -ne $res) {
    if ($res.PSObject.Properties.Name -contains 'ok')  { $ok  = [bool]$res.ok }
    if ($res.PSObject.Properties.Name -contains 'msg') { $msg = [string]$res.msg }
  } else {
    # A bare label told nobody anything; name what the job reported.
    $msg = if ($why) { "$Label (the step returned no result: $why)" } else { "$Label (the step returned no result)" }
  }
  if ($null -ne $Verify) {
    $v = $null
    try { $v = & $Verify $ok $msg } catch { }
    if ($null -ne $v -and ($v.PSObject.Properties.Name -contains 'ok')) {
      $ok = [bool]$v.ok
      if (($v.PSObject.Properties.Name -contains 'msg') -and $v.msg) { $msg = [string]$v.msg }
    }
  }
  $script:ProgDone++
  $script:ProgSpinline = ''
  # Callers that need a truthful aggregate result read this after each unit.
  # Do not emit a Boolean: that would pollute command output and job results.
  $script:CoopUnitLastOk = $ok
  if ($ok) { Coop-Ok $msg } else { Coop-Warn $msg }
}

# Run a sibling coop script (sync/doctor) in a CHILD process so its `exit` cannot
# abort the caller. Returns the child's exit code.
# The child is pwsh when PATH has it, else the host running this script (its
# own executable, which exists whatever PATH says: the coop window package
# starts coop.ps1 with a PATH of its own). A child that could not start is a
# failure (1), never a stale $LASTEXITCODE.
function Invoke-CoopScript {
  param([string]$ScriptPath, [string[]]$ScriptArgs = @())
  $psExe = $null
  if (Get-Command pwsh -ErrorAction SilentlyContinue) { $psExe = 'pwsh' }
  if (-not $psExe) { try { $psExe = (Get-Process -Id $PID -ErrorAction Stop).Path } catch { $psExe = $null } }
  if (-not $psExe) { $psExe = 'powershell' }
  $global:LASTEXITCODE = $null
  try {
    & $psExe -NoProfile -ExecutionPolicy Bypass -File $ScriptPath @ScriptArgs
  } catch {
    Coop-Warn "could not run $(Split-Path -Leaf $ScriptPath): $($_.Exception.Message)"
    return 1
  }
  if ($null -eq $LASTEXITCODE) { return 1 }
  return $LASTEXITCODE
}

# --- Profile redirection (isolated installs) ----------------------------------
# A second coop can run isolated from the real install by redirecting HOME /
# USERPROFILE / LOCALAPPDATA / APPDATA at a sandbox folder (the acceptance
# harness and the VM runbooks do this). Everything keyed off those variables
# already lands in the sandbox, but two install steps used to ignore them: the
# Start Menu / Desktop shortcuts came from the Windows shell folders and the
# launcher dir went onto the persistent user PATH in the registry — so a sandbox
# install rewrote the real user's shortcuts (pointing them at the sandbox) and
# grew the real user PATH. Test-CoopProfileRedirected tells the two apart by
# comparing the profile in use (USERPROFILE, else $HOME) with the profile Windows
# registered for this account (.NET's UserProfile special folder, which does not
# follow the environment). Off Windows the same comparison runs against .NET's
# notion of the home directory, so the helpers behave identically in tests.
function Get-CoopProfileInUse {
  if ($env:USERPROFILE) { return [string]$env:USERPROFILE }
  return [string]$HOME
}
function Get-CoopRegisteredProfile {
  try { return [string][Environment]::GetFolderPath('UserProfile') } catch { return '' }
}
# Paths compare through ConvertTo-CoopComparablePath (one separator, no
# trailing one, case folded): a sandbox is never a case-variant of the real
# profile.
function Test-CoopPathInside {
  param([string]$Path, [string]$Root)
  $p = ConvertTo-CoopComparablePath $Path
  $r = ConvertTo-CoopComparablePath $Root
  if (-not $p -or -not $r) { return $false }
  return ($p -eq $r) -or $p.StartsWith($r + '/')
}
function Test-CoopProfileRedirected {
  $registered = ConvertTo-CoopComparablePath (Get-CoopRegisteredProfile)
  $inUse = ConvertTo-CoopComparablePath (Get-CoopProfileInUse)
  if (-not $registered -or -not $inUse) { return $false }
  return ($registered -ne $inUse)
}
# The account's registered roaming AppData folder (where the real Start Menu
# lives). NOT [Environment]::GetFolderPath('ApplicationData'): the shell expands
# the registered "%USERPROFILE%\AppData\Roaming" against the CURRENT environment,
# so under a redirected USERPROFILE it points into the sandbox, and when that
# folder does not exist yet .NET falls back to the APPDATA variable itself — both
# make a redirected APPDATA look registered. Read the raw "User Shell Folders"
# value instead and expand %USERPROFILE% against the registered profile. Off
# Windows (or without the value) it is <registered profile>\AppData\Roaming.
function Get-CoopRegisteredRoaming {
  $registered = Get-CoopRegisteredProfile
  $fallback = if ($registered) { Join-Path $registered 'AppData\Roaming' } else { '' }
  if ($env:OS -ne 'Windows_NT') { return $fallback }
  try {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders')
    if (-not $key) { return $fallback }
    $raw = [string]$key.GetValue('AppData', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $key.Close()
    if (-not $raw) { return $fallback }
    $token = '%USERPROFILE%'
    $idx = $raw.IndexOf($token, [StringComparison]::OrdinalIgnoreCase)
    if ($idx -ge 0 -and $registered) { $raw = $raw.Substring(0, $idx) + $registered + $raw.Substring($idx + $token.Length) }
    $expanded = [Environment]::ExpandEnvironmentVariables($raw)
    if ($expanded -and [System.IO.Path]::IsPathRooted($expanded)) { return $expanded }
    return $fallback
  } catch { return $fallback }
}
# Where the "coop" shortcuts live, Start Menu first, then Desktop. A normal
# install uses the Windows shell folders (they follow a OneDrive-redirected
# Desktop); an isolated one uses the redirected profile's own Desktop and the
# Start Menu under its roaming AppData (APPDATA when it was redirected too,
# else <profile>\AppData\Roaming), so nothing lands on the real profile. A
# sandbox may itself sit under the real profile (C:\Users\me\sandbox), so the
# APPDATA test is "is it still the account's registered roaming folder", not
# "is it under the real profile".
function Get-CoopShortcutDirs {
  if (Test-CoopProfileRedirected) {
    $profileDir = Get-CoopProfileInUse
    $appData = ConvertTo-CoopComparablePath ([string]$env:APPDATA)
    $roaming = if ($appData -and ($appData -ne (ConvertTo-CoopComparablePath (Get-CoopRegisteredRoaming)))) {
      [string]$env:APPDATA
    } else {
      Join-Path $profileDir 'AppData\Roaming'
    }
    return @((Join-Path $roaming 'Microsoft\Windows\Start Menu\Programs'), (Join-Path $profileDir 'Desktop'))
  }
  $dirs = @()
  foreach ($folder in @('Programs', 'Desktop')) {
    $d = try { [string][Environment]::GetFolderPath($folder) } catch { '' }
    if ($d) { $dirs += $d }
  }
  return $dirs
}

# The command line a desktop shortcut runs. WindowStyle stays 1 (a normal
# window) at the call site, so a failed launch is a visible console. No
# -NoExit: once the window is up, coop.ps1 exits 0 and the console closes.
function Get-CoopDesktopShortcutArguments {
  param(
    [string]$Launcher,
    [switch]$Window
  )
  $text = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$Launcher`""
  if ($Window) { $text = $text + ' desktop' }
  return $text
}

# The double-click launchers (master plan D1m: the icon is the front door).
# "coop" opens the window once the window runtime is installed (or the installed
# package wrote its own "coop" shortcut, which is left alone) and the terminal
# until then; "coop (terminal)" always opens the terminal, for daily terminal
# work. Both run bin\coop-desktop.ps1 in a console so the launch checks show and
# stay readable on an error. Same folders either way (Get-CoopShortcutDirs); an
# isolated install keeps them inside its profile. Best-effort: returns $true when
# a shortcut was written. -OnlyIfPresent (update) refreshes only what exists.
function Set-CoopDesktopShortcuts {
  param([switch]$OnlyIfPresent)
  if ($env:OS -ne 'Windows_NT') { return $false }
  $desktopLauncher = Join-Path $script:CoopRoot 'bin\coop-desktop.ps1'
  if (-not (Test-Path -LiteralPath $desktopLauncher)) { return $false }
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $icon  = Join-Path $script:CoopRoot 'themes\coop.ico'
  $window = Test-CoopWindowAvailable
  $ws = New-Object -ComObject WScript.Shell
  $wrote = $false
  foreach ($dir in (Get-CoopShortcutDirs)) {
    if (-not $dir) { continue }
    $main = Join-Path $dir 'coop.lnk'
    $terminal = Join-Path $dir 'coop (terminal).lnk'
    $legacyWindow = Join-Path $dir 'coop (window).lnk'
    $present = (Test-Path -LiteralPath $main) -or (Test-Path -LiteralPath $terminal) -or (Test-Path -LiteralPath $legacyWindow)
    if ($OnlyIfPresent -and -not $present) { continue }
    # A fresh sandbox profile has no Desktop / Start Menu folder yet.
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    # "coop": the window when there is one, else the terminal. The installed
    # window package (D1c) writes a "coop" shortcut that starts its own exe;
    # that one belongs to its installer and stays.
    # Under -OnlyIfPresent a removed "coop" stays removed (the older "coop
    # (window)" folds into it, so that one still counts as present).
    $keepMain = (-not $OnlyIfPresent) -or (Test-Path -LiteralPath $main) -or (Test-Path -LiteralPath $legacyWindow)
    $sc = $ws.CreateShortcut($main)
    $packaged = (Test-Path -LiteralPath $main) -and $sc.TargetPath -and ($sc.TargetPath -notlike '*powershell.exe')
    if ($keepMain -and -not $packaged) {
      $sc.TargetPath       = $psExe
      $sc.Arguments        = Get-CoopDesktopShortcutArguments -Launcher $desktopLauncher -Window:$window
      $sc.WorkingDirectory = $HOME
      $sc.Description      = if ($window) { 'coop - the Cooptimize analytics agent, in a window' } else { 'coop - the Cooptimize analytics agent' }
      $sc.WindowStyle      = 1
      # ',0' = explicit icon index; some shells show a generic icon without it.
      if (Test-Path -LiteralPath $icon) { $sc.IconLocation = "$icon,0" }
      $sc.Save()
      $wrote = $true
    }
    # "coop (terminal)": always the terminal.
    $tc = $ws.CreateShortcut($terminal)
    $tc.TargetPath       = $psExe
    $tc.Arguments        = Get-CoopDesktopShortcutArguments -Launcher $desktopLauncher
    $tc.WorkingDirectory = $HOME
    $tc.Description      = 'coop - the Cooptimize analytics agent, in a terminal'
    $tc.WindowStyle      = 1
    if (Test-Path -LiteralPath $icon) { $tc.IconLocation = "$icon,0" }
    $tc.Save()
    $wrote = $true
    # The older "coop (window)" shortcut this script wrote is folded into "coop";
    # the package's own (an exe target) stays.
    if (Test-Path -LiteralPath $legacyWindow) {
      $lc = $ws.CreateShortcut($legacyWindow)
      if (-not $lc.TargetPath -or ($lc.TargetPath -like '*powershell.exe')) { Remove-Item -LiteralPath $legacyWindow -Force -ErrorAction SilentlyContinue }
    }
  }
  return $wrote
}

# The window runtime is on this profile (Electron's binary in ~/.coop/desktop), or
# this coop is the installed window package's own snapshot (D1d): "coop" opens the window.
function Test-CoopWindowAvailable {
  if ($script:CoopBundledRuntime) { return $true }
  try { return [bool](Get-CoopDesktopElectronExe) } catch { return $false }
}

# After the first `coop desktop` installed the window runtime (master plan D1b,
# D1m): "coop" now opens the window and "coop (terminal)" the terminal, in the
# folders that already have a "coop" shortcut (the install wrote it) or, with
# none, both folders. Best-effort: returns $true when a shortcut was written.
function Set-CoopWindowShortcut {
  param([switch]$OnlyIfPresent)
  if ($env:OS -ne 'Windows_NT') { return $false }
  return (Set-CoopDesktopShortcuts -OnlyIfPresent:$OnlyIfPresent)
}

# --- coop desktop: the window's runtime (master plan D1b) ---------------------
# The window's code is desktop\ in this repo, loaded in place like the
# extensions. It runs on Electron, pinned in the release manifest
# (desktop.electron), with pdf.js beside it (desktop.pdfjs, the pdfjs-dist
# package that reads attached PDFs in a child process); both install from the
# shipped lockfile (config\desktop-lock.json; regenerate with
# `node desktop/scripts/runtime-lock.mjs generate` after a pin bump) into its own
# tree, <profile dir>\desktop\runtime. That tree is not Pi's extension tree and
# not a global npm install: `coop desktop` installs it on first use, `coop sync`
# refreshes it only where it already exists, and uninstall removes it. The
# window's own data (settings, Chromium cache) lives beside it in
# <profile dir>\desktop\data, so a redirected sandbox profile keeps both.
function Get-CoopDesktopDir { return (Join-Path (Get-CoopProfileDir) 'desktop') }
function Get-CoopDesktopRuntimeDir { return (Join-Path (Get-CoopDesktopDir) 'runtime') }
function Get-CoopDesktopDataDir { return (Join-Path (Get-CoopDesktopDir) 'data') }
function Get-CoopDesktopElectronPin { return (Coop-ManifestGet -Key 'desktop.electron') }
function Get-CoopDesktopPdfjsPin { return (Coop-ManifestGet -Key 'desktop.pdfjs') }

# The pdf.js version installed in the runtime tree; '' when absent.
function Get-CoopDesktopPdfjsVersion {
  $f = Join-Path (Get-CoopDesktopRuntimeDir) 'node_modules\pdfjs-dist\package.json'
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return '' }
  try { return ([string]((Get-Content -LiteralPath $f -Raw | ConvertFrom-Json).version)).Trim() } catch { return '' }
}

# The Electron version installed in the runtime tree; '' when absent.
function Get-CoopDesktopElectronVersion {
  $f = Join-Path (Get-CoopDesktopRuntimeDir) 'node_modules\electron\package.json'
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return '' }
  try { return ([string]((Get-Content -LiteralPath $f -Raw | ConvertFrom-Json).version)).Trim() } catch { return '' }
}

# The Electron executable the package's path.txt names under dist\; '' until the
# binary is there.
function Get-CoopDesktopElectronExe {
  $pkg = Join-Path (Get-CoopDesktopRuntimeDir) 'node_modules\electron'
  $pathTxt = Join-Path $pkg 'path.txt'
  if (-not (Test-Path -LiteralPath $pathTxt -PathType Leaf)) { return '' }
  $rel = ''
  try { $rel = ([System.IO.File]::ReadAllText($pathTxt)).Trim() } catch { return '' }
  if (-not $rel -or $rel.Contains('..')) { return '' }
  $exe = Join-Path (Join-Path $pkg 'dist') $rel
  if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
  return ''
}

# 'missing' (never installed), 'current' (both pins, from the shipped lock, with
# Electron's binary) or 'stale' (installed, but not this release's runtime, or
# half installed).
function Get-CoopDesktopRuntimeState {
  $dir = Get-CoopDesktopRuntimeDir
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { return 'missing' }
  $pin = Get-CoopDesktopElectronPin
  if (-not $pin -or (Get-CoopDesktopElectronVersion) -ne $pin) { return 'stale' }
  if (-not (Get-CoopDesktopElectronExe)) { return 'stale' }
  $pdfPin = Get-CoopDesktopPdfjsPin
  if (-not $pdfPin -or (Get-CoopDesktopPdfjsVersion) -ne $pdfPin) { return 'stale' }
  $lock = Join-Path $script:CoopRoot 'config\desktop-lock.json'
  if ((Get-CoopFileSha256 $lock) -ne (Get-CoopFileSha256 (Join-Path $dir 'package-lock.json'))) { return 'stale' }
  return 'current'
}

# Install (or refresh) the runtime tree from the shipped lock: `npm ci` with no
# lifecycle scripts and no optional packages (pdf.js's canvas serves rendering
# only), then Electron's own install.js, which downloads the binary for this
# machine and checks it against the checksums.json inside the locked package
# (Electron 44 has no install script of its own). Returns $true when the tree
# is current afterwards. A running window holds electron.exe open, so a refresh
# then fails and says to close it.
function Install-CoopDesktopRuntime {
  $pin = Get-CoopDesktopElectronPin
  $pdfPin = Get-CoopDesktopPdfjsPin
  $lock = Join-Path $script:CoopRoot 'config\desktop-lock.json'
  if (-not $pin -or -not $pdfPin -or -not (Test-Path -LiteralPath $lock -PathType Leaf)) {
    Coop-Warn 'this coop release does not pin the window runtime' 'run: coop update'
    return $false
  }
  if (-not (Test-Have 'node')) { Coop-Warn 'the coop window needs Node.js' 'run: coop install'; return $false }
  $npm = Get-CoopWorkingNpm
  if (-not $npm) { Coop-Warn 'the coop window needs a working npm' 'run: coop install'; return $false }
  $dir = Get-CoopDesktopRuntimeDir
  try {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $pkgJson = "{`n  `"name`": `"coop-desktop-runtime`",`n  `"private`": true,`n  `"dependencies`": {`n    `"electron`": `"$pin`",`n    `"pdfjs-dist`": `"$pdfPin`"`n  }`n}`n"
    [System.IO.File]::WriteAllText((Join-Path $dir 'package.json'), $pkgJson)
    Copy-Item -LiteralPath $lock -Destination (Join-Path $dir 'package-lock.json') -Force
  } catch {
    Coop-Warn "could not prepare $dir`: $($_.Exception.Message)"
    return $false
  }
  Coop-Info "installing the coop window runtime (Electron $pin and pdf.js $pdfPin, about 150 MB to download and 400 MB on disk) into $dir"
  $previousEap = $ErrorActionPreference
  $out = @()
  $rc = 1
  Push-Location -LiteralPath $dir
  try {
    # Native stderr (npm notices, the download progress) is a NativeCommandError
    # under Windows PowerShell 5.1 when redirected; the exit code is the signal.
    $ErrorActionPreference = 'Continue'
    $out = @(& $npm ci --ignore-scripts --omit=optional --no-audit --no-fund 2>&1)
    $rc = $LASTEXITCODE
    if ($rc -eq 0) {
      $out = @(& node (Join-Path $dir 'node_modules\electron\install.js') 2>&1)
      $rc = $LASTEXITCODE
    }
  } catch { $rc = 1 } finally { $ErrorActionPreference = $previousEap; Pop-Location }
  if ($rc -ne 0 -or (Get-CoopDesktopRuntimeState) -ne 'current') {
    $detail = ((@($out | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ }) | Select-Object -Last 6) -join ' | ')
    Coop-Warn ("could not install the coop window runtime{0}" -f $(if ($detail) { ": $detail" } else { '' })) 'close every coop window, then run: coop sync'
    return $false
  }
  Coop-Ok "coop window runtime ready: Electron $pin, pdf.js $pdfPin"
  return $true
}

# Pi's JavaScript entry (the package's bin.pi under the npm global root), which
# the window runs as `node <entry> --mode rpc`. The same package `pi` on PATH
# runs; '' when it is not found.
function Get-CoopPiEntry {
  # Get-CoopNpmGlobalRoots' order, asked lazily: npm's own `root -g` (a node
  # start) only when the roots known without it do not hold Pi. With
  # npm_config_prefix set, npm answers from it, so that root comes first.
  $known = @()
  $bundledRoot = Get-CoopBundledNpmRoot
  if ($bundledRoot) { $known += $bundledRoot }
  if ($env:npm_config_prefix -and $env:npm_config_prefix.Trim()) {
    $p = $env:npm_config_prefix.Trim()
    if ($env:OS -eq 'Windows_NT') { $known += (Join-Path $p 'node_modules') } else { $known += (Join-Path $p 'lib/node_modules') }
  }
  foreach ($root in $known) {
    $entry = Get-CoopPiEntryIn $root
    if ($entry) { return $entry }
  }
  foreach ($root in (Get-CoopNpmGlobalRoots)) {
    if ($known -contains $root) { continue }
    $entry = Get-CoopPiEntryIn $root
    if ($entry) { return $entry }
  }
  return ''
}
function Get-CoopPiEntryIn([string]$root) {
  $pkgDir = Join-Path $root '@earendil-works\pi-coding-agent'
  $pkgJson = Join-Path $pkgDir 'package.json'
  if (-not (Test-Path -LiteralPath $pkgJson -PathType Leaf)) { return '' }
  $bin = ''
  try {
    $pkg = Get-Content -LiteralPath $pkgJson -Raw | ConvertFrom-Json
    if ($pkg.bin -is [string]) { $bin = [string]$pkg.bin }
    elseif ($pkg.bin -and $pkg.bin.PSObject.Properties['pi']) { $bin = [string]$pkg.bin.pi }
  } catch { return '' }
  if (-not $bin) { return '' }
  $entry = [System.IO.Path]::GetFullPath((Join-Path $pkgDir $bin))
  if (Test-Path -LiteralPath $entry -PathType Leaf) { return $entry }
  return ''
}
