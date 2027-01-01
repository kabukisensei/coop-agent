#!/usr/bin/env bash
#
# coop test suite — bundle the TypeScript extensions (exactly as Pi loads them) to a
# temp dir, then run the Node logic tests against them. No network beyond the
# one-time esbuild fetch.
#
# Two lanes (#96; rules in docs/ci.md, "coop-agent's own CI (maintainers)"):
#   gate lane      `bash tests/run.sh` (the default; every PR runs it). Deterministic
#                  logic only: no sleep, poll, PTY, marker file, hang/timeout fixture
#                  or network, and no fixture touches this checkout. Every gate test
#                  runs with a temp home (see "Gate-lane home" below).
#   extended lane  `COOP_TEST_EXTENDED=1 bash tests/run.sh` runs the gate lane AND the
#                  extended block at the end of this file (timing, process, PTY and
#                  host-dependent fixtures). Nightly CI, Actions -> extended -> Run
#                  workflow, and `coop release` run it.
# A few gate files also carry extended-only cases guarded by COOP_TEST_EXTENDED
# inside the file (azcache, knowledge-git, warehouse-mcp, onboard,
# standards-live-sync, test-approver, and tests/fixtures/azcache.test.ps1;
# tests/run.ps1 runs warehouse-mcp and azcache.test.ps1). They are invoked once,
# in the gate section.
# One runner per test: the Python tests tests/run.ps1 runs (microsoft-skills,
# project-health, warehouse-mcp, p0-vertical-slice, the ResumeThread verdict) and
# the fixtures it runs are not repeated here: every CI job that runs this file on
# a platform also runs tests/run.ps1 there.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." >/dev/null 2>&1 && pwd)"
export COOP_ROOT="$ROOT"
# The Daily lineage refresh is on by default: no launch fixture may leave a
# waiter behind (the docs-refresh fixtures clear this to test it).
export COOP_NO_DOCS_REFRESH=1
# On a machine install a launch starts the worker that brings the account's tools
# to the package's pins: no launch fixture may start one.
export COOP_NO_TOOLS_FOLLOW=1
# Launches sign in to Azure automatically (H2). No test may reach a runner's or a
# developer's real Azure CLI; the sign-in fixtures opt back in with a fake az.
export COOP_SKIP_AZ=1
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Every lane runs `python3`, as the PowerShell code under test does. Windows dev
# boxes: python.org's Python ships python.exe only, so `python3` in Git Bash is
# the Store's App Execution Alias stub ("Python was not found", exit 49) or
# nothing once that alias is off, and the suite then dies deep inside a test.
# The hosted CI runners carry a python3.exe. Say so up front, with the fix: a
# shim script would not do, because the PowerShell children run python3 too and
# PowerShell cannot run an extensionless script.
if ! python3 -c 'pass' >/dev/null 2>&1; then
  echo "✗ python3 is not usable here ($(command -v python3 2>/dev/null || echo 'not on PATH'))." >&2
  if python -c 'pass' >/dev/null 2>&1; then
    echo "  Give this Python a python3.exe beside python.exe (the hosted CI runners have one):" >&2
    echo "    python -c \"import shutil, sys; shutil.copy(sys.executable, sys.executable.replace('python.exe', 'python3.exe'))\"" >&2
  else
    echo "  Install Python 3.12 (docs/install-windows.md step 1) and open a new terminal." >&2
  fi
  exit 1
fi

# Lane selection. Only COOP_TEST_EXTENDED=1 selects the extended lane; normalize the
# variable so every child test sees the same lane this runner does.
if [ "${COOP_TEST_EXTENDED:-0}" = "1" ]; then
  export COOP_TEST_EXTENDED=1
  LANE="gate + extended lanes"
  echo "→ lanes: gate + extended (COOP_TEST_EXTENDED=1). Gate lane only: bash tests/run.sh"
