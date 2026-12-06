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

Both of Tanner's steps encounter the ordinary production lock. Once a person unlocks production, each reaches a desk confirmation. Neither has a schedule-specific prohibition. The original prompt already allowed approved Fabric CLI steps but omitted the schedule procedure. See `prompts/runbook.md:12` at the baseline, `extensions/coop-guardrails/index.ts:1513` (unlock), `:1750` (MCP catalog), `:3151` (all job subcommands), `:3239` (REST verbs), `:4048` (PowerShell) and `:4635` (shell approval). The workspace-review skill is advisory, the silver-column skill runs individual jobs, and the native Fabric discovery helper reads workspace metadata. None implements a scheduler writer.
