# Round 2 · dev fast lane

The dev lane covers live operations that edit no repository source. It saves the separate PLAN approval turn and rule-by-rule self-check. With no changed file, the standards checker already sends zero model requests.

| Item | Finding and evidence | Change | Verification |
| --- | --- | --- | --- |
| 1 · M1 | The old one-object rule admitted authored work despite the file-edit approval rule and the checker guideline (`docs/guardrails.md:8`, `extensions/coop-tools/index.ts:3555`). | `0da1c132` limits the lane to a named script, one live object from the user's script text, or one move of up to three named tables. Authored changes take the quick or full lane. | Old skill failed. Separate deletions of live-only eligibility, user-supplied text, authoring route, self-check wording and the no-file explanation each failed. |
| 2 · M2 | The global rule overrode the quick lane's dependency condition (`skills/coop-workflow/SKILL.md:40`). | `f8508a15` removes the global rule. | The single adjusted assertion at original `tests/workflow.test.mjs:200` now rejects the global production/drop/rename/truncate sentence. Restoring it failed. The quick-lane section matches v0.46.3. |
| 3 · m1 | The ask rule omitted a required fact with no default (`skills/coop-workflow/SKILL.md:107`). | `c46344fd` collects those facts in one question. | Old skill failed. |
| 4 · m2 | The brief-first heading could pass without instructions for open decisions (`tests/workflow.test.mjs:161`). | `6c08757b` keeps the heading check and pins the new sentence at line 162. | Old prompt failed. Deleting the protection against attributing a default to the user also failed. |
| 5 · m3 | An existing session grant can cover a matching dev write (`docs/guardrails-reference.md:112`). | `344efe86` clarifies write approvals in the README and release note. | Each old document failed independently. The release-note check also passed after a simulated version rollover. |
| 6 · m4/m5 | Labels alone missed shared identities and script targets that could not be resolved (`skills/coop-workflow/SKILL.md:71`). | `4d752898` excludes a shared server, database or item ID and treats unresolved targets as unlabelled. Covers dynamic SQL, procedure bodies, three-part and linked-server names. | Removing either condition failed independently. |
| 7 · m7 | Only the waiting path displayed runbook targets (`prompts/runbook.md:16`). | `b7bdeb91` loads coop-workflow and shows the title, steps, markers and targets before either path. Only the initial go-ahead depends on lane eligibility. | Old prompt failed. Restricting the preview or deleting the outside-lane wait also failed. |
| 8 · m8 | Five safeguards could be deleted independently while the workflow test stayed green. | `4f19991e` pins source-row deletion, whole-request preflight, Start-menu write approval, dev-only cleanup and the named-work qualifier in their respective instructions. | All five scratch deletions exited 0 before the new pins and 1 after. Restored files passed. |
| 9 · m9 | The guide descriptions still promised an opening question or a full spec for every edit (`README.md:418`, `extensions/coop-tools/README.md:87`, `extensions/coop-tools/index.ts:2818` and `:2848`). | `13f60f5d` corrects the descriptions and names what the Start-menu test exercises. | Documentation and test title only. The existing Start-menu assertions are intact. |
| 10 · m6 | The contract labels individual databases through primary and named entries (`.coop/project.example.yml:99` and `:113`). | `973573dd` documents the create-and-move conditions below. | Contract and workflow inspection. Report only. |
| 11 · trace | The checker returns before model selection for an empty file list, and uses the selected model and a single new message for changed files (`extensions/coop-tools/index.ts:3190`, `:3200`, `:3228`). | This report commit, identifiable with `git log -1 --format=%h --grep='^11 Trace'`. | The stub counts requests and inspects the model, provider and message list (`tests/standards-check.test.mjs:105` and `:139`). |

## Database creation followed by a move

Coop checks the entire request before the first write. A named setup script can qualify as part of one move of up to three named tables only when every setup effect serves that move, the script needs no authoring or source edit, and every target can be resolved from the text to a contract-labelled dev entry. This includes the database being created, the differently named source database and any other target the script uses. The contract supports a primary dev entry and additional named sets. A dev default or a shared dev-sounding name does not label a new database.

