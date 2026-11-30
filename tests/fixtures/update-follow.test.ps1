#!/usr/bin/env pwsh
# H5: Step 1 of `coop update`
# (Invoke-CoopRepoFollowRelease) follows release tags and never moves a checkout
# backwards; the doctor/launch helpers (Get-CoopRepoNextRelease,
# Get-CoopRepoBehindCount, Invoke-CoopUpdateNudge, Get-CoopRepoStranded,
# Get-CoopRepoDoctorRow) count against the same release. Offline: every "origin" is a local bare repo in a
# temp dir; no sleep, no marker, no network, never this checkout. The caller runs
# with EAP=Stop, which proves the helpers' function-local Continue on 5.1.
# Assertions read git state; message text is checked only where no state differs.
# Printed fixes are run the way a user pastes them into PowerShell (Invoke-Hint).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
# pwsh 7.3+: a failed native command honors EAP=Stop too, as redirected stderr does
# on Windows PowerShell 5.1, so every host proves the helpers' local Continue.
$PSNativeCommandUseErrorActionPreference = $true
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-update-follow-' + [guid]::NewGuid().ToString('N'))

function Add-FixtureCommit([string]$Repo, [string]$Message, [string]$File, [string]$Version = '') {
  [System.IO.File]::WriteAllText((Join-Path $Repo $File), "$Message`n")
  Invoke-FixtureGit @('-C', $Repo, 'add', $File)
  if ($Version) {
    [System.IO.File]::WriteAllText((Join-Path $Repo 'VERSION'), "$Version`n")
    Invoke-FixtureGit @('-C', $Repo, 'add', 'VERSION')
  }
  Invoke-FixtureGit @('-C', $Repo, 'commit', '-q', '-m', $Message)
}
function New-FixtureClone([string]$Name, [string[]]$CloneArgs = @(), [string]$From = '') {
  if (-not $From) { $From = $script:Origin }
  $d = Join-Path $t $Name
  Invoke-FixtureGit (@('clone', '-q') + $CloneArgs + @($From, $d))
  $script:CoopRoot = $d
  return $d
}
# Run the command part of a printed hint ('<label>: <command>') as a user pastes it
# into PowerShell. Local Continue: a git failure inside the hint is the point.
function Invoke-Hint([string]$Hint) {
  $ErrorActionPreference = 'Continue'
  $PSNativeCommandUseErrorActionPreference = $false
  $null = Invoke-Expression $Hint.Substring($Hint.IndexOf(': ') + 2) *>&1
}
# The output of a printed command, run as a user pastes it into PowerShell.
function Get-PastedOutput([string]$Command) {
  $ErrorActionPreference = 'Continue'
  $PSNativeCommandUseErrorActionPreference = $false
  return ((Invoke-Expression $Command 2>$null) | Out-String)
}
function Get-At { Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', 'HEAD') }
function Get-BranchRef { Get-FixtureGit @('-C', $script:CoopRoot, 'symbolic-ref', '-q', 'HEAD') }
function Get-Upstream { Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', '-q', '--symbolic-full-name', '@{u}') }
# Coop-Emit writes through [Console]::Error; capture it the way azcache.test.ps1 does.
function Invoke-Captured([scriptblock]$Body) {
  $writer = New-Object System.IO.StringWriter
  $previous = [Console]::Error
  try { [Console]::SetError($writer); & $Body } finally { [Console]::SetError($previous) }
  return $writer.ToString()
}

$saved = Save-Env @('HOME', 'GIT_CONFIG_NOSYSTEM', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'COOP_AGENT_DIR', 'NO_COLOR')
try {
  New-Item -ItemType Directory -Force -Path $t, (Join-Path $t 'home') | Out-Null
  # Hermetic git: no user or system config, a fixed identity.
  $env:HOME = Join-Path $t 'home'
  $env:GIT_CONFIG_NOSYSTEM = '1'
  $env:GIT_AUTHOR_NAME = 't'; $env:GIT_AUTHOR_EMAIL = 't@t'
  $env:GIT_COMMITTER_NAME = 't'; $env:GIT_COMMITTER_EMAIL = 't@t'
  $env:COOP_AGENT_DIR = Join-Path $t 'agent'
  $env:NO_COLOR = '1'

  # Same origin as the bash test: c1 v0.9.0 (annotated), c2 v0.10.0 (lightweight),
  # c3 v0.11.0-rc1 (annotated) plus v0.99, v0.10.0.1 and v1 (not shaped vX.Y.Z,
  # and each sorts above v0.10.0, so the strict filter is what skips them), c4
  # unreleased; side branch from c2 tagged v9.9.9.
  $script:Origin = Join-Path $t 'origin.git'
  $seed = Join-Path $t 'seed'
  Invoke-FixtureGit @('init', '-q', '--bare', $script:Origin)
  Invoke-FixtureGit @('-C', $script:Origin, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  Invoke-FixtureGit @('init', '-q', $seed)
  Invoke-FixtureGit @('-C', $seed, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  Add-FixtureCommit $seed 'c1' 'README' '0.9.0'; Invoke-FixtureGit @('-C', $seed, 'tag', '-a', 'v0.9.0', '-m', 'v0.9.0')
  Add-FixtureCommit $seed 'c2' 'f2' '0.10.0';    Invoke-FixtureGit @('-C', $seed, 'tag', 'v0.10.0')
  Add-FixtureCommit $seed 'c3' 'f3';             Invoke-FixtureGit @('-C', $seed, 'tag', '-a', 'v0.11.0-rc1', '-m', 'rc1')
  foreach ($junk in @('v0.99', 'v0.10.0.1', 'v1')) { Invoke-FixtureGit @('-C', $seed, 'tag', $junk) }
  Add-FixtureCommit $seed 'c4' 'f4' '0.12.0'
  Invoke-FixtureGit @('-C', $seed, 'checkout', '-q', '-b', 'side', 'v0.10.0')
  Add-FixtureCommit $seed 's1' 'side' '9.9.9';   Invoke-FixtureGit @('-C', $seed, 'tag', '-a', 'v9.9.9', '-m', 'side')
  Invoke-FixtureGit @('-C', $seed, 'checkout', '-q', 'main')
  Invoke-FixtureGit @('-C', $seed, 'push', '-q', $script:Origin, 'main', 'side', '--tags')
  $C1 = Get-FixtureGit @('-C', $seed, 'rev-parse', 'v0.9.0^{commit}')
  $C2 = Get-FixtureGit @('-C', $seed, 'rev-parse', 'v0.10.0^{commit}')
  $C4 = Get-FixtureGit @('-C', $seed, 'rev-parse', 'main')

  . (Join-Path $root 'lib\common.ps1')
  # The launch nudge's daily fetch is stubbed out (staleness.test.ps1 covers
  # the throttle), so the nudge's own logic runs with no subprocess wait.
  function Invoke-CoopRepoFetchThrottled { return $true }

  # 1. Ahead of every release: stays put; no count, no nudge (the loop H5 must avoid).
  $null = New-FixtureClone 'ahead'
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C4 -or (Get-BranchRef) -ne 'refs/heads/main') { Ko 'ahead of every release: must not move' $out }
  elseif ((Get-CoopRepoNextRelease) -or (Get-CoopRepoBehindCount) -ne 0) { Ko 'ahead of every release: next release empty and 0 behind expected' }
  elseif ((Invoke-Captured { Invoke-CoopUpdateNudge }).Trim()) { Ko 'ahead of every release: the launch nudge must stay silent' }
  elseif ($null -ne (Get-CoopRepoStranded)) { Ko 'ahead of every release is not a stranded state' }
  elseif ((Get-CoopRepoDescribe) -notlike 'v0.10.0-2-g*' -or $out.Contains('rc1')) { Ko "describe must skip the rc and non-vX.Y.Z tags (got '$(Get-CoopRepoDescribe)')" $out }
  else { Ok 'ahead of the newest release: stays put, 0 behind, nudge silent, no rc in describe' }

  # 2. Behind: moves to exactly the next release (version sort; rc, off-main and
  #    same-named-branch cases) and stays attached with its upstream.
  $null = New-FixtureClone 'behind'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', 'v0.10.0', $C2)
  $next = Get-CoopRepoNextRelease
  $nudge = Invoke-Captured { Invoke-CoopUpdateNudge }
  if ($next -ne 'v0.10.0') { Ko "at v0.9.0 the next release is v0.10.0, not rc, v1, v0.99 or v0.10.0.1 (got '$next')" }
  elseif ((Get-CoopRepoBehindCount) -ne 1) { Ko 'at v0.9.0 behind should be 1' }
  elseif (-not $nudge.Contains('1 commit(s) behind release v0.10.0')) { Ko 'the launch nudge should name the release' $nudge }
  else { Ok 'behind: next release v0.10.0, 1 behind, nudge names the release' }
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C2) { Ko 'should land exactly on v0.10.0, not head of main' $out }
  elseif ((Get-BranchRef) -ne 'refs/heads/main' -or (Get-Upstream) -ne 'refs/remotes/origin/main') { Ko 'main must stay attached and keep its upstream' }
  elseif (Get-CoopRepoNextRelease) { Ko 'on the newest release the next release must be empty (rc, v0.99, v0.10.0.1 and v1 are not releases)' }
  elseif ((Get-CoopRepoBehindCount) -ne 0) { Ko 'on the newest release, unreleased commits on main must read 0 behind' }
  elseif ((Invoke-Captured { Invoke-CoopUpdateNudge }).Trim()) { Ko 'on the newest release, unreleased commits on main must not nudge' }
  else { Ok 'behind: fast-forwards to exactly v0.10.0 on main; then 0 behind and no nudge despite unreleased main' }
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C2 -or $out.Contains('moved')) { Ko 'a second run must be a quiet no-op' $out }
  else { Ok 'a second run is a no-op' }

  # 2b. A tag named like the branch (a stray 'main' tag, which every fetch
  #     auto-follows) must not turn main into a hold in either mode.
  $null = New-FixtureClone 'tag-main'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'tag', 'main', $C1)
  $s = Get-CoopRepoStranded
  if ($null -ne $s) { Ko "a tag named main must not make main a hold (got: $($s.Message))" }
  elseif ((Get-CoopRepoNextRelease) -ne 'v0.10.0') { Ko 'a tag named main must not hide the next release' }
  else {
    $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
    if ((Get-At) -ne $C2 -or (Get-BranchRef) -ne 'refs/heads/main') { Ko 'a tag named main must not stop the release move' $out }
    else {
      $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
      if ((Get-At) -ne $C4 -or (Get-BranchRef) -ne 'refs/heads/main') { Ko 'a tag named main must not stop --edge' $out }
      else { Ok 'a tag named main: main still follows releases, and --edge still pulls' }
    }
  }
  # The -Edge local-main guard's hint, pasted into PowerShell, lists the unpushed
  # commit: it names refs/heads/main, since a bare 'main' would read the tag.
  $null = New-FixtureClone 'tag-main-edge'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'tag', 'main', $C1)
  Add-FixtureCommit $script:CoopRoot 'unpushed-work' 'unpushed'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'checkout', '-q', '--detach', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  $cmd = ''
  if ($out -cmatch 'see: (git [^\r\n]+)') { $cmd = $Matches[1] }
  if (-not $out.Contains('local branch main has commits') -or -not $cmd) { Ko '--edge should warn about local main with a hint' $out }
  elseif (-not (Get-PastedOutput $cmd).Contains('unpushed-work')) { Ko 'the --edge local-main hint must list the unpushed commit when a tag is named main' $cmd }
  else { Ok 'a tag named main: the --edge local-main hint lists the unpushed commit' }

  # 3. Dirty tracked file: the move is skipped.
  $null = New-FixtureClone 'dirty'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  [System.IO.File]::AppendAllText((Join-Path $script:CoopRoot 'README'), "local edit`n")
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C1 -or -not $out.Contains('uncommitted')) { Ko 'a dirty checkout must warn and not move' $out }
  else { Ok 'dirty tracked files skip the move' }

  # 3b. No source loss: an untracked file where the release adds one blocks the move.
  $null = New-FixtureClone 'untracked'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  $f2 = Join-Path $script:CoopRoot 'f2'
  [System.IO.File]::WriteAllText($f2, "mine`n")
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C1) { Ko 'the move must refuse to overwrite an untracked file' $out }
  elseif ([System.IO.File]::ReadAllText($f2) -ne "mine`n") { Ko "the untracked file's content changed" $out }
  elseif (-not $out.Contains('could not fast-forward coop-agent to v0.10.0')) { Ko 'a refused move should warn' $out }
  else { Ok 'an untracked file in the way: move refused, file intact' }

  # 4. Detached `clone --branch v0.9.0`: moves forward, stays detached.
  $null = New-FixtureClone 'detached' @('--branch', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C2 -or (Get-BranchRef)) { Ko 'a detached release checkout should move to v0.10.0 and stay detached' $out }
  else { Ok 'detached release checkout: moves forward and stays detached' }

  # 5. -Edge from a detached HEAD: re-attaches to main at origin/main.
  $null = New-FixtureClone 'edge-detached' @('--branch', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-At) -ne $C4 -or (Get-BranchRef) -ne 'refs/heads/main' -or (Get-Upstream) -ne 'refs/remotes/origin/main') { Ko '--edge should land on main at origin/main, tracking it' $out }
  else { Ok '--edge: detached checkout re-attaches to main at origin/main' }

  # 5b. -Edge on an attached main pulls the head of main.
  $null = New-FixtureClone 'edge-attached'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-At) -ne $C4 -or (Get-BranchRef) -ne 'refs/heads/main') { Ko '--edge on main should pull head of main and stay attached' $out }
  else { Ok '--edge: pulls head of main on an attached main' }

  # 5c. -Edge guard: a detached commit that is not on origin/main stays put.
  $null = New-FixtureClone 'edge-local-commit' @('--branch', 'v0.9.0')
  Add-FixtureCommit $script:CoopRoot 'local-work' 'local'
  $l = Get-At
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-At) -ne $l -or (Get-BranchRef)) { Ko '--edge must not leave a detached local commit' $out }
  elseif (-not $out.Contains('not on origin/main')) { Ko '--edge should warn about the local commit' $out }
  else { Ok '--edge guard: a detached local commit stays put' }

  # 6. -Edge guard: a local main with an unpushed commit is never reset.
  $null = New-FixtureClone 'edge-local-main'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Add-FixtureCommit $script:CoopRoot 'unpushed' 'unpushed'
  $x = Get-At
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'checkout', '-q', '--detach', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', 'refs/heads/main')) -ne $x) { Ko '--edge reset a local main that had unpushed commits' $out }
  elseif ((Get-At) -ne $C1 -or (Get-BranchRef)) { Ko '--edge must stay put when local main has unpushed commits' $out }
  else { Ok '--edge guard: a local main with unpushed commits stays put' }

  # 7. Hold: a branch with no upstream is not fetched or moved, and the state is
  #    named. Its origin gains a commit after the clone (its own copy, so later
  #    cases keep c4).
  $holdOrigin = Join-Path $t 'origin-hold.git'
  Invoke-FixtureGit @('clone', '-q', '--bare', $script:Origin, $holdOrigin)
  $null = New-FixtureClone 'hold' @() $holdOrigin
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'checkout', '-q', '-b', 'hold', 'v0.9.0')
  $writer = Join-Path $t 'hold-writer'
  Invoke-FixtureGit @('clone', '-q', $holdOrigin, $writer)
  Add-FixtureCommit $writer 'c5' 'f5'
  Invoke-FixtureGit @('-C', $writer, 'push', '-q', 'origin', 'main')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  $s = Get-CoopRepoStranded
  if ((Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', 'refs/remotes/origin/main')) -ne $C4) { Ko 'a hold must not be fetched' $out }
  elseif ((Get-At) -ne $C1 -or (Get-CoopRepoBehindCount) -ne 0) { Ko 'a hold must not move and reads 0 behind' $out }
  elseif ($null -eq $s -or -not $s.Message.Contains("held on branch 'hold'") -or -not $s.Hint.Contains('switch main')) { Ko 'the hold should be named with the fix' }
  else { Ok 'hold branch: not fetched, not moved, named with the fix' }
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-At) -ne $C1 -or -not $out.Contains("held on branch 'hold'")) { Ko '--edge has nothing to pull on a hold with no upstream and should name it' $out }
  else { Ok '--edge on a hold with no upstream: not moved, named' }

  # 7b. Keyed on the upstream, not the name: a renamed branch tracking origin/main
  #     follows releases; a main that tracks nothing is a hold.
  $null = New-FixtureClone 'renamed'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', '-q', '-m', 'main', 'master')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C2 -or (Get-BranchRef) -ne 'refs/heads/master') { Ko 'a renamed branch tracking origin/main should follow releases' $out }
  else { Ok 'renamed branch tracking origin/main: follows releases' }
  $null = New-FixtureClone 'non-tracking'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', '--unset-upstream')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  $s = Get-CoopRepoStranded
  if ((Get-At) -ne $C1) { Ko 'a main that does not track origin/main is a hold' $out }
  elseif ($null -eq $s -or -not $s.Hint.Contains('branch --set-upstream-to=origin/main main')) { Ko 'a non-tracking main should name the fix' }
  else { Ok 'non-tracking main: a hold, named with the fix' }

  # 7c. Keyed on the upstream being origin/main, not on having one: the usual hold
  #     (`git switch pinned`, which tracks origin/pinned) and a main that tracks
  #     another remote's main are holds. Default mode neither fetches nor moves
  #     them; -Edge pulls the hold's own upstream.
  Invoke-FixtureGit @('-C', $writer, 'push', '-q', 'origin', ($C1 + ':refs/heads/pinned'))
  $null = New-FixtureClone 'pinned' @() $holdOrigin
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'checkout', '-q', '-b', 'pinned', '--track', 'origin/pinned')
  Invoke-FixtureGit @('-C', $writer, 'checkout', '-q', '-b', 'pinned', $C1)
  Add-FixtureCommit $writer 'p2' 'fp'
  Invoke-FixtureGit @('-C', $writer, 'push', '-q', 'origin', 'pinned')
  $p2 = Get-FixtureGit @('-C', $writer, 'rev-parse', 'HEAD')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C1) { Ko 'a branch tracking origin/pinned is a hold: default mode must not move it' $out }
  elseif ((Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', 'refs/remotes/origin/pinned')) -ne $C1) { Ko 'a hold with an upstream must not be fetched' $out }
  elseif (-not $out.Contains("held on branch 'pinned'")) { Ko 'step 1 should name the pinned hold' $out }
  else { Ok 'hold tracking origin/pinned: not fetched, not moved, named' }
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $true }
  if ((Get-At) -ne $p2 -or (Get-BranchRef) -ne 'refs/heads/pinned') { Ko "--edge should pull a hold's own upstream" $out }
  else { Ok "--edge pulls a hold's own upstream" }
  $null = New-FixtureClone 'fork-main'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'add', 'fork', $script:Origin)
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'fetch', '-q', 'fork')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', '-q', '--set-upstream-to=fork/main')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  $s = Get-CoopRepoStranded
  if ((Get-At) -ne $C1) { Ko 'a main that tracks fork/main is a hold' $out }
  elseif ($null -eq $s -or -not $s.Hint.Contains('branch --set-upstream-to=origin/main main')) { Ko 'a main tracking fork/main should be named with the fix' }
  else { Ok 'main tracking fork/main: a hold, named with the fix' }

  # 8. Diverged: a local commit blocks the next release; named, 0 behind.
  $null = New-FixtureClone 'diverged'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', 'my-work')   # a leftover from an earlier rejoin
  Add-FixtureCommit $script:CoopRoot 'local-work' 'local'
  $l = Get-At
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  $s = Get-CoopRepoStranded
  if ((Get-At) -ne $l -or (Get-CoopRepoBehindCount) -ne 0) { Ko 'a diverged checkout must not move and reads 0 behind' $out }
  elseif ($null -eq $s -or -not $s.Message.Contains('release v0.10.0 does not contain') -or -not $s.Hint.Contains('reset --keep v0.10.0')) { Ko 'the diverged state should be named with the fix' }
  else { Ok 'diverged: not moved, 0 behind, named with the fix' }
  # The printed fix, pasted into PowerShell, rejoins the release and keeps the
  # local commit on a branch, even with a leftover my-work branch.
  if ($null -ne $s) { Invoke-Hint $s.Hint }
  if ((Get-At) -ne $C2 -or (Get-BranchRef) -ne 'refs/heads/main') { Ko 'the printed fix should rejoin release v0.10.0 on main' $s.Hint }
  elseif (-not (Get-FixtureGit @('-C', $script:CoopRoot, 'branch', '--contains', $l))) { Ko 'the printed fix must keep the local commit on a branch' $s.Hint }
  else { Ok 'diverged: the printed fix rejoins and keeps the local commit on a branch' }
  # If the aside branch cannot be made, the fix must not reset (no orphaned commit).
  $null = New-FixtureClone 'diverged-collide'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Add-FixtureCommit $script:CoopRoot 'local-work' 'local'
  $l = Get-At
  $s = Get-CoopRepoStranded
  $aside = ''
  if ($null -ne $s -and $s.Hint -cmatch ' branch (\S+);') { $aside = $Matches[1] }
  if (-not $aside) { Ko 'the diverged hint should name its aside branch' }
  else {
    Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', $aside, $C1)
    Invoke-Hint $s.Hint
    if ((Get-At) -ne $l -or (Get-FixtureGit @('-C', $script:CoopRoot, 'rev-parse', 'refs/heads/main')) -ne $l) { Ko 'the printed fix reset although its aside branch could not be made' $s.Hint }
    else { Ok 'diverged: the printed fix never resets without its aside branch' }
  }

  # 9. Offline: a failed fetch warns and still moves on known tags.
  $null = New-FixtureClone 'offline'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'set-url', 'origin', (Join-Path $t 'missing.git'))
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if (-not $out.Contains('could not fetch from origin')) { Ko 'a failed fetch should warn' $out }
  elseif ((Get-At) -ne $C2) { Ko 'offline, the move should use the releases already fetched' $out }
  else { Ok 'offline: warns and moves to a release it already knows' }

  # 10. A tag-only shallow clone has no origin/main: named, and the printed fix works.
  $u = $script:Origin -replace '\\', '/'
  $url = if ($u.StartsWith('/')) { 'file://' + $u } else { 'file:///' + $u }
  $null = New-FixtureClone 'shallow' @('--depth', '1', '--branch', 'v0.9.0') $url
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  $s = Get-CoopRepoStranded
  if ((Get-At) -ne $C1) { Ko 'a tag-only clone cannot move' $out }
  elseif (-not $out.Contains('no origin/main to follow') -or $null -eq $s -or -not $s.Hint.Contains("remote set-branches origin '*'")) { Ko 'step 1 should name the missing origin/main and the fix' $out }
  else {
    Invoke-Hint $s.Hint
    $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
    if ((Get-At) -ne $C2) { Ko 'after the printed fix the clone should follow releases' $out }
    else { Ok 'tag-only shallow clone: no origin/main is named; the printed fix makes it follow releases' }
  }

  # 11. No origin remote (renamed or removed) is named as such, not as a hold,
  #     with a fix that works when run as printed.
  $null = New-FixtureClone 'renamed-remote'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'rename', 'origin', 'upstream')
  $s = Get-CoopRepoStranded
  if ($null -eq $s -or -not $s.Message.StartsWith('coop-agent has no origin remote') -or -not $s.Hint.EndsWith('remote rename upstream origin')) { Ko 'a renamed origin should be named with the rename fix' "$($s.Message) / $($s.Hint)" }
  else {
    Invoke-Hint $s.Hint
    $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
    if ($null -ne (Get-CoopRepoStranded) -or (Get-At) -ne $C2) { Ko 'after the printed rename fix the checkout should follow releases' $out }
    else { Ok 'renamed origin: named, and the printed fix restores release following' }
  }
  $null = New-FixtureClone 'removed-remote'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'remove', 'origin')
  $s = Get-CoopRepoStranded
  $canonical = 'https://github.com/kabukisensei/coop-agent.git'
  if ($null -eq $s -or -not $s.Message.StartsWith('coop-agent has no origin remote') -or -not $s.Hint.Contains("remote add origin $canonical")) { Ko 'a removed origin should be named with the add fix' "$($s.Message) / $($s.Hint)" }
  else {
    # Offline stand-in for the canonical URL: the add fix, then the fix it leads to.
    Invoke-Hint $s.Hint.Replace($canonical, ('"' + $script:Origin + '"'))
    $s = Get-CoopRepoStranded
    if ($null -ne $s) { Invoke-Hint $s.Hint }
    $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
    if ((Get-At) -ne $C2) { Ko 'after the printed fixes the checkout should follow releases' $out }
    else { Ok 'removed origin: named, and the printed fixes restore release following' }
  }
  # Two remotes: origin renamed to upstream, then a fork added (it sorts first).
  # The rename names the branch's remote, never the first one `git remote` lists.
  $null = New-FixtureClone 'renamed-remote-fork'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'rename', 'origin', 'upstream')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'add', 'fork', (Join-Path $t 'fork.git'))
  $s = Get-CoopRepoStranded
  if ($null -eq $s -or -not $s.Hint.EndsWith('remote rename upstream origin')) { Ko "with a fork added, the rename fix must name the branch's remote (upstream)" "$($s.Message) / $($s.Hint)" }
  else {
    Invoke-Hint $s.Hint
    $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
    if ((Get-At) -ne $C2) { Ko 'after the printed rename fix (fork present) the checkout should follow releases' $out }
    else { Ok "renamed origin beside a fork: the rename names the branch's remote, and works" }
  }
  # No branch remote to go by (detached): two remotes with no canonical URL are
  # ambiguous, so the fix adds origin; one canonical URL is renamed. A branch whose
  # remote is not the canonical one while another remote is, is ambiguous too.
  # (Text only: running these would reach GitHub.)
  $null = New-FixtureClone 'renamed-remote-detached' @('--branch', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'rename', 'origin', 'upstream')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'add', 'fork', (Join-Path $t 'fork.git'))
  $sAdd = Get-CoopRepoStranded
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'set-url', 'upstream', $canonical)
  $sRename = Get-CoopRepoStranded
  $null = New-FixtureClone 'fork-tracking-no-origin'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'add', 'fork', $script:Origin)
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'fetch', '-q', 'fork')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'branch', '-q', '--set-upstream-to=fork/main')
  # A real-looking fork URL (never fetched): only the kabukisensei owner is canonical.
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'set-url', 'fork', 'https://github.com/someone/coop-agent.git')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'rename', 'origin', 'upstream')
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'set-url', 'upstream', $canonical)
  $sFork = Get-CoopRepoStranded
  if ($null -eq $sAdd -or -not $sAdd.Hint.Contains("remote add origin $canonical")) { Ko 'two remotes and no branch remote: the fix must add origin, not rename one' "$($sAdd.Message) / $($sAdd.Hint)" }
  elseif ($null -eq $sRename -or -not $sRename.Hint.EndsWith('remote rename upstream origin')) { Ko 'the one remote at the canonical URL should be named for the rename' "$($sRename.Message) / $($sRename.Hint)" }
  elseif ($null -eq $sFork -or -not $sFork.Hint.Contains("remote add origin $canonical")) { Ko 'a branch tracking a fork beside a canonical remote must not rename the fork' "$($sFork.Message) / $($sFork.Hint)" }
  else { Ok 'no origin remote with two remotes: the rename names the one canonical URL, else adds origin' }

  # 12. A release tagged after the clone is fetched by step 1 and followed.
  $newOrigin = Join-Path $t 'origin-new.git'
  Invoke-FixtureGit @('clone', '-q', '--bare', $script:Origin, $newOrigin)
  $null = New-FixtureClone 'new-release' @() $newOrigin
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.10.0')
  Invoke-FixtureGit @('-C', $seed, 'tag', '-a', 'v0.12.0', '-m', 'v0.12.0', $C4)
  Invoke-FixtureGit @('-C', $seed, 'push', '-q', $newOrigin, 'v0.12.0')
  $out = Invoke-Captured { Invoke-CoopRepoFollowRelease $false }
  if ((Get-At) -ne $C4 -or -not $out.Contains('to release v0.12.0')) { Ko 'a release tagged after the clone should be fetched and followed' $out }
  else { Ok 'a release tagged after the clone: fetched and followed' }

  # 12b. A linked worktree is a git checkout, as it is to the bash twin (#106): the
  #      repo helpers work from it. A plain copy, or a .git file that names no gitdir,
  #      is not a checkout.
  $wtBase = New-FixtureClone 'wt-base'
  $wtLinked = Join-Path $t 'wt-linked'
  Invoke-FixtureGit @('-C', $wtBase, 'worktree', 'add', $wtLinked, 'v0.10.0')
  $wtPlain = Join-Path $t 'wt-plain'; New-Item -ItemType Directory -Force -Path $wtPlain | Out-Null
  $wtJunk = Join-Path $t 'wt-junk'; New-Item -ItemType Directory -Force -Path $wtJunk | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $wtJunk '.git'), "not a gitdir`n")
  $script:CoopRoot = $wtLinked
  $wtDescribe = Get-CoopRepoDescribe
  $wtCheck = (Get-CoopRepoCheckLine).Line
  if (-not (Test-Path -LiteralPath (Join-Path $wtLinked '.git') -PathType Leaf)) { Ko 'fixture: a linked worktree has a .git file' }
  elseif (-not (Test-CoopGitCheckout $wtBase) -or -not (Test-CoopGitCheckout $wtLinked)) { Ko 'a clone and a linked worktree are git checkouts' }
  elseif ((Test-CoopGitCheckout $wtPlain) -or (Test-CoopGitCheckout $wtJunk)) { Ko 'a plain copy or a .git file that names no gitdir is not a git checkout' }
  elseif ($wtDescribe -cne 'v0.10.0') { Ko 'Get-CoopRepoDescribe works from a linked worktree' $wtDescribe }
  elseif ($wtCheck -like 'not a git checkout*') { Ko "update --check calls a linked worktree 'not a git checkout'" $wtCheck }
  else { Ok 'a linked worktree is a git checkout (helpers work from it); a plain copy or a gitdir-less .git file is not' }

  # 13. The doctor row (Get-CoopRepoDoctorRow): behind is a warn to update; a
  #     stranded state (diverged, hold) is a warn with its fix; else ok. doctor.ps1
  #     only dispatches it.
  $null = New-FixtureClone 'row-ahead'
  $rAhead = Get-CoopRepoDoctorRow
  $null = New-FixtureClone 'row-behind'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  $rBehind = Get-CoopRepoDoctorRow
  $null = New-FixtureClone 'row-diverged'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Add-FixtureCommit $script:CoopRoot 'local-work' 'local'
  $rDiverged = Get-CoopRepoDoctorRow
  $script:CoopRoot = Join-Path $t 'hold'
  $rHold = Get-CoopRepoDoctorRow
  if ($rAhead.Level -cne 'ok' -or $rAhead.Message -notlike 'coop-agent v0.10.0-2-g*(follows release tags via: coop update)') { Ko 'doctor row: ahead of every release is ok and names the describe' "$($rAhead.Level) $($rAhead.Message)" }
  elseif ($rBehind.Level -cne 'warn' -or $rBehind.Message -cne 'coop-agent is 1 commit(s) behind release v0.10.0' -or $rBehind.Hint -cne 'run: coop update') { Ko 'doctor row: behind names the release and coop update' "$($rBehind.Level) $($rBehind.Message) / $($rBehind.Hint)" }
  elseif ($rDiverged.Level -cne 'warn' -or -not $rDiverged.Message.Contains('release v0.10.0 does not contain') -or -not $rDiverged.Hint.StartsWith('set them aside and rejoin: ') -or -not $rDiverged.Hint.Contains('reset --keep v0.10.0')) { Ko 'doctor row: a diverged checkout is a warn with the fix as the hint' "$($rDiverged.Level) $($rDiverged.Message) / $($rDiverged.Hint)" }
  elseif ($rHold.Level -cne 'warn' -or -not $rHold.Message.Contains("held on branch 'hold'") -or -not $rHold.Hint.EndsWith('switch main')) { Ko 'doctor row: a hold is a warn with the fix as the hint' "$($rHold.Level) $($rHold.Message) / $($rHold.Hint)" }
  else { Ok 'doctor row: ok when current; warns behind, diverged and hold with the fix as the hint' }
  # 13b. The --check repo line (Get-CoopRepoCheckLine, #107): what step 1 would do,
  #      with the stranded fix as the hint; nothing moves.
  $null = New-FixtureClone 'check-ahead'
  $cAhead = Get-CoopRepoCheckLine
  $null = New-FixtureClone 'check-behind'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  $cBehind = Get-CoopRepoCheckLine
  $cBehindAt = Get-At
  $null = New-FixtureClone 'check-diverged'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.9.0')
  Add-FixtureCommit $script:CoopRoot 'local-work' 'local'
  $cDiverged = Get-CoopRepoCheckLine
  $script:CoopRoot = Join-Path $t 'hold'
  $cHold = Get-CoopRepoCheckLine
  $script:CoopRoot = Join-Path $t 'plain-copy'
  New-Item -ItemType Directory -Force -Path $script:CoopRoot | Out-Null
  $cPlain = Get-CoopRepoCheckLine
  if ($cAhead.Line -notlike 'v0.10.0-2-g*  no newer release' -or $cAhead.Hint) { Ko 'check line: ahead of every release has no newer release' "$($cAhead.Line) / $($cAhead.Hint)" }
  elseif ($cBehind.Line -cne 'v0.9.0  would move to release v0.10.0' -or $cBehind.Hint -or $cBehindAt -ne $C1) { Ko 'check line: behind names the release, and nothing moves' "$($cBehind.Line) / $($cBehind.Hint) / $cBehindAt" }
  elseif (-not $cDiverged.Line.Contains('release v0.10.0 does not contain') -or -not $cDiverged.Hint.StartsWith('set them aside and rejoin: ')) { Ko 'check line: the diverged state is named with its fix' "$($cDiverged.Line) / $($cDiverged.Hint)" }
  elseif (-not $cHold.Line.Contains("held on branch 'hold'")) { Ko 'check line: a hold is named' "$($cHold.Line)" }
  elseif ($cPlain.Line -cne 'not a git checkout: coop update never moves it') { Ko 'check line: a plain copy is named' "$($cPlain.Line)" }
  else { Ok '--check repo line: no newer release, would move to the release, or the stranded state with its fix; nothing moves' }
  $updatePs = [System.IO.File]::ReadAllText((Join-Path (Join-Path $root 'scripts') 'update.ps1'))
  if (-not $updatePs.Contains('$repoCheck = Get-CoopRepoCheckLine')) { Ko 'update.ps1 --check must print Get-CoopRepoCheckLine' } else { Ok 'update.ps1 --check prints the shared repo line' }

  # 13c. --check fetches before it reads the tags (Invoke-CoopRepoFetchOrigin): a
  #      release tagged on origin since this clone's last fetch is what --check
  #      reports, with nothing moved. A clone with no origin is left alone.
  $null = New-FixtureClone 'check-stale'
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.10.0')
  $tagger = Join-Path $t 'check-tagger'
  Invoke-FixtureGit @('clone', '-q', $script:Origin, $tagger)
  Add-FixtureCommit $tagger '0.11.0' 'VERSION'
  Invoke-FixtureGit @('-C', $tagger, 'tag', '-a', 'v0.11.0', '-m', 'v0.11.0')
  Invoke-FixtureGit @('-C', $tagger, 'push', '-q', 'origin', 'main', 'v0.11.0')
  $cStaleBefore = Get-CoopRepoCheckLine
  $fetched = Invoke-CoopRepoFetchOrigin
  $cStaleAfter = Get-CoopRepoCheckLine
  $cStaleAt = Get-At
  $cStaleStatus = (Get-FixtureGit @('-C', $script:CoopRoot, 'status', '--porcelain'))
  if ($cStaleBefore.Line -cne 'v0.10.0  no newer release') { Ko 'check line before the fetch reads the local tags only' "$($cStaleBefore.Line)" }
  elseif (-not $fetched -or $cStaleAfter.Line -cne 'v0.10.0  would move to release v0.11.0') { Ko 'check line after Invoke-CoopRepoFetchOrigin names the release tagged since the last fetch' "$fetched / $($cStaleAfter.Line)" }
  elseif ($cStaleAt -ne $C2 -or $cStaleStatus) { Ko 'the fetch must move nothing and dirty nothing' "$cStaleAt / $cStaleStatus" }
  else { Ok '--check fetches first: a release tagged since the last fetch is reported, nothing moves' }
  $script:CoopRoot = Join-Path $t 'check-no-origin'
  Invoke-FixtureGit @('init', '-q', $script:CoopRoot)
  if (Invoke-CoopRepoFetchOrigin) { Ko 'a checkout with no origin remote must not report a fetch' } else { Ok 'no origin remote: Invoke-CoopRepoFetchOrigin is a quiet no-op' }
  $script:CoopRoot = Join-Path $t 'check-bad-origin'
  Invoke-FixtureGit @('clone', '-q', $script:Origin, $script:CoopRoot)
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'remote', 'set-url', 'origin', (Join-Path $t 'no-such-origin.git'))
  $badOut = Invoke-Captured { $script:badFetched = Invoke-CoopRepoFetchOrigin }
  if ($script:badFetched -or -not $badOut.Contains('could not fetch from origin')) { Ko 'an unreachable origin warns and continues with the local tags' "$($script:badFetched) / $badOut" }
  else { Ok 'unreachable origin: --check warns and reads the releases already on the machine' }
  if (-not $updatePs.Contains('$null = Invoke-CoopRepoFetchOrigin') -or ($updatePs.IndexOf('$null = Invoke-CoopRepoFetchOrigin') -gt $updatePs.IndexOf('$repoCheck = Get-CoopRepoCheckLine'))) { Ko 'update.ps1 --check must fetch (Invoke-CoopRepoFetchOrigin) before the repo line' } else { Ok 'update.ps1 --check fetches before the repo line' }
  # 13d. --check reads the TARGET release's pins (Get-CoopFleetPlanAtRelease, #618):
  #      a clone behind a release whose manifest changed one pin forecasts drift
  #      for that pin only, from `git show` on the tag; HEAD and the tracked files
  #      stay put, the manifest readers point back at the checkout's own manifest
  #      afterwards, and a tag without a manifest gives $null (the caller then says
  #      it shows the current pins).
  function New-FixtureManifest([string]$Pi, [string]$B) {
    return '{"schema_version":1,"pi":{"package":"@earendil-works/pi-coding-agent","version":"' + $Pi + '"},"extensions":{},"python_tools":{"tool-a":"1.0.0","tool-b":"' + $B + '","ms-fabric-cli":"0.5.0"},"npm_tools":{"@microsoft/powerbi-report-authoring-cli":"3.0.0"}}' + "`n"
  }
  $pinOrigin = Join-Path $t 'pins-origin.git'
  $pinSeed = Join-Path $t 'pins-seed'
  Invoke-FixtureGit @('init', '-q', '--bare', $pinOrigin)
  Invoke-FixtureGit @('-C', $pinOrigin, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  Invoke-FixtureGit @('init', '-q', $pinSeed)
  Invoke-FixtureGit @('-C', $pinSeed, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  Add-FixtureCommit $pinSeed 'p0' 'README'
  Invoke-FixtureGit @('-C', $pinSeed, 'tag', 'v0.0.9')  # a release-shaped tag with no manifest at all
  New-Item -ItemType Directory -Force -Path (Join-Path $pinSeed 'config') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $pinSeed 'config\release-manifest.json'), (New-FixtureManifest '1.5.2' '2.0.0'))
  Invoke-FixtureGit @('-C', $pinSeed, 'add', 'config')
  Add-FixtureCommit $pinSeed 'p1' 'f1' '0.1.0'; Invoke-FixtureGit @('-C', $pinSeed, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0')
  [System.IO.File]::WriteAllText((Join-Path $pinSeed 'config\release-manifest.json'), (New-FixtureManifest '1.7.0' '2.1.0'))
  Invoke-FixtureGit @('-C', $pinSeed, 'add', 'config')
  Add-FixtureCommit $pinSeed 'p2' 'f2' '0.2.0'; Invoke-FixtureGit @('-C', $pinSeed, 'tag', '-a', 'v0.2.0', '-m', 'v0.2.0')
  Invoke-FixtureGit @('-C', $pinSeed, 'push', '-q', $pinOrigin, 'main', '--tags')
  $null = New-FixtureClone 'pins-behind' @() $pinOrigin
  Invoke-FixtureGit @('-C', $script:CoopRoot, 'reset', '-q', '--hard', 'v0.1.0')
  $pinsAt = Get-At
  $pinsCheck = Get-CoopRepoCheckLine
  $priorManifestPath = $script:CoopReleaseManifest
  $priorManifestEnv = $env:COOP_RELEASE_MANIFEST
  $targetPlan = Get-CoopFleetPlanAtRelease -Tag $pinsCheck.Target
  $noManifestPlan = Get-CoopFleetPlanAtRelease -Tag 'v0.0.9'
  $noTagPlan = Get-CoopFleetPlanAtRelease -Tag 'v9.9.9'
  # Checked HERE, before this test points the readers anywhere itself: the function's
  # own finally must have put them back.
  if ($script:CoopReleaseManifest -cne $priorManifestPath -or $env:COOP_RELEASE_MANIFEST -cne $priorManifestEnv) { Ko 'Get-CoopFleetPlanAtRelease must point the manifest readers back at the checkout manifest itself' "$($script:CoopReleaseManifest) / $($env:COOP_RELEASE_MANIFEST)" }
  else { Ok 'Get-CoopFleetPlanAtRelease puts the manifest readers back itself' }
  # The checkout's own manifest at v0.1.0 is what $PLAN would read before the move.
  $env:COOP_RELEASE_MANIFEST = Join-Path $script:CoopRoot 'config\release-manifest.json'
  $script:CoopReleaseManifest = $env:COOP_RELEASE_MANIFEST
  $currentPlan = Get-CoopFleetPlan
  $script:CoopReleaseManifest = $priorManifestPath
  if ($null -eq $priorManifestEnv) { Remove-Item Env:\COOP_RELEASE_MANIFEST -ErrorAction SilentlyContinue } else { $env:COOP_RELEASE_MANIFEST = $priorManifestEnv }
  $pinsAfter = Get-At
  $pinsStatus = (Get-FixtureGit @('-C', $script:CoopRoot, 'status', '--porcelain'))
  $targetB = @($targetPlan.PythonTools | Where-Object { $_.Name -ceq 'tool-b' })
  $targetA = @($targetPlan.PythonTools | Where-Object { $_.Name -ceq 'tool-a' })
  $currentB = @($currentPlan.PythonTools | Where-Object { $_.Name -ceq 'tool-b' })
  if ($pinsCheck.Target -cne 'v0.2.0' -or $pinsCheck.Line -cne 'v0.1.0  would move to release v0.2.0') { Ko 'check line: Target names the release the repo row forecasts' "$($pinsCheck.Target) / $($pinsCheck.Line)" }
  elseif ($null -eq $targetPlan -or $targetPlan.PiPin -cne '1.7.0' -or $targetB.Count -ne 1 -or $targetB[0].Pin -cne '2.1.0' -or $targetA.Count -ne 1 -or $targetA[0].Pin -cne '1.0.0') { Ko 'the target plan carries the release v0.2.0 pins (pi 1.7.0, tool-b 2.1.0, tool-a 1.0.0)' ($targetPlan | Out-String) }
  elseif ($currentPlan.PiPin -cne '1.5.2' -or $currentB[0].Pin -cne '2.0.0') { Ko 'fixture: the checkout manifest at v0.1.0 pins pi 1.5.2 and tool-b 2.0.0' ($currentPlan | Out-String) }
  elseif ((Coop-ManifestStatus -Installed '1.5.2' -Expected $targetPlan.PiPin) -ceq (Coop-ManifestStatus -Installed '1.5.2' -Expected '1.5.2')) { Ko 'an installed pi 1.5.2 must read as drift against the target pin 1.7.0' }
  elseif ((Coop-ManifestStatus -Installed '1.0.0' -Expected $targetA[0].Pin) -cne (Coop-ManifestStatus -Installed '1.0.0' -Expected '1.0.0')) { Ko 'the unchanged pin tool-a 1.0.0 must still read as matched against the target' }
  elseif ($null -ne $noManifestPlan -or $null -ne $noTagPlan) { Ko 'a tag with no manifest, or no such tag, gives $null (the caller shows the current pins)' }
  elseif ($pinsAt -ne $pinsAfter -or $pinsStatus) { Ko 'reading the target manifest must move nothing and dirty nothing' "$pinsAt / $pinsAfter / $pinsStatus" }
  elseif ($script:CoopReleaseManifest -cne $priorManifestPath -or $env:COOP_RELEASE_MANIFEST -cne $priorManifestEnv) { Ko 'the manifest readers must point back at the checkout manifest afterwards' "$($script:CoopReleaseManifest) / $($env:COOP_RELEASE_MANIFEST)" }
  else { Ok '--check reads the target release pins from the tag: drift only for the changed pin, nothing moved, readers restored' }
  if (-not $updatePs.Contains('$targetPlan = Get-CoopFleetPlanAtRelease -Tag $repoCheck.Target') -or -not $updatePs.Contains('$checkPlan = $targetPlan') -or ($updatePs.IndexOf('Get-CoopFleetPlanAtRelease') -gt $updatePs.IndexOf('$piExp = $checkPlan.PiPin'))) { Ko 'update.ps1 --check must render the target release plan (Get-CoopFleetPlanAtRelease) when the repo row forecasts a move' } else { Ok 'update.ps1 --check renders the target release plan when the repo row forecasts a move' }

  # 13e. The real scripts/update.ps1 --check, run in a child PowerShell from a clone
  #      behind a release (#618 review): the expected column holds the target
  #      release's pins, --no-fabric drops the Fabric CLI row, --edge does not claim a
  #      release move, a release whose manifest is not a manifest falls back to the
  #      checkout's pins and says so, and no temp manifest is left behind.
  #      Get-CoopFleetPlanAtRelease gives $null for whitespace, null, [], {}, a
  #      scalar or an object without pi.version, and reads a manifest with a BOM.
  function New-RunManifest([string]$Pi, [string]$B, [string]$Npm) {
    return '{"schema_version":1,"pi":{"package":"@earendil-works/pi-coding-agent","version":"' + $Pi + '"},"extensions":{},"python_tools":{"tool-a":"1.0.0","tool-b":"' + $B + '","ms-fabric-cli":"0.5.0"},"npm_tools":{"@microsoft/powerbi-report-authoring-cli":"' + $Npm + '"}}' + "`n"
  }
  # The expected column of one --check row ('' when the row is not printed).
  function Get-ExpectedPin([string]$Out, [string]$Row) {
    foreach ($l in ($Out -split "`r?`n")) { if ($l.TrimStart().StartsWith($Row + ' ') -and $l -match ' expected (\S+)') { return $Matches[1] } }
    return ''
  }
  function Invoke-UpdateCheck([string[]]$Flags) {
    $ErrorActionPreference = 'Continue'
    $PSNativeCommandUseErrorActionPreference = $false
    return ((& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path (Join-Path $script:runClone 'scripts') 'update.ps1') @Flags 2>$null) | Out-String)
  }
  $runSaved = Save-Env @('COOP_RELEASE_MANIFEST', 'COOP_ROOT', 'COOP_VERSION', 'TEMP', 'TMP', 'TMPDIR')
  try {
    $runOrigin = Join-Path $t 'run-origin.git'
    $runSeed = Join-Path $t 'run-seed'
    $runTmp = Join-Path $t 'run-tmp'
    Invoke-FixtureGit @('init', '-q', '--bare', $runOrigin)
    Invoke-FixtureGit @('-C', $runOrigin, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    Invoke-FixtureGit @('init', '-q', $runSeed)
    Invoke-FixtureGit @('-C', $runSeed, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    New-Item -ItemType Directory -Force -Path (Join-Path $runSeed 'lib'), (Join-Path $runSeed 'scripts'), (Join-Path $runSeed 'config'), $runTmp | Out-Null
    Copy-Item -LiteralPath (Join-Path (Join-Path $root 'lib') 'common.ps1') -Destination (Join-Path $runSeed 'lib')
    Copy-Item -LiteralPath (Join-Path (Join-Path $root 'scripts') 'update.ps1') -Destination (Join-Path $runSeed 'scripts')
    $runManifest = Join-Path (Join-Path $runSeed 'config') 'release-manifest.json'
    [System.IO.File]::WriteAllText($runManifest, (New-RunManifest '1.5.2' '2.0.0' '3.0.0'))
    Invoke-FixtureGit @('-C', $runSeed, 'add', '-A')
    Add-FixtureCommit $runSeed 'r1' 'f1' '0.1.0'; Invoke-FixtureGit @('-C', $runSeed, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0')
    [System.IO.File]::WriteAllText($runManifest, (New-RunManifest '1.7.0' '2.1.0' '3.1.0'))
    Invoke-FixtureGit @('-C', $runSeed, 'add', '-A')
    Add-FixtureCommit $runSeed 'r2' 'f2' '0.2.0'; Invoke-FixtureGit @('-C', $runSeed, 'tag', '-a', 'v0.2.0', '-m', 'v0.2.0')
    # Tags that are not release-shaped (no forecast names them), each on a side commit.
    $junk = [ordered]@{ 'junk-ws' = " `n"; 'junk-null' = "null`n"; 'junk-array' = "[]`n"; 'junk-empty' = "{}`n"; 'junk-scalar' = "42`n"; 'junk-nopi' = "{`"schema_version`":1}`n"; 'junk-nullschema' = "{`"schema_version`":null,`"pi`":{`"version`":`"1.0.0`"}}`n"; 'junk-wsversion' = "{`"schema_version`":1,`"pi`":{`"version`":`"   `"}}`n" }
    foreach ($name in @($junk.Keys)) {
      Invoke-FixtureGit @('-C', $runSeed, 'checkout', '-q', '--detach', 'v0.2.0')
      [System.IO.File]::WriteAllText($runManifest, $junk[$name])
      Invoke-FixtureGit @('-C', $runSeed, 'commit', '-q', '-a', '-m', $name)
      Invoke-FixtureGit @('-C', $runSeed, 'tag', $name)
    }
    Invoke-FixtureGit @('-C', $runSeed, 'checkout', '-q', '--detach', 'v0.2.0')
    [System.IO.File]::WriteAllText($runManifest, (New-RunManifest '1.8.0' '2.2.0' '3.2.0'), (New-Object System.Text.UTF8Encoding $true))
    Invoke-FixtureGit @('-C', $runSeed, 'commit', '-q', '-a', '-m', 'bom')
    Invoke-FixtureGit @('-C', $runSeed, 'tag', 'bom-ok')
    # A manifest with non-ASCII UTF-8 (no BOM): it must come back unchanged.
    $utf8Pin = '1.9.0-r' + [char]0x00E9 + [char]0x4E2D
    Invoke-FixtureGit @('-C', $runSeed, 'checkout', '-q', '--detach', 'v0.2.0')
    [System.IO.File]::WriteAllText($runManifest, (New-RunManifest $utf8Pin '2.2.0' '3.2.0'), (New-Object System.Text.UTF8Encoding $false))
    Invoke-FixtureGit @('-C', $runSeed, 'commit', '-q', '-a', '-m', 'utf8')
    Invoke-FixtureGit @('-C', $runSeed, 'tag', 'utf8-ok')
    Invoke-FixtureGit @('-C', $runSeed, 'checkout', '-q', 'main')
    Invoke-FixtureGit @('-C', $runSeed, 'push', '-q', $runOrigin, 'main', '--tags')
    $script:runClone = New-FixtureClone 'run-behind' @() $runOrigin
    Invoke-FixtureGit @('-C', $script:runClone, 'reset', '-q', '--hard', 'v0.1.0')
    # The child resolves its own root and manifest; temp files land in $runTmp.
    Remove-Item Env:\COOP_RELEASE_MANIFEST, Env:\COOP_ROOT, Env:\COOP_VERSION -ErrorAction SilentlyContinue
    $env:TEMP = $runTmp; $env:TMP = $runTmp; $env:TMPDIR = $runTmp

    $junkPlans = @(foreach ($name in @($junk.Keys)) { if ($null -ne (Get-CoopFleetPlanAtRelease -Tag $name)) { $name } })
    $bomPlan = Get-CoopFleetPlanAtRelease -Tag 'bom-ok'
    # The same reads with stdout decoding forced to Latin-1, as on Windows
    # PowerShell 5.1 with no console (the code page stays ANSI/OEM there): the read
    # must not depend on [Console]::OutputEncoding on any host.
    $priorOut = $null
    $changedOut = $false
    try {
      try {
        $priorOut = [Console]::OutputEncoding
        [Console]::OutputEncoding = [System.Text.Encoding]::GetEncoding('iso-8859-1')
        $changedOut = $true
      } catch {
        # Windows PowerShell 5.1 with no console handle: SetConsoleOutputCP throws
        # and the encoding is already the non-UTF-8 ANSI/OEM page, so the reads
        # below still run against the code page this test is about.
      }
      $bomPlanLatin = Get-CoopFleetPlanAtRelease -Tag 'bom-ok'
      $utf8Plan = Get-CoopFleetPlanAtRelease -Tag 'utf8-ok'
    } finally {
      if ($changedOut -and $null -ne $priorOut) { try { [Console]::OutputEncoding = $priorOut } catch { $null = $_ } }
    }
    if ($junkPlans.Count -gt 0) { Ko 'a tag whose manifest is whitespace, null, [], {}, a scalar or lacks pi.version must give $null, not an empty plan' ($junkPlans -join ', ') }
    else { Ok 'Get-CoopFleetPlanAtRelease: whitespace, null, [], {}, a scalar or no pi.version gives $null' }
    if ($null -eq $bomPlan -or $bomPlan.PiPin -cne '1.8.0') { Ko 'a tag manifest with a UTF-8 BOM must still be read (pi 1.8.0)' ($bomPlan | Out-String) }
    else { Ok 'Get-CoopFleetPlanAtRelease reads a tag manifest that starts with a UTF-8 BOM' }
    if ($null -eq $utf8Plan -or $utf8Plan.PiPin -cne $utf8Pin -or $null -eq $bomPlanLatin -or $bomPlanLatin.PiPin -cne '1.8.0') { Ko 'tag manifests with non-ASCII UTF-8 or a BOM must read unchanged whatever the console encoding' (($utf8Plan | Out-String) + ($bomPlanLatin | Out-String)) }
    else { Ok 'Get-CoopFleetPlanAtRelease round-trips non-ASCII UTF-8 and a BOM whatever the console encoding' }

    $outTarget = Invoke-UpdateCheck @('--check')
    $outNoFabric = Invoke-UpdateCheck @('--check', '--no-fabric')
    $outEdge = Invoke-UpdateCheck @('--check', '--edge')
    # A newer release whose manifest is only whitespace: --check must say it cannot
    # read it and keep this checkout's pins.
    [System.IO.File]::WriteAllText($runManifest, " `n")
    Invoke-FixtureGit @('-C', $runSeed, 'add', '-A')
    Add-FixtureCommit $runSeed 'r3' 'f3' '0.3.0'; Invoke-FixtureGit @('-C', $runSeed, 'tag', '-a', 'v0.3.0', '-m', 'v0.3.0')
    Invoke-FixtureGit @('-C', $runSeed, 'push', '-q', $runOrigin, 'main', 'v0.3.0')
    $outUnreadable = Invoke-UpdateCheck @('--check')
    $leftover = @(Get-ChildItem -LiteralPath $runTmp -Filter 'coop-manifest-*.json' -ErrorAction SilentlyContinue)
    $runAt = Get-FixtureGit @('-C', $script:runClone, 'describe', '--tags')

    $pi = 'pi (@earendil-works/pi-coding-agent)'
    $npm = '@microsoft/powerbi-report-authoring-cli'
    if (-not $outTarget.Contains('release v0.2.0 (the release this update would move to)') -or (Get-ExpectedPin $outTarget $pi) -cne '1.7.0' -or (Get-ExpectedPin $outTarget 'tool-b') -cne '2.1.0' -or (Get-ExpectedPin $outTarget 'tool-a') -cne '1.0.0' -or (Get-ExpectedPin $outTarget 'ms-fabric-cli') -cne '0.5.0' -or (Get-ExpectedPin $outTarget $npm) -cne '3.1.0') { Ko 'update.ps1 --check on a clone behind v0.2.0 must name v0.2.0 and expect its pins (pi 1.7.0, tool-b 2.1.0, npm 3.1.0)' $outTarget }
    else { Ok 'update.ps1 --check (run for real) names the target release and expects its pins' }
    if ((Get-ExpectedPin $outNoFabric 'ms-fabric-cli') -or (Get-ExpectedPin $outNoFabric $pi) -cne '1.7.0' -or (Get-ExpectedPin $outNoFabric 'tool-b') -cne '2.1.0') { Ko 'update.ps1 --check --no-fabric must drop the Fabric CLI row and still expect the target pins' $outNoFabric }
    else { Ok 'update.ps1 --check --no-fabric drops the Fabric CLI row and expects the target pins' }
    if ($outEdge.Contains('the release this update would move to') -or -not $outEdge.Contains('--edge follows the head of main and the newest upstream versions, not a release')) { Ko 'update.ps1 --check --edge must say it follows main and upstream latest, not claim a release move' $outEdge }
    else { Ok 'update.ps1 --check --edge says it follows main and upstream latest instead of claiming a release move' }
    if (-not $outUnreadable.Contains('the manifest of release v0.3.0 could not be read') -or (Get-ExpectedPin $outUnreadable $pi) -cne '1.5.2' -or (Get-ExpectedPin $outUnreadable 'tool-b') -cne '2.0.0') { Ko 'update.ps1 --check must say a release manifest it cannot read is unreadable and keep the checkout pins (pi 1.5.2)' $outUnreadable }
    else { Ok 'update.ps1 --check: an unreadable release manifest is named and the checkout pins are kept' }
    if ($leftover.Count -gt 0) { Ko 'no coop-manifest-*.json temp file may be left behind' (($leftover | ForEach-Object { $_.Name }) -join ', ') }
    elseif ($runAt -cne 'v0.1.0') { Ko 'update.ps1 --check must not move the checkout' $runAt }
    else { Ok 'update.ps1 --check leaves no temp manifest and does not move the checkout' }
  } finally {
    Restore-Env $runSaved
  }

  $doctorPs = [System.IO.File]::ReadAllText((Join-Path (Join-Path $root 'scripts') 'doctor.ps1'))
  if (-not $doctorPs.Contains('$repoRow = Get-CoopRepoDoctorRow') -or -not $doctorPs.Contains('if ($repoRow.Level -ceq ''ok'') { D-Ok $repoRow.Message } else { D-Warn $repoRow.Message $repoRow.Hint }')) { Ko 'doctor.ps1 must dispatch Get-CoopRepoDoctorRow: ok, else warn with the hint' }
  else { Ok 'doctor.ps1 dispatches the shared repo row' }
}
catch {
  Ko "fixture error: $($_.Exception.Message)"
}
finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}

exit $fail
