# Round 2 · dev fast lane

## Database creation followed by a move

Coop checks the entire request before the first write. A named setup script can qualify as part of one move of up to three named tables only when every setup effect serves that move, the script needs no authoring or source edit, and every target can be resolved from the text to a contract-labelled dev entry. This includes the database being created, the differently named source database and any other target the script uses. The contract supports a primary dev entry and additional named sets. A dev default or a shared dev-sounding name does not label a new database.

If either database lacks a dev entry, any identity overlaps test or prod, a target is unresolved, or another dev-lane exit applies, coop takes the full sequence before running the setup script. An independent setup operation also requires the full sequence. If the conditions hold, write approvals, live impact checks and per-table count reconciliation still apply. “Move” alone gives no permission to delete source rows.

Evidence from the contract and workflow is in `.coop/project.example.yml:99`, `.coop/project.example.yml:113` and `skills/coop-workflow/SKILL.md:67`.