If either database lacks a dev entry, any identity overlaps test or prod, a target is unresolved, or another dev-lane exit applies, coop takes the full sequence before running the setup script. An independent setup operation also requires the full sequence. If the conditions hold, write approvals, live impact checks and per-table count reconciliation still apply. “Move” alone gives no permission to delete source rows.

Evidence from the contract and workflow is in `.coop/project.example.yml:99`, `.coop/project.example.yml:113` and `skills/coop-workflow/SKILL.md:67`.

## Decisions

- Accepted all findings within the owner's decisions. Write approvals retain their existing scope, including an applicable session approval. The existing destructive-operation exits still apply.
- Kept the report at `docs/REPORT-fast-lane.md` to respect the work boundary. At the repo root, Linux PowerShell expanded the updater fixture’s `*-*` argument to the report filename. Moving the report restored the literal Git argument. Item 6 groups m4 and m5 as specified. Items 10 and 11 change only the report.
- Against `origin/main`, the requested deleted-test-line count is **1**. Its entire diff is the explicitly requested title change at `tests/startmenu.test.mjs:74`. Zero baseline assertions were deleted. Round-one assertions added on the branch were updated where they required superseded wording.

## QUESTIONS

- Does the target contract label both databases and every target in the setup script before execution? If it does not, should this example be documented as a full-sequence task?
- Which part of the original interaction took the time? The checker trace showed no review-model switch or conversation-history replay. The separate PLAN turn, clarification exchanges and checklist are plausible costs. The stub measured zero checker calls for an empty file list and one selected-model call with one user message for changed files. End-to-end latency and time per turn require a timed session on the owner's workstation.

## Verification

| Command or check | Result |
| --- | --- |
| `bash tests/run.sh` | Exit 0 · `✓ all tests passed (gate lane)` |
| `COOP_TEST_EXTENDED=1 bash tests/run.sh` | Exit 0 · `✓ all tests passed (gate + extended lanes)` |
| `pwsh -NoProfile -File tests/run.ps1` | Exit 0 · `✓ PowerShell behavioral tests passed (gate lane)` |
| `pwsh -NoProfile -File scripts/check-context-budget.ps1` | Exit 0 · guardrails 6755/6850 bytes, default-off 7387 tokens, all-on 7550/8000 tokens. Existing limits passed. |
| `pwsh -NoProfile -File scripts/check-bom.ps1` | Exit 0 · `✓ BOM check passed` |
| CI Bash syntax and ShellCheck | Both exited 0 for `bin/coop`, `scripts/*.sh` and `tests/*.sh`. ShellCheck used `-S warning -e SC1091`. |
| PSScriptAnalyzer 1.24.0 under pwsh 7.4.6 | Exit 0 · 91 PowerShell files, zero Error-severity findings. |
| Other CI checks | CI YAML reader checks, JSON/YAML parsing (27/10 files), resource validation and esbuild for every extension exited 0. |

The first Bash runs exited 1 at the checkout guard after the shared `FETCH_HEAD` timestamp changed. Both full reruns used private Git metadata and passed the same guard. The first PowerShell attempt exited 1 because the isolated environment lacked the `python` command. Restoring that name for Python 3.12.3 exposed the root-filename problem described above. That superseded run was stopped after reproducing the wildcard expansion. After moving the report, a full run exited 1 when two doctor fixtures encountered an inaccessible directory in the inherited host PATH. The Azure SQL fixture passed independently with the CI tool paths, which were then used for the full rerun.

## Deferred and Windows verification

The harness reported optional skips for the installed Pi loader, the real PDF.js child and live coop-data-doc acceptance. The workflow checks exercise the instructions and stubbed checker transport. No live client operation or user-session latency was measured.

Windows CI or a workstation VM still needs to establish Windows PowerShell 5.1 parsing and behavior via `bin/coop.cmd`, including rejection of newer syntax such as `??` and runtime detection of unavailable parameters such as `ConvertFrom-Json -AsHashtable`. The BOM check ran locally. There are no PowerShell edits in this branch. Windows installer, shortcut and real signed-in workstation behavior were outside this Linux run.
