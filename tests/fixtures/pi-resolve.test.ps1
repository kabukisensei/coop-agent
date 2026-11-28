#!/usr/bin/env pwsh
# Launch process starts kept down without changing answers (OPT-1, OPT-4), in
# this process against lib/common.ps1, on stubs only:
#   1. Get-CoopPiVersion reads the version of npm's own `pi` link from its
#      package.json (no node start); a stub `pi` on PATH is still asked.
#   2. Get-CoopPiEntry finds Pi under npm_config_prefix without npm, and under a
#      custom prefix only `npm root -g` knows, by asking npm once.
#   3. Get-CoopPython asks `--version` once per PATH; a new PATH or
#      Reset-CoopPythonCache asks again.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-pi-resolve-' + [guid]::NewGuid().ToString('N'))
$saved = Save-Env @('PATH', 'npm_config_prefix', 'APPDATA')
try {
  New-Item -ItemType Directory -Force -Path $t | Out-Null
  . (Join-Path $root 'lib\common.ps1')
  $env:npm_config_prefix = $null
  $env:APPDATA = (Join-Path $t 'appdata')
  $basePath = $saved['PATH']

  # An npm global prefix with Pi in it, laid out as npm does on this platform.
  $prefix = Join-Path $t 'prefix'
  $pkg = if ($isWindowsHost) { Join-Path $prefix 'node_modules\@earendil-works\pi-coding-agent' } else { Join-Path $prefix 'lib\node_modules\@earendil-works\pi-coding-agent' }
  New-Item -ItemType Directory -Force -Path (Join-Path $pkg 'dist') | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $pkg 'package.json'), '{"name":"@earendil-works/pi-coding-agent","version":"7.8.9","bin":{"pi":"dist/cli.js"}}')
  # Run, it would print another version: the answer shows which path was taken.
  [System.IO.File]::WriteAllText((Join-Path $pkg 'dist\cli.js'), "#!/bin/sh`necho 'pi 0.0.1'`n")
  if ($isWindowsHost) {
    Write-Shim -Dir $prefix -Name 'pi' -Sh "exec `"`$(dirname `"`$0`")/node_modules/@earendil-works/pi-coding-agent/dist/cli.js`" `"`$@`"" -Cmd "echo pi 0.0.1 & rem `"%~dp0\node_modules\@earendil-works\pi-coding-agent\dist\cli.js`" %*"
    $shimBin = $prefix
  } else {
    & $chmod +x (Join-Path $pkg 'dist\cli.js')
    $shimBin = Join-Path $prefix 'bin'
    New-Item -ItemType Directory -Force -Path $shimBin | Out-Null
    & ln -s '../lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js' (Join-Path $shimBin 'pi')
  }
  $env:PATH = $shimBin + $sep + $basePath
  $found = Get-CoopPiShimPackage
  if ($found -and ([System.IO.Path]::GetFullPath($found) -eq [System.IO.Path]::GetFullPath($pkg))) { Ok "npm's own pi link is recognised" } else { Ko "npm's pi link not recognised: '$found'" }
  $v = Get-CoopPiVersion
  if ($v -eq '7.8.9') { Ok "npm's pi: the version comes from package.json, no node start" } else { Ko "npm's pi version: '$v'" }

  $stubBin = Join-Path $t 'stub'
  New-Item -ItemType Directory -Force -Path $stubBin | Out-Null
  Write-Shim -Dir $stubBin -Name 'pi' -Sh 'echo "pi 9.9.9"' -Cmd 'echo pi 9.9.9'
  $env:PATH = $stubBin + $sep + $shimBin + $sep + $basePath
  if (-not (Get-CoopPiShimPackage)) { Ok 'a stub pi is not taken for npm''s link' } else { Ko 'a stub pi was taken for npm''s link' }
  $v = Get-CoopPiVersion
  if ($v -eq '9.9.9') { Ok 'a stub pi on PATH is still asked (pi --version)' } else { Ko "stub pi version: '$v'" }

  # Get-CoopPiEntry: npm_config_prefix answers without npm; a custom prefix asks npm once.
  $npmBin = Join-Path $t 'npm-bin'
  $npmLog = Join-Path $t 'npm.log'
  New-Item -ItemType Directory -Force -Path $npmBin | Out-Null
  $npmRoot = Split-Path -Parent (Split-Path -Parent $pkg)
  Write-Shim -Dir $npmBin -Name 'npm' -Sh "echo npm >> '$npmLog'; echo '$npmRoot'" -Cmd "echo npm>>`"$npmLog`"& echo $npmRoot"
  $env:PATH = $npmBin + $sep + $basePath
  $want = [System.IO.Path]::GetFullPath((Join-Path $pkg 'dist\cli.js'))
  $entry = Get-CoopPiEntry
  $calls = if (Test-Path -LiteralPath $npmLog) { @(Get-Content -LiteralPath $npmLog).Count } else { 0 }
  if ($entry -eq $want -and $calls -eq 1) { Ok 'a custom prefix only npm knows: found through one `npm root -g`' } else { Ko "custom prefix: entry '$entry', npm calls $calls" }
  Remove-Item -LiteralPath $npmLog -Force -ErrorAction SilentlyContinue
  $env:npm_config_prefix = $prefix
  $entry = Get-CoopPiEntry
  $calls = if (Test-Path -LiteralPath $npmLog) { @(Get-Content -LiteralPath $npmLog).Count } else { 0 }
  if ($entry -eq $want -and $calls -eq 0) { Ok 'npm_config_prefix: found without starting npm' } else { Ko "npm_config_prefix: entry '$entry', npm calls $calls" }
  $env:npm_config_prefix = $null

  # Get-CoopPython: once per PATH.
  $pyBin = Join-Path $t 'py-bin'
  $pyLog = Join-Path $t 'py.log'
  New-Item -ItemType Directory -Force -Path $pyBin | Out-Null
  Write-Shim -Dir $pyBin -Name 'python3' -Sh "echo py >> '$pyLog'; echo 'Python 3.12.1'" -Cmd "echo py>>`"$pyLog`"& echo Python 3.12.1"
  $pyCalls = { if (Test-Path -LiteralPath $pyLog) { @(Get-Content -LiteralPath $pyLog).Count } else { 0 } }
  $env:PATH = $pyBin + $sep + $basePath
  Reset-CoopPythonCache
  $a = Get-CoopPython; $b = Get-CoopPython
  if ($a -and $a -eq $b -and (& $pyCalls) -eq 1) { Ok 'Get-CoopPython asks --version once per PATH' } else { Ko "python cache: '$a' '$b', calls $(& $pyCalls)" }
  $before = & $pyCalls
  $env:PATH = $pyBin + $sep + $basePath + $sep + $t
  $c = Get-CoopPython; $null = Get-CoopPython
  if ($c -eq $a -and (& $pyCalls) -eq $before + 1) { Ok 'a changed PATH is asked again, once' } else { Ko "changed PATH: calls $before -> $(& $pyCalls)" }
  $env:PATH = $pyBin + $sep + $basePath
  $before = & $pyCalls
  $null = Get-CoopPython
  Reset-CoopPythonCache
  $null = Get-CoopPython
  if ((& $pyCalls) -eq $before + 2) { Ok 'Reset-CoopPythonCache asks again on the same PATH' } else { Ko "reset: calls $before -> $(& $pyCalls)" }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
