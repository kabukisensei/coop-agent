# Fabric Architecture Review

Use the `fabric-workspace-review` skill, following the `coop-workflow` steps.

Task: Review the architecture of this Fabric workspace: {{workspace}}
Concern: {{concern}}

Required steps:
1. Read `.coop/project.yml` for project context and use COOP's resolved Fabric and documentation task authority, including any deliberate project override.
2. Resolve `{{workspace}}` to a workspace name/id from the contract's `fabric` section and report its environment (dev/test/prod). Use the workflow’s “When to ask” rule if its identity is unclear.
3. Use the Fabric MCP (read-only: list / read / inspect) to enumerate workspace items — lakehouses, warehouses, pipelines, notebooks, semantic models, reports. Never call create/update/delete/deploy.
4. Read existing docs/lineage (the `data_doc` tool, `command="lineage"`) to map how items connect across the medallion layers.
5. Use the Microsoft Learn MCP for current Fabric guidance where the design touches Microsoft recommendations.
6. Assess the architecture against `{{concern}}`: layer separation (bronze/silver/gold), capacity and refresh patterns, naming and workspace hygiene, lineage integrity, security/least-privilege.
7. Write a short PLAN of findings and recommended actions — read-only first; do not edit anything until the user approves.
8. With approval, update Markdown docs and diagrams and append a review entry to the daily log.
9. Do not commit any source and never run deployments. Commit docs/logs/site only with approval.
