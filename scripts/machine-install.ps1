#!/usr/bin/env pwsh
#
# scripts/machine-install.ps1 - the coop window installer's per-machine step
# (master plan F3; Aaron 2026-10-20: one install per machine, shared by every
# Windows account, updating itself). desktop/installer/resources/installer.nsh
# runs it elevated from customInstall with the install dir (<app>, normally
# %ProgramFiles%\coop) and from customUnInstall with -Remove. It
#   1. writes the machine shim <app>\bin\coop.cmd: a developer clone linked at
#      %LOCALAPPDATA%\coop\bin\coop.cmd wins for that account (a link into an
#      older per-account window package does not), else the package's own
#      resources\coop\bin\coop.cmd runs;
#   2. puts <app>\bin on the MACHINE PATH (HKLM), so `coop` works in every
#      account's new terminal;
#   3. writes resources\runtime\machine-install.json beside coop-runtime.json,
#      the marker lib/common.ps1's Test-CoopMachineInstall reads;
#   4. creates %ProgramData%\coop\updates and \logs for the update task
#      (administrators and SYSTEM only: the update task runs the installer it
#      downloads there), and %ProgramData%\coop\standards writable by every
#      account (F2: the standards live once on this machine);
#   4b. removes every account's older per-account window package
#      (%LOCALAPPDATA%\Programs\coop): its folder (never its own uninstaller,
#      which sits in a folder that account can change; nothing is followed
#      through a link), then the "coop" shortcuts and the `coop` link that
#      pointed into it, so no account keeps
#      an old icon, plus an account's own "coop" to this install's exe (the
#      all-users one already starts it), the early window's "Electron"
#      icon and its updater cache (%LOCALAPPDATA%\coop-window-updater);
#      ~\.coop is never touched;
#   4c. installs the package's ODBC Driver 18 for SQL Server (with its VC++
#      runtime) when no Driver 18+ is registered on the machine: the one
#      machine prerequisite, done here, already elevated, so no account's first
#      launch asks for an administrator (the dev VM, 2026-10-20: a standard
#      user's first launch hung on that prompt);
#   5. registers the scheduled task "coop update" (SYSTEM, highest; daily at
#      03:00 repeating every hour for a day, and two minutes after any user's
#      logon; starts when missed, only with a network, 30 minutes at most, one
#      instance) that runs scripts\auto-update.ps1 from the installed snapshot.
# -Remove undoes 1, 2, 3 and 5; the state and the log under %ProgramData%\coop
# stay, the downloaded installers go.
# Standalone on purpose (no lib/common.ps1): it runs while the package is half
# written or half gone. Windows PowerShell 5.1 syntax only (the installer runs
# the built-in powershell.exe). Exit 0 on success, 2 when not elevated, 1 when a
# step failed (each step is tried; the installer shows the log). The tests
# dot-source this file for its functions: nothing runs then.
param(
  [string]$InstallDir = '',
  [switch]$Remove,
  [string]$TaskName = 'coop update',
  # %ProgramData%\coop (COOP_MACHINE_DIR, as lib/common.ps1 reads it, for the tests).
  [string]$MachineDir = ''
)

$script:MachineInstallRc = 0
# Every line also goes to <machine dir>\logs\machine-install.log (the installer
# keeps no log of its own), so a VM check can read what each step did.
$script:MachineInstallLog = ''
function Write-MachineInstallLine([string]$Mark, [string]$Text) {
  Write-Host "  $Mark $Text"
  if ($script:MachineInstallLog) {
    try { [System.IO.File]::AppendAllText($script:MachineInstallLog, ("{0:yyyy-MM-ddTHH:mm:ssZ} {1} {2}`r`n" -f [DateTime]::UtcNow, $Mark, $Text), (New-Object System.Text.UTF8Encoding $false)) } catch { }
  }
}
function Coop-MachineOk([string]$m) { Write-MachineInstallLine '+' $m }
function Coop-MachineInfo([string]$m) { Write-MachineInstallLine '-' $m }
function Coop-MachineFail([string]$m) { Write-MachineInstallLine 'x' $m; $script:MachineInstallRc = 1 }

