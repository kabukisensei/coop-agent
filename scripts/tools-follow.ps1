#!/usr/bin/env pwsh
#
# scripts/tools-follow.ps1 - the worker that brings this account's tools to the
# package's pins on a machine install (lib/common.ps1, "This account's tools
# follow the package"; F3; the dev VM, 2026-12-02). A launch starts it detached
# (Start-CoopToolsFollowAtLaunch) once Pi or the window is up, in the built-in
# Windows PowerShell, hidden, below normal priority, when the account's tools are
# behind the package. It runs Invoke-CoopToolsFollowRun: the fleet plan's pipx
# tools and the Microsoft Fabric CLI with its runtime libraries (the account's
# own tools; Pi and the npm authoring tools are the package's), each through the
# same convergence function `coop install` and `coop update` run (a component at
# its pin is an offline no-op; exact pins only), records
# <profile>\desktop\tools-follow.json and appends to
# <profile>\logs\tools-follow.log; the next launch tells the outcome. Running it
# by hand is harmless: `coop update` does the same work with a console, and on
# an account the window's first launch has not set up yet it does nothing and
# says first-run (that launch installs everything once; a record from here would
# make it take a sync for that setup).
#
# Loads lib/common.ps1 and nothing else: scripts\auto-update.ps1 is standalone
# and its Get-CoopFileSha256 (Get-FileHash, which a Windows PowerShell 5.1 that
# inherited pwsh 7's PSModulePath cannot load) would replace the library's.
# Windows PowerShell 5.1 syntax. Dot-sourcing this file runs nothing.
param([switch]$Run)

if ($MyInvocation.InvocationName -ne '.') {
  if (-not $Run) {
    Write-Output 'usage: tools-follow.ps1 -Run   (a coop launch starts this by itself; coop update does the same work now)'
    exit 2
  }
  # Continue, not Stop: the convergence functions redirect native stderr, which
  # under Stop is a terminating error on Windows PowerShell 5.1.
  $ErrorActionPreference = 'Continue'
  . (Join-Path $PSScriptRoot '../lib/common.ps1')
  $result = Invoke-CoopToolsFollowRun
  Write-Output "coop tools follow: $result"
  exit 0
}
