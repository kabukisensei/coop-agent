#!/usr/bin/env pwsh
# `--help` and a flag a lifecycle command does not know never run the command:
# coop install / update / sync / uninstall print their usage and stop, exit 0
# for -h / --help / -? and exit 2 for an unknown flag, before any tool is
# started or any file is written. Each script runs directly and through
# bin/coop.ps1, in a sandbox profile whose PATH holds recorders for every tool
# the scripts start (npm, pipx, pi, git, node, python, az, winget, fab): a run
# that got past the flags leaves a line in the recorder or a file in the
# sandbox. Every flag the scripts know, including the ones only coop itself
# passes (--unattended, --prereqs auto), still gets past the parser. Offline;
# temp dirs only.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-lifecycle-flags-' + [guid]::NewGuid().ToString('N'))
$names = @('PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'COOP_DIR', 'COOP_MACHINE_DIR', 'COOP_AGENT_DIR',
  'PI_CODING_AGENT_DIR', 'PIPX_HOME', 'PIPX_BIN_DIR', 'NO_COLOR', 'COOP_SKIP_AZ', 'COOP_NO_ONBOARD', 'COOP_NO_MODEL_LOGIN',
  'COOP_ASSUME_YES', 'COOP_CLIENT_PLATFORM', 'COOP_MCP_CONFIG', 'COOP_PROJECT_YML', 'COOP_FABRIC_MCP_TOKEN',
  'COOP_STANDARDS_ROOT', 'COOP_STANDARDS_STATE', 'COOP_STANDARDS_SNAPSHOT_ROOT', 'COOP_SHORTCUT', 'COOP_BOOT_LOG', 'COOP_BOOT_STATUS')
