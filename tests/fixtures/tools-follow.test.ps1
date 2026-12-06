#!/usr/bin/env pwsh
# This account's tools follow the package (F3; the dev VM, 2026-12-02: after the
# update task installed 0.46.0, coop-data-doc stayed at 1.6.4 until someone ran
# coop update by hand). Offline, any OS, sandboxed home:
#   A. the pure decision (Get-CoopToolsFollowDecision): clone / first-run /
#      current (the marker or a finished follow carries this package's tool
#      pins: the manifest hash alone, so a release that moved no pin is current
#      under its new version) / running / wait with the doubling backoff / due;
#      a junk pid in a record never throws; off through COOP_NO_TOOLS_FOLLOW;
#   B. the record: corrupt or foreign files read as none, a write is read back;
#   C. the notice texts (start, finished, failed, busy, running);
#   D. the in-use check against fake process rows (pipx environments only: the
#      npm tools are the package's, not the account's);
#   E. a simulated machine install (the snapshot, the runtime marker, the machine
#      marker): nothing recorded is a no-op; an older marker is due, the start
#      line goes to the console and the window's notices, the launch claims the
#      run and starts the worker through the built-in PowerShell (a recorder);
#      the worker body against stubbed convergence functions calls each of the
#      plan's per-account converges exactly once (never the npm tools: the
#      package carries them), records ok, writes the setup marker and
#      Test-CoopBundledToolsPending turns false; an up-to-date launch calls no
#      converge and starts nothing; a release that moved no pin (the marker's
#      hash under an older version) is a sync alone: no line, no worker, update
#      --check agrees; a failed converge leaves the marker unwritten,
#      records the failure and a retry comes only after the backoff; a tool in
#      use is skipped and reported busy when it or a library in its environment
#      is behind its pin, and ok when all is at it (the window's own MCP server:
#      no busy loop); a worker run by hand on an account never set up says
#      first-run and writes nothing; the marker's writer removes a record for
#      other pins; the told mark never overwrites a record that moved; a mutex
#      Windows refuses to open counts as held; the real `coop` launch (stub pi) prints
#      the start line and starts the worker (the mutation check: without the
#      trigger in Initialize-CoopLaunch / Invoke-LaunchPi this fails), and on a
#      no-pin release prints the sync line and starts nothing;
#      coop update --check and doctor's note say what coop does by itself;
#      a manual command (coop update, coop install, coop doctor --fix) and the
#      worker never converge the same pipx environments at once: with the
#      profile's mutex held by a worker the command says so and stops without
#      starting its setup (worker-first); the command holds the mutex for its
#      decision and its setup, its child script does not ask for it again, and
#      a worker or a launch started meanwhile does nothing (manual-first);
#   F. a developer clone: nothing decided, nothing written, nothing started.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-tools-follow-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $t | Out-Null

$saved = Save-Env @('PATH', 'HOME', 'USERPROFILE', 'COOP_DIR', 'COOP_AGENT_DIR', 'PI_CODING_AGENT_DIR', 'COOP_BUNDLED_RUNTIME', 'COOP_MACHINE_DIR', 'NO_COLOR',
  'COOP_NO_TOOLS_FOLLOW', 'COOP_NO_DOCS_REFRESH', 'COOP_BUILTIN_POWERSHELL', 'COOP_SKIP_AZ', 'COOP_AZ_BIN', 'COOP_NO_ONBOARD', 'COOP_NO_MODEL_LOGIN',
  'COOP_AUTO_UPDATE_LATEST', 'COOP_SKIP_UPDATE_CHECK', 'COOP_PIPX_BIN', 'COOP_PIPX_HOME', 'PIPX_STATE', 'COOP_FABRIC_MCP_TOKEN', 'COOP_DESKTOP_SPEC',
  'COOP_STANDARDS_ROOT', 'COOP_STANDARDS_STATE', 'COOP_STANDARDS_SNAPSHOT_ROOT', 'COOP_SKIP_EXT_CHECK', 'COOP_TEST_TF_CALLS', 'npm_config_prefix')
