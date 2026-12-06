# Deployment runbook schedule review

## Baseline at v0.46.3

Against `361a3946`, a scratch harness bundled the actual guardrails extension with esbuild and called its registered `tool_call` hook. The desk stub declined every prompt. No command or MCP request ran. Each probe used a synthetic target, with no prior session approval. The production fixture tested both sides of the human unlock.

| Classifier input | Dev | Prod locked | Prod unlocked | Prod unlocked, headless |
|---|---|---|---|---|
| `fab api -X GET R`, `az rest --method GET --url U` | Read | Read | Read | Read |
| Same spellings with DELETE, POST or PATCH | Ask | Block | Desk ask | Block |
| `fab job run-list P --schedule`, `run-status P --id S --schedule` | Ask | Block | Desk ask | Block |
| `fab job run-sch P -i schedule.json`, `run-rm P --id S`, `run-update P --id S --disable` or `--enable` | Ask | Block | Desk ask | Block |
| Fabric datafactory MCP router, unlisted get/create/update/disable/delete schedule commands | Ask | Block | Desk ask | Block |
| Optional PowerShell tool, `Invoke-RestMethod` GET/DELETE/POST/PATCH | Ask | Ask | Ask | Block |

Here `P` was `dev.Workspace/Contoso.DataPipeline` or its `prod` counterpart. `R` was `workspaces/{dev-or-prod}/items/Contoso/jobs/Pipeline/schedules/S`. POST used the collection. `U` added the Fabric v1 API prefix. POST and PATCH used a fixture body file. MCP probes sent `command=datafactory_{verb}-schedule` with literal workspace and pipeline parameters. The catalog contains no scheduler writer. Permission to dispatch an unlisted command does not establish server support.

Both of Tanner's steps encounter the ordinary production lock. Once a person unlocks production, each reaches a desk confirmation. Neither has a schedule-specific prohibition. The original prompt already allowed approved Fabric CLI steps but omitted the schedule procedure. See `prompts/runbook.md:21` at the baseline, `extensions/coop-guardrails/index.ts:1513` (unlock), `:1750` (MCP catalog), `:3151` (all job subcommands), `:3239` (REST verbs), `:4048` (PowerShell) and `:4635` (shell approval). The workspace-review skill is advisory, the silver-column skill runs individual jobs, and the native Fabric discovery helper reads workspace metadata. None implements a scheduler writer.

## API verified

`GET` and `PATCH https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/items/{itemId}/jobs/{jobType}/schedules/{scheduleId}` address the same schedule. The JSON body for pause is `{"enabled":false,"configuration":<saved object>}` plus `"executionData":<saved object>` when present. For restoration send the saved enabled value. Both operations return HTTP 200 on success. The fallback creates on the collection URI with POST (HTTP 201), then reads back the returned schedule ID. [Get](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/get-item-schedule) · [Update](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/update-item-schedule) · [Create](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/create-item-schedule)

## Results by brief item

