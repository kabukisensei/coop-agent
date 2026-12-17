#!/usr/bin/env pwsh
# The launcher console closes once the coop window has started.
#   - shortcut arguments contain -File and desktop, WindowStyle stays 1, no -NoExit
#   - `coop desktop --app <stand-in>` exits 0 within a few seconds of the stand-in
#     starting (a full launch may take longer; the wait is after the stand-in)
#   - a missing executable exits 1, and the error is on stderr and in COOP_BOOT_LOG
#   - sign-in success does not sleep (the open line is already in sign-in.log);
#     -NoPause keeps a failure off the 30 second pause; without it, failure still
#     asks for 30 seconds
#   - on Linux the stand-in is in a different session from the launcher, and its
#     stdout was appended to the launch log
# -NonInteractive so a stray Read-Host fails the test instead of waiting.
# Offline apart from the launch's own standards refresh. Temp HOME. The stand-in
# is killed in finally.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$coop = Join-Path $root 'bin\coop.ps1'
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-desktop-exit-' + [guid]::NewGuid().ToString('N'))
$script:coopRun = 0
$script:standinPids = @()

function Stop-StandIn {
  foreach ($procId in @($script:standinPids)) {
    if (-not $procId) { continue }
    if ($isWindowsHost) {
      try { & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $procId /T /F 2>&1 | Out-Null } catch { }
    } else {
      try { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue } catch { }
    }
  }
}

function Invoke-Coop([string[]]$CoopArgs) {
  $script:coopRun++
  $so = Join-Path $t ("out" + $script:coopRun + ".txt")
  $se = Join-Path $t ("err" + $script:coopRun + ".txt")
  $argList = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $coop + '"'))
  foreach ($a in $CoopArgs) { $argList += ('"' + $a + '"') }
  $p = Start-Process -FilePath $psExe -ArgumentList $argList -PassThru -NoNewWindow -WorkingDirectory $work -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  $parentSid = ''
  if (-not $isWindowsHost) {
    try { $parentSid = (& ps -o sid= -p $p.Id).ToString().Trim() } catch { $parentSid = '' }
  }
  $exited = $p.WaitForExit(60000)
  if (-not $exited) {
    if ($isWindowsHost) {
      try { & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $p.Id /T /F 2>&1 | Out-Null } catch { }
    } else {
      try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { }
    }
    return @{ Rc = 124; Out = ''; Err = 'timed out'; Exited = $false; ParentSid = $parentSid; ExitTime = $null }
  }
  $out = ''; $err = ''
  try { $out = [System.IO.File]::ReadAllText($so) } catch { }
  try { $err = [System.IO.File]::ReadAllText($se) } catch { }
  return @{ Rc = $p.ExitCode; Out = $out; Err = $err; Exited = $true; ParentSid = $parentSid; ExitTime = $p.ExitTime }
}

