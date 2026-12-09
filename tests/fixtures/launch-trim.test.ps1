#!/usr/bin/env pwsh
# Launch work that repeats every start is skipped when it cannot change the
# result. This fixture covers the Fabric token helper when `az` is not on PATH
# (the standards refresh and the MCP config generator are covered below as those
# skips land). Sandboxed HOME, never the real profile.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-launch-trim-' + [guid]::NewGuid().ToString('N'))
$saved = Save-Env @('PATH','HOME','USERPROFILE','COOP_DIR','COOP_AGENT_DIR','PI_CODING_AGENT_DIR','COOP_NO_ISOLATE',
  'COOP_PROJECT_YML','COOP_MCP_CONFIG','COOP_STANDARDS_ROOT','COOP_STANDARDS_STATE','COOP_STANDARDS_SNAPSHOT_ROOT',
  'COOP_SKIP_EXT_CHECK','COOP_NO_DOCS_REFRESH','COOP_NO_MODEL_LOGIN','NO_COLOR','npm_config_prefix','COOP_TEST_SPAWN_LOG','COOP_TEST_REAL_NODE','COOP_TEST_REAL_PY')
$realNode = (Get-Command node -ErrorAction SilentlyContinue).Source
$realPy = Get-FixturePython
if (-not $realPy) { throw 'python3 is required' }
if (-not $realNode) { throw 'node is required' }

