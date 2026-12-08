#!/usr/bin/env pwsh
# `coop uninstall` reports an incomplete removal (#652). scripts/uninstall.ps1
# warned about a folder it could not remove or a tool whose uninstall failed,
# then printed "uninstall complete." and exited 0, so an offboarding script read
# a half-removed coop as removed. It now runs every step, names each leftover in
# an "uninstall incomplete" summary and exits 1; "uninstall complete." and exit 0
# are for a run that left nothing behind.
#
# The real script runs in a child of this PowerShell against a redirected
# profile (USERPROFILE / LOCALAPPDATA / APPDATA / COOP_DIR in a temp folder, so
# the account's user PATH is left alone) with every removal stubbed:
#   - npm and pipx are Python stubs on PATH: `npm ls -g` / `pipx list` print the
#     packages a state file says are installed, `uninstall` records the call and
#     drops the package, or fails (exit 1) for a package named in fail.txt;
#   - Remove-Item is a function that leaves the folders named in
#     UNINSTALL_STUB_KEEP in place (a file another process holds open) and hands
#     every other call to the cmdlet;
#   - Remove-ItemProperty only records the call: the sign-in Run value lives in
#     the real account's registry on Windows and is never touched here.
# Cases: everything removed; a repeat run on the now clean profile; --keep-tools
# with tools whose uninstall would fail; a leftover agent folder; leftover
# shortcuts; an agent dir coop refuses to delete (COOP_AGENT_DIR names the
# profile folder); a failed pipx and npm uninstall, then the re-run that
# finishes it.
# Offline; temp dirs only.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-uninstall-incomplete-' + [guid]::NewGuid().ToString('N'))
$names = @('PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'COOP_DIR', 'COOP_MACHINE_DIR', 'COOP_AGENT_DIR',
  'PI_CODING_AGENT_DIR', 'PIPX_HOME', 'PIPX_BIN_DIR', 'COOP_PIPX_BIN', 'COOP_BUNDLED_RUNTIME', 'COOP_BUNDLED_WHEELS',
  'COOP_RELEASE_MANIFEST', 'COOP_ASSUME_YES', 'NO_COLOR', 'UNINSTALL_STUB_STATE', 'UNINSTALL_STUB_KEEP')
