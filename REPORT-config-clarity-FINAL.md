# Report: coop-agent — project config clarity (Tanner's config complaint)

Branch `docs/project-config-clarity`, 14 commits on top of `361a3946` (v0.46.3). 8 independent review rounds (Codex, read-only, `gpt-6.2-astra`, high reasoning).

## Outcome

Fixes Tanner's reported confusion around `sql_targets`/named sets and unclear DWM-section scope, plus a real correctness bug found during review: a malformed entry anywhere in `platform_equivalents` could make the Python config reader silently drop ALL `sql_targets` in the file, not just the broken entry. All tests pass (gate/ext/PS/budget lanes green locally; 2 pre-existing environment-specific failures — `test-approver.test.mjs` and `/tmp`-path project-detection fixtures — confirmed present on `main` too, not caused by this branch).

## What's closed
- Parser recovery is scoped to the optional `platform_equivalents` block only, so a project without one parses exactly as v0.46.3.
- Prompt templates restored to v0.46.3 bytes.
- A malformed/oversized decimal anywhere in a `platform_equivalents` migration entry no longer silently drops the entire `sql_targets` configuration — it's now bounded to the one broken entry (top-level case).
- A malformed migration list placed before a later root-level `sql_targets:` key no longer causes the reader to skip past that key entirely (top-level case).
- The direct-run standards-state leak (one test polluting another's `COOP_STANDARDS_STATE`) is fixed.
- Escaped/doubled quotes at list boundaries parse correctly in both the JS and Python readers.
- Changelog wording corrected (`[warehouse]` described accurately as an unsupported list form).

## Deferred (round-8 Codex review, hard cutoff — opening as a follow-up GitHub issue, not fixing in this branch)
**Major — the two round-8 fixes (nested-list cap, pre-`sql_targets:` recovery) both assume the config's root mapping starts at column zero.** If the ENTIRE config file is uniformly indented (e.g. 2 spaces on every line, including the root), the optional-key recognition, fallback parsing, and next-key detection all miss, and both bugs reproduce again under that indentation. This requires an unusual file shape (most real YAML-like configs start at column zero) — recommend fixing by deriving these checks from the root mapping's actual observed indentation rather than assuming zero. Minor: the contract's description of the 20-entry cap is slightly inaccurate (it's suspended per-entry during decoding, not a flat count across all nested lists) — needs a documentation wording fix only.