$saved = Save-Env $names
try {
  $sandbox = New-SandboxHome (Join-Path $t 'home')
  $bin = Join-Path $t 'bin'
  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  $calls = Join-Path $t 'calls.log'
  # What an unknown flag used to remove or overwrite: this account's launcher and agent folder.
  $launcherDir = Join-Path $sandbox 'AppData\Local\coop\bin'
  $agent = Join-Path $sandbox '.coop\agent'
  New-Item -ItemType Directory -Force -Path $launcherDir, $agent | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $launcherDir 'coop.cmd'), "@echo off`r`n")
  [System.IO.File]::WriteAllText((Join-Path $agent 'settings.json'), '{}')

  foreach ($tool in @('npm', 'npx', 'pipx', 'pi', 'git', 'node', 'python', 'python3', 'py', 'az', 'winget', 'fab', 'gh', 'curl')) {
    Write-Shim $tool "echo `"$tool `$*`" >> `"$calls`"`nexit 1" "echo $tool %*>>`"$calls`"`r`nexit /b 1"
  }
  foreach ($n in $names) { if ($n -ne 'PATH') { [Environment]::SetEnvironmentVariable($n, $null) } }
  $env:HOME = $sandbox; $env:USERPROFILE = $sandbox
  $env:LOCALAPPDATA = Join-Path $sandbox 'AppData\Local'; $env:APPDATA = Join-Path $sandbox 'AppData\Roaming'
  $env:COOP_MACHINE_DIR = Join-Path $t 'machine'
  $env:PIPX_HOME = Join-Path $t 'pipx-home'; $env:PIPX_BIN_DIR = Join-Path $t 'pipx-bin'
  $env:NO_COLOR = '1'; $env:COOP_SKIP_AZ = '1'; $env:COOP_NO_ONBOARD = '1'; $env:COOP_NO_MODEL_LOGIN = '1'
  if ($isWindowsHost) { $env:PATH = $bin + ';' + $saved['PATH'] }
  else { $env:PATH = $bin + ':' + (Split-Path -Parent $psExe) + ':/usr/bin:/bin' }

  # PowerShell writes its own first-start files into a new profile (its startup
  # and module caches): start it once here, and leave its folders out of the listing.
  $null = & $psExe -NoLogo -NoProfile -NonInteractive -Command 'exit 0' 2>&1
  function Get-SandboxListing {
    $rows = @(Get-ChildItem -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -ne $calls -and $_.FullName -notmatch '(?i)[\\/]powershell([\\/]|$)' } | ForEach-Object { $_.FullName } | Sort-Object)
    return ($rows -join "`n")
  }
  # One child of this PowerShell with stdin closed (a confirmation can never wait)
  # and a deadline (a run that got past the flags is stopped, not waited out).
  function Invoke-Lifecycle([string]$File, [string[]]$FileArgs) {
    Remove-Item -LiteralPath $calls -Force -ErrorAction SilentlyContinue
    $before = Get-SandboxListing
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $psExe
    $psi.Arguments = "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$File`" " + ($FileArgs -join ' ')
    $psi.UseShellExecute = $false; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.StandardInput.Close()
    $outTask = $proc.StandardOutput.ReadToEndAsync(); $errTask = $proc.StandardError.ReadToEndAsync()
    $ended = $proc.WaitForExit(120000)
    if (-not $ended) { try { $proc.Kill() } catch { } }
    $text = ''
    if ($ended) { $text = [string]$outTask.Result + [string]$errTask.Result }
    $ran = ''
    if (Test-Path -LiteralPath $calls) { $ran = [System.IO.File]::ReadAllText($calls) }
    $rc = -1
    if ($ended) { $rc = $proc.ExitCode }
    return [pscustomobject]@{ Ended = $ended; Rc = $rc; Out = $text; Ran = $ran; Same = ($before -ceq (Get-SandboxListing)) }
  }
  # $Tools: the recorder lines that would mean the command itself ran. The
  # scripts run directly start nothing at all; bin/coop.ps1 may ask npm for its
  # prefix before it dispatches, as it does for every command.
  # -HostMayAnswer is for `-?` alone: PowerShell reads `-?` as its own help
  # switch in some hosts and may answer it before the script sees it (its own
  # help text, exit 0). Either way the command must not run; when the script did
  # see the flag (it printed anything of coop's), the line must be coop's usage.
  function Test-Stopped([string]$Label, $Run, [int]$Rc, [string]$Usage, [string]$Tools = '.', [switch]$HostMayAnswer) {
    $bad = @()
    if (-not $Run.Ended) { $bad += 'it did not end within two minutes' }
    if ($Run.Rc -ne $Rc) { $bad += "exit $($Run.Rc), expected $Rc" }
    $hostAnswered = ($HostMayAnswer -and -not $Run.Out.Contains('coop'))
    if (-not $hostAnswered -and -not $Run.Out.Contains($Usage)) { $bad += "no usage line '$Usage'" }
    if ($Run.Out.Contains('ignoring unknown flag')) { $bad += 'it ignored the flag and went on' }
    if ($Run.Ran -match $Tools) { $bad += "it started: $(($Run.Ran -split "`r?`n" | Where-Object { $_ }) -join '; ')" }
    if (-not $Run.Same) { $bad += 'it changed files in the sandbox profile' }
    if ($bad.Count -eq 0) { Ok $Label } else { Ko "$Label -- $($bad -join '; ')" $Run.Out }
  }

  $install = Join-Path $root 'scripts\install.ps1'
  $update = Join-Path $root 'scripts\update.ps1'
  $sync = Join-Path $root 'scripts\sync.ps1'
  $uninstall = Join-Path $root 'scripts\uninstall.ps1'
  $coop = Join-Path $root 'bin\coop.ps1'
  $usage = @{ install = 'Usage: coop install'; update = 'Usage: coop update'; sync = 'Usage: coop sync'; uninstall = 'Usage: coop uninstall' }

  Write-Host '-> help prints the usage and exits 0; nothing is started, nothing is written'
  foreach ($flag in @('--help', '-h', '-?')) {
    $own = ($flag -eq '-?')
    Test-Stopped "install.ps1 $flag" (Invoke-Lifecycle $install @($flag)) 0 $usage.install -HostMayAnswer:$own
    Test-Stopped "update.ps1 $flag" (Invoke-Lifecycle $update @($flag)) 0 $usage.update -HostMayAnswer:$own
    Test-Stopped "sync.ps1 $flag" (Invoke-Lifecycle $sync @($flag)) 0 $usage.sync -HostMayAnswer:$own
    Test-Stopped "uninstall.ps1 $flag" (Invoke-Lifecycle $uninstall @($flag)) 0 $usage.uninstall -HostMayAnswer:$own
  }
  # The scripts' own reading of -? (no host in between): the flag handed over as a value.
  foreach ($pair in @(@($install, $usage.install), @($update, $usage.update), @($sync, $usage.sync), @($uninstall, $usage.uninstall))) {
    # Windows PowerShell 5.1 turns a native command's stderr lines into error records, which
    # throw under 'Stop' (the usage text goes to stderr): read them under 'Continue'.
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $text = (& $psExe -NoLogo -NoProfile -NonInteractive -Command "`$f = @('-?'); & '$($pair[0])' @f; exit `$LASTEXITCODE" 2>&1 | Out-String)
    $helpRc = $LASTEXITCODE
    $ErrorActionPreference = $eap
    if ($helpRc -eq 0 -and $text.Contains($pair[1])) { Ok "$(Split-Path -Leaf $pair[0]) reads -? as help when it is handed the flag" }
    else { Ko "$(Split-Path -Leaf $pair[0]) must read -? as help (exit $helpRc)" $text }
  }
  Test-Stopped 'install.ps1 --force --yes --help (help after other flags)' (Invoke-Lifecycle $install @('--force', '--yes', '--help')) 0 $usage.install
  Test-Stopped 'install.ps1 --prereqs --help (help where a value was expected)' (Invoke-Lifecycle $install @('--prereqs', '--help')) 0 $usage.install
  Test-Stopped 'update.ps1 --check --help' (Invoke-Lifecycle $update @('--check', '--help')) 0 $usage.update
  Test-Stopped 'uninstall.ps1 --yes --help' (Invoke-Lifecycle $uninstall @('--yes', '--help')) 0 $usage.uninstall

  Write-Host '-> an unknown flag prints the usage and exits 2; nothing is started, nothing is written'
  foreach ($case in @(
    @{ Argv = @('--prereqs'); Message = 'missing value for --prereqs' }
    @{ Argv = @('--prereqs', '--force'); Message = 'missing value for --prereqs' }
    @{ Argv = @('--prereqs', 'bogus'); Message = "--prereqs takes one value: auto (got 'bogus')" }
    @{ Argv = @('--prereqs', 'AUTO'); Message = "--prereqs takes one value: auto (got 'AUTO')" }
    @{ Argv = @('--prereqs=bogus'); Message = "--prereqs takes one value: auto (got 'bogus')" }
    @{ Argv = @('--platform'); Message = 'missing value for --platform' }
    @{ Argv = @('--platform', '--yes'); Message = 'missing value for --platform' }
    @{ Argv = @('--platform='); Message = 'missing value for --platform' }
    @{ Argv = @('--platform', 'bogus'); Message = "--platform takes one value: fabric, azure_sql or both (got 'bogus')" }
    @{ Argv = @('--platform=FABRIC'); Message = "--platform takes one value: fabric, azure_sql or both (got 'FABRIC')" }
  )) {
    $label = "install.ps1 $($case.Argv -join ' ')"
    $r = Invoke-Lifecycle $install $case.Argv
    Test-Stopped $label $r 2 $usage.install
    if ($r.Out.Contains($case.Message)) { Ok "$label explains the value error" } else { Ko "$label must say '$($case.Message)'" $r.Out }
  }
  $r = Invoke-Lifecycle $install @('--frce')
  Test-Stopped 'install.ps1 --frce' $r 2 $usage.install
  if ($r.Out.Contains("unknown flag '--frce'")) { Ok 'install.ps1 names the flag it does not know' } else { Ko 'install.ps1 must name the unknown flag' $r.Out }
  Test-Stopped 'install.ps1 --yes extra (a stray word)' (Invoke-Lifecycle $install @('--yes', 'extra')) 2 $usage.install
  $r = Invoke-Lifecycle $update @('--chek')
  Test-Stopped 'update.ps1 --chek (a mistyped --check never updates)' $r 2 $usage.update
  if ($r.Out.Contains("unknown flag '--chek'")) { Ok 'update.ps1 names the flag it does not know' } else { Ko 'update.ps1 must name the unknown flag' $r.Out }
  Test-Stopped 'update.ps1 --yes --bogus' (Invoke-Lifecycle $update @('--yes', '--bogus')) 2 $usage.update
  Test-Stopped 'sync.ps1 --force (sync takes no flags)' (Invoke-Lifecycle $sync @('--force')) 2 $usage.sync
  $r = Invoke-Lifecycle $uninstall @('--keep-tool', '--yes')
  Test-Stopped 'uninstall.ps1 --keep-tool --yes (a mistyped --keep-tools never removes the tools)' $r 2 $usage.uninstall
  if ((Test-Path -LiteralPath (Join-Path $launcherDir 'coop.cmd')) -and (Test-Path -LiteralPath (Join-Path $agent 'settings.json'))) { Ok 'the launcher and the agent folder are still there' }
  else { Ko 'uninstall.ps1 --keep-tool --yes removed this account''s coop' $r.Out }

  Write-Host '-> every flag the scripts know still gets past the parser (the error names only the unknown one)'
  $r = Invoke-Lifecycle $install @('--force', '--edge', '--no-fabric', '--no-prereqs', '--prereqs', 'auto', '--prereqs=auto', '--platform', 'fabric', '--platform=both', '--unattended', '--yes', '-y', '--zz-last')
  Test-Stopped 'install.ps1 with every known flag, then --zz-last' $r 2 $usage.install
  if ($r.Out.Contains("unknown flag '--zz-last'") -and -not ($r.Out -match "unknown flag '(?!--zz-last)")) { Ok 'install.ps1 knows --force --edge --no-fabric --no-prereqs --prereqs auto --prereqs=auto --platform <v> --platform=<v> --unattended --yes -y' }
  else { Ko 'install.ps1 rejected a flag it knows' $r.Out }
  $r = Invoke-Lifecycle $update @('--no-fabric', '--yes', '-y', '--check', '--pi-latest', '--edge', '--zz-last')
  Test-Stopped 'update.ps1 with every known flag, then --zz-last' $r 2 $usage.update
  if ($r.Out.Contains("unknown flag '--zz-last'") -and -not ($r.Out -match "unknown flag '(?!--zz-last)")) { Ok 'update.ps1 knows --no-fabric --yes -y --check --pi-latest --edge' }
  else { Ko 'update.ps1 rejected a flag it knows' $r.Out }
  if ($r.Out.Contains('--pi-latest is deprecated')) { Ok 'update.ps1 --pi-latest still warns that it is deprecated' } else { Ko 'update.ps1 --pi-latest must keep its deprecation warning' $r.Out }
  $r = Invoke-Lifecycle $uninstall @('--keep-tools', '--yes', '-y', '--zz-last')
  Test-Stopped 'uninstall.ps1 with every known flag, then --zz-last' $r 2 $usage.uninstall
  if ($r.Out.Contains("unknown flag '--zz-last'") -and -not ($r.Out -match "unknown flag '(?!--zz-last)")) { Ok 'uninstall.ps1 knows --keep-tools --yes -y' }
  else { Ko 'uninstall.ps1 rejected a flag it knows' $r.Out }

  Write-Host '-> the same through bin/coop.ps1 (what coop.cmd runs)'
  $ranIt = '(?m)^(pipx|winget|git|pi|az|fab|node|python|python3|py|npx|gh|curl) |^npm (?!prefix -g)'
  Test-Stopped 'coop install --help' (Invoke-Lifecycle $coop @('install', '--help')) 0 $usage.install $ranIt
  Test-Stopped 'coop install -h' (Invoke-Lifecycle $coop @('install', '-h')) 0 $usage.install $ranIt
  Test-Stopped 'coop install --platform --yes' (Invoke-Lifecycle $coop @('install', '--platform', '--yes')) 2 $usage.install $ranIt
  Test-Stopped 'coop install --frce' (Invoke-Lifecycle $coop @('install', '--frce')) 2 $usage.install $ranIt
  Test-Stopped 'coop update --help' (Invoke-Lifecycle $coop @('update', '--help')) 0 $usage.update $ranIt
  Test-Stopped 'coop update --chek' (Invoke-Lifecycle $coop @('update', '--chek')) 2 $usage.update $ranIt
  Test-Stopped 'coop sync --bogus --help' (Invoke-Lifecycle $coop @('sync', '--bogus', '--help')) 0 $usage.sync $ranIt
  Test-Stopped 'coop sync --help' (Invoke-Lifecycle $coop @('sync', '--help')) 0 $usage.sync $ranIt
  Test-Stopped 'coop dev sync --help' (Invoke-Lifecycle $coop @('dev', 'sync', '--help')) 0 $usage.sync $ranIt
  Test-Stopped 'coop sync --anything' (Invoke-Lifecycle $coop @('sync', '--anything')) 2 $usage.sync $ranIt
  Test-Stopped 'coop uninstall --help' (Invoke-Lifecycle $coop @('uninstall', '--help')) 0 $usage.uninstall $ranIt
  Test-Stopped 'coop uninstall --keep-tool --yes' (Invoke-Lifecycle $coop @('uninstall', '--keep-tool', '--yes')) 2 $usage.uninstall $ranIt
  if ((Test-Path -LiteralPath (Join-Path $launcherDir 'coop.cmd')) -and (Test-Path -LiteralPath (Join-Path $agent 'settings.json'))) { Ok 'the launcher and the agent folder are still there' }
  else { Ko 'coop uninstall --keep-tool --yes removed this account''s coop' }
}
finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail -eq 0) { Write-Host '  lifecycle-flags tests passed' } else { Write-Host "  $G_CROSS lifecycle-flags tests FAILED" }
exit $fail
