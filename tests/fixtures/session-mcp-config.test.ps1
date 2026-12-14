#!/usr/bin/env pwsh
# A coop session never rewrites the managed MCP config. The file says which
# environment (dev, test or production) every SQL call reaches, and a session
# can edit the .coop/project.yml it is generated from, so `coop sync` or
# `coop onboard` run from a session could relabel production as dev. From a
# session (bin/coop.ps1: $script:CoopFromSession) those commands still run, and
# so do update, install and doctor, but the config is left as it is:
#   1. Update-CoopManagedMcpConfig returns 'kept' and writes nothing while
#      COOP_KEEP_MCP_CONFIG is set, and generates the file without it.
#   2. `coop onboard` from a session saves the profile, says the config was left
#      as it is, and writes no mcp-adapter.json; from a person's own terminal it
#      writes one.
# Offline, no real home.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$coop = Join-Path $root 'bin\coop.ps1'
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-session-mcp-' + [guid]::NewGuid().ToString('N'))
$sessionVars = @('PI_CODING_AGENT_DIR', 'COOP_MCP_CONFIG', 'COOP_PROJECT_YML', 'COOP_FABRIC_MCP_TOKEN')
$saved = Save-Env (@('HOME', 'USERPROFILE', 'COOP_DIR', 'COOP_AGENT_DIR', 'COOP_NO_ISOLATE', 'COOP_KEEP_MCP_CONFIG', 'COOP_AZ_BIN', 'NO_COLOR') + $sessionVars)

# `coop onboard --json` with the two answers it asks for (a name, the platform).
function Invoke-Onboard([string]$Name) {
  $stdin = Join-Path $t ($Name + '-in.txt')
  $stdout = Join-Path $t ($Name + '-out.txt')
  $stderr = Join-Path $t ($Name + '-err.txt')
  [System.IO.File]::WriteAllText($stdin, "Session Tester`n1`n", $utf8)
  $p = Start-Process -FilePath $psExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $coop + '"'), 'onboard', '--json') -WorkingDirectory $t -PassThru -NoNewWindow -RedirectStandardInput $stdin -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $null = $p.Handle
  $p.WaitForExit()
  return @{ Exit = $p.ExitCode; Err = [System.IO.File]::ReadAllText($stderr) }
}

try {
  New-Item -ItemType Directory -Force -Path $t, (Join-Path $t 'home') | Out-Null
  $env:HOME = Join-Path $t 'home'
  $env:USERPROFILE = $env:HOME
  $env:NO_COLOR = '1'
  $env:COOP_AZ_BIN = Join-Path $t 'missing-az'
  Remove-Item Env:COOP_NO_ISOLATE, Env:COOP_KEEP_MCP_CONFIG -ErrorAction SilentlyContinue
  foreach ($n in $sessionVars) { Remove-Item ('Env:' + $n) -ErrorAction SilentlyContinue }

  # --- 1. The one writer keeps the file while the variable is set -------------
  $env:COOP_DIR = Join-Path $t 'unit'
  $env:COOP_AGENT_DIR = Join-Path $t 'unit-agent'
  New-Item -ItemType Directory -Force -Path $env:COOP_DIR, $env:COOP_AGENT_DIR | Out-Null
  . (Join-Path $root 'lib\common.ps1')
  $unitOut = Join-Path $env:COOP_AGENT_DIR 'mcp-adapter.json'
  $env:COOP_KEEP_MCP_CONFIG = '1'
  $kept = Update-CoopManagedMcpConfig -OutputPath $unitOut -ProjectCwd $t -Quiet
  if ($kept -eq 'kept' -and -not (Test-Path -LiteralPath $unitOut)) { Ok 'Update-CoopManagedMcpConfig keeps the config while COOP_KEEP_MCP_CONFIG is set' }
  else { Ko "Update-CoopManagedMcpConfig returned '$kept' with COOP_KEEP_MCP_CONFIG set (file written: $(Test-Path -LiteralPath $unitOut))" }
  Remove-Item Env:COOP_KEEP_MCP_CONFIG -ErrorAction SilentlyContinue
  $written = Update-CoopManagedMcpConfig -OutputPath $unitOut -ProjectCwd $t -Quiet
  if ($written -eq 'ok' -and (Test-Path -LiteralPath $unitOut -PathType Leaf)) { Ok 'and generates it without the variable' }
  else { Ko "Update-CoopManagedMcpConfig returned '$written' without the variable (file written: $(Test-Path -LiteralPath $unitOut))" }

  # --- 2. coop onboard from a session, then from a person's own terminal ------
  $env:COOP_DIR = Join-Path $t 'session'
  $env:COOP_AGENT_DIR = Join-Path $t 'session-agent'
  $env:PI_CODING_AGENT_DIR = $env:COOP_AGENT_DIR    # what Pi hands every tool it runs
  New-Item -ItemType Directory -Force -Path $env:COOP_DIR, $env:COOP_AGENT_DIR | Out-Null
  $session = Invoke-Onboard 'session'
  $sessionConfig = Join-Path $env:COOP_AGENT_DIR 'mcp-adapter.json'
  if ($session.Exit -eq 0 -and (Test-Path -LiteralPath (Join-Path $env:COOP_DIR '.coop\user.json') -PathType Leaf)) { Ok 'coop onboard from a session still saves the profile' }
  else { Ko "coop onboard from a session exited $($session.Exit)" $session.Err }
  if (-not (Test-Path -LiteralPath $sessionConfig) -and $session.Err -match 'MCP config left as it is') { Ok 'and leaves the managed MCP config as it is, saying so' }
  else { Ko "coop onboard from a session wrote the managed MCP config (file: $(Test-Path -LiteralPath $sessionConfig))" $session.Err }
  # COOP_KEEP_MCP_CONFIG lives in the child (bin/coop.ps1 sets it for that one
  # call). This process cannot see a child's environment, so nothing here checks
  # the variable itself: the two checks above read what the child wrote and said,
  # and the message names the variables that make coop take a terminal for a session.
  if ($session.Err -match 'PI_CODING_AGENT_DIR or COOP_MCP_CONFIG') { Ok 'and names the variables that make coop read a terminal as a session' }
  else { Ko 'the message does not name PI_CODING_AGENT_DIR or COOP_MCP_CONFIG' $session.Err }

  Remove-Item Env:PI_CODING_AGENT_DIR -ErrorAction SilentlyContinue
  $env:COOP_DIR = Join-Path $t 'terminal'
  $env:COOP_AGENT_DIR = Join-Path $t 'terminal-agent'
  New-Item -ItemType Directory -Force -Path $env:COOP_DIR, $env:COOP_AGENT_DIR | Out-Null
  $terminal = Invoke-Onboard 'terminal'
  $terminalConfig = Join-Path $env:COOP_AGENT_DIR 'mcp-adapter.json'
  if ($terminal.Exit -eq 0 -and (Test-Path -LiteralPath $terminalConfig -PathType Leaf) -and $terminal.Err -notmatch 'MCP config left as it is') { Ok "coop onboard from a person's own terminal writes the managed MCP config" }
  else { Ko "coop onboard from a terminal exited $($terminal.Exit) (config written: $(Test-Path -LiteralPath $terminalConfig))" $terminal.Err }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail -ne 0) { Write-Host "  $G_CROSS session MCP config tests FAILED"; exit 1 }
Write-Host '  session MCP config tests passed'
exit 0
