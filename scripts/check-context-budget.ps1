#!/usr/bin/env pwsh
#
# check-context-budget.ps1 — context-budget check (lib/context-budget via scripts/context-budget.py).
# Runs the same Python measurement script and checks the same thresholds.
#
# Two totals (FEATURES-DESIGN, context budget): the default-off total (what a
# client with every feature switched off sends) and the all-on total (plus every native tool behind a
# `// coop:feature <key>` switch). The ceiling gates the ALL-ON total, so turning
# every feature on can never overflow it. Both are printed.
#
# -BudgetJson <file>: check a saved `coop context-budget --json` document instead
# of measuring (tests/run.ps1 proves the gate fails above the ceiling with one).
param([string]$BudgetJson = '')
$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$coop = Join-Path (Join-Path $root 'bin') 'coop.ps1'

$GUARDRAILS_LIMIT_BYTES = 6850
# 6700 -> 6850 on 2026-11-11 (Aaron: lean SQL, no TRY/CATCH or THROW in procedures):
# one sentence added to the Lean SQL section, with headroom for the CRLF checkout.
# 6500 -> 6700 on 2026-10-27 (team feedback: no unnecessary functions in SQL):
# one short guardrails section, with headroom for the CRLF checkout on Windows.
# 7000 -> 7200 on 2026-10-01 (master plan row SQ4): one new native tool,
# sql_impact, plus its one-line AGENTS.md mention. Its metadata is kept compact.
# 7200 -> 7300 on 2026-10-12 (master plan row SQ10): one new native tool,
# schema_compare, with its metadata kept to three short strings.
# Held at 7300 on 2026-10-20 (master plan row SQ12): the new native tool,
# sql_source, and its AGENTS.md mention were paid for by trimming AGENTS.md prose.
# 7300 -> 7350 on 2026-10-27 (team feedback): the guardrails section above; Aaron
# allowed the budget to grow for it.
# 7350 -> 7400 on 2026-11-10 (add-silver-columns skill): one new skill whose
# description is kept to one short line; Aaron allows growth for real capabilities.
# 7400 -> 7500 on 2026-11-11 (master plan row SC1): one new native tool,
# standards_check, with its metadata kept to three short strings.
# 7500 -> 8000 on 2026-11-26 (Aaron): headroom for the next real capabilities.
$TOTAL_LIMIT_TOKENS = 8000

if ($BudgetJson) {
  # Get-Content resolves a relative path against PowerShell's location ($PWD);
  # [System.IO.File] would use the process's starting folder.
  $json = Get-Content -LiteralPath $BudgetJson -Raw -Encoding UTF8
} else {
  $py = Get-Command python3 -ErrorAction SilentlyContinue
  if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
  if (-not $py) {
    Write-Warning 'python3 not found; cannot run context-budget check'
    exit 0
  }
  $json = & $coop context-budget --json 2>&1 | Out-String
}
$data = $json | ConvertFrom-Json -ErrorAction Stop

$fail = 0
$grBytes = $data.categories.guardrails.bytes
if ($grBytes -gt $GUARDRAILS_LIMIT_BYTES) {
  Write-Host "DRIFT: docs/guardrails.md is $grBytes bytes (limit $GUARDRAILS_LIMIT_BYTES)"
  $fail = 1
}

# The all-on total; a document from before the split has only the one total.
$total = $data.estimated_all_on_total_tokens
if ($null -eq $total) { $total = $data.estimated_fixed_total_tokens }
$defaultOff = $data.estimated_default_off_total_tokens
if ($null -eq $defaultOff) { $defaultOff = $total }
if ($total -gt $TOTAL_LIMIT_TOKENS) {
  Write-Host "DRIFT: estimated fixed total with every feature on is $total tokens (limit $TOTAL_LIMIT_TOKENS; default-off $defaultOff)"
  $fail = 1
}

if ($fail -ne 0) {
  Write-Host 'FAIL: context-budget check exceeded threshold(s)'
  exit 1
}

Write-Host "PASS: context-budget within thresholds (guardrails ${grBytes}/${GUARDRAILS_LIMIT_BYTES} bytes, fixed total default-off ${defaultOff} tokens, all-on ${total}/${TOTAL_LIMIT_TOKENS} tokens)"
