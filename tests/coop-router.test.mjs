// Behavioral tests for extensions/coop-router (master plan R1): the coop/auto
// virtual model's rules, against a fake catalog shaped like Pi's ModelRegistry.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dist = process.env.COOP_TEST_DIST || "/tmp/coop-test-dist";
const modPath = join(dist, "coop-router.mjs");
assert.ok(existsSync(modPath), `missing bundle ${modPath}`);
const mod = await import(pathToFileURL(modPath).href);
const { routeRequest, classifyRequest, resolveTier, parseTierOverride, describeTiers, storedState, editedThisTurn, lastUserText, parseCodexModelId, compareVersions, newestInFamily, TIER_FAMILIES } = mod;

const codex = (id) => ({ provider: "openai-codex", id, api: "openai-codex-responses", name: id });
const catalog = (ids, signedIn = true) => {
  const models = new Map(ids.map((id) => [id, codex(id)]));
  return { find: (p, id) => (p === "openai-codex" ? models.get(id) : undefined), hasConfiguredAuth: (m) => signedIn && models.has(m.id), getAll: () => [...models.values()] };
};
// A catalog with one version per family, so the tier assertions below name fixed ids.
const full = catalog(["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"]);
const user = (text) => ({ role: "user", content: text });
const toolResult = (toolName, isError = false, toolCallId = undefined) => ({ role: "toolResult", toolName, isError, toolCallId, content: [] });
const toolCall = (id, name, path) => ({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: { path } }] });
const env = {};

// --- classification ---------------------------------------------------------
assert.equal(classifyRequest("what does this view do?", "low"), "build");
// A short prompt at medium thinking is a build-model task too (blind quality test, 2026-10-19).
assert.equal(classifyRequest("what does this view do?", "medium"), "build");
assert.equal(classifyRequest("Add a loaded_at column to sales.fact_sales and set it in usp_load_fact_sales.", "medium"), "build");
assert.equal(classifyRequest("x".repeat(401), "low"), "standard");
assert.equal(classifyRequest("x".repeat(401), "medium"), "standard");
assert.equal(classifyRequest("refactor", "high"), "plan");
assert.equal(classifyRequest("refactor", "xhigh"), "plan");
assert.equal(classifyRequest("y".repeat(4000), "medium"), "plan");
console.log("  ✓ thinking level and prompt length pick the tier");