else
  unset COOP_TEST_EXTENDED
  LANE="gate lane"
  echo "→ lane: gate (default). Add the extended lane with: COOP_TEST_EXTENDED=1 bash tests/run.sh"
fi

# coop is PowerShell (master plan S1): the forwarder smoke, the Fabric SQL
# launcher and every test that drives bin/coop.ps1 or lib/common.ps1 need pwsh.
if ! command -v pwsh >/dev/null 2>&1; then
  echo "✗ pwsh (PowerShell 7) is required to run the suite: install it, or put it on PATH" >&2
  exit 1
fi
# A pwsh that is on PATH but cannot start (Homebrew's formula without its .NET
# runtime) would otherwise fail dozens of tests one by one with the same message.
if ! PWSH_PROBE="$(pwsh -NoLogo -NoProfile -Command 'exit 0' 2>&1)"; then
  echo "✗ pwsh is on PATH but does not start, so the suite cannot run. Its error:" >&2
  printf '%s\n' "$PWSH_PROBE" | head -n 3 >&2
  echo "  Fix pwsh first (on macOS: brew reinstall dotnet powershell, or brew install --cask powershell), then re-run." >&2
  exit 1
fi

bundle() {
  local ext="$1"; shift
  npx -y esbuild "$ROOT/extensions/$ext/index.ts" \
    --bundle --format=esm --platform=node --packages=external "$@" --outfile="$TMP/$ext.mjs" >/dev/null 2>&1
}

# ============================================================================
# GATE LANE (always runs)
# ============================================================================

echo "→ bundling extensions for test…"
# coop-tools imports `typebox` (Pi provides it at runtime) — stub it for the test build.
bundle coop-tools --alias:typebox="$ROOT/tests/typebox-stub.mjs"
bundle coop-guardrails
bundle coop-profile
bundle coop-powerline
bundle coop-router

# Gate-lane home (#96 fixture rules). Every gate test below gets a fresh temp home:
# HOME and USERPROFILE point at it (native Windows node and python find the home
# through USERPROFILE, so it gets the Windows spelling under Git Bash), and the
# Coop, Pi and standards location overrides are unset so they resolve inside it,
# as they do on a CI runner. It starts after the bundling above so npx keeps its
# real cache. The extended block at the end restores the caller's values.
CALLER_HOME_ENV="$TMP/caller-home-env.sh"
: > "$CALLER_HOME_ENV"
for var in HOME USERPROFILE COOP_DIR COOP_AGENT_DIR PI_CODING_AGENT_DIR \
           COOP_STANDARDS_ROOT COOP_STANDARDS_STATE COOP_STANDARDS_SNAPSHOT_ROOT; do
  declare -p "$var" >> "$CALLER_HOME_ENV" 2>/dev/null || echo "unset $var" >> "$CALLER_HOME_ENV"