$saved += Save-Env @('COOP_TEST_MANUAL_LOG')
try {
  $manifest = [System.IO.File]::ReadAllText((Join-Path $root 'config\release-manifest.json')) | ConvertFrom-Json
  $piPin = [string]$manifest.pi.version
  $pinDoc = [string]$manifest.python_tools.'coop-data-doc'

  # --- A. the pure decision ---------------------------------------------------------------
  . (Join-Path $root 'lib\common.ps1')
  # Local kind, as the product's own (Get-Date).ToString('o') is: the strings carry the machine's UTC offset. (A time with no zone is read as UTC, so this passed on a UTC box and failed on the UTC-8 dev VM.)
  $now = [datetime]::SpecifyKind([datetime]'2026-12-02T10:00:00', [System.DateTimeKind]::Local)
  $want = '0.46.0+aaaaaaaaaaaaaaaa'
  $mk = { param($result, $finishedMinutesAgo, $attempts, $started = $null)
    $fin = if ($null -ne $finishedMinutesAgo) { $now.AddMinutes(-$finishedMinutesAgo).ToString('o') } else { '' }
    $st = if ($null -ne $started) { $now.AddMinutes(-$started).ToString('o') } else { $now.AddMinutes(-90).ToString('o') }
    [pscustomobject]@{ schema_version = 1; stamp = $want; result = $result; pid = 0; pid_started = 0; started = $st; finished = $fin; attempts = $attempts; pending = @('coop-data-doc: failed'); reported = $false } }
  $cases = @(
    @{ Label = 'a developer clone';                       Machine = $false; Done = '';        State = $null;                              Alive = $false; Want = 'clone' },
    @{ Label = 'nothing recorded (the window''s setup)'; Machine = $true;  Done = '';        State = $null;                              Alive = $false; Want = 'first-run' },
    @{ Label = 'the marker names this package';          Machine = $true;  Done = $want;     State = $null;                              Alive = $false; Want = 'current' },
    @{ Label = 'no manifest stamp';                      Machine = $true;  Done = 'x';       State = $null;                              Alive = $false; Want = 'current'; NoWant = $true },
    @{ Label = 'an older marker, no record';             Machine = $true;  Done = '0.45.0+b'; State = $null;                             Alive = $false; Want = 'due' },
    @{ Label = 'a record for another package';           Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'ok' 10 1 | ForEach-Object { $_.stamp = '0.45.0+b'; $_ }); Alive = $false; Want = 'due' },
    @{ Label = 'a finished follow for this package';     Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'ok' 10 1);                 Alive = $false; Want = 'current' },
    # A release that moved no pin (0.46.0 to 0.46.1, most of them): the tools are judged by the manifest hash alone.
    @{ Label = 'a no-pin release: the marker carries this hash under an older version'; Machine = $true; Done = '0.45.0+aaaaaaaaaaaaaaaa'; State = $null; Alive = $false; Want = 'current' },
    @{ Label = 'a finished follow for this hash under an older version'; Machine = $true; Done = '0.44.0+b'; State = (& $mk 'ok' 10 1 | ForEach-Object { $_.stamp = '0.45.0+aaaaaaaaaaaaaaaa'; $_ }); Alive = $false; Want = 'current' },
    @{ Label = 'a failed follow for this hash under an older version, 30 minutes ago'; Machine = $true; Done = '0.44.0+b'; State = (& $mk 'failed' 30 1 | ForEach-Object { $_.stamp = '0.45.0+aaaaaaaaaaaaaaaa'; $_ }); Alive = $false; Want = 'wait' },
    @{ Label = 'a record whose tools field names other pins'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'ok' 10 1 | ForEach-Object { $_ | Add-Member -NotePropertyName tools -NotePropertyValue 'cccccccccccccccc' -PassThru }); Alive = $false; Want = 'due' },
    @{ Label = 'a marker without a hash (an older coop wrote it)'; Machine = $true; Done = '0.45.0'; State = $null; Alive = $false; Want = 'due' },
    @{ Label = 'a record with a junk pid (hand-edited), 5 minutes ago'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'running' $null 1 5 | ForEach-Object { $_.pid = 'junk'; $_ }); Alive = $false; Want = 'wait' },
    @{ Label = 'a worker alive';                         Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'running' $null 1 5);       Alive = $true;  Want = 'running' },
    @{ Label = 'a fresh claim (pid 0, one minute ago: the worker is starting)'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'running' $null 1 1); Alive = $false; Want = 'running' },
    @{ Label = 'a claim from the future (clock set back)'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'running' $null 1 -30);    Alive = $false; Want = 'due' },
    @{ Label = 'a worker that died 5 minutes ago';       Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'running' $null 1 5);       Alive = $false; Want = 'wait' },
    @{ Label = 'a worker with a pid that died 1 minute ago'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'running' $null 1 1 | ForEach-Object { $_.pid = 4242; $_ }); Alive = $false; Want = 'wait' },
    @{ Label = 'a worker that died 61 minutes ago';      Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'running' $null 1 61);      Alive = $false; Want = 'due' },
    @{ Label = 'failed 30 minutes ago';                  Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'failed' 30 1);             Alive = $false; Want = 'wait' },
    @{ Label = 'failed 61 minutes ago';                  Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'failed' 61 1);             Alive = $false; Want = 'due' },
    @{ Label = 'busy 30 minutes ago';                    Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'busy' 30 1);               Alive = $false; Want = 'wait' },
    @{ Label = 'second failure 90 minutes ago (2 h backoff)'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'failed' 90 2);         Alive = $false; Want = 'wait' },
    @{ Label = 'second failure 121 minutes ago';         Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'failed' 121 2);            Alive = $false; Want = 'due' },
    @{ Label = 'tenth failure 23 hours ago (capped at a day)'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'failed' 1380 10);     Alive = $false; Want = 'wait' },
    @{ Label = 'tenth failure 25 hours ago';             Machine = $true;  Done = '0.45.0+b'; State = (& $mk 'failed' 1500 10);          Alive = $false; Want = 'due' },
    @{ Label = 'a failure recorded in the future (clock set back)'; Machine = $true; Done = '0.45.0+b'; State = (& $mk 'failed' -30 1);  Alive = $false; Want = 'due' },
    @{ Label = 'COOP_NO_TOOLS_FOLLOW';                   Machine = $true;  Done = '0.45.0+b'; State = $null;                             Alive = $false; Want = 'off'; Off = $true })
  $bad = @()
  foreach ($c in $cases) {
    $w = if ($c.NoWant) { '' } else { $want }
    $got = Get-CoopToolsFollowDecision -Machine $c.Machine -DoneStamp $c.Done -WantStamp $w -State $c.State -Now $now -WorkerAlive $c.Alive -Off ([bool]$c.Off)
    if ($got -ne $c.Want) { $bad += "$($c.Label): '$got' (want '$($c.Want)')" }
  }
  if ($bad.Count) { Ko 'the decision is wrong' ($bad -join "`n") }
  else { Ok 'the decision: clone and nothing recorded do nothing; the marker or a finished follow with this package''s tool pins (the hash alone: a no-pin release is current) is current; a live worker runs; a failure, a tool in use or a dead worker waits an hour, doubling per attempt up to a day; else due; a junk pid never throws' }
  if ((Get-CoopStampToolsKey '0.46.0+abcd') -ne 'abcd' -or (Get-CoopStampToolsKey '0.46.0') -ne '0.46.0' -or (Get-CoopStampToolsKey '') -ne '' -or (Get-CoopToolsFollowPid ([pscustomobject]@{ pid = 'junk' })) -ne 0 -or (Get-CoopToolsFollowPid ([pscustomobject]@{ pid = '42' })) -ne 42 -or (Get-CoopToolsFollowPid $null) -ne 0) { Ko 'the stamp key or the pid read is wrong' }
  else { Ok 'a stamp''s tools key is its hash (the whole stamp without one); a record''s pid reads as 0 when it is junk or missing' }
  if ((Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 1)) -ne 60 -or (Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 3)) -ne 240 -or (Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 12)) -ne 1440 -or (Get-CoopToolsFollowRetryMinutes $null) -ne 60) { Ko "the backoff: $(Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 1)) / $(Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 3)) / $(Get-CoopToolsFollowRetryMinutes (& $mk 'failed' 0 12))" }
  else { Ok 'the backoff is 60 minutes, doubling with each failed attempt, at most 1440' }

  # --- B. the record ---------------------------------------------------------------------
  $recFile = Join-Path $t 'rec\tools-follow.json'
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $recFile) | Out-Null
  $bad = @()
  if ($null -ne (Get-CoopToolsFollowState $recFile)) { $bad += 'a missing file is a record' }
  foreach ($text in @('garbage', '[]', '{"schema_version":2,"stamp":"x","result":"ok"}', '{"schema_version":1,"result":"ok"}', '{"schema_version":1,"stamp":"x"}', '{bad json')) {
    [System.IO.File]::WriteAllText($recFile, $text, $utf8)
    if ($null -ne (Get-CoopToolsFollowState $recFile)) { $bad += "read as a record: $text" }
  }
  Write-CoopToolsFollowState ([ordered]@{ schema_version = 1; stamp = $want; version = '0.46.0'; result = 'failed'; pid = 12; pid_started = 5; started = $now.ToString('o'); finished = $now.AddMinutes(3).ToString('o'); attempts = 2; pending = @('coop-data-doc: x'); reported = $false }) $recFile
  $back = Get-CoopToolsFollowState $recFile
  if (-not $back -or $back.stamp -ne $want -or $back.result -ne 'failed' -or [int]$back.attempts -ne 2 -or @($back.pending).Count -ne 1 -or (Format-CoopToolsFollowClock $back.finished) -ne '10:03') { $bad += "the written record reads back as: $($back | ConvertTo-Json -Compress)" }
  if (Get-ChildItem -LiteralPath (Split-Path -Parent $recFile) -Filter '*.tmp-*') { $bad += 'a temp file was left beside the record' }
  # A second write over the record (the worker's outcome over the launch's claim) is one step too.
  $back.result = 'ok'
  Write-CoopToolsFollowState $back $recFile
  if ((Get-CoopToolsFollowState $recFile).result -ne 'ok' -or (Get-ChildItem -LiteralPath (Split-Path -Parent $recFile) -Filter '*.tmp-*')) { $bad += 'a write over the record failed or left a temp file' }
  # A write that cannot be put in place (here: the record's path is a directory) raises its error
  # and leaves no temp file; before, Move-Item put the temp file inside the directory and said
  # nothing, so the caller took the write for done.
  $recDir = Join-Path $t 'rec-dir\tools-follow.json'
  New-Item -ItemType Directory -Force -Path $recDir | Out-Null
  $threw = $false
  try { Write-CoopToolsFollowState ([ordered]@{ schema_version = 1; stamp = $want; result = 'ok' }) $recDir } catch { $threw = $true }
  $left = @(Get-ChildItem -LiteralPath (Split-Path -Parent $recDir) -Recurse -Force -File | ForEach-Object { $_.Name })
  if (-not $threw -or $left.Count -ne 0) { $bad += "a write that cannot land: threw=$threw left=$($left -join ', ')" }
  if ($bad.Count) { Ko 'the record is wrong' ($bad -join "`n") }
  else { Ok 'a corrupt, foreign or incomplete record reads as none; a written record reads back whole, a rewrite lands in one step, and a write that cannot land raises its error with no temp file left' }
  # The worker's command line on Windows (one string; the arguments quoted as the Windows parser reads them back).
  $argCases = @(
    @{ In = '-Run'; Want = '-Run' },
    @{ In = 'C:\Program Files\coop\scripts\tools-follow.ps1'; Want = '"C:\Program Files\coop\scripts\tools-follow.ps1"' },
    @{ In = 'C:\plain\path.ps1'; Want = 'C:\plain\path.ps1' },
    @{ In = 'C:\a b\'; Want = '"C:\a b\\"' },
    @{ In = 'say "hi"'; Want = '"say \"hi\""' },
    @{ In = 'x\"y'; Want = '"x\\\"y"' },
    @{ In = ''; Want = '""' })
  $bad = @()
  foreach ($c in $argCases) { $got = ConvertTo-CoopWindowsArgument $c.In; if ($got -ne $c.Want) { $bad += "[$($c.In)] -> [$got] (want [$($c.Want)])" } }
  if ($bad.Count) { Ko 'a Windows command-line argument is quoted wrong' ($bad -join "`n") }
  else { Ok 'the worker''s Windows command line quotes a path with spaces or quotes as the Windows parser reads it back (a plain token stays as it is)' }
  # A time read from the record: only a UTC one is converted to local; a local or a zone-less one
  # (Unspecified kind, as ConvertFrom-Json or a parsed string without a zone hand over) is taken
  # as local. .NET's ToLocalTime shifts an Unspecified value as if it were UTC (an 8 hour error on
  # the UTC-8 dev VM). The runner runs this fixture under several TZ values.
  $tenUtc = [datetime]::SpecifyKind([datetime]'2026-12-02T10:00:00', [System.DateTimeKind]::Utc)
  $tenUtcLocal = $tenUtc.ToLocalTime().ToString('HH:mm', [System.Globalization.CultureInfo]::InvariantCulture)
  $tenLocal = [datetime]::SpecifyKind([datetime]'2026-12-02T10:00:00', [System.DateTimeKind]::Local)
  $offsetLocal = ([datetime]::Parse('2026-12-02T10:00:00-08:00', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind)).ToString('HH:mm', [System.Globalization.CultureInfo]::InvariantCulture)
  $times = @(
    @{ Label = 'a zone-less string';            Value = '2026-12-02T10:00:00';                 Want = '10:00' },
    @{ Label = 'an Unspecified-kind DateTime';  Value = [datetime]'2026-12-02T10:00:00';       Want = '10:00' },
    @{ Label = 'a Local-kind DateTime';         Value = $tenLocal;                             Want = '10:00' },
    @{ Label = 'the product''s own string';     Value = $tenLocal.ToString('o');               Want = '10:00' },
    @{ Label = 'a UTC-kind DateTime';           Value = $tenUtc;                               Want = $tenUtcLocal },
    @{ Label = 'a Z string';                    Value = '2026-12-02T10:00:00Z';                Want = $tenUtcLocal },
    @{ Label = 'a string with an offset';       Value = '2026-12-02T10:00:00-08:00';           Want = $offsetLocal },
    @{ Label = 'an empty string';               Value = '';                                    Want = '?' },
    @{ Label = 'garbage';                       Value = 'yesterday-ish';                       Want = '?' })
  $bad = @()
  foreach ($c in $times) { $got = Format-CoopToolsFollowClock $c.Value; if ($got -ne $c.Want) { $bad += "$($c.Label): '$got' (want '$($c.Want)')" } }
  if ($bad.Count) { Ko "a record time is read wrong (TZ=$env:TZ, local offset $([System.TimeZoneInfo]::Local.BaseUtcOffset))" ($bad -join "`n") }
  else { Ok "a record time: local and zone-less values are taken as local, only UTC is converted (TZ=$env:TZ, local offset $([System.TimeZoneInfo]::Local.BaseUtcOffset))" }

  # --- C. the notice texts -----------------------------------------------------------------
  $failedState = & $mk 'failed' 10 1 20
  $busyState = & $mk 'busy' 10 1 20; $busyState.pending = @('coop-data-doc: in use by a running process; skipped')
  $okState = & $mk 'ok' 10 1 20
  $bad = @()
  $l = @(Get-CoopToolsFollowLines -Action 'due' -Version '0.46.0' -State $null -Now $now -Names "coop-data-doc $pinDoc, Microsoft Fabric CLI 1.9.0")
  if ($l.Count -ne 1 -or $l[0] -notmatch "^Updating this account's coop tools to match coop 0\.46\.0 in the background \(coop-data-doc $([regex]::Escape($pinDoc)), Microsoft Fabric CLI 1\.9\.0\)\. coop stays usable; the next launch says how it went, and coop update does it now\.$") { $bad += "due: $($l -join ' | ')" }
  $l = @(Get-CoopToolsFollowLines -Action 'due' -Version '0.46.0' -State $failedState -Now $now -Names 'x' -Report $true)
  if ($l.Count -ne 1 -or $l[0] -notmatch 'The run at 09:40 did not finish \(coop-data-doc: failed\); this is the next try\.$') { $bad += "due again: $($l -join ' | ')" }
  $l = @(Get-CoopToolsFollowLines -Action 'current' -Version '0.46.0' -State $okState -Now $now -Report $true)
  if ($l.Count -ne 1 -or $l[0] -ne "This account's coop tools now match coop 0.46.0 (updated in the background at 09:50).") { $bad += "finished: $($l -join ' | ')" }
  if (@(Get-CoopToolsFollowLines -Action 'current' -Version '0.46.0' -State $okState -Now $now -Report $false).Count -ne 0) { $bad += 'a told outcome is told again' }
  if (@(Get-CoopToolsFollowLines -Action 'current' -Version '0.46.0' -State $null -Now $now -Report $true).Count -ne 0) { $bad += 'current without a record speaks' }
  $l = @(Get-CoopToolsFollowLines -Action 'wait' -Version '0.46.0' -State $failedState -Now $now -Report $true)
  if ($l.Count -ne 1 -or $l[0] -notmatch "^This account's coop tools are still behind coop 0\.46\.0: coop-data-doc: failed \(log: .*tools-follow\.log\)\. coop tries again at the next launch after 10:50; to do it now: coop update$") { $bad += "failed: $($l -join ' | ')" }
  $l = @(Get-CoopToolsFollowLines -Action 'wait' -Version '0.46.0' -State $busyState -Now $now -Report $true)
  if ($l.Count -ne 1 -or $l[0] -notmatch "^This account's coop tools are still behind coop 0\.46\.0: a tool was in use \(coop-data-doc: in use by a running process; skipped\)\. coop tries again at the next launch after 10:50; to do it now, close coop and run: coop update$") { $bad += "busy: $($l -join ' | ')" }
  if (@(Get-CoopToolsFollowLines -Action 'wait' -Version '0.46.0' -State $failedState -Now $now -Report $false).Count -ne 0) { $bad += 'a told failure is told again' }
  $l = @(Get-CoopToolsFollowLines -Action 'running' -Version '0.46.0' -State (& $mk 'running' $null 1 3) -Now $now)
  if ($l.Count -ne 1 -or $l[0] -ne 'coop is still updating this account''s tools to match coop 0.46.0 (started 09:57); the next launch says how it went.') { $bad += "running: $($l -join ' | ')" }
  foreach ($a in @('clone', 'first-run', 'off')) { if (@(Get-CoopToolsFollowLines -Action $a -Version '0.46.0' -State $failedState -Now $now -Report $true).Count -ne 0) { $bad += "$a speaks" } }
  if ($bad.Count) { Ko 'the notice texts are wrong' ($bad -join "`n") }
  else { Ok 'the notices: one line when the update starts (the tools and pins, coop update as the way to do it now), one when it finished, one when it failed or a tool was in use (what is behind, when it retries, coop update); told once' }

  # --- D. the in-use check -----------------------------------------------------------------
  $venvs = 'C:\Users\a\.local\pipx\venvs'
  $rows = @(
    [pscustomobject]@{ Name = 'python.exe'; ProcessId = 11; ExecutablePath = 'C:\Users\a\.local\pipx\venvs\coop-data-doc\Scripts\python.exe'; CommandLine = 'python.exe -m coop_data_doc scan' },
    [pscustomobject]@{ Name = 'node.exe'; ProcessId = 12; ExecutablePath = 'C:\Program Files\coop\resources\runtime\node\node.exe'; CommandLine = '"C:\Program Files\coop\resources\runtime\node\node.exe" "C:\Program Files\coop\resources\runtime\npm\node_modules\@microsoft\powerbi-modeling-mcp\dist\index.js"' },
    [pscustomobject]@{ Name = 'python.exe'; ProcessId = 13; ExecutablePath = 'C:\Users\a\.local\pipx\venvs\coop-data-doc-other\Scripts\python.exe'; CommandLine = 'python.exe' },
    [pscustomobject]@{ Name = 'fab.exe'; ProcessId = $PID; ExecutablePath = 'C:\Users\a\.local\pipx\venvs\ms-fabric-cli\Scripts\fab.exe'; CommandLine = 'fab' },
    [pscustomobject]@{ Name = 'System'; ProcessId = 4; ExecutablePath = $null; CommandLine = $null })
  $busy = @(Get-CoopToolsInUse -PipxTools @('coop-data-doc', 'coop-schema-compare', 'ms-fabric-cli') -Processes $rows -VenvsDir $venvs)
  if (($busy -join ',') -ne 'coop-data-doc') { Ko "Get-CoopToolsInUse: $($busy -join ',')" }
  elseif (@(Get-CoopToolsInUse -PipxTools @('coop-data-doc') -Processes @() -VenvsDir $venvs).Count -ne 0) { Ko 'Get-CoopToolsInUse finds a tool in use with no processes' }
  else { Ok 'a process running from a tool''s pipx environment makes that tool busy; this process, node programs and other environments do not' }

  # --- E. a simulated machine install -----------------------------------------------------
  . (Join-Path $root 'scripts\machine-install.ps1')
  . (Join-Path $root 'scripts\auto-update.ps1')
  $fakeApp = Join-Path $t 'app'
  $snapshot = Join-Path $fakeApp 'resources\coop'
  $runtime = Join-Path $fakeApp 'resources\runtime'
  New-Item -ItemType Directory -Force -Path (Join-Path $snapshot 'scripts'), (Join-Path $runtime 'node'), (Join-Path $runtime 'npm') | Out-Null
  foreach ($d in @('bin', 'lib', 'config')) { Copy-Item -LiteralPath (Join-Path $root $d) -Destination (Join-Path $snapshot $d) -Recurse -Force }
  foreach ($f in @('tools-follow.ps1', 'auto-update.ps1', 'update.ps1', 'doctor.ps1')) { Copy-Item -LiteralPath (Join-Path $root "scripts\$f") -Destination (Join-Path $snapshot "scripts\$f") }
  [System.IO.File]::WriteAllText((Join-Path $snapshot 'VERSION'), "0.46.0`n", $utf8)
  [System.IO.File]::WriteAllText((Join-Path $runtime 'coop-runtime.json'), '{"schema":1,"node":{"dir":"node"},"npm":{"prefix":"npm"}}', $utf8)
  [System.IO.File]::WriteAllText((Join-Path $runtime 'machine-install.json'), (Get-CoopMachineInstallMarkerJson $fakeApp '0.46.0'), $utf8)
  $machineDir = Join-Path $t 'ProgramData\coop'
  Write-CoopUpdateStateFile (Join-Path $machineDir 'update-state.json') (New-CoopUpdateState 'up to date' '0.46.0' '' '0.46.0' 'https://github.com/kabukisensei/coop-agent/releases/tag/v0.46.0')
  $home2 = New-SandboxHome (Join-Path $t 'home')
  $env:HOME = $home2; $env:USERPROFILE = $home2
  # COOP_DIR too: this process's $HOME automatic variable does not follow the
  # environment, and the in-process parts below must never touch the real ~/.coop.
  $env:COOP_DIR = $home2
  $env:COOP_BUNDLED_RUNTIME = $runtime
  $env:COOP_MACHINE_DIR = $machineDir
  $env:NO_COLOR = '1'
  $env:COOP_SKIP_AZ = '1'; $env:COOP_AZ_BIN = Join-Path $t 'no-az'
  $env:COOP_NO_ONBOARD = '1'; $env:COOP_NO_MODEL_LOGIN = '1'; $env:COOP_NO_DOCS_REFRESH = '1'
  $env:COOP_AUTO_UPDATE_LATEST = '0.46.0'
  foreach ($n in @('COOP_STANDARDS_ROOT', 'COOP_STANDARDS_STATE', 'COOP_STANDARDS_SNAPSHOT_ROOT', 'COOP_SKIP_EXT_CHECK', 'COOP_FABRIC_MCP_TOKEN', 'COOP_DESKTOP_SPEC')) { Remove-Item -LiteralPath "Env:\$n" -ErrorAction SilentlyContinue }
  # The runners set this for every other fixture; this one tests the follow.
  Remove-Item Env:\COOP_NO_TOOLS_FOLLOW -ErrorAction SilentlyContinue
  # The agent dir carries the shipped extension lock, and the stub pi reports the
  # manifest's version, so the extension tree is not what keeps a setup pending.
  $env:COOP_AGENT_DIR = Join-Path $home2 '.coop\agent'; $env:PI_CODING_AGENT_DIR = $env:COOP_AGENT_DIR
  New-Item -ItemType Directory -Force -Path (Join-Path $env:COOP_AGENT_DIR 'npm') | Out-Null
  Copy-Item -LiteralPath (Join-Path $root 'config\extensions-lock.json') -Destination (Join-Path $env:COOP_AGENT_DIR 'npm\package-lock.json') -Force
  [System.IO.File]::WriteAllText((Join-Path $env:COOP_AGENT_DIR '.coop-fetch-stamp'), '')
  $bin = Join-Path $t 'bin'
  $realPy = Get-FixturePython
  if (-not $realPy) { throw 'python3 is required for the stubs' }
  $piMarker = Join-Path $t 'pi-ran'
  $null = New-PyStub $bin 'pi' "import sys`nif sys.argv[1:2] == ['--version']:`n    print('pi $piPin')`n    sys.exit(0)`nopen(r'''$piMarker''', 'w').close()`nsys.exit(0)`n"
  $null = New-PyStub $bin 'npm' "import sys`nif sys.argv[1:2] == ['--version']:`n    print('10.0.0')`nsys.exit(0)`n"
  # The built-in PowerShell stand-in: records its arguments, starts nothing.
  $env:COOP_TEST_TF_CALLS = Join-Path $t 'builtin-powershell.jsonl'
  $env:COOP_BUILTIN_POWERSHELL = New-PyStub (Join-Path $t 'builtin') 'builtin-powershell' "import json, os, sys`nwith open(os.environ['COOP_TEST_TF_CALLS'], 'a', encoding='utf-8') as fh:`n    fh.write(json.dumps(sys.argv[1:]) + '\n')`nprivate = [n for n in ('COOP_FABRIC_MCP_TOKEN', 'COOP_DESKTOP_SPEC', 'COOP_FIRST_RUN', 'COOP_BOOT_LOG', 'COOP_BOOT_STATUS', 'COOP_BOOT_PHASE') if n in os.environ]`nwith open(os.environ['COOP_TEST_TF_CALLS'] + '.env', 'a', encoding='utf-8') as fh:`n    fh.write(json.dumps(private) + '\n')`nsys.exit(0)`n"
  $env:PATH = "$bin$sep$($saved['PATH'])"
  function Get-WorkerCalls {
    param([switch]$NoWait)
    # Windows PowerShell 5.1 hands a JSON array from ConvertFrom-Json over as ONE object (7 unrolls it): the inner ForEach-Object unrolls it on both.
    # The recorder runs detached (sh backgrounds it off Windows), so its file
    # may land a few milliseconds after the start returns: a bounded wait for a
    # file that is sure to appear, not a timing test. The no-start cases pass
    # -NoWait and read at once (the wait would cost them five seconds each).
    if (-not $NoWait) { for ($i = 0; $i -lt 50; $i++) { if (Test-Path -LiteralPath $env:COOP_TEST_TF_CALLS) { break }; Start-Sleep -Milliseconds 100 } }
    if (-not (Test-Path -LiteralPath $env:COOP_TEST_TF_CALLS)) { return @() }
    return @(Get-Content -LiteralPath $env:COOP_TEST_TF_CALLS | Where-Object { $_ } | ForEach-Object { (($_ | ConvertFrom-Json) | ForEach-Object { $_ }) -join ' ' })
  }
  function Clear-WorkerCalls { Remove-Item -LiteralPath $env:COOP_TEST_TF_CALLS, ($env:COOP_TEST_TF_CALLS + '.env') -Force -ErrorAction SilentlyContinue }

  $script:CoopRoot = $snapshot
  . (Join-Path $snapshot 'lib\common.ps1')
  $script:CoopRoot = $snapshot
  $script:CoopVersion = '0.46.0'
  $marker = Get-CoopBundledSetupMarker
  $record = Get-CoopToolsFollowFile
  $wantStamp = Get-CoopBundledSetupStamp
  if (-not (Test-CoopMachineInstall) -or -not (Test-CoopBundledRuntime) -or $wantStamp -notmatch '^0\.46\.0\+[0-9a-f]{16}$') { Ko "the simulated machine install is not one: machine=$(Test-CoopMachineInstall) runtime=$(Test-CoopBundledRuntime) stamp=$wantStamp" }
  else { Ok 'the snapshot is this machine''s install with a bundled runtime; the stamp is the version plus the manifest hash' }

  # E1. nothing recorded: the window's first launch runs the full setup; a launch decides and starts nothing.
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  $started = Start-CoopToolsFollowAtLaunch
  if ($script:CoopToolsFollowPlan.Action -ne 'first-run' -or $script:CoopWarnSink.Count -ne 0 -or $started -ne 'none' -or (Test-Path -LiteralPath $record) -or -not (Test-CoopBundledToolsPending)) { Ko "nothing recorded: action=$($script:CoopToolsFollowPlan.Action) lines=$($script:CoopWarnSink -join ' | ') started=$started record=$(Test-Path -LiteralPath $record)" }
  else { Ok 'nothing recorded for the account: the launch says and starts nothing (the window''s first launch runs the full setup once, not twice)' }
  $setup = Resolve-CoopBundledSetupAction
  if ($setup.Action -ne 'install' -or -not $setup.ToolsPending -or $setup.ToolsFollow) { Ko "the window's setup action with nothing recorded: $($setup | ConvertTo-Json -Compress)" }
  else { Ok 'the window''s first launch on an account with nothing recorded runs the full setup (install), with no follow' }
  # The worker run by hand on such an account (scripts\tools-follow.ps1 -Run) converges nothing and writes no
  # record: an "ok" record here made Test-CoopBundledToolsPending false and the window's first launch a sync
  # instead of the full install (no onboarding, no per-user cleanup).
  $manual = Invoke-CoopToolsFollowRun
  $setup = Resolve-CoopBundledSetupAction
  if ($manual -ne 'first-run' -or (Test-Path -LiteralPath $record) -or $setup.Action -ne 'install' -or -not (Test-CoopBundledToolsPending)) { Ko "a worker run by hand on an account never set up: result=$manual record=$(Test-Path -LiteralPath $record) window action=$($setup.Action)" }
  else { Ok 'a worker run by hand on an account never set up says first-run, writes no record, and the window''s first launch still runs the full setup' }
  # A record alone (no marker) never stands in for the first setup either.
  Write-CoopToolsFollowState ([ordered]@{ schema_version = 1; stamp = $wantStamp; tools = (Get-CoopStampToolsKey $wantStamp); version = '0.46.0'; result = 'ok'; pid = 0; pid_started = 0; started = (Get-Date).ToString('o'); finished = (Get-Date).ToString('o'); attempts = 1; pending = @(); reported = $true })
  $setup = Resolve-CoopBundledSetupAction
  Remove-Item -LiteralPath $record -Force
  if ($setup.Action -ne 'install' -or -not $setup.ToolsPending -or -not (Test-CoopBundledToolsPending)) { Ko "an ok record with no marker: $($setup | ConvertTo-Json -Compress)" }
  else { Ok 'an ok record with no setup marker (nothing was ever installed) still means the full setup' }

  # E2a. a release that moved no pin (0.46.0 to 0.46.1, most releases): the marker carries this manifest hash
  # under an older version. The tools are current; only the version's sync is pending: no start line, no claim,
  # no worker, the window runs the sync alone, and coop update --check says the pins are there (as coop update
  # does, which reads Test-CoopBundledToolsPending). Before, the launch decided due from the full stamp, printed
  # the start line, started a worker that did nothing, and --check contradicted coop update.
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $marker) | Out-Null
  [System.IO.File]::WriteAllText($marker, '0.45.9+' + (Get-CoopStampToolsKey $wantStamp))
  Remove-Item -LiteralPath (Get-CoopBundledSyncMarker) -Force -ErrorAction SilentlyContinue
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  Clear-WorkerCalls
  $started = Start-CoopToolsFollowAtLaunch
  $setup = Resolve-CoopBundledSetupAction
  $bad = @()
  if ($script:CoopToolsFollowPlan.Action -ne 'current') { $bad += "action '$($script:CoopToolsFollowPlan.Action)' (want 'current')" }
  if ($script:CoopWarnSink.Count -ne 0) { $bad += "lines: $($script:CoopWarnSink -join ' | ')" }
  if ($started -ne 'none' -or @(Get-WorkerCalls -NoWait).Count -ne 0 -or (Test-Path -LiteralPath $record)) { $bad += "started=$started workers=$(@(Get-WorkerCalls -NoWait).Count) record=$(Test-Path -LiteralPath $record)" }
  if ($setup.Action -ne 'sync' -or $setup.ToolsPending -or $setup.ToolsFollow) { $bad += "the window's setup action: $($setup | ConvertTo-Json -Compress)" }
  if (Test-CoopBundledToolsPending) { $bad += 'Test-CoopBundledToolsPending (coop update''s judgement) says the tools are pending' }
  if ((Invoke-CoopToolsFollowRun) -ne 'current') { $bad += 'the worker run by hand converges on a no-pin release' }
  # The window's sync failed (nothing recorded for this version): the tools are still current, nothing starts.
  $script:CoopToolsFollowPlan = $null
  if ((Get-CoopToolsFollowLaunchPlan).Action -ne 'current' -or (Start-CoopToolsFollowAtLaunch) -ne 'none') { $bad += 'a failed window sync on a no-pin release starts a worker' }
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $checkOut = (@(& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $snapshot 'scripts\update.ps1') --check 2>&1 | ForEach-Object { "$_" }) -join "`n")
  $checkRc = $LASTEXITCODE
  $ErrorActionPreference = $eap
  if ($checkRc -ne 0 -or $checkOut -notmatch "this account's tools\s+at this package's pins \(version 0\.46\.0\); coop update refreshes the extensions and settings") { $bad += "coop update --check (rc=$checkRc): $checkOut" }
  if ($bad.Count) { Ko 'a release that moved no pin is handled wrong' ($bad -join "`n") }
  else { Ok 'a release that moved no pin: the tools are current under the new version (no start line, no claim, no worker, even after a failed window sync), the window runs the sync alone, and coop update --check says the pins are there, as coop update does' }

  # E2. an older marker: due; the start line reaches the console and the window's notices; the launch claims the run and starts the worker.
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-CoopToolsFollowLines
  $decideMs = [int]$sw.Elapsed.TotalMilliseconds
  $lines = @($script:CoopWarnSink)
  if ($script:CoopToolsFollowPlan.Action -ne 'due' -or $lines.Count -ne 1 -or $lines[0] -notmatch "^Updating this account's coop tools to match coop 0\.46\.0 in the background \(coop-data-doc $([regex]::Escape($pinDoc)), .*Microsoft Fabric CLI [0-9.]+\)\. coop stays usable; the next launch says how it went, and coop update does it now\.$" -or $lines[0] -match 'authoring tools') { Ko "an older marker: action=$($script:CoopToolsFollowPlan.Action) lines=$($lines -join ' | ')" }
  else { Ok "an older marker is due: one line names the account's tools with their pins (not the package's npm tools) and coop update, into the console and the window's notices (decided in $decideMs ms)" }
  # The window's launch under coop.exe carries the sign-in token, the spec and its setup console's
  # log and status files (COOP_BOOT_*): a worker that inherited those would append its warnings to
  # the window's launch log for as long as it ran.
  $env:COOP_FABRIC_MCP_TOKEN = 'secret-token'; $env:COOP_DESKTOP_SPEC = '{}'; $env:COOP_BOOT_LOG = Join-Path $t 'launch.log'; $env:COOP_BOOT_STATUS = Join-Path $t 'status.json'; $env:COOP_BOOT_PHASE = 'x'
  Clear-WorkerCalls
  $started = Start-CoopToolsFollowAtLaunch
  $calls = @(Get-WorkerCalls)
  $claim = Get-CoopToolsFollowState
  $privateSeen = if (Test-Path -LiteralPath ($env:COOP_TEST_TF_CALLS + '.env')) { ([System.IO.File]::ReadAllText($env:COOP_TEST_TF_CALLS + '.env')).Trim() } else { '' }
  if ($started -ne 'started' -or $calls.Count -ne 1 -or $calls[0] -notmatch '-NonInteractive .*-File .*tools-follow\.ps1 -Run$') { Ko "the worker start: $started; calls: $($calls -join ' | ')" }
  elseif (-not $claim -or $claim.stamp -ne $wantStamp -or [string]$claim.tools -ne (Get-CoopStampToolsKey $wantStamp) -or $claim.result -ne 'running' -or [int]$claim.pid -ne 0 -or [int]$claim.attempts -ne 1) { Ko "the claim: $($claim | ConvertTo-Json -Compress)" }
  elseif ($privateSeen -ne '[]') { Ko "the worker inherited launch-private variables: $privateSeen" }
  elseif ($env:COOP_FABRIC_MCP_TOKEN -ne 'secret-token' -or $env:COOP_DESKTOP_SPEC -ne '{}' -or $env:COOP_BOOT_LOG -ne (Join-Path $t 'launch.log') -or $env:COOP_BOOT_PHASE -ne 'x') { Ko 'the launch lost its own private variables' }
  else { Ok 'the launch claims the run (running, pid 0, attempt 1) and starts scripts\tools-follow.ps1 -Run through the built-in PowerShell, without the sign-in token, the window''s spec or its setup console''s log and status files' }
  Remove-Item Env:\COOP_FABRIC_MCP_TOKEN, Env:\COOP_DESKTOP_SPEC, Env:\COOP_BOOT_LOG, Env:\COOP_BOOT_STATUS, Env:\COOP_BOOT_PHASE -ErrorAction SilentlyContinue
  # Moments later a second coop sees the fresh claim (pid 0: the worker has not written its pid yet) as a worker starting, not one that died: it says so, tells no failure, marks nothing told and starts no second worker.
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  $plan2 = $script:CoopToolsFollowPlan
  Clear-WorkerCalls
  $bad = @()
  if ($plan2.Action -ne 'running') { $bad += "action '$($plan2.Action)' (want 'running')" }
  if (@($script:CoopWarnSink).Count -ne 1 -or $script:CoopWarnSink[0] -notmatch "^coop is still updating this account's tools to match coop 0\.46\.0 \(started \d\d:\d\d\); the next launch says how it went\.$") { $bad += "lines: $($script:CoopWarnSink -join ' | ')" }
  if ((Get-CoopToolsFollowState).reported -eq $true) { $bad += 'the fresh claim was marked as a told outcome' }
  if ((Start-CoopToolsFollowAtLaunch) -ne 'none' -or @(Get-WorkerCalls -NoWait).Count -ne 0) { $bad += 'a second worker was started' }
  if ($bad.Count) { Ko 'a second launch during the claim is handled wrong' ($bad -join "`n") }
  else { Ok 'a second coop started moments later reads the fresh claim as a worker starting: it says so, tells no failure, and starts no second worker' }
  # Two launches that both decided 'due' before either claimed (the window and the
  # terminal started together): the claim is taken under the profile's mutex and
  # decided again from the record as it is then, so one worker starts.
  Remove-Item -LiteralPath $record -Force
  $planA = Get-CoopToolsFollowLaunchPlan
  $planB = Get-CoopToolsFollowLaunchPlan
  Clear-WorkerCalls
  $script:CoopToolsFollowPlan = $planA
  $startedA = Start-CoopToolsFollowAtLaunch
  $script:CoopToolsFollowPlan = $planB
  $startedB = Start-CoopToolsFollowAtLaunch
  $calls = @(Get-WorkerCalls)
  if ($planA.Action -ne 'due' -or $planB.Action -ne 'due' -or $startedA -ne 'started' -or $startedB -ne 'none' -or $calls.Count -ne 1) { Ko "two launches decided due: A=$startedA B=$startedB workers=$($calls.Count)" }
  else { Ok 'two launches that both decided due before either claimed start one worker: the second finds the claim under the mutex and starts nothing' }
  # A worker whose profile mutex another process holds (a worker already at work) does nothing and says running.
  $holdFlag = Join-Path $t 'mutex-held'
  $holder = Join-Path $t 'hold-mutex.ps1'
  [System.IO.File]::WriteAllText($holder, "param([string]`$Name, [string]`$Flag)`n`$m = New-Object System.Threading.Mutex(`$false, `$Name)`n`$got = `$m.WaitOne(0)`n[System.IO.File]::WriteAllText(`$Flag, [string]`$got)`nwhile (Test-Path -LiteralPath `$Flag) { Start-Sleep -Milliseconds 50 }`n`$m.ReleaseMutex(); `$m.Dispose()`n", $utf8)
  $hp = Start-Process -FilePath $psExe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $holder + '"'), (Get-CoopToolsFollowMutexName), ('"' + $holdFlag + '"')) -PassThru -NoNewWindow
  for ($i = 0; $i -lt 100 -and -not (Test-Path -LiteralPath $holdFlag); $i++) { Start-Sleep -Milliseconds 100 }
  $heldByOther = (Test-Path -LiteralPath $holdFlag) -and ([System.IO.File]::ReadAllText($holdFlag) -eq 'True')
  $claimBefore = Get-CoopToolsFollowState
  $runWhileHeld = Invoke-CoopToolsFollowRun
  $claimAfter = Get-CoopToolsFollowState
  Remove-Item -LiteralPath $holdFlag -Force -ErrorAction SilentlyContinue
  $hp.WaitForExit()
  if (-not $heldByOther -or $runWhileHeld -ne 'running' -or ($claimAfter | ConvertTo-Json -Compress) -ne ($claimBefore | ConvertTo-Json -Compress)) { Ko "a worker while another holds the mutex: held=$heldByOther result=$runWhileHeld" }
  else { Ok 'a worker that finds the profile''s mutex held by another process does nothing, touches no record and says running' }
  # A mutex Windows refuses to open (an elevated coop of the same account created it in this session:
  # UnauthorizedAccessException from the constructor) is one another process holds: null from the lock,
  # running from the worker, none from the launch, no error. Before, the null mutex's WaitOne threw out of
  # the worker. Any other failure of the constructor is still raised.
  $realMutex = (Get-Command New-CoopToolsFollowMutex).ScriptBlock
  function New-CoopToolsFollowMutex { throw (New-Object System.UnauthorizedAccessException 'Access to the path is denied.') }
  $deniedLock = 'not run'; $deniedRun = ''; $deniedStart = ''
  try { $deniedLock = Lock-CoopToolsFollow; $deniedRun = Invoke-CoopToolsFollowRun; $script:CoopToolsFollowPlan = Get-CoopToolsFollowLaunchPlan; $deniedStart = Start-CoopToolsFollowAtLaunch } catch { $deniedLock = "threw: $($_.Exception.Message)" }
  $claimAfter = Get-CoopToolsFollowState
  function New-CoopToolsFollowMutex { throw (New-Object System.ArgumentException 'a bad name') }
  $otherThrew = $false
  try { $null = Lock-CoopToolsFollow } catch { $otherThrew = $true }
  Set-Item -Path Function:\New-CoopToolsFollowMutex -Value $realMutex
  if ($null -ne $deniedLock -or $deniedRun -ne 'running' -or $deniedStart -ne 'none' -or ($claimAfter | ConvertTo-Json -Compress) -ne ($claimBefore | ConvertTo-Json -Compress) -or -not $otherThrew) { Ko "a mutex Windows refuses to open: lock=$deniedLock run=$deniedRun start=$deniedStart other-raised=$otherThrew" }
  else { Ok 'a mutex Windows refuses to open (an elevated coop of this account holds it) counts as held: the worker says running, the launch starts nothing, no record is touched, no error; another failure to create it is still raised' }
  if ($null -eq (Lock-CoopToolsFollow | ForEach-Object { Unlock-CoopToolsFollow $_; $_ })) { Ko 'the fixture did not restore the mutex constructor' }

  # E3. the worker body against stubbed convergence functions: every converge of the plan exactly once.
  $callLog = Join-Path $t 'converge-calls.txt'
  function Note-Call([string]$Text) { [System.IO.File]::AppendAllText($callLog, $Text + "`n") }
  function Invoke-CoopPipxConverge { param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false, [string]$Python = '', [string]$FetchPython = '')
    Note-Call "pipx $Package==$Pin edge=$Edge force=$Force"
    if ($env:COOP_TEST_TF_FAIL -and $Package -eq $env:COOP_TEST_TF_FAIL) { return (Coop-UnitResult $false "failed to converge $Package to $Pin (no index)") }
    return (Coop-UnitResult $true "$Package $Pin matches manifest") }
  function Invoke-CoopFabricCliConverge { param([string]$Package, [string]$Pin, [bool]$Edge = $false, [bool]$Force = $false, [string]$Python = '', [string]$FetchPython = '', [string]$Command = '')
    Note-Call "fabric $Package==$Pin python=$Python fetch=$FetchPython command=$Command"
    return (Coop-UnitResult $true 'Microsoft Fabric CLI ready') }
  # The npm tools are the package's: a worker that converged them would write into Program Files (and fail there).
  function Invoke-CoopNpmToolsConverge { param([string[]]$Names, [string[]]$Pins, [bool]$Edge = $false, [bool]$Force = $false)
    Note-Call "npm $(@($Names | ForEach-Object { $_ }) -join ',')"
    return (Coop-UnitResult $false 'EACCES: permission denied, C:\Program Files\coop\resources\runtime\npm') }
  function Sync-CoopFabricPythonPackages([bool]$Edge = $false) { Note-Call "fabric-runtime edge=$Edge"; return $true }
  function Get-CoopFabricPipxPlan { return [pscustomobject]@{ Python = 'C:\py312\python.exe'; FetchFlag = '' } }
  function Get-CoopPipxToolVersion([string]$Package, [string]$ListText = '') { return '1.0.0' }
  # The libraries injected into a tool's environment (pyodbc; fabric-cicd and pyodbc in the Fabric CLI): at
  # their pins, except the ones COOP_TEST_TF_LIB_DRIFTED names (<venv>/<lib>), which are a version behind.
  function Get-CoopVenvDistVersion([string]$Venv, [string]$Distribution) {
    if ($env:COOP_TEST_TF_LIB_DRIFTED -and (@($env:COOP_TEST_TF_LIB_DRIFTED -split ',') -contains "$Venv/$Distribution")) { return '0.0.1' }
    return (Coop-ManifestGet "python_tools.$Distribution") }
  # The tools a running process holds (COOP_TEST_TF_BUSY, among the ones asked about) and the
  # ones behind their pin (COOP_TEST_TF_DRIFTED; unset: every tool of the plan, so a busy tool is busy).
  function Get-CoopToolsInUse { param([string[]]$PipxTools = @(), $Processes = $null, [string]$VenvsDir = '')
    Note-Call "in-use? $($PipxTools -join ',')"
    if ($env:COOP_TEST_TF_BUSY) { return @(@($env:COOP_TEST_TF_BUSY -split ',') | Where-Object { $PipxTools -contains $_ }) }
    return @() }
  function Get-CoopDriftedPythonTools { param([switch]$NoFabric)
    $p = Get-CoopFleetPlan
    $names = @($p.PythonTools | ForEach-Object { $_.Name }); if ($p.Fabric) { $names += $p.Fabric.Name }
    if ($null -ne $env:COOP_TEST_TF_DRIFTED) { $names = @($env:COOP_TEST_TF_DRIFTED -split ',' | Where-Object { $_ }) }
    return @($names | ForEach-Object { [pscustomobject]@{ Name = $_; Pin = '9.9.9'; Installed = '1.0.0'; Reason = '1.0.0 installed' } }) }
  function Get-ConvergeCalls { if (Test-Path -LiteralPath $callLog) { return @(Get-Content -LiteralPath $callLog | Where-Object { $_ -and $_ -notlike 'in-use? *' }) }; return @() }
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $plan = Get-CoopFleetPlan
  # The window's launch on this upgrade: the version's refresh (sync) once, with the tools left to the worker, and the Fabric runtime left to it too.
  $syncMarker = Get-CoopBundledSyncMarker
  Remove-Item -LiteralPath $syncMarker -Force -ErrorAction SilentlyContinue
  $setup = Resolve-CoopBundledSetupAction
  if ($setup.Action -ne 'sync' -or -not $setup.ToolsPending -or -not $setup.ToolsFollow) { Ko "the window's setup action on an upgrade with new pins: $($setup | ConvertTo-Json -Compress)" }
  else { Ok 'the window''s launch on an upgrade with new tool pins refreshes the extensions and settings (sync) and leaves the tools to the follow' }
  $coopSrc = [System.IO.File]::ReadAllText((Join-Path $root 'bin\coop.ps1'))
  if ($coopSrc -notmatch "if \(\`$toolsPending\) \{ \`$env:COOP_SKIP_FABRIC_SYNC = '1' \}") { Ko 'bin/coop.ps1 runs the window''s sync with the Fabric runtime convergence when the worker does it too' }
  else { Ok 'the window''s sync skips the Fabric runtime convergence (COOP_SKIP_FABRIC_SYNC=1) when the tools follow in the background' }
  # The sync ran for this version (the window's launch records it; the tools are still the worker's).
  Set-CoopBundledSyncDone
  $result = Invoke-CoopToolsFollowRun
  $calls = @(Get-ConvergeCalls)
  $state = Get-CoopToolsFollowState
  $bad = @()
  if ($result -ne 'ok') { $bad += "result $result" }
  foreach ($tool in $plan.PythonTools) { if (@($calls | Where-Object { $_ -eq "pipx $($tool.Name)==$($tool.Pin) edge=False force=False" }).Count -ne 1) { $bad += "pipx converge of $($tool.Name) at its pin: $(@($calls | Where-Object { $_ -like "pipx $($tool.Name)==*" }).Count) call(s)" } }
  if (@($calls | Where-Object { $_ -eq "fabric $($plan.Fabric.Name)==$($plan.Fabric.Pin) python=C:\py312\python.exe fetch= command=coop update" }).Count -ne 1) { $bad += "Fabric CLI converge: $(@($calls | Where-Object { $_ -like 'fabric *' }) -join ' | ')" }
  if (@($calls | Where-Object { $_ -eq 'fabric-runtime edge=False' }).Count -ne 1) { $bad += 'the Fabric Python runtime was not converged once' }
  if (@($calls | Where-Object { $_ -like 'npm *' }).Count -ne 0) { $bad += "the package's npm tools were converged per account: $(@($calls | Where-Object { $_ -like 'npm *' }) -join ' | ')" }
  if ($calls.Count -ne (@($plan.PythonTools).Count + 2)) { $bad += "$($calls.Count) converge calls in all" }
  if (-not $state -or $state.result -ne 'ok' -or $state.stamp -ne $wantStamp -or [int]$state.pid -ne $PID -or [int]$state.attempts -ne 1 -or @($state.pending).Count -ne 0 -or -not $state.finished) { $bad += "the record after the run: $($state | ConvertTo-Json -Compress)" }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne $wantStamp) { $bad += "the setup marker after a clean run: $([System.IO.File]::ReadAllText($marker))" }
  if (Test-CoopBundledToolsPending) { $bad += 'the tools are still pending after a clean run' }
  if (-not (Test-Path -LiteralPath (Get-CoopToolsFollowLogFile))) { $bad += 'no log was written' }
  if ($bad.Count) { Ko 'the worker run is wrong' (($bad -join "`n") + "`ncalls:`n" + ($calls -join "`n")) }
  else { Ok 'the worker runs the plan''s pipx converges and the Fabric CLI converge with its runtime libraries exactly once each, at the manifest pins, never --edge, and never the package''s npm tools; records ok and writes the setup marker (this version''s sync already ran)' }
  if ((Resolve-CoopBundledSetupAction).Action -ne 'none' -or (Test-CoopBundledSetupPending)) { Ko 'the window still has a setup to run after the sync and the follow both finished' }
  else { Ok 'with the sync and the follow both finished the window''s next launch has nothing to run before it opens' }
  # The outcome is told once at the next launch, then the account is current and no converge or worker runs.
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  Clear-WorkerCalls
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  $told = @($script:CoopWarnSink)
  $started = Start-CoopToolsFollowAtLaunch
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  $toldAgain = @($script:CoopWarnSink)
  if ($told.Count -ne 1 -or $told[0] -notmatch "^This account's coop tools now match coop 0\.46\.0 \(updated in the background at \d\d:\d\d\)\.$" -or $toldAgain.Count -ne 0 -or $started -ne 'none' -or @(Get-WorkerCalls -NoWait).Count -ne 0 -or (Test-Path -LiteralPath $callLog) -or (Get-CoopToolsFollowState).reported -ne $true) { Ko "the next launch: told=$($told -join ' | ') again=$($toldAgain -join ' | ') started=$started" }
  else { Ok 'the next launch says the tools now match, once; an up-to-date launch makes no converge call and starts no worker' }
  # What the up-to-date path costs a launch: the decision alone, averaged.
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  for ($i = 0; $i -lt 20; $i++) { $script:CoopToolsFollowPlan = $null; Write-CoopToolsFollowLines }
  $perLaunchMs = [Math]::Round($sw.Elapsed.TotalMilliseconds / 20, 1)
  if ($script:CoopToolsFollowPlan.Action -ne 'current' -or $perLaunchMs -gt 250) { Ko "the up-to-date decision costs $perLaunchMs ms a launch (action $($script:CoopToolsFollowPlan.Action))" }
  else { Ok "the up-to-date decision costs $perLaunchMs ms a launch (three file reads, no process)" }
  # The worker's own run on a current account is a no-op too (another launch raced it).
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  if ((Invoke-CoopToolsFollowRun) -ne 'current' -or (Test-Path -LiteralPath $callLog)) { Ko 'the worker converged a current account' }
  else { Ok 'a worker that finds the account current converges nothing' }
  # E3c. terminal first: the follow finishes before the window ever refreshed this version. The tools
  # are recorded, the setup marker is not (the version's sync has not run for the account), the
  # terminal says to run coop update for the refresh, not for tool pins, and the window's next launch
  # runs the sync once, with the tools already there; both there, the marker follows.
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  Remove-Item -LiteralPath $record, $syncMarker -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $setup = Resolve-CoopBundledSetupAction
  $bad = @()
  if ($result -ne 'ok' -or -not $state -or $state.result -ne 'ok') { $bad += "result=$result record=$($state | ConvertTo-Json -Compress)" }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { $bad += "the setup marker was written without this version's sync: $([System.IO.File]::ReadAllText($marker))" }
  if (Test-Path -LiteralPath $syncMarker) { $bad += 'the worker recorded a sync it never ran' }
  if (Test-CoopBundledToolsPending) { $bad += 'the tools are pending after a finished follow' }
  if (-not (Test-CoopBundledSyncPending) -or -not (Test-CoopBundledSetupPending)) { $bad += "the version's refresh is not pending (sync pending $(Test-CoopBundledSyncPending), setup pending $(Test-CoopBundledSetupPending))" }
  if ($setup.Action -ne 'sync' -or $setup.ToolsPending) { $bad += "the window's setup action: $($setup | ConvertTo-Json -Compress)" }
  if ($bad.Count) { Ko 'a terminal-first follow is handled wrong' ($bad -join "`n") }
  else { Ok 'a follow that finishes before the window refreshed this version records the tools but not the setup: the refresh stays pending (coop update, or the window''s next launch runs the sync once, with no tool pending)' }
  # The window's sync then finishes with the tools already there: the marker is written (both halves).
  Set-CoopBundledSetupDone
  if ((Resolve-CoopBundledSetupAction).Action -ne 'none' -or (Test-CoopBundledSetupPending) -or ([System.IO.File]::ReadAllText($marker)).Trim() -ne $wantStamp -or (Get-CoopBundledSyncDoneVersion) -ne '0.46.0') { Ko "after the window's sync with the follow done: marker=$([System.IO.File]::ReadAllText($marker)) sync=$(Get-CoopBundledSyncDoneVersion)" }
  else { Ok 'the window''s sync after a finished follow records the setup and the sync for this version; nothing is pending' }
  # The other order (window first, worker second) where the worker finished without reading the sync's
  # record (it ran before the sync wrote it): the window's next launch finds both halves and records the setup.
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  $setup = Resolve-CoopBundledSetupAction
  if ($setup.Action -ne 'none' -or $setup.ToolsPending -or ([System.IO.File]::ReadAllText($marker)).Trim() -ne $wantStamp) { Ko "both halves there, old marker: $($setup | ConvertTo-Json -Compress) marker=$([System.IO.File]::ReadAllText($marker))" }
  else { Ok 'with the sync and the follow both recorded and the marker still the old one, the window''s launch runs nothing and writes the marker' }
  # E3e. whatever writes the setup marker (install, coop update, the window's sync, the worker) removes a record
  # for other tool pins and keeps one for these. Before, a record left "ok" for the pins of a version the
  # account later left (coop update to 0.47 by hand, then a downgrade to 0.46) passed for the tools of the day.
  $recordBefore = Get-CoopToolsFollowState
  $stale = [ordered]@{ schema_version = 1; stamp = '0.47.0+ffffffffffffffff'; tools = 'ffffffffffffffff'; version = '0.47.0'; result = 'ok'; pid = 0; pid_started = 0; started = (Get-Date).AddDays(-3).ToString('o'); finished = (Get-Date).AddDays(-3).ToString('o'); attempts = 1; pending = @(); reported = $true }
  Write-CoopToolsFollowState $stale
  Set-CoopBundledSetupDone
  $staleGone = -not (Test-Path -LiteralPath $record)
  $mine = [ordered]@{ schema_version = 1; stamp = $wantStamp; tools = (Get-CoopStampToolsKey $wantStamp); version = '0.46.0'; result = 'ok'; pid = 0; pid_started = 0; started = (Get-Date).ToString('o'); finished = (Get-Date).ToString('o'); attempts = 1; pending = @(); reported = $false }
  Write-CoopToolsFollowState $mine
  Set-CoopBundledSetupDone
  $mineKept = (Test-Path -LiteralPath $record) -and ((Get-CoopToolsFollowState).result -eq 'ok')
  # A record for these pins written by an older version of the package (a no-pin release since) is kept too.
  $older = [ordered]@{ schema_version = 1; stamp = '0.45.9+' + (Get-CoopStampToolsKey $wantStamp); version = '0.45.9'; result = 'ok'; pid = 0; pid_started = 0; started = (Get-Date).ToString('o'); finished = (Get-Date).ToString('o'); attempts = 1; pending = @(); reported = $false }
  Write-CoopToolsFollowState $older
  Set-CoopBundledSetupDone
  $olderKept = (Test-Path -LiteralPath $record)
  Write-CoopToolsFollowState $recordBefore   # the finished follow the cases below read
  if (-not $staleGone -or -not $mineKept -or -not $olderKept) { Ko "the marker's writer and the record: stale removed=$staleGone, this package's kept=$mineKept, an older version's for these pins kept=$olderKept" }
  else { Ok 'writing the setup marker removes a record for other tool pins (a downgrade or a coop update by hand never leaves an old ok behind) and keeps one for these pins, whatever version wrote it' }
  # E3d. a tree behind the extension lock is the sync's, not a tool pin: with the follow finished it costs a
  # sync, not a reinstall, and the terminal says "new coop version", not "new tool pins" (coop update then syncs).
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  $treeLock = Join-Path $env:COOP_AGENT_DIR 'npm\package-lock.json'
  Remove-Item -LiteralPath $treeLock -Force
  $lockPending = Test-CoopExtensionsLockPending -AgentDir (Get-CoopPiAgentDir) -PiVersion (Get-CoopLaunchPiVersion)
  $toolsPendingWithLock = Test-CoopBundledToolsPending
  $setup = Resolve-CoopBundledSetupAction
  Copy-Item -LiteralPath (Join-Path $root 'config\extensions-lock.json') -Destination $treeLock -Force
  if (-not $lockPending -or $toolsPendingWithLock -or $setup.Action -ne 'sync' -or $setup.ToolsPending) { Ko "a pending extension lock after a finished follow: lock pending $lockPending, tools pending $toolsPendingWithLock, action $($setup | ConvertTo-Json -Compress)" }
  else { Ok 'an extension tree behind the lock after a finished follow is a sync, never new tool pins (no contradictory line, no reinstall from coop update)' }

  # E4. a failed converge: the marker stays, the failure is recorded, the retry waits for the backoff.
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  Set-CoopBundledSyncDone
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $env:COOP_TEST_TF_FAIL = 'coop-schema-compare'
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $calls = @(Get-ConvergeCalls)
  $bad = @()
  if ($result -ne 'failed' -or -not $state -or $state.result -ne 'failed' -or [int]$state.attempts -ne 1) { $bad += "result=$result record=$($state | ConvertTo-Json -Compress)" }
  # The window's launches while the worker is behind: the refresh ran once for this version, so nothing runs before the window (no setup screen each launch).
  $setup = Resolve-CoopBundledSetupAction
  if ($setup.Action -ne 'none' -or -not $setup.ToolsPending -or (Test-Path -LiteralPath $syncMarker) -eq $false) { $bad += "the window's launch during the backoff: $($setup | ConvertTo-Json -Compress)" }
  Remove-Item -LiteralPath $syncMarker -Force
  $setup = Resolve-CoopBundledSetupAction
  Set-CoopBundledSyncDone
  if ($setup.Action -ne 'sync' -or -not $setup.ToolsPending) { $bad += "the window's launch before this version's refresh: $($setup | ConvertTo-Json -Compress)" }
  if (@($state.pending).Count -ne 1 -or [string]$state.pending[0] -notmatch '^coop-schema-compare: failed to converge coop-schema-compare to ') { $bad += "pending: $(@($state.pending) -join ' | ')" }
  if ($calls.Count -ne (@($plan.PythonTools).Count + 2)) { $bad += "one failure stopped the others: $($calls.Count) calls" }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { $bad += 'the setup marker was written after a failed run' }
  if (-not (Test-CoopBundledToolsPending)) { $bad += 'the tools are not pending after a failed run' }
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  $told = @($script:CoopWarnSink)
  if ($script:CoopToolsFollowPlan.Action -ne 'wait' -or $told.Count -ne 1 -or $told[0] -notmatch "^This account's coop tools are still behind coop 0\.46\.0: coop-schema-compare: failed to converge .* coop tries again at the next launch after \d\d:\d\d; to do it now: coop update$") { $bad += "the launch after a failure: action=$($script:CoopToolsFollowPlan.Action) told=$($told -join ' | ')" }
  Clear-WorkerCalls
  if ((Start-CoopToolsFollowAtLaunch) -ne 'none' -or @(Get-WorkerCalls -NoWait).Count -ne 0) { $bad += 'a launch inside the backoff started the worker' }
  $later = Get-CoopToolsFollowDecision -Machine $true -DoneStamp '0.45.0+0123456789abcdef' -WantStamp $wantStamp -State $state -Now ((Get-Date).AddMinutes(61)) -WorkerAlive $false
  $sooner = Get-CoopToolsFollowDecision -Machine $true -DoneStamp '0.45.0+0123456789abcdef' -WantStamp $wantStamp -State $state -Now ((Get-Date).AddMinutes(59)) -WorkerAlive $false
  if ($later -ne 'due' -or $sooner -ne 'wait') { $bad += "the retry: 59 minutes later '$sooner', 61 minutes later '$later'" }
  # A second failed run counts the attempt and doubles the wait.
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  if ($result -ne 'failed' -or [int]$state.attempts -ne 2) { $bad += "the second run: result=$result attempts=$($state.attempts)" }
  if ((Get-CoopToolsFollowDecision -Machine $true -DoneStamp '0.45.0+0123456789abcdef' -WantStamp $wantStamp -State $state -Now ((Get-Date).AddMinutes(61)) -WorkerAlive $false) -ne 'wait' -or (Get-CoopToolsFollowDecision -Machine $true -DoneStamp '0.45.0+0123456789abcdef' -WantStamp $wantStamp -State $state -Now ((Get-Date).AddMinutes(121)) -WorkerAlive $false) -ne 'due') { $bad += 'the second failure does not wait two hours' }
  if ($bad.Count) { Ko 'a failed converge is handled wrong' ($bad -join "`n") }
  else { Ok 'a failed converge stops nothing else, leaves the setup marker unwritten, records what is behind; the next launch says so once with coop update, starts nothing inside the hour and tries again after it (two hours after a second failure); the window runs its refresh once per version, not on every launch while the worker is behind' }
  # E4b. the told mark and a record that moved: the launch decides early (Initialize-CoopLaunch) and tells the
  # outcome seconds later; a worker started by hand meanwhile has its own claim in the record. The mark is
  # written under the mutex over the record as it is then, only when it is still the outcome told: the
  # worker's claim stays. Before, the old record came back with reported=true over the worker's.
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  $failedRecord = Get-CoopToolsFollowState
  $failedRecord.reported = $false
  Write-CoopToolsFollowState $failedRecord
  $script:CoopToolsFollowPlan = Get-CoopToolsFollowLaunchPlan
  $workerClaim = [ordered]@{ schema_version = 1; stamp = $wantStamp; tools = (Get-CoopStampToolsKey $wantStamp); version = '0.46.0'; result = 'running'; pid = 777777; pid_started = 1; started = (Get-Date).ToString('o'); finished = ''; attempts = 3; pending = @(); reported = $false }
  Write-CoopToolsFollowState $workerClaim
  Write-CoopToolsFollowLines
  $afterTold = Get-CoopToolsFollowState
  $toldMoved = @($script:CoopWarnSink)
  if ($script:CoopToolsFollowPlan.Action -ne 'wait' -or $toldMoved.Count -ne 1 -or $afterTold.result -ne 'running' -or [int]$afterTold.pid -ne 777777 -or $afterTold.reported -eq $true) { Ko "the told mark over a record that moved: action=$($script:CoopToolsFollowPlan.Action) told=$($toldMoved.Count) record=$($afterTold | ConvertTo-Json -Compress)" }
  else { Ok 'the told mark never overwrites a record that moved since the launch decided (a worker''s claim stays; the line is told once more at the next launch instead)' }
  # With the mutex held by another process the mark is skipped too (the record is untouched, no error).
  Write-CoopToolsFollowState $failedRecord
  $script:CoopToolsFollowPlan = $null
  $hp = Start-Process -FilePath $psExe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $holder + '"'), (Get-CoopToolsFollowMutexName), ('"' + $holdFlag + '"')) -PassThru -NoNewWindow
  for ($i = 0; $i -lt 100 -and -not (Test-Path -LiteralPath $holdFlag); $i++) { Start-Sleep -Milliseconds 100 }
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  Write-CoopToolsFollowLines
  $heldReported = (Get-CoopToolsFollowState).reported
  Remove-Item -LiteralPath $holdFlag -Force -ErrorAction SilentlyContinue
  $hp.WaitForExit()
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  if ($heldReported -eq $true -or (Get-CoopToolsFollowState).reported -ne $true -or @($script:CoopWarnSink).Count -ne 1) { Ko "the told mark with the mutex held: reported while held=$heldReported, after=$((Get-CoopToolsFollowState).reported), told again=$(@($script:CoopWarnSink).Count)" }
  else { Ok 'with the profile''s mutex held by another process the told mark is skipped and the line is told again at the next launch, then marked' }
  # E4c. a record with a junk pid (hand-edited or corrupt) never stops a worker: the run goes through.
  $junk = Get-CoopToolsFollowState
  $junk.result = 'running'; $junk.pid = 'junk'; $junk.started = (Get-Date).AddMinutes(-5).ToString('o')
  Write-CoopToolsFollowState $junk
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $junkRun = 'threw'
  try { $junkRun = Invoke-CoopToolsFollowRun } catch { $junkRun = "threw: $($_.Exception.Message)" }
  if ($junkRun -ne 'failed' -or [int](Get-CoopToolsFollowState).pid -ne $PID) { Ko "a worker over a record with a junk pid: $junkRun record=$(Get-CoopToolsFollowState | ConvertTo-Json -Compress)" }
  else { Ok 'a worker over a record with a junk pid runs through (the record is its own afterwards)' }
  Remove-Item Env:\COOP_TEST_TF_FAIL -ErrorAction SilentlyContinue
  # The window's sync with no keyboard: a missing ODBC driver is said, not asked about (a refused
  # question failed the sync, and so every window launch); sync.ps1 passes whether its input is redirected.
  $odbcProbe = Join-Path $t 'odbc-probe.ps1'
  [System.IO.File]::WriteAllText($odbcProbe, "param([string]`$Root)`n`$ErrorActionPreference = 'Continue'`n`$env:OS = 'Windows_NT'`n. (Join-Path `$Root 'lib/common.ps1')`n`$script:CoopBundledOdbc = [pscustomobject]@{ Version = '18.4' }`nfunction Get-CoopFabricSqlRuntimeStatus { return [pscustomobject]@{ state = 'driver_missing' } }`nWrite-Output ('redirected=' + [Console]::IsInputRedirected + ' asked=' + (Ensure-CoopFabricOdbcDriver `$true `$false) + ' auto=' + (Ensure-CoopFabricOdbcDriver `$true ([Console]::IsInputRedirected)))`n", $utf8)
  $probeOut = Join-Path $t 'odbc-probe.out'
  $in = Join-Path $t 'launch.in'
  [System.IO.File]::WriteAllText($in, '')
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $odbcProbe + '"'), ('"' + $root + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $probeOut -RedirectStandardError (Join-Path $t 'odbc-probe.err')
  $null = $p.Handle
  $p.WaitForExit()
  $probeText = [System.IO.File]::ReadAllText($probeOut)
  $syncSrc = [System.IO.File]::ReadAllText((Join-Path $root 'scripts\sync.ps1'))
  if ($probeText -notmatch 'redirected=True asked=False auto=True') { Ko "the ODBC check with no keyboard: $probeText" ([System.IO.File]::ReadAllText((Join-Path $t 'odbc-probe.err'))) }
  elseif ($syncSrc -notmatch 'Ensure-CoopFabricOdbcDriver \$true \(\[Console\]::IsInputRedirected\)') { Ko 'scripts/sync.ps1 still asks about a missing ODBC driver with its input redirected' }
  else { Ok 'with its input redirected the sync says a missing ODBC driver waits for the installer instead of refusing a question it cannot ask (the window''s launch no longer fails on it)' }

  # E5. a tool in use and behind its pin: skipped, reported busy, retried later.
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $env:COOP_TEST_TF_BUSY = 'coop-data-doc'
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $calls = @(Get-ConvergeCalls)
  Remove-Item Env:\COOP_TEST_TF_BUSY -ErrorAction SilentlyContinue
  $bad = @()
  if ($result -ne 'busy' -or $state.result -ne 'busy' -or @($state.pending).Count -ne 1) { $bad += "result=$result record=$($state | ConvertTo-Json -Compress)" }
  if (@($calls | Where-Object { $_ -like 'pipx coop-data-doc==*' }).Count -ne 0) { $bad += 'the busy pipx tool was converged' }
  if ($calls.Count -ne (@($plan.PythonTools).Count + 1)) { $bad += "the other tools did not converge: $($calls -join ' | ')" }
  if (@($state.pending | Where-Object { $_ -match '^coop-data-doc: coop-data-doc is in use by a running process; skipped$' }).Count -ne 1) { $bad += "pending: $(@($state.pending) -join ' | ')" }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { $bad += 'the setup marker was written with a tool skipped' }
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  if ($script:CoopToolsFollowPlan.Action -ne 'wait' -or @($script:CoopWarnSink).Count -ne 1 -or $script:CoopWarnSink[0] -notmatch 'a tool was in use \(coop-data-doc: coop-data-doc is in use by a running process; skipped\)\. coop tries again at the next launch after \d\d:\d\d; to do it now, close coop and run: coop update$') { $bad += "the launch after a busy run: $($script:CoopWarnSink -join ' | ')" }
  if ($bad.Count) { Ko 'a tool in use is handled wrong' ($bad -join "`n") }
  else { Ok 'a tool a running process holds while behind its pin is skipped (the others converge), the run is recorded busy with no marker, and the next launch says which tool was in use and to close coop for coop update' }
  # E5b. a tool in use but already at its pin (the window's own MCP server, a data_doc scan: the common case) is ok as it is: no busy loop while the window is open.
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $env:COOP_TEST_TF_BUSY = 'coop-data-doc,' + $plan.Fabric.Name
  $env:COOP_TEST_TF_DRIFTED = 'coop-schema-compare'
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $calls = @(Get-ConvergeCalls)
  Remove-Item Env:\COOP_TEST_TF_BUSY, Env:\COOP_TEST_TF_DRIFTED -ErrorAction SilentlyContinue
  $bad = @()
  if ($result -ne 'ok' -or $state.result -ne 'ok' -or @($state.pending).Count -ne 0) { $bad += "result=$result record=$($state | ConvertTo-Json -Compress)" }
  if (@($calls | Where-Object { $_ -like 'pipx coop-data-doc==*' -or $_ -like 'fabric *' }).Count -ne 0) { $bad += "a running tool at its pin was converged: $($calls -join ' | ')" }
  if ($calls.Count -ne (@($plan.PythonTools).Count - 1)) { $bad += "the other tools did not converge: $($calls -join ' | ')" }
  $logText = [System.IO.File]::ReadAllText((Get-CoopToolsFollowLogFile))
  if ($logText -notmatch 'coop-data-doc: ok coop-data-doc [0-9.]+ matches manifest \(in use by a running process; left as it is\)') { $bad += 'the log does not say the running tool is at its pin' }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne $wantStamp) { $bad += "the setup marker after a clean run with a running tool at its pin: $([System.IO.File]::ReadAllText($marker))" }
  if ($bad.Count) { Ko 'a running tool at its pin is handled wrong' ($bad -join "`n") }
  else { Ok 'a tool a running process holds while already at its pin is ok as it is (the window''s own servers run from the tools): the run finishes, the marker is written, and no busy loop holds the account behind' }
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  # E5b2. a running tool at its own pin whose injected library is behind (a release that bumped pyodbc or
  # fabric-cicd alone): busy, not ok. Before, the main distribution's pin alone made it ok, the library syncs
  # in the converge branch were skipped, and the run recorded ok and wrote the marker with the library behind.
  $pyodbcPin = Coop-ManifestGet 'python_tools.pyodbc'; $cicdPin = Coop-ManifestGet 'python_tools.fabric-cicd'
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $env:COOP_TEST_TF_BUSY = 'coop-data-doc'
  $env:COOP_TEST_TF_DRIFTED = ''
  $env:COOP_TEST_TF_LIB_DRIFTED = 'coop-data-doc/pyodbc'
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $calls = @(Get-ConvergeCalls)
  $bad = @()
  if ($result -ne 'busy' -or $state.result -ne 'busy' -or @($state.pending).Count -ne 1) { $bad += "pyodbc behind in coop-data-doc: result=$result record=$($state | ConvertTo-Json -Compress)" }
  if (@($state.pending | Where-Object { $_ -eq "coop-data-doc: coop-data-doc is in use by a running process; skipped (pyodbc 0.0.1, pin $pyodbcPin)" }).Count -ne 1) { $bad += "pending: $(@($state.pending) -join ' | ')" }
  if (@($calls | Where-Object { $_ -like 'pipx coop-data-doc==*' }).Count -ne 0) { $bad += 'the busy tool was converged' }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { $bad += 'the setup marker was written with a library behind' }
  # The Fabric CLI at its pin with fabric-cicd behind, while fab runs.
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $env:COOP_TEST_TF_BUSY = $plan.Fabric.Name
  $env:COOP_TEST_TF_LIB_DRIFTED = "$($plan.Fabric.Name)/fabric-cicd"
  $result = Invoke-CoopToolsFollowRun
  $state = Get-CoopToolsFollowState
  $calls = @(Get-ConvergeCalls)
  if ($result -ne 'busy' -or @($state.pending | Where-Object { $_ -eq "$($plan.Fabric.Name): the Microsoft Fabric CLI is in use by a running process; skipped (fabric-cicd 0.0.1, pin $cicdPin)" }).Count -ne 1) { $bad += "fabric-cicd behind in the Fabric CLI: result=$result pending=$(@($state.pending) -join ' | ')" }
  if (@($calls | Where-Object { $_ -like 'fabric *' -or $_ -like 'fabric-runtime *' }).Count -ne 0) { $bad += 'the busy Fabric CLI or its runtime was converged' }
  # A library not there at all is behind too; and with every library at its pin the running tool is ok (E5b).
  $env:COOP_TEST_TF_LIB_DRIFTED = ''
  $libsAtPin = @(Get-CoopDriftedToolLibraries 'coop-data-doc').Count + @(Get-CoopDriftedToolLibraries $plan.Fabric.Name).Count + @(Get-CoopDriftedToolLibraries 'coop-schema-compare').Count
  if ($libsAtPin -ne 0) { $bad += "libraries at their pins read as drifted: $libsAtPin" }
  if ((Get-CoopToolLibraryNames $plan.Fabric.Name) -join ',' -ne 'fabric-cicd,pyodbc' -or (Get-CoopToolLibraryNames 'coop-data-doc') -join ',' -ne 'pyodbc' -or @(Get-CoopToolLibraryNames 'coop-schema-compare').Count -ne 0) { $bad += "the library names: fabric=$((Get-CoopToolLibraryNames $plan.Fabric.Name) -join ','), data-doc=$((Get-CoopToolLibraryNames 'coop-data-doc') -join ',')" }
  if ((Format-CoopDriftedToolLibraries @([pscustomobject]@{ Name = 'pyodbc'; Pin = '5.0.0'; Installed = '' })) -ne ' (pyodbc not installed, pin 5.0.0)') { $bad += "the drift phrase: '$(Format-CoopDriftedToolLibraries @([pscustomobject]@{ Name = 'pyodbc'; Pin = '5.0.0'; Installed = '' }))'" }
  Remove-Item Env:\COOP_TEST_TF_BUSY, Env:\COOP_TEST_TF_DRIFTED, Env:\COOP_TEST_TF_LIB_DRIFTED -ErrorAction SilentlyContinue
  if ($bad.Count) { Ko 'a running tool with a library behind is handled wrong' ($bad -join "`n") }
  else { Ok 'a running tool at its own pin with a library of its environment behind (pyodbc in coop-data-doc, fabric-cicd in the Fabric CLI) is busy, not ok: the run names the library and its pin, writes no marker, and tries again later' }
  # E5c. a plan with nothing in it (the manifest could not be read) is recorded as a failure, not a clean run.
  Remove-Item -LiteralPath $record -Force
  Remove-Item -LiteralPath $callLog -Force -ErrorAction SilentlyContinue
  $realPlan = (Get-Command Get-CoopFleetPlan).ScriptBlock
  function Get-CoopFleetPlan { return [pscustomobject]@{ PythonTools = @(); Fabric = $null; Extensions = @(); NpmTools = @() } }
  $result = Invoke-CoopToolsFollowRun
  Set-Item -Path Function:\Get-CoopFleetPlan -Value $realPlan
  $state = Get-CoopToolsFollowState
  if ($result -ne 'failed' -or $state.result -ne 'failed' -or @($state.pending).Count -ne 1 -or [string]$state.pending[0] -notmatch '^tools: nothing to converge: the release manifest named no tool' -or (Test-Path -LiteralPath $callLog) -or ([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { Ko "an empty plan: result=$result record=$($state | ConvertTo-Json -Compress)" }
  else { Ok 'a plan with nothing in it is recorded as a failure that names the manifest, with no marker written (an empty plan never claims success)' }
  if (@((Get-CoopFleetPlan).PythonTools).Count -eq 0) { Ko 'the fixture did not restore Get-CoopFleetPlan' }

  # E6. coop update --check and doctor's note on this machine install.
  Remove-Item -LiteralPath $record -Force
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $checkOut = (@(& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $snapshot 'scripts\update.ps1') --check 2>&1 | ForEach-Object { "$_" }) -join "`n")
  $checkRc = $LASTEXITCODE
  $ErrorActionPreference = $eap
  if ($checkRc -ne 0 -or $checkOut -notmatch "this account's tools\s+behind this package's pins; coop updates them by itself at the next coop launch, in the background; coop update does it now") { Ko "coop update --check (rc=$checkRc)" $checkOut }
  else { Ok 'coop update --check on a machine install says the account''s tools are behind, that coop updates them at the next launch and that coop update does it now' }
  $note = Get-CoopToolsFollowNote
  if ($note -ne 'on this machine''s install coop updates this account''s tools by itself at the next coop launch') { Ko "the doctor note when due: '$note'" }
  else {
    [System.IO.File]::WriteAllText($marker, $wantStamp)
    $noteCurrent = Get-CoopToolsFollowNote
    [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
    if ($noteCurrent -ne '') { Ko "the doctor note when current: '$noteCurrent'" }
    else { Ok 'doctor''s "older than manifest" rows get the note that coop updates the tools at the next launch; nothing when the account is current' }
  }
  $doctorSrc = [System.IO.File]::ReadAllText((Join-Path $root 'scripts\doctor.ps1'))
  if (($doctorSrc -split "`n" | Where-Object { $_ -match "'older'\s+\{ D-Warn .*\(Add-FollowNote " }).Count -lt 1 -or $doctorSrc -notmatch 'FollowNote = Get-CoopToolsFollowNote') { Ko 'doctor.ps1 does not add the follow note to its older-than-manifest rows' }
  else { Ok 'doctor.ps1 reads the note once and adds it to the older-than-manifest hints' }
  # The npm tools are the package's (its bundled npm prefix), never the follow's: their rows carry no note.
  $npmRows = [regex]::Match($doctorSrc, "(?s)foreach \(\`$pkg in \(Coop-ManifestKeys 'npm_tools'\)\).*?\n\}").Value
  if (-not $npmRows -or $npmRows -match 'Add-FollowNote') { Ko 'doctor.ps1 promises the follow on the npm tools'' rows (the package''s, never the account''s)' }
  else { Ok 'doctor.ps1 adds no follow note to the npm tools'' rows (the package''s own)' }
  $coopSrc = [System.IO.File]::ReadAllText((Join-Path $root 'bin\coop.ps1'))
  if (([regex]::Matches($coopSrc, '\[void\]\(Start-CoopToolsFollowAtLaunch\)')).Count -ne 2) { Ko 'bin/coop.ps1 must start the worker once Pi is started and once the window is open (two call sites)' }
  else { Ok 'bin/coop.ps1 starts the worker after Pi starts (the terminal) and after the window opens (coop desktop)' }

  # E7. the real `coop` launch on this machine install, with a stub pi: the start line and the worker (the mutation check).
  Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $piMarker -Force -ErrorAction SilentlyContinue
  Clear-WorkerCalls
  $in = Join-Path $t 'launch.in'; $so = Join-Path $t 'launch.out'; $se = Join-Path $t 'launch.err'
  [System.IO.File]::WriteAllText($in, '')
  $env:COOP_LAUNCH_TIMINGS = '1'
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $snapshot 'bin\coop.ps1') + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  $p.WaitForExit()
  Remove-Item Env:\COOP_LAUNCH_TIMINGS -ErrorAction SilentlyContinue
  $launchOut = [System.IO.File]::ReadAllText($so) + [System.IO.File]::ReadAllText($se)
  $calls = @(Get-WorkerCalls)
  $claim = Get-CoopToolsFollowState
  if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $piMarker)) { Ko "the launch did not reach pi (rc=$($p.ExitCode))" $launchOut }
  elseif ($launchOut -notmatch "Updating this account's coop tools to match coop 0\.46\.0 in the background") { Ko 'the launch printed no start line' $launchOut }
  elseif ($calls.Count -ne 1 -or $calls[0] -notmatch 'tools-follow\.ps1 -Run$' -or -not $claim -or $claim.result -ne 'running') { Ko "the launch did not start the worker: calls=$($calls -join ' | ') record=$($claim | ConvertTo-Json -Compress)" $launchOut }
  elseif ($launchOut -match 'new tool pins for this coop') { Ko 'the launch still nags to run coop update while the tools follow by themselves' $launchOut }
  else { Ok 'a real `coop` launch on the machine install prints the start line and starts the worker as Pi starts (the mutation check)' }
  # The step's own timing line inside the launch (COOP_LAUNCH_TIMINGS=1), for the record.
  $timingLine = @(($launchOut -split "`r?`n") | Where-Object { $_ -match "timing: this account's tools follow the package" }) | Select-Object -First 1
  if ($timingLine) { Ok "launch timing on the behind path: $($timingLine.Trim())" } else { Ko 'the launch printed no timing line for the follow step' $launchOut }
  # An up-to-date account launches without a start line, a converge or a worker.
  [System.IO.File]::WriteAllText($marker, $wantStamp)
  Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $piMarker -Force -ErrorAction SilentlyContinue
  Clear-WorkerCalls
  $env:COOP_LAUNCH_TIMINGS = '1'
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $snapshot 'bin\coop.ps1') + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  $p.WaitForExit()
  Remove-Item Env:\COOP_LAUNCH_TIMINGS -ErrorAction SilentlyContinue
  $launchOut = [System.IO.File]::ReadAllText($so) + [System.IO.File]::ReadAllText($se)
  if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $piMarker) -or $launchOut -match 'coop tools' -or @(Get-WorkerCalls -NoWait).Count -ne 0 -or (Test-Path -LiteralPath $record)) { Ko "an up-to-date launch (rc=$($p.ExitCode))" $launchOut }
  else { Ok 'an up-to-date account launches with no tools line, no worker and no record written' }
  $timingLine = @(($launchOut -split "`r?`n") | Where-Object { $_ -match "timing: this account's tools follow the package" }) | Select-Object -First 1
  if ($timingLine -and ([string]$timingLine -match ' (\d+) ms') -and [int]$Matches[1] -le 250) { Ok "launch timing on the up-to-date path: $($timingLine.Trim())" } else { Ko "the follow step on an up-to-date launch: '$timingLine'" $launchOut }
  function Invoke-NoticeLaunch {
    $argsList = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $snapshot 'bin\coop.ps1') + '"'))
    $proc = Start-Process -FilePath $psExe -ArgumentList $argsList -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
    $null = $proc.Handle
    $proc.WaitForExit()
    if ($proc.ExitCode -ne 0) { Ko "notice launch failed (rc=$($proc.ExitCode))" }
    return ([IO.File]::ReadAllText($so) + [IO.File]::ReadAllText($se))
  }
  # This account sees the machine waiting on the previous version, before setup is due.
  $versionFile = Join-Path $snapshot 'VERSION'
  [IO.File]::WriteAllText($versionFile, '0.45.9')
  [IO.File]::WriteAllText((Get-CoopLastSeenVersionFile), '0.45.9')
  [IO.File]::WriteAllText($marker, '0.45.9+' + (Get-CoopStampToolsKey $wantStamp))
  $stateFile = Get-CoopUpdateStateFile
  Write-CoopUpdateStateFile $stateFile (New-CoopUpdateState 'waiting: coop is open' '0.45.9' '0.46.0' '0.46.0' '')
  $ready = Invoke-NoticeLaunch
  if ($ready -notmatch 'An update to v0\.46\.0 is ready' -or (Invoke-NoticeLaunch) -match 'An update to .* is ready') { Ko 'the waiting release should be announced once' $ready }
  [IO.File]::WriteAllText($versionFile, '0.46.0')
  Write-CoopUpdateStateFile $stateFile (New-CoopUpdateState 'updated' '0.46.0' '' '0.46.0' '')
  # The terminal on a release that moved no pin (the marker's hash under an older version, nothing synced for
  # this version): the sync line, no start line, no worker, no record. Before, the launch decided due, printed
  # the start line, started a worker for nothing and suppressed the sync line.
  [System.IO.File]::WriteAllText($marker, '0.45.9+' + (Get-CoopStampToolsKey $wantStamp))
  Remove-Item -LiteralPath $record, (Get-CoopBundledSyncMarker) -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $piMarker -Force -ErrorAction SilentlyContinue
  Clear-WorkerCalls
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $snapshot 'bin\coop.ps1') + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  $p.WaitForExit()
  $launchOut = [System.IO.File]::ReadAllText($so) + [System.IO.File]::ReadAllText($se)
  if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $piMarker)) { Ko "the launch on a no-pin release did not reach pi (rc=$($p.ExitCode))" $launchOut }
  elseif ($launchOut -notmatch 'new coop version: run coop update   \(refreshes the extensions and settings; no reinstall\)') { Ko 'the launch on a no-pin release printed no sync line' $launchOut }
  elseif ($launchOut -match 'coop tools' -or $launchOut -match 'new tool pins' -or @(Get-WorkerCalls -NoWait).Count -ne 0 -or (Test-Path -LiteralPath $record)) { Ko 'the launch on a no-pin release said the tools were behind, started a worker or wrote a record' $launchOut }
  else { Ok 'a real `coop` launch on a release that moved no pin says "new coop version: run coop update" and nothing about the tools, starts no worker and writes no record' }
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-File', ('"' + (Join-Path $snapshot 'bin\coop.ps1') + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  $p.WaitForExit()
  $repeat = [IO.File]::ReadAllText($so) + [IO.File]::ReadAllText($se)
  if ($p.ExitCode -ne 0 -or $repeat -notmatch 'new coop version: run coop update') { Ko 'each terminal must show the sync hint while setup is pending' $repeat }
  if (($launchOut + $repeat) -match 'coop updated to v0\.46\.0') { Ko 'the installed release notice should wait for the pending sync' }
  Set-CoopBundledSyncDone
  [System.IO.File]::WriteAllText($marker, $wantStamp)
  $synced = Invoke-NoticeLaunch
  if ($synced -notmatch 'coop updated to v0\.46\.0 .*releases/tag/v0\.46\.0' -or $synced -match 'new coop version|sessions and settings are unchanged') { Ko 'the first synced launch should show the brief installed release link' $synced }
  if ((Invoke-NoticeLaunch) -match 'coop updated to v0\.46\.0|new coop version') { Ko 'the next synced launch should be quiet' }

  Remove-Item -LiteralPath $marker -Force
  foreach ($launch in 1..2) {
    if ((Invoke-NoticeLaunch) -notmatch 'new tool pins for this coop') { Ko "missing tool setup hint on pending launch $launch" }
  }
  [System.IO.File]::WriteAllText($marker, $wantStamp)

  # E8. the worker script itself, in a fresh process with its real load order (lib/common.ps1 and
  # nothing else: auto-update.ps1, loaded after it, replaced the library's Get-CoopFileSha256 with
  # one on Get-FileHash, which a Windows PowerShell 5.1 under pwsh 7's PSModulePath cannot load),
  # against the snapshot, with pipx pointed at nothing: every converge fails fast offline, nothing
  # is installed, and the run still records its outcome and its log to the end.
  $tfScript = Join-Path $snapshot 'scripts\tools-follow.ps1'
  $tfSrc = [System.IO.File]::ReadAllText($tfScript)
  $dotSources = @([regex]::Matches($tfSrc, '(?m)^\s*\.\s+\(Join-Path [^\r\n]+') | ForEach-Object { $_.Value.Trim() })
  if ($dotSources.Count -ne 1 -or $dotSources[0] -notmatch 'lib/common\.ps1') { Ko "scripts/tools-follow.ps1 loads more than lib/common.ps1: $($dotSources -join ' | ')" }
  else { Ok 'scripts/tools-follow.ps1 loads lib/common.ps1 and nothing else (auto-update.ps1 stays standalone and never replaces the library''s helpers)' }
  [System.IO.File]::WriteAllText($marker, '0.45.0+0123456789abcdef')
  Remove-Item -LiteralPath $record, (Get-CoopToolsFollowLogFile) -Force -ErrorAction SilentlyContinue
  $env:COOP_PIPX_BIN = Join-Path $t 'no-pipx'
  $tfOut = Join-Path $t 'tf.out'; $tfErr = Join-Path $t 'tf.err'
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $tfScript + '"'), '-Run') -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $tfOut -RedirectStandardError $tfErr
  $null = $p.Handle
  $p.WaitForExit()
  $tfText = [System.IO.File]::ReadAllText($tfOut) + [System.IO.File]::ReadAllText($tfErr)
  $state = Get-CoopToolsFollowState
  $logText = if (Test-Path -LiteralPath (Get-CoopToolsFollowLogFile)) { [System.IO.File]::ReadAllText((Get-CoopToolsFollowLogFile)) } else { '' }
  $bad = @()
  if ($p.ExitCode -ne 0 -or $tfText -notmatch '(?m)^coop tools follow: failed\s*$') { $bad += "rc=$($p.ExitCode) output: $tfText" }
  if (-not $state -or $state.result -ne 'failed' -or $state.stamp -ne $wantStamp -or [int]$state.pid -le 0 -or [int]$state.pid -eq $PID -or -not $state.finished) { $bad += "the record: $($state | ConvertTo-Json -Compress)" }
  if ($state -and (@($state.pending).Count -eq 0 -or @($state.pending | Where-Object { $_ -notmatch 'pipx missing' }).Count -ne 0)) { $bad += "pending: $(@($state.pending) -join ' | ')" }
  if ($logText -notmatch 'started for coop 0\.46\.0 \(' -or $logText -notmatch 'finished: failed \(\d+ component\(s\), \d+ behind\)') { $bad += "the log: $logText" }
  if (([System.IO.File]::ReadAllText($marker)).Trim() -ne '0.45.0+0123456789abcdef') { $bad += 'the setup marker was written after a failed run' }
  if ($bad.Count) { Ko 'scripts/tools-follow.ps1 -Run in its own process is wrong' ($bad -join "`n") }
  else { Ok 'scripts/tools-follow.ps1 -Run in its own process runs the worker to the end: pipx missing, every tool fails fast offline, the record says failed with its own pid and the log says started and finished' }
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $tfScript + '"')) -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $tfOut -RedirectStandardError $tfErr
  $null = $p.Handle
  $p.WaitForExit()
  $usageText = [System.IO.File]::ReadAllText($tfOut)
  [System.IO.File]::WriteAllText($marker, $wantStamp)
  Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
  $p2 = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $tfScript + '"'), '-Run') -WorkingDirectory $home2 -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $tfOut -RedirectStandardError $tfErr
  $null = $p2.Handle
  $p2.WaitForExit()
  Remove-Item Env:\COOP_PIPX_BIN -ErrorAction SilentlyContinue
  $currentText = [System.IO.File]::ReadAllText($tfOut) + [System.IO.File]::ReadAllText($tfErr)
  if ($p.ExitCode -ne 2 -or $usageText -notmatch '^usage: tools-follow\.ps1 -Run') { Ko "the script without -Run (rc=$($p.ExitCode)): $usageText" }
  elseif ($p2.ExitCode -ne 0 -or $currentText -notmatch '(?m)^coop tools follow: current\s*$' -or (Test-Path -LiteralPath $record)) { Ko "the script on a current account (rc=$($p2.ExitCode)): $currentText" }
  else { Ok 'without -Run the script prints its usage and exits 2; on a current account it converges nothing, writes no record and says current' }
  # The log is kept under 1 MB: past it, cut to its newest half at a line start.
  $bigLog = Join-Path $t 'big.log'
  [System.IO.File]::WriteAllText($bigLog, ((1..12000 | ForEach-Object { '2026-12-02 10:00:00 line {0:d5} {1}' -f $_, ('x' * 70) }) -join "`r`n") + "`r`n", $utf8)
  $before = (Get-Item -LiteralPath $bigLog).Length
  Add-CoopBoundedLogLine $bigLog 'the newest line'
  $after = (Get-Item -LiteralPath $bigLog).Length
  $bigLines = @(Get-Content -LiteralPath $bigLog)
  if ($before -le 1048576 -or $after -gt 600000 -or $bigLines[0] -notmatch '^2026-12-02 10:00:00 line \d{5} x+$' -or $bigLines[-1] -notmatch '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d the newest line$') { Ko "the bounded log: $before -> $after bytes; first '$($bigLines[0])' last '$($bigLines[-1])'" }
  else { Ok "the worker's log is cut to its newest half at a line start once it passes 1 MB ($before -> $after bytes)" }

  # Exercise the manual entry points in the snapshot. Replace install's first fleet-plan
  # read and the sync child with a probe, so even a missing lock cannot install software.
  $env:COOP_PIPX_BIN = Join-Path $t 'no-pipx'
  $manualLog = Join-Path $t 'manual-children'
  $env:COOP_TEST_MANUAL_LOG = $manualLog
  $probe = @'