// --- tiers and sign-in -------------------------------------------------------
assert.equal(resolveTier("plan", full, env).id, "gpt-5.6-sol");
assert.equal(resolveTier("standard", full, env).id, "gpt-5.6-terra");
assert.equal(resolveTier("build", full, env).id, "gpt-5.6-luna");
assert.equal(resolveTier("plan", catalog(["gpt-6-sol", "gpt-6-luna"]), env).id, "gpt-6-sol", "the newest sol in the catalog");
assert.throws(() => resolveTier("build", catalog(["gpt-5.6-luna"], false), env), /login openai-codex/, "no sign-in: a clear error, never another vendor");
assert.throws(() => resolveTier("plan", catalog([]), env), /none of the plan models \(newest sol\)/);
assert.deepEqual(parseTierOverride("plan=gpt-6-sol, gpt-5.5;build=gpt-6-luna;bogus=x;standard="), { plan: ["gpt-6-sol", "gpt-5.5"], build: ["gpt-6-luna"] });
assert.equal(resolveTier("plan", full, { COOP_ROUTER_MODELS: "plan=gpt-5.5" }).id, "gpt-5.5", "COOP_ROUTER_MODELS pins a tier");
assert.deepEqual(describeTiers(full, env), ["plan: openai-codex/gpt-5.6-sol (newest sol)", "standard: openai-codex/gpt-5.6-terra (newest terra)", "build: openai-codex/gpt-5.6-luna (newest luna)"]);
assert.match(describeTiers(full, { COOP_ROUTER_MODELS: "plan=gpt-5.5" })[0], /gpt-5\.5 \(pinned by COOP_ROUTER_MODELS\)/);
assert.match(describeTiers(catalog([]), env)[0], /none available \(newest sol\)/);
// --- newest version in a family (Aaron, 2026-10-19: new releases without a code change) ----
assert.deepEqual(parseCodexModelId("gpt-6.1-sol"), { family: "sol", version: [6, 1] });
assert.deepEqual(parseCodexModelId("gpt-6-astra"), { family: "astra", version: [6] });
assert.equal(parseCodexModelId("gpt-5.5"), undefined);
assert.equal(parseCodexModelId("gpt-5.3-codex-spark"), undefined);
assert.ok(compareVersions([6, 1], [6]) > 0 && compareVersions([6], [5, 6]) > 0 && compareVersions([5, 6], [5, 6]) === 0);
const today = catalog(["gpt-5.3-codex-spark", "gpt-5.5", "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.1-sol"]);
assert.equal(resolveTier("plan", today, env).id, "gpt-6.1-sol", "plan takes the newest sol");
assert.equal(resolveTier("standard", today, env).id, "gpt-5.6-terra", "standard takes the only terra");
assert.equal(resolveTier("build", today, env).id, "gpt-6-luna", "build takes the newest luna");
assert.equal(newestInFamily("astra", today).id, "gpt-6-astra");
assert.equal(newestInFamily("terra", catalog(["gpt-6-sol"])), undefined);
assert.equal(resolveTier("build", catalog(["gpt-5.6-terra", "gpt-6-sol"]), env).id, "gpt-5.6-terra", "no luna: the build tier falls back to the newest terra");
assert.equal(resolveTier("standard", catalog(["gpt-6-sol"]), env).id, "gpt-6-sol", "no terra: the standard tier falls back to the newest sol");
assert.deepEqual(TIER_FAMILIES, { plan: ["sol"], standard: ["terra", "sol"], build: ["luna", "terra"] });
// A later catalog change does not move a session that already resolved (one resolution per registry).
{
  const models = new Map(["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"].map((id) => [id, codex(id)]));
  const live = { find: (p, id) => models.get(id), hasConfiguredAuth: () => true, getAll: () => [...models.values()] };
  assert.equal(resolveTier("plan", live, env).id, "gpt-5.6-sol");
  models.set("gpt-7-sol", codex("gpt-7-sol"));
  assert.equal(resolveTier("plan", live, env).id, "gpt-5.6-sol", "the session keeps the model it started on");
  assert.equal(resolveTier("plan", catalog([...models.keys()]), env).id, "gpt-7-sol", "a fresh registry (the next start) picks the new release");
}
console.log("  ✓ each tier resolves to the first signed-in Codex model, with a COOP_ROUTER_MODELS override");

