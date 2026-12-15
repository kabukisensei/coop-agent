#!/usr/bin/env pwsh
# A pipx tool still moves to its pin when pipx will not `install --force` over
# the environment that is there (issue 694; the dev VM, 2026-12: the window
# package's 0.47.0 brought pipx 1.19.3, which refuses the force over an
# environment an older pipx made, "<tool>: this record has no preinstall
# history ...", exit 1, and every tool an earlier coop had installed stayed
# behind with the message "Installing to existing venv '<tool>'").
# Invoke-CoopPipxConverge (lib/common.ps1) against an honest fake pipx:
#   1. control: a pipx that takes the force is called once, nothing is removed;
#   2. the refusal: a probe install under a suffix, the probe removed, the tool
#      removed, a plain install, the version is the pin, the result reads
#      "converged <old> -> <pin>", the library coop injects follows, and the
#      next converge is a no-op;
#   3. another failure of the force (no matching distribution, access denied)
#      removes nothing and the unit says pipx's reason, not its last line;
#   4. the refusal, and the fresh install fails: the version the tool had is
#      installed again and the unit says it still runs; when that fails too the
#      unit says the tool is not installed now; a probe that fails, or a tool
#      that cannot be removed, leaves the tool as it was;
#   5. the forced reinstall (`coop install --force`) takes the same way round;
#   6. an explicit interpreter (the Fabric CLI) and the tool that comes from a
#      release wheel take it with their own install arguments;
#   7. Coop-PipxFailureTail: the line that explains a failure, else the last
#      line; pip's ERROR line first; 160 characters at most; one line.
#   8. `coop update --edge` on a tool on an explicit interpreter (the Fabric
#      CLI) forces an unpinned install: the refusal takes the same way round,
#      the interpreter arguments on the probe, the fresh install and the
#      restore; another failure removes nothing and reads as it did.
# The fake pipx keeps its list in a file: `install` over a tool that is there
# changes nothing without --force (as pipx does), `uninstall` of a tool that is
# not there fails, and `install --force` over an environment named in the
# "made by an older pipx" file prints pipx 1.19.3's own refusal and fails. A
# call matching $PIPX_FAIL_RE fails with $PIPX_FAIL_OUT. Everything is printed
# on stdout: Windows PowerShell 5.1 wraps redirected native stderr in error
# records, and the fixture runs with ErrorActionPreference Stop.
# Offline, any OS, no real home, no real pipx.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-pipx-refusal-' + [guid]::NewGuid().ToString('N'))
$realPy = Get-FixturePython
if (-not $realPy) { throw 'a real Python is required for the fake pipx' }
# The pins come from the manifest (tests/pins.test.sh fails a bump that leaves a stale literal).
$pins = ([System.IO.File]::ReadAllText((Join-Path $root 'config\release-manifest.json')) | ConvertFrom-Json).python_tools
$pinDoc = [string]$pins.'coop-data-doc'; $pinOdbc = [string]$pins.'pyodbc'; $pinSqlsc = [string]$pins.'coop-sql-source-control'; $pinFab = [string]$pins.'ms-fabric-cli'
$old = '1.0.0'
$specDoc = "coop-data-doc==$pinDoc"

# pipx 1.19.3's output for `pipx install --force coop-data-doc==<pin>` over an
# environment pipx 1.7 made (copied from the dev VM; {0} is the tool).
$refusalText = "{0}: this record has no preinstall history. Set preinstall_packages`nin the install-all snapshot to the original requirements, or to [] if you used`nnone.`nInstalling to existing venv '{0}'`n"

$pipxStub = @'
import os, re, sys
args = sys.argv[1:]
state = os.environ['PIPX_STATE']
legacy = os.environ['PIPX_LEGACY']
def read(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding='utf-8') as f:
        return [l for l in f.read().splitlines() if l]
def write(path, lines):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + ('\n' if lines else ''))
def spec_name_version(spec):
    base = os.path.basename(spec)
    if base.lower().endswith('.whl'):
        parts = base[:-4].split('-')
        return re.sub(r'[-_.]+', '-', parts[0]).lower(), parts[1]
    name, _, ver = spec.partition('==')
    return name, (ver or '9.9.9')