done
# Real-home and checkout guard (#135). Record the caller's ~/.coop and ~/.azure
# and this checkout's HEAD, refs and FETCH_HEAD before any test runs; the end of
# this file fails the run if a test changed them. Pi session transcripts and az's
# own logs and caches are left out: a coop session or `az` running at the same
# time writes them, and no test may.
GUARD_PY="$(command -v python3 2>/dev/null || command -v python 2>/dev/null)"
GUARD_HOME="$HOME"
guard_snapshot() { # <out-file>
  local home="$GUARD_HOME" root="$ROOT"
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*) home="$(cygpath -m "$home")"; root="$(cygpath -m "$root")" ;;
  esac
  {
    "$GUARD_PY" - "$home" "$root" <<'PY'
import os, sys
home, root = sys.argv[1], sys.argv[2]
skip = {os.path.join(".coop", "agent", "sessions"),
        os.path.join(".azure", "commands"), os.path.join(".azure", "logs"),
        os.path.join(".azure", "telemetry")}
skip_names = ("az.sess", "versionCheck.json", "msal_token_cache", "msal_http_cache")
for top in (".coop", ".azure"):
    for d, dirs, files in os.walk(os.path.join(home, top)):
        rel = os.path.relpath(d, home)
        dirs[:] = sorted(x for x in dirs if os.path.join(rel, x) not in skip)
        for name in sorted(files):
            if name.startswith(skip_names):
                continue
            path = os.path.join(d, name)
            try:
                st = os.lstat(path)
            except OSError:
                continue
            print("home", os.path.relpath(path, home).replace(os.sep, "/"), st.st_size, st.st_mtime_ns)
        for name in dirs:
            print("home", os.path.relpath(os.path.join(d, name), home).replace(os.sep, "/") + "/")
fetch_head = os.path.join(root, ".git", "FETCH_HEAD")
if os.path.isfile(fetch_head):
    print("checkout FETCH_HEAD", os.stat(fetch_head).st_mtime_ns)
PY
    if [ -e "$ROOT/.git" ] && command -v git >/dev/null 2>&1; then
      printf 'checkout HEAD %s\n' "$(git -C "$ROOT" rev-parse HEAD 2>/dev/null)"
      git -C "$ROOT" for-each-ref --format='checkout ref %(refname) %(objectname)' 2>/dev/null
    fi
  } > "$1"
}
guard_snapshot "$TMP/guard.before"

GATE_HOME="$TMP/home"
mkdir -p "$GATE_HOME"
HOME="$GATE_HOME"; USERPROFILE="$GATE_HOME"
case "$(uname -s 2>/dev/null)" in
  MINGW*|MSYS*|CYGWIN*)
    USERPROFILE="$(cygpath -w "$GATE_HOME")"
    # Windows PowerShell expands its known folders from USERPROFILE; Receive-Job
    # fails when AppData\Local is missing.
    mkdir -p "$GATE_HOME/AppData/Local/Microsoft/Windows/PowerShell" "$GATE_HOME/AppData/Roaming" ;;
esac
export HOME USERPROFILE
unset COOP_DIR COOP_AGENT_DIR PI_CODING_AGENT_DIR \
      COOP_STANDARDS_ROOT COOP_STANDARDS_STATE COOP_STANDARDS_SNAPSHOT_ROOT
# F2: the machine folder is a sandbox too (`coop sync` creates <machine dir>/standards
# when it can, which on a root box would be the real /etc/coop).
export COOP_MACHINE_DIR="$TMP/machine"

echo "→ Revision 9 standards registry/resolver and automatic application tests"
node "$ROOT/tests/standards-rev9.test.mjs"
node "$ROOT/tests/standards-live-sync.test.mjs"
node "$ROOT/tests/standards-golden.test.mjs"
node "$ROOT/tests/standards-source-systems.test.mjs"
node "$ROOT/tests/standards-bundle.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/standards-runtime.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/bpa-review.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/standards-check.test.mjs"

