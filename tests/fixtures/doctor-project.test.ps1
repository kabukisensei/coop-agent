#!/usr/bin/env pwsh
# scripts/doctor.ps1 --json
# Project-contract rows. A valid minimal contract (Fabric disabled) is clean; the
# legacy project findings (legacy_project_standard_override,
# missing_project_standard, legacy_pi_instruction, project_skill_collision) are
# all reported and doctor stays read-only; an empty organization/default_branch
# and missing repositories warn; discovery mode needs no repository; Fabric
# enabled without fabric.tenant_id warns; Tabular Editor enabled without
# executable_path warns. Sandboxed HOME/USERPROFILE/COOP_DIR/agent dir, never
# ~/.coop; COOP_SKIP_AZ=1 keeps az out, and a fresh fetch stamp in the sandbox
# agent dir keeps doctor from fetching this checkout (the bash suite ran a copy
# of the tree for the same reason). No waits, no network.
# Assertions stay ASCII: Windows PowerShell 5.1 re-encodes child output.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-doctor-project-' + [guid]::NewGuid().ToString('N'))

$sandboxHome = Join-Path $t 'home'
$agent = Join-Path $t 'agent'
$doctor = Join-Path $root 'scripts\doctor.ps1'

$saved = Save-Env @('HOME','USERPROFILE','COOP_DIR','COOP_AGENT_DIR','PI_CODING_AGENT_DIR','COOP_NO_ISOLATE','COOP_SKIP_AZ','NO_COLOR',
           'COOP_STANDARDS_ROOT','COOP_STANDARDS_STATE','COOP_STANDARDS_SNAPSHOT_ROOT','PSModuleAnalysisCachePath','COOP_MACHINE_DIR','COOP_PROJECT_YML')