param([string]$Step)
. (Join-Path $PSScriptRoot '../lib/common.ps1')
function Invoke-CoopToolsFollowConverge { return (New-CoopToolsFollowRow 'fixture' $true 'probe') }
$mutex = Lock-CoopToolsFollow
$held = -not $mutex
Unlock-CoopToolsFollow $mutex
$worker = Invoke-CoopToolsFollowRun
[System.IO.File]::AppendAllText($env:COOP_TEST_MANUAL_LOG, "$Step held=$held worker=$worker`n")
exit 0
'@
  $bomUtf8 = New-Object System.Text.UTF8Encoding $true
  $probePath = Join-Path $snapshot 'scripts\probe.ps1'
  [System.IO.File]::WriteAllText($probePath, $probe, $bomUtf8)
  $install = [System.IO.File]::ReadAllText((Join-Path $root 'scripts\install.ps1'))
  $firstPlan = '$PLAN = Get-CoopFleetPlan'
  if (-not $install.Contains($firstPlan)) { throw 'install probe could not locate the first fleet plan' }
  $probeInstall = '& (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "probe.ps1") install; exit $LASTEXITCODE'
  $install = $install.Replace($firstPlan, $probeInstall + "`n" + $firstPlan)
  [System.IO.File]::WriteAllText((Join-Path $snapshot 'scripts\install.ps1'), $install, $bomUtf8)
  [System.IO.File]::WriteAllText((Join-Path $snapshot 'scripts\sync.ps1'), "& (Join-Path `$PSScriptRoot 'probe.ps1') sync; exit `$LASTEXITCODE", $bomUtf8)
  function Invoke-Manual([string]$Script, [string[]]$ScriptArgs = @()) {
    Remove-Item -LiteralPath $manualLog -Force -ErrorAction SilentlyContinue
    $path = Join-Path $snapshot "scripts\$Script.ps1"
    $argv = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $path + '"')) + $ScriptArgs
    $proc = Start-Process -FilePath $psExe -ArgumentList $argv -PassThru -NoNewWindow -WorkingDirectory $home2 -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
    $null = $proc.Handle
    try {
      if (-not $proc.WaitForExit(120000)) {
        if ($isWindowsHost) { & taskkill.exe /PID $proc.Id /T /F | Out-Null } else { $proc.Kill($true) }
        throw "$Script did not finish within two minutes"
      }
      $script:manualRc = $proc.ExitCode
      return ([System.IO.File]::ReadAllText($so) + [System.IO.File]::ReadAllText($se))
    } finally { $proc.Dispose() }
  }
  $olderMarker = '0.45.0+0123456789abcdef'
  $runningRecord = [ordered]@{ schema_version = 1; stamp = $wantStamp; tools = (Get-CoopStampToolsKey $wantStamp); version = '0.46.0'; result = 'running'; pid = 0; pid_started = 0; started = (Get-Date).ToString('o'); finished = ''; attempts = 1; pending = @(); reported = $false }
  $busyLine = "coop is updating this account's tools right now (started $(Format-CoopToolsFollowClock $runningRecord.started)); check again in a few minutes"
  $mutex = Lock-CoopToolsFollow
  if (-not $mutex) { throw 'fixture could not hold the profile mutex' }
  try {
    foreach ($command in @('update', 'install', 'doctor')) {
      [System.IO.File]::WriteAllText($marker, $olderMarker)
      Write-CoopToolsFollowState $runningRecord
      $beforeRecord = [System.IO.File]::ReadAllText($record)
      $flags = @()
      if ($command -eq 'doctor') { $flags += '--fix' }
      $out = Invoke-Manual $command $flags
      if (-not $out.Contains($busyLine) -or (Test-Path -LiteralPath $manualLog) -or
          [System.IO.File]::ReadAllText($marker) -ne $olderMarker -or [System.IO.File]::ReadAllText($record) -ne $beforeRecord -or
          ($command -ne 'doctor' -and $manualRc -ne 0)) {
        Ko "worker first: $command (rc=$manualRc, reached setup=$(Test-Path -LiteralPath $manualLog), busy line=$($out.Contains($busyLine)))"
      } else { Ok "worker first: $command reports the running update and leaves setup, marker and worker record alone" }
    }
    $out = Invoke-Manual 'install' @('--unattended')
    if ($manualRc -ne 3 -or -not $out.Contains($busyLine) -or (Test-Path -LiteralPath $manualLog)) {
      Ko "a busy unattended install must tell the window to leave setup pending (rc=$manualRc)"
    } else { Ok 'a busy unattended install leaves the window setup due for retry' }
  } finally { Unlock-CoopToolsFollow $mutex }

  foreach ($case in @(
    @{ Script='update'; Step='install'; Marker=$olderMarker; Worker='running' }
    @{ Script='update'; Step='sync'; Marker=('0.45.0+' + (Get-CoopStampToolsKey $wantStamp)); Worker='current' }
    @{ Script='install'; Step='install'; Marker=$olderMarker; Worker='running' }
    @{ Script='doctor'; Step='sync'; Marker=$olderMarker; Worker='running' }
  )) {
    [System.IO.File]::WriteAllText($marker, $case.Marker)
    Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
    $flags = @()
    if ($case.Script -eq 'doctor') { $flags += '--fix' }
    $out = Invoke-Manual $case.Script $flags
    $observed = if (Test-Path -LiteralPath $manualLog) { [System.IO.File]::ReadAllText($manualLog).Trim() } else { 'no setup' }
    $afterMarker = [System.IO.File]::ReadAllText($marker).Trim()
    if ($observed -ne "$($case.Step) held=True worker=$($case.Worker)" -or (Test-Path -LiteralPath $record) -or
        ($case.Script -ne 'doctor' -and $manualRc -ne 0) -or ($case.Script -eq 'update' -and $afterMarker -ne $wantStamp)) {
      Ko "manual first: $($case.Script) via $($case.Step) (rc=$manualRc, $observed, marker=$afterMarker)"
    } else { Ok "manual first: $($case.Script) reaches $($case.Step) with the profile mutex held and the worker declines" }
  }
  Remove-Item Env:\COOP_PIPX_BIN -ErrorAction SilentlyContinue

  # --- F. a developer clone keeps today's behaviour ----------------------------------------
  Remove-Item Env:\COOP_BUNDLED_RUNTIME -ErrorAction SilentlyContinue
  $cloneHome = New-SandboxHome (Join-Path $t 'clone-home')
  $env:HOME = $cloneHome; $env:USERPROFILE = $cloneHome; $env:COOP_DIR = $cloneHome
  $script:CoopRoot = $root
  . (Join-Path $root 'lib\common.ps1')
  $script:CoopWarnSink = New-Object System.Collections.Generic.List[string]
  $script:CoopToolsFollowPlan = $null
  Write-CoopToolsFollowLines
  Clear-WorkerCalls
  $started = Start-CoopToolsFollowAtLaunch
  if ((Test-CoopMachineInstall) -or $script:CoopToolsFollowPlan.Action -ne 'clone' -or $script:CoopWarnSink.Count -ne 0 -or $started -ne 'none' -or (Test-Path -LiteralPath (Get-CoopToolsFollowFile)) -or @(Get-WorkerCalls -NoWait).Count -ne 0 -or (Invoke-CoopToolsFollowRun) -ne 'clone' -or (Get-CoopToolsFollowNote) -ne '') { Ko "a developer clone: action=$($script:CoopToolsFollowPlan.Action) lines=$($script:CoopWarnSink -join ' | ') started=$started" }
  else { Ok 'a developer clone decides nothing, prints nothing, writes nothing and starts nothing; doctor adds no note' }
  $env:COOP_NO_TOOLS_FOLLOW = '1'
  $script:CoopToolsFollowPlan = $null
  if ((Get-CoopToolsFollowLaunchPlan).Action -ne 'off') { Ko 'COOP_NO_TOOLS_FOLLOW=1 does not switch the follow off' }
  else { Ok 'COOP_NO_TOOLS_FOLLOW=1 (the test runners) decides off' }
} catch {
  Ko "fixture error: $($_.Exception.Message)" ($_.ScriptStackTrace)
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
