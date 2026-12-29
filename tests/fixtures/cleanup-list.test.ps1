#!/usr/bin/env pwsh
# What `coop cleanup` lists (#619): one row per kind the daily cleanup removes
# (Get-CoopCleanupListing, lib/common.ps1), also when there is none of it, and
# for every kind the files listed as due are the files the cleanup removes.
# Listing removes nothing, and a kind that cannot be read does not stop the
# others. Offline, no real home.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$coop = Join-Path (Join-Path $root 'bin') 'coop.ps1'
$mark = 'coop-cleanlist-' + [guid]::NewGuid().ToString('N')
$t = Join-Path ([System.IO.Path]::GetTempPath()) $mark

$saved = Save-Env @('HOME', 'USERPROFILE', 'COOP_DIR', 'COOP_MACHINE_DIR', 'COOP_AGENT_DIR', 'PI_CODING_AGENT_DIR', 'COOP_NO_ISOLATE', 'COOP_STANDARDS_ROOT', 'COOP_PROJECT_YML', 'NO_COLOR', 'COOP_SKIP_AZ', 'TEMP', 'TMP', 'TMPDIR')
$startedIn = (Get-Location).Path
$denied = @()
try {
  $temp_ = Join-Path $t 'temp'
  New-Item -ItemType Directory -Force -Path $temp_ | Out-Null
  $env:TEMP = $temp_; $env:TMP = $temp_; $env:TMPDIR = $temp_
  $home_ = New-SandboxHome (Join-Path $t 'home')
  $env:HOME = $home_
  $env:USERPROFILE = $home_
  $env:COOP_DIR = $home_
  $env:COOP_MACHINE_DIR = Join-Path $t 'machine'
  foreach ($name in @('COOP_AGENT_DIR', 'PI_CODING_AGENT_DIR', 'COOP_NO_ISOLATE', 'COOP_STANDARDS_ROOT', 'COOP_PROJECT_YML')) { [Environment]::SetEnvironmentVariable($name, $null) }
  $env:NO_COLOR = '1'
  $env:COOP_SKIP_AZ = '1'
  . (Join-Path $root 'lib\common.ps1')
  function Coop-Info([string]$m) { }
  # NUL files are a Windows kind: elsewhere say so here, where the name is a plain
  # one (the child `coop cleanup` runs below keep the real answer).
  if (-not $isWindowsHost) { function Test-CoopWindowsHost { return $true } }

  $profile_ = Join-Path $home_ '.coop'
  $memory = Join-Path $profile_ 'agent\pi-hermes-memory'
  $client = Join-Path $t 'client'
  $repoA = Join-Path $client 'repo-a'
  $repoB = Join-Path $client 'repo-b'
  $launch = Join-Path $repoA 'src'
  $now = [datetime]::UtcNow
  $allKinds = @('sessions', 'backups', 'large backups', 'drafts', 'memory copies', 'temp files', 'old coop web profile', 'old standards copies', 'old backups', 'stray NUL files', 'stray %SystemDrive% folders', 'old window data', 'old change history', 'old live SQL history')

  # A file of $Bytes bytes whose creation and last-write times are $AgeDays old.
  function New-AgedFile([string]$Path, [int]$AgeDays, [long]$Bytes = 1) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
    if ($isWindowsHost -and (Split-Path -Leaf $Path) -ceq 'NUL') { $Path = '\\?\' + $Path }
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create)
    try { $fs.SetLength($Bytes) } finally { $fs.Dispose() }
    [System.IO.File]::SetCreationTimeUtc($Path, $now.AddDays(-1 * $AgeDays))
    [System.IO.File]::SetLastWriteTimeUtc($Path, $now.AddDays(-1 * $AgeDays))
  }
  # Every file and folder in the sandbox, by its path below it (a temp folder may
  # have a short and a long name on Windows): 'f' or 'd'.
  function Get-Rel([string]$Path) { return $Path.Substring($Path.IndexOf($mark) + $mark.Length + 1).Replace('\', '/') }
  function Get-Snapshot {
    $all = @{}
    foreach ($i in @(Get-ChildItem -LiteralPath $t -Recurse -Force)) { $all[(Get-Rel $i.FullName)] = $(if ($i.PSIsContainer) { 'd' } else { 'f' }) }
    return $all
  }
  # What is wrong between the due paths of the listed $Rows and what went from
  # $Before to $After: files exactly; a folder that went was listed, inside a
  # listed one, or holds a listed path (it was emptied).
  function Compare-Removed($Rows, $Before, $After) {
    $files = @{}; $folders = @{}
    foreach ($r in $Rows) {
      foreach ($p in $r.Paths) { $files[(Get-Rel $p)] = $true }
      foreach ($p in $r.FolderPaths) { $folders[(Get-Rel $p)] = $true }
    }
    foreach ($p in $files.Keys) { if ($After.ContainsKey($p)) { "listed, not removed: $p" } }
    foreach ($p in $folders.Keys) { if ($After.ContainsKey($p)) { "listed, not removed: $p/" } }
    foreach ($p in @($Before.Keys | Where-Object { -not $After.ContainsKey($_) })) {
      if ($Before[$p] -ceq 'f') { if (-not $files.ContainsKey($p)) { "removed, not listed: $p" }; continue }
      $because = @(@($files.Keys) + @($folders.Keys) | Where-Object { $_ -ceq $p -or $_.StartsWith("$p/") }).Count -gt 0
      if (-not $because) { $because = @($folders.Keys | Where-Object { $p.StartsWith("$_/") }).Count -gt 0 }
      if (-not $because) { "removed, not listed: $p/" }
    }
  }
  function Show-Kinds($Rows) { return ($Rows | Format-Table Name, Count, Bytes, Due, DueBytes, Folders, Days, Unreadable, Root -AutoSize | Out-String -Width 300) }
  # `coop cleanup` in a child from the launch folder, as plain lines.
  function Get-CleanupLines {
    $lines = @(Invoke-Native { & $psExe -NoProfile -File $coop cleanup 2>&1 } | ForEach-Object { if ($_ -is [System.Management.Automation.ErrorRecord]) { [string]$_.Exception.Message } else { [string]$_ } })
    $script:cleanupRc = $LASTEXITCODE
    return $lines
  }

  foreach ($r in @($repoA, $repoB)) {
    New-Item -ItemType Directory -Force -Path (Join-Path $r 'src') | Out-Null
    & git -C $r init -q 2>$null | Out-Null
  }
  New-Item -ItemType Directory -Force -Path $profile_ | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $profile_ 'client.json'), (@{ schema_version = 1; client = 'Fixture'; root = $client; project_file = '' } | ConvertTo-Json -Compress), $utf8)
  Set-Location -LiteralPath $launch

  # --- nothing there: every kind still has its row --------------------------------------
  $rows = @(Get-CoopCleanupListing -Days 45 -Now $now)
  $bad = @($rows | Where-Object { $_.Count -ne 0 -or $_.Due -ne 0 -or $_.Folders -ne 0 -or $_.Unreadable -or $_.Note -or -not $_.Root })
  if ((@($rows | ForEach-Object { $_.Name }) -join '|') -ceq ($allKinds -join '|') -and $bad.Count -eq 0) { Ok 'nothing there: one row of zeros for each of the 14 kinds, with its place' } else { Ko 'the empty listing' (Show-Kinds $rows) }
  $lines = @(Get-CleanupLines)
  $missing = @($allKinds | Where-Object { $isWindowsHost -or $_ -cne 'stray NUL files' } | Where-Object { $kind = $_; @($lines | Where-Object { $_ -match ('^\S+ ' + [regex]::Escape($kind) + ': 0 (file|folder)\(s\), 0 B; 0 ') }).Count -ne 1 })
  if ($cleanupRc -eq 0 -and $missing.Count -eq 0) { Ok 'coop cleanup prints a zero row for each kind' } else { Ko "coop cleanup without: $($missing -join ', ') (rc=$cleanupRc)" ($lines -join "`n") }
  # A target the cleanup gains must join the list, or it would have no row.
  $inTargets = @([regex]::Matches((Get-Command Get-CoopCleanupTargets).Definition, "Name = '([^']+)'") | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
  if ($inTargets.Count -eq $allKinds.Count -and @($inTargets | Where-Object { $allKinds -cnotcontains $_ }).Count -eq 0) { Ok 'the kinds listed are the kinds the cleanup has targets for' } else { Ko 'targets and kinds differ' ($inTargets -join "`n") }

  # --- something due and something newer of each kind -------------------------------------
  function New-WindowData([string]$Name, [int]$AgeDays, [long]$Bytes) {
    $d = Join-Path $profile_ "desktop\data\$Name"
    New-AgedFile (Join-Path $d 'settings.json') $AgeDays $Bytes
    New-AgedFile (Join-Path $d 'Cache\data_0') $AgeDays $Bytes
    foreach ($sub in @((Join-Path $d 'Cache'), $d)) { [System.IO.Directory]::SetLastWriteTimeUtc($sub, $now.AddDays(-1 * $AgeDays)) }
  }
  $history = Join-Path $profile_ 'history\repo-a-0a1b2c3d'
  function Seed {
    New-AgedFile (Join-Path $profile_ 'agent\sessions\--c--work--\old.jsonl') 90 10
    New-AgedFile (Join-Path $profile_ 'agent\sessions\--c--work--\new.jsonl') 3 2
    New-AgedFile (Join-Path $profile_ 'agent\sessions\notes.txt') 400 1000
    New-AgedFile (Join-Path $profile_ 'backups\repo\a.sql.bak') 200 2048
    New-AgedFile (Join-Path $profile_ 'backups\repo\b.sql.bak') 10 1024
    $empty = Join-Path $profile_ 'backups\gone\empty'
    New-Item -ItemType Directory -Force -Path $empty | Out-Null
    [System.IO.Directory]::SetLastWriteTimeUtc($empty, $now.AddDays(-90))
    New-AgedFile (Join-Path $profile_ 'backups\tools\setup-1.exe.bak') 10 50MB
    New-AgedFile (Join-Path $profile_ 'backups\tools\setup-2.exe.bak') 3 50MB
    New-AgedFile (Join-Path $profile_ 'drafts\repo\old\draft.sql') 46 30
    New-AgedFile (Join-Path $profile_ 'drafts\repo\edge.sql') 44 3
    New-AgedFile (Join-Path $memory '.failures.md.recovery-1') 9 40
    New-AgedFile (Join-Path $memory '.USER.md.retired-7') 3 4
    New-AgedFile (Join-Path $memory 'MEMORY.md') 300 1000
    New-AgedFile (Join-Path $temp_ 'pi-codemode-0a1b') 3 50
    New-AgedFile (Join-Path $temp_ 'pi-mcp-output-abc\out.json') 3 50
    New-AgedFile (Join-Path $temp_ 'pi-bash-ff') 1 5
    New-AgedFile (Join-Path $temp_ 'someone-elses.tmp') 300 1000
    New-AgedFile (Join-Path $profile_ 'web-app-profile\Default\data_0') 130 60
    New-AgedFile (Join-Path $profile_ 'web-app-profile\Local State') 6 6
    New-AgedFile (Join-Path $profile_ 'standards\canonical-generations\abc\SQL.md') 30 70
    New-AgedFile (Join-Path $profile_ 'standards\canonical-generations\def\SQL.md') 2 7
    New-AgedFile (Join-Path $repoA '.backups\a.sql.bak') 170 80
    New-AgedFile (Join-Path $repoA '.backups\b.sql.bak') 4 8
    New-AgedFile (Join-Path $client '.backups\site\index.html') 76 80
    New-AgedFile (Join-Path $repoA 'NUL') 3 90
    New-AgedFile (Join-Path $home_ 'NUL') 3 90
    New-AgedFile (Join-Path $launch 'NUL') 0 9
    New-AgedFile (Join-Path $repoA '%SystemDrive%\ProgramData\Microsoft\x.db') 3 100
    New-AgedFile (Join-Path $home_ '%SystemDrive%\ProgramData\Microsoft\x.db') 0 11
    New-AgedFile (Join-Path $home_ '%SystemDrive%\mine\notes.txt') 300 1000
    New-WindowData '0123456789ab' 90 100
    New-WindowData 'bbbbbbbbbbbb' 20 10
    New-WindowData 'cccccccccccc' 2 10
    New-AgedFile (Join-Path $history ($now.AddDays(-150).ToString('yyyy-MM') + '\log.jsonl')) 150 130
    New-AgedFile (Join-Path $history ($now.ToString('yyyy-MM') + '\log.jsonl')) 0 13
    New-AgedFile (Join-Path $history ('live\' + $now.AddDays(-40).ToString('yyyy-MM-dd') + '\log.jsonl')) 40 140
    New-AgedFile (Join-Path $history ('live\' + $now.AddDays(-5).ToString('yyyy-MM-dd') + '\log.jsonl')) 5 14
  }
  Seed

  # The user's standards copies while launches may still use them: counted, not due.
  $s = @(Get-CoopCleanupListing -Days 45 -Now $now | Where-Object { $_.Name -ceq 'old standards copies' })
  if ($s.Count -eq 1 -and $s[0].Count -eq 2 -and $s[0].Due -eq 0 -and $s[0].Note) { Ok 'standards copies launches may still use are counted and not due' } else { Ko 'standards copies in use' (Show-Kinds $s) }
  New-Item -ItemType Directory -Force -Path (Join-Path $env:COOP_MACHINE_DIR 'standards') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $profile_ 'standards-moved'), "2026-10-22`n", $utf8)

  # Count, bytes, due, due bytes, already empty folders, age.
  $want = [ordered]@{
    'sessions'                    = '2 12 1 10 0 45'
    'backups'                     = '2 3072 1 2048 1 45'
    'large backups'               = "2 $(100MB) 1 $(50MB) 0 7"
    'drafts'                      = '2 33 1 30 0 45'
    'memory copies'               = '2 44 1 40 0 7'
    'temp files'                  = '3 105 2 100 0 2'
    'old coop web profile'        = '2 66 1 60 0 45'
    'old standards copies'        = '2 77 1 70 0 7'
    'old backups'                 = '3 168 2 160 0 45'
    'stray NUL files'             = '3 189 2 180 0 1'
    'stray %SystemDrive% folders' = '2 111 1 100 0 1'
    'old window data'             = '3 240 1 200 0 45'
    'old change history'          = '2 143 1 130 0 45'
    'old live SQL history'        = '2 154 1 140 0 30'
  }
  $before = Get-Snapshot
  $rows = @(Get-CoopCleanupListing -Days 45 -Now $now)
  foreach ($kind in $allKinds) {
    $r = $rows | Where-Object { $_.Name -ceq $kind }
    $got = "$($r.Count) $($r.Bytes) $($r.Due) $($r.DueBytes) $($r.Folders) $($r.Days)"
    if ($got -ceq $want[$kind] -and -not $r.Unreadable -and -not $r.Note) { Ok "$kind`: the row counts what is there and what is due" } else { Ko "$kind`: wanted $($want[$kind]), got $got" (Show-Kinds $rows) }
  }

  # --- coop cleanup prints them, and removes nothing --------------------------------------
  $lines = @(Get-CleanupLines)
  $after = Get-Snapshot
  if (@(Compare-Object @($before.Keys) @($after.Keys)).Count -eq 0) { Ok 'listing removes nothing and writes nothing' } else { Ko 'listing changed the files' (Compare-Object @($before.Keys) @($after.Keys) | Out-String) }
  # Control: these three rows are as they were before #619 (they pass without it).
  $classic = @("sessions: 2 file(s), 12 B; 1 older than 45 days (10 B)   $(Join-Path $profile_ 'agent\sessions')", "backups: 2 file(s), 3 KB; 1 older than 45 days (2 KB); 1 empty folder(s) due   $(Join-Path $profile_ 'backups')", "drafts: 2 file(s), 33 B; 1 older than 45 days (30 B)   $(Join-Path $profile_ 'drafts')")
  $bad = @($classic | Where-Object { $text = $_; @($lines | Where-Object { $_ -ceq "$script:G_BULLET $text" -or ($isWindowsHost -and $_.EndsWith(" $text")) }).Count -ne 1 })
  if ($cleanupRc -eq 0 -and $bad.Count -eq 0) { Ok 'control: the sessions, backups and drafts rows read as before' } else { Ko "the sessions, backups or drafts row changed (rc=$cleanupRc)" (($bad + $lines) -join "`n") }
  $phrases = @('large backups: 2 file(s), 100.0 MB; 1 of 50.0 MB or more older than 7 days (50.0 MB)   ', 'memory copies: 2 file(s), 44 B; 1 older than 7 days (40 B)   ', 'temp files: 3 file(s), 105 B; 2 older than 2 days (100 B)   ', 'old coop web profile: 2 file(s), 66 B; 1 older than 45 days (60 B)   ', 'old standards copies: 2 file(s), 77 B; 1 older than 7 days (70 B)   ', 'old backups: 3 file(s), 168 B; 2 older than 45 days (160 B)   ', 'stray %SystemDrive% folders: 2 file(s), 111 B; 1 older than 1 days (100 B)   ', 'old window data: 3 folder(s), 240 B; 1 not opened for 45 days and not the last one used (200 B)   ', 'old change history: 2 folder(s), 143 B; 1 older than 45 days (130 B)   ', 'old live SQL history: 2 folder(s), 154 B; 1 older than 30 days (140 B)   ')
  if ($isWindowsHost) { $phrases += 'stray NUL files: 3 file(s), 189 B; 2 older than 1 days (180 B)   ' }
  $bad = @($phrases | Where-Object { $text = $_; @($lines | Where-Object { $_.Contains(" $text") }).Count -ne 1 })
  if ($bad.Count -eq 0) { Ok 'coop cleanup prints each leftover kind with its count, size, rule and place' } else { Ko 'coop cleanup rows missing' (($bad + @('--- printed:') + $lines) -join "`n") }

  # --- what is listed is what goes ---------------------------------------------------------
  # The launch's own daily run, all kinds at once.
  Invoke-CoopDailyCleanup -Now $now
  $after = Get-Snapshot
  $after.Remove((Get-Rel (Get-CoopCleanupStampFile)))
  $bad = @(Compare-Removed $rows $before $after)
  $went = @($before.Keys | Where-Object { $before[$_] -ceq 'f' -and -not $after.ContainsKey($_) }).Count
  if ($went -eq 18 -and $bad.Count -eq 0) { Ok 'the daily cleanup removed the files that were listed as due, and no other' } else { Ko "the daily cleanup and the list differ ($went files went)" ($bad -join "`n") }
  # Then kind by kind.
  Seed
  foreach ($kind in $allKinds) {
    $before = Get-Snapshot
    $row = @(Get-CoopCleanupListing -Days 45 -Now $now | Where-Object { $_.Name -ceq $kind })
    $null = Invoke-CoopCleanup -Days 45 -Now $now -Kinds $kind
    $bad = @(Compare-Removed $row $before (Get-Snapshot))
    if ($row.Count -eq 1 -and $row[0].Paths.Count -gt 0 -and $bad.Count -eq 0) { Ok "$kind`: what was listed is what went" } else { Ko "$kind`: listed and removed differ" ($bad -join "`n") }
  }

  # --- off, tracked, and not this setup's -----------------------------------------------------
  Seed
  $off = @(Get-CoopCleanupListing -Days 0 -Now $now)
  $counts = @($allKinds | ForEach-Object { ($want[$_] -split ' ')[0] }) -join ' '
  if ((@($off | ForEach-Object { $_.Count }) -join ' ') -ceq $counts -and @($off | Where-Object { $_.Due -ne 0 -or $_.Folders -ne 0 -or $_.Paths.Count -ne 0 }).Count -eq 0) { Ok 'off (0 days): each row says what is there and nothing is due' } else { Ko 'the listing while off' (Show-Kinds $off) }
  New-AgedFile (Join-Path $repoB '.backups\mine.bak') 400
  & git -C $repoB add -f .backups/mine.bak 2>$null | Out-Null
  Remove-Item -LiteralPath (Join-Path $client '.backups') -Recurse -Force
  $b = Get-CoopCleanupListing -Days 45 -Now $now -StartDir $repoB | Where-Object { $_.Name -ceq 'old backups' }
  if ($b.Count -eq 0 -and $b.Due -eq 0 -and $b.Note -match 'git tracks') { Ok 'a .backups folder with a file git tracks is not counted, and the row says why' } else { Ko 'tracked .backups in the listing' (Show-Kinds @($b)) }
  $env:COOP_NO_ISOLATE = '1'
  $names = @(Get-CoopCleanupListing -Days 45 -Now $now | ForEach-Object { $_.Name })
  $env:COOP_NO_ISOLATE = $null
  if ($names -notcontains 'sessions' -and $names -notcontains 'memory copies' -and $names.Count -eq 12) { Ok 'COOP_NO_ISOLATE: no row for the personal Pi folders the cleanup leaves alone' } else { Ko "listing without isolation: $($names -join ', ')" }

  # --- a kind that cannot be read ---------------------------------------------------------------
  $good = @(Get-CoopCleanupListing -Days 45 -Now $now)
  $realRoots = ${function:Get-CoopLegacyBackupRoots}
  function Get-CoopLegacyBackupRoots { throw 'Access is denied (fixture)' }
  $rows = @(Get-CoopCleanupListing -Days 45 -Now $now)
  ${function:Get-CoopLegacyBackupRoots} = $realRoots
  $diff = @(for ($i = 0; $i -lt $good.Count; $i++) { if ("$($good[$i].Name) $($good[$i].Count) $($good[$i].Due)" -cne "$($rows[$i].Name) $($rows[$i].Count) $($rows[$i].Due)") { $good[$i].Name } })
  $u = $rows | Where-Object { $_.Name -ceq 'old backups' }
  if ($rows.Count -eq 14 -and $u.Unreadable -match 'Access is denied' -and ($diff -join ',') -ceq 'old backups') { Ok 'a kind that fails to read is marked unreadable and the others are listed as before' } else { Ko "one failing kind changed: $($diff -join ', ')" (Show-Kinds $rows) }
  if ($isWindowsHost) { Ok 'a folder without read permission: that case runs off Windows (chmod)' }
  elseif ((& id -u) -eq '0') { Ok 'running as root, which reads every folder: the permission case runs as another user' }
  else {
    $shut = Join-Path $temp_ 'pi-mcp-output-abc'
    [System.IO.Directory]::SetLastWriteTimeUtc($shut, $now.AddDays(-9))
    $denied = @($memory, $shut)
    & $chmod 000 $memory $shut
    $lines = @(Get-CleanupLines)
    $printed = @($allKinds | Where-Object { $_ -cne 'stray NUL files' } | Where-Object { $kind = $_; @($lines | Where-Object { $_ -match ('^\S+ ' + [regex]::Escape($kind) + ': ') }).Count -eq 1 })
    $row = @($lines | Where-Object { $_.Contains(' memory copies: unreadable (') -and $_.EndsWith("   $memory") })
    $part = @($lines | Where-Object { $_.Contains(' temp files: 2 file(s), 55 B; 1 older than 2 days (50 B)   ') -and $_.EndsWith('; 1 folder(s) could not be read') })
    if ($cleanupRc -eq 0 -and $printed.Count -eq 13 -and $row.Count -eq 1 -and $part.Count -eq 1) { Ok 'a folder without read permission: its row says unreadable, a partly read kind says how much was not, the rest is listed' } else { Ko "no read permission (rc=$cleanupRc)" ($lines -join "`n") }
    & $chmod 700 $memory $shut
    $denied = @()
    if (Test-Path -LiteralPath (Join-Path $memory '.failures.md.recovery-1')) { Ok 'and nothing in it was removed' } else { Ko 'listing removed a file from the unreadable folder' }
  }
} finally {
  Set-Location -LiteralPath $startedIn
  foreach ($d in $denied) { & $chmod 700 $d }
  # Windows: Remove-Item cannot delete a file named NUL, and would leave its folder.
  if ($isWindowsHost) { foreach ($d in @($launch, $repoA, $home_)) { if ($d) { try { [System.IO.File]::Delete('\\?\' + (Join-Path $d 'NUL')) } catch { } } } }
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