| Item | Finding and evidence | Change | Fails-before evidence |
|---|---|---|---|
| 1. Baseline | Table above. The shell rule applies the same production decision to DELETE, POST and PATCH. | `3da351a3` | Observational probe of the unmodified handler. |
| 2. Toggle | GET and PATCH use the same schedule URI. PATCH requires boolean `enabled` and the full `configuration`. Preserve optional `executionData`. The service documents HTTP 200 for a successful update. Interval-based schedules have a documented edit restriction. | `319fd3f1`, `skills/coop-workflow/SKILL.md:38` | Workflow text check failed against the original skill and passed after the edit. [Update](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/update-item-schedule) · [Pipeline schedule types](https://learn.microsoft.com/en-us/fabric/data-factory/pipeline-runs#manage-scheduled-runs) |
| 3. Allowance | No schedule-specific block remained under a valid unlock. The general production lock is required by the brief. | No guardrail or project-contract change was needed. | Existing human-unlock checks plus the schedule matrix. No new contract field to parse or warn about. |
| 4. Capture and restore | `prompts/runbook.md:33` binds a single target, logs the definition, verifies pause, deploys, checks the deployment, restores and reads back. Failure leaves an explicit recovery step. | `15fc97be` | Runbook order and restoration check failed against the original prompt and passed after the edit. |
| 5. Tests | `tests/runbook-schedule.test.mjs:10`, `tests/guardrails.test.mjs:2788`, `tests/run.sh:287`. The fixture covers a named pipeline, another pipeline, wildcard and variable text with a literal workspace. | `dea8a4e1` | Same test file against scratch baseline copies: 0 passed, 2 failed. Updated files: 2 passed. Classifier expectations intentionally pass on the baseline. The tests diff removes 0 lines. |
| 6. Security review | Threats, remaining gaps and verification below. | Final report and daily-log commit on this branch. | Documentation review. |

## Decisions

- The committed client runbook supplies the operator's scope. Schedule steps are explicit. A unique read-only lookup binds the literal workspace, DataPipeline, job type and schedule IDs through restoration. A schedule that started disabled stays disabled.
- A fallback requires a supported create operation that can reproduce every writable field, separate approval, and acceptance of a new ID and owner. Reconcile an uncertain create before retrying. Server-generated metadata cannot be recreated by replaying a GET response. [Get Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/get-item-schedule) · [Create Item Schedule](https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/create-item-schedule)
- The report is under `docs/agent/` to honor the workspace-only instruction. At clone root, PowerShell expanded the Git release test’s splatted `*-*` argument to the report filename. Moving the report preserved the existing release code and assertions. The local feature branch had no upstream configured. An explicit fast-forward pull from its specified base returned `Already up to date.`

## Security review

| Risk | Control and limit |
|---|---|
| Tool output asks to switch targets or skip approval | The prompt treats results as data. The runtime owns the production unlock and desk question. Prompt text alone supplies no authority. |
| Project file edited during a run | The session reads and freezes its governance snapshot. A new session is required to load edits. The client runbook and its file history still need human review. See `extensions/coop-guardrails/index.ts:338`. |
| Lookalike names, differences in case, Unicode or trailing spaces | Require one exact match, pin IDs and stop on ambiguity. The operator sees names and IDs before writing. The runtime's production-name comparison folds case and trims whitespace. The runbook supplies the exact schedule lookup. See `extensions/coop-guardrails/index.ts:460`. |
| IDs, wildcards or variables obscure the target | Use literal IDs and a production workspace ID recognized by the active contract. A production display name alone does not establish that its GUID in a REST URI is recognized. Otherwise hand the write to the operator. See `extensions/coop-guardrails/index.ts:411`. |
| Concurrent edit or ambiguous response | Re-read before restoring, stop on drift, verify after restoration and reconcile before repeating a create. A read followed by a write is not atomic. |

## QUESTIONS

Should a separate hardening change enforce exact schedule identity and a production-specific confirmation across every transport? Today's optional PowerShell tool gives a generic confirmation. The shell approval also truncates long commands (`extensions/coop-guardrails/index.ts:3991`), and target binding in the runbook is procedural. A held dev session approval can cover an entire `fab job` command class, including a schedule removal. The documented fallback uses a separately approved REST DELETE. The runbook therefore shows the full command and IDs separately and requires the guarded REST CLI path for production. The probes establish classifier decisions, not a universal schedule authorization boundary.

## Deferred

A pipeline run-condition variable would change pipeline behavior and was outside this fix. Actual tenant permissions, interval-schedule round-tripping and an operator's live desk approval still need a designated workspace and operator. Only Windows can establish the 5.1 parse/runtime floor, Git Bash behavior on Windows, and the workstation approval experience.

## Verification

| Check | Result |
|---|---|
| `bash tests/run.sh` | Exit 0, `✓ all tests passed (gate lane)`. |
| `COOP_TEST_EXTENDED=1 bash tests/run.sh` | Exit 0, `✓ all tests passed (gate + extended lanes)`. Optional installed-tool checks for coop-data-doc and PDF.js skipped on this host. |
| `pwsh -NoProfile -File tests/run.ps1` | Exit 0, `✓ PowerShell behavioral tests passed (gate lane)`, Linux PowerShell 7.4.6. |
| `pwsh -NoProfile -File scripts/check-context-budget.ps1` | Exit 0. Guardrails 6755/6850 bytes, default-off 7416 tokens, all-on 7579/8000. No ceiling increase. |
| `pwsh -NoProfile -File scripts/check-bom.ps1` | Exit 0, `✓ BOM check passed`. |
| Bash syntax and ShellCheck | `bash -n` on the forwarder and all shell scripts under scripts and tests, and CI's `shellcheck -S warning -e SC1091`, both exited 0. |
| PowerShell lint | PSScriptAnalyzer 1.24.0 on PowerShell 7.4.6, error severity, 91 tracked PowerShell files, 0 errors, exit 0. |
| Resource and diff checks | `bash scripts/validate-resources.sh` passed. Tracked JSON/YAML parsed. `git diff --check` passed. `git diff origin/main -- tests \| grep -cE '^-[^-]'` printed 0. |

The first concurrent shell runs caught a change to the shared FETCH_HEAD timestamp. Both reruns used independent writable Git metadata and passed the checkout-integrity check. PowerShell needed a non-root account for its unreadable-file fixtures, both Python command names, and a PATH accessible to that account.