$saved = Save-Env $names
try {
  $realPy = Get-FixturePython
  $sandbox = New-SandboxHome (Join-Path $t 'profile')
  $bin = Join-Path $t 'bin'
  $state = Join-Path $t 'state'
  $account = Join-Path $t 'account'
  New-Item -ItemType Directory -Force -Path $bin, $state, $account | Out-Null
  $calls = Join-Path $state 'calls.log'

  foreach ($n in $names) { if ($n -ne 'PATH') { [Environment]::SetEnvironmentVariable($n, $null) } }
  # The profile in use is the sandbox. Off Windows the registered profile is
  # .NET's home folder (HOME), so HOME names another folder there: the sandbox
  # is then a redirected profile on every platform (Test-CoopProfileRedirected).
  $env:USERPROFILE = $sandbox
  $env:HOME = if ($isWindowsHost) { $sandbox } else { $account }
  $env:LOCALAPPDATA = Join-Path $sandbox 'AppData\Local'; $env:APPDATA = Join-Path $sandbox 'AppData\Roaming'
  $env:COOP_DIR = $sandbox
  $env:COOP_MACHINE_DIR = Join-Path $t 'machine'
  $env:PIPX_HOME = Join-Path $t 'pipx-home'; $env:PIPX_BIN_DIR = Join-Path $t 'pipx-bin'
  $env:NO_COLOR = '1'
  $env:UNINSTALL_STUB_STATE = $state
  if ($isWindowsHost) { $env:PATH = $bin + ';' + $saved['PATH'] }
  else { $env:PATH = $bin + ':' + (Split-Path -Parent $psExe) + ':/usr/bin:/bin' }

  # --- stubs -------------------------------------------------------------------
  $stubPrelude = @'
import os, sys
state = os.environ['UNINSTALL_STUB_STATE']
args = sys.argv[1:]
def read(name):
    p = os.path.join(state, name)
    if not os.path.exists(p):
        return []
    with open(p, encoding='utf-8') as f:
        return [l for l in f.read().splitlines() if l]
def write(name, lines):
    with open(os.path.join(state, name), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + ('\n' if lines else ''))
def log(line):
    with open(os.path.join(state, 'calls.log'), 'a', encoding='utf-8', newline='\n') as f:
        f.write(line + '\n')
def uninstall(label, name, pkg):
    log('%s uninstall %s' % (label, pkg))
    if pkg in read('fail.txt'):
        sys.exit(1)
    write(name, [p for p in read(name) if p != pkg])
    sys.exit(0)

'@
  $null = New-PyStub $bin 'npm' ($stubPrelude + @'
if args[:1] == ['ls']:
    print('/fixture/npm-global')
    for p in read('npm.txt'):
        print('+-- %s@1.0.0' % p)
    sys.exit(0)
if args[:2] == ['uninstall', '-g'] and len(args) > 2:
    uninstall('NPM', 'npm.txt', args[2])
sys.exit(0)
'@)
  $null = New-PyStub $bin 'pipx' ($stubPrelude + @'
if args[:1] == ['--version']:
    print('1.7.1')
    sys.exit(0)
if args[:1] == ['list']:
    for p in read('pipx.txt'):
        print('   package %s 1.0.0, installed using Python 3.12.0' % p)
    sys.exit(0)
if args[:1] == ['uninstall'] and len(args) > 1:
    uninstall('PIPX', 'pipx.txt', args[1])
sys.exit(0)
'@)
  # The child's entry point: the two removal cmdlets as functions (a function
  # wins over a cmdlet of the same name), then the real uninstall.ps1 with the
  # remaining arguments, its exit code passed through. ASCII only (no BOM).
  $driver = Join-Path $t 'driver.ps1'
  [System.IO.File]::WriteAllText($driver, @'
$global:UninstallStubKeep = @()
if ($env:UNINSTALL_STUB_KEEP) { $global:UninstallStubKeep = @($env:UNINSTALL_STUB_KEEP -split '\|') }
function global:Remove-Item {
  [CmdletBinding()]
  param([Parameter(Position = 0)][string[]]$Path, [string[]]$LiteralPath, [switch]$Recurse, [switch]$Force)
  foreach ($p in @($LiteralPath)) { if ($p -and ($global:UninstallStubKeep -contains $p)) { return } }
  Microsoft.PowerShell.Management\Remove-Item @PSBoundParameters
}
function global:Remove-ItemProperty {
  [CmdletBinding()]
  param([string]$LiteralPath, [string]$Name)
  [System.IO.File]::AppendAllText((Join-Path $env:UNINSTALL_STUB_STATE 'calls.log'), "REG remove $Name`n")
}
$target = $args[0]
$rest = @($args | Select-Object -Skip 1)
& $target @rest
exit $LASTEXITCODE
'@, [System.Text.Encoding]::ASCII)

  # This checkout's own helpers, under the sandbox environment: the paths and
  # the tool list below are the ones uninstall.ps1 reads in the child.
  . (Join-Path $root 'lib\common.ps1')
  $uninstall = Join-Path $root 'scripts\uninstall.ps1'
  $plan = Get-CoopFleetPlan
  $npmTools = @($plan.PiPackage) + @($plan.NpmTools | ForEach-Object { $_.Name })
  $pipxTools = @($plan.PythonTools | ForEach-Object { $_.Name })
  if ($plan.Fabric) { $pipxTools += $plan.Fabric.Name }
  $launcher = Join-Path (Join-Path $env:LOCALAPPDATA 'coop\bin') 'coop.cmd'
  $agentDir = Get-CoopPiAgentDir
  $desktopDir = Get-CoopDesktopDir
  $config = Get-CoopConfigFile
  $shortcuts = @(Get-CoopShortcutDirs | ForEach-Object { Join-Path $_ 'coop.lnk' })

  # A coop installed in the sandbox: launcher, shortcuts, agent folder, the
  # window's folder, a private file in the rest of ~/.coop, and every tool.
  function New-Install([string[]]$Fail = @()) {
    foreach ($f in @($launcher, (Join-Path $agentDir 'settings.json'), (Join-Path $agentDir 'extensions\node_modules\x.js'), (Join-Path $desktopDir 'window.json'), $config) + $shortcuts) {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f) | Out-Null
      [System.IO.File]::WriteAllText($f, 'fixture')
    }
    [System.IO.File]::WriteAllLines((Join-Path $state 'npm.txt'), [string[]]$npmTools, $utf8)
    [System.IO.File]::WriteAllLines((Join-Path $state 'pipx.txt'), [string[]]$pipxTools, $utf8)
    [System.IO.File]::WriteAllLines((Join-Path $state 'fail.txt'), [string[]]@($Fail), $utf8)
  }
  function Get-StateLines([string]$Name) {
    $p = Join-Path $state $Name
    if (-not (Test-Path -LiteralPath $p)) { return @() }
    return @([System.IO.File]::ReadAllLines($p) | Where-Object { $_ })
  }
  # One uninstall in a child of this PowerShell, stdin closed, two minute deadline.
  function Invoke-Uninstall([string[]]$Flags, [string[]]$Keep = @()) {
    Remove-Item -LiteralPath $calls -Force -ErrorAction SilentlyContinue
    $env:UNINSTALL_STUB_KEEP = ($Keep -join '|')
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $psExe
    $psi.Arguments = "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$driver`" `"$uninstall`" " + ($Flags -join ' ')
    $psi.UseShellExecute = $false; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.StandardInput.Close()
    $outTask = $proc.StandardOutput.ReadToEndAsync(); $errTask = $proc.StandardError.ReadToEndAsync()
    $ended = $proc.WaitForExit(120000)
    if (-not $ended) { try { $proc.Kill() } catch { } }
    $text = ''
    if ($ended) { $text = [string]$outTask.Result + [string]$errTask.Result }
    $rc = -1
    if ($ended) { $rc = $proc.ExitCode }
    return [pscustomobject]@{ Rc = $rc; Out = $text; Ran = @(Get-StateLines 'calls.log') }
  }
  # $Bad is the list of what was wrong ('' entries are dropped); none = pass.
  function Test-Run([string]$Label, $Run, $Bad) {
    $bad = @($Bad | ForEach-Object { $_ } | Where-Object { $_ })
    if ($bad.Count -eq 0) { Ok $Label } else { Ko "$Label -- $($bad -join '; ')" ($Run.Out + "`ncalls: " + ($Run.Ran -join '; ')) }
  }
  function Test-Complete($Run) {
    if ($Run.Rc -ne 0) { "exit $($Run.Rc), expected 0" }
    if (-not $Run.Out.Contains('uninstall complete.')) { 'no "uninstall complete." line' }
    if ($Run.Out.Contains('uninstall incomplete')) { 'it said "uninstall incomplete"' }
  }
  function Test-Incomplete($Run, [string[]]$Named, [int]$Count) {
    if ($Run.Rc -ne 1) { "exit $($Run.Rc), expected 1" }
    if ($Run.Out.Contains('uninstall complete')) { 'it printed the "uninstall complete" line' }
    if (-not $Run.Out.Contains("uninstall incomplete: $Count item(s) could not be removed")) { "no `"uninstall incomplete: $Count item(s)`" line" }
    foreach ($item in $Named) { if (-not $Run.Out.Contains("    - $item")) { "the summary does not name '$item'" } }
  }
  function Test-Gone([string[]]$Paths) { foreach ($p in $Paths) { if (Test-Path -LiteralPath $p) { "still there: $p" } } }
  function Test-Uninstalled([string]$Label, [string[]]$Tools, $Run) {
    $file = $Label.ToLowerInvariant() + '.txt'
    foreach ($tool in $Tools) {
      if ($Run.Ran -notcontains "$Label uninstall $tool") { "no $Label uninstall of $tool" }
      elseif ((Get-StateLines $file) -contains $tool) { "$tool is still installed ($Label)" }
    }
  }

  if (-not (Test-CoopProfileRedirected) -or -not (Test-CoopPathInside $agentDir $t) -or -not (Test-CoopPathInside $launcher $t)) {
    Ko 'the sandbox is not a redirected profile: uninstall.ps1 is not run against it' "profile in use: $(Get-CoopProfileInUse); agent dir: $agentDir"
  } elseif ($pipxTools.Count -lt 2 -or $npmTools.Count -lt 2) {
    Ko 'the fleet plan names fewer than two pipx or npm tools: "later steps still run" cannot be shown' "pipx: $($pipxTools -join ', '); npm: $($npmTools -join ', ')"
  } else {
    # --- 1. Everything selected is removed: the success line, exit 0 -------------
    New-Install
    $r = Invoke-Uninstall @('--yes')
    Test-Run 'a full uninstall removes the launcher, shortcuts, agent folder, window folder and every tool: "uninstall complete.", exit 0' $r @(
      (Test-Complete $r); (Test-Gone (@($launcher, $agentDir, $desktopDir) + $shortcuts));
      (Test-Uninstalled 'NPM' $npmTools $r); (Test-Uninstalled 'PIPX' $pipxTools $r))
    Test-Run 'the isolated profile keeps the user PATH and the rest of ~/.coop' $r @(
      $(if (-not $r.Out.Contains('leaving your user PATH alone')) { 'the user PATH step ran against the account' }),
      $(if (-not (Test-Path -LiteralPath $config -PathType Leaf)) { "removed $config" }))

    # --- 2. A repeat run: nothing left to remove is not a failure ----------------
    $r = Invoke-Uninstall @('--yes')
    Test-Run 'a repeat uninstall (everything already gone) still says "uninstall complete." and exits 0' $r @(
      (Test-Complete $r); $(if (@($r.Ran | Where-Object { $_ -match '^(NPM|PIPX) ' }).Count) { "it ran: $($r.Ran -join '; ')" }),
      $(if (-not $r.Out.Contains('already gone')) { 'no "already gone" line' }))

    # --- 3. --keep-tools: a kept tool is never a failure ---------------------------
    New-Install -Fail ($npmTools + $pipxTools)
    $r = Invoke-Uninstall @('--keep-tools', '--yes')
    Test-Run '--keep-tools leaves the tools alone (their uninstall would fail here) and still says "uninstall complete.", exit 0' $r @(
      (Test-Complete $r); (Test-Gone @($launcher, $agentDir, $desktopDir)),
      $(if (@($r.Ran | Where-Object { $_ -match '^(NPM|PIPX) ' }).Count) { "it ran: $($r.Ran -join '; ')" }),
      $(if ((Get-StateLines 'npm.txt').Count -ne $npmTools.Count -or (Get-StateLines 'pipx.txt').Count -ne $pipxTools.Count) { 'a kept tool was removed' }))

    # --- 4. A folder that stays: named, exit 1, the later steps still run --------
    New-Install
    $r = Invoke-Uninstall @('--yes') -Keep @($agentDir)
    Test-Run 'a leftover agent folder: "uninstall incomplete" names it, exit 1, no success line' $r @(
      (Test-Incomplete $r @("the agent dir $agentDir") 1),
      $(if (-not (Test-Path -LiteralPath $agentDir)) { 'the stub did not keep the agent folder (the case proves nothing)' }))
    Test-Run 'the steps after the leftover folder still ran (window folder, every npm and pipx tool)' $r @(
      (Test-Gone @($launcher, $desktopDir)); (Test-Uninstalled 'NPM' $npmTools $r); (Test-Uninstalled 'PIPX' $pipxTools $r))

    # --- 4b. Shortcuts that stay: each named, never reported as "already gone" ----
    New-Install
    $r = Invoke-Uninstall @('--yes') -Keep $shortcuts
    Test-Run 'leftover shortcuts: "uninstall incomplete" names each, exit 1, no "already gone" line for them' $r @(
      (Test-Incomplete $r @($shortcuts | ForEach-Object { "the shortcut $_" }) $shortcuts.Count),
      $(if ($r.Out.Contains('no coop shortcuts found')) { 'it said "no coop shortcuts found" about shortcuts it could not remove' }),
      $(if ($shortcuts.Count -eq 0 -or @($shortcuts | Where-Object { -not (Test-Path -LiteralPath $_) }).Count) { 'the stub did not keep the shortcuts (the case proves nothing)' }),
      (Test-Gone @($launcher, $agentDir, $desktopDir)); (Test-Uninstalled 'NPM' $npmTools $r); (Test-Uninstalled 'PIPX' $pipxTools $r))

    # --- 4c. An agent dir coop refuses to delete (it is the profile folder) -------
    New-Install
    $profileDir = Get-CoopProfileDir
    $env:COOP_AGENT_DIR = $profileDir
    try { $r = Invoke-Uninstall @('--yes') } finally { $env:COOP_AGENT_DIR = $null }
    Test-Run 'an agent dir that is the profile folder is left alone and named: "uninstall incomplete", exit 1, no success line' $r @(
      (Test-Incomplete $r @("the agent dir $profileDir (not removed: not a folder coop may delete)") 1),
      $(if (-not (Test-Path -LiteralPath $config -PathType Leaf)) { "removed $config" }),
      (Test-Gone @($launcher, $desktopDir)); (Test-Uninstalled 'NPM' $npmTools $r); (Test-Uninstalled 'PIPX' $pipxTools $r))

    # --- 5. Failed tool uninstalls: each named, the other tools still removed ----
    $failed = @($npmTools[0], $pipxTools[0])
    New-Install -Fail $failed
    $r = Invoke-Uninstall @('--yes')
    Test-Run 'a failed pipx and npm uninstall: "uninstall incomplete" names both, exit 1, no success line' $r @(
      (Test-Incomplete $r @("pi ($($npmTools[0]), npm)", "$($pipxTools[0]) (pipx)") 2),
      $(foreach ($tool in @($npmTools | Select-Object -Skip 1) + @($pipxTools | Select-Object -Skip 1)) { if ($r.Out -match ('(?m)^    - ' + [regex]::Escape($tool))) { "the summary names $tool, which was removed" } }))
    Test-Run 'the tools after a failed one were still uninstalled, and the folders removed' $r @(
      (Test-Gone @($launcher, $agentDir, $desktopDir)),
      (Test-Uninstalled 'NPM' @($npmTools | Select-Object -Skip 1) $r), (Test-Uninstalled 'PIPX' @($pipxTools | Select-Object -Skip 1) $r),
      $(if ((Get-StateLines 'npm.txt') -notcontains $failed[0] -or (Get-StateLines 'pipx.txt') -notcontains $failed[1]) { 'the stub did not fail the two uninstalls (the case proves nothing)' }))

    # --- 5b. The re-run the summary asks for finishes the removal -----------------
    [System.IO.File]::WriteAllText((Join-Path $state 'fail.txt'), '')
    $r = Invoke-Uninstall @('--yes')
    Test-Run 'a re-run once the cause is gone removes the two leftovers: "uninstall complete.", exit 0' $r @(
      (Test-Complete $r); (Test-Uninstalled 'NPM' @($failed[0]) $r); (Test-Uninstalled 'PIPX' @($failed[1]) $r))
  }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