echo "→ data-doc config reader and contract review-scope tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/review-scope.test.mjs"
echo "→ lineage docs over a coop-sql-source-control repo"
node "$ROOT/tests/sqlsc-datadoc.test.mjs"
echo "→ coop-guardrails enforcement tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/guardrails.test.mjs"
echo "→ dev-VM test approver (tests/test-approver.mjs): gates, answers, audit rows"
node "$ROOT/tests/test-approver.test.mjs"
echo "→ start-here menu tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/startmenu.test.mjs"
echo "→ in-Coop project contract wizard tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/project-wizard.test.mjs"
echo "→ the shared project file (C1): team status, get, share, the client home repository"
node "$ROOT/tests/project-share.test.mjs"
echo "→ a SQL target kind change (Azure SQL <-> Fabric) writes a target the Python parser accepts"
node "$ROOT/tests/sql-target-kind-change.test.mjs"
echo "→ the project file made clear: targets at a glance, the Schema Manager section, Azure to Fabric equivalents"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/project-config-clarity.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/project-share-runtime.test.mjs"
echo "→ contract-driven daily log default tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/daily-log-default.test.mjs"
echo "→ team knowledge recall note tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/team-knowledge-recall.test.mjs"
echo "→ contract-driven Fabric target note tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/fabric-target-note.test.mjs"
echo "→ committed catalog snapshot note and status (SQ9)"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/catalog-snapshot-note.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/live-docs.test.mjs"
echo "→ the Features list and the one ~/.coop/config writer (lib/features.mjs)"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/features.test.mjs"
echo "→ client instructions (CW1): the loader, the note and its re-sending, corrections, /correct"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/client-rules.test.mjs"
echo "→ client instructions (CW1), fix round 2: only approved text is loaded (upstream, or the card's ledger)"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/client-rules-approval.test.mjs"
echo "→ client instructions (CW1), fix round 3: the loader's git runs nothing the repository configures (partial clone, replace refs, links)"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/client-rules-hardening.test.mjs"
echo "→ client instructions (CW1): off is today's behaviour (the 03600165 golden)"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/client-instructions-off.test.mjs"
echo "→ client instructions (CW1) and the guardrails: a real git repository, the commit prompt"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/client-rules-guardrails.test.mjs"
echo "→ the commit rule inside git (#670): real bash and git, the issue's commands, deny and allow lists, approvals"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/commit-gate.test.mjs"
echo "→ daily lineage refresh (CW6): the session-start line from the last run (on), nothing read (off)"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/docs-refresh-notice.test.mjs"
echo "→ change history (CW2): the store, real writes through the guardrails, restore, the folder block"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/action-history.test.mjs"
echo "→ change history (CW2): the recording scope (SQL, TMDL, Power BI definitions, the daily log; history.paths all or a list; the real path decides)"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/action-history-scope.test.mjs"
echo "→ change history (CW2): live SQL writes recorded through the guardrails, their day folders and 30-day retention"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/action-history-live.test.mjs"
echo "→ dev safety net: before-definitions captured ahead of dev/test live writes (fail open), the undo script, /history restore through the governed path, the nudge"
COOP_TEST_DIST="$TMP" node --test --test-reporter=spec "$ROOT/tests/action-history-undo.test.mjs"
echo "→ dev safety net: the before-definition reader as a process (the stdin/stdout frame, the Python candidates; extended: a stop takes the helper's children)"
node "$ROOT/tests/live-definitions-process.test.mjs"
echo "→ change history (CW2) off: no history code on the tool path (the store module stubbed and counted)"
# The guardrails with lib/action-history.mjs and lib/live-definitions.mjs left as
# imports, two folders down, so they resolve to the counting stubs the test writes
# at history-stub/lib/.
mkdir -p "$TMP/history-stub/x/y"
(cd "$ROOT" && npx -y esbuild "extensions/coop-guardrails/index.ts" --bundle --format=esm --platform=node --packages=external \
  --external:../../lib/action-history.mjs --external:../../lib/live-definitions.mjs --outfile="$TMP/history-stub/x/y/coop-guardrails.mjs" >/dev/null 2>&1)
COOP_TEST_HISTORY_STUB_DIST="$TMP/history-stub" node "$ROOT/tests/action-history-off.test.mjs"
echo "→ client instructions (CW1) across /new: the installed Pi's own extension loader"
# The Pi package behind `pi` on PATH (the pinned one, when the caller puts it first).
PI_PKG=""
if PI_BIN="$(command -v pi 2>/dev/null)"; then
  d="$(dirname "$(readlink -f "$PI_BIN" 2>/dev/null || echo "$PI_BIN")")"
  while [ -n "$d" ] && [ "$d" != "/" ] && [ "$d" != "." ]; do
    if [ -f "$d/package.json" ] && grep -q '"name": *"@earendil-works/pi-coding-agent"' "$d/package.json"; then PI_PKG="$d"; break; fi
    d="$(dirname "$d")"
  done