if args[:1] == ['list']:
    for line in read(state):
        print(line)
    sys.exit(0)
if args[:1] in (['environment'], ['runpip']):   # probes: no default Python to name, no library in any environment
    sys.exit(0)
line = ' '.join(args)
with open(os.environ['MARKER'], 'a', encoding='utf-8', newline='\n') as f:
    f.write('PIPX ' + line + '\n')
fail = os.environ.get('PIPX_FAIL_RE', '')
if fail and re.search(fail, line):
    sys.stdout.write(os.environ.get('PIPX_FAIL_OUT', ''))
    sys.exit(1)
if args[:1] == ['uninstall'] and len(args) > 1:
    name = args[1]
    lines = read(state)
    kept = [l for l in lines if not l.startswith('package ' + name + ' ')]
    if len(kept) == len(lines):
        print('Nothing to uninstall for ' + name)
        sys.exit(1)
    write(state, kept)
    write(legacy, [l for l in read(legacy) if l != name])
    sys.exit(0)
if args[:1] == ['install'] and len(args) > 1:
    name, ver = spec_name_version(args[-1])
    if '--suffix' in args:
        name += args[args.index('--suffix') + 1]
    lines = read(state)
    there = any(l.startswith('package ' + name + ' ') for l in lines)
    if there and '--force' not in args:
        print("'%s' already seems to be installed. Not modifying existing installation. Pass '--force' to force installation." % name)
        sys.exit(0)
    if there and name in read(legacy):
        sys.stdout.write(os.environ['PIPX_REFUSAL'].replace('{0}', name))
        sys.exit(1)
    write(state, [l for l in lines if not l.startswith('package ' + name + ' ')] + ['package %s %s' % (name, ver)])
sys.exit(0)
'@

$saved = Save-Env @('PATH', 'HOME', 'USERPROFILE', 'COOP_DIR', 'NO_COLOR', 'COOP_BUNDLED_RUNTIME', 'COOP_BUNDLED_WHEELS', 'COOP_PIP_ONLINE', 'PIP_NO_INDEX', 'PIP_FIND_LINKS',
  'COOP_PIPX_BIN', 'COOP_PIPX_HOME', 'PIPX_HOME', 'PIPX_STATE', 'PIPX_LEGACY', 'PIPX_REFUSAL', 'PIPX_FAIL_RE', 'PIPX_FAIL_OUT', 'MARKER')
