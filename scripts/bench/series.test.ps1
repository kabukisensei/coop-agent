# Run in a child scope from -SmokeRegions. Synthetic data only.
$script:Rows = New-Object System.Collections.Generic.List[object]
$script:Phases = New-Object System.Collections.Generic.List[object]
$script:RegionSamples = New-Object System.Collections.Generic.List[object]
foreach ($bad in @(
  @{ ExitCode = 1; WallMs = 5000 },
  @{ ExitCode = 0; TimedOut = $true; WallMs = 5000 },
  @{ ExitCode = 0; WallMs = $null },
  @{ ExitCode = 0; WallMs = [double]::NaN },
  @{ ExitCode = $null; WallMs = 1 }
)) {
  $rejected = $false
  try { Invoke-Series -Name invalid -RunOnce { $bad } } catch { $rejected = $_.Exception.Message -like 'invalid warmup invalid:*' }
  if (-not $rejected) { throw 'invalid warmup not rejected' }
}
$counter = @{ Calls = 0 }
$rejected = $false
try {
  Invoke-Series -Name partial -RunOnce {
    $counter.Calls++
    @{ ExitCode = [int]($counter.Calls -eq 6); WallMs = 10; Phases = @{ Test = 1 } }
  }
} catch { $rejected = $_.Exception.Message -like 'partial run-5 invalid:*' }
if (-not $rejected -or $script:Rows.Count -or $script:Phases.Count) { throw 'partial series published' }
$row = Invoke-Series -Name valid -ValueKey ReadyMs -RunOnce {
  @{ ExitCode = 0; WallMs = 999; ReadyMs = 11; Phases = @{ Test = 1 }; Regions = @{ Test = 2 } }
}
if ($row.Stat.Median -ne 11 -or $row.Stat.N -ne 5 -or $script:Phases.Count -ne 5 -or $script:RegionSamples.Count -ne 5) {
  throw 'wrong readiness clock or warmup included'
}

# Exercise real child process environment construction with a poisoned synthetic
# parent. Resolve paths through the product's helpers; never launch Coop or log in.
$parentFixture = New-BenchHome 'synthetic-parent'
$childFixture = New-BenchHome 'synthetic-child'
$script:FakePrefix = Join-Path $script:Tools 'synthetic-npm'
$sentinel = Join-Path $parentFixture '.coop\sentinel'
[IO.File]::WriteAllText($sentinel, 'unchanged')
$checkScript = Join-Path $script:Tools 'check-profile.ps1'
Write-Utf8Bom $checkScript @'
$ErrorActionPreference = 'Stop'
$expected = $args[0]
$common = $args[1]
$prefix = $args[2]
foreach ($k in @('COOP_NO_ISOLATE','COOP_MCP_CONFIG','COOP_PRIME_MODEL_LOGIN','COOP_FABRIC_MCP_TOKEN',
    'COOP_BACKUP_DIR','COOP_DRAFTS_DIR','COOP_BOOT_STATUS','AZURE_CLIENT_SECRET','GH_TOKEN','NODE_OPTIONS')) {
  if ($null -ne [Environment]::GetEnvironmentVariable($k)) { throw "unexpected inherited $k" }
}
if ($env:COOP_SKIP_AZ -ne '1' -or $env:COOP_NO_MODEL_LOGIN -ne '1') { throw 'login not suppressed' }
if ($env:HOME -ne $expected -or $env:USERPROFILE -ne $expected -or $env:COOP_DIR -ne $expected -or
    $env:AZURE_CONFIG_DIR -ne (Join-Path $expected '.azure') -or
    $env:COOP_MACHINE_DIR -ne (Join-Path $expected 'machine') -or
    $env:COOP_PROJECT_YML -ne (Join-Path $expected 'work\.coop\project.yml') -or
    $env:PI_CODING_AGENT_DIR -ne (Join-Path $expected '.coop\agent') -or
    $env:COOP_AGENT_DIR -ne $env:PI_CODING_AGENT_DIR -or
    (Get-Location).Path -ne (Join-Path $expected 'work') -or
    [IO.Path]::GetTempPath().TrimEnd('\','/') -ne (Join-Path $expected 'temp')) { throw 'wrong sandbox' }
if ($prefix -eq 'absent') {
  if (@(Get-ChildItem Env: | Where-Object Name -eq 'npm_config_prefix').Count) { throw 'npm prefix leaked' }
} elseif ($env:npm_config_prefix -ne $prefix) { throw 'incorrect stub prefix' }
. $common
if ((Get-CoopProfileDir) -ne (Join-Path $expected '.coop') -or
    (Get-CoopEffectiveAgentDir) -ne $env:PI_CODING_AGENT_DIR -or
    (Find-CoopProjectYml) -ne $env:COOP_PROJECT_YML -or
    (Get-CoopCleanupDays) -ne 0) { throw 'unsafe resolved profile or contract' }
Write-Output 'isolated'
'@
$prior = @{}
try {
  foreach ($k in @('COOP_DIR','COOP_AGENT_DIR','PI_CODING_AGENT_DIR','COOP_MACHINE_DIR','COOP_PROJECT_YML',
      'AZURE_CONFIG_DIR','COOP_NO_ISOLATE','COOP_MCP_CONFIG','COOP_PRIME_MODEL_LOGIN','COOP_FABRIC_MCP_TOKEN',
      'COOP_BACKUP_DIR','COOP_DRAFTS_DIR','COOP_BOOT_STATUS','AZURE_CLIENT_SECRET','GH_TOKEN','NODE_OPTIONS',
      'COOP_SKIP_AZ','COOP_NO_MODEL_LOGIN','npm_config_prefix')) {
    $prior[$k] = [Environment]::GetEnvironmentVariable($k)
    [Environment]::SetEnvironmentVariable($k, $sentinel)
  }
  foreach ($mode in @('prefix','no-prefix','utility')) {
    $map = $null
    $targetHome = $childFixture
    $expectedPrefix = 'absent'
    if ($mode -eq 'utility') { $targetHome = $script:UtilityHome }
    elseif ($mode -eq 'prefix') { $map = Get-HomeEnv $childFixture; $expectedPrefix = $script:FakePrefix }
    else { $map = Get-HomeEnv $childFixture -NoPrefix }
    $child = Invoke-Captured -FileName (Get-Process -Id $PID).Path -EnvSet $map -TimeoutSec 30 -ArgumentList @(
      '-NoProfile','-File',$checkScript,$targetHome,(Join-Path $script:Root 'lib\common.ps1'),$expectedPrefix)
    if ($child.ExitCode -ne 0 -or $child.TimedOut -or $child.Stdout.Trim() -ne 'isolated') {
      throw "profile isolation failed: $mode ($($child.Stderr))"
    }
  }
  # Smoke the real control under the same deliberately poisoned parent. The
  # Windows-specific known folders are tested only on a Windows host.
  $exe = (Get-Process -Id $PID).Path
  Invoke-HostControl $exe 'smoke' baseline
  Invoke-HostControl $exe 'smoke' modules
  if ($env:OS -eq 'Windows_NT') { Invoke-HostControl $exe 'smoke' runtime }
  if ([IO.File]::ReadAllText($sentinel) -ne 'unchanged') { throw 'parent changed' }
} finally {
  foreach ($k in $prior.Keys) { [Environment]::SetEnvironmentVariable($k, $prior[$k]) }
}