fi
if [ -n "$PI_PKG" ] && [ -f "$PI_PKG/dist/core/extensions/loader.js" ]; then
  command -v cygpath >/dev/null 2>&1 && PI_PKG="$(cygpath -m "$PI_PKG")"
  node "$ROOT/tests/client-rules-pi-reload.test.mjs" "$PI_PKG"
else
  echo "  - skipped: no installed Pi package behind pi on PATH"
fi
echo "→ SQL source control: sql_source tool, sqlsc shell gate (SQ12)"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/sqlsc.test.mjs"
echo "→ SQL source control commit permissions: shared check, contract repair, /sql-source permissions"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/sqlsc-permissions.test.mjs"
echo "→ share-learning prompt and friction nudge tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/share-learning.test.mjs"
echo "→ learning-nudge runtime (registered handler) tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/learning-nudge-runtime.test.mjs"

echo "→ setup-docs JSONL bridge (renderPrompt / askCheckbox) tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/setupbridge.test.mjs"
echo "→ data_doc lineage branch and session lineage note tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/lineage.test.mjs"
echo "→ session lineage context (SQ8): store, snapshot source, edit gate, coop-tools hooks"
node "$ROOT/tests/lineage-context.test.mjs"
echo "→ Fabric ids looked up by name for /setup-project (lib/fabric-discovery.mjs)"
node "$ROOT/tests/fabric-discovery.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/lineage-context-runtime.test.mjs"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/setupbridge-integration.test.mjs"

echo "→ workflow slice tests"
node "$ROOT/tests/workflow.test.mjs"
echo "→ deployment runbook schedule tests"
node --test "$ROOT/tests/runbook-schedule.test.mjs"
echo "→ FocusTime contract tests"
node "$ROOT/tests/focustime-contract.test.mjs"
echo "→ sql-formatting skill tests"
node "$ROOT/tests/sql-formatting.test.mjs"

echo "→ compaction over the configured transport (#236) tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/compaction-transport.test.mjs"

echo "→ Codex sign-in refresh on a long session tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/codex-auth-recovery.test.mjs"

echo "→ coop-profile tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/coop-profile.test.mjs"

echo "→ coop-router (coop/auto) tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/coop-router.test.mjs"

echo "→ router-rules (the coop/auto rule on the synthetic sets) tests"
node "$ROOT/tests/router-rules.test.mjs"

echo "→ isolated Pi settings tests"
python3 "$ROOT/tests/pi-settings.test.py"

echo "→ Coop terminal-title branding tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/powerline.test.mjs"

echo "→ vibes & feature-discovery tips contract tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/vibes.test.mjs"

echo "→ release gate: CI verdict reader, origin parser, tree check, bump and tag in disposable repositories (scripts/release.sh)"
bash "$ROOT/tests/release-gate.test.sh"

echo "→ Git Bash forwarder: bin/coop forwards to coop.ps1 (launch-spec) and release.sh"
# bin/coop carries no logic (master plan S1): it execs pwsh/powershell on
# bin/coop.ps1. Driving launch-spec through it proves the forwarder and the
# shared launch builder together; tests/run.ps1 covers coop.ps1 directly.
# coop.ps1 prints Windows paths under Git Bash; compare with one separator.
SPEC="$(bash "$ROOT/bin/coop" launch-spec | tr '\\' '/')"
for needle in "docs/guardrails.md" "--prompt-template" "themes/cooptimize.json" \
              "extensions/coop-powerline" "extensions/coop-tools" "extensions/coop-guardrails" "extensions/coop-profile"; do
  case "$SPEC" in
    *"$needle"*) ;;
    *) echo "  ✗ launch-spec missing: $needle"; exit 1 ;;
  esac
