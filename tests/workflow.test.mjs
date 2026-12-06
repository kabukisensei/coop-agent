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

// Dev lane (simple operations on dev): a sibling of the quick lane. Its conditions,
// what it skips and keeps, its summary and every exit are pinned, and the full
// sequence it falls back to is still whole.
const flatSkill = skill.replace(/\s+/g, " ");
const section = (from, to) => {
  const start = flatSkill.indexOf(from);
  const end = flatSkill.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, `skill has the section ${from} before ${to}`);
  return flatSkill.slice(start, end);
};
const devLane = section("## Dev lane (simple operations on dev)", "## When to ask");
assert.ok(flatSkill.indexOf("## Quick lane (small tasks)") < flatSkill.indexOf("## Dev lane (simple operations on dev)"), "the dev lane follows the quick lane");
assert.ok(flatSkill.indexOf("## Dev lane (simple operations on dev)") < flatSkill.indexOf("## The default sequence"), "the dev lane sits before the default sequence it falls back to");
assert.match(devLane, /Use the dev lane when \*\*all\*\* of these hold/, "every dev lane condition must hold");
for (const [condition, why] of [
  [/\*\*Dev only\.\*\* Every target is the project contract's dev environment/, "the target is the contract's dev environment"],
  [/Never test, never production, never a target the contract does not label dev/, "test, production and an unlabelled target are out"],
  [/one object, or one script run, or one data move between dev databases of at most a few tables the user named/, "one object, one script run or one data move of a few named tables"],
  [/two or three such pieces in order \(run the script, then move the data\) is done in that order, each piece inside these limits/, "a request may chain named pieces, each inside the limits"],
  [/\*\*Nothing dropped or renamed\*\*, and nothing truncated or deleted beyond what the user's sentence names exactly/, "nothing dropped or renamed; no truncate or delete the request did not name"],
  [/\*\*Nothing client-facing:\*\* no semantic-model or report change/, "no client-facing or semantic-model change"],
  [/\*\*The request names the work\.\*\*/, "the request already names the work"],
]) assert.match(devLane, condition, `dev lane condition: ${why}`);
for (const [skipped, why] of [
  [/\*\*Skip:\*\* the PLAN and its approval turn \(step 4\)/, "the PLAN and approval turn"],
  [/the step 7 rule-by-rule self-check sweep/, "the self-check sweep"],
  [/`standards_check` \(no second model request\)/, "the review-model pass"],
  [/do not ask "shall I proceed\?"/, "no proceed question"],
]) assert.match(devLane, skipped, `the dev lane skips ${why}`);
for (const [kept, why] of [
  [/\*\*Keep:\*\* read the target first/, "the read of the target"],
  [/`sql_impact` before a live SQL object/, "the lineage gate"],
  [/the backup of every file you edit/, "the backup"],
  [/secrets out of the output/, "secrets handling"],
  [/the log when the contract requires it/, "the required log"],
  [/The guardrails ask where they ask today: each live write shows its statement, and that prompt is the one approval/, "every guardrail prompt"],
  [/no approval prompt is skipped/, "the guardrails as a whole"],
]) assert.match(devLane, kept, `the dev lane keeps ${why}`);
assert.match(devLane, /\*\*End with a short summary:\*\* what ran, what changed, the row counts or a before\/after number when data moved/, "the dev lane ends with a short summary with the row counts");
assert.match(devLane, /anything NOT checked/, "the dev lane summary says what was not checked");
const devExits = devLane.slice(devLane.indexOf("**Exits.**"));
assert.match(devExits, /^\*\*Exits\.\*\* Stop the lane, say why, and continue with the default sequence below/, "a dev lane exit goes back to the default sequence");
for (const [exit, why] of [
  [/the target is production, test or not labelled dev/, "production (and test, and an unlabelled target)"],
  [/a drop or a rename, even one the request names/, "drop and rename"],
  [/a truncate or delete the request did not name exactly/, "truncate (and delete)"],
  [/more than the stated scope \(another object or script, more tables, a model or report change\)/, "scope"],
  [/a surprise \(an error, an unexpected row count, a result you did not predict\)/, "surprise"],
]) assert.match(devExits, exit, `dev lane exit: ${why}`);
// The full sequence the exits fall back to: every step, the approval wording and the quick lane conditions.
const fullSequence = section("## The default sequence", "## Slice by default");
for (const step of [
  "1. **Read context.**", "2. **Locate + scope.**", "3. **Read the target + lineage.**",
  "4. **Plan the first slice + get approval.**", "5. **Back up.**", "6. **Smallest safe edit.**",
  "7. **Self-check.**", "8. **Diff + summarize.**", "9. **Document.**", "10. **Log.**", "11. **Commit policy.**",
]) assert.ok(fullSequence.includes(step), `the default sequence still has step ${step}`);
assert.match(fullSequence, /\*\*Do not edit anything until the user approves the slice or plan\*\* \(the quick lane and the dev lane above are the only exceptions\)/, "plan approval holds outside the two lanes");
assert.match(fullSequence, /Outside the quick lane and the dev lane, write a short PLAN even for one edit/, "one edit outside the lanes still gets a PLAN");
assert.match(fullSequence, /Then call `standards_check` once with the files you changed/, "the default sequence keeps the fresh standards check");
assert.match(flatSkill, /one file or object; a small change \(about 20 changed lines or fewer\); nothing dropped, renamed or retyped that another object uses \(`sql_impact` or lineage says so\); no new object; not production; no destructive statement/, "the quick lane conditions are unchanged");
assert.match(flatSkill, /\*\*Keep:\*\* the lineage lookup .* the step 7 self-check and `standards_check`, the diff, and the log when the contract requires it/, "the quick lane still keeps the self-check and standards_check");
assert.match(guardrails, /Get explicit approval of a short plan \*\*before\*\* touching a file; for a small change the user asked for \(the coop-workflow quick lane or dev lane\) the request or the write prompt is the approval/, "guardrails name the dev lane beside the quick lane and keep plan-before-edit");
assert.match(guardrails, /Production changes only with your go-ahead/, "guardrails keep the production rule");

// When to ask: proceed on a stated or obvious default; ask only for the three reasons.
const whenToAsk = section("## When to ask", "## Before you start");
assert.match(whenToAsk, /proceed on a stated or obvious default .* and record the assumption in the final summary/, "proceed on a default and record the assumption");
assert.match(whenToAsk, /\*\*a conflict\*\* between the request and the project contract or the guardrails/, "ask for a conflict with the contract or guardrails");
assert.match(whenToAsk, /\*\*an ambiguity that changes behavior or safety\*\*/, "ask for an ambiguity that changes behavior or safety");
assert.match(whenToAsk, /\*\*an owner decision:\*\* production, credentials, client data, a new tool or permission/, "ask for an owner decision");
assert.match(whenToAsk, /Never ask a question the project file, the repo or the conversation already answers/, "never ask what is already answered");
assert.match(whenToAsk, /Never ask "should I proceed\?" after the user's instruction names the work/, "never ask to proceed after a clear instruction");
assert.match(whenToAsk, /the guardrail prompts are not such questions: they stay where they are/, "the rule leaves approval steps and guardrail prompts alone");
assert.ok(!skill.includes("When uncertain, **stop and ask.**"), "the skill no longer says to stop and ask whenever uncertain");
assert.match(flatSkill, /When one of the reasons in "When to ask" above applies, \*\*stop and ask\.\*\*/, "the skill still stops and asks for the three reasons");
assert.ok(!guardrails.includes("When in doubt, stop and ask."), "the guardrail text no longer says to ask whenever in doubt");
assert.ok(guardrails.includes("Ask only when a doubt changes behavior or safety."), "the guardrail text asks only when a doubt changes behavior or safety");
const promptText = (name) => readFileSync(join(ROOT, "prompts", `${name}.md`), "utf8").replace(/\s+/g, " ");
for (const name of ["new-fact", "new-dimension", "new-load", "dax-measure", "model-table", "clean-model", "clean-unused"]) {
  assert.match(promptText(name), /Skip whatever my message or the (?:project file|repository) already answers|unless my message (?:or the repository )?already says/, `/${name} does not ask what the message already answers`);
}
assert.match(promptText("clean-unused"), /The environment is the project file's default dev target: do not ask for it/, "/clean-unused takes the contract's default dev target");
assert.match(promptText("annotate"), /apply them without asking again; otherwise present a PLAN of the edits and get approval before writing/, "/annotate applies quick-lane annotations without a second approval and plans the rest");
assert.doesNotMatch(promptText("fabric-architecture-review"), /confirm which environment/, "/fabric-architecture-review does not ask which environment the contract names");
assert.match(promptText("fabric-architecture-review"), /ask only when the contract does not say/, "/fabric-architecture-review asks only when the contract is silent");
for (const name of ["power-bi-report-authoring", "power-bi-report-review", "tabular-editor-bpa"]) {
  const body = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.match(body, /ask only for what it leaves open/, `${name} takes its scope from the request before asking`);
  assert.doesNotMatch(body, /\*\*Scope\.\*\* Confirm /, `${name} does not confirm a scope the request names`);
}

// The README says once, for users, what the short lanes skip and what never skips.
const readme = readFileSync(join(ROOT, "README.md"), "utf8").replace(/\s+/g, " ");
assert.match(readme, /\*\*Shorter lanes for simple work\.\*\*/, "README describes the short lanes");
assert.match(readme, /takes the \*dev lane\*: no plan-and-approve turn, no standards sweep and no separate `standards_check` request/, "README says what the dev lane skips");
assert.match(readme, /\*\*What never skips:\*\* every approval prompt .* the full checklist for production, test, any drop or rename, work beyond what you named, or a surprise/, "README says what never skips");

console.log("✓ workflow slice tests passed");