// --- routing ------------------------------------------------------------------
// A new session: an ordinary prompt (medium thinking, longer than a short task) plans on the standard model and keeps the thinking level.
const ordinary = "Add a loaded_at column to the sales view and every view that reads it, keep the column order the deploy runner expects, update the DAX measures that reference the view, and leave a note in the README on why the column exists. " + "The loader writes it from the batch start time. ".repeat(5);
assert.ok(ordinary.length > 400 && ordinary.length < 4000);
let r = routeRequest({ reason: "user", thinkingLevel: "medium", messages: [user(ordinary)] }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.equal(r.thinkingLevel, "medium");
assert.deepEqual(r.state, { phase: "planning", model: "gpt-5.6-terra", tier: "standard" });
const planning = r.state;

// Tool follow-ups stay on the turn's model, and return the same state object (no new entry).
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: planning, messages: [user("add a column"), toolResult("read")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.equal(r.state, planning, "unchanged state is returned as is");

// The first successful edit of the turn hands the work to the build model.
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: planning, messages: [user("add a column"), toolResult("read"), toolResult("edit")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
assert.deepEqual(r.state, { phase: "implementation", model: "gpt-5.6-luna", tier: "build" });
const implementing = r.state;
// A failed edit does not.
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: planning, messages: [user("add a column"), toolResult("edit", true)] }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");

// Ordinary follow-ups stay on the build model; a high-thinking prompt goes back to planning on the plan model.
r = routeRequest({ reason: "user", thinkingLevel: "medium", state: implementing, messages: [user("add a column"), toolResult("edit"), user("now the tests")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
assert.equal(r.state, implementing);
r = routeRequest({ reason: "user", thinkingLevel: "high", state: implementing, messages: [user("add a column"), toolResult("edit"), user("rethink the model")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-sol");
assert.equal(r.thinkingLevel, "high");
assert.deepEqual(r.state, { phase: "planning", model: "gpt-5.6-sol", tier: "plan" });

// A quick question at low thinking goes straight to the build model.
r = routeRequest({ reason: "user", thinkingLevel: "low", messages: [user("what is a lakehouse?")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
assert.equal(r.state.phase, "implementation");

// Compaction summaries and extension calls: build model, low thinking, no state.
r = routeRequest({ reason: "direct", thinkingLevel: "high", messages: [user("summarize")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
assert.equal(r.thinkingLevel, "low");
assert.equal(r.state, undefined);

// A retry with no router state yet (coop/auto picked mid-session) stays on the model that failed.
r = routeRequest({ reason: "retry", thinkingLevel: "medium", failed: { model: codex("gpt-5.6-terra"), thinkingLevel: "medium", message: {} }, messages: [user("add a column")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.equal(r.state, undefined);

// A stored model that left the catalog is re-resolved by tier, never left to fail.
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: { phase: "planning", model: "gpt-5.6-terra", tier: "standard" }, messages: [user("x"), toolResult("read")] }, full && catalog(["gpt-6-sol", "gpt-6-luna"]), env);
assert.equal(r.model.id, "gpt-6-sol");

// Switching to coop/auto mid-session with no state: a tool follow-up keeps the previous physical model.
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", previous: { model: codex("gpt-5.5"), thinkingLevel: "medium" }, messages: [user("x"), toolResult("read")] }, full, env);
assert.equal(r.model.id, "gpt-5.5");
assert.equal(r.state, undefined);

// Every route is an openai-codex model.
for (const reason of ["user", "continuation", "retry", "direct"]) {
  const out = routeRequest({ reason, thinkingLevel: "medium", messages: [user("x")] }, full, env);
  assert.equal(out.model.provider, "openai-codex", `${reason} stays on openai-codex`);
}
console.log("  ✓ plans on the standard or plan model, builds after the first edit, summaries and quick answers on the build model");

// --- escalation (Aaron, 2026-10-09: quality over the prompt cache) -------------------
const { failedEditsThisTurn, tierAbove, FAILED_EDITS_TO_ESCALATE } = mod;
assert.equal(FAILED_EDITS_TO_ESCALATE, 2);
assert.deepEqual([tierAbove("build"), tierAbove("standard"), tierAbove("plan")], ["standard", "plan", undefined]);
// A provider error on the build model: the retry steps up to the standard model, phase kept.
r = routeRequest({ reason: "retry", thinkingLevel: "medium", state: implementing, failed: { model: codex("gpt-5.6-luna"), thinkingLevel: "medium", message: { stopReason: "error", errorMessage: "overloaded" } }, messages: [user("x"), toolResult("edit")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.deepEqual(r.state, { phase: "implementation", model: "gpt-5.6-terra", tier: "standard", escalated: { from: "gpt-5.6-luna", reason: "provider-error" } });
// The state says where it stepped up from and why (the dev VM's R1 runs opened on
// the plan model with nothing in the session explaining it, 2026-10-19); /router shows it.
assert.equal(mod.describeEscalation(r.state), ", stepped up from gpt-5.6-luna after a provider error");
assert.equal(mod.describeEscalation(implementing), "");
// ...and again from standard to plan; on the plan model the retry stays put.
r = routeRequest({ reason: "retry", thinkingLevel: "medium", state: r.state, failed: { model: codex("gpt-5.6-terra"), message: { stopReason: "error" } }, messages: [user("x")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-sol");
assert.deepEqual(r.state.escalated, { from: "gpt-5.6-terra", reason: "provider-error" });
const onPlan = r.state;
r = routeRequest({ reason: "retry", thinkingLevel: "medium", state: onPlan, failed: { model: codex("gpt-5.6-sol"), message: { stopReason: "error" } }, messages: [user("x")] }, full, env);
assert.equal(r.model.id, "gpt-5.6-sol");
assert.equal(r.state, onPlan);
// Two failed edits in a turn on the build model step up to the standard model; one does not.
const turn = (...results) => [user("add a column"), toolResult("edit"), user("now the tests"), ...results];
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: implementing, messages: turn(toolResult("edit", true)) }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: implementing, messages: turn(toolResult("edit", true), toolResult("read"), toolResult("write", true)) }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.deepEqual(r.state, { phase: "implementation", model: "gpt-5.6-terra", tier: "standard", failedEdits: 2, escalated: { from: "gpt-5.6-luna", reason: "failed-edits" } });
assert.equal(mod.describeEscalation(r.state), ", stepped up from gpt-5.6-luna after 2 failed edits");
const escalated = r.state;
// The escalated tier needs two NEW failed edits before the next step; a successful edit on it does not drop it back to build.
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: escalated, messages: turn(toolResult("edit", true), toolResult("write", true), toolResult("edit")) }, full, env);
assert.equal(r.model.id, "gpt-5.6-terra");
assert.equal(r.state, escalated);
r = routeRequest({ reason: "continuation", thinkingLevel: "medium", state: escalated, messages: turn(toolResult("edit", true), toolResult("write", true), toolResult("edit", true), toolResult("edit", true)) }, full, env);
assert.equal(r.model.id, "gpt-5.6-sol");
assert.equal(r.state.failedEdits, 4);
// The escalation lasts the turn: the next ordinary prompt is back on the build model with a fresh baseline.
r = routeRequest({ reason: "user", thinkingLevel: "medium", state: escalated, messages: turn(toolResult("edit", true), toolResult("write", true), user("next thing")) }, full, env);
assert.equal(r.model.id, "gpt-5.6-luna");
assert.deepEqual(r.state, { phase: "implementation", model: "gpt-5.6-luna", tier: "build" });
assert.equal(failedEditsThisTurn(turn(toolResult("edit", true), toolResult("write", true), toolResult("read", true))), 2);
console.log("  ✓ a provider error or two failed edits step the turn up one tier; the next prompt starts afresh");

// --- helpers --------------------------------------------------------------------
assert.equal(lastUserText([user("a"), { role: "assistant", content: [] }, user([{ type: "text", text: "b" }, { type: "image" }])]), "b");
// Pi hands the router coop's injected note (standards, team knowledge) as a user
// message AFTER the prompt; the prompt is the first user message of the turn.
const note = user("Cooptimize standards apply automatically to this task. " + "x".repeat(5000));
assert.equal(lastUserText([user("What does `coop doctor` check?"), note]), "What does `coop doctor` check?");
assert.equal(lastUserText([user("a"), { role: "assistant", content: [] }, toolResult("read"), user("Add a column"), note]), "Add a column");
assert.equal(lastUserText([user("a"), note, { role: "assistant", content: [] }, toolResult("edit")]), "a", "mid-turn: the turn's prompt, not the note");
assert.equal(routeRequest({ reason: "user", thinkingLevel: "medium", messages: [user("Add a column to the orders view"), note] }, full, env).model.id, "gpt-5.6-luna", "an injected note never turns an edit into a plan");
assert.equal(routeRequest({ reason: "user", thinkingLevel: "low", messages: [user("What does `coop doctor` check?"), note] }, full, env).model.id, "gpt-5.6-luna", "an injected note never turns a quick question into a standard task");
// The typed prompt from before_agent_start wins over the messages, even when the note is all they hold.
assert.equal(routeRequest({ reason: "user", thinkingLevel: "medium", messages: [note] }, full, env, "Add a column to the orders view").model.id, "gpt-5.6-luna", "the typed prompt is classified when the messages hold only the note");
assert.equal(routeRequest({ reason: "user", thinkingLevel: "medium", messages: [note] }, full, env).model.id, "gpt-5.6-sol", "without the typed prompt the note alone still plans (the fallback)");
assert.equal(editedThisTurn([user("a"), toolResult("edit"), user("b"), toolResult("read")]), false, "an edit before the last user message does not count");
// The contract's daily log entry is bookkeeping, not implementation: a write under docs/agent/logs/ neither hands over nor counts as a failure.
const logWrite = [user("brief"), toolCall("c1", "write", "docs/agent/logs/daily/2026-10-19.md"), toolResult("write", false, "c1")];
assert.equal(editedThisTurn([user("brief"), toolCall("c1", "write", "@docs/agent/logs/daily/x.md"), toolResult("write", false, "c1")]), false);
assert.equal(editedThisTurn(logWrite), false, "a log write does not hand the turn to the build model");
assert.equal(failedEditsThisTurn([...logWrite.slice(0, 2), toolResult("write", true, "c1")]), 0, "a failed log write is not a failed edit");
assert.equal(editedThisTurn([...logWrite, toolCall("c2", "edit", "sql\\views\\v_sales.sql"), toolResult("edit", false, "c2")]), true, "a real edit after the log write does");
r = routeRequest({ reason: "continuation", thinkingLevel: "high", state: { phase: "planning", model: "gpt-5.6-sol", tier: "plan" }, messages: logWrite }, full, env);
assert.equal(r.model.id, "gpt-5.6-sol", "a brief stays on the plan model after its log entry");
assert.equal(storedState({ sessionManager: { getBranch: () => [{ type: "custom", customType: "pi.virtual-model-state", data: { provider: "coop", modelId: "auto", state: implementing } }] } }), implementing);
assert.equal(storedState({}), undefined);

// --- registration against the real Pi contract ----------------------------------
let definition;
const commands = new Map();
const notices = [];
const hooks = new Map();
mod.default({ registerVirtualModel: (d) => { definition = d; }, registerCommand: (name, opts) => commands.set(name, opts), on: (name, fn) => hooks.set(name, fn) });
assert.ok(hooks.has("before_agent_start"), "the router listens for the typed prompt");
assert.equal(definition.provider, "coop");
assert.equal(definition.id, "auto");
assert.deepEqual(definition.thinkingLevels, ["low", "medium", "high", "xhigh"]);
const ctx = { modelRegistry: full, model: { provider: "coop", id: "auto", api: "pi-virtual" }, sessionManager: { getBranch: () => [] }, ui: { notify: (m) => notices.push(m) } };
const routed = await definition.route({ reason: "user", thinkingLevel: "medium", messages: [user(ordinary)] }, ctx);
assert.equal(routed.model.id, "gpt-5.6-terra");
// The live path: before_agent_start carries the typed prompt; the messages Pi routes on may hold only coop's note.
await hooks.get("before_agent_start")({ prompt: "Add a column to the orders view" });
assert.equal((await definition.route({ reason: "user", thinkingLevel: "medium", messages: [note] }, ctx)).model.id, "gpt-5.6-luna", "the typed prompt is classified, not the note");
await commands.get("router").handler("", ctx);
assert.match(notices.at(-1), /plan: openai-codex\/gpt-5.6-sol/);
assert.match(notices.at(-1), /no request routed yet/);
// A caller streaming coop/auto through getProvider("coop") (pi-lovely-rename's
// auto-rename) reaches the registry's routing streamSimple; other providers are untouched.
{
  const unrouted = () => { throw new Error("Virtual model coop/auto must be routed before streaming"); };
  const codexProvider = { id: "openai-codex", streamSimple: () => "codex stream" };
  const streamed = [];
  const reg = {
    getProvider: (id) => (id === "coop" ? { id: "coop", name: "coop", stream: unrouted, streamSimple: unrouted } : id === "openai-codex" ? codexProvider : undefined),
    streamSimple: (m, c, o) => { streamed.push([m.id, c.messages.length, o.maxTokens]); return "routed stream"; },
  };
  await hooks.get("session_start")({ reason: "startup" }, { modelRegistry: reg });
  await hooks.get("session_start")({ reason: "new" }, { modelRegistry: reg });
  const coopProvider = reg.getProvider("coop");
  assert.equal(coopProvider.name, "coop", "the rest of the provider is kept");
  assert.equal(coopProvider.streamSimple({ provider: "coop", id: "auto" }, { messages: [user("name this")] }, { maxTokens: 1024 }), "routed stream");
  assert.deepEqual(streamed, [["auto", 1, 1024]], "streamed once through the registry, wrapped once across sessions");
  assert.equal(reg.getProvider("openai-codex"), codexProvider, "other providers are returned as they are");
  assert.equal(reg.getProvider("nope"), undefined);
  await hooks.get("session_start")({}, {});
}
console.log("  ✓ coop/auto streams through getProvider reach the router (session auto-rename)");
// Pi before 0.99 has no registerVirtualModel: the extension registers nothing and never throws.
mod.default({ registerCommand: () => assert.fail("registered a command on an old Pi") });
console.log("  ✓ registers coop/auto with /router, and stays quiet on a Pi without virtual models");

// --- the session default: the newest sol unless the person picked (Aaron, 2026-10-22) ---
{
  const { sessionDefault, choiceToRemember, readChoice, writeChoice, registerSessionDefault, launchNamesModel, isSol, CHOICE_FILE } = mod;
  const { mkdtempSync, existsSync: exists, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  // Pi's catalog holds the virtual coop/auto beside the Codex models.
  const withAuto = (reg) => ({ ...reg, find: (p, id) => (p === "coop" && id === "auto" ? { provider: "coop", id: "auto" } : reg.find(p, id)) });
  const cat = withAuto(today);
  assert.equal(sessionDefault({ registry: cat }).model.id, "gpt-6.1-sol", "no pick: the newest sol");
  assert.equal(sessionDefault({ registry: withAuto(catalog(["gpt-6.1-sol", "gpt-7-sol", "gpt-6-luna"])) }).model.id, "gpt-7-sol", "a new sol release is the default at the next start");
  assert.equal(sessionDefault({ registry: cat, settings: { defaultProvider: "openai-codex", defaultModel: "gpt-6.1-sol" } }).model.id, "gpt-6.1-sol", "a sol Pi's /login saved is not a choice");
  assert.equal(sessionDefault({ registry: withAuto(catalog(["gpt-6.1-sol", "gpt-7-sol"])), settings: { defaultProvider: "openai-codex", defaultModel: "gpt-6.1-sol" } }).model.id, "gpt-7-sol", "an older saved sol moves to the newest");
  assert.equal(sessionDefault({ registry: cat, settings: { defaultProvider: "openai-codex", defaultModel: "gpt-6-luna" } }).model, undefined, "Pi's saved non-sol default is the person's");
  assert.equal(sessionDefault({ registry: cat, settings: { defaultProvider: "coop", defaultModel: "auto" } }).model, undefined, "a saved coop/auto default keeps routing");
  assert.equal(sessionDefault({ registry: cat, choice: { provider: "openai-codex", id: "gpt-6-luna" }, settings: { defaultProvider: "openai-codex", defaultModel: "gpt-5.5" } }).model.id, "gpt-6-luna", "the remembered pick wins over Pi's saved default");
  assert.equal(sessionDefault({ registry: cat, choice: { provider: "coop", id: "auto" } }).model.id, "auto", "a remembered coop/auto starts on the router");
  assert.equal(sessionDefault({ registry: cat, choice: { provider: "openai-codex", id: "gpt-4-gone" } }).model.id, "gpt-6.1-sol", "a pick the catalog lost falls back to the newest sol");
  assert.equal(sessionDefault({ registry: withAuto(catalog(["gpt-6.1-sol", "gpt-6-luna"], false)), choice: { provider: "openai-codex", id: "gpt-6-luna" } }).model, undefined, "no Codex sign-in: Pi's own pick stands");
  assert.equal(sessionDefault({ registry: cat, argv: ["node", "pi", "--model", "gpt-5.5"] }).model, undefined, "a launch flag wins");
  assert.equal(sessionDefault({ registry: cat, settings: { enabledModels: ["openai-codex/gpt-5.5"] } }).model, undefined, "scoped models win");
  assert.ok(launchNamesModel(["--models=a,b"]) && launchNamesModel(["--provider", "x"]) && !launchNamesModel(["--mode", "rpc", "--modelish"]));
  assert.ok(isSol("openai-codex", "gpt-6.1-sol") && !isSol("openai-codex", "gpt-6-luna") && !isSol("other", "gpt-6.1-sol"));
  assert.deepEqual(choiceToRemember(codex("gpt-6.1-sol"), cat), { follow: "sol" }, "picking the newest sol is remembered as following the newest");
  // #432: the explicit "follow the newest sol" outranks a saved non-sol Pi default and advances with the catalog.
  assert.equal(sessionDefault({ registry: cat, choice: { follow: "sol" }, settings: { defaultProvider: "openai-codex", defaultModel: "gpt-6-luna" } }).model.id, "gpt-6.1-sol", "following the newest sol wins over Pi's saved non-sol default");
  assert.equal(sessionDefault({ registry: withAuto(catalog(["gpt-6.1-sol", "gpt-7-sol", "gpt-6-luna"])), choice: { follow: "sol" }, settings: { defaultProvider: "openai-codex", defaultModel: "gpt-6-luna" } }).model.id, "gpt-7-sol", "following the newest sol advances to the next release");
  assert.equal(sessionDefault({ registry: cat, choice: { follow: "sol" }, argv: ["node", "pi", "--model", "gpt-5.5"] }).model, undefined, "a launch flag still wins over following");
  assert.deepEqual(choiceToRemember(codex("gpt-6-sol"), cat), { provider: "openai-codex", id: "gpt-6-sol" }, "an older sol is a real pin");
  assert.deepEqual(choiceToRemember({ provider: "coop", id: "auto" }, cat), { provider: "coop", id: "auto" });

  const dir = mkdtempSync(join(tmpdir(), "coop-default-model-"));
  const file = join(dir, CHOICE_FILE);
  writeChoice(file, { provider: "openai-codex", id: "gpt-6-luna" });
  assert.deepEqual(readChoice(file), { provider: "openai-codex", id: "gpt-6-luna" });
  writeChoice(file, { follow: "sol" });
  assert.deepEqual(readChoice(file), { follow: "sol" }, "following the newest sol round-trips through the file");
  writeChoice(file, undefined);
  assert.ok(!exists(file), "forgetting removes the file");
  assert.equal(readChoice(join(dir, "missing.json")), undefined);

  // Wired into Pi: the start sets the newest sol, the person's picks are remembered.
  const piHooks = new Map(); const set = [];
  const fakePi = { on: (name, fn) => piHooks.set(name, fn), setModel: async (m) => { set.push(m.id); await piHooks.get("model_select")({ source: "set", model: m, previousModel: codex("gpt-5.5") }, piCtx); return true; }, getSettings: () => ({}) };
  const piCtx = { modelRegistry: cat, model: codex("gpt-5.5") };
  const piEnv = { COOP_AGENT_DIR: dir };
  registerSessionDefault(fakePi, piEnv, ["node", "pi"]);
  await piHooks.get("session_start")({ reason: "startup" }, piCtx);
  assert.deepEqual(set, ["gpt-6.1-sol"], "a new session starts on the newest sol");
  assert.ok(!exists(file), "coop's own start is not remembered as a pick");
  await piHooks.get("session_start")({ reason: "resume" }, piCtx);
  assert.equal(set.length, 1, "a resumed session keeps its model");
  await piHooks.get("model_select")({ source: "set", model: codex("gpt-6-luna"), previousModel: codex("gpt-6.1-sol") }, piCtx);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { provider: "openai-codex", id: "gpt-6-luna" }, "the person's pick is remembered");
  await piHooks.get("model_select")({ source: "restore", model: codex("gpt-5.5"), previousModel: codex("gpt-6-luna") }, piCtx);
  assert.equal(readChoice(file).id, "gpt-6-luna", "a restored session model is not a pick");
  await piHooks.get("model_select")({ source: "set", model: codex("gpt-6.1-sol"), previousModel: undefined }, piCtx);
  assert.equal(readChoice(file).id, "gpt-6-luna", "the model Pi selects after a first /login is not a pick");
  await piHooks.get("session_start")({ reason: "new" }, piCtx);
  assert.deepEqual(set, ["gpt-6.1-sol", "gpt-6-luna"], "/new starts on the remembered pick");
  await piHooks.get("model_select")({ source: "set", model: codex("gpt-6.1-sol"), previousModel: codex("gpt-6-luna") }, piCtx);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { follow: "sol" }, "choosing the newest sol again is remembered as following the newest");
  // #432, end to end: a saved non-sol Pi default, the newest sol picked, then the next process starts on Pi's unchanged default.
  const legacyHooks = new Map(); const legacySet = [];
  const legacyCtx = { modelRegistry: cat, model: codex("gpt-6-luna") };
  registerSessionDefault({ on: (n, f) => legacyHooks.set(n, f), setModel: async (m) => { legacySet.push(m.id); legacyCtx.model = m; return true; }, getSettings: () => ({ defaultProvider: "openai-codex", defaultModel: "gpt-6-luna" }) }, piEnv, ["node", "pi"]);
  writeChoice(file, undefined);
  await legacyHooks.get("session_start")({ reason: "startup" }, legacyCtx);
  assert.deepEqual(legacySet, [], "no coop-era choice: Pi's saved non-sol default is kept");
  await legacyHooks.get("model_select")({ source: "set", previousModel: codex("gpt-6-luna"), model: codex("gpt-6.1-sol") }, legacyCtx);
  legacyCtx.model = codex("gpt-6-luna");
  await legacyHooks.get("session_start")({ reason: "startup" }, legacyCtx);
  assert.deepEqual(legacySet, ["gpt-6.1-sol"], "after picking the newest sol, the next start is the newest sol, not the stale saved default");
  await legacyHooks.get("session_start")({ reason: "new" }, legacyCtx);
  assert.equal(legacySet.length, 1, "/new already on the newest sol sets nothing");
  // COOP_NO_ISOLATE: the personal Pi keeps its own default.
  const quiet = new Map();
  registerSessionDefault({ on: (n, f) => quiet.set(n, f), setModel: async () => assert.fail("set a model on the personal Pi") }, { COOP_NO_ISOLATE: "1" });
  assert.equal(quiet.size, 0);
  console.log("  ✓ new sessions start on the newest sol; the person's pick wins and is remembered");
}