done
echo "  ✓ launch-spec resolves guardrails, prompts, theme, and all 4 extensions (through the forwarder)"
REL_OUT="$(bash "$ROOT/bin/coop" release --help 2>&1)" || { echo "  ✗ bin/coop release --help failed: $REL_OUT"; exit 1; }
case "$REL_OUT" in
  *"coop release"*) echo "  ✓ bin/coop release forwards to scripts/release.sh" ;;
  *) echo "  ✗ bin/coop release did not reach scripts/release.sh: $REL_OUT"; exit 1 ;;
esac

echo "→ bin/coop forwards --no-launch to coop.ps1 (one smoke; tests/run.ps1 owns the spec)"
# The forwarder is only a Git Bash shim: one dry-run through it proves the hand-off
# to bin/coop.ps1. What the spec contains (--json, PI_SKIP_VERSION_CHECK,
# PI_MCP_CONFIG_MODE=exclusive) is tests/run.ps1 section 2. Keep the
# repair-capable preflight away from the developer's real ~/.coop tree.
LAUNCH_AGENT="$TMP/launch-agent"; LAUNCH_COOP="$TMP/launch-coop"
mkdir -p "$LAUNCH_AGENT" "$LAUNCH_COOP"
NL_RC=0
NL_OUT="$(COOP_AGENT_DIR="$LAUNCH_AGENT" PI_CODING_AGENT_DIR="$LAUNCH_AGENT" COOP_DIR="$LAUNCH_COOP" COOP_NO_ONBOARD=1 bash "$ROOT/bin/coop" --no-launch | tr '\\' '/')" || NL_RC=$?
[ "$NL_RC" -eq 0 ] || { echo "  ✗ coop --no-launch exited $NL_RC (expected 0)"; exit 1; }
case "$NL_OUT" in
  *"docs/guardrails.md"*) echo "  ✓ the forwarder reaches coop.ps1 --no-launch (spec printed, exit 0)" ;;
  *) echo "  ✗ coop --no-launch did not print the launch spec (no docs/guardrails.md)"; exit 1 ;;
esac

echo "→ fleet health digest rendering (HTML/Markdown escaping, UTF-8 output)"
bash "$ROOT/tests/fleet-digest.test.sh"
echo "→ pipx launcher PATH resolution (install.ps1)"
bash "$ROOT/tests/install-pipx-path.test.sh"
echo "→ entrypoints guard a missing helper library / forwarder target"
bash "$ROOT/tests/missing-common-guard.test.sh"
echo "→ user paths install and recommend only the release's pinned versions (#151)"
bash "$ROOT/tests/pins.test.sh"
echo "→ extension tree pins the agent peer to the agent's version (#122)"
bash "$ROOT/tests/extdeps-agent-pin.test.sh"
echo "→ extension lockfile pins the tree's transitive dependencies (#152)"
bash "$ROOT/tests/extensions-lock.test.sh"
echo "→ pi-lock (Pi's own dependency tree, U3) tests"
node "$ROOT/tests/pilock.test.mjs"
bash "$ROOT/tests/mcp-config.test.sh"
python3 "$ROOT/tests/sql-query.test.py"
python3 "$ROOT/tests/sql-impact.test.py"
echo "→ dev safety net: the before-definition reader (lib/sql_definitions.py) runs fixed catalog reads with bound names, dev/test only"
python3 "$ROOT/tests/sql-definitions.test.py"
echo "→ committed dev catalog snapshot (SQ9: one file per object, manifest, staleness, never production)"
python3 "$ROOT/tests/catalog-snapshot.test.py"
echo "→ lineage docs from the live dev database (dev targets only, token in the child's environment, fresh snapshots never connect)"
python3 "$ROOT/tests/live-docs.test.py"
echo "→ the launchers and package lookups never run a copy the working folder ships (Dec 11 review)"
python3 "$ROOT/tests/tool-lookup.test.py"
echo "→ daily lineage refresh (CW6): dev_is_prod, the build and its changed files, what the waiter may run"
python3 "$ROOT/tests/docs-refresh.test.py"
echo "→ schema compare (SQ10: two catalogs, sorted diff, ordered promotion script, destructive commented out, nothing applied)"
python3 "$ROOT/tests/schema-compare.test.py"
echo "→ sql_targets contract section (SQ1: kinds, host patterns, production never default)"
python3 "$ROOT/tests/sql-targets.test.py"
echo "→ review fixes: the one YAML parser (core-schema coercion, never PyYAML), enabled: false, manifest containment, fleet digest config"
python3 "$ROOT/tests/review-fixes.test.py"
echo "→ context budget: default-off and all-on totals, coop:feature markers"
python3 "$ROOT/tests/context-budget.test.py"
echo "→ one profile root: COOP_DIR is the parent of .coop; one agent-dir chain (S3, #220)"
python3 "$ROOT/tests/coop-paths.test.py"
bash "$ROOT/tests/onboard.test.sh"
echo "→ Azure CLI resolution and sign-in helpers (onboarding)"
"$(command -v python3 2>/dev/null || command -v python)" "$ROOT/tests/azure-auth.test.py"
echo "→ team knowledge config block + readers tests"
bash "$ROOT/tests/knowledge-config.test.sh"
echo "→ TeamAI isolated adapter (K1: states, isolation, provenance, bounds)"
python3 "$ROOT/tests/teamai-adapter.test.py"
echo "→ knowledge-git ownership lifecycle unit tests"
python3 "$ROOT/tests/knowledge-git.test.py"
echo "→ team knowledge local recall helper tests"
bash "$ROOT/tests/search-knowledge.test.sh"