$saved = Save-Env @('PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'COOP_DIR', 'COOP_AGENT_DIR', 'PI_CODING_AGENT_DIR', 'COOP_NO_ISOLATE', 'COOP_NO_ONBOARD', 'COOP_SKIP_AZ', 'COOP_SKIP_UPDATE_CHECK', 'COOP_SKIP_EXT_CHECK', 'COOP_NO_DOCS_REFRESH', 'COOP_NO_MODEL_LOGIN', 'COOP_FIRST_RUN', 'NO_COLOR', 'npm_config_prefix', 'COOP_BOOT_LOG', 'COOP_TEST_WINDOW_MARKER')
try {
  $node = (Get-Command node -CommandType Application -ErrorAction Stop | Where-Object { -not $isWindowsHost -or $_.Source -like '*.exe' } | Select-Object -First 1).Source
  $script:bin = Join-Path $t 'bin'
  $prefix = Join-Path $t 'npm-global'
  $npmRoot = if ($isWindowsHost) { Join-Path $prefix 'node_modules' } else { Join-Path $prefix 'lib/node_modules' }
  $work = Join-Path $t 'work'
  $sandboxHome = Join-Path $t 'home'
  New-Item -ItemType Directory -Force -Path $script:bin, $work, (Join-Path $t 'agent') | Out-Null
  New-SandboxHome $sandboxHome | Out-Null
  $env:HOME = $sandboxHome
  $env:USERPROFILE = $sandboxHome
  $env:APPDATA = Join-Path $sandboxHome 'AppData\Roaming'
  $env:COOP_DIR = Join-Path $t 'coop'
  $env:COOP_AGENT_DIR = Join-Path $t 'agent'
  New-Item -ItemType Directory -Force -Path (Join-Path $env:COOP_DIR '.coop') | Out-Null
  Remove-Item Env:\PI_CODING_AGENT_DIR, Env:\COOP_NO_ISOLATE, Env:\COOP_FIRST_RUN, Env:\COOP_BOOT_LOG -ErrorAction SilentlyContinue
  $env:COOP_NO_ONBOARD = '1'
  $env:COOP_SKIP_AZ = '1'
  $env:COOP_SKIP_UPDATE_CHECK = '1'
  $env:COOP_SKIP_EXT_CHECK = '1'
  $env:COOP_NO_DOCS_REFRESH = '1'
  $env:COOP_NO_MODEL_LOGIN = '1'
  $env:NO_COLOR = '1'
  $env:npm_config_prefix = $prefix

  $piPkg = Join-Path $npmRoot '@earendil-works\pi-coding-agent'
  New-Item -ItemType Directory -Force -Path (Join-Path $piPkg 'dist\bundle') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $piPkg 'package.json'), '{"name":"@earendil-works/pi-coding-agent","version":"1.10.0","bin":{"pi":"dist/bundle/cli.js"}}', $utf8)
  [System.IO.File]::WriteAllText((Join-Path $piPkg 'dist\bundle\cli.js'), "console.log('pi stub')`n", $utf8)
  Write-Shim 'pi' 'if [ "$1" = "--version" ]; then echo "pi 1.10.0"; exit 0; fi; exit 0' 'if "%1"=="--version" (echo pi 1.10.0& exit /b 0)`r`nexit /b 0'
  $env:PATH = $script:bin + $sep + (Split-Path -Parent $node) + $sep + $env:PATH

  $marker = Join-Path $t 'window-marker.txt'
  $env:COOP_TEST_WINDOW_MARKER = $marker
  $standinJs = Join-Path $t 'window-standin.cjs'
  [System.IO.File]::WriteAllText($standinJs, @'
const fs = require("fs");
const { execSync } = require("child_process");
const pid = process.pid;
let sid = "";
try { sid = execSync("ps -o sid= -p " + pid, { encoding: "utf8" }).trim(); } catch (e) { sid = ""; }
fs.writeFileSync(process.env.COOP_TEST_WINDOW_MARKER, pid + " " + sid + "\n");
fs.writeSync(1, "window-started\n");
setTimeout(function () { process.exit(0); }, 45000);
setInterval(function () {}, 1000);
'@, $utf8)
  if ($isWindowsHost) {
    $app = Join-Path $t 'window.cmd'
    [System.IO.File]::WriteAllText($app, "@echo off`r`n`"$node`" `"$standinJs`"`r`n", [System.Text.Encoding]::ASCII)
  } else {
    $app = Join-Path $t 'window'
    [System.IO.File]::WriteAllText($app, "#!/bin/sh`nexec `"$node`" `"$standinJs`"`n", $utf8)
    & $chmod +x $app
  }

  $started = Invoke-Coop @('desktop', '--app', $app, $work)
  $deadline = (Get-Date).AddSeconds(5)
  while (-not (Test-Path -LiteralPath $marker) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 50 }
  $markerText = ''
  if (Test-Path -LiteralPath $marker) { $markerText = ([System.IO.File]::ReadAllText($marker)).Trim() }
  $markerPid = 0
  $markerSid = ''
  if ($markerText -match '^(\d+)(?:\s+(\S+))?') {
    $markerPid = [int]$Matches[1]
    if ($Matches[2]) { $markerSid = $Matches[2] }
  }
  if ($markerPid -gt 0) { $script:standinPids += $markerPid }
  $delta = $null
  if ($started.Exited -and $started.ExitTime -and (Test-Path -LiteralPath $marker)) {
    $delta = ($started.ExitTime - (Get-Item -LiteralPath $marker).LastWriteTime).TotalSeconds
  }
  # pwsh -File already exits 0 when a script just ends, so the assertion also
  # requires the desktop function's own `exit 0` (what 5.1 needs) and, off
  # Windows, that the window's stdout did not stay on this terminal.
  $coopSrc = [System.IO.File]::ReadAllText($coop)
  $deskFn = [regex]::Match($coopSrc, 'function Invoke-CoopDesktop \{([\s\S]*?)\r?\nfunction Invoke-CoopWebRetired')
  $exits = $deskFn.Success -and ($deskFn.Groups[1].Value -match '(?m)^  exit 0\r?$')
  $stdoutHeld = (-not $isWindowsHost) -and ($started.Out -match 'window-started')
  if ($started.Rc -eq 0 -and $started.Exited -and $null -ne $delta -and $delta -lt 5 -and ($started.Err -match 'opened the coop window') -and $exits -and -not $stdoutHeld) {
    Ok 'coop desktop with a stand-in exits 0 within a few seconds of the window starting'
  } else {
    Ko "desktop exit (rc=$($started.Rc) exited=$($started.Exited) delta=$delta exits=$exits stdoutHeld=$stdoutHeld)" ($started.Err + $started.Out)
  }

  if (-not $isWindowsHost) {
    $liveSid = ''
    if ($markerPid -gt 0) { try { $liveSid = (& ps -o sid= -p $markerPid).ToString().Trim() } catch { $liveSid = '' } }
    $launchLog = Join-Path $env:COOP_DIR '.coop\desktop\launch.log'
    $logText = ''
    if (Test-Path -LiteralPath $launchLog) { try { $logText = [System.IO.File]::ReadAllText($launchLog) } catch { } }
    if ($liveSid -and $started.ParentSid -and $liveSid -ne $started.ParentSid -and $markerSid -eq $liveSid -and $logText -match 'window-started') {
      Ok "the window's session ($liveSid) is not the launcher's ($($started.ParentSid)), and its output is in the launch log"
    } else {
      Ko "session or launch log (child=$liveSid recorded=$markerSid parent=$($started.ParentSid))" $logText
    }
  }
  Stop-StandIn
  $script:standinPids = @()

  $boot = Join-Path $t 'boot.log'
  $env:COOP_BOOT_LOG = $boot
  $missingApp = Join-Path $t 'no-such-window.exe'
  $missing = Invoke-Coop @('desktop', '--app', $missingApp, $work)
  $bootText = ''
  if (Test-Path -LiteralPath $boot) { try { $bootText = [System.IO.File]::ReadAllText($boot) } catch { } }
  if ($missing.Rc -eq 1 -and ($missing.Err -match 'window executable not found') -and ($bootText -match 'window executable not found')) {
    Ok 'a missing window executable exits 1 with the error on stderr and in the boot log'
  } else {
    Ko "missing exe (rc=$($missing.Rc))" ($missing.Err + "`n-- boot --`n" + $bootText)
  }
  Remove-Item Env:\COOP_BOOT_LOG -ErrorAction SilentlyContinue

  # The shortcut text, on every OS (creating a .lnk needs Windows COM).
  . (Join-Path $root 'lib\common.ps1')
  $launcher = Join-Path $root 'bin\coop-desktop.ps1'
  $shortcutArgs = ''
  if (Get-Command Get-CoopDesktopShortcutArguments -ErrorAction SilentlyContinue) {
    $shortcutArgs = Get-CoopDesktopShortcutArguments -Launcher $launcher -Window
  }
  $commonText = [System.IO.File]::ReadAllText((Join-Path $root 'lib\common.ps1'))
  $fnAt = $commonText.IndexOf('function Set-CoopDesktopShortcuts')
  $fnEnd = $commonText.IndexOf("`nfunction ", $fnAt + 10)
  $fnBody = $commonText.Substring($fnAt, $fnEnd - $fnAt)
  $styleCount = ([regex]::Matches($fnBody, 'WindowStyle\s*=\s*1')).Count
  if ($shortcutArgs -match '-File' -and $shortcutArgs -match 'desktop' -and $shortcutArgs -notmatch '-NoExit' -and $styleCount -ge 2 -and $fnBody -notmatch '-NoExit') {
    Ok 'shortcut arguments contain -File and desktop, WindowStyle is 1, and there is no -NoExit'
  } else {
    Ko "shortcut arguments: $shortcutArgs (WindowStyle=1 count $styleCount)"
  }
  $deskText = [System.IO.File]::ReadAllText((Join-Path $root 'bin\coop-desktop.ps1'))
  if ($deskText -notmatch 'Get-Command pwsh' -and $deskText -match "Read-Host 'Press Enter to close'" -and $deskText -match 'exit 0') {
    Ok 'the shortcut launcher runs coop in this host and pauses only after a non-zero exit'
  } else {
    Ko 'coop-desktop.ps1 still starts a nested pwsh, or no longer pauses on failure'
  }

  # sign-in.ps1: dot-sourcing defines the functions and does not run a sign-in.
  $signIn = Join-Path $root 'scripts\sign-in.ps1'
  . $signIn
  $psStand = Join-Path $t 'ps-standin'
  if ($isWindowsHost) {
    $psStand = Join-Path $t 'ps-standin.cmd'
    [System.IO.File]::WriteAllText($psStand, "@echo off`r`nexit /b 0`r`n", [System.Text.Encoding]::ASCII)
  } else {
    [System.IO.File]::WriteAllText($psStand, "#!/bin/sh`nexit 0`n", $utf8)
    & $chmod +x $psStand
  }
  $script:Sleeps = New-Object System.Collections.Generic.List[int]
  function Start-Sleep {
    param([int]$Seconds = 0, [int]$Milliseconds = 0)
    $script:Sleeps.Add($Seconds)
  }
  $PowerShellPath = $psStand
  $NoPause = $false
  $script:Sleeps.Clear()
  $signWatch = [System.Diagnostics.Stopwatch]::StartNew()
  $signRc = Invoke-CoopSignIn
  $signWatch.Stop()
  $signLog = Join-Path (Join-Path $env:COOP_DIR '.coop') 'logs\sign-in.log'
  $signText = ''
  if (Test-Path -LiteralPath $signLog) { try { $signText = [System.IO.File]::ReadAllText($signLog) } catch { } }
  $slept = @($script:Sleeps)
  if ($signRc -eq 0 -and $slept.Count -eq 0 -and $signWatch.Elapsed.TotalSeconds -lt 8 -and $signText -match 'opened the coop window') {
    Ok 'sign-in success does not sleep, and the open line is in sign-in.log'
  } else {
    Ko "sign-in success (rc=$signRc sleeps=$($slept -join ',') seconds=$([int]$signWatch.Elapsed.TotalSeconds))" $signText
  }
  $NoPause = $true
  $PowerShellPath = Join-Path $t 'no-such-powershell'
  $script:Sleeps.Clear()
  $failWatch = [System.Diagnostics.Stopwatch]::StartNew()
  $failRc = Invoke-CoopSignIn
  $failWatch.Stop()
  $failSlept = @($script:Sleeps)
  if ($failRc -ne 0 -and $failSlept.Count -eq 0 -and $failWatch.Elapsed.TotalSeconds -lt 8) {
    Ok 'sign-in -NoPause does not take the 30 second failure pause'
  } else {
    Ko "sign-in -NoPause (rc=$failRc sleeps=$($failSlept -join ',') seconds=$([int]$failWatch.Elapsed.TotalSeconds))"
  }
  $NoPause = $false
  $script:Sleeps.Clear()
  $pauseRc = Invoke-CoopSignIn
  $pauseSlept = @($script:Sleeps)
  if ($pauseRc -ne 0 -and ($pauseSlept -contains 30)) {
    Ok 'a failed sign-in still pauses 30 seconds when -NoPause is not set'
  } else {
    Ko "sign-in failure pause (rc=$pauseRc sleeps=$($pauseSlept -join ','))"
  }
  Remove-Item function:Start-Sleep -ErrorAction SilentlyContinue
}
finally {
  Stop-StandIn
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail -eq 0) { Write-Host '  desktop-launch-exit tests passed' } else { Write-Host "  $G_CROSS desktop-launch-exit tests FAILED" }
exit $fail
