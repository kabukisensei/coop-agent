# /spec-first

Use the `coop-workflow` skill.

Before writing or changing anything for this task, produce a short **written
spec** and get my approval on it.

**Brief first.** If my request leaves any of these open, ask me about them (a few short
questions, one message) before you write the spec, and put my answers in it in my own
words: who the audience or consumer is, what is out of scope, and how we will both know
it is done. If I have a guess at the approach, ask for it too. Do not fill the gaps
with your own defaults and present the result as the plan.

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