echo "→ coop init (the non-wizard jobs: --template, C1 placement) tests"
bash "$ROOT/tests/init-wizard.test.sh"

echo "→ coop init --seed-docs (contract → coop-data-doc.yml) tests"
bash "$ROOT/tests/seeddocs.test.sh"

echo "→ coop init --ci (CI pipeline scaffolding) tests"
bash "$ROOT/tests/ciscaffold.test.sh"

echo "→ Azure DevOps tooling tests (offline; az must never run)"
bash "$ROOT/tests/ado.test.sh"

echo "→ support command and Support Center contract tests"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/support-command.test.mjs"
node "$ROOT/tests/support-center.test.mjs"
# /feedback and coop feedback: redaction, the preview, the link (lib/feedback.mjs).
COOP_TEST_DIST="$TMP" node "$ROOT/tests/feedback.test.mjs"
echo "→ one profile root in Node (lib/paths.mjs and the bundled extensions)"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/paths.test.mjs"
echo "→ coop window (D1b): its modules, the recorded Pi RPC session, terminal parity"
node "$ROOT/tests/desktop.test.mjs"
node "$ROOT/tests/desktop-todo-captions.test.mjs"
node "$ROOT/tests/desktop-tokyo-bar.test.mjs"
node "$ROOT/tests/desktop-tokyo-messages.test.mjs"
node "$ROOT/tests/desktop-spinner.test.mjs"
node "$ROOT/desktop/scripts/runtime-lock.mjs" check
echo "→ coop window side pane (D1b2): changes, standards, project form, docs setup"
COOP_TEST_DIST="$TMP" node "$ROOT/tests/desktop-panes.test.mjs"
echo "→ change history (CW2) in the window: the Changes pane's History view and its read path"
node "$ROOT/tests/history-pane.test.mjs"
echo "→ coop window attachments (D1b2): Office and PDF text, the splash and the vibes"
node "$ROOT/tests/desktop-attachments.test.mjs"
echo "→ coop window package (D1c): the package bootstrap, electron-builder config, stage and installer acceptance"
node "$ROOT/tests/desktop-installer.test.mjs"
echo "→ coop window daemon mode (experimental): the DaemonSession adapter against a loopback fake daemon"
node "$ROOT/tests/desktop-daemon.test.mjs"
echo "→ phone companion contract (MC1): requests, device grants, questions, answers, reconnect"
node "$ROOT/tests/companion-protocol.test.mjs"
echo "→ phone companion server and page (MC2, MC3): hub, arbiter, loopback server, the page"
node "$ROOT/tests/companion-server.test.mjs"
node "$ROOT/tests/companion-async.test.mjs"
echo "→ window and phone: a message sent right after another queues (Pi 1.10.0's prompt contract)"
node "$ROOT/tests/send-queue.test.mjs"

