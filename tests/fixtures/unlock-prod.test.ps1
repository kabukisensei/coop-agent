#!/usr/bin/env pwsh
# coop unlock-prod (master plan G1): the human-only, time-bounded production-write
# unlock. Writes <profile dir>\prod-unlock.json for ONE client with a grant id,
# created_at and expires_at (UTC, round-trip format); --status reads it back;
# --revoke deletes it; bad minutes, a missing client and unknown options exit 1
# and write nothing. The command is deliberately absent from `coop help`.
# Sandboxed COOP_DIR, never ~/.coop; offline; no waits.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$coop = Join-Path $root 'bin\coop.ps1'
$t = Join-Path ([System.IO.Path]::GetTempPath()) ('coop-unlock-prod-' + [guid]::NewGuid().ToString('N'))
$saved = Save-Env @('COOP_DIR', 'COOP_SKIP_AZ', 'NO_COLOR', 'PI_CODING_AGENT_DIR', 'COOP_MCP_CONFIG', 'COOP_PROJECT_YML', 'COOP_FABRIC_MCP_TOKEN')
try {
  New-Item -ItemType Directory -Force -Path $t | Out-Null
  $env:COOP_DIR = $t
  $env:COOP_SKIP_AZ = '1'
  $env:NO_COLOR = '1'
  $file = Join-Path (Join-Path $t '.coop') 'prod-unlock.json'

  # Only a person at their own console: from a coop session, or with piped input
  # (as every tool a session runs has), it refuses and writes nothing.
  # Keep the simulated external terminal separate from any enclosing test runner.
  foreach ($name in @('PI_CODING_AGENT_DIR', 'COOP_MCP_CONFIG', 'COOP_PROJECT_YML', 'COOP_FABRIC_MCP_TOKEN')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
  $env:COOP_MCP_CONFIG = Join-Path $t 'mcp.json'
  $out = (Invoke-Native { 'Contoso' | & $psExe -NoProfile -File $coop unlock-prod Contoso --minutes 15 2>&1 } | Out-String)
  if ($LASTEXITCODE -ne 0 -and -not (Test-Path -LiteralPath $file) -and $out -match 'only\s+in\s+your\s+own\s+terminal') { Ok 'from inside a coop session it refuses and writes nothing' } else { Ko 'a session must never write the grant' $out }
  # #343: a session must not revoke either. Use an inert sentinel, never a valid grant.
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
  [System.IO.File]::WriteAllText($file, 'fixture-only')
  $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod --revoke 2>&1 } | Out-String)
  if ($LASTEXITCODE -ne 0 -and $out -match 'only\s+in\s+your\s+own\s+terminal' -and (Test-Path -LiteralPath $file) -and [System.IO.File]::ReadAllText($file) -eq 'fixture-only') {
    Ok 'session revocation is refused and leaves existing state untouched (#343)'
  } else { Ko 'session revocation must be refused without changes (#343)' $out }
  Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath Env:COOP_MCP_CONFIG -ErrorAction SilentlyContinue
  $out = (Invoke-Native { 'Contoso' | & $psExe -NoProfile -File $coop unlock-prod Contoso --minutes 15 2>&1 } | Out-String)
  if ($LASTEXITCODE -ne 0 -and -not (Test-Path -LiteralPath $file) -and $out -match 'interactive terminal') { Ok 'with piped input it refuses and writes nothing' } else { Ko 'piped input must never write the grant' $out }

  # The grant itself (what the command writes once a person typed the client back).
  $common = Join-Path $root 'lib\common.ps1'
  $out = (Invoke-Native { & $psExe -NoProfile -Command "& { . '$common'; `$g = Write-CoopProdUnlock -File '$file' -Client 'Contoso' -Minutes 15; Write-Output `$g.id }" 2>&1 } | Out-String)
  if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $file) -and $out -match '[0-9a-f]{8}') { Ok 'Write-CoopProdUnlock writes the grant and returns its id' } else { Ko 'Write-CoopProdUnlock must write the grant' $out }
  $g = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
  if ($g.schema_version -eq 1 -and $g.client -eq 'Contoso' -and $g.minutes -eq 15 -and ([string]$g.id) -match '^[0-9a-f]{8}$') { Ok 'the file carries schema_version 1, the client, the minutes and an 8-hex id' } else { Ko 'grant fields' (Get-Content -LiteralPath $file -Raw) }
  # pwsh 7's ConvertFrom-Json already turns an ISO timestamp into a local-time
  # [DateTime]; stringifying that and parsing it again drops the zone and, on a
  # machine outside UTC, lands hours off. Take the DateTime where it is one.
  $asUtc = { param($v) if ($v -is [DateTime]) { $v.ToUniversalTime() } else { [DateTime]::Parse([string]$v, $null, [System.Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime() } }
  $created = & $asUtc $g.created_at
  $expires = & $asUtc $g.expires_at
  if ([Math]::Abs((($expires - $created).TotalMinutes) - 15) -lt 0.01) { Ok 'expires_at is created_at plus the minutes' } else { Ko "expires_at - created_at must be 15 min (got $(($expires - $created).TotalMinutes))" }
  if ([Math]::Abs(((Get-Date).ToUniversalTime() - $created).TotalMinutes) -lt 5) { Ok 'created_at is now (UTC)' } else { Ko 'created_at must be about now' }
  $raw = Get-Content -LiteralPath $file -Raw
  if ($raw -match '"created_at":"\d{4}-\d{2}-\d{2}T[0-9:.]+Z"') { Ok 'timestamps are UTC round-trip strings the guardrail parses' } else { Ko 'timestamps must be ISO 8601 UTC' $raw }
  $bytes = [System.IO.File]::ReadAllBytes($file)
  if (-not ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)) { Ok 'the file has no BOM (JSON.parse in the guardrail reads it as is)' } else { Ko 'the unlock file must not carry a BOM' }

  $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod --status 2>&1 } | Out-String)
  if ($LASTEXITCODE -eq 0 -and $out -match 'UNLOCKED for Contoso: grant [0-9a-f]{8}, \d+ min left') { Ok '--status reports the active grant with minutes left' } else { Ko '--status must report the active grant' $out }

  foreach ($bad in @(@('Contoso', '--minutes', '900'), @('Contoso', '--minutes', 'soon'), @('--minutes', '5'), @('Contoso', '--force'), @('Contoso', 'Fabrikam'))) {
    $before = Get-Content -LiteralPath $file -Raw
    $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod @bad 2>&1 } | Out-String)
    $after = Get-Content -LiteralPath $file -Raw
    if ($LASTEXITCODE -ne 0 -and $before -eq $after) { Ok "unlock-prod $($bad -join ' ') exits 1 and leaves the grant untouched" } else { Ko "unlock-prod $($bad -join ' ') must exit 1 and change nothing" $out }
  }

  $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod --revoke 2>&1 } | Out-String)
  if ($LASTEXITCODE -eq 0 -and -not (Test-Path -LiteralPath $file) -and $out -match 'unlock removed') { Ok '--revoke deletes the grant' } else { Ko '--revoke must delete the grant and say so' $out }
  $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod --status 2>&1 } | Out-String)
  if ($LASTEXITCODE -eq 0 -and $out -match 'no unlock \(they are blocked') { Ok '--status without a grant says production writes are blocked' } else { Ko '--status without a grant' $out }
  $out = (Invoke-Native { & $psExe -NoProfile -File $coop unlock-prod --revoke 2>&1 } | Out-String)
  if ($LASTEXITCODE -eq 0) { Ok '--revoke with no grant is a no-op that exits 0' } else { Ko '--revoke with no grant must exit 0' $out }

  $out = (Invoke-Native { & $psExe -NoProfile -File $coop help 2>&1 } | Out-String)
  if ($out -notmatch 'unlock-prod') { Ok 'coop help does not list unlock-prod (human-only, undocumented)' } else { Ko 'coop help must not list unlock-prod' }
} finally {
  Restore-Env $saved
  Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
}
exit $fail
