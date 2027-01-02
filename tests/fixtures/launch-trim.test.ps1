#!/usr/bin/env pwsh
# Launch work that repeats every start is skipped when it cannot change the
# result. This fixture covers the Fabric token helper when `az` is not on PATH
# Sandboxed HOME, never the real profile.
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
  $null = New-PyStub $bin 'pi' "import sys`nif len(sys.argv) > 1 and sys.argv[1] == '--version':`n    print('1.10.0')`nsys.exit(0)`n"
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
  if (Get-Command az -ErrorAction SilentlyContinue) { Ko "az is still resolvable for the no-az launches: $((Get-Command az).Source)" }
  else { Ok 'az is not resolvable for the no-az launches' }

  # common.ps1, on every dot-source, appends these directories when they
  # exist. A child launch then sees az even after PATH was stripped, so the
  # no-az launch assertions run only when none of them are present.
  $azInstallDirs = New-Object System.Collections.Generic.List[string]
  foreach ($d in @(
      $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'Microsoft SDKs\Azure\CLI2\wbin' }),
      $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Microsoft SDKs\Azure\CLI2\wbin' }),
      $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\Microsoft\Azure CLI\wbin' })
    )) {
    if ($d -and (Test-Path -LiteralPath $d)) { $azInstallDirs.Add($d) }
  }

  function Clear-Spawn { if (Test-Path -LiteralPath $env:COOP_TEST_SPAWN_LOG) { Remove-Item -LiteralPath $env:COOP_TEST_SPAWN_LOG -Force } }
  $coop = Join-Path $root 'bin\coop.ps1'

  if ($azInstallDirs.Count -gt 0) {
    Write-Host ("  SKIP no-az launch assertions (global and silent): Azure CLI directory present: " + ($azInstallDirs -join ', '))
  } else {
    Clear-Spawn
    $r = Invoke-Redirected $coop $globalProj
    $all = $r.Out + $r.Err
    $log = Read-SpawnLog
    $noRunner = (-not $log.Contains('fabric_token_runner.mjs')) -and (-not $log.Contains('launch-token'))
    if ($r.Rc -eq 0 -and $noRunner -and $all.Contains('Azure CLI is not installed or not on PATH')) { Ok 'launch with a Warehouse entry and no az: the warning, and no token helper' }
    else { Ko "global launch: rc=$($r.Rc) runner-skipped=$noRunner" ($all + "`n---spawn---`n" + $log) }

    Clear-Spawn
    $r = Invoke-Redirected $coop $silentProj
    $all = $r.Out + $r.Err
    $log = Read-SpawnLog
    $noRunner = (-not $log.Contains('fabric_token_runner.mjs')) -and (-not $log.Contains('launch-token'))
    if ($r.Rc -eq 0 -and $noRunner -and -not $all.Contains('Azure CLI is not installed or not on PATH') -and -not $all.Contains('managed configuration is invalid')) { Ok 'launch with the Warehouse entry off and no az: silent, and no token helper' }
    else { Ko "silent launch: rc=$($r.Rc) runner-skipped=$noRunner" ($all + "`n---spawn---`n" + $log) }
  }

  $env:PATH = "$azBin$sep$bin$sep$pathWithoutAz"
  Clear-Spawn
  $r = Invoke-Redirected $coop $globalProj
  $log = Read-SpawnLog
  if ($r.Rc -eq 0 -and $log.Contains('fabric_token_runner.mjs')) { Ok 'when az is on PATH the token helper still runs' }
  else { Ko "az present: rc=$($r.Rc)" ($r.Out + $r.Err + "`n---spawn---`n" + $log) }

} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