# ============================================================================
# EXTENDED LANE (only with COOP_TEST_EXTENDED=1)
# Timing, process, PTY, network-adjacent and host-dependent fixtures: fixed sleeps,
# polls and watchdogs, hang children, marker files, real processes and the Windows
# native probe. Nightly CI, `Actions -> extended -> Run workflow` and `coop release`
# run this block. A new timing fixture goes here, and its PR says why.
# ============================================================================
if [ "${COOP_TEST_EXTENDED:-0}" = "1" ]; then
  echo "→ extended lane"
  # The extended fixtures keep the gate lane's temp home (#135);
  # tests/fixtures/home-guard.test.ps1 (run by tests/run.ps1) is the one that
  # checks the real home on purpose.

  echo "→ standards lock (simple lock; waitFor polls and a fixed sleep)"
  node "$ROOT/tests/standards-lock-simple.test.mjs"

  echo "→ final model-login handoff tests"
  COOP_TEST_DIST="$TMP" node "$ROOT/tests/model-login.test.mjs"

  echo "→ live JSONL happy-path vs the installed coop-data-doc"
  COOP_TEST_DATADOC_REQUIRED="${COOP_TEST_DATADOC_REQUIRED:-0}" COOP_TEST_DIST="$TMP" node "$ROOT/tests/jsonl-live.test.mjs"

  echo "→ live data_doc + /setup-docs acceptance vs the installed coop-data-doc (non-ASCII mixed estate)"
  COOP_TEST_DATADOC_REQUIRED="${COOP_TEST_DATADOC_REQUIRED:-0}" COOP_TEST_DIST="$TMP" node "$ROOT/tests/datadoc-live.test.mjs"


  echo "→ Fabric request headers and SQL launcher (MCP launch phases: tests/fixtures/fabric-mcp-launch.test.ps1 in run.ps1)"
  node "$ROOT/tests/fabric-request-headers.test.mjs"
  COOP_TEST_DIST="$TMP" node "$ROOT/tests/fabric-sql-launcher.test.mjs"

  echo "→ change history (CW2): per-write overhead over 600 writes (under 10 ms at p95)"
  COOP_TEST_DIST="$TMP" node "$ROOT/tests/action-history-overhead.test.mjs"

  echo "→ coop window: Pi as a real process (dialogs, hang, crash, leftover children)"
  node "$ROOT/tests/desktop-rpc.test.mjs"

  echo "→ coop window: its spinners in headless Chrome (skips when no Chrome or Edge is installed)"
  node "$ROOT/tests/desktop-spinner-motion.test.mjs"
  echo "→ coop window: the Tokyo tabs and messages in headless Chrome (skips when no Chrome or Edge is installed)"
  node "$ROOT/tests/desktop-tokyo-look.test.mjs"
fi

# The real home and this checkout are as they were before the run (#135).
guard_snapshot "$TMP/guard.after"
if ! cmp -s "$TMP/guard.before" "$TMP/guard.after"; then
  echo "✗ a test changed the real home (~/.coop, ~/.azure) or this checkout's refs:"
  diff "$TMP/guard.before" "$TMP/guard.after" | sed -n '1,40p'
  echo "  (a coop session or az command running at the same time can also cause this; rerun with them closed)"
  exit 1
fi
echo "  ✓ the real ~/.coop, ~/.azure and this checkout's refs are unchanged"

echo "✓ all tests passed ($LANE)"
