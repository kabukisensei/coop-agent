// Tests that the vertical-slice workflow and live-data test hook are wired into
// the skill, prompt, and project contract templates.
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const skill = readFileSync(join(ROOT, "skills/coop-workflow/SKILL.md"), "utf8");
assert.ok(skill.includes("## Slice by default"), "skill has 'Slice by default' section");
assert.ok(skill.includes("Failing check before"), "skill requires a failing check before the slice");
assert.ok(skill.includes("Passing check after"), "skill requires a passing check after the slice");
assert.ok(skill.includes("Why this slice first"), "skill requires why this slice is first");
assert.ok(skill.includes("slice-specific test"), "skill requires slice-specific tests");
assert.ok(skill.includes("capture a baseline"), "skill requires baseline before the change");
assert.ok(skill.includes("exact data condition"), "skill requires exact data condition to check");
assert.ok(skill.includes("default runner"), "skill treats configured command as optional default runner");
assert.ok(skill.includes("each slice still defines its own specific test"), "skill keeps test definition in the slice");
assert.ok(skill.includes("What would prove this slice wrong"), "skill requires early-warning signals");
assert.ok(skill.includes("What I’ll watch"), "skill requires concrete drift checks");
assert.ok(skill.includes("Stop-and-ask triggers"), "skill requires pause triggers");
assert.ok(skill.includes("Execute an approved slice without checkpoint stops"), "skill requires uninterrupted approved-slice execution");
assert.ok(skill.includes("do not ask the user to say"), "skill forbids repeated continue prompts");
assert.ok(skill.includes("internal steps, not reportable"), "skill makes internal checkpoints non-blocking");
assert.ok(skill.includes("An approved Dev/test validation pattern remains approved"), "skill preserves validation approval through the slice");
assert.ok(skill.includes("more than one edit"), "skill permits tightly related edits in one outcome slice");
assert.ok(skill.includes("Only after the passing check completes"), "skill delays reporting until the slice passes");
assert.ok(skill.includes("assumptions were invalidated"), "skill checks assumptions after the slice");
assert.ok(skill.includes("explain what happened"), "skill requires post-slice explanation");
assert.ok(skill.includes("Live-data tests between slices"), "skill documents live-data test hook");
assert.ok(skill.includes("### Verify with data (SQL slices)"), "skill makes verify-with-data concrete for SQL (SQ5)");
assert.ok(skill.includes("re-run exactly the same queries"), "skill re-runs the baseline queries after the edit");
assert.ok(skill.includes("**No-change refactors.**") && skill.includes("`EXCEPT` in both directions"), "skill proves a no-change refactor with a whole-output comparison");
assert.match(skill, /writes go only to the\s+default dev target/, "skill confines verify writes to dev");
assert.match(skill, /never a verify\s+target/, "skill keeps production out of verification");
assert.ok(skill.includes("tests.live_data.enabled"), "skill references the config key");
assert.ok(skill.includes("/slice-next"), "skill references the /slice-next prompt");
assert.ok(skill.includes("resolved standards task authority"), "workflow uses the resolved standards authority abstraction");
assert.ok(!/standards\.(sql|dax|fabric|documentation|semantic_model)/.test(skill), "workflow does not instruct agents to read contract standards paths");

const prompt = readFileSync(join(ROOT, "prompts/slice-next.md"), "utf8");
assert.ok(prompt.includes("# /slice-next"), "prompt exposes /slice-next command");
assert.ok(prompt.includes("slice-specific test"), "prompt asks for slice-specific test");
assert.ok(prompt.includes("capture a baseline"), "prompt asks for baseline before the change");
assert.ok(prompt.includes("exact data condition"), "prompt asks for exact data condition");
assert.ok(prompt.includes("specific query/measure/command"), "prompt asks for specific live-data test");
assert.ok(prompt.includes("Passing check after"), "prompt asks for passing check after");
assert.ok(prompt.includes("Verify with data"), "prompt asks for the before/after data queries (SQ5)");
assert.ok(prompt.includes("Why this slice now"), "prompt asks for why this slice now");
assert.ok(prompt.includes("Assumptions I’m making"), "prompt asks for assumptions");
assert.ok(prompt.includes("What would prove this slice wrong"), "prompt asks for early-warning signals");
assert.ok(prompt.includes("Stop-and-ask triggers"), "prompt asks for pause triggers");
assert.ok(prompt.includes("Wait for my approval"), "prompt waits for approval before editing");
assert.ok(prompt.includes("without interim checkpoint stops"), "prompt requires uninterrupted approved-slice execution");
assert.ok(prompt.includes("only after the slice passes"), "prompt reports only after completion");
assert.ok(prompt.includes("tests.live_data.enabled"), "prompt references live-data config");

