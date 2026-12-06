# /spec-first

Use the `coop-workflow` skill.

Before writing or changing anything for this task, produce a short **written
spec** and get my approval on it.

**Brief first.** Use the conversation, project file and repository to identify the
audience, scope and finish line. Include any approach I already proposed.
If audience, scope or finish line is still open after reading, ask once and
never present a default as the user's decision. Follow the workflow’s “When to
ask” rule for other gaps. Record obvious defaults in
the spec and final summary.

The spec covers:

- **Goal** — the outcome in one or two sentences.
- **Constraints** — COOP's resolved standards task authority (including any
  deliberate project override), guardrails, and any
  non-negotiables (backups, never-commit-source, production-safety).
- **Data model / objects** — the SQL objects, DAX measures, semantic-model
  tables, or reports in scope, and their lineage (look up upstream/downstream
  with the `data_doc` tool, `command="lineage"`, before broad reads).
- **Interfaces** — the queries, endpoints, refresh paths, or report pages
  touched.
- **Edge cases** — nulls, late/duplicate data, incremental-refresh windows,
  permission boundaries.
- **Done when** — the tangible finish line, fixed now so it cannot be argued later: a
  named query and the result it must return, a row-count reconciliation, a check
  turning from FAIL to PASS, a screenshot or log. Not "it looks right".
- **Test / validation plan** — which checks will prove it works: the standards
  self-check (every rule met, or a user exception / stated reason for each deviation), BPA, `fabric-cicd` validate,
  tests. For each check, also say what it would **not** catch.
- **Assumptions** — what you are taking as true and have not verified, and the earliest
  signal that one is wrong.

Keep the spec focused — read the object plus its immediate lineage neighbors, not
the whole estate. Present the spec as a PLAN and wait for approval before editing.