# --- pure parts (tested on every OS) ------------------------------------------
# The shim every account's `coop` resolves to. cmd.exe reads it in the OEM code
# page, so it carries only the install dir (an ASCII path under Program Files)
# and %LOCALAPPDATA%, expanded per account at run time: a developer clone this
# account linked with `coop install` wins, else the package's own coop runs.
function Get-CoopMachineShimBody([string]$InstallDir) {
  # String concatenation, not Join-Path: the pure parts render Windows paths on any OS (the tests).
  $target = $InstallDir.TrimEnd('\') + '\resources\coop\bin\coop.cmd'
  return (@(
    '@echo off',
    'rem coop.cmd - the coop command for every account on this machine (coop-agent scripts\machine-install.ps1).',
    'rem A developer clone this account linked (coop install) wins; else the installed coop runs.',
    'if not exist "%LOCALAPPDATA%\coop\bin\coop.cmd" goto machine',
    'rem A link into an older per-account window package is not a clone: the machine install wins.',
    'rem (\\" at the end: findstr reads \" as a quote, so the backslash is doubled to reach it.)',
    'rem findstr runs by its full path: cmd looks in the current folder before PATH.',
    '"%SystemRoot%\System32\findstr.exe" /I /C:"\Programs\coop\\" "%LOCALAPPDATA%\coop\bin\coop.cmd" >nul 2>nul',
    'if not errorlevel 1 goto machine',
    'rem No match left ERRORLEVEL 1; clear it so a link that sets none passes 0 through.',
    'ver >nul',
    'call "%LOCALAPPDATA%\coop\bin\coop.cmd" %*',
    'exit /b %ERRORLEVEL%',
    ':machine',
    ('call "' + $target + '" %*'),
    'exit /b %ERRORLEVEL%'
  ) -join "`r`n") + "`r`n"
}
# A PATH value split into its entries (blank ones dropped).
function Get-CoopPathEntries([string]$PathValue) {
  return @(($PathValue -split ';') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
function Test-CoopPathHasEntry([string]$PathValue, [string]$Entry) {
  $needle = $Entry.Trim().TrimEnd('\')
  foreach ($e in (Get-CoopPathEntries $PathValue)) { if ($e.TrimEnd('\') -ieq $needle) { return $true } }
  return $false
}
# The PATH value with $Entry appended once (unchanged when already there).
function Add-CoopPathEntry([string]$PathValue, [string]$Entry) {
  if (Test-CoopPathHasEntry $PathValue $Entry) { return $PathValue }
  return ((@(Get-CoopPathEntries $PathValue) + @($Entry.Trim())) -join ';')
}
# The PATH value without $Entry (every spelling of it).
function Remove-CoopPathEntry([string]$PathValue, [string]$Entry) {
  $needle = $Entry.Trim().TrimEnd('\')
  return (@(Get-CoopPathEntries $PathValue | Where-Object { $_.TrimEnd('\') -ine $needle }) -join ';')
}
# resources\runtime\machine-install.json: what lib/common.ps1 reads to know this
# coop is this machine's install.
function Get-CoopMachineInstallMarkerJson([string]$InstallDir, [string]$Version, [string]$TaskName = 'coop update') {
  $marker = [ordered]@{
    schema_version = 1
    install_dir    = $InstallDir
    version        = $Version
    installed_at   = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    task           = $TaskName
  }
  return ($marker | ConvertTo-Json)
}
# The package's ODBC installers, from resources\runtime\coop-runtime.json (the
# D1k entries lib/common.ps1 reads as $script:CoopBundledOdbc; this script loads
# no common.ps1). $null for a package without them or files that are not there.
function Get-CoopBundledOdbcInstallers([string]$InstallDir) {
  $marker = Join-Path $InstallDir 'resources\runtime\coop-runtime.json'
  if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return $null }
  $info = $null
  try { $info = Get-Content -LiteralPath $marker -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop } catch { return $null }
  if (-not $info -or -not $info.odbc -or -not $info.odbc.dir -or -not $info.odbc.msi -or -not $info.odbc.vcRedist) { return $null }
  $odbcDir = Join-Path (Join-Path $InstallDir 'resources\runtime') ([string]$info.odbc.dir)
  $msi = Join-Path $odbcDir ([string]$info.odbc.msi)
  $vc = Join-Path $odbcDir ([string]$info.odbc.vcRedist)
  if (-not (Test-Path -LiteralPath $msi -PathType Leaf) -or -not (Test-Path -LiteralPath $vc -PathType Leaf)) { return $null }
  return [pscustomobject]@{ Version = [string]$info.odbc.version; Msi = $msi; VcRedist = $vc }
}
# Is an ODBC Driver 18 or newer for SQL Server among the registered driver names
# (HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers, what pyodbc.drivers() lists)?
function Test-CoopOdbcDriverNames([string[]]$Names) {
  foreach ($n in @($Names)) {
    $m = [regex]::Match([string]$n, '^ODBC Driver (\d+) for SQL Server$')
    if ($m.Success -and [int]$m.Groups[1].Value -ge 18) { return $true }
  }
  return $false
}
function ConvertTo-CoopXmlText([string]$Text) { return [System.Security.SecurityElement]::Escape($Text) }
# The "coop update" task as Task Scheduler XML (schtasks /Create /XML): SYSTEM,
# highest; daily 03:00 repeating hourly for a day, and two minutes after any
# logon; starts when a run was missed, only with a network, 30 minutes at most,
# one instance at a time. Element order follows the Task schema.
function Get-CoopUpdateTaskXml([string]$InstallDir, [string]$MachineDir, [string]$PowerShellExe, [string]$TaskName = 'coop update') {
  $script = $InstallDir.TrimEnd('\') + '\resources\coop\scripts\auto-update.ps1'
  $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $script + '"'
  return (@(
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    '    <Description>coop: installs each new coop release for every account on this machine, silently, from github.com (coop-agent scripts\auto-update.ps1). Waits while coop is open.</Description>',
    ('    <URI>\' + (ConvertTo-CoopXmlText $TaskName) + '</URI>'),
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <CalendarTrigger>',
    '      <Repetition>',
    '        <Interval>PT1H</Interval>',
    '        <Duration>P1D</Duration>',
    '        <StopAtDurationEnd>false</StopAtDurationEnd>',
    '      </Repetition>',
    '      <StartBoundary>2026-01-01T03:00:00</StartBoundary>',
    '      <Enabled>true</Enabled>',
    '      <ScheduleByDay>',
    '        <DaysInterval>1</DaysInterval>',
    '      </ScheduleByDay>',
    '    </CalendarTrigger>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    '      <Delay>PT2M</Delay>',
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    '      <UserId>S-1-5-18</UserId>',
    '      <RunLevel>HighestAvailable</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <WakeToRun>false</WakeToRun>',
    '    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    ('      <Command>' + (ConvertTo-CoopXmlText $PowerShellExe) + '</Command>'),
    ('      <Arguments>' + (ConvertTo-CoopXmlText $arguments) + '</Arguments>'),
    ('      <WorkingDirectory>' + (ConvertTo-CoopXmlText $MachineDir) + '</WorkingDirectory>'),
    '    </Exec>',
    '  </Actions>',
    '</Task>'
  ) -join "`r`n") + "`r`n"
}
# Does the registered task's XML (schtasks /Query /XML) already run this script
# as SYSTEM? Then it stays as it is: re-registering while the task itself runs
# the installer (the self-update) is not needed.
# schtasks /Query /XML writes the quotes in Arguments back escaped (&quot;, seen
# doubly escaped too) and may re-wrap the text, so both sides are read as XML
# text, decoded until stable and trimmed before they are compared.
function Get-CoopTaskXmlText([string]$Xml, [string]$Tag) {
  $m = [regex]::Match($Xml, "<$Tag>(.*?)</$Tag>", [System.Text.RegularExpressions.RegexOptions]::Singleline)
  if (-not $m.Success) { return $null }
  $text = $m.Groups[1].Value
  for ($i = 0; $i -lt 3; $i++) {
    $decoded = [System.Net.WebUtility]::HtmlDecode($text)
    if ($decoded -eq $text) { break }
    $text = $decoded
  }
  return (($text -replace '\s+', ' ').Trim())
}
function Test-CoopUpdateTaskCurrent([string]$ExistingXml, [string]$WantedXml) {
  if (-not $ExistingXml -or -not $WantedXml) { return $false }
  foreach ($tag in @('Command', 'Arguments', 'UserId')) {
    $want = Get-CoopTaskXmlText $WantedXml $tag
    $have = Get-CoopTaskXmlText $ExistingXml $tag
    if ($null -eq $want -or $null -eq $have) { return $false }
    if (-not [string]::Equals($want, $have, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
  }
  return $true
}

# --- Windows parts --------------------------------------------------------------
# A launcher link body (%LOCALAPPDATA%\coop\bin\coop.cmd) that calls into a
# window package rather than a developer clone.
function Test-CoopLinkPointsIntoPackage([string]$Body) {
  return ([string]$Body -match '(?i)\\Programs\\coop\\')
}
# The user profiles under <SystemDrive>\Users that may hold a per-account
# package: every folder but Public and Default*.
function Get-CoopProfileDirs([string]$UsersRoot) {
  if (-not $UsersRoot -or -not (Test-Path -LiteralPath $UsersRoot -PathType Container)) { return @() }
  return @(Get-ChildItem -LiteralPath $UsersRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '^(Public|Default|Default User|All Users)$' } | ForEach-Object { $_.FullName })
}
function Test-CoopElevated {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}
$script:MachinePathKey = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'
# The machine PATH with <app>\bin added or removed: the raw ExpandString, so
# %VAR% tokens stay dynamic; then a WM_SETTINGCHANGE broadcast (through a
# throwaway Machine variable), so new terminals see it without a logoff.
function Set-CoopMachinePathEntry([string]$Entry, [bool]$Present) {
  $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($script:MachinePathKey, $true)
  if (-not $key) { throw "cannot open HKLM\$($script:MachinePathKey)" }
  try {
    $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $new = if ($Present) { Add-CoopPathEntry $raw $Entry } else { Remove-CoopPathEntry $raw $Entry }
    if ($new -eq $raw) { return $false }
    $key.SetValue('Path', $new, [Microsoft.Win32.RegistryValueKind]::ExpandString)
  } finally { $key.Close() }
  try {
    [Environment]::SetEnvironmentVariable('COOP_PATH_SYNC', '1', 'Machine')
    [Environment]::SetEnvironmentVariable('COOP_PATH_SYNC', $null, 'Machine')
  } catch { }
  return $true
}
function Test-CoopOdbcDriver18Installed {
  $names = @()
  try {
    $key = Get-Item -LiteralPath 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers' -ErrorAction Stop
    $names = @($key.GetValueNames())
  } catch { $names = @() }
  return (Test-CoopOdbcDriverNames $names)
}
# The VC++ runtime, then the driver MSI with Microsoft's license accepted (the
# installer's own "Install" is the yes; the docs name the license), quietly, in
# this elevated process. msiexec 0 and 3010 (restart later) are success; the
# runtime's own code is ignored (1638: a newer one is already there).
function Install-CoopMachineOdbc($Installers) {
  $vc = Start-Process -FilePath $Installers.VcRedist -ArgumentList @('/install', '/quiet', '/norestart') -Wait -PassThru -WindowStyle Hidden -ErrorAction Stop
  Coop-MachineInfo "VC++ runtime installer exited $($vc.ExitCode)"
  $msi = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"' + $Installers.Msi + '"'), '/quiet', '/norestart', 'IACCEPTMSODBCSQLLICENSETERMS=YES') -Wait -PassThru -WindowStyle Hidden -ErrorAction Stop
  if (@(0, 3010) -notcontains $msi.ExitCode) { throw "msiexec exited $($msi.ExitCode)" }
  if (-not (Test-CoopOdbcDriver18Installed)) { throw 'msiexec succeeded but no ODBC Driver 18+ for SQL Server is registered' }
}
function Get-CoopRegisteredTaskXml([string]$Name) {
  try {
    $out = & schtasks.exe /Query /TN $Name /XML 2>$null
    if ($LASTEXITCODE -ne 0) { return '' }
    return (($out | ForEach-Object { [string]$_ }) -join "`n")
  } catch { return '' }
}
function Register-CoopUpdateTask([string]$Name, [string]$Xml, [string]$WorkDir) {
  $existing = Get-CoopRegisteredTaskXml $Name
  if (Test-CoopUpdateTaskCurrent $existing $Xml) { Coop-MachineOk "scheduled task `"$Name`" already runs this install's auto-update.ps1"; return }
  $file = Join-Path $WorkDir 'coop-update-task.xml'
  [System.IO.File]::WriteAllText($file, $Xml, [System.Text.Encoding]::Unicode)
  $out = & schtasks.exe /Create /TN $Name /XML $file /F 2>&1
  $rc = $LASTEXITCODE
  Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
  Coop-MachineInfo "schtasks /Create exited $rc`: $(($out | ForEach-Object { [string]$_ }) -join ' ')"
  if ($rc -ne 0) { throw "schtasks /Create exited $rc`: $(($out | ForEach-Object { [string]$_ }) -join ' ')" }
  Coop-MachineOk "scheduled task `"$Name`": daily at 03:00 (hourly retries) and at logon, as SYSTEM, runs scripts\auto-update.ps1"
}
function Unregister-CoopUpdateTask([string]$Name) {
  if (-not (Get-CoopRegisteredTaskXml $Name)) { Coop-MachineInfo "scheduled task `"$Name`" is not registered"; return }
  $out = & schtasks.exe /Delete /TN $Name /F 2>&1
  if ($LASTEXITCODE -ne 0) { throw "schtasks /Delete exited $LASTEXITCODE`: $(($out | ForEach-Object { [string]$_ }) -join ' ')" }
  Coop-MachineOk "removed the scheduled task `"$Name`""
}

# A path that is, or sits under, a link (junction or symbolic link) between
# $Base (not checked) and $Path itself: the per-account sweep never removes or
# writes anything reached through one.
function Test-CoopPathUnderReparsePoint([string]$Base, [string]$Path) {
  $stop = $Base.TrimEnd('\', '/')
  $cur = $Path.TrimEnd('\', '/')
  while ($cur -and ($cur.Length -gt $stop.Length)) {
    if (Test-Path -LiteralPath $cur) {
      $item = Get-Item -LiteralPath $cur -Force -ErrorAction Stop
      if ([int]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { return $true }
    }
    $cur = Split-Path -Parent $cur
  }
  return $false
}
# Remove a folder tree without following any link inside it: a junction or
# symbolic link is unlinked (never what it points to), a plain folder is
# emptied first, a read-only file loses the flag; a folder that is itself a
# link is unlinked only. Walked by hand: Windows PowerShell's .NET recursive
# Directory.Delete stops at a junction.
function Remove-CoopTreeNoFollow([string]$Path) {
  $dir = New-Object System.IO.DirectoryInfo $Path
  if (-not $dir.Exists) { return }
  $link = [System.IO.FileAttributes]::ReparsePoint
  if ([int]($dir.Attributes -band $link) -eq 0) {
    foreach ($entry in $dir.GetFileSystemInfos()) {
      $isLink = [int]($entry.Attributes -band $link) -ne 0
      $isDir = [int]($entry.Attributes -band [System.IO.FileAttributes]::Directory) -ne 0
      if ($isDir -and -not $isLink) { Remove-CoopTreeNoFollow $entry.FullName; continue }
      if ([int]($entry.Attributes -band [System.IO.FileAttributes]::ReadOnly) -ne 0) { $entry.Attributes = $entry.Attributes -band (-bnot [System.IO.FileAttributes]::ReadOnly) }
      # A folder link goes with RemoveDirectory on Windows, unlink elsewhere (the tests).
      if ($isDir -and ($env:OS -eq 'Windows_NT')) { [System.IO.Directory]::Delete($entry.FullName, $false) } else { [System.IO.File]::Delete($entry.FullName) }
    }
  }
  [System.IO.Directory]::Delete($dir.FullName, $false)
}
# Owners coop's own files have here: SYSTEM (the update task) or the
# Administrators group (an elevated install).
$script:CoopTrustedOwnerSids = @('S-1-5-18', 'S-1-5-32-544')
function Test-CoopTrustedOwner([string]$Path) {
  try { $sid = (Get-Acl -LiteralPath $Path -ErrorAction Stop).GetOwner([System.Security.Principal.SecurityIdentifier]).Value } catch { return $false }
  return ($script:CoopTrustedOwnerSids -contains $sid)
}
# Make one %ProgramData%\coop folder administrators-and-SYSTEM only (every
# account may read): a link in its place is removed, the folder is owned by
# the Administrators group, its access list is exactly SYSTEM and
# Administrators full, Users read, nothing inherited. A link in it is removed,
# and so is a file not owned by SYSTEM or the Administrators group: any such
# file with -AllFiles (logs, updates: coop's own files only), else only the
# files named in -OwnFiles (the update state in %ProgramData%\coop itself,
# where an administrator's `coop onboard --machine` keeps user.json). Throws
# when a step fails.
function Protect-CoopMachineFolder([string]$Path, [switch]$AllFiles, [string[]]$OwnFiles = @()) {
  if (Test-Path -LiteralPath $Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ([int]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { [System.IO.Directory]::Delete($item.FullName, $false); Coop-MachineInfo "removed a link at $Path" }
  }
  New-Item -ItemType Directory -Force -Path $Path | Out-Null
  foreach ($icaclsArgs in @(
      @('/setowner', '*S-1-5-32-544'),
      @('/reset'),
      @('/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-32-545:(OI)(CI)RX'),
      @('/inheritance:r'))) {
    $out = & icacls.exe $Path @icaclsArgs /Q 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls $($icaclsArgs[0]) exited $LASTEXITCODE`: $(($out | ForEach-Object { [string]$_ }) -join ' ')" }
  }
  foreach ($child in @(Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop)) {
    $isLink = [int]($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
    if ($child.PSIsContainer -and -not $isLink) { continue }
    $checked = $AllFiles -or ($OwnFiles -contains $child.Name)
    if ($isLink -or ($checked -and -not (Test-CoopTrustedOwner $child.FullName))) {
      if ($child.PSIsContainer) { [System.IO.Directory]::Delete($child.FullName, $false) } else { [System.IO.File]::Delete($child.FullName) }
      Coop-MachineInfo "removed $($child.FullName) (not coop's own)"
    }
  }
}
# The installer acceptance (desktop/scripts/verify-installer.mjs, on a
# disposable CI runner only) fails one step on purpose, to check the
# installer reports a failed machine setup.
function Test-CoopMachineInstallInjectedFailure([string]$Step) {
  return (($env:COOP_INSTALLER_TEST -eq '1') -and ($env:COOP_MACHINE_INSTALL_FAIL -eq $Step))
}

function Invoke-CoopMachineInstall {
  if (-not $InstallDir) { Coop-MachineFail 'usage: machine-install.ps1 -InstallDir <app dir> [-Remove]'; return }
  $dir = $InstallDir.Trim().TrimEnd('\')
  if ($env:OS -ne 'Windows_NT') { Coop-MachineFail 'the machine install step runs on Windows only'; return }
  if (-not (Test-CoopElevated)) { Write-MachineInstallLine 'x' 'this step needs an administrator (the installer runs it elevated)'; $script:MachineInstallRc = 2; return }
  $machine = if ($MachineDir) { $MachineDir } elseif ($env:COOP_MACHINE_DIR) { [string]$env:COOP_MACHINE_DIR } else { Join-Path $env:ProgramData 'coop' }
  # %ProgramData%\coop, \logs and \updates for administrators and SYSTEM only,
  # before anything is written there (the update task runs as SYSTEM).
  $protectProblem = ''
  if (-not $Remove) {
    try {
      Protect-CoopMachineFolder $machine -OwnFiles @('update-state.json', 'update-state.dry-run.json', 'machine-setup.json')
      foreach ($sub in @('logs', 'updates')) { Protect-CoopMachineFolder (Join-Path $machine $sub) -AllFiles }
    } catch { $protectProblem = "could not make $machine and its logs and updates folders administrators-only: $($_.Exception.Message)" }
  }
  try { New-Item -ItemType Directory -Force -Path (Join-Path $machine 'logs') | Out-Null; $script:MachineInstallLog = Join-Path $machine 'logs\machine-install.log' } catch { $script:MachineInstallLog = '' }
  if ($protectProblem) { $script:MachineInstallLog = ''; Coop-MachineFail $protectProblem }
  Coop-MachineInfo "machine-install.ps1 $(if ($Remove) { '-Remove ' })-InstallDir $dir (PowerShell $($PSVersionTable.PSVersion), $(if ([Environment]::Is64BitProcess) { '64-bit' } else { '32-bit' }))"
  $binDir = Join-Path $dir 'bin'
  $shim = Join-Path $binDir 'coop.cmd'
  $marker = Join-Path $dir 'resources\runtime\machine-install.json'
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

  if ($Remove) {
    Coop-MachineInfo "removing coop's machine-wide pieces for $dir"
    try { Unregister-CoopUpdateTask $TaskName } catch { Coop-MachineFail "could not remove the scheduled task: $($_.Exception.Message)" }
    try { if (Set-CoopMachinePathEntry $binDir $false) { Coop-MachineOk "removed $binDir from the machine PATH" } else { Coop-MachineInfo "$binDir was not on the machine PATH" } } catch { Coop-MachineFail "could not update the machine PATH: $($_.Exception.Message)" }
    foreach ($f in @($shim, $marker, (Join-Path $machine 'machine-setup.json'))) {
      if (Test-Path -LiteralPath $f -PathType Leaf) { try { Remove-Item -LiteralPath $f -Force -ErrorAction Stop; Coop-MachineOk "removed $f" } catch { Coop-MachineFail "could not remove $f`: $($_.Exception.Message)" } }
    }
    if (Test-Path -LiteralPath $binDir -PathType Container) { Remove-Item -LiteralPath $binDir -Recurse -Force -ErrorAction SilentlyContinue }
    $updates = Join-Path $machine 'updates'
    if (Test-Path -LiteralPath $updates -PathType Container) { Get-ChildItem -LiteralPath $updates -Filter '*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue }
    return
  }

  # The setup is finished only once every step below has run without a failure:
  # its record goes first and comes back last, so a bootstrap retry or the update
  # task never takes copied files for a finished setup (#515).
  $setupRecord = Join-Path $machine 'machine-setup.json'
  try { if (Test-Path -LiteralPath $setupRecord) { Remove-Item -LiteralPath $setupRecord -Force -ErrorAction Stop } } catch { Coop-MachineFail "could not clear $setupRecord`: $($_.Exception.Message)" }
  Coop-MachineInfo "setting up coop for every account on this machine ($dir)"
  if (-not (Test-Path -LiteralPath (Join-Path $dir 'resources\coop\bin\coop.cmd') -PathType Leaf)) { Coop-MachineFail "$dir holds no resources\coop\bin\coop.cmd; is this the coop window package?"; return }
  $version = ''
  $verFile = Join-Path $dir 'resources\coop\VERSION'
  if (Test-Path -LiteralPath $verFile -PathType Leaf) { try { $version = ([System.IO.File]::ReadAllText($verFile)).Trim() } catch { $version = '' } }
  # 1. the shim
  try {
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    [System.IO.File]::WriteAllText($shim, (Get-CoopMachineShimBody $dir), [System.Text.Encoding]::ASCII)
    Coop-MachineOk "the coop command for every account: $shim"
  } catch { Coop-MachineFail "could not write $shim`: $($_.Exception.Message)" }
  # 2. the machine PATH
  try { if (Set-CoopMachinePathEntry $binDir $true) { Coop-MachineOk "added $binDir to the machine PATH (new terminals see it)" } else { Coop-MachineOk "$binDir is on the machine PATH" } } catch { Coop-MachineFail "could not update the machine PATH: $($_.Exception.Message)" }
  # 3. the marker
  try {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $marker) | Out-Null
    [System.IO.File]::WriteAllText($marker, (Get-CoopMachineInstallMarkerJson $dir $version $TaskName), (New-Object System.Text.UTF8Encoding $false))
    Coop-MachineOk "marked this machine's install: $marker"
  } catch { Coop-MachineFail "could not write $marker`: $($_.Exception.Message)" }
  # 4. %ProgramData%\coop: the update state and log, and the standards folder
  #    every account may refresh (BUILTIN\Users, S-1-5-32-545, gets Modify).
  try {
    foreach ($sub in @('updates', 'logs', 'standards')) { New-Item -ItemType Directory -Force -Path (Join-Path $machine $sub) | Out-Null }
    Coop-MachineOk "update state and log: $machine"
  } catch { Coop-MachineFail "could not create $machine`: $($_.Exception.Message)" }
  try {
    $standards = Join-Path $machine 'standards'
    $aclOut = & icacls.exe $standards /grant '*S-1-5-32-545:(OI)(CI)M' /Q 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls exited $LASTEXITCODE`: $(($aclOut | ForEach-Object { [string]$_ }) -join ' ')" }
    Coop-MachineOk "standards folder for every account: $standards"
  } catch { Coop-MachineFail "could not open the standards folder to every account: $($_.Exception.Message)" }
  # 4b. older per-account packages, in every profile
  Coop-MachineInfo 'looking for older per-account copies of coop in every account'
  Remove-CoopPerUserPackages (Join-Path $env:SystemDrive 'Users') $dir $version
  # 4c. the ODBC driver for every account: the one machine prerequisite, so no
  #     account's first launch needs an administrator.
  try {
    if (Test-CoopOdbcDriver18Installed) { Coop-MachineOk 'ODBC Driver 18+ for SQL Server is installed on this machine' }
    else {
      $odbc = Get-CoopBundledOdbcInstallers $dir
      if (-not $odbc) { Coop-MachineInfo 'this package carries no ODBC driver installer; live SQL needs Microsoft ODBC Driver 18 for SQL Server installed by an administrator' }
      else {
        Coop-MachineInfo "installing ODBC Driver $($odbc.Version) for SQL Server with its VC++ runtime for every account (accepts Microsoft's license for the driver; about a minute)"
        Install-CoopMachineOdbc $odbc
        Coop-MachineOk "ODBC Driver $($odbc.Version) for SQL Server installed for every account"
      }
    }
  } catch { Coop-MachineFail "could not install the ODBC driver: $($_.Exception.Message) (live SQL needs Microsoft ODBC Driver 18 for SQL Server; an administrator can install it and run the installer again)" }
  # 5. the task
  try {
    if ($protectProblem) { throw "not registering it while $machine is not administrators-only" }
    if (Test-CoopMachineInstallInjectedFailure 'task') { throw 'a failure injected by the installer acceptance (COOP_MACHINE_INSTALL_FAIL=task)' }
    Register-CoopUpdateTask $TaskName (Get-CoopUpdateTaskXml $dir $machine $psExe $TaskName) $machine
    if (-not (Get-CoopRegisteredTaskXml $TaskName)) { throw "schtasks reported success but `"$TaskName`" is not registered" }
    Coop-MachineOk "the scheduled task `"$TaskName`" installs each new release overnight"
  } catch { Coop-MachineFail "could not register the scheduled task: $($_.Exception.Message)" }
  # 6. the record of a finished setup, only when nothing above failed
  if ($script:MachineInstallRc -eq 0) {
    try {
      [System.IO.File]::WriteAllText($setupRecord, (Get-CoopMachineSetupRecordJson $dir $version), (New-Object System.Text.UTF8Encoding $false))
      Coop-MachineOk "recorded the finished machine setup: $setupRecord"
    } catch { Coop-MachineFail "could not write $setupRecord`: $($_.Exception.Message)" }
  }
}

# %ProgramData%\coop\machine-setup.json: written last by a machine setup that
# finished without a failure, removed first by the next one. scripts/bootstrap.ps1
# and scripts/auto-update.ps1 treat the installed version as set up only with it.
function Get-CoopMachineSetupRecordJson([string]$InstallDir, [string]$Version) {
  return ([ordered]@{ schema_version = 1; complete = $true; version = $Version; install_dir = $InstallDir } | ConvertTo-Json -Compress)
}

# Remove an older per-account window package from every profile under $UsersRoot:
# its folder (without running anything from it), then the "coop"
# shortcuts and the `coop` link that pointed into it (that account's data under
# ~\.coop stays). A stale Add/Remove entry in that account's registry hive is
# cleared by the account's own first launch (scripts/install.ps1, machine mode).
function Remove-CoopPerUserPackages([string]$UsersRoot, [string]$InstallDir = '', [string]$Version = '') {
  $ws = $null
  $allUsersIcon = $env:ProgramData -and (Test-Path -LiteralPath (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\coop.lnk') -PathType Leaf)
  foreach ($profile in (Get-CoopProfileDirs $UsersRoot)) {
    $pkg = Join-Path $profile 'AppData\Local\Programs\coop'
    $hadPackage = Test-Path -LiteralPath $pkg -PathType Container
    if ($hadPackage -and (Test-CoopPathUnderReparsePoint $profile (Split-Path -Parent $pkg))) {
      Coop-MachineInfo "left $pkg alone: a folder above it is a link"
    } elseif ($hadPackage) {
      Coop-MachineInfo "removing the older per-account coop of $(Split-Path -Leaf $profile): $pkg (its data under the user folder stays)"
      # Its files go directly: its own uninstaller ("Uninstall coop.exe") is
      # not run from this elevated step, since that account can change it.
      try { Remove-CoopTreeNoFollow $pkg; Coop-MachineOk "removed $pkg" } catch { Coop-MachineFail "could not remove $pkg`: $($_.Exception.Message)" }
    }
    # The link and shortcuts that pointed into a package (gone now, or earlier).
    $link = Join-Path $profile 'AppData\Local\coop\bin\coop.cmd'
    if (Test-Path -LiteralPath $link -PathType Leaf) {
      $body = ''
      try { $body = [System.IO.File]::ReadAllText($link) } catch { $body = '' }
      if ((Test-CoopLinkPointsIntoPackage $body) -and -not (Test-CoopPathUnderReparsePoint $profile $link)) {
        try { Remove-Item -LiteralPath $link -Force -ErrorAction Stop; Coop-MachineOk "removed the account link $link (the machine shim serves this account)" } catch { Coop-MachineFail "could not remove $link`: $($_.Exception.Message)" }
      }
    }
    foreach ($lnk in @((Join-Path $profile 'Desktop\coop.lnk'), (Join-Path $profile 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\coop.lnk'))) {
      if (-not (Test-Path -LiteralPath $lnk -PathType Leaf) -or (Test-CoopPathUnderReparsePoint $profile $lnk)) { continue }
      $target = ''
      try { if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }; $target = [string]$ws.CreateShortcut($lnk).TargetPath } catch { $target = '' }
      if ($target -and ((Test-CoopLinkPointsIntoPackage $target) -or ($allUsersIcon -and (Test-CoopShortcutDuplicatesMachine $target $InstallDir)))) {
        try { Remove-Item -LiteralPath $lnk -Force -ErrorAction Stop; Coop-MachineOk "removed the old icon $lnk" } catch { Coop-MachineFail "could not remove $lnk`: $($_.Exception.Message)" }
      }
    }
    # An older terminal install (a git checkout `coop install` linked) in this
    # account: its link wins over the machine shim and its shortcuts open it,
    # so the account stays on that release until it opens this one by hand
    # (2026-11-03: accounts still on 0.35.0 under a 0.38.13 machine install).
    # A link or shortcut into a checkout older than this package, or a deleted
    # one, is retired; "coop (terminal)" is repointed at this package. The
    # checkout itself stays; a developer's current checkout is left alone.
    if ($Version -and $InstallDir) {
      if (Test-Path -LiteralPath $link -PathType Leaf) {
        $body = ''
        try { $body = [System.IO.File]::ReadAllText($link) } catch { $body = '' }
        if ($body -match 'call\s+"([^"]+)\\bin\\coop\.cmd"') {
          $cloneRoot = $Matches[1]
          if ((Test-CoopCloneOlderThan $cloneRoot $Version) -and -not (Test-CoopPathUnderReparsePoint $profile $link)) {
            try { Remove-Item -LiteralPath $link -Force -ErrorAction Stop; Coop-MachineOk "removed the account link $link to the older coop at $cloneRoot (the folder stays; the machine shim serves this account)" } catch { Coop-MachineFail "could not remove $link`: $($_.Exception.Message)" }
          }
        }
      }
      $launcher = Join-Path $InstallDir 'resources\coop\bin\coop-desktop.ps1'
      foreach ($dir in @((Join-Path $profile 'Desktop'), (Join-Path $profile 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs'))) {
        foreach ($name in @('coop.lnk', 'coop (window).lnk', 'coop (terminal).lnk')) {
          $lnk = Join-Path $dir $name
          if (-not (Test-Path -LiteralPath $lnk -PathType Leaf) -or (Test-CoopPathUnderReparsePoint $profile $lnk)) { continue }
          try {
            if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }
            $sc = $ws.CreateShortcut($lnk)
            if (-not ([string]$sc.Arguments -match '(?i)-File\s+"([^"]+)\\bin\\coop-desktop\.ps1"')) { continue }
            $cloneRoot = $Matches[1]
            if (-not (Test-CoopCloneOlderThan $cloneRoot $Version -AllowMissing)) { continue }
            if ($name -eq 'coop (terminal).lnk' -and (Test-Path -LiteralPath $launcher -PathType Leaf)) {
              $sc.Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$launcher`""
              $icon = Join-Path $InstallDir 'resources\coop\themes\coop.ico'
              if (Test-Path -LiteralPath $icon -PathType Leaf) { $sc.IconLocation = "$icon,0" }
              $sc.Save()
              Coop-MachineOk "the shortcut $lnk now opens this machine's coop (it opened the older coop at $cloneRoot)"
            } else {
              Remove-Item -LiteralPath $lnk -Force -ErrorAction Stop
              Coop-MachineOk "removed the old icon $lnk (it opened the older coop at $cloneRoot)"
            }
          } catch { Coop-MachineFail "could not update $lnk`: $($_.Exception.Message)" }
        }
      }
    }
    # The early window's own updater cache (electron-updater's folder beside the
    # per-account package; nothing reads it now): a downloaded installer of a few
    # hundred MB per account (a client VM, 2026-11-09).
    $updaterCache = Join-Path $profile 'AppData\Local\coop-window-updater'
    if ((Test-Path -LiteralPath $updaterCache -PathType Container) -and -not (Test-CoopPathUnderReparsePoint $profile $updaterCache)) {
      try { Remove-CoopTreeNoFollow $updaterCache; Coop-MachineOk "removed the early window's updater cache $updaterCache" } catch { Coop-MachineFail "could not remove $updaterCache`: $($_.Exception.Message)" }
    }
    # The early window's "Electron" icon, into this account's own runtime tree.
    $electronLnk = Join-Path $profile 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Electron.lnk'
    if ((Test-Path -LiteralPath $electronLnk -PathType Leaf) -and -not (Test-CoopPathUnderReparsePoint $profile $electronLnk)) {
      $target = ''
      try { if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }; $target = [string]$ws.CreateShortcut($electronLnk).TargetPath } catch { $target = '' }
      if (Test-CoopElectronIconOfProfile $target $profile) {
        try { Remove-Item -LiteralPath $electronLnk -Force -ErrorAction Stop; Coop-MachineOk "removed the old icon $electronLnk" } catch { Coop-MachineFail "could not remove $electronLnk`: $($_.Exception.Message)" }
      }
    }
  }
}
# A git checkout older than this package: its VERSION (x.y.z) is lower than
# $Version. -AllowMissing also counts a deleted folder (a dead shortcut); a
# checkout with no or an unreadable VERSION is left alone.
function Test-CoopCloneOlderThan([string]$Root, [string]$Version, [switch]$AllowMissing) {
  if (-not $Root -or -not $Version) { return $false }
  if (-not (Test-Path -LiteralPath $Root)) { return [bool]$AllowMissing }
  $verFile = Join-Path $Root 'VERSION'
  if (-not (Test-Path -LiteralPath $verFile -PathType Leaf)) { return $false }
  $old = $null; $new = $null
  try { $text = ([System.IO.File]::ReadAllText($verFile)).Trim() } catch { return $false }
  if (-not [version]::TryParse(($text -replace '^v' -replace '[-+].*$', ''), [ref]$old)) { return $false }
  if (-not [version]::TryParse(($Version.Trim() -replace '^v' -replace '[-+].*$', ''), [ref]$new)) { return $false }
  return ($old -lt $new)
}
# An account's own "coop" shortcut to this machine install's exe: the installer's
# all-users "coop" already starts it, so the account would see coop twice.
function Test-CoopShortcutDuplicatesMachine([string]$Target, [string]$InstallDir) {
  if (-not $Target -or -not $InstallDir) { return $false }
  # Plain '\' joins: these are Windows paths, and the tests run on any OS.
  return ($Target.TrimEnd('\') -ieq ($InstallDir.TrimEnd('\') + '\coop.exe'))
}
# The "Electron" Start Menu icon the early window left: Electron's own binary
# under that account's ~\.coop\desktop\runtime (not any other Electron app's).
function Test-CoopElectronIconOfProfile([string]$Target, [string]$ProfileDir) {
  if (-not $Target -or -not $ProfileDir) { return $false }
  $runtime = $ProfileDir.TrimEnd('\') + '\.coop\desktop\runtime\'
  return ($Target.StartsWith($runtime, [StringComparison]::OrdinalIgnoreCase) -and ($Target -match '(?i)\\electron\.exe$'))
}

# Dot-sourced (the tests) nothing runs; invoked, the step runs and the exit code
# carries the result.
if ($MyInvocation.InvocationName -ne '.') {
  Invoke-CoopMachineInstall
  exit $script:MachineInstallRc
}
