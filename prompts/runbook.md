# Run a client runbook

Load the `coop-workflow` skill and follow its “When to ask” rule. Walk the
client's runbook step by step with the user.

Usage: `/runbook <name>` runs `.coop/runbooks/<name>.md` (beside the committed
`.coop/project.yml`); `/runbook` alone lists the runbooks the client has.

Required steps:

1. Find the runbook. Read `.coop/runbooks/<name>.md` from the folder that holds
   the project file (or the client home repository beside this one). No such
   file: list the `.md` files in that folder and stop. No folder: say the client
   has no runbooks yet and that one is a numbered Markdown list of steps, each
   marked `(manual)`, `(coop)` or `(check)`, committed under `.coop/runbooks/`.
2. Read every step and resolve its targets against the project file. Always show
   the runbook title and list each step with its marker and targets. If the user
   named the work and the entire runbook fits the dev lane, start the first step.
   Otherwise wait for the user's go before the first step.
3. Walk the steps in the file's order, never skipping or reordering one. A
   `(manual)` step is the user's: state it, wait until they say it is done. A
   `(check)` step: say what to confirm and wait for the answer; a "no" stops the
   runbook. A `(coop)` step: do it with the tools it names (`schema_compare`,
   `fabric_sql_query`, `sql_source`, `data_doc`, the Fabric CLI), under the usual
   guardrails: production writes keep the production go-ahead and per-statement
   approval, dev writes keep their approvals. Report each step's result in one
   or two lines before moving on.
4. A failed step stops the runbook. Say what failed, what already ran, and what
   is left; do not continue past it on your own.
5. At the end, summarize: each step with done / skipped by the user / failed,
   anything the runbook says to verify afterwards, and anything the steps
   showed the runbook itself should change (offer the edit as a diff; the user
   commits it).