function Invoke-Redirected([string]$Script, [string]$WorkDir) {
  $in = Join-Path $t 'child.in'; $so = Join-Path $t 'child.out'; $se = Join-Path $t 'child.err'
  [System.IO.File]::WriteAllText($in, '')
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $Script + '"')) -WorkingDirectory $WorkDir `
    -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $so -RedirectStandardError $se
  $null = $p.Handle
  if (-not $p.WaitForExit(90000)) { try { $p.Kill() } catch { }; throw "launch did not exit: $WorkDir" }
  return [pscustomobject]@{ Rc = $p.ExitCode; Out = [System.IO.File]::ReadAllText($so); Err = [System.IO.File]::ReadAllText($se) }
}
function Read-SpawnLog {
  $log = Join-Path $t 'spawn.log'
  if (-not (Test-Path -LiteralPath $log)) { return '' }
  return [System.IO.File]::ReadAllText($log)
}

try {
  New-Item -ItemType Directory -Force -Path $t | Out-Null
  . (Join-Path $root 'lib\common.ps1')
  foreach ($n in @('COOP_DIR','COOP_AGENT_DIR','PI_CODING_AGENT_DIR','COOP_NO_ISOLATE','COOP_PROJECT_YML','COOP_MCP_CONFIG')) {
    Remove-Item -LiteralPath "Env:\$n" -ErrorAction SilentlyContinue
  }
  $script:CoopMcpConfig = $null

  $unit = Join-Path $t 'unit'
  $empty = Join-Path $unit 'empty'
  $targets = Join-Path $unit 'targets'
  New-Item -ItemType Directory -Force -Path $empty, (Join-Path $targets '.coop') | Out-Null
  $cfg = Join-Path $unit 'config'
  [System.IO.File]::WriteAllText($cfg, '{"schema_version":1}' + "`n", $utf8)
  $generated = Join-Path $unit 'generated.json'
  & $realPy (Join-Path $root 'lib\mcp_config.py') --config $cfg --project-cwd $empty --output $generated
  if ($LASTEXITCODE -ne 0) { throw 'mcp_config.py failed while building the registered-entry fixture' }

  Push-Location -LiteralPath $empty
  try {
    $script:CoopMcpConfig = $generated
    $skip = Get-CoopFabricTokenAzSkip
    if ($skip -eq 'azure') { Ok 'a registered Warehouse entry and no sql_targets: skip is the Azure CLI warning' }
    else { Ko "registered entry skip: '$skip'" }
    $bare = Join-Path $unit 'bare.json'
    [System.IO.File]::WriteAllText($bare, '{"mcpServers":{},"_coop":{"schema_version":1,"managed_servers":[]}}' + "`n", $utf8)
    $script:CoopMcpConfig = $bare
    $skip = Get-CoopFabricTokenAzSkip
    if ($skip -eq 'silent') { Ok 'no managed Warehouse entry and no sql_targets: skip is silent' }
    else { Ko "silent skip: '$skip'" }
    $broken = Join-Path $unit 'broken.json'
    $doc = Get-Content -LiteralPath $generated -Raw | ConvertFrom-Json
    $doc.mcpServers.'fabric-sqlendpoint'.lifecycle = 'eager'
    [System.IO.File]::WriteAllText($broken, ($doc | ConvertTo-Json -Depth 20), $utf8)
    $script:CoopMcpConfig = $broken
    $skip = Get-CoopFabricTokenAzSkip
    if ($skip -eq 'config_invalid') { Ok 'a managed entry that is not registered: skip is config_invalid' }
    else { Ko "config_invalid skip: '$skip'" }
  } finally { Pop-Location }

  [System.IO.File]::WriteAllText((Join-Path $targets '.coop\project.yml'), "profile:`n  client: `"Trim`"`nsql_targets:`n  default_environment: dev`n", $utf8)
  Push-Location -LiteralPath $targets
  try {
    $script:CoopMcpConfig = $generated
    $skip = Get-CoopFabricTokenAzSkip
    if ($skip -eq 'run') { Ok 'a sql_targets section still runs the token helper' }
    else { Ko "sql_targets skip: '$skip'" }
  } finally { Pop-Location }

  $writer = New-Object System.IO.StringWriter
  $oldErr = [Console]::Error
  [Console]::SetError($writer)
  try {
    $azHandled = Write-CoopFabricTokenAzSkip 'azure'
    $badHandled = Write-CoopFabricTokenAzSkip 'config_invalid'
    $runHandled = Write-CoopFabricTokenAzSkip 'run'
    $quietHandled = Write-CoopFabricTokenAzSkip 'silent'
  } finally { [Console]::SetError($oldErr) }
  $warned = $writer.ToString()
  if ($azHandled -and $warned.Contains('Azure CLI is not installed or not on PATH')) { Ok 'the Azure CLI warning text matches the helper' }
  else { Ko "azure warning: handled=$azHandled text=$warned" }
  if ($badHandled -and $warned.Contains('managed configuration is invalid; run coop sync')) { Ok 'the invalid-config warning text matches the helper' }
  else { Ko "config_invalid warning: handled=$badHandled text=$warned" }
  if ((-not $runHandled) -and $quietHandled) { Ok 'run falls through and a silent skip prints nothing further' }
  else { Ko "run/silent handled: run=$runHandled silent=$quietHandled" }

  $registry = Get-Content -LiteralPath (Join-Path $root 'config\standards-registry.json') -Raw | ConvertFrom-Json
  $freshSec = [int64]$registry.canonical.freshness_seconds
  if ($freshSec -ge 1) { Ok "standards freshness window is $freshSec s from the registry" }
  else { Ko "standards registry freshness: $freshSec" }
  $epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
  $nowMs = [int64]([DateTime]::UtcNow.Subtract($epoch).TotalMilliseconds)
  $stateFile = Join-Path $unit 'status.json'
  function Write-StandardsState([long]$Checked, [long]$Attempt, [bool]$OkState, [bool]$Degraded) {
    $doc = @{ ok = $OkState; degraded = $Degraded; last_successful_check_ms = $Checked; last_attempt_ms = $Attempt }
    [System.IO.File]::WriteAllText($stateFile, ($doc | ConvertTo-Json -Compress), $utf8)
  }
  $env:COOP_STANDARDS_STATE = $stateFile
  Write-StandardsState ($nowMs - 1000) ($nowMs - 1000) $true $false
  if (Test-CoopStandardsRefreshFresh) { Ok 'a check inside the registry window skips the standards refresh' }
  else { Ko 'fresh standards state was not skipped' }
  Write-StandardsState ($nowMs - ($freshSec * 1000)) ($nowMs - ($freshSec * 1000)) $true $false
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'a check exactly freshness_seconds old still refreshes' }
  else { Ko 'a check at the freshness boundary was skipped' }
  Write-StandardsState ($nowMs - 1000) ($nowMs - 1000) $false $false
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'a recent check that is not ok still refreshes' }
  else { Ko 'ok:false was treated as fresh' }
  Write-StandardsState ($nowMs - 1000) ($nowMs - 1000) $true $true
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'a degraded state still refreshes' }
  else { Ko 'degraded:true was treated as fresh' }
  Write-StandardsState ($nowMs - 5000) $nowMs $true $false
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'a failed attempt after the last good check still refreshes' }
  else { Ko 'a newer failed attempt was treated as fresh' }
  Remove-Item -LiteralPath $stateFile -Force
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'a missing standards state file still refreshes' }
  else { Ko 'a missing state file was treated as fresh' }
  [System.IO.File]::WriteAllText($stateFile, '{', $utf8)
  if (-not (Test-CoopStandardsRefreshFresh)) { Ok 'an unreadable standards state file still refreshes' }
  else { Ko 'a broken state file was treated as fresh' }
  Remove-Item -LiteralPath Env:COOP_STANDARDS_STATE -ErrorAction SilentlyContinue

  # Launches: wrappers record every node and python start, then exec the real tools.
  $bin = Join-Path $t 'bin'
  $prefix = Join-Path $t 'prefix'
  $sandboxHome = Join-Path $t 'home'
  $agent = Join-Path $sandboxHome '.coop\agent'
  New-Item -ItemType Directory -Force -Path $bin, $prefix, $agent, (Join-Path $sandboxHome '.coop') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $agent '.coop-fetch-stamp'), '', $utf8)
  [System.IO.File]::WriteAllText((Join-Path $sandboxHome '.coop\user.json'), '{"name":"Tester","communication_style":"balanced"}' + "`n", $utf8)
  $env:COOP_TEST_SPAWN_LOG = Join-Path $t 'spawn.log'
  $env:COOP_TEST_REAL_NODE = $realNode
  $env:COOP_TEST_REAL_PY = $realPy
  $spawnFor = {
    param([string]$Kind)
    @"
import os, sys, subprocess
real = os.environ['COOP_TEST_REAL_$Kind']
with open(os.environ['COOP_TEST_SPAWN_LOG'], 'a', encoding='utf-8') as fh:
    fh.write('$Kind ' + ' '.join(sys.argv[1:]) + '\n')
argv = [real] + sys.argv[1:]
if os.name == 'nt':
    raise SystemExit(subprocess.call(argv))
os.execv(real, argv)
"@
  }
  $null = New-PyStub $bin 'node' (& $spawnFor 'NODE')
  $pySpawn = & $spawnFor 'PY'
  $null = New-PyStub $bin 'python3' $pySpawn
  $null = New-PyStub $bin 'python' $pySpawn
  $null = New-PyStub $bin 'pi' "import sys`nif len(sys.argv) > 1 and sys.argv[1] == '--version':`n    print('1.7.0')`nsys.exit(0)`n"
  $azBin = Join-Path $t 'az-bin'
  New-Item -ItemType Directory -Force -Path $azBin | Out-Null
  $null = New-PyStub $azBin 'az' "import sys`nsys.exit(1)`n"

  $globalProj = Join-Path $t 'global-proj'
  $silentProj = Join-Path $t 'silent-proj'
  New-Item -ItemType Directory -Force -Path (Join-Path $globalProj '.coop'), (Join-Path $silentProj '.coop') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $globalProj '.coop\project.yml'), "profile:`n  client: `"Trim`"`n", $utf8)
  [System.IO.File]::WriteAllText((Join-Path $silentProj '.coop\project.yml'), "profile:`n  client: `"Trim`"`nmcp:`n  fabric_sqlendpoint:`n    enabled: false`n", $utf8)

  $env:HOME = $sandboxHome
  $env:USERPROFILE = $sandboxHome
  $env:COOP_AGENT_DIR = $agent
  $env:COOP_NO_DOCS_REFRESH = '1'
  $env:COOP_NO_MODEL_LOGIN = '1'
  $env:NO_COLOR = '1'
  $env:npm_config_prefix = $prefix
  $basePath = $saved['PATH']
  # GitHub-hosted Windows runners expose az through a WindowsApps execution
  # alias. Test-Path does not see that reparse point, but Get-Command does,
  # which is what Test-Have uses. Drop each directory Get-Command still finds.
  $pathWithoutAz = $basePath
  $guard = 0
  while ($guard -lt 20) {
    $guard++
    $held = $env:PATH
    $env:PATH = $pathWithoutAz
    $azCmd = Get-Command az -ErrorAction SilentlyContinue | Select-Object -First 1
    $env:PATH = $held
    if (-not $azCmd -or -not $azCmd.Source) { break }
    $azDir = Split-Path -Parent ([string]$azCmd.Source)
    if (-not $azDir) { break }
    $kept = New-Object System.Collections.Generic.List[string]
    foreach ($dir in ($pathWithoutAz -split [regex]::Escape([string]$sep))) {
      if (-not $dir) { continue }
      $left = $dir.TrimEnd('\', '/')
      $right = $azDir.TrimEnd('\', '/')
      try { $left = [System.IO.Path]::GetFullPath($left); $right = [System.IO.Path]::GetFullPath($right) } catch { }
      if ($left -ieq $right) { continue }
      $kept.Add($dir)
    }
    $next = $kept -join $sep
    if ($next -eq $pathWithoutAz) { break }
    $pathWithoutAz = $next
  }
  $env:PATH = "$bin$sep$pathWithoutAz"
  # common.ps1, when coop.ps1 dot-sources it, appends the standard Azure CLI
  # install directories if they exist. A launch therefore still sees az on a
  # machine where those folders are present, even after PATH was stripped.
  $probePath = $pathWithoutAz
  foreach ($d in @(
      $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\wbin' }),
      $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Microsoft SDKs\Azure\CLI2\wbin' }),
      $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\Microsoft\Azure CLI\wbin' })
    )) {
    if ($d -and (Test-Path -LiteralPath $d) -and (($probePath -split [regex]::Escape([string]$sep)) -notcontains $d)) {
      $probePath = "$probePath$sep$d"
    }
  }
  $heldPath = $env:PATH
  $env:PATH = "$bin$sep$probePath"
  $launchSeesAz = [bool](Get-Command az -ErrorAction SilentlyContinue)
  $env:PATH = $heldPath
  if ($launchSeesAz) { Ok 'coop will see az via the standard install directory, so the helper runs' }
  else { Ok 'az is not resolvable for the no-az launches' }

  function Clear-Spawn { if (Test-Path -LiteralPath $env:COOP_TEST_SPAWN_LOG) { Remove-Item -LiteralPath $env:COOP_TEST_SPAWN_LOG -Force } }
  $coop = Join-Path $root 'bin\coop.ps1'

  Clear-Spawn
  $r = Invoke-Redirected $coop $globalProj
  $all = $r.Out + $r.Err
  $log = Read-SpawnLog
  $noRunner = (-not $log.Contains('fabric_token_runner.mjs')) -and (-not $log.Contains('launch-token'))
  if ($launchSeesAz) {
    if ($r.Rc -eq 0 -and $log.Contains('fabric_token_runner.mjs')) { Ok 'launch with az installed: the token helper still runs' }
    else { Ko "global launch with az: rc=$($r.Rc)" ($all + "`n---spawn---`n" + $log) }
  } elseif ($r.Rc -eq 0 -and $noRunner -and $all.Contains('Azure CLI is not installed or not on PATH')) { Ok 'launch with a Warehouse entry and no az: the warning, and no token helper' }
  else { Ko "global launch: rc=$($r.Rc) runner-skipped=$noRunner" ($all + "`n---spawn---`n" + $log) }

  Clear-Spawn
  $r = Invoke-Redirected $coop $silentProj
  $all = $r.Out + $r.Err
  $log = Read-SpawnLog
  $noRunner = (-not $log.Contains('fabric_token_runner.mjs')) -and (-not $log.Contains('launch-token'))
  if ($launchSeesAz) {
    if ($r.Rc -eq 0) { Ok 'launch with the Warehouse entry off still completes when az is installed' }
    else { Ko "silent launch with az: rc=$($r.Rc)" ($all + "`n---spawn---`n" + $log) }
  } elseif ($r.Rc -eq 0 -and $noRunner -and -not $all.Contains('Azure CLI is not installed or not on PATH') -and -not $all.Contains('managed configuration is invalid')) { Ok 'launch with the Warehouse entry off and no az: silent, and no token helper' }
  else { Ko "silent launch: rc=$($r.Rc) runner-skipped=$noRunner" ($all + "`n---spawn---`n" + $log) }

  $env:PATH = "$azBin$sep$bin$sep$pathWithoutAz"
  Clear-Spawn
  $r = Invoke-Redirected $coop $globalProj
  $log = Read-SpawnLog
  if ($r.Rc -eq 0 -and $log.Contains('fabric_token_runner.mjs')) { Ok 'when az is on PATH the token helper still runs' }
  else { Ko "az present: rc=$($r.Rc)" ($r.Out + $r.Err + "`n---spawn---`n" + $log) }

  $env:PATH = "$bin$sep$pathWithoutAz"
  $standardsState = Join-Path $t 'launch-status.json'
  $env:COOP_STANDARDS_STATE = $standardsState
  $epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
  $nowMs = [int64]([DateTime]::UtcNow.Subtract($epoch).TotalMilliseconds)
  [System.IO.File]::WriteAllText($standardsState, (@{ ok = $true; degraded = $false; last_successful_check_ms = $nowMs; last_attempt_ms = $nowMs } | ConvertTo-Json -Compress), $utf8)
  Clear-Spawn
  $r = Invoke-Redirected $coop $silentProj
  $log = Read-SpawnLog
  if ($r.Rc -eq 0 -and -not $log.Contains('standards-cli.mjs')) { Ok 'a fresh standards state does not start standards-cli' }
  else { Ko "fresh standards launch: rc=$($r.Rc)" ($r.Out + $r.Err + "`n---spawn---`n" + $log) }
  [System.IO.File]::WriteAllText($standardsState, '{"ok":true,"degraded":false,"last_successful_check_ms":1,"last_attempt_ms":1}', $utf8)
  Clear-Spawn
  $r = Invoke-Redirected $coop $silentProj
  $log = Read-SpawnLog
  if ($r.Rc -eq 0 -and $log.Contains('standards-cli.mjs') -and $log.Contains('refresh')) { Ok 'a stale standards state still starts standards-cli refresh' }
  else { Ko "stale standards launch: rc=$($r.Rc)" ($r.Out + $r.Err + "`n---spawn---`n" + $log) }

  # MCP config: unchanged inputs do not start python; a fresh run writes the same bytes.
  Reset-CoopPythonCache
  $mcpProj = Join-Path $t 'mcp-proj'
  New-Item -ItemType Directory -Force -Path (Join-Path $mcpProj '.coop'), (Join-Path $sandboxHome '.coop') | Out-Null
  $projFile = Join-Path $mcpProj '.coop\project.yml'
  [System.IO.File]::WriteAllText($projFile, "profile:`n  client: `"Trim`"`n", $utf8)
  [System.IO.File]::WriteAllText((Join-Path $sandboxHome '.coop\config'), '{"schema_version":1,"integrations":{"fabric":true}}' + "`n", $utf8)
  $mcpOut = Join-Path $t 'mcp-out.json'
  $mcpAlso = Join-Path $t 'mcp-also.json'
  $mcpFresh = Join-Path $t 'mcp-fresh.json'
  $mcpFreshAlso = Join-Path $t 'mcp-fresh-also.json'
  function Count-McpGen { return ([regex]::Matches((Read-SpawnLog), 'mcp_config\.py')).Count }
  Clear-Spawn
  $state = Update-CoopManagedMcpConfig -OutputPath $mcpOut -AlsoOutputPath $mcpAlso -ProjectCwd $mcpProj -Quiet
  $firstOut = [System.IO.File]::ReadAllBytes($mcpOut)
  $firstAlso = [System.IO.File]::ReadAllBytes($mcpAlso)
  $calls = Count-McpGen
  if ($state -eq 'ok' -and $calls -eq 1) { Ok 'the MCP generator runs on the first write' }
  else { Ko "first MCP write: state=$state calls=$calls" }
  $state = Update-CoopManagedMcpConfig -OutputPath $mcpOut -AlsoOutputPath $mcpAlso -ProjectCwd $mcpProj -Quiet
  $secondOut = [System.IO.File]::ReadAllBytes($mcpOut)
  $secondAlso = [System.IO.File]::ReadAllBytes($mcpAlso)
  $same = ($firstOut.Length -eq $secondOut.Length) -and ($firstAlso.Length -eq $secondAlso.Length)
  if ($same) {
    for ($i = 0; $i -lt $firstOut.Length; $i++) { if ($firstOut[$i] -ne $secondOut[$i]) { $same = $false; break } }
    if ($same) { for ($i = 0; $i -lt $firstAlso.Length; $i++) { if ($firstAlso[$i] -ne $secondAlso[$i]) { $same = $false; break } } }
  }
  if ($state -eq 'ok' -and (Count-McpGen) -eq 1 -and $same) { Ok 'unchanged MCP inputs do not start the generator, and the bytes stay' }
  else { Ko "MCP skip: state=$state calls=$(Count-McpGen) same=$same" }
  Remove-Item -LiteralPath ($mcpOut + '.coop-inputs') -Force
  $state = Update-CoopManagedMcpConfig -OutputPath $mcpOut -AlsoOutputPath $mcpAlso -ProjectCwd $mcpProj -Quiet
  $thirdOut = [System.IO.File]::ReadAllBytes($mcpOut)
  $thirdAlso = [System.IO.File]::ReadAllBytes($mcpAlso)
  $freshSame = ($firstOut.Length -eq $thirdOut.Length) -and ($firstAlso.Length -eq $thirdAlso.Length)
  if ($freshSame) {
    for ($i = 0; $i -lt $firstOut.Length; $i++) { if ($firstOut[$i] -ne $thirdOut[$i]) { $freshSame = $false; break } }
    if ($freshSame) { for ($i = 0; $i -lt $firstAlso.Length; $i++) { if ($firstAlso[$i] -ne $thirdAlso[$i]) { $freshSame = $false; break } } }
  }
  if ($state -eq 'ok' -and (Count-McpGen) -eq 2 -and $freshSame) { Ok 'a fresh generator run writes the same MCP bytes' }
  else { Ko "MCP fresh: state=$state calls=$(Count-McpGen) same=$freshSame" }
  & $realPy (Join-Path $root 'lib\mcp_config.py') --config (Join-Path $sandboxHome '.coop\config') --output $mcpFresh --project-cwd $mcpProj --project $projFile --also-output $mcpFreshAlso
  if ($LASTEXITCODE -ne 0) { Ko 'direct mcp_config.py failed' }
  else {
    $direct = [System.IO.File]::ReadAllBytes($mcpFresh)
    $directAlso = [System.IO.File]::ReadAllBytes($mcpFreshAlso)
    $match = ($direct.Length -eq $thirdOut.Length) -and ($directAlso.Length -eq $thirdAlso.Length)
    if ($match) {
      for ($i = 0; $i -lt $direct.Length; $i++) { if ($direct[$i] -ne $thirdOut[$i]) { $match = $false; break } }
      if ($match) { for ($i = 0; $i -lt $directAlso.Length; $i++) { if ($directAlso[$i] -ne $thirdAlso[$i]) { $match = $false; break } } }
    }
    if ($match) { Ok 'the kept MCP bytes match a direct run of mcp_config.py' }
    else { Ko "direct MCP bytes differ: out $($thirdOut.Length) vs $($direct.Length), also $($thirdAlso.Length) vs $($directAlso.Length)" }
  }
  Remove-Item -LiteralPath $mcpAlso -Force
  $before = Count-McpGen
  $state = Update-CoopManagedMcpConfig -OutputPath $mcpOut -AlsoOutputPath $mcpAlso -ProjectCwd $mcpProj -Quiet
  if ($state -eq 'ok' -and (Count-McpGen) -eq ($before + 1) -and (Test-Path -LiteralPath $mcpAlso)) { Ok 'a missing MCP copy runs the generator again' }
  else { Ko "missing also: state=$state calls=$(Count-McpGen) was=$before" }
  [System.IO.File]::WriteAllText($projFile, "profile:`n  client: `"Trimmed`"`n", $utf8)
  $before = Count-McpGen
  $beforeBytes = [System.IO.File]::ReadAllBytes($mcpOut)
  $state = Update-CoopManagedMcpConfig -OutputPath $mcpOut -AlsoOutputPath $mcpAlso -ProjectCwd $mcpProj -Quiet
  $afterBytes = [System.IO.File]::ReadAllBytes($mcpOut)
  $changed = ($beforeBytes.Length -ne $afterBytes.Length)
  if (-not $changed) {
    for ($i = 0; $i -lt $beforeBytes.Length; $i++) { if ($beforeBytes[$i] -ne $afterBytes[$i]) { $changed = $true; break } }
  }
  if ($state -eq 'ok' -and (Count-McpGen) -eq ($before + 1) -and $changed) { Ok 'a changed project file runs the MCP generator again' }
  else { Ko "changed project: state=$state calls=$(Count-McpGen) was=$before changed=$changed" }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