const explain = readFileSync(join(ROOT, "prompts/explain.md"), "utf8");
assert.ok(explain.includes("# /explain"), "prompt exposes /explain command");
assert.ok(explain.includes("teaching an experienced"), "explain prompt targets expert review");
assert.ok(explain.includes("What would make this approach wrong"), "explain prompt asks for warning signs");

const example = readFileSync(join(ROOT, ".coop/project.example.yml"), "utf8");
assert.ok(example.includes("tests:"), "example project has tests section");
assert.ok(example.includes("live_data:"), "example project has live_data section");
assert.ok(example.includes("between_slices:"), "example project has between_slices key");
assert.ok(example.includes("require_approval:"), "example project has require_approval key");
assert.equal((example.match(/^  environment_names:$/gm) || []).length, 2, "example project separates Warehouse and semantic-model environments");
assert.ok(example.includes("resolved standards task authority"), "example workflow points to resolved standards authority");

const fallback = readFileSync(join(ROOT, ".coop/project.yml"), "utf8");
assert.ok(fallback.includes("tests:"), "fallback project has tests section");
assert.ok(fallback.includes("live_data:"), "fallback project has live_data section");
assert.equal((fallback.match(/^  environment_names:$/gm) || []).length, 2, "fallback project separates Warehouse and semantic-model environments");
assert.ok(!/^standards:\s*$/m.test(fallback), "bundled fallback omits generated standards overrides");
assert.ok(fallback.includes("resolved standards task authority"), "bundled workflow points to resolved standards authority");
// #93: powerbi-mcp-server is retired; neither bundled contract declares a `powerbi` MCP.
for (const [name, text] of [["example", example], ["fallback", fallback]]) {
  assert.doesNotMatch(text, /^  powerbi:|readonly_flag/m, `${name} project must not declare the retired powerbi MCP`);
  // #98: no policy field the guardrails do not read.
  assert.doesNotMatch(text, /live_discovery|allowed_default_actions|requires_approval_actions/, `${name} project must not carry unenforced policy fields`);
}

const agentDocs = [
  "AGENTS.md",
  "docs/architecture.md",
  "skills/fabric-workspace-review/SKILL.md",
].map((path) => [path, readFileSync(join(ROOT, path), "utf8")]);
for (const [path, content] of agentDocs) {
  assert.ok(!/standards\.(sql|dax|fabric|documentation|semantic_model)/.test(content), `${path} does not instruct agents to read contract standards paths`);
}
assert.ok(agentDocs[0][1].replace(/\s+/g, " ").includes("resolved standards task authority"), "root AGENTS establishes the resolved standards authority abstraction with explicit override precedence");