try {
  $null = New-SandboxHome (Join-Path $t 'home')
  $env:HOME = Join-Path $t 'home'; $env:USERPROFILE = $env:HOME
  $env:COOP_DIR = Join-Path $t 'coop-dir'
  $env:NO_COLOR = '1'
  $env:COOP_PIPX_HOME = Join-Path $t 'pipx-home'   # no environment folder: no interpreter is judged
  foreach ($d in @($env:COOP_DIR, $env:COOP_PIPX_HOME)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
  Remove-Item Env:\COOP_BUNDLED_RUNTIME, Env:\COOP_BUNDLED_WHEELS, Env:\COOP_PIP_ONLINE, Env:\PIP_NO_INDEX, Env:\PIP_FIND_LINKS, Env:\PIPX_HOME -ErrorAction SilentlyContinue
  $env:PIPX_STATE = Join-Path $t 'pipx-list'
  $env:PIPX_LEGACY = Join-Path $t 'pipx-legacy'
  $env:PIPX_REFUSAL = $refusalText
  $env:MARKER = Join-Path $t 'calls'
  $env:COOP_PIPX_BIN = New-PyStub (Join-Path $t 'bin') 'pipx' $pipxStub $realPy

  . (Join-Path $root 'lib\common.ps1')

  # One machine state: what `pipx list` shows, which of those an older pipx
  # made, and the call the fake pipx fails (a regex over its arguments).
  function Set-Machine {
    param([string[]]$Installed = @(), [string[]]$Legacy = @(), [string]$FailRe = '', [string]$FailOut = '')
    [System.IO.File]::WriteAllText($env:PIPX_STATE, ((@($Installed) -join "`n") + $(if (@($Installed).Count) { "`n" } else { '' })), $utf8)
    [System.IO.File]::WriteAllText($env:PIPX_LEGACY, ((@($Legacy) -join "`n") + $(if (@($Legacy).Count) { "`n" } else { '' })), $utf8)
    [System.IO.File]::WriteAllText($env:MARKER, '', $utf8)
    $env:PIPX_FAIL_RE = $FailRe; $env:PIPX_FAIL_OUT = $FailOut
  }
  function Get-Calls { return @(([System.IO.File]::ReadAllText($env:MARKER) -split "`r?`n") | Where-Object { $_ }) }
  function Get-Installed { return @(([System.IO.File]::ReadAllText($env:PIPX_STATE) -split "`r?`n") | Where-Object { $_ }) }
  function Show-Run($Result) { return "ok=$($Result.ok) msg=$($Result.msg)`ncalls:`n$((Get-Calls) -join "`n")`npipx list:`n$((Get-Installed) -join "`n")" }
  # The way round, in order, for a tool and its two install forms.
  function Get-FreshInstallCalls([string]$Tool, [string]$Forced, [string]$Probe, [string]$Plain) {
    return @("PIPX $Forced", "PIPX uninstall ${Tool}_coopnext", "PIPX $Probe", "PIPX uninstall ${Tool}_coopnext", "PIPX uninstall $Tool", "PIPX $Plain")
  }
  $injectDoc = "PIPX inject coop-data-doc pyodbc==$pinOdbc --force"
  $wayRoundDoc = @(Get-FreshInstallCalls 'coop-data-doc' "install --force $specDoc" "install --suffix _coopnext $specDoc" "install $specDoc")
  $refusalLine = 'coop-data-doc: this record has no preinstall history. Set preinstall_packages'
  $noMatch = "ERROR: Could not find a version that satisfies the requirement $specDoc (from versions: none)`nERROR: No matching distribution found for $specDoc`nError installing coop-data-doc from spec '$specDoc'.`n"

  # --- 1. control: pipx takes the force ---------------------------------------
  Set-Machine -Installed @("package coop-data-doc $old")
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if (-not $r.ok -or $r.msg -ne "coop-data-doc converged $old -> $pinDoc" -or ((Get-Calls) -join '|') -ne (@("PIPX install --force $specDoc", $injectDoc) -join '|')) { Ko 'a pipx that takes the force: one install --force, then the library' (Show-Run $r) }
  else { Ok 'a pipx that takes install --force is called once and nothing is removed' }

  # --- 2. the refusal: probe, probe removed, tool removed, plain install ------
  Set-Machine -Installed @("package coop-data-doc $old", "package coop-schema-compare 0.1.0") -Legacy @('coop-data-doc', 'coop-schema-compare')
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  $calls = @(Get-Calls)
  if (($calls -join '|') -ne ((@($wayRoundDoc) + @($injectDoc)) -join '|')) { Ko 'the refusal: the calls are not force, probe install, probe removed, tool removed, plain install, library' (Show-Run $r) }
  elseif (-not $r.ok -or $r.msg -ne "coop-data-doc converged $old -> $pinDoc") { Ko "the refusal: the result is not 'converged $old -> $pinDoc'" (Show-Run $r) }
  elseif (((Get-Installed) -join '|') -ne "package coop-schema-compare 0.1.0|package coop-data-doc $pinDoc") { Ko 'the refusal: pipx does not list the tool at its pin alone (the probe left behind, or another tool touched)' (Show-Run $r) }
  elseif ((Get-CoopPipxToolVersion 'coop-data-doc') -ne $pinDoc) { Ko 'the refusal: the installed version is not the pin' (Show-Run $r) }
  else { Ok "pipx refuses install --force over an older pipx's environment: the replacement is proven under a suffix, the probe removed, the tool removed and installed fresh; it is at its pin, the result reads converged $old -> $pinDoc, and its library is injected again" }
  [System.IO.File]::WriteAllText($env:MARKER, '', $utf8)
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if (-not $r.ok -or $r.msg -ne "coop-data-doc $pinDoc matches manifest" -or @(Get-Calls | Where-Object { $_ -match '^PIPX (install|uninstall) ' }).Count -ne 0) { Ko 'the converge after the way round is not a no-op' (Show-Run $r) }
  else { Ok 'the next converge finds the tool at its pin and installs nothing' }

  # --- 3. another failure of the force: nothing is removed ---------------------
  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe '^install --force ' -FailOut $noMatch
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if (@(Get-Calls | Where-Object { $_ -match 'uninstall' }).Count -ne 0 -or @(Get-Calls).Count -ne 1) { Ko 'no matching distribution: pipx was called again after the failed force (an uninstall, or the way round)' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne "failed to converge coop-data-doc to ${pinDoc}: ERROR: No matching distribution found for $specDoc") { Ko 'no matching distribution: the unit does not say that line' (Show-Run $r) }
  elseif (((Get-Installed) -join '|') -ne "package coop-data-doc $old") { Ko 'no matching distribution: the tool did not stay as it was' (Show-Run $r) }
  else { Ok 'a force that fails for another reason (no matching distribution) removes nothing, and the unit says that reason' }
  $denied = "creating virtual environment...`n[WinError 5] Access is denied: 'C:\Users\a\pipx\venvs\coop-data-doc\Scripts\python.exe'`nInstalling to existing venv 'coop-data-doc'`n"
  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe '^install --force ' -FailOut $denied
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if (@(Get-Calls).Count -ne 1 -or $r.ok -or $r.msg -notlike "failed to converge coop-data-doc to ${pinDoc}: ?WinError 5? Access is denied: *" -or $r.msg -like '*Installing to existing venv*') { Ko 'access denied: the unit does not say the line that explains it, or pipx was called again' (Show-Run $r) }
  else { Ok 'a force that fails with access denied removes nothing, and the unit says the denied line, not pipx''s last line' }

  # --- 4. the refusal, and the way round fails ---------------------------------
  $noSpace = "ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device`n"
  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe ('^install ' + [regex]::Escape($specDoc) + '$') -FailOut $noSpace
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  $wantMsg = "failed to converge coop-data-doc to ${pinDoc}: $refusalLine; the fresh install failed: ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device; coop-data-doc $old was installed again, so it still runs (coop update tries again)"
  if (((Get-Calls) -join '|') -ne ((@($wayRoundDoc) + @("PIPX install coop-data-doc==$old")) -join '|')) { Ko 'the fresh install fails: the version the tool had was not installed again as the last call' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne $wantMsg) { Ko 'the fresh install fails: the unit does not say why and that the tool still runs' ("want: $wantMsg`n" + (Show-Run $r)) }
  elseif (((Get-Installed) -join '|') -ne "package coop-data-doc $old") { Ko "the fresh install fails: pipx does not list the tool at $old again" (Show-Run $r) }
  else { Ok "the fresh install fails after the tool was removed: $old is installed again, and the unit says the refusal, the failure and that the tool still runs" }

  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe '^install coop-data-doc==' -FailOut $noSpace
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if ($r.ok -or $r.msg -notlike "failed to converge coop-data-doc to ${pinDoc}: $refusalLine; the fresh install failed: *; coop-data-doc is not installed now (coop update installs it again)") { Ko 'neither install works: the unit does not say the tool is not installed now' (Show-Run $r) }
  elseif (@(Get-Installed).Count -ne 0 -or @(Get-Calls)[-1] -ne "PIPX install coop-data-doc==$old") { Ko 'neither install works: the fixture did not reach the state it describes' (Show-Run $r) }
  else { Ok 'when the version the tool had cannot be installed again either, the unit says the tool is not installed now' }

  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe '--suffix' -FailOut $noMatch
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  $wantMsg = "failed to converge coop-data-doc to ${pinDoc}: $refusalLine; a fresh install could not be prepared either, so coop-data-doc stays as it is: ERROR: No matching distribution found for $specDoc"
  if (@(Get-Calls | Where-Object { $_ -eq 'PIPX uninstall coop-data-doc' }).Count -ne 0 -or ((Get-Installed) -join '|') -ne "package coop-data-doc $old") { Ko 'the probe fails: the working tool was removed, or the probe left behind' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne $wantMsg) { Ko 'the probe fails: the unit does not say the refusal and why a fresh install cannot be had' ("want: $wantMsg`n" + (Show-Run $r)) }
  else { Ok 'a probe that fails (nothing to install from) leaves the working tool in place; the unit says the refusal and the probe''s reason' }

  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc') -FailRe '^uninstall coop-data-doc$' -FailOut "PermissionError: [WinError 32] The process cannot access the file because it is being used by another process`n"
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc
  if (@(Get-Calls | Where-Object { $_ -eq "PIPX install $specDoc" }).Count -ne 0 -or ((Get-Installed) -join '|') -ne "package coop-data-doc $old") { Ko 'the tool cannot be removed: an install was tried over it, or the list changed' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -notlike "failed to converge coop-data-doc to ${pinDoc}: $refusalLine; coop-data-doc could not be removed to install it fresh: PermissionError: *") { Ko 'the tool cannot be removed: the unit does not say so' (Show-Run $r) }
  else { Ok 'a tool that cannot be removed stays as it is, and the unit says so with pipx''s reason' }

  # --- 5. the forced reinstall takes the same way round -------------------------
  Set-Machine -Installed @("package coop-data-doc $old") -Legacy @('coop-data-doc')
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc -Force $true
  if (((Get-Calls) -join '|') -ne ((@($wayRoundDoc) + @($injectDoc)) -join '|') -or -not $r.ok -or $r.msg -ne "coop-data-doc reinstalled ($specDoc)" -or ((Get-Installed) -join '|') -ne "package coop-data-doc $pinDoc") { Ko 'a forced reinstall pipx refuses did not take the way round to the pin' (Show-Run $r) }
  else { Ok 'a forced reinstall (coop install --force) that pipx refuses takes the same way round and ends at the pin' }
  Set-Machine -Installed @("package coop-data-doc $pinDoc") -Legacy @('coop-data-doc') -FailRe '^install --force ' -FailOut $noMatch
  $r = Invoke-CoopPipxConverge -Package 'coop-data-doc' -Pin $pinDoc -Force $true
  if (@(Get-Calls).Count -ne 1 -or $r.ok -or $r.msg -ne "failed to reinstall coop-data-doc ($specDoc): ERROR: No matching distribution found for $specDoc" -or ((Get-Installed) -join '|') -ne "package coop-data-doc $pinDoc") { Ko 'a forced reinstall that fails for another reason removed something or lost its reason' (Show-Run $r) }
  else { Ok 'a forced reinstall that fails for another reason removes nothing and says that reason' }

  # --- 6. an explicit interpreter, and the tool from a release wheel ------------
  $specFab = "ms-fabric-cli==$pinFab"
  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli')
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Python $realPy
  $wantFab = @(Get-FreshInstallCalls 'ms-fabric-cli' "install --force --python $realPy $specFab" "install --suffix _coopnext --python $realPy $specFab" "install --python $realPy $specFab")
  if (((Get-Calls) -join '|') -ne ($wantFab -join '|') -or -not $r.ok -or $r.msg -ne "ms-fabric-cli converged $old -> $pinFab") { Ko 'a tool on an explicit interpreter: the probe and the fresh install did not carry --python' (Show-Run $r) }
  else { Ok 'a tool on an explicit interpreter (the Fabric CLI) takes the way round with --python on the probe and the fresh install' }
  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli') -FailRe ('^install --python .* ' + [regex]::Escape($specFab) + '$') -FailOut $noSpace
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Python $realPy
  if (@(Get-Calls)[-1] -ne "PIPX install --python $realPy ms-fabric-cli==$old" -or $r.ok -or $r.msg -notlike "*; ms-fabric-cli $old was installed again, so it still runs (coop update tries again)" -or ((Get-Installed) -join '|') -ne "package ms-fabric-cli $old") { Ko 'a tool on an explicit interpreter: the version it had was not installed again on that interpreter' (Show-Run $r) }
  else { Ok 'the version it had goes back on the same interpreter when the fresh install fails' }

  $wheels = Join-Path $t 'wheels'
  New-Item -ItemType Directory -Force -Path $wheels | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $wheels "coop_sql_source_control-$pinSqlsc-py3-none-any.whl"), 'stub', $utf8)
  $env:COOP_BUNDLED_WHEELS = $wheels
  $specSqlsc = "coop-sql-source-control==$pinSqlsc"
  Set-Machine -Installed @("package coop-sql-source-control $old") -Legacy @('coop-sql-source-control')
  $r = Invoke-CoopPipxConverge -Package 'coop-sql-source-control' -Pin $pinSqlsc
  Remove-Item Env:\COOP_BUNDLED_WHEELS -ErrorAction SilentlyContinue
  $wantSqlsc = @(Get-FreshInstallCalls 'coop-sql-source-control' "install --force $specSqlsc" "install --suffix _coopnext $specSqlsc" "install $specSqlsc")
  if (((Get-Calls) -join '|') -ne ($wantSqlsc -join '|') -or -not $r.ok -or $r.msg -ne "coop-sql-source-control converged $old -> $pinSqlsc" -or ((Get-Installed) -join '|') -ne "package coop-sql-source-control $pinSqlsc") { Ko 'the tool from a release wheel did not take the way round to its pin' (Show-Run $r) }
  elseif ($env:PIP_NO_INDEX -or $env:PIP_FIND_LINKS) { Ko 'the wheel-folder settings of a pipx call were left in the environment' "PIP_NO_INDEX=$($env:PIP_NO_INDEX) PIP_FIND_LINKS=$($env:PIP_FIND_LINKS)" }
  else { Ok 'the tool that comes from a release wheel (coop-sql-source-control, from the package''s wheel folder) takes the way round to its pin' }

  # --- 7. Coop-PipxFailureTail ---------------------------------------------------
  $bad = @()
  $real = $refusalText -f 'coop-data-doc'
  $got = Coop-PipxFailureTail $real
  if ($got -ne $refusalLine) { $bad += "pipx 1.19.3's refusal: '$got'" }
  $got = Coop-PipxFailureTail ($real -replace "`n", "`r`n")
  if ($got -ne $refusalLine) { $bad += "the refusal with CRLF line ends: '$got'" }
  $got = Coop-PipxFailureTail "creating virtual environment...`n`ninstalling coop-data-doc...`n  done with nothing to say  `n`n"
  if ($got -ne 'done with nothing to say') { $bad += "nothing explains it (the last line, trimmed): '$got'" }
  $got = Coop-PipxFailureTail "Installing to existing venv 'coop-data-doc'`n"
  if ($got -ne "Installing to existing venv 'coop-data-doc'") { $bad += "one line that explains nothing: '$got'" }
  $got = Coop-PipxFailureTail "Could not find package coop-data-doc`nERROR: No matching distribution found for $specDoc`nError installing coop-data-doc.`n"
  if ($got -ne "ERROR: No matching distribution found for $specDoc") { $bad += "pip's ERROR line comes first: '$got'" }
  $got = Coop-PipxFailureTail "resolving...`nNo matching distribution found for $specDoc`nPackage cannot be installed`nInstalling to existing venv 'coop-data-doc'`n"
  if ($got -ne "No matching distribution found for $specDoc") { $bad += "the first line that explains it, not a later one: '$got'" }
  foreach ($word in @('Fatal error from pip', 'pip FAILED to build', 'Cannot determine the package name', 'could not open the file', 'no matching version', 'coop-data-doc requires Python 3.13', 'pipx refuses this', 'python3.13 was not found', 'Access is denied')) {
    $got = Coop-PipxFailureTail "starting`n$word`nlast line`n"
    if ($got -ne $word) { $bad += "'$word' explains a failure: '$got'" }
  }
  $long = 'this record ' + ('x' * 300)
  $got = Coop-PipxFailureTail "$long`nlast line`n"
  if ($got.Length -ne 160 -or $got -ne ($long.Substring(0, 157) + '...')) { $bad += "a long explaining line is cut at 160: $($got.Length) characters" }
  $got = Coop-PipxFailureTail ("first`n" + ('y' * 300) + "`n")
  if ($got.Length -ne 160 -or -not $got.EndsWith('...')) { $bad += "a long last line is cut at 160: $($got.Length) characters" }
  if ((Coop-PipxFailureTail $real) -match "[`r`n]") { $bad += 'the reason is more than one line' }
  if ((Coop-PipxFailureTail '') -ne '' -or (Coop-PipxFailureTail "`n  `n") -ne '') { $bad += 'no output does not read as no reason' }
  # Windows PowerShell 5.1 wraps the first stderr line of a native command in an
  # error record; its own two trailer lines are not pipx's reason.
  $wrapped = "python.exe : creating virtual environment...`nAt C:\coop\lib\common.ps1:5395 char:25`n    + CategoryInfo          : NotSpecified: (creating virtual environment...:String) [], RemoteException`n    + FullyQualifiedErrorId : NativeCommandError`n `nPackage cannot be installed`nInstalling to existing venv 'coop-data-doc'`n"
  $got = Coop-PipxFailureTail $wrapped
  if ($got -ne 'Package cannot be installed') { $bad += "PowerShell's error-record trailer is not the reason: '$got'" }
  if ($bad.Count) { Ko 'Coop-PipxFailureTail names the wrong line' ($bad -join "`n") }
  else { Ok 'Coop-PipxFailureTail: the first line that explains the failure (pipx 1.19.3''s refusal, not "Installing to existing venv"), pip''s ERROR line before it, the last line when nothing explains it, one line of 160 characters at most' }

  # --- 8. --edge on an explicit interpreter (coop update --edge, the Fabric CLI) --
  # The spec is the bare package there; the fake pipx installs $latest for it.
  $latest = '9.9.9'
  $edgeFailed = "failed to update ms-fabric-cli with Python $realPy"
  $refusalFab = 'ms-fabric-cli: this record has no preinstall history. Set preinstall_packages'
  $wayRoundEdge = @(Get-FreshInstallCalls 'ms-fabric-cli' "install --force --python $realPy ms-fabric-cli" "install --suffix _coopnext --python $realPy ms-fabric-cli" "install --python $realPy ms-fabric-cli")
  Set-Machine -Installed @("package ms-fabric-cli $old")
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python $realPy
  if (((Get-Calls) -join '|') -ne "PIPX install --force --python $realPy ms-fabric-cli" -or -not $r.ok -or $r.msg -ne "ms-fabric-cli updated to latest ($latest)") { Ko '--edge, a pipx that takes the force: not one unpinned install --force on the interpreter' (Show-Run $r) }
  else { Ok '--edge on an explicit interpreter: a pipx that takes the unpinned install --force is called once and nothing is removed' }

  Set-Machine -Installed @("package ms-fabric-cli $old", "package coop-data-doc $pinDoc") -Legacy @('ms-fabric-cli', 'coop-data-doc')
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python $realPy
  if (((Get-Calls) -join '|') -ne ($wayRoundEdge -join '|')) { Ko '--edge, the refusal: the calls are not force, probe install, probe removed, tool removed, plain install, each with --python' (Show-Run $r) }
  elseif (-not $r.ok -or $r.msg -ne "ms-fabric-cli updated to latest ($latest)") { Ko "--edge, the refusal: the result is not 'updated to latest ($latest)'" (Show-Run $r) }
  elseif (((Get-Installed) -join '|') -ne "package coop-data-doc $pinDoc|package ms-fabric-cli $latest") { Ko '--edge, the refusal: pipx does not list the tool at the latest version alone (the probe left behind, or another tool touched)' (Show-Run $r) }
  else { Ok "--edge on an explicit interpreter, and pipx refuses the force: the way round with --python on the probe and the fresh install; the tool is at the latest version and the result reads updated to latest ($latest)" }

  $noMatchFab = "ERROR: Could not find a version that satisfies the requirement ms-fabric-cli (from versions: none)`nERROR: No matching distribution found for ms-fabric-cli`nError installing ms-fabric-cli.`n"
  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli') -FailRe '^install --force ' -FailOut $noMatchFab
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python $realPy
  if (@(Get-Calls | Where-Object { $_ -match 'uninstall' }).Count -ne 0 -or @(Get-Calls).Count -ne 1) { Ko '--edge, no matching distribution: pipx was called again after the failed force (an uninstall, or the way round)' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne $edgeFailed) { Ko '--edge, no matching distribution: the unit message is not the one it was' ("want: $edgeFailed`n" + (Show-Run $r)) }
  elseif (((Get-Installed) -join '|') -ne "package ms-fabric-cli $old") { Ko '--edge, no matching distribution: the tool did not stay as it was' (Show-Run $r) }
  else { Ok '--edge on an explicit interpreter: a force that fails for another reason (no matching distribution) removes nothing, and the unit message is unchanged' }

  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli') -FailRe '^install --python .* ms-fabric-cli$' -FailOut $noSpace
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python $realPy
  $wantMsg = "${edgeFailed}: $refusalFab; the fresh install failed: ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device; ms-fabric-cli $old was installed again, so it still runs (coop update tries again)"
  if (((Get-Calls) -join '|') -ne ((@($wayRoundEdge) + @("PIPX install --python $realPy ms-fabric-cli==$old")) -join '|')) { Ko '--edge, the fresh install fails: the version the tool had was not installed again on the same interpreter as the last call' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne $wantMsg) { Ko '--edge, the fresh install fails: the unit does not say the refusal, the failure and that the tool still runs' ("want: $wantMsg`n" + (Show-Run $r)) }
  elseif (((Get-Installed) -join '|') -ne "package ms-fabric-cli $old") { Ko "--edge, the fresh install fails: pipx does not list the tool at $old again" (Show-Run $r) }
  else { Ok "--edge on an explicit interpreter: when the fresh install fails, $old goes back on the same interpreter (--python), and the unit says the refusal, the failure and that the tool still runs" }

  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli') -FailRe '--suffix' -FailOut $noMatchFab
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python $realPy
  $wantMsg = "${edgeFailed}: $refusalFab; a fresh install could not be prepared either, so ms-fabric-cli stays as it is: ERROR: No matching distribution found for ms-fabric-cli"
  if (@(Get-Calls | Where-Object { $_ -eq 'PIPX uninstall ms-fabric-cli' }).Count -ne 0 -or ((Get-Installed) -join '|') -ne "package ms-fabric-cli $old") { Ko '--edge, the probe fails: the working tool was removed, or the probe left behind' (Show-Run $r) }
  elseif ($r.ok -or $r.msg -ne $wantMsg) { Ko '--edge, the probe fails: the unit does not say the refusal and why a fresh install cannot be had' ("want: $wantMsg`n" + (Show-Run $r)) }
  else { Ok '--edge on an explicit interpreter: a probe that fails leaves the working tool in place; the unit says the refusal and the probe''s reason' }

  # pipx fetches the interpreter (no local 3.10-3.13): its flag and the version
  # ride along on every install of the way round, the restore included.
  $fetch = '--fetch-python=missing'
  $wayRoundFetch = @(Get-FreshInstallCalls 'ms-fabric-cli' "install --force $fetch --python 3.12 ms-fabric-cli" "install --suffix _coopnext $fetch --python 3.12 ms-fabric-cli" "install $fetch --python 3.12 ms-fabric-cli")
  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli')
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python '3.12' -FetchPython $fetch
  if (((Get-Calls) -join '|') -ne ($wayRoundFetch -join '|') -or -not $r.ok -or $r.msg -ne "ms-fabric-cli updated to latest ($latest)" -or ((Get-Installed) -join '|') -ne "package ms-fabric-cli $latest") { Ko '--edge with a fetched interpreter: the probe and the fresh install did not carry the fetch flag and --python' (Show-Run $r) }
  else { Ok '--edge with an interpreter pipx fetches: the fetch flag and --python are on the probe and the fresh install' }
  Set-Machine -Installed @("package ms-fabric-cli $old") -Legacy @('ms-fabric-cli') -FailRe '^install --fetch-python=missing --python 3\.12 ms-fabric-cli$' -FailOut $noSpace
  $r = Invoke-CoopPipxConverge -Package 'ms-fabric-cli' -Pin $pinFab -Edge $true -Python '3.12' -FetchPython $fetch
  if (@(Get-Calls)[-1] -ne "PIPX install $fetch --python 3.12 ms-fabric-cli==$old" -or $r.ok -or $r.msg -notlike "failed to update ms-fabric-cli with Python 3.12: $refusalFab; the fresh install failed: *; ms-fabric-cli $old was installed again, so it still runs (coop update tries again)" -or ((Get-Installed) -join '|') -ne "package ms-fabric-cli $old") { Ko '--edge with a fetched interpreter: the version the tool had was not installed again with the fetch flag and --python' (Show-Run $r) }
  else { Ok '--edge with an interpreter pipx fetches: the version the tool had goes back with the same fetch flag and --python' }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail -ne 0) { Write-Host "  $G_CROSS pipx-refused-force tests FAILED" }
exit $fail
