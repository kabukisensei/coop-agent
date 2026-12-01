# /pr-description

Use the `git-helper` skill.

Draft a PR description for the current working tree: run `git status` and
`git diff` (read-only), then output **Summary**, **Changes**, **Lineage impact**,
**Standards & validation** (each check PASS, FAIL or NOT RUN, with what it does not prove), **Decisions & assumptions** (defaults chosen, scope left out, anything taken as true without checking) and **Rollback** sections. If the user asked for a
commit message instead, draft it in Conventional Commits style.

Draft only — do not commit, push, or merge; a human owns the commit and the PR.