$savedLocation = Get-Location
try {
  New-Item -ItemType Directory -Force -Path $sandboxHome, (Join-Path $t 'coop\.coop'), $agent | Out-Null
  # Doctor refreshes the coop-agent checkout at most once a day; a fresh stamp
  # in the sandbox agent dir keeps this fixture offline and this checkout untouched.
  [System.IO.File]::WriteAllText((Join-Path $agent '.coop-fetch-stamp'), '')

  $env:HOME = $sandboxHome
  $env:USERPROFILE = $sandboxHome
  $env:COOP_DIR = Join-Path $t 'coop'
  $env:COOP_AGENT_DIR = $agent
  $env:COOP_SKIP_AZ = '1'
  $env:NO_COLOR = '1'
  # F2: the machine folder is a sandbox (never %ProgramData% or /etc/coop); the Folders
  # rows below read it, and no contract from a launch leaks into the repository row.
  $env:COOP_MACHINE_DIR = Join-Path $t 'machine'
  New-Item -ItemType Directory -Force -Path $env:COOP_MACHINE_DIR | Out-Null
  Remove-Item -LiteralPath 'Env:\COOP_PROJECT_YML' -ErrorAction SilentlyContinue
  # Windows PowerShell 5.1 writes its module analysis cache under LOCALAPPDATA and,
  # when that is unset (a sandboxed profile on the VM), into the CURRENT folder,
  # which the read-only digest below would count as Doctor mutating the project.
  $env:PSModuleAnalysisCachePath = Join-Path $t 'ModuleAnalysisCache'
  foreach ($n in @('PI_CODING_AGENT_DIR','COOP_NO_ISOLATE','COOP_STANDARDS_ROOT','COOP_STANDARDS_STATE','COOP_STANDARDS_SNAPSHOT_ROOT')) {
    Remove-Item -LiteralPath "Env:\$n" -ErrorAction SilentlyContinue
  }

  function Write-Contract([string]$Dir, [string[]]$Lines) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Dir '.coop') | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $Dir '.coop\project.yml'), (($Lines -join "`n") + "`n"), $utf8)
  }
  # doctor.ps1 --json rows for the project at $Dir (its cwd).
  function Get-ProjectDoctorRows([string]$Dir) {
    Set-Location -LiteralPath $Dir
    try { return (Get-DoctorRows) } finally { Set-Location -LiteralPath $savedLocation }
  }
  function Get-ProjectRows($Rows) { @($Rows | Where-Object { [string]$_.section -eq 'Project contract' }) }
  function Test-RowContains($Rows, [string]$Needle) { (@($Rows | Where-Object { ([string]$_.name).Contains($Needle) })).Count -gt 0 }
  function Get-TreeDigest([string]$Dir) {
    (@(Get-ChildItem -LiteralPath $Dir -Recurse -File -Force | Sort-Object FullName | ForEach-Object {
      "$($_.FullName) $((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash)"
    }) -join "`n")
  }
  $off = @('tools:', '  fabric_cli:', '    enabled: false', '  fabric_cicd:', '    enabled: false', '  tabular_editor_cli:', '    enabled: false')

  # --- valid minimal contract (Fabric disabled) passes validation ---------------
  $good = Join-Path $t 'good'
  Write-Contract $good (@('profile:', '  organization: Cooptimize', '  default_branch: main', 'repositories:', '  good:',
    "    local_path: $(($good -replace '\\', '/'))", '    default_branch: main') + $off)
  $allRows = Get-ProjectDoctorRows $good
  $proj = Get-ProjectRows $allRows
  $found = @($proj | Where-Object { ([string]$_.name).Contains('project.yml found') -and $_.status -eq 'ok' })
  $warns = @($proj | Where-Object { $_.status -eq 'warn' })
  if ($proj.Count -ge 1 -and $found.Count -ge 1 -and $warns.Count -eq 0) { Ok 'Project contract section present and clean' }
  else { Ko 'Project contract validation failed' (Show-Rows $proj) }

  # --- F2: the Folders section names the three places and this client's folders --
  function Get-FolderRows($Rows) { @($Rows | Where-Object { [string]$_.section -eq 'Folders' }) }
  function Test-FolderRow($Rows, [string]$Prefix, [string]$Status = 'ok') {
    (@($Rows | Where-Object { ([string]$_.name).StartsWith($Prefix) -and $_.status -eq $Status })).Count -eq 1
  }
  $folders = Get-FolderRows $allRows
  $profileDir = Join-Path $env:COOP_DIR '.coop'
  if (Test-FolderRow $folders "this machine: $($env:COOP_MACHINE_DIR): the program, the standards, your name and preferences") { Ok 'Folders: this machine row names the machine folder and what it holds' } else { Ko 'Folders: this machine row' (Show-Rows $folders) }
  if (Test-FolderRow $folders "this client: ${profileDir}: sessions, memory, backups, drafts") { Ok 'Folders: this client row names the profile folder and what it holds' } else { Ko 'Folders: this client row' (Show-Rows $folders) }
  if (Test-FolderRow $folders "the repository: $(Join-Path $good '.coop'): the team's project file, client skills and prompts") { Ok 'Folders: the repository row names the project file folder' } else { Ko 'Folders: the repository row' (Show-Rows $folders) }
  if (Test-FolderRow $folders "standards (this client): $(Join-Path $profileDir 'standards')") { Ok 'Folders: the standards row names the path and the tier (this client without a machine folder)' } else { Ko 'Folders: standards row' (Show-Rows $folders) }
  if (Test-FolderRow $folders "backups (this client): $(Join-Path (Join-Path $profileDir 'backups') 'good')") { Ok 'Folders: backups go under <profile dir>\backups\<repository>' } else { Ko 'Folders: backups row' (Show-Rows $folders) }
  if (Test-FolderRow $folders "drafts (this client): $(Join-Path (Join-Path $profileDir 'drafts') 'good')") { Ok 'Folders: drafts go under <profile dir>\drafts\<repository>' } else { Ko 'Folders: drafts row' (Show-Rows $folders) }
  $stdRows = @($allRows | Where-Object { [string]$_.section -eq 'Standards' })
  if (Test-FolderRow $stdRows "standards folder (this client): $(Join-Path $profileDir 'standards')") { Ok 'Standards: the first row names the folder and the tier' } else { Ko 'Standards: folder row' (Show-Rows $stdRows) }
  # A writable machine folder moves the standards to this machine.
  New-Item -ItemType Directory -Force -Path (Join-Path $env:COOP_MACHINE_DIR 'standards') | Out-Null
  $folders = Get-FolderRows (Get-ProjectDoctorRows $good)
  if (Test-FolderRow $folders "standards (this machine): $(Join-Path $env:COOP_MACHINE_DIR 'standards')") { Ok 'Folders: a writable <machine dir>\standards is the machine tier' } else { Ko 'Folders: machine tier' (Show-Rows $folders) }
  Remove-Item -LiteralPath (Join-Path $env:COOP_MACHINE_DIR 'standards') -Recurse -Force
  # The client is named from the project file; a folder with no project file warns.
  $named = Join-Path $t 'named'
  Write-Contract $named (@('profile:', '  organization: Cooptimize', '  client: Contoso', '  default_branch: main', 'estate:', '  mode: discovery', 'repositories: {}') + $off)
  $folders = Get-FolderRows (Get-ProjectDoctorRows $named)
  if (Test-FolderRow $folders "this client (Contoso): ${profileDir}: sessions, memory, backups, drafts") { Ok 'Folders: the client row carries profile.client' } else { Ko 'Folders: client name' (Show-Rows $folders) }
  $none = Join-Path $t 'none'
  New-Item -ItemType Directory -Force -Path $none | Out-Null
  $noneRows = Get-ProjectDoctorRows $none
  $folders = Get-FolderRows $noneRows
  $repoRow = @($folders | Where-Object { ([string]$_.name).StartsWith("the repository: $(Join-Path $none '.coop'): no project file yet") })
  if ($repoRow.Count -eq 1 -and $repoRow[0].status -eq 'warn' -and ([string]$repoRow[0].hint) -eq '/setup-project creates one') { Ok 'Folders: a folder without a project file warns and points at /setup-project' } else { Ko 'Folders: no project file row' (Show-Rows $folders) }

  # --- legacy project health is visible and Doctor remains read-only ------------
  $legacy = Join-Path $t 'legacy'
  Write-Contract $legacy (@('profile:', '  organization: Cooptimize', '  default_branch: main', 'estate:', '  mode: discovery',
    'repositories: {}', 'standards:', '  sql: docs/standards/sql-standards.md') + $off)
  New-Item -ItemType Directory -Force -Path (Join-Path $legacy '.pi\skills\daily-logger') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $legacy '.pi\AGENTS.md'), "Read docs/standards/sql-standards.md`n", $utf8)
  [System.IO.File]::WriteAllText((Join-Path $legacy '.pi\skills\daily-logger\SKILL.md'), "---`nname: daily-logger`n---`n", $utf8)
  $before = Get-TreeDigest $legacy
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $legacy)
  $missing = @()
  foreach ($code in @('legacy_project_standard_override', 'missing_project_standard', 'legacy_pi_instruction', 'project_skill_collision')) {
    if (-not (Test-RowContains $proj "${code}:")) { $missing += $code }
  }
  if ($missing.Count -eq 0) { Ok 'Doctor reports every legacy project finding class' }
  else { Ko "Doctor omitted a legacy project finding: $($missing -join ', ')" (Show-Rows $proj) }
  $after = Get-TreeDigest $legacy
  if ($before -eq $after) { Ok 'Doctor legacy diagnostics are read-only' } else { Ko 'Doctor mutated legacy project files' }

  # --- missing organization / branch / repo -------------------------------------
  $bad = Join-Path $t 'bad'
  Write-Contract $bad @('profile:', '  organization: ""', 'tools:', '  fabric_cli:', '    enabled: false', '  tabular_editor_cli:', '    enabled: false')
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $bad)
  if (Test-RowContains $proj 'organization is empty') { Ok 'flags empty organization' } else { Ko 'did not flag empty organization' (Show-Rows $proj) }
  if (Test-RowContains $proj 'default_branch is empty') { Ok 'flags empty default_branch' } else { Ko 'did not flag empty default_branch' (Show-Rows $proj) }
  if (Test-RowContains $proj 'no repositories configured') { Ok 'flags missing repositories' } else { Ko 'did not flag missing repositories' (Show-Rows $proj) }

  # --- explicit discovery mode needs no local repository -----------------------
  $discovery = Join-Path $t 'discovery'
  Write-Contract $discovery (@('profile:', '  organization: Cooptimize', '  default_branch: main', 'estate:', '  mode: discovery', 'repositories: {}') + $off)
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $discovery)
  if (Test-RowContains $proj 'no repositories configured') { Ko 'warned about repositories in discovery mode' (Show-Rows $proj) }
  else { Ok 'accepts repository-free discovery mode' }

  # --- Fabric enabled but tenant missing ----------------------------------------
  $fabric = Join-Path $t 'fabric'
  Write-Contract $fabric @('profile:', '  organization: Cooptimize', '  default_branch: main', 'repositories:', '  fab:',
    "    local_path: $(($fabric -replace '\\', '/'))", '    default_branch: main', 'tools:', '  fabric_cli:', '    enabled: true',
    '  tabular_editor_cli:', '    enabled: false')
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $fabric)
  if (Test-RowContains $proj 'tenant_id is empty') { Ok 'flags missing fabric tenant_id when Fabric enabled' } else { Ko 'did not flag missing tenant_id' (Show-Rows $proj) }

  # --- Tabular Editor enabled but path missing ----------------------------------
  $te = Join-Path $t 'te'
  Write-Contract $te @('profile:', '  organization: Cooptimize', '  default_branch: main', 'repositories:', '  t:',
    "    local_path: $(($te -replace '\\', '/'))", '    default_branch: main', 'tools:', '  tabular_editor_cli:', '    enabled: true')
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $te)
  if (Test-RowContains $proj 'executable_path not set') { Ok 'flags missing TE path when Tabular Editor enabled' } else { Ko 'did not flag missing TE path' (Show-Rows $proj) }

  # --- sql_targets (SQ1): rows per entry, production never default ---------------
  $targets = Join-Path $t 'targets'
  Write-Contract $targets (@('profile:', '  organization: Cooptimize', '  default_branch: main', 'estate:', '  mode: discovery') + $off + @(
    'sql_targets:', '  default_environment: prod', '  dev:', '    kind: azure_sql', '    server: contoso-dev.database.windows.net', '    database: ContosoDW',
    '  prod:', '    kind: azure_sql', '    server: contoso.datawarehouse.fabric.microsoft.com', '    database: ContosoDW'))
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $targets)
  $names = @($proj | ForEach-Object { [string]$_.name })
  if ((@($names | Where-Object { $_.Contains('never be prod') })).Count -gt 0 -and
      (@($names | Where-Object { $_.Contains('sql_targets.prod: server') -and $_.Contains('host pattern') })).Count -gt 0 -and
      (@($names | Where-Object { $_.StartsWith('sql_targets.dev:') -and $_.Contains('contoso-dev.database.windows.net') })).Count -gt 0 -and
      (@($proj | Where-Object { [string]$_.status -eq 'bad' })).Count -eq 0) {
    Ok 'sql_targets: doctor names a prod default and a host that does not match its kind'
  } else { Ko 'sql_targets doctor rows missing' (Show-Rows $proj) }
  if (Test-RowContains $proj 'sql_targets not configured') { Ko 'configured sql_targets reported as absent' (Show-Rows $proj) } else { Ok 'sql_targets rows replace the not-configured row' }
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $good)
  if (Test-RowContains $proj 'sql_targets not configured') { Ok 'a contract without sql_targets gets one informational row' } else { Ko 'missing sql_targets row' (Show-Rows $proj) }

  # --- platform_equivalents (Azure to Fabric): usable pairs named, a malformed entry warns, doctor still passes ---
  if (Test-RowContains $proj 'platform_equivalents') { Ko 'a contract without platform_equivalents got a row for it' (Show-Rows $proj 'platform_equivalents') } else { Ok 'platform_equivalents: no row without the key' }
  $equiv = Join-Path $t 'equivalents'
  Write-Contract $equiv (@('profile:', '  organization: Cooptimize', '  default_branch: main', 'estate:', '  mode: discovery') + $off + @(
    'sql_targets:', '  default_environment: dev', '  dev:', '    kind: azure_sql', '    server: contoso-dev.database.windows.net', '    database: contoso_dw',
    '  prod:', '    kind: azure_sql', '    server: contoso-prod.database.windows.net', '    database: contoso_dw',
    'schema_compare:', '  exclude_schemas: []',
    'platform_equivalents:',
    '  - name: warehouse', '    azure:', '      target: dev', '    fabric:', '      workspace: Contoso Dev', '      item: Contoso_DW', '      kind: warehouse',
    '  - name: reporting', '    azure:', '      target: dev@nowhere', '    fabric:', '      workspace: Contoso Dev', '      item: Contoso_RPT', '      kind: warehouse',
    '  - name: lake', '    azure:', '      target: dev', '    fabric:', '      workspace: Contoso Dev', '      item: Contoso_LH', '      kind: eventhouse'))
  $proj = Get-ProjectRows (Get-ProjectDoctorRows $equiv)
  $pairs = @($proj | Where-Object { [string]$_.name -eq 'platform_equivalents: 1 Azure to Fabric pair (warehouse)' -and [string]$_.status -eq 'ok' })
  $ignored = @($proj | Where-Object { ([string]$_.name).StartsWith('platform_equivalents entry ') -and ([string]$_.name).EndsWith('the entry is ignored') -and [string]$_.status -eq 'warn' })
  if ($pairs.Count -eq 1 -and $ignored.Count -eq 2 -and
      (Test-RowContains $ignored 'entry 2 (reporting): azure.target dev@nowhere is not an entry under sql_targets') -and
      (Test-RowContains $ignored 'entry 3 (lake): fabric.kind "eventhouse" is not one of warehouse, lakehouse, sql_database') -and
      (@($ignored | Where-Object { ([string]$_.hint).Contains('coop starts and works without it') })).Count -eq 2) {
    Ok 'platform_equivalents: doctor names the usable pair and warns once per entry it left out'
  } else { Ko 'platform_equivalents doctor rows missing' (Show-Rows $proj 'platform_equivalents') }
  if ((@($proj | Where-Object { [string]$_.status -eq 'bad' -or [string]$_.status -eq 'fail' })).Count -eq 0 -and
      (@($proj | Where-Object { ([string]$_.name).StartsWith('sql_targets.dev (default):') -and [string]$_.status -eq 'ok' })).Count -eq 1) {
    Ok 'platform_equivalents: a malformed entry is a warning only, and the sql_targets rows are as they were'
  } else { Ko 'platform_equivalents changed another Project contract row' (Show-Rows $proj) }

  # --- Azure SQL-only client: a missing Fabric CLI is optional, never red --------
  # (master plan section 8 item 7). The row reads client.platform from the sandbox
  # profile's config; fab is hidden from PATH so the "missing" branch runs whether
  # or not the machine has it.
  $configFile = Join-Path $env:COOP_DIR '.coop\config'
  $savedPath = $env:PATH
  try {
    $noFab = @()
    foreach ($d in ($env:PATH -split [System.IO.Path]::PathSeparator)) {
      if (-not $d) { continue }
      if ((Test-Path -LiteralPath (Join-Path $d 'fab')) -or (Test-Path -LiteralPath (Join-Path $d 'fab.exe')) -or (Test-Path -LiteralPath (Join-Path $d 'fab.cmd'))) { continue }
      $noFab += $d
    }
    $env:PATH = ($noFab -join [System.IO.Path]::PathSeparator)
    [System.IO.File]::WriteAllText($configFile, '{"schema_version":1,"client":{"platform":"azure_sql"},"integrations":{"fabric":false,"fabric_sql_endpoint":false}}', $utf8)
    $fabRows = @((Get-ProjectDoctorRows $good) | Where-Object { [string]$_.section -eq 'Microsoft Fabric CLI' })
    if ($fabRows.Count -eq 0) { Ko 'Fabric CLI section missing' }
    elseif (@($fabRows | Where-Object { [string]$_.status -eq 'bad' }).Count -gt 0) { Ko 'Azure SQL client still gets a red Fabric CLI row' (Show-Rows $fabRows) }
    elseif (-not (Test-RowContains $fabRows 'Azure SQL client')) { Ko 'optional-fab row missing' (Show-Rows $fabRows) }
    else { Ok 'Azure SQL client: missing fab is reported as optional, not red' }
    [System.IO.File]::WriteAllText($configFile, '{"schema_version":1,"client":{"platform":"fabric"},"integrations":{}}', $utf8)
    $fabRows = @((Get-ProjectDoctorRows $good) | Where-Object { [string]$_.section -eq 'Microsoft Fabric CLI' })
    if (Test-RowContains $fabRows 'fab missing') { Ok 'Fabric client: missing fab stays red' } else { Ko 'Fabric client lost the red fab row' (Show-Rows $fabRows) }
  } finally {
    $env:PATH = $savedPath
    Remove-Item -LiteralPath $configFile -Force -ErrorAction SilentlyContinue
  }
} catch {
  Ko "fixture error: $($_.Exception.Message)" ($_.ScriptStackTrace)
} finally {
  Set-Location -LiteralPath $savedLocation
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}

if ($fail -ne 0) { Write-Host "  $G_CROSS doctor.ps1 project contract (PowerShell) tests FAILED"; exit 1 }
Write-Host '  doctor.ps1 project contract (PowerShell) tests passed'
exit 0