// /semantic-model-review was retired (suite review 2026-12-03): /clean-model
// covers it and coop-workflow carries the steps it restated.
assert.ok(!existsSync(join(ROOT, "prompts/semantic-model-review.md")), "prompts/semantic-model-review.md is retired; /clean-model reviews a semantic model");
for (const path of ["README.md", "docs/architecture.md", "vibes/fabric.txt", "vibes/tips.txt", "vibes/professional.txt", "vibes/data-doc.txt"]) {
  assert.ok(!readFileSync(join(ROOT, path), "utf8").includes("semantic-model-review"), `${path} does not name the retired /semantic-model-review`);
}
// A prompt never tells coop to scan or build lineage docs on its own: the data_doc
// tool, docs/guardrails.md and the lineage note all say "never scan or build unasked".
for (const name of readdirSync(join(ROOT, "prompts")).filter((f) => f.endsWith(".md"))) {
  assert.doesNotMatch(readFileSync(join(ROOT, "prompts", name), "utf8"), /coop-data-doc (scan|build)\b|data_doc[^\n]*\b(scan|build)\b/, `prompts/${name} does not tell coop to scan or build lineage docs unasked`);
}
const authoritySurfaces = [
  "prompts/spec-first.md",
  "prompts/fabric-architecture-review.md",
  "prompts/discovery.md",
  "docs/guardrails-reference.md",
  "README.md",
  "lib/project-contract.mjs",
  "bin/coop.ps1",
].map((path) => [path, readFileSync(join(ROOT, path), "utf8")]);
for (const [path, content] of authoritySurfaces) {
  assert.ok(/resolved[\s\S]{0,100}task authority/i.test(content), `${path} points agents to resolved standards task authority`);
  assert.ok(!/standards from `?\.coop\/project\.yml`?|\.coop\/project\.yml(?:`)?\s*(?:\+|and)\s*the relevant standards/i.test(content), `${path} does not present the contract as the default standards source`);
  assert.ok(!/single source of truth[\s\S]{0,120}standards[\s\S]{0,120}\.coop\/project\.yml/i.test(content), `${path} does not call the project contract the single standards authority`);
}

// Schema Manager column adds: the generic skill is driven by the contract's
// warehouse_manager block, stays on dev/test, and carries no client bindings.
const silverSkill = readFileSync(join(ROOT, "skills/add-silver-columns/SKILL.md"), "utf8");
assert.match(silverSkill, /^name: add-silver-columns$/m, "add-silver-columns skill is named");
assert.ok(silverSkill.includes("warehouse_manager"), "add-silver-columns reads the contract block");
assert.ok(silverSkill.includes("coop-workflow"), "add-silver-columns runs inside coop-workflow");
assert.match(silverSkill, /Only `dev` and `test`/, "add-silver-columns runs on dev and test only");
assert.match(silverSkill, /drops and\s+recreates/, "add-silver-columns discloses the drop and recreate");
assert.match(silverSkill, /never\s+runs?\s+(?:a\s+)?parent|`never_run` parent/i, "add-silver-columns never runs parent pipelines");
assert.doesNotMatch(silverSkill, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, "add-silver-columns carries no item ids");
for (const key of ["# warehouse_manager:", "#   pipelines:", "#     create_silver_table:", "#     load_silver_table:", "#   never_run:", "#   environments:"]) {
  assert.ok(example.includes(key), `example project documents ${key.trim()}`);
}

const guardrails = readFileSync(join(ROOT, "docs/guardrails.md"), "utf8");
assert.ok(guardrails.includes("vertical slices"), "guardrails reference vertical slices");
assert.ok(guardrails.includes("tests.live_data.enabled"), "guardrails reference live-data test hook");
assert.ok(guardrails.includes("/slice-next"), "guardrails reference /slice-next prompt");
assert.ok(guardrails.includes("/explain"), "guardrails reference /explain prompt");
assert.ok(guardrails.includes("does not expire after each internal step"), "guardrails preserve slice approval");
assert.ok(guardrails.includes("messages are non-blocking"), "guardrails forbid progress checkpoints from ending a slice");

// SQL comments: a fence names the person's Microsoft account email and the date, the comment says why, and
// every place that names the marker names the same form (the wiki's SQL Conventions).
const fence = /`-- > Begin <Name> via coop <YYYY-MM-DD>`[\s\S]{0,60}`-- < End <Name> via coop <YYYY-MM-DD>`/;
const oldMarker = /for <user>|-- coop YYYY|coop\s+comment\s+line/;
// A Windows checkout has CRLF line endings, so these checks read the text with LF.
const guardrailsLf = guardrails.replace(/\r\n/g, "\n");
const sqlEdits = guardrailsLf.split("## Mark your SQL edits")[1]?.split("\n## ")[0] || "";
assert.match(sqlEdits, fence, "guardrails fence every SQL change with the person's name and the date");
assert.match(sqlEdits, /`<Name>`: the email `az account show --query user\.name -o tsv` returns, exactly; never a nickname\. No email: ask once before editing\./, "guardrails take the name from the Microsoft account, never a nickname, and ask once when it gives no email");
assert.match(sqlEdits, /Comments say why, never what or how/, "guardrails ask for the why, not what the code does or how it works");
assert.match(sqlEdits, /Fence only changed lines[\s\S]*via coop <YYYY-MM-DD>`, the business reason, code,/, "the fence holds the changed lines only and opens with the business reason");
assert.match(guardrailsLf, /Comments say why, never what or how\.[^\n]*\n\n## Lean SQL\n\n[^\n]*Each function you keep gets a `--` comment naming that evidence\. Never write a D365 enum/, "the why rule stands beside the function-evidence rule, which has no exception");
assert.match(sqlEdits, /Plan and tidy old ones \(SQL Conventions\)/, "guardrails tidy the module's old comments and point to the article");
assert.ok(!guardrailsLf.includes("for <user>: <what and why>"), "guardrails no longer name the old one-line marker");
for (const path of ["prompts/new-load.md", "prompts/new-fact.md", "prompts/new-dimension.md", "skills/add-silver-columns/SKILL.md"]) {
  assert.match(readFileSync(join(ROOT, path), "utf8"), fence, `${path} names the fence`);
  assert.match(readFileSync(join(ROOT, path), "utf8"), /business\s+reason/, `${path} asks for the business reason`);
}
const markerDocs = [
  ...readdirSync(join(ROOT, "prompts")).filter((f) => f.endsWith(".md")).map((f) => `prompts/${f}`),
  ...readdirSync(join(ROOT, "skills")).map((d) => `skills/${d}/SKILL.md`).filter((f) => existsSync(join(ROOT, f))),
];
for (const path of markerDocs) {
  const body = readFileSync(join(ROOT, path), "utf8");
  assert.doesNotMatch(body, oldMarker, `${path} does not name the old marker`);
  if (body.includes("via coop")) {
    assert.match(body, fence, `${path} names the whole fence`);
    assert.doesNotMatch(body, /git config user|git name|OS login/i, `${path} does not take the fence name from git or the OS login`);
  }
}
assert.doesNotMatch(sqlEdits, /git config|git name|OS login/i, "guardrails do not take the fence name from git or the OS login");
assert.match(silverSkill, /`<Name>` is the email `az account show --query user\.name -o tsv` returns[\s\S]{0,80}if it returns no email, ask once before you edit/, "add-silver-columns takes the fence name from the Microsoft account");
assert.match(silverSkill, /commented column lines are not stale comments/, "add-silver-columns never tidies away the columns still to add");
// The budget counts a Windows checkout: one more byte per line.
const guardrailsLimit = Number(/GUARDRAILS_LIMIT_BYTES = (\d+)/.exec(readFileSync(join(ROOT, "scripts/check-context-budget.ps1"), "utf8"))[1]);
assert.ok(Buffer.byteLength(guardrailsLf) + guardrailsLf.split("\n").length - 1 <= guardrailsLimit, "guardrails fit their byte budget with Windows line endings");

// QL1: small tasks take the quick lane; the guardrails are the same in both lanes.
assert.ok(skill.includes("## Quick lane (small tasks)"), "workflow has a quick lane");
assert.ok(skill.includes("No separate plan turn"), "the quick lane drops the separate plan turn");
assert.ok(skill.includes("desk-only production approvals never change"), "the quick lane keeps every guardrail");
assert.ok(guardrails.includes("coop-workflow quick lane"), "guardrails name the quick lane");

// Evidence reporting: every check is PASS, FAIL or NOT RUN, and a speed claim needs timings.
const handoff = readFileSync(join(ROOT, "prompts/handoff.md"), "utf8");
assert.ok(skill.includes("**PASS**, **FAIL** or **NOT RUN**"), "the summary reports each check as PASS, FAIL or NOT RUN");
assert.ok(skill.includes("Never report a check you did not run as passed"), "a check that did not run is never reported as passed");
assert.ok(skill.includes("**Speed claims.**"), "a speed claim needs before and after measurements");
assert.ok(handoff.includes("PASS, FAIL or NOT RUN"), "the handoff reports each check as PASS, FAIL or NOT RUN");

// Critical thinking: a brief and a fixed finish line up front, decisions and gaps in the
// handoff, and three read-only prompts that keep the person's own judgment in the loop.
const specFirst = readFileSync(join(ROOT, "prompts/spec-first.md"), "utf8");
const prDesc = readFileSync(join(ROOT, "prompts/pr-description.md"), "utf8");
assert.ok(specFirst.includes("**Done when**"), "/spec-first fixes the finish line up front");
assert.ok(specFirst.includes("**Brief first.**"), "/spec-first asks for the brief before it writes the spec");
assert.match(specFirst.replace(/\s+/g, " "), /If audience, scope or finish line is still open after reading, ask once and never present a default as the user's decision/);
assert.ok(handoff.includes("**Decisions & assumptions**"), "the handoff lists decisions and assumptions");
assert.ok(handoff.includes("**What the checks did not prove**"), "the handoff says what the checks did not prove");
assert.ok(prDesc.includes("Decisions & assumptions"), "the PR description lists decisions and assumptions");
assert.ok(skill.includes("**A green check proves one thing.**"), "workflow says what a green check does and does not prove");
for (const name of ["blindspots", "devil", "quiz"]) {
  const body = readFileSync(join(ROOT, `prompts/${name}.md`), "utf8");
  assert.match(body, new RegExp(`^# /${name}\\r?\\n`), `/${name} prompt exists`);
  assert.ok(body.includes("coop-workflow"), `/${name} uses the coop-workflow skill`);
  assert.ok(/[Rr]ead-only/.test(body), `/${name} is read-only`);
}
assert.match(readFileSync(join(ROOT, "prompts/devil.md"), "utf8"), /do not send\s+client data to another model/, "/devil keeps client data on the signed-in model");
assert.match(readFileSync(join(ROOT, "prompts/devil.md"), "utf8"), /Run no SQL and no live\s+query/, "/devil reads local lineage only and leaves live checks to the person");
assert.match(readFileSync(join(ROOT, "skills/coop-workflow/SKILL.md"), "utf8"), /keep\s+the\s+person's\s+judgment\s+in\s+the\s+loop/, "coop-workflow keeps the person, not the agent, as the judge of what ships");
assert.match(readFileSync(join(ROOT, "skills/git-helper/SKILL.md"), "utf8"), /PASS,\s+FAIL\s+or\s+NOT\s+RUN[\s\S]*Decisions\s+&\s+assumptions/, "git-helper PR template carries the verification and decisions sections");

// Reader-facing policy reaches agents through skills, tool descriptions and tips too.
const policyPaths = [
  ...readdirSync(join(ROOT, "skills")).map((name) => `skills/${name}/SKILL.md`).filter((path) => existsSync(join(ROOT, path))),
  ...readdirSync(join(ROOT, "prompts")).filter((name) => name.endsWith(".md")).map((name) => `prompts/${name}`),
  "extensions/coop-tools/index.ts", "extensions/coop-tools/README.md",
  "docs/guardrails-reference.md", "docs/tool-contract.md", "docs/architecture.md",
  "vibes/professional.txt", "vibes/tips.txt",
];
const stalePolicy = [
  /production reads? (?:still )?(?:asks?|requires? approval)|production(?: or (?:an? )?unresolved)? (?:target|access) (?:still )?asks?\b/i,
  /approval-gated bounded Fabric SELECT|production-read (?:and edit approvals|session)|production-read-session-granted/i,
  /production: one question per session|before a live query to see what this session is already allowed to read/i,
  /test reads keep the `TOP|approved session scope covers matching single `SELECT`|fabric-sqlendpoint \(SQL asks\)/i,
  /\*\*(?:Scan|Build)\.\*\* Run `coop-data-doc|— `scan` to refresh `graph.json`, then read|to run `data_doc \(build\)` if the docs look stale/,
];
const stalePaths = policyPaths.filter((path) => {
  const content = readFileSync(join(ROOT, path), "utf8").replace(/\s+/g, " ");
  return stalePolicy.some((pattern) => pattern.test(content));
});
assert.deepEqual(stalePaths, [], "policy text must agree with the live-read and requested-lineage rules");

// Scope checks to the actual lane so a safety term elsewhere cannot satisfy an exit.
const flat = (value) => value.replace(/\s+/g, " ");
assert.doesNotMatch(flat(skill.split("## Quick lane (small tasks)")[0]), /full sequence for any production write, drop, rename or truncate/);
const dev = flat(skill.split("## Dev lane (simple operations on dev)")[1]?.split("## When to ask")[0] || "");
for (const requirement of [
  /quick lane above for a small source edit/,
  /contract labels every target dev, including both databases .* every target the script uses/,
  /A dev entry is outside the lane when a test or prod entry has the same server and database together, or the same item ID or SQL endpoint ID\./,
  /A different database on the same server is a different target\./,
  /Compare primary and named entries as well: a lakehouse `sql_endpoint_id` shared between dev and test or prod excludes the dev target/,
  /A target you cannot resolve from the script text counts as unlabelled\. Check dynamic SQL, called procedure bodies, three-part names and linked-server names/,
  /only for live operations that edit no repository source/,
  /If coop authors or rewrites SQL, DAX or model source or an object definition, anything beyond the user's own script text, use the quick lane above for a small source edit that meets its conditions, or use the full sequence/,
  /run one named script, create or alter one live dev object from the user's own script text, or move up to three named tables between dev databases in one data move/,
  /setup script for that same move .* all its effects serve that move/,
  /Every data move, including one run by a named script, requires the request to name every table\. A move of four or more tables takes the full sequence/,
  /Independent operations need the full sequence/,
  /no client-facing, report or semantic-model change/,
  /delete must name the exact data to delete in the user's request/,
  /Read the target first.*Inspect the script and its effects before running it/,
  /`sql_impact` before a live object change and `data_doc` lineage when built docs exist/,
  /Before taking the shortcut for a live object change, verify that the default connection used by `sql_impact` reaches the intended dev object's database/,
  /If the tool cannot address that database or the match is uncertain, use the full sequence before any write/,
  /read both sides and establish the expected row-count change for each table/,
  /Skip the separate PLAN approval turn and the step 7 rule-by-rule self-check/,
  /With SQL source control on, a live object change is a source edit, also when a named script makes it: use the quick lane when its conditions hold, or the full sequence/,
  /A run that stays in this lane changes no SQL, DAX or model file, so there is no `standards_check` request to skip/,
  /Keep secrets out and use the usual governed write path with every required approval/,
  /Keep the configured task log/,
  /summary of what ran, what changed and anything not checked/,
  /compare the actual counts or before\/after numbers with the expected change for each table/,
]) assert.match(dev, requirement);

assert.ok(dev.includes("“Move” alone does not authorize deleting source rows."));
assert.doesNotMatch(dev, /If coop creates or changes/, "running the user's own script text is not excluded as an authored change");
assert.doesNotMatch(dev, /shares its server, database or item ID/, "a shared server alone does not make dev and test the same target");
assert.match(dev, /For an eligible move, coop may compose and run a transient `INSERT \.\.\. SELECT` and before\/after count queries for each table/, "copying two named tables between labelled dev databases needs no prewritten copy or count queries");
assert.ok(dev.includes("Check the whole request against these conditions before the first write."));
const exits = dev.split("**Exits.**")[1] || "";
assert.match(exits, /^ Stop and use the full sequence/);
for (const reason of [
  "production, test or an unlabelled target", "any drop, rename or truncate (even when explicitly requested)",
  "an unspecified delete", "wider scope", "a surprise such as an error or unexpected row count",
]) assert.ok(exits.includes(reason), `the dev lane stops for ${reason}`);
assert.match(exits, /before executing any statement/);
assert.match(exits, /report what completed before planning the remainder/);

const full = flat(skill.split("## The default sequence")[1].split("## Slice by default")[0]);
const planStep = full.split("4. **Plan the first slice + get approval.**")[1].split("5. **Back up.**")[0];
assert.match(planStep, /Skip this step for a live-only operation that meets every dev-lane condition/);
assert.match(planStep, /Outside the quick lane, write a short PLAN even for one edit\. \*\*Do not edit anything until the user approves the slice or plan\*\* \(the quick lane and a qualifying dev-lane operation are the only exceptions\)/);
assert.doesNotMatch(planStep, /one file edit|file-edit exception/, "the plan rule covers a live edit as well as a file edit");
for (const [i, title] of [
  "Read context.", "Locate + scope.", "Read the target + lineage.", "Plan the first slice + get approval.",
  "Back up.", "Smallest safe edit.", "Self-check.", "Diff + summarize.", "Document.", "Log.", "Commit policy.",
].entries()) assert.ok(full.includes(`${i + 1}. **${title}**`), `full workflow keeps ${title}`);
assert.match(full, /Do not edit anything until the user approves the slice or plan/);
assert.match(full, /Then call `standards_check` once with the files you changed/);
const quick = flat(skill.split("## Quick lane (small tasks)")[1].split("## Dev lane")[0]);
assert.match(quick, /the step 7 self-check and `standards_check`/);
assert.match(quick, /nothing dropped, renamed or retyped that another object uses/);
assert.match(quick, /no new object; not production; no destructive statement/);

const ask = flat(skill.split("## When to ask")[1]?.split("## Before you start")[0] || "");
for (const rule of [
  "project file, repo and conversation before asking", "stated or obvious default",
  "record the assumption in the final summary", "conflict with the contract or guardrails",
  "ambiguity that changes behavior or safety", "owner decision about production, credentials, client data, a new tool or permission",
  "When a required fact has no stated or obvious default, ask once, in one message",
  "Never ask “should I proceed?”", "Honor required plan, write and validation approvals",
]) assert.ok(ask.includes(rule), `When to ask covers ${rule}`);

assert.ok(ask.includes("Never ask “should I proceed?” after the user names the work."));

const loadPrompt = (name) => flat(readFileSync(join(ROOT, "prompts", `${name}.md`), "utf8"));
for (const name of ["new-fact", "new-dimension", "new-load", "dax-measure", "model-table", "clean-model", "clean-unused",
                    "annotate", "spec-first", "fabric-architecture-review", "runbook"]) {
  assert.match(loadPrompt(name), /“When to ask” rule/, `/${name} uses the common question rule`);
}
assert.match(loadPrompt("annotate"), /present a PLAN of the edits and get approval before writing\. This includes a one-line annotation on a test-scoped file/);
assert.doesNotMatch(loadPrompt("annotate"), /without asking again/, "/annotate carries no shortcut around plan approval");
assert.match(loadPrompt("fabric-architecture-review"), /report its environment/);
assert.ok(loadPrompt("clean-unused").includes("Use only a contract-labelled dev target."));
const runbook = loadPrompt("runbook");
assert.match(runbook, /Load the `coop-workflow` skill and follow its “When to ask” rule/);
assert.match(runbook, /Always show the runbook title and list each step with its marker and targets\. If the user named the work and the entire runbook fits the dev lane, start the first step\. Otherwise wait for the user's go before the first step/);
assert.match(loadPrompt("spec-first"), /Record obvious defaults in the spec and final summary/);
assert.match(loadPrompt("blindspots"), /Use the hypothesis I already gave/);
assert.match(loadPrompt("share-learning"), /repository the user explicitly selected for this note/);
for (const name of ["power-bi-report-authoring", "power-bi-report-review", "tabular-editor-bpa"]) {
  const body = flat(readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8"));
  assert.match(body, /“When to ask” rule/, `${name} follows the common question rule`);
  assert.doesNotMatch(body, /Before reviewing, clarify with the user/);
}

const toolsSource = readFileSync(join(ROOT, "extensions/coop-tools/index.ts"), "utf8");
assert.match(agentDocs[0][1], /Before presenting authored SQL,/);
const shortcuts = toolsSource.slice(toolsSource.indexOf("export const TASK_GUIDES"), toolsSource.indexOf("export function shouldOpenFirstRunMenu"));
const devMenuItem = shortcuts.split("Fix or edit an object on dev, with approval")[1].split('label:')[0];
assert.ok(devMenuItem.includes("For authored SQL, DAX or model changes, use the quick lane if eligible or the full lane."), "the dev menu item routes authored changes through standards review");
assert.ok(devMenuItem.includes("Honor every write approval."));
assert.doesNotMatch(shortcuts, /ask me (?:the|what|which)|Ask whether it's/i);
assert.match(shortcuts, /In the full lane use \/spec-first and \/slice-next with plan approval/);

const overview = flat(readFileSync(join(ROOT, "README.md"), "utf8")).split("Small edits keep the quick lane")[1] || "";
assert.match(overview, /live-only runs skip the PLAN approval turn and the rule-by-rule self-check/);
assert.match(overview, /reports counts for data moves/);
const devReleaseNote = flat(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8").split("- On contract-labelled dev,")[1]?.split(/\n- |\n##/)[0] || "");
for (const summary of [overview, devReleaseNote]) {
  assert.match(summary, /edit no SQL, DAX or model file, so there is no `standards_check` request to skip/);
  assert.match(summary, /With SQL source control on, a live object change is a source edit: it takes the quick lane when eligible or the full sequence/);
  assert.match(summary, /Coop still appends the task log when required/);
  assert.match(summary, /Write approvals are unchanged, including a session approval already given/);
  assert.match(summary, /When coop authors or rewrites SQL, DAX or model source or an object definition, anything beyond the user's own script text, it takes the quick lane when eligible or the full sequence/);
}
assert.match(overview, /Production, test, unlabelled targets, a drop, rename or truncate, an unspecified delete, a client-facing or semantic-model change, wider scope or an unexpected result.*full checklist/);
const sharedTargetNote = flat(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8").split("## [0.46.3]")[0]);
assert.match(sharedTargetNote, /outside the dev lane when a test or prod entry has the same server and database together, or the same item ID or lakehouse SQL endpoint ID/);
assert.match(sharedTargetNote, /A different database on the same server is a different target\./);

console.log("✓ workflow slice tests passed");
