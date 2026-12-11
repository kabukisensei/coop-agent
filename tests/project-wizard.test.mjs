// Tests for the in-Coop /setup-project wizard's contract rendering and safe merge.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dist = process.env.COOP_TEST_DIST;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const {
  default: coopTools,
  applyProjectWizardSettings,
  parseProjectWizardSettings,
  projectYamlScalar,
  renderProjectWizardSettings,
  runProjectWizard,
  contractCreatedNote,
  contractLocationNote,
  findSiblingContract,
  proposeContractRoot,
  siblingRepositoryEntries,
  estateMode,
  dataDocPrefillFromProject,
  proposedSqlTargetKind,
  sqlTargetsBlock,
  schemaCompareBlock,
  projectSettingsProblems,
  projectYamlList,
  projectFileGaps,
  projectFileGapsNote,
  sqlTargetTouched,
  readNamedTargets,
  projectYamlKeys,
  isFolderAbove,
} = await import(pathToFileURL(`${dist}/coop-tools.mjs`).href);
const { findProjectContract, searchProjectContract } = await import(pathToFileURL(join(REPO_ROOT, "lib", "standards.mjs")).href);
const { clientRecord, clientRootFor } = await import(pathToFileURL(join(REPO_ROOT, "lib", "client-folder.mjs")).href);
// The contract module itself, for the C2 mapping helpers the bundle does not re-export.
const lib = await import(pathToFileURL(join(REPO_ROOT, "lib", "project-contract.mjs")).href);

let n = 0;
const skips = [];
const t = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    if (e && e.__skip === true) {
      skips.push(`${name} — ${e.detail}`);
      console.log(`  ↷ SKIP ${name} — ${e.detail}`);
      return;
    }
    cleanupFixtures();
    throw e;
  }
  n++;
  console.log(`  ✓ ${name}`);
};

// --- Hermetic, test-owned fixture trees (r8-test-hygiene) -------------------
// The wizard resolves a fixture's project root by walking UP the filesystem
// (findProjectYml / findGitRoot in extensions/coop-tools). That production
// behavior is intentional and preserved. Wizard tests therefore SKIP — loudly,
// naming the foreign marker — when a foreign `.git` or `.coop/project.yml`
// exists between the fixture and the tmp root. Sandbox session scaffolding
// seeds exactly such markers into TMPDIR. Fixtures are tracked and removed afterward:
// this file never deletes anything it did not create.
const fixtureRoots = [];
const trackFixture = (dir) => { fixtureRoots.push(dir); return dir; };
const cleanupFixtures = () => {
  while (fixtureRoots.length) {
    const d = fixtureRoots.pop();
    try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
  }
};
process.on("uncaughtException", (e) => {
  cleanupFixtures();
  console.error(e);
  process.exit(1);
});

const foreignMarkerAbove = (dir) => {
  // Mirror production's unbounded upward walk (findProjectYml/findGitRoot walk
  // to the filesystem root), so the skip fires whenever production discovery
  // could actually misresolve — scaffolding may sit ABOVE os.tmpdir().
  let cur = resolve(dir, "..");
  for (;;) {
    if (existsSync(join(cur, ".git"))) return join(cur, ".git");
    if (existsSync(join(cur, ".coop", "project.yml"))) return join(cur, ".coop", "project.yml");
    const parent = resolve(cur, "..");
    if (parent === cur) return null;
    cur = parent;
  }
};

// A fixture repository alone in its own tracked parent: the C1 root proposal looks
// at the repository's parent for sibling repositories, and os.tmpdir() holds other
// fixtures' .git markers while this file runs.
const isolatedRoot = (prefix) => {
  const root = join(trackFixture(mkdtempSync(join(tmpdir(), prefix))), "work");
  mkdirSync(root);
  return root;
};

const skipIfContaminated = (root) => {
  const foreign = foreignMarkerAbove(root);
  if (foreign) {
    throw { __skip: true, detail: `foreign marker above fixture: ${foreign}` };
  }
};

const settings = {
  organization: "Cooptimize",
  client: "Contoso",
  timezone: "America/Chicago",
  defaultBranch: "main",
  repositories: [{
    name: "analytics",
    description: "Warehouse and Power BI",
    role: "sql",
    localPath: ".",
    remoteName: "origin",
    defaultBranch: "main",
  }],
  fabricEnabled: true,
  tenantId: "tenant-123",
  fabricWorkspaceName: "Contoso Dev",
  fabricWorkspaceId: "11111111-1111-1111-1111-111111111111",
  sqlEndpointItemType: "Warehouse",
  sqlEndpointItemName: "Contoso Warehouse",
  sqlEndpointItemId: "22222222-2222-2222-2222-222222222222",
  sqlEndpointPropertiesId: "33333333-3333-3333-3333-333333333333",
  powerBiWorkspaceName: "Contoso Dev",
  powerBiWorkspaceId: "pbi-123",
  tabularEditorEnabled: false,
  tabularEditorPath: "te",
  bpaRulesPath: "",
  sqlTargetKind: "fabric_warehouse",
  sqlTargetServer: "",
  sqlTargetDatabase: "Contoso Warehouse",
  fabricLayout: "warehouse",
  tableMappingRule: "same_name",
  tableMappingSchema: "dbo",
  tableMappingPrefix: "",
};

await t("new-project renderer produces a parseable, governed contract", () => {
  const text = renderProjectWizardSettings(settings);
  assert.equal(projectYamlScalar(text, ["profile", "client"]), "Contoso");
  assert.equal(projectYamlScalar(text, ["repositories", "analytics", "local_path"]), ".");
  assert.equal(projectYamlScalar(text, ["tools", "fabric_cli", "enabled"]), "true");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_type"]), "Warehouse");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_id"]), "22222222-2222-2222-2222-222222222222");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "sqlEndpointProperties", "id"]), "33333333-3333-3333-3333-333333333333");
  assert.equal(projectYamlScalar(text, ["mcp", "fabric_sqlendpoint", "enabled"]), "true");
  assert.equal(projectYamlScalar(text, ["fabric_skills", "policy"]), "baseline");
  assert.doesNotMatch(text, /fabric_skills:\n(?:.*\n){0,4}\s+allow:\s*\[\]/);
  assert.doesNotMatch(text, /(?:microsoft_skills|fabric_skills):\n(?:.*\n){0,4}\s+(?:source|load_dir):/);
  assert.equal(projectYamlScalar(text, ["logging", "require_task_log"]), "true");
  assert.doesNotMatch(text, /^standards:/m, "new projects must use canonical standards by default");
  assert.match(text, /^# standards:\n#   sql:\n#     path: /m, "the in-app wizard documents the nested override shape");
  assert.equal(projectYamlScalar(text, ["estate", "mode"]), "partial");
  // #98: the guardrails hard-code these rules; contracts no longer carry policy nothing reads.
  assert.doesNotMatch(text, /live_discovery|allowed_default_actions|requires_approval_actions/);
  assert.equal((text.match(/^  environment_names:$/gm) || []).length, 2);
  assert.match(text, /# Warehouse \/ Lakehouse workspace for each deployment environment\./);
  assert.match(text, /# Semantic-model workspace for each deployment environment\./);
  assert.match(text, /- 'update markdown docs, html site, logs'/);
  assert.match(text, /agent_never_commit:/);
  assert.match(text, /never_without_explicit_instruction:/);
  // #93: powerbi-mcp-server is retired; contracts declare no `powerbi` MCP policy.
  assert.doesNotMatch(text, /^  powerbi:|readonly_flag/m);
  const parsed = parseProjectWizardSettings(text, "/work/analytics");
  assert.equal(parsed.repositories[0].role, "sql");
  assert.equal(parsed.tenantId, "tenant-123");
  assert.equal(parsed.sqlEndpointItemName, "Contoso Warehouse");
  assert.equal(parsed.sqlEndpointPropertiesId, "33333333-3333-3333-3333-333333333333");
  // SQ1: a Fabric Warehouse dev target carries the Fabric ids, never a server.
  assert.equal(projectYamlScalar(text, ["sql_targets", "default_environment"]), "dev");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "kind"]), "fabric_warehouse");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "workspace_id"]), "11111111-1111-1111-1111-111111111111");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "item_id"]), "22222222-2222-2222-2222-222222222222");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "database"]), "Contoso Warehouse");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "server"]), "");
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "kind"]), "fabric_warehouse");
  assert.equal(parsed.sqlTargetKind, "fabric_warehouse");
  assert.equal(parsed.sqlTargetDatabase, "Contoso Warehouse");
  // The Python module is the authority for the contract; the renderer must only
  // emit what lib/sql_targets.py reads back as a ready default.
  const probe = trackFixture(mkdtempSync(join(tmpdir(), "coop-sql-targets-")));
  mkdirSync(join(probe, ".coop"));
  writeFileSync(join(probe, ".coop", "project.yml"), text);
  const shown = spawnSync("python3", [join(REPO_ROOT, "lib", "sql_targets.py"), "--project", join(probe, ".coop", "project.yml"), "show"], { encoding: "utf8" });
  assert.equal(shown.status, 0, shown.stderr);
  const targets = JSON.parse(shown.stdout);
  assert.deepEqual(targets.errors, []);
  assert.equal(targets.targets.dev.state, "ready");
  assert.equal(targets.targets.prod.state, "unconfigured");
});

await t("sql_targets: the dev kind follows the machine platform and an Azure SQL entry names a server", () => {
  assert.equal(proposedSqlTargetKind("azure_sql", true), "azure_sql");
  assert.equal(proposedSqlTargetKind("azure_sql", false), "azure_sql");
  assert.equal(proposedSqlTargetKind("both", true), "fabric_warehouse");
  assert.equal(proposedSqlTargetKind("both", false), "azure_sql");
  assert.equal(proposedSqlTargetKind("fabric", false), "");
  assert.equal(proposedSqlTargetKind("", true), "fabric_warehouse");
  assert.deepEqual(sqlTargetsBlock({ ...settings, sqlTargetKind: "" }), []);
  const azure = renderProjectWizardSettings({ ...settings, fabricEnabled: false, sqlTargetKind: "azure_sql", sqlTargetServer: "contoso-dev.database.windows.net", sqlTargetDatabase: "ContosoDW" });
  assert.equal(projectYamlScalar(azure, ["sql_targets", "dev", "kind"]), "azure_sql");
  assert.equal(projectYamlScalar(azure, ["sql_targets", "dev", "server"]), "contoso-dev.database.windows.net");
  assert.equal(projectYamlScalar(azure, ["sql_targets", "dev", "workspace_id"]), "");
  assert.doesNotMatch(azure, /^fabric:/m);
  assert.equal(projectYamlScalar(azure, ["fabric_skills", "policy"]), "disabled");
  const lakehouse = renderProjectWizardSettings({ ...settings, sqlTargetKind: "fabric_lakehouse" });
  assert.equal(projectYamlScalar(lakehouse, ["sql_targets", "dev", "sql_endpoint_id"]), "33333333-3333-3333-3333-333333333333");
  // Editing an existing contract adds only the dev entry and keeps a chosen default.
  const existing = "profile:\n  client: 'Contoso'\nsql_targets:\n  default_environment: test\n  test:\n    kind: azure_sql\n    server: 't.database.windows.net'\n    database: 'T'\n";
  const parsed = parseProjectWizardSettings(existing, "/work");
  assert.equal(parsed.sqlTargetKind, "");
  const merged = applyProjectWizardSettings(existing, { ...parsed, repositories: [], sqlTargetKind: "azure_sql", sqlTargetServer: "d.database.windows.net", sqlTargetDatabase: "D" });
  assert.equal(projectYamlScalar(merged, ["sql_targets", "default_environment"]), "test");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "test", "server"]), "t.database.windows.net");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "dev", "server"]), "d.database.windows.net");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "dev", "kind"]), "azure_sql");
  const untouched = applyProjectWizardSettings(existing, { ...parsed, repositories: [] });
  assert.equal(projectYamlScalar(untouched, ["sql_targets", "dev", "kind"]), "", "no kind chosen: sql_targets is left alone");
});

await t("Power BI-only client (2026-10-26): No to Fabric, Yes to Power BI writes power_bi: without an empty fabric: block", () => {
  const pbiOnly = { ...settings, fabricEnabled: false, powerBiEnabled: true, sqlTargetKind: "azure_sql", sqlTargetServer: "contoso-dev.database.windows.net", sqlTargetDatabase: "ContosoDW" };
  const fresh = renderProjectWizardSettings(pbiOnly);
  assert.doesNotMatch(fresh, /^fabric:/m, "no fabric: block, so the Warehouse target is not invalid");
  assert.equal(projectYamlScalar(fresh, ["power_bi", "default_workspace_name"]), "Contoso Dev");
  assert.equal(projectYamlScalar(fresh, ["power_bi", "table_mapping", "rule"]), "same_name");
  assert.equal(projectYamlScalar(fresh, ["mcp", "fabric_sqlendpoint", "enabled"]), "false");
  assert.equal(projectYamlScalar(fresh, ["tools", "fabric_cicd", "enabled"]), "false");
  // fab and the Fabric MCP list Pro / PPU workspaces too, so they stay on.
  assert.equal(projectYamlScalar(fresh, ["tools", "fabric_cli", "enabled"]), "true");
  assert.equal(projectYamlScalar(fresh, ["mcp", "fabric", "enabled"]), "true");
  assert.equal(projectYamlScalar(fresh, ["fabric_skills", "policy"]), "baseline");
  assert.deepEqual(projectSettingsProblems({ ...pbiOnly, tableMappingRule: "bogus" }).map((p) => p.field), ["tableMappingRule"], "the mapping is checked when Power BI is on");
  assert.deepEqual(projectSettingsProblems({ ...pbiOnly, powerBiEnabled: false, tableMappingRule: "bogus" }), [], "and not when it is off");
  // Editing an existing Azure SQL-only contract the same way adds power_bi: only.
  const existing = "profile:\n  client: 'Contoso'\nsql_targets:\n  dev:\n    kind: azure_sql\n    server: 'd.database.windows.net'\n    database: 'D'\n";
  const parsed = parseProjectWizardSettings(existing, "/work");
  assert.equal(parsed.fabricEnabled, false);
  assert.equal(parsed.powerBiEnabled, false, "no power_bi: block and Fabric off reads as Power BI off");
  const merged = applyProjectWizardSettings(existing, { ...parsed, repositories: [], powerBiEnabled: true, powerBiWorkspaceName: "Contoso Dev", powerBiWorkspaceId: "" });
  assert.equal(projectYamlScalar(merged, ["power_bi", "default_workspace_name"]), "Contoso Dev");
  assert.equal(projectYamlScalar(merged, ["power_bi", "table_mapping", "default_schema"]), "dbo");
  assert.equal(lib.projectYamlHas(merged, ["fabric"]), false, "no fabric: block is added");
  assert.equal(projectYamlScalar(merged, ["mcp", "fabric_sqlendpoint", "enabled"]), "false");
  assert.equal(parseProjectWizardSettings(merged, "/work").powerBiEnabled, true, "a power_bi: block reads as Power BI on");
  // Older contracts (Fabric on, no separate answer) keep Power BI on with Fabric.
  assert.equal(parseProjectWizardSettings(renderProjectWizardSettings(settings), "/work").powerBiEnabled, true);
  assert.equal(parseProjectWizardSettings("fabric:\n  tenant_id: 't'\n", "/work").powerBiEnabled, true);
});

await t("#499: the Fabric and Power BI answers survive render -> parse -> apply -> parse", () => {
  const base = { ...settings, sqlTargetKind: "azure_sql", sqlTargetServer: "demo.database.windows.net", sqlTargetDatabase: "Demo", tableMappingRule: "same_name" };
  for (const [fabricEnabled, powerBiEnabled] of [[false, true], [true, false], [true, true], [false, false]]) {
    const label = `fabric ${fabricEnabled}, power bi ${powerBiEnabled}`;
    const first = renderProjectWizardSettings({ ...base, fabricEnabled, powerBiEnabled });
    const loaded = parseProjectWizardSettings(first, "/synthetic/analytics");
    assert.equal(loaded.fabricEnabled, fabricEnabled, `${label}: Fabric read back`);
    assert.equal(loaded.powerBiEnabled, powerBiEnabled || fabricEnabled, `${label}: Power BI read back`);
    // A no-change save from the Project pane changes nothing about the answers.
    const second = applyProjectWizardSettings(first, loaded);
    for (const path of [["mcp", "fabric_sqlendpoint", "enabled"], ["tools", "fabric_cicd", "enabled"], ["tools", "fabric_cli", "enabled"], ["mcp", "fabric", "enabled"]]) {
      assert.equal(projectYamlScalar(second, path), projectYamlScalar(first, path), `${label}: ${path.join(".")} unchanged`);
    }
    assert.equal(/^fabric:/m.test(second), /^fabric:/m.test(first), `${label}: no fabric: block appears`);
    assert.equal(parseProjectWizardSettings(second, "/synthetic/analytics").fabricEnabled, fabricEnabled, `${label}: second read`);
  }
  // Editing an existing Azure SQL contract into Power BI only, then an unrelated save.
  const existing = "profile:\n  client: 'Demo'\nsql_targets:\n  dev:\n    kind: azure_sql\n    server: 'd.database.windows.net'\n    database: 'D'\n";
  const pbi = applyProjectWizardSettings(existing, { ...parseProjectWizardSettings(existing, "/work"), repositories: [], powerBiEnabled: true, powerBiWorkspaceName: "Demo Dev", powerBiWorkspaceId: "" });
  const reread = parseProjectWizardSettings(pbi, "/work");
  assert.deepEqual([reread.fabricEnabled, reread.powerBiEnabled], [false, true]);
  const saved = applyProjectWizardSettings(pbi, { ...reread, timezone: "UTC" });
  assert.equal(projectYamlScalar(saved, ["mcp", "fabric_sqlendpoint", "enabled"]), "false");
  assert.equal(projectYamlScalar(saved, ["tools", "fabric_cicd", "enabled"]), "false");
  assert.equal(lib.projectYamlHas(saved, ["fabric"]), false);
  // An explicit Fabric-only false wins over the shared fab flag; one Fabric-only true means Fabric.
  assert.equal(lib.fabricSelected("tools:\n  fabric_cli:\n    enabled: true\nmcp:\n  fabric_sqlendpoint:\n    enabled: false\n"), false);
  assert.equal(lib.fabricSelected("tools:\n  fabric_cli:\n    enabled: true\n  fabric_cicd:\n    enabled: false\n"), false);
  assert.equal(lib.fabricSelected("tools:\n  fabric_cli:\n    enabled: true\n  fabric_cicd:\n    enabled: false\nmcp:\n  fabric_sqlendpoint:\n    enabled: true\n"), true);
  // Contracts with no Fabric-only switch (hand-written, older) keep the old reading.
  assert.equal(lib.fabricSelected("tools:\n  fabric_cli:\n    enabled: true\n"), true);
  assert.equal(lib.fabricSelected("tools:\n  fabric_cli:\n    enabled: false\nfabric:\n  tenant_id: 't'\n"), false);
  assert.equal(lib.fabricSelected("fabric:\n  tenant_id: 't'\n"), true);
  assert.equal(lib.fabricSelected(""), false);
  // Unknown fields are kept through the round trip.
  const withExtra = `${renderProjectWizardSettings({ ...base, fabricEnabled: false, powerBiEnabled: true })}\ncustom_section:\n  keep: 'me'\n`;
  assert.equal(projectYamlScalar(applyProjectWizardSettings(withExtra, parseProjectWizardSettings(withExtra, "/w")), ["custom_section", "keep"]), "me");
});

await t("A1: the wizard writes the prod and test entries and the schema_compare lists (deployment call 2026-10-23)", () => {
  const WS2 = "44444444-4444-4444-4444-444444444444";
  const ITEM2 = "55555555-5555-5555-5555-555555555555";
  const full = { ...settings, sqlTargetProdWorkspaceId: WS2.toUpperCase(), sqlTargetProdItemId: ITEM2, sqlTargetProdDatabase: "Contoso Warehouse", schemaCompareExclude: "stage, Audit", schemaCompareRebuild: "dim,fact" };
  const text = renderProjectWizardSettings(full);
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "kind"]), "fabric_warehouse");
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "workspace_id"]), WS2, "ids are written canonical (lowercase)");
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "item_id"]), ITEM2);
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "database"]), "Contoso Warehouse");
  assert.equal(projectYamlScalar(text, ["sql_targets", "test", "database"]), "", "test left blank stays a placeholder");
  assert.equal(projectYamlScalar(text, ["sql_targets", "default_environment"]), "dev");
  assert.deepEqual(projectYamlList(text, ["schema_compare", "exclude_schemas"]), ["stage", "Audit"]);
  assert.deepEqual(projectYamlList(text, ["schema_compare", "rebuild_tables_in"]), ["dim", "fact"]);
  assert.equal(projectYamlScalar(text, ["schema_compare", "destructive"]), "runnable");
  assert.deepEqual(schemaCompareBlock(settings), [], "nothing answered: no schema_compare section");
  // The reader round-trips the new fields.
  const parsed = parseProjectWizardSettings(text, "/work");
  assert.equal(parsed.sqlTargetProdWorkspaceId, WS2);
  assert.equal(parsed.sqlTargetProdDatabase, "Contoso Warehouse");
  assert.equal(parsed.sqlTargetTestDatabase, "");
  assert.equal(parsed.schemaCompareExclude, "stage, Audit");
  assert.equal(parsed.schemaCompareRebuild, "dim, fact");
  // Editing an older file: the prod entry is added, a blank test leaves the file alone,
  // and the schema_compare lists are inserted; the rest of the file is kept.
  const older = "profile:\n  client: 'Contoso'\n# keep me\nsql_targets:\n  default_environment: dev\n  dev:\n    kind: azure_sql\n    server: 'd.database.windows.net'\n    database: 'D'\n  test:\n    kind: azure_sql\n    server: ''\n    database: ''\n";
  const base = parseProjectWizardSettings(older, "/work");
  const merged = applyProjectWizardSettings(older, { ...base, repositories: [], sqlTargetProdServer: "Contoso-Prod.database.windows.net", sqlTargetProdDatabase: "P", schemaCompareExclude: "stage", schemaCompareRebuild: "" });
  assert.equal(projectYamlScalar(merged, ["sql_targets", "prod", "kind"]), "azure_sql");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "prod", "server"]), "contoso-prod.database.windows.net");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "prod", "database"]), "P");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "test", "server"]), "", "a blank test answer keeps the placeholder as it is");
  assert.deepEqual(projectYamlList(merged, ["schema_compare", "exclude_schemas"]), ["stage"]);
  assert.equal(projectYamlScalar(merged, ["schema_compare", "rebuild_tables_in"]), "", "an empty list is not written when the file has none");
  assert.ok(merged.includes("# keep me"));
  const emptied = applyProjectWizardSettings(merged, { ...parseProjectWizamSettingsSafe(merged), repositories: [], schemaCompareExclude: "" });
  assert.deepEqual(projectYamlList(emptied, ["schema_compare", "exclude_schemas"]), [], "a blank answer empties an existing list");
  // Validation: half an entry is a problem, bad schema names are a problem.
  const problems = (s) => projectSettingsProblems({ ...settings, ...s }).map((p) => p.field);
  assert.deepEqual(problems({ sqlTargetProdDatabase: "P" }), ["sqlTargetProdDatabase"], "a database without ids");
  assert.deepEqual(problems({ sqlTargetProdWorkspaceId: WS2 }), ["sqlTargetProdDatabase"], "ids without a database");
  assert.deepEqual(problems({ sqlTargetProdWorkspaceId: "nope", sqlTargetProdItemId: ITEM2, sqlTargetProdDatabase: "P" }), ["sqlTargetProdWorkspaceId"]);
  assert.deepEqual(problems({ sqlTargetProdWorkspaceId: WS2, sqlTargetProdItemId: ITEM2, sqlTargetProdDatabase: "P" }), []);
  assert.deepEqual(problems({ sqlTargetKind: "fabric_lakehouse", sqlTargetProdWorkspaceId: WS2, sqlTargetProdItemId: ITEM2, sqlTargetProdDatabase: "P" }), ["sqlTargetProdDatabase"], "a Lakehouse needs its endpoint id too");
  assert.deepEqual(problems({ sqlTargetKind: "azure_sql", sqlTargetServer: "d.database.windows.net", sqlTargetTestServer: "t.database.windows.net" }), ["sqlTargetTestDatabase"]);
  assert.deepEqual(problems({ sqlTargetKind: "azure_sql", sqlTargetServer: "d.database.windows.net", sqlTargetTestServer: "t.database.windows.net:1433", sqlTargetTestDatabase: "T" }), ["sqlTargetTestServer"]);
  assert.deepEqual(problems({ schemaCompareExclude: "stage, [bad]" }), ["schemaCompareExclude"]);
  assert.deepEqual(problems({ schemaCompareRebuild: "dim, fact" }), []);
});

await t("named target sets and schema_compare.destructive: render, read, apply, validate", () => {
  const WS2 = "44444444-4444-4444-4444-444444444444";
  const ITEM2 = "55555555-5555-5555-5555-555555555555";
  const EP2 = "66666666-6666-6666-6666-666666666666";
  const set = { name: "lakehouse", kind: "fabric_lakehouse", dev: { database: "LH", workspaceId: WS2.toUpperCase(), itemId: ITEM2, endpointId: EP2 }, test: {}, prod: {} };
  const text = renderProjectWizardSettings({ ...settings, namedTargets: [set], schemaCompareExclude: "stage", schemaCompareDestructive: "commented" });
  assert.deepEqual(projectYamlKeys(text, ["sql_targets", "named"]), ["lakehouse"]);
  assert.deepEqual(projectYamlKeys(text, ["sql_targets", "named", "lakehouse"]), ["dev"], "only the answered environment is written");
  assert.equal(projectYamlScalar(text, ["sql_targets", "named", "lakehouse", "dev", "workspace_id"]), WS2);
  assert.equal(projectYamlScalar(text, ["schema_compare", "destructive"]), "commented");
  const read = readNamedTargets(text);
  assert.equal(read.length, 1);
  assert.deepEqual([read[0].name, read[0].kind, read[0].dev.database, read[0].dev.endpointId, read[0].prod.database], ["lakehouse", "fabric_lakehouse", "LH", EP2, ""]);
  assert.deepEqual(renderProjectWizardSettings({ ...settings, namedTargets: [{ name: "x", kind: "azure_sql", dev: {}, test: {}, prod: {} }] }).includes("named:"), false, "a set with no answered environment is not written");
  // Apply onto an older file: the set is added under sql_targets, an existing set's other environments stay, destructive is written when the section exists.
  const older = "sql_targets:\n  default_environment: dev\n  dev:\n    kind: azure_sql\n    server: 'd.database.windows.net'\n    database: 'D'\n  named:\n    lakehouse:\n      prod:\n        kind: fabric_lakehouse\n        workspace_id: '" + WS2 + "'\n        item_id: '" + ITEM2 + "'\n        sql_endpoint_id: '" + EP2 + "'\n        database: 'LH'\nschema_compare:\n  exclude_schemas: [stage]\n";
  const base = parseProjectWizardSettings(older, "/work");
  assert.equal(base.namedTargets[0].prod.database, "LH");
  assert.equal(base.schemaCompareDestructive, "");
  base.namedTargets[0].dev = { database: "LH", workspaceId: WS2, itemId: ITEM2, endpointId: EP2 };
  const merged = applyProjectWizardSettings(older, { ...base, repositories: [], namedTargets: [...base.namedTargets, { name: "reporting", kind: "azure_sql", dev: { database: "R", server: "R.database.windows.net" }, test: {}, prod: {} }], schemaCompareDestructive: "commented" });
  assert.equal(projectYamlScalar(merged, ["sql_targets", "named", "lakehouse", "dev", "kind"]), "fabric_lakehouse");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "named", "lakehouse", "prod", "database"]), "LH", "the existing prod entry stays");
  assert.equal(projectYamlScalar(merged, ["sql_targets", "named", "reporting", "dev", "server"]), "r.database.windows.net");
  assert.equal(projectYamlScalar(merged, ["schema_compare", "destructive"]), "commented");
  assert.deepEqual(projectYamlList(merged, ["schema_compare", "exclude_schemas"]), ["stage"]);
  // Removing a set from the settings never removes it from the file.
  const dropped = applyProjectWizardSettings(merged, { ...parseProjectWizardSettings(merged, "/work"), repositories: [], namedTargets: [] });
  assert.deepEqual(projectYamlKeys(dropped, ["sql_targets", "named"]), ["lakehouse", "reporting"]);
  // A file without schema_compare and no lists answered (#476): `commented` is written on
  // its own (it changes what the engine does), `runnable` (the engine's default) is not.
  const bare = "profile:\n  client: 'X'\n";
  const noSection = applyProjectWizardSettings(bare, { ...parseProjectWizardSettings(bare, "/work"), repositories: [], schemaCompareDestructive: "commented" });
  assert.equal(projectYamlScalar(noSection, ["schema_compare", "destructive"]), "commented");
  assert.equal(parseProjectWizardSettings(noSection, "/work").schemaCompareDestructive, "commented", "the reader sees the answer again");
  assert.deepEqual(projectYamlList(noSection, ["schema_compare", "exclude_schemas"]), [], "no list is invented");
  const runnableOnly = applyProjectWizardSettings(bare, { ...parseProjectWizardSettings(bare, "/work"), repositories: [], schemaCompareDestructive: "runnable" });
  assert.equal(projectYamlScalar(runnableOnly, ["schema_compare", "destructive"]), "", "the default alone adds no section");
  // A new contract with empty lists and `commented` keeps the answer too.
  const commentedOnly = renderProjectWizardSettings({ ...settings, schemaCompareExclude: "", schemaCompareRebuild: "", schemaCompareDestructive: "commented" });
  assert.equal(projectYamlScalar(commentedOnly, ["schema_compare", "destructive"]), "commented");
  assert.deepEqual(projectYamlList(commentedOnly, ["schema_compare", "exclude_schemas"]), []);
  assert.equal(parseProjectWizardSettings(commentedOnly, "/work").schemaCompareDestructive, "commented");
  assert.notDeepEqual(schemaCompareBlock({ schemaCompareDestructive: "commented" }), [], "commented alone is a section");
  assert.deepEqual(schemaCompareBlock({ schemaCompareDestructive: "runnable" }), [], "runnable alone is not");
  // Validation.
  const problems = (s) => projectSettingsProblems({ ...settings, ...s }).map((p) => p.field);
  assert.deepEqual(problems({ namedTargets: [set] }), []);
  assert.deepEqual(problems({ namedTargets: [set], sqlTargetKind: "" }), ["namedTargets.0.kind"], "a set needs the dev target");
  assert.deepEqual(problems({ namedTargets: [{ ...set, name: "Lake House" }] }), ["namedTargets.0.name"]);
  assert.deepEqual(problems({ namedTargets: [set, { ...set }] }), ["namedTargets.1.name"], "names are unique");
  assert.deepEqual(problems({ namedTargets: [{ ...set, kind: "mainframe" }] }), ["namedTargets.0.kind"]);
  assert.deepEqual(problems({ namedTargets: [{ ...set, dev: { database: "LH", workspaceId: WS2, itemId: ITEM2 } }] }), ["namedTargets.0.dev.database"], "a Lakehouse needs its endpoint id");
  assert.deepEqual(problems({ namedTargets: [{ ...set, dev: {} }] }), ["namedTargets.0.name"], "an empty set is flagged");
  assert.deepEqual(problems({ namedTargets: [{ name: "r", kind: "azure_sql", dev: { database: "R", server: "r.database.windows.net:1433" }, test: {}, prod: {} }] }), ["namedTargets.0.dev.server"]);
  assert.deepEqual(problems({ schemaCompareDestructive: "maybe" }), ["schemaCompareDestructive"]);
  assert.deepEqual(problems({ schemaCompareDestructive: "commented" }), []);
});

function parseProjectWizamSettingsSafe(text) { return parseProjectWizardSettings(text, "/work"); }

await t("A2: an older project file's missing sections are named, never filled in", () => {
  const older = "profile:\n  client: 'Contoso'\nfabric:\n  default_workspace_id: '11111111-1111-1111-1111-111111111111'\nsql_targets:\n  default_environment: dev\n  dev:\n    kind: azure_sql\n    server: 'd.database.windows.net'\n    database: 'D'\n";
  const gaps = projectFileGaps(older).map((g) => g.path);
  assert.deepEqual(gaps, ["sql_targets.prod", "schema_compare", "fabric.layout"]);
  const note = projectFileGapsNote(older, "/work/.coop/project.yml");
  assert.match(note, /predates sections this coop reads: sql_targets\.prod \(schema compare's default target\); schema_compare/);
  assert.match(note, /offer \/setup-project/);
  assert.doesNotMatch(note, /sql_targets \(the SQL/, "a present section is not a gap");
  assert.deepEqual(projectFileGaps("profile:\n  client: 'X'\n"), [], "a minimal file (no SQL, no Fabric, no Power BI) is missing nothing");
  assert.deepEqual(projectFileGaps("fabric:\n  default_sql_endpoint:\n    item_id: 'x'\n").map((g) => g.path), ["sql_targets", "fabric.layout"], "a SQL endpoint without sql_targets");
  assert.deepEqual(projectFileGaps("power_bi:\n  default_workspace_name: 'W'\n").map((g) => g.path), ["power_bi.table_mapping"]);
  const current = renderProjectWizardSettings({ ...settings, sqlTargetProdWorkspaceId: "44444444-4444-4444-4444-444444444444", sqlTargetProdItemId: "55555555-5555-5555-5555-555555555555", sqlTargetProdDatabase: "W", schemaCompareExclude: "stage" });
  assert.deepEqual(projectFileGaps(current), [], "a file the current wizard writes has no gaps");
  assert.equal(projectFileGapsNote(current, "/x"), null);
  // A commented-out key is not the section.
  assert.ok(projectFileGaps("sql_targets:\n  dev: {}\n  prod: {}\n# schema_compare:\n#   exclude_schemas: []\n").some((g) => g.path === "schema_compare"));
  // The CLI prints doctor rows and never edits.
  const root = isolatedRoot("coop-project-gaps-");
  mkdirSync(join(root, ".coop"));
  writeFileSync(join(root, ".coop", "project.yml"), older);
  const run = spawnSync(process.execPath, [join(REPO_ROOT, "lib", "project-gaps.mjs"), "doctor-lines", join(root, ".coop", "project.yml")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const rows = run.stdout.trim().split("\n").map((l) => l.split("\t"));
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r[0] === "warn" && r[2].includes("/setup-project")), run.stdout);
  assert.equal(readFileSync(join(root, ".coop", "project.yml"), "utf8"), older);
  const ok = spawnSync(process.execPath, [join(REPO_ROOT, "lib", "project-gaps.mjs"), "doctor-lines", "-"], { encoding: "utf8", input: "" });
  assert.notEqual(ok.status, 0, "an unreadable file is an error, not a clean row");
  rmSync(root, { recursive: true, force: true });
  // The setup notice: /new is enough unless a SQL target or the Fabric endpoint changed.
  assert.equal(sqlTargetTouched(older, older.replace("client: 'Contoso'", "client: 'Contoso Ltd'")), false);
  assert.equal(sqlTargetTouched(older, older + "  prod:\n    kind: azure_sql\n    server: 'p.database.windows.net'\n    database: 'P'\n"), true);
  assert.equal(sqlTargetTouched(older, older.replace("default_workspace_id: '11111111-1111-1111-1111-111111111111'", "default_workspace_id: '22222222-2222-2222-2222-222222222222'")), true);
});

await t("native wizard proposes the Azure SQL dev target on an Azure SQL machine", async () => {
  const root = isolatedRoot("coop-project-azure-");
  mkdirSync(join(root, ".git"));
  skipIfContaminated(root);
  const coopDir = trackFixture(mkdtempSync(join(tmpdir(), "coop-azure-home-")));
  mkdirSync(join(coopDir, ".coop"));
  writeFileSync(join(coopDir, ".coop", "config"), JSON.stringify({ schema_version: 1, client: { platform: "azure_sql" } }));
  const savedCoopDir = process.env.COOP_DIR;
  process.env.COOP_DIR = coopDir;
  try {
    const confirms = [true, false, false, false, false, false, true]; // local source, add repo, Fabric, Power BI, TE, Schema Manager, write
    const labels = [];
    const picks = [];
    const ctx = {
      cwd: root,
      hasUI: true,
      mode: "tui",
      ui: {
        input: async (label, def) => {
          labels.push(label);
          if (label.startsWith("Dev SQL server host")) return "Contoso-Dev.database.windows.net";
          if (label.startsWith("Dev database name")) return "ContosoDW";
          return def;
        },
        confirm: async (_title, message) => {
          if (_title === "Microsoft Fabric") assert.match(message, /Azure SQL client/);
          return confirms.shift() ?? false;
        },
        select: async (label, options) => {
          if (label.startsWith("Dev SQL target")) picks.push(options);
          return options.find((x) => x.includes("General project")) ?? options.find((x) => x.startsWith("✓ Use this folder:")) ?? options[0];
        },
        notify: () => {},
      },
    };
    assert.equal(await runProjectWizard({}, ctx), true);
    const text = readFileSync(join(root, ".coop", "project.yml"), "utf8");
    assert.equal(picks.length, 1, "the wizard asks for the dev SQL target kind");
    assert.equal(picks[0][0], "Azure SQL", "the machine's platform is the first row, so Enter keeps it");
    assert.ok(!labels.some((l) => /Git remote name|Schema compare:/.test(l)), "a first setup skips the remote name and schema compare questions: " + labels.join(" | "));
    assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "kind"]), "azure_sql");
    assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "server"]), "contoso-dev.database.windows.net");
    assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "database"]), "ContosoDW");
    assert.equal(projectYamlScalar(text, ["sql_targets", "default_environment"]), "dev");
    assert.doesNotMatch(text, /^fabric:/m);
  } finally {
    if (savedCoopDir === undefined) delete process.env.COOP_DIR; else process.env.COOP_DIR = savedCoopDir;
  }
});

await t("estate modes preserve discovery, partial, mixed, and connected options", () => {
  const sql = { ...settings.repositories[0], role: "sql" };
  const powerbi = { ...settings.repositories[0], name: "reports", role: "powerbi" };
  const mixed = { ...settings.repositories[0], role: "mixed" };
  assert.equal(estateMode([]), "discovery");
  assert.equal(estateMode([sql]), "partial");
  assert.equal(estateMode([powerbi]), "partial");
  assert.equal(estateMode([mixed]), "connected");
  assert.equal(estateMode([sql, powerbi]), "connected");
});

await t("existing-project merge preserves comments, custom keys, and commit policy", () => {
  const original = `# keep this client comment
profile:
  organization: 'Old Org'
  client: 'Old Client'
  custom_profile_key: 'keep-me'
repositories:
  analytics:
    description: 'Old description'
    role: 'generic'
    local_path: '.'
    remote_name: 'upstream'
    default_branch: 'master'
    custom_repo_key: 'keep-this-too'
    agent_allowed_to_commit:
      - 'special-docs/**'
custom_section:
  future_setting: 42
tools:
  tabular_editor_cli:
    enabled: false
`;
  const parsed = parseProjectWizardSettings(original, "/work/analytics");
  parsed.organization = "Cooptimize";
  parsed.client = "Contoso";
  parsed.repositories[0].description = "Updated description";
  parsed.repositories[0].defaultBranch = "main";
  parsed.repositories.push({
    name: "warehouse",
    description: "Warehouse SQL",
    role: "sql",
    localPath: "../warehouse",
    remoteName: "origin",
    defaultBranch: "main",
    isNew: true,
  });
  const merged = applyProjectWizardSettings(original, parsed);
  assert.match(merged, /# keep this client comment/);
  assert.match(merged, /custom_profile_key: 'keep-me'/);
  assert.match(merged, /custom_repo_key: 'keep-this-too'/);
  assert.match(merged, /- 'special-docs\/\*\*'/);
  assert.match(merged, /future_setting: 42/);
  assert.equal(projectYamlScalar(merged, ["profile", "client"]), "Contoso");
  assert.equal(projectYamlScalar(merged, ["repositories", "analytics", "default_branch"]), "main");
  assert.equal(projectYamlScalar(merged, ["repositories", "warehouse", "local_path"]), "../warehouse");
});

await t("a discovery-mode contract (repositories: {}) takes its first repository as parseable YAML", () => {
  const original = `profile:
  organization: 'Cooptimize'
  client: 'Contoso'
repositories: {}

tools:
  tabular_editor_cli:
    enabled: false
`;
  const parsed = parseProjectWizardSettings(original, "/work/contoso");
  parsed.repositories.push({ name: "warehouse", description: "Warehouse SQL", role: "sql", localPath: "../warehouse", remoteName: "origin", defaultBranch: "main", isNew: true });
  const merged = applyProjectWizardSettings(original, parsed);
  assert.doesNotMatch(merged, /repositories: \{\}/);
  assert.equal(projectYamlScalar(merged, ["repositories", "warehouse", "local_path"]), "../warehouse");
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-discovery-")));
  writeFileSync(join(root, "project.yml"), merged);
  const py = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
  const read = spawnSync(py, ["-I", join(REPO_ROOT, "lib", "_yaml.py"), "get", join(root, "project.yml"), "repositories.warehouse.local_path", "MISS"], { encoding: "utf8" });
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stdout.trim(), "../warehouse", "the dependency-free reader parses the written contract");
});

await t("a populated inline mapping becomes block keys on their own lines, losing none of them", () => {
  const original = "profile: {organization: 'Old, Inc', client: 'Keep'}  # who\ntools:\n  fabric_cli:    { command: \"fab\",  enabled: true,  default_mode: \"read_only_first\" }\n";
  const parsed = parseProjectWizardSettings(original, "/work/contoso");
  parsed.client = "New";
  const merged = applyProjectWizardSettings(original, parsed);
  assert.doesNotMatch(merged, /^profile: \{/m, "no flow mapping survives on an edited path");
  assert.match(merged, /^profile:  # who\n/m, "the trailing comment stays on the parent line");
  assert.equal(projectYamlScalar(merged, ["profile", "organization"]), "Old, Inc");
  assert.equal(projectYamlScalar(merged, ["profile", "client"]), "New");
  assert.equal(projectYamlScalar(merged, ["tools", "fabric_cli", "command"]), "fab");
  assert.equal(projectYamlScalar(merged, ["tools", "fabric_cli", "default_mode"]), "read_only_first");
  // The dependency-free reader agrees with what was written.
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-flowmap-")));
  writeFileSync(join(root, "project.yml"), merged);
  const py = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
  const read = spawnSync(py, ["-I", join(REPO_ROOT, "lib", "_yaml.py"), "get", join(root, "project.yml"), "profile.organization", "MISS"], { encoding: "utf8" });
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stdout.trim(), "Old, Inc");
  // An inline mapping the splitter cannot read is still refused, never guessed.
  assert.throws(() => lib.upsertProjectYamlScalar("profile: {organization: 'Old' trailing\n", ["profile", "client"], "x"), /inline mapping/);
});

await t("an edited scalar keeps its quote style and its trailing comment", () => {
  const original = [
    "estate:",
    "  mode: \"connected\"  # discovery | partial | connected",
    "  word: plain # a note",
    "  quoted: 'it''s'",
    "  flag: true   # on by default",
    "  text: \"x\"",
    "",
  ].join("\n");
  let out = lib.upsertProjectYamlScalar(original, ["estate", "mode"], "partial");
  out = lib.upsertProjectYamlScalar(out, ["estate", "word"], "other-word");
  out = lib.upsertProjectYamlScalar(out, ["estate", "quoted"], "O'Brien & co");
  out = lib.upsertProjectYamlScalar(out, ["estate", "flag"], false);
  out = lib.upsertProjectYamlScalar(out, ["estate", "text"], "quote \" and \\ and # here");
  assert.match(out, /^  mode: "partial"  # discovery \| partial \| connected$/m, "double quotes and the comment stay");
  assert.match(out, /^  word: other-word  # a note$/m, "a plain word stays plain");
  assert.match(out, /^  quoted: 'O''Brien & co'$/m, "single quotes stay single");
  assert.match(out, /^  flag: false  # on by default$/m, "a boolean keeps its comment");
  assert.match(out, /^  text: "quote \\" and \\\\ and # here"$/m, "double-quoted escapes are JSON's");
  assert.equal(projectYamlScalar(out, ["estate", "text"]), 'quote " and \\ and # here');
  assert.equal(lib.upsertProjectYamlScalar("estate:\n  word: plain\n", ["estate", "word"], "two words"), "estate:\n  word: 'two words'\n", "a value that is not a plain word gets quotes");
  assert.equal(lib.upsertProjectYamlScalar("estate:\n  word: plain\n", ["estate", "word"], "no"), "estate:\n  word: 'no'\n", "a reserved word gets quotes");
  // The dependency-free reader agrees with every style written.
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-quote-style-")));
  writeFileSync(join(root, "project.yml"), out);
  const py = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
  for (const [key, expected] of [["estate.mode", "partial"], ["estate.word", "other-word"], ["estate.quoted", "O'Brien & co"], ["estate.text", 'quote " and \\ and # here']]) {
    const read = spawnSync(py, ["-I", join(REPO_ROOT, "lib", "_yaml.py"), "get", join(root, "project.yml"), key, "MISS"], { encoding: "utf8" });
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.stdout.trim(), expected, key);
  }
});

await t("editing a repository never replaces its folder with one above it without asking", async () => {
  const parent = trackFixture(mkdtempSync(join(tmpdir(), "coop-folder-above-")));
  const root = join(parent, "client");
  mkdirSync(join(root, ".coop"), { recursive: true });
  mkdirSync(join(root, ".git"));
  skipIfContaminated(root);
  // The recorded folder is missing and a sibling repository sits beside this
  // one, so the picker opens at the parent folder (the VM run of 2026-10-26).
  mkdirSync(join(parent, "warehouse", ".git"), { recursive: true });
  const contract = "profile:\n  organization: 'Cooptimize'\n  client: 'Contoso'\n  default_branch: 'main'\nrepositories:\n  fabric:\n    description: 'Fabric'\n    role: 'powerbi'\n    local_path: '../fabric'\n    remote_name: 'origin'\n    default_branch: 'main'\ntools:\n  fabric_cli:\n    enabled: false\n";
  writeFileSync(join(root, ".coop", "project.yml"), contract);
  assert.equal(isFolderAbove(root, "..", "../fabric"), true);
  assert.equal(isFolderAbove(root, "../fabric", "../fabric"), false);
  assert.equal(isFolderAbove(root, "../other", "../fabric"), false);
  assert.equal(isFolderAbove(root, "../fabric/sub", "../fabric"), false);
  for (const replace of [false, true]) {
    const titles = [];
    const ctx = {
      cwd: root, hasUI: true, mode: "tui",
      ui: {
        input: async (_label, def) => def,
        confirm: async (title, message) => {
          titles.push(title);
          if (title === "Local source folders") return true;
          if (title === "Repository: fabric") return true;           // edit it
          if (title === "fabric: local folder") { assert.match(message, /recorded as \.\.\/fabric; the picker chose \.\., a folder above it/); return replace; }
          if (["Repositories", "Microsoft Fabric / Power BI", "Tabular Editor", "Share with the team"].includes(title)) return false;
          return true;                                               // the final write
        },
        select: async (label, options) => label === "What do you want to change?" ? "Repositories" : options.find((x) => x.includes("Power BI")) ?? options.find((x) => x.startsWith("✓ Use this folder:")) ?? options[0],
        notify: () => {},
      },
    };
    assert.equal(await runProjectWizard({}, ctx), true, `replace=${replace}`);
    assert.ok(titles.includes("fabric: local folder"), "the wizard asked before replacing the folder");
    const text = readFileSync(join(root, ".coop", "project.yml"), "utf8");
    assert.equal(projectYamlScalar(text, ["repositories", "fabric", "local_path"]), replace ? ".." : "../fabric", `replace=${replace}`);
    writeFileSync(join(root, ".coop", "project.yml"), contract);
  }
});

await t("the bundled .coop/project.yml writes no populated inline mapping, so a copied file takes /setup-project edits", () => {
  const bundled = readFileSync(join(REPO_ROOT, ".coop", "project.yml"), "utf8");
  const flow = bundled.split("\n").filter((line) => /^\s*[A-Za-z0-9_.-]+:\s*\{[^}]/.test(line));
  assert.deepEqual(flow, [], "inline {...} mappings in the bundled contract");
  const parsed = parseProjectWizardSettings(bundled, "/work/contoso");
  parsed.client = "Contoso";
  assert.doesNotThrow(() => applyProjectWizardSettings(bundled, parsed));
});

await t("a rendered contract round-trips through /setup-project with a nested standards override intact", () => {
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-init-roundtrip-")));
  const generated = renderProjectWizardSettings({ ...settings, client: "Test Client", fabricEnabled: false, sqlTargetKind: "" });
  assert.match(generated, /^# standards:\n#   sql:\n#     path: /m, "the renderer documents the nested override shape");
  // A deliberate project override, written the way the generated comment shows.
  const override = "standards:\n  sql:\n    path: \"docs/standards/client-sql.md\"\n    section_refs: numeric\n";
  const original = generated.replace(/^backup:$/m, `${override}\nbackup:`);
  const parsed = parseProjectWizardSettings(original, join(root, "repo"));
  parsed.client = "Contoso";
  const merged = applyProjectWizardSettings(original, parsed);
  assert.equal(projectYamlScalar(merged, ["profile", "client"]), "Contoso");
  assert.ok(merged.includes(override), "setup-project must preserve the unowned standards block");
  // #93: the wizard never writes the retired `powerbi` MCP policy block.
  assert.doesNotMatch(generated, /^  powerbi:|readonly_flag/m, "the renderer must not write mcp.powerbi");
  assert.doesNotMatch(merged, /^  powerbi:|readonly_flag/m, "setup-project must not add mcp.powerbi");
  // #98: the wizard never writes contract policy fields that nothing enforces.
  assert.doesNotMatch(generated, /live_discovery|allowed_default_actions|requires_approval_actions/, "the renderer must not write unenforced policy fields");
  assert.doesNotMatch(merged, /live_discovery|allowed_default_actions|requires_approval_actions/, "setup-project must not add unenforced policy fields");
  assert.equal(projectYamlScalar(merged, ["standards", "sql", "path"]), "docs/standards/client-sql.md");
});

await t("native wizard is reachable inside Coop and creates the contract", async () => {
  const root = isolatedRoot("coop-project-wizard-");
  mkdirSync(join(root, ".git"));
  skipIfContaminated(root);
  const confirms = [true, false, false, false, false, false, true]; // local source, add repo, Fabric, Power BI, TE, Schema Manager, write
  const confirmTitles = [];
  let selectCount = 0;
  const ctx = {
    cwd: root,
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (label, def) => label.startsWith("Client / engagement") ? "Contoso" : def,
      confirm: async (title) => {
        confirmTitles.push(title);
        return confirms.shift() ?? false;
      },
      select: async (_label, options) => {
        selectCount++;
        if (selectCount === 1) return options.find((x) => x.includes("General project"));
        return options.find((x) => x.startsWith("✓ Use this folder:")) ?? options[0];
      },
      notify: () => {},
    },
  };
  assert.equal(await runProjectWizard({}, ctx), true);
  const contract = join(root, ".coop", "project.yml");
  assert.ok(existsSync(contract));
  const text = readFileSync(contract, "utf8");
  assert.equal(projectYamlScalar(text, ["profile", "client"]), "Contoso");
  assert.doesNotMatch(text, /^standards:/m, "in-app wizard must omit default standards overrides");
  assert.equal(projectYamlScalar(text, ["repositories", root.split(/[\\/]/).pop(), "local_path"]), ".");
  assert.ok(!confirmTitles.includes("Lineage documentation"), "project setup must not launch data-doc setup");
});

await t("Fabric ids are looked up by name from the Azure sign-in: Enter keeps the resolved ids, a name typed where an id is asked resolves too", async () => {
  const root = isolatedRoot("coop-project-fabric-ids-");
  mkdirSync(join(root, ".git"));
  skipIfContaminated(root);
  const WS = "11111111-1111-4111-8111-111111111111", WS2 = "22222222-2222-4222-8222-222222222222";
  const WH = "33333333-3333-4333-8333-333333333333", WH2 = "44444444-4444-4444-8444-444444444444";
  const FAB = "https://api.fabric.microsoft.com/v1";
  const pages = {
    [`${FAB}/workspaces`]: { value: [{ id: WS, displayName: "Contoso Sales Dev" }, { id: WS2, displayName: "Contoso Sales" }] },
    [`${FAB}/workspaces/${WS}/items`]: { value: [{ id: WH, displayName: "SalesDW", type: "Warehouse" }, { id: "99999999-9999-4999-8999-999999999999", displayName: "Notes", type: "Notebook" }] },
    [`${FAB}/workspaces/${WS2}/items`]: { value: [{ id: WH2, displayName: "SalesDW", type: "Warehouse" }] },
  };
  const azCalls = [];
  const pi = { exec: async (command, args) => { azCalls.push([command, ...args]); return { code: 0, stdout: JSON.stringify({ accessToken: "tok" }), stderr: "" }; } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer tok");
    const body = pages[url];
    return body ? { ok: true, json: async () => body } : { ok: false, status: 404, json: async () => ({}) };
  };
  const confirms = [true, false, true, true, false, false, true]; // local source, add repo, Fabric YES, Power BI YES, TE, Schema Manager, write
  const defaults = {};
  const notes = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (label, def) => {
        defaults[label] = def;
        if (label.startsWith("Client / engagement")) return "Contoso";
        if (label.startsWith("Azure tenant ID")) return "contoso.onmicrosoft.com";
        if (label.startsWith("Default Fabric workspace name")) return "Contoso Sales Dev";
        if (label.startsWith("Prod database name")) return "SalesDW";
        if (label.startsWith("Prod Fabric workspace ID")) return "Contoso Sales"; // a name, not an id
        if (label.startsWith("Prod Warehouse item ID")) return "salesdw"; // the item's name
        if (label.startsWith("Test database name")) return "";
        return def;
      },
      confirm: async () => confirms.shift() ?? false,
      select: async (_label, options) => options.find((x) => x.includes("General project")) ?? options.find((x) => x.startsWith("✓ Use this folder:")) ?? options[0],
      notify: (message) => notes.push(String(message)),
    },
  };
  try {
    assert.equal(await runProjectWizard(pi, ctx), true, notes.join("\n"));
  } finally {
    globalThis.fetch = realFetch;
  }
  const text = readFileSync(join(root, ".coop", "project.yml"), "utf8");
  assert.equal(projectYamlScalar(text, ["fabric", "default_workspace_id"]), WS, "the workspace name resolved to its id");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_type"]), "Warehouse", "the one SQL item proposed its type");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_name"]), "SalesDW");
  assert.equal(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_id"]), WH);
  assert.equal(projectYamlScalar(text, ["power_bi", "default_workspace_id"]), WS, "the same-named Power BI workspace takes the Fabric id");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "workspace_id"]), WS);
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "item_id"]), WH);
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "workspace_id"]), WS2, "a workspace name typed where an id is asked resolves");
  assert.equal(projectYamlScalar(text, ["sql_targets", "prod", "item_id"]), WH2, "an item name typed where an id is asked resolves in that workspace");
  const idLabels = Object.keys(defaults).filter((label) => /workspace ID|item ID/.test(label));
  assert.ok(idLabels.length >= 3, idLabels.join(" | "));
  assert.equal(defaults[idLabels.find((l) => l.startsWith("Default Fabric workspace ID"))], WS, "the id question proposes the resolved id");
  assert.equal(azCalls.length, 1, "one az token mint for the whole wizard");
  // One line on every platform: a bare az argv, or the cmd.exe line Windows runs az.cmd through.
  assert.ok(azCalls[0].join(" ").includes("--tenant contoso.onmicrosoft.com"), "the tenant just answered pins the mint");
});

await t("native wizard can create a repository-free discovery project", async () => {
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-project-discovery-")));
  skipIfContaminated(root);
  const confirms = [false, false, false, false, false, false, true]; // no local source, add repo, Fabric, Power BI, TE, Schema Manager, write
  const notices = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (_label, def) => def,
      confirm: async () => confirms.shift() ?? false,
      notify: (message) => notices.push(message),
    },
  };
  assert.equal(await runProjectWizard({}, ctx), true);
  const text = readFileSync(join(root, ".coop", "project.yml"), "utf8");
  assert.equal(projectYamlScalar(text, ["estate", "mode"]), "discovery");
  assert.match(text, /repositories: \{\}/);
  assert.ok(notices.some((message) => message.includes("Discovery mode is ready")));
});

await t("data-doc setup reuses source roles and paths from the project contract", () => {
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-project-prefill-")));
  mkdirSync(join(root, ".coop"));
  mkdirSync(join(root, "warehouse"));
  mkdirSync(join(root, "analytics"));
  const nested = join(root, "analytics");
  writeFileSync(join(root, ".coop", "project.yml"), `profile:
  client: 'Contoso'
repositories:
  warehouse:
    role: 'sql'
    local_path: './warehouse'
  future_reports:
    role: 'powerbi'
    local_path: 'TODO: add later'
`);
  assert.deepEqual(dataDocPrefillFromProject(nested), {
    sourceMode: "sql",
    sqlPath: "../warehouse",
    outputDir: "../data-docs",
    projectName: "Contoso",
  });
});

await t("a mixed repository prefills both data-doc source slots", () => {
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-project-mixed-")));
  mkdirSync(join(root, ".coop"));
  writeFileSync(join(root, ".coop", "project.yml"), `profile:
  client: 'Fabrikam'
repositories:
  platform:
    role: 'mixed'
    local_path: '.'
`);
  assert.deepEqual(dataDocPrefillFromProject(root), {
    sourceMode: "both",
    sqlPath: ".",
    pbiPath: ".",
    outputDir: "data-docs",
    projectName: "Fabrikam",
  });
});

await t("DR1: the lineage docs live beside the project file, and the home repository's CI template runs coop-data-doc check", async () => {
  const setup = await import(pathToFileURL(join(REPO_ROOT, "lib", "data-doc-setup.mjs")).href);
  assert.equal(setup.DATA_DOCS_FOLDER, "data-docs");
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-dr1-home-")));
  skipIfContaminated(client);
  for (const name of ["contoso-coop", "analytics"]) mkdirSync(join(client, name, ".git"), { recursive: true });
  mkdirSync(join(client, "contoso-coop", ".coop"));
  writeFileSync(join(client, "contoso-coop", ".coop", "project.yml"), `profile:
  client: 'Contoso'
repositories:
  analytics:
    role: 'sql'
    local_path: '../analytics'
`);
  // From the client's source repository, the contract comes from the home
  // repository beside it and the build is proposed there, not in the source tree.
  assert.equal(findProjectContract(join(client, "analytics")), join(client, "contoso-coop", ".coop", "project.yml"));
  assert.deepEqual(dataDocPrefillFromProject(join(client, "analytics")), { sourceMode: "sql", sqlPath: ".", outputDir: "../contoso-coop/data-docs", projectName: "Contoso" });
  assert.deepEqual(dataDocPrefillFromProject(join(client, "contoso-coop")), { sourceMode: "sql", sqlPath: "../analytics", outputDir: "data-docs", projectName: "Contoso" });
  assert.equal(setup.prefilledPrompt({ id: "output_dir", kind: "path", message: "Output dir" }, { outputDir: "../contoso-coop/data-docs" }).default, "../contoso-coop/data-docs");
  assert.equal(setup.prefilledPrompt({ id: "x", kind: "path", message: "Where should the docs output folder go?" }, { outputDir: "../d" }).default, "../d");
  assert.equal(setup.prefilledPrompt({ id: "x", kind: "path", message: "SQL repo path" }, { outputDir: "../d" }).default, undefined, "only the output prompt takes the output dir");

  const workflow = readFileSync(join(REPO_ROOT, "templates", "client-home", "github-workflow-data-docs-check.yml"), "utf8");
  assert.match(workflow, /run: coop-data-doc check/);
  assert.ok(workflow.includes("pipx install coop-data-doc==<version>"), "the committed template carries the placeholder, never a literal pin");
  assert.match(readFileSync(join(REPO_ROOT, "templates", "client-home", "README.md"), "utf8"), /data-docs-check\.yml/);
});

await t("normal startup goes straight to the prompt while setup commands remain available", async () => {
  const root = isolatedRoot("coop-direct-start-");
  mkdirSync(join(root, ".git"));
  const handlers = new Map();
  const commands = new Map();
  let dialogs = 0;
  let execs = 0;
  const pi = {
    registerTool: () => {},
    registerCommand: (name, config) => commands.set(name, config),
    on: (name, handler) => handlers.set(name, handler),
    exec: async () => { execs++; return { code: 0, stdout: "", stderr: "" }; },
    sendUserMessage: () => {},
  };
  coopTools(pi);
  const ctx = {
    cwd: root,
    hasUI: true,
    mode: "tui",
    ui: {
      select: async () => { dialogs++; return "Not now"; },
      notify: () => {},
    },
  };
  await handlers.get("session_start")({ reason: "startup" }, ctx);
  assert.equal(dialogs, 0, "startup should not display project, menu, or data-doc dialogs");
  assert.equal(execs, 0, "startup should not invoke setup subprocesses");
  for (const name of ["start", "setup-project", "setup-docs"]) {
    assert.ok(commands.has(name), `manual /${name} command remains available`);
  }
});

await t("C1: proposeContractRoot names the client home repository beside several repositories, the repository when alone", () => {
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-root-")));
  skipIfContaminated(client);
  for (const name of ["analytics", "reports"]) mkdirSync(join(client, name, ".git"), { recursive: true });
  mkdirSync(join(client, "analytics", "src"));
  mkdirSync(join(client, "notes"));
  const pending = proposeContractRoot(join(client, "analytics", "src"));
  assert.deepEqual([pending.kind, pending.root, pending.repos, pending.parent, pending.pending], ["home-repo", join(client, "<client>-coop"), ["analytics", "reports"], client, true]);
  assert.match(contractLocationNote(pending), /is one of 2 side by side \(analytics, reports\)/);
  assert.match(contractLocationNote(pending), /The folder between the repositories is never used/);
  const named = proposeContractRoot(join(client, "analytics", "src"), { existing: null, client: "Contoso Retail" });
  assert.deepEqual([named.kind, named.root, named.path, named.pending], ["home-repo", join(client, "contoso-retail-coop"), join(client, "contoso-retail-coop", ".coop", "project.yml"), false]);
  assert.deepEqual(siblingRepositoryEntries(named.repos, "main").map((r) => [r.name, r.role, r.localPath]), [["analytics", "generic", "../analytics"], ["reports", "generic", "../reports"]]);
  const alone = proposeContractRoot(join(client, "analytics", "src"), { existing: null, repository: true });
  assert.deepEqual([alone.kind, alone.root], ["git-root", join(client, "analytics")]);
  const single = isolatedRoot("coop-c1-single-");
  mkdirSync(join(single, ".git"));
  mkdirSync(join(single, "sub"));
  assert.deepEqual([proposeContractRoot(join(single, "sub")).kind, proposeContractRoot(join(single, "sub")).root], ["git-root", single]);
  const plain = proposeContractRoot(join(client, "notes"));
  assert.deepEqual([plain.kind, plain.root], ["folder", join(client, "notes")]);
  // Opened in the folder that holds the repositories: the same home repository, never the folder.
  const fromParent = proposeContractRoot(client, { existing: null });
  assert.deepEqual([fromParent.kind, fromParent.root, fromParent.repos, fromParent.parent, fromParent.pending], ["home-repo", join(client, "<client>-coop"), ["analytics", "reports"], client, true]);
  assert.match(contractLocationNote(fromParent), /This folder holds 2 side by side \(analytics, reports\)/);
  assert.equal(proposeContractRoot(client, { existing: null, client: "Contoso Retail" }).root, join(client, "contoso-retail-coop"));
  // A home repository beside the repositories whose contract lists this one: found from inside it.
  mkdirSync(join(client, "contoso-coop", ".coop"), { recursive: true });
  mkdirSync(join(client, "contoso-coop", ".git"));
  writeFileSync(join(client, "contoso-coop", ".coop", "project.yml"), "profile:\n  client: 'Contoso'\nrepositories:\n  analytics:\n    role: 'sql'\n    local_path: '../analytics'\n");
  assert.equal(findSiblingContract(join(client, "analytics", "src")), join(client, "contoso-coop", ".coop", "project.yml"));
  assert.equal(findSiblingContract(join(client, "reports")), null, "a repository the home does not list is not covered");
  assert.equal(findSiblingContract(join(client, "notes")), null, "outside Git there is no sibling");
  const viaHome = proposeContractRoot(join(client, "analytics", "src"));
  assert.deepEqual([viaHome.kind, viaHome.root, viaHome.sibling], ["existing", join(client, "contoso-coop"), true]);
  assert.match(contractLocationNote(viaHome), /the client home repository beside it lists this folder/);
  assert.equal(findProjectContract(join(client, "analytics", "src"), {}), join(client, "contoso-coop", ".coop", "project.yml"), "the standards finder takes the sibling home too");
  // The launcher's answer wins for the other finders.
  assert.equal(findProjectContract(join(client, "reports"), { COOP_PROJECT_YML: join(client, "contoso-coop", ".coop", "project.yml") }), join(client, "contoso-coop", ".coop", "project.yml"));
  // A project file coop was opened with that does not list this repository: the note does not say it does.
  const remembered = proposeContractRoot(join(client, "reports"), { existing: join(client, "contoso-coop", ".coop", "project.yml") });
  assert.deepEqual([remembered.kind, remembered.sibling, remembered.listed], ["existing", true, false]);
  assert.match(contractLocationNote(remembered), /It does not list this folder/);
  assert.doesNotMatch(contractLocationNote(remembered), /lists this folder/);
  assert.equal(viaHome.listed, true);
  // A contract above cwd still wins over everything.
  mkdirSync(join(client, ".coop"));
  writeFileSync(join(client, ".coop", "project.yml"), "profile:\n  client: 'Contoso'\n");
  const existing = proposeContractRoot(join(client, "reports"));
  assert.deepEqual([existing.kind, existing.root, existing.path, existing.sibling], ["existing", client, join(client, ".coop", "project.yml"), false]);
  assert.match(contractLocationNote(existing), /never writes a second copy/);
  assert.match(contractCreatedNote(client), /Share \.coop\/project\.yml with the team .*Open coop at or below /);
});

await t("the recorded project file (client.json, F1) is used from any folder without one above; a contract above still wins", async () => {
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-client-folder-")));
  skipIfContaminated(client);
  const profile = join(client, "profile");
  mkdirSync(join(profile, ".coop"), { recursive: true });
  mkdirSync(join(client, "fabric", ".coop"), { recursive: true });
  mkdirSync(join(client, "elsewhere"), { recursive: true });
  const contract = join(client, "fabric", ".coop", "project.yml");
  writeFileSync(contract, "profile:\n  client: 'Contoso'\n");
  const env = { COOP_DIR: profile };
  const record = (file) => JSON.stringify({ schema_version: 1, client: "Contoso", root: join(client, "fabric"), project_file: file });
  assert.equal(findProjectContract(join(client, "elsewhere"), env), null, "nothing recorded, nothing found");
  writeFileSync(join(profile, ".coop", "client.json"), record(contract));
  assert.equal(findProjectContract(join(client, "elsewhere"), env), contract);
  assert.equal(searchProjectContract(join(client, "elsewhere")), null, "the search alone (what the window's question records) never reads the record");
  mkdirSync(join(client, "elsewhere", ".coop"));
  writeFileSync(join(client, "elsewhere", ".coop", "project.yml"), "profile:\n  client: 'Own'\n");
  assert.equal(findProjectContract(join(client, "elsewhere"), env), join(client, "elsewhere", ".coop", "project.yml"), "a contract above wins");
  assert.equal(searchProjectContract(join(client, "elsewhere")), join(client, "elsewhere", ".coop", "project.yml"));
  writeFileSync(join(profile, ".coop", "client.json"), record(join(client, "fabric", "notes.yml")));
  assert.equal(findProjectContract(client, env) === join(client, "fabric", "notes.yml"), false, "only a .coop/project.yml counts");
  writeFileSync(join(profile, ".coop", "client.json"), JSON.stringify({ schema_version: 1, client: "", root: client, project_file: "" }));
  assert.equal(findProjectContract(join(client, "profile"), env), null, "a folder chosen without a project file records none");
  rmSync(contract);
  writeFileSync(join(profile, ".coop", "client.json"), record(contract));
  assert.equal(findProjectContract(join(client, "profile"), env), null, "a recorded file that is gone counts for nothing");
});

await t("F1: an old home-project.json alone is carried over, with the client folder the one rule gives", async () => {
  const root = trackFixture(mkdtempSync(join(tmpdir(), "coop-client-carry-")));
  skipIfContaminated(root);
  const profile = join(root, "profile");
  mkdirSync(join(profile, ".coop"), { recursive: true });
  const env = { COOP_DIR: profile };
  // A home repository beside the repositories its project file lists: the client folder is their parent.
  const client = join(root, "client");
  const home = join(client, "contoso-coop", ".coop", "project.yml");
  mkdirSync(join(client, "contoso-coop", ".coop"), { recursive: true });
  mkdirSync(join(client, "analytics", ".git"), { recursive: true });
  writeFileSync(home, "profile:\n  client: 'Contoso Retail'\nrepositories:\n  analytics:\n    local_path: '../analytics'\n");
  writeFileSync(join(profile, ".coop", "home-project.json"), JSON.stringify({ schema_version: 1, project_file: home }));
  assert.deepEqual(clientRecord(env), { client: "Contoso Retail", root: client, project_file: home, carried: true, exists: true });
  assert.equal(findProjectContract(join(root, "elsewhere-none"), env), home, "the carried-over file is used like a recorded one");
  // A lone repository (nothing listed beside it): the repository is the client folder.
  const acme = join(root, "solo", "acme", ".coop", "project.yml");
  mkdirSync(join(root, "solo", "acme", ".coop"), { recursive: true });
  writeFileSync(acme, "profile:\n  client: \"Acme\"\nrepositories:\n  self:\n    local_path: '.'\n");
  writeFileSync(join(profile, ".coop", "home-project.json"), JSON.stringify({ schema_version: 1, project_file: acme }));
  assert.deepEqual(clientRecord(env), { client: "Acme", root: join(root, "solo", "acme"), project_file: acme, carried: true, exists: true });
  assert.equal(clientRootFor(acme, root), root, "found inside the launch folder: the launch folder");
  assert.equal(clientRootFor(home, join(client, "analytics")), client, "found beside the launch folder's repository: their parent");
  // client.json present: the old file is ignored, whatever it says.
  writeFileSync(join(profile, ".coop", "client.json"), JSON.stringify({ schema_version: 1, client: "", root: root, project_file: "" }));
  assert.deepEqual(clientRecord(env), { client: "", root, project_file: "", carried: false, exists: true });
  writeFileSync(join(profile, ".coop", "home-project.json"), "{not json");
  rmSync(join(profile, ".coop", "client.json"));
  assert.equal(clientRecord(env).exists, false, "an unreadable old file is no record");
});

await t("C1: opened in the folder that holds the repositories, the one repository inside it with a contract is used", async () => {
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-child-")));
  skipIfContaminated(client);
  for (const name of ["analytics", "reports"]) mkdirSync(join(client, name, ".git"), { recursive: true });
  mkdirSync(join(client, "notes"));
  assert.equal(lib.findChildContract(client), null, "no repository inside has a contract");
  mkdirSync(join(client, "analytics", ".coop"));
  const contract = join(client, "analytics", ".coop", "project.yml");
  writeFileSync(contract, "profile:\n  client: 'Contoso'\n");
  assert.equal(lib.findChildContract(client), contract);
  assert.equal(findProjectContract(client, {}), contract, "the standards finder (the window's) looks one level down too");
  const where = proposeContractRoot(client);
  assert.deepEqual([where.kind, where.root, where.path, where.child, where.sibling], ["existing", join(client, "analytics"), contract, true, false]);
  assert.match(contractLocationNote(where), /in the repository analytics inside it\. Coop edits it and never writes a second copy here/);
  // Inside a repository coop never looks down: a nested folder is not a client folder.
  assert.equal(lib.findChildContract(join(client, "reports")), null);
  // A folder that is not a repository (no .git) does not count.
  mkdirSync(join(client, "notes", ".coop"));
  writeFileSync(join(client, "notes", ".coop", "project.yml"), "profile:\n  client: 'Notes'\n");
  assert.equal(lib.findChildContract(client), contract);
  // Several repositories with a contract: none is picked, and the note names them.
  mkdirSync(join(client, "reports", ".coop"));
  writeFileSync(join(client, "reports", ".coop", "project.yml"), "profile:\n  client: 'Contoso'\n");
  assert.equal(lib.findChildContract(client), null);
  assert.equal(findProjectContract(client, {}), null);
  const several = proposeContractRoot(client);
  assert.deepEqual([several.kind, several.children], ["folder", ["analytics", "reports"]]);
  assert.match(contractLocationNote(several), /Several repositories inside this folder have a project file \(analytics, reports\)\. Open coop in the repository you mean/);
});

await t("C1: opened in the folder above that (the user folder over devops/fabric), the one repository two levels down is used", () => {
  const user = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-two-")));
  skipIfContaminated(user);
  const fabric = join(user, "devops", "fabric");
  mkdirSync(join(fabric, ".git"), { recursive: true });
  mkdirSync(join(fabric, ".coop"));
  const contract = join(fabric, ".coop", "project.yml");
  writeFileSync(contract, "profile:\n  client: 'Contoso'\n");
  // AppData is never searched, and neither is the inside of a repository.
  for (const repo of [join(user, "AppData", "tool"), join(user, "outer", "nested")]) {
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, ".coop"));
    writeFileSync(join(repo, ".coop", "project.yml"), "profile:\n  client: 'Other'\n");
  }
  mkdirSync(join(user, "outer", ".git"));
  assert.equal(lib.findChildContract(user), contract);
  assert.equal(findProjectContract(user, {}), contract, "the standards finder (the window's) looks two levels down too");
  const where = proposeContractRoot(user);
  assert.deepEqual([where.kind, where.path, where.child, where.childPath], ["existing", contract, true, join("devops", "fabric")]);
  assert.match(contractLocationNote(where), /in the repository devops.fabric inside it\./);
  // A second client repository two levels down: none is picked, and the note names both by path.
  const other = join(user, "clients", "reports");
  mkdirSync(join(other, ".git"), { recursive: true });
  mkdirSync(join(other, ".coop"));
  writeFileSync(join(other, ".coop", "project.yml"), "profile:\n  client: 'Contoso'\n");
  assert.equal(lib.findChildContract(user), null);
  assert.deepEqual(proposeContractRoot(user).children, [join("clients", "reports"), join("devops", "fabric")]);
});

await t("C1: coop's own checkout is never the team project (home folder, sibling, proposal)", () => {
  const home = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-home-")));
  skipIfContaminated(home);
  const coop = join(home, "coop-agent");
  for (const sub of [".git", ".coop", "bin", "lib"]) mkdirSync(join(coop, sub), { recursive: true });
  writeFileSync(join(coop, "bin", "coop.ps1"), "");
  writeFileSync(join(coop, "lib", "common.ps1"), "");
  writeFileSync(join(coop, ".coop", "project.yml"), "repositories:\n  fabric:\n    local_path: \"../fabric\"\n");
  mkdirSync(join(home, "fabric", ".git"), { recursive: true });
  assert.equal(lib.isCoopCheckout(coop), true);
  assert.equal(lib.findChildContract(home), null, "opened from the home folder, coop's checkout is not the project");
  assert.deepEqual(lib.childRepositories(home), ["fabric"]);
  assert.equal(findSiblingContract(join(home, "fabric")), null, "a repository beside coop's checkout never takes its sample");
  assert.equal(proposeContractRoot(join(home, "fabric")).kind, "git-root");
});

await t("C1: /setup-project below a committed root contract edits that contract and writes no copy", async () => {
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-edit-")));
  skipIfContaminated(client);
  mkdirSync(join(client, "analytics", ".git"), { recursive: true });
  mkdirSync(join(client, "analytics", "sql"));
  mkdirSync(join(client, ".coop"));
  const contract = join(client, ".coop", "project.yml");
  writeFileSync(contract, `profile:\n  organization: 'Cooptimize'\n  client: 'Contoso'\n  default_branch: 'main'\nrepositories:\n  analytics:\n    description: 'Warehouse'\n    role: 'sql'\n    local_path: 'analytics'\n    remote_name: 'origin'\n    default_branch: 'main'\ntools:\n  fabric_cli:\n    enabled: false\n  tabular_editor_cli:\n    enabled: false\n`);
  const confirms = [false, false, false, false, false, false, true]; // edit repo, add repo, Fabric, Power BI, TE, Schema Manager, write
  const titles = [];
  const notes = [];
  const ctx = {
    cwd: join(client, "analytics", "sql"),
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (label, def) => label.startsWith("Client / engagement") ? "Fabrikam" : def,
      confirm: async (title, message) => { titles.push(`${title}\n${message}`); return confirms.shift() ?? false; },
      notify: (message) => notes.push(message),
    },
  };
  assert.equal(await runProjectWizard({}, ctx), true);
  assert.equal(projectYamlScalar(readFileSync(contract, "utf8"), ["profile", "client"]), "Fabrikam");
  assert.equal(existsSync(join(client, "analytics", ".coop")), false, "no second contract below the root");
  assert.equal(existsSync(join(client, "analytics", "sql", ".coop")), false);
  assert.ok(titles.some((text) => text.startsWith("Where the project file goes")) === false, "an existing contract is never re-located");
  assert.ok(titles.some((text) => text.includes(`Update ${contract} for Fabrikam?`)), titles.join("\n---\n"));
  assert.ok(notes.some((text) => text.includes("A contract already covers this folder") && text.includes(contract)), notes.join("\n"));
  assert.ok(notes.some((text) => text.includes("not shared yet") && text.includes("is not a Git repository")), "outside Git the share is explained, never attempted: " + notes.join("\n"));
});

await t("C1: with no contract beside other repositories, /setup-project creates the client home repository and lists the siblings", async () => {
  const client = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-new-")));
  skipIfContaminated(client);
  for (const name of ["analytics", "reports"]) mkdirSync(join(client, name, ".git"), { recursive: true });
  // home repo yes, local source yes, edit analytics no, edit reports no, add repo no, Fabric no, Power BI no, TE no, Schema Manager no, write yes
  const confirms = [true, true, false, false, false, false, false, false, false, true];
  const titles = [];
  const notes = [];
  const ctx = {
    cwd: join(client, "analytics"),
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (label, def) => label.startsWith("Client / engagement") ? "Contoso" : def,
      confirm: async (title, message) => { titles.push(`${title}\n${message}`); return confirms.shift() ?? false; },
      notify: (message) => notes.push(message),
    },
  };
  assert.equal(await runProjectWizard({}, ctx), true);
  const home = join(client, "contoso-coop");
  const contract = join(home, ".coop", "project.yml");
  assert.ok(existsSync(contract), "the contract goes in the client home repository beside the repositories");
  assert.ok(existsSync(join(home, ".git")), "the home repository is initialized");
  assert.match(readFileSync(join(home, "README.md"), "utf8"), /^# contoso-coop\n/);
  assert.equal(existsSync(join(client, ".coop")), false, "the folder between the repositories is never used");
  assert.equal(existsSync(join(client, "analytics", ".coop")), false);
  assert.match(titles[0], /^Where the project file goes\nCreate the client home repository .*contoso-coop beside analytics, reports/);
  assert.ok(titles.some((text) => text.includes(`Create ${contract} for Contoso?`)), titles.join("\n---\n"));
  const text = readFileSync(contract, "utf8");
  assert.equal(projectYamlScalar(text, ["repositories", "analytics", "local_path"]), "../analytics");
  assert.equal(projectYamlScalar(text, ["repositories", "reports", "local_path"]), "../reports");
  assert.match(text, /^# One committed team file per client/m);
  assert.ok(notes.some((text) => text.startsWith("Created the client home repository") && text.includes(home)), notes.join("\n"));
  assert.ok(notes.some((text) => text.startsWith("Share .coop/project.yml with the team") && text.includes(home)), notes.join("\n"));
  // From inside a listed repository the home's contract is the one coop finds.
  assert.equal(findSiblingContract(join(client, "reports")), contract);

  // Declining the home repository keeps the contract to the repository.
  const other = trackFixture(mkdtempSync(join(tmpdir(), "coop-c1-decline-")));
  skipIfContaminated(other);
  for (const name of ["analytics", "reports"]) mkdirSync(join(other, name, ".git"), { recursive: true });
  const declined = [false, false, false, false, false, false, false, true]; // home repo, local source, add repo, Fabric, Power BI, TE, Schema Manager, write
  const ctx2 = { ...ctx, cwd: join(other, "reports"), ui: { ...ctx.ui, confirm: async () => declined.shift() ?? false } };
  assert.equal(await runProjectWizard({}, ctx2), true);
  assert.ok(existsSync(join(other, "reports", ".coop", "project.yml")));
  assert.equal(existsSync(join(other, ".coop")), false);
  assert.equal(existsSync(join(other, "contoso-coop")), false);
});

await t("editing through /setup-project writes a backup and keeps custom settings", async () => {
  const root = isolatedRoot("coop-project-edit-");
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".coop"));
  const contract = join(root, ".coop", "project.yml");
  const original = `profile:\n  organization: 'Cooptimize'\n  client: 'Contoso'\n  default_branch: 'main'\nrepositories:\n  app:\n    description: 'App'\n    role: 'generic'\n    local_path: '.'\n    remote_name: 'origin'\n    default_branch: 'main'\ncustom_section:\n  keep: 'yes'\ntools:\n  fabric_cli:\n    enabled: false\n  tabular_editor_cli:\n    enabled: false\n`;
  writeFileSync(contract, original);
  const confirms = [false, false, false, false, false, false, true]; // edit repo, add repo, Fabric, Power BI, TE, Schema Manager, write
  const notes = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    mode: "tui",
    ui: {
      input: async (_label, def) => def,
      confirm: async () => confirms.shift() ?? false,
      notify: (message) => notes.push(String(message)),
    },
  };
  assert.equal(await runProjectWizard({}, ctx), true);
  // F2: the backup goes to this client's backups folder (<profile dir>/backups/<repository>/.coop/project.yml.<timestamp>.bak),
  // never beside the project file, and the notice names it as "Backup (this client): <path>".
  assert.equal(existsSync(`${contract}.bak`), false, "nothing is written inside the repository");
  const note = notes.find((m) => m.includes("Backup (this client): "));
  assert.ok(note, `a backup notice: ${notes.join("\n")}`);
  const backup = note.slice(note.indexOf("Backup (this client): ") + "Backup (this client): ".length).trim();
  const { backupDirFor } = await import("../lib/paths.mjs");
  assert.equal(dirname(backup), join(backupDirFor(contract), ".coop"));
  assert.match(basename(backup), /^project\.yml\.\d{8}_\d{6}\.bak$/);
  assert.equal(readFileSync(backup, "utf8"), original);
  assert.match(readFileSync(contract, "utf8"), /custom_section:\n  keep: 'yes'/);
});

// --- C2: the declared layout and the semantic-model-to-SQL mapping -----------------

await t("Schema Manager: /setup-project writes warehouse_manager, round-trips it, and keeps a client's own pipeline parameters", () => {
  const wm = {
    warehouseManagerEnabled: true, warehouseManagerPlatform: "fabric",
    warehouseManagerBronzeDatabase: "Bronze LH", warehouseManagerBronzeRawSchema: "d365", warehouseManagerViewSchemas: "d365_fo=d365fo, d365_dataverse=d365po",
    warehouseManagerSilverDatabase: "Silver DW", warehouseManagerSilverSchema: "",
    warehouseManagerCreatePipeline: "PL Create Silver Table", warehouseManagerLoadPipeline: "PL Load Silver Table",
    warehouseManagerNeverRun: "PL Load All, PL Nightly", warehouseManagerNotes: "",
    warehouseManagerDevWorkspace: "Contoso Dev", warehouseManagerTestWorkspace: "",
  };
  // Off: no block, and parse says so.
  const without = renderProjectWizardSettings({ ...settings, warehouseManagerEnabled: false });
  assert.doesNotMatch(without, /^warehouse_manager:/m);
  assert.equal(parseProjectWizardSettings(without, "/x").warehouseManagerEnabled, false);
  // On: the block with the default parameters; parse reads every answer back.
  const text = renderProjectWizardSettings({ ...settings, ...wm });
  assert.match(text, /^warehouse_manager:\n  platform: 'fabric'/m);
  assert.equal(projectYamlScalar(text, ["warehouse_manager", "bronze", "view_schemas", "d365_fo"]), "d365fo");
  assert.equal(projectYamlScalar(text, ["warehouse_manager", "pipelines", "create_silver_table", "parameters", "SchemaManagerRunId"]), "{run_id}");
  assert.equal(projectYamlScalar(text, ["warehouse_manager", "pipelines", "load_silver_table", "parameters", "TargetSchema"]), "{silver_schema}");
  assert.deepEqual(projectYamlList(text, ["warehouse_manager", "never_run"]), ["PL Load All", "PL Nightly"]);
  assert.equal(projectYamlScalar(text, ["warehouse_manager", "environments", "dev", "workspace"]), "Contoso Dev");
  const back = parseProjectWizardSettings(text, "/x");
  for (const [key, value] of Object.entries(wm)) assert.equal(back[key], value, key);
  assert.equal(lib.projectSettingsProblems({ ...settings, ...wm }).length, 0);
  // Apply on a contract without the block adds it after everything else, with the defaults.
  const added = applyProjectWizardSettings(without, { ...settings, ...wm });
  assert.equal(projectYamlScalar(added, ["warehouse_manager", "silver", "database"]), "Silver DW");
  assert.equal(projectYamlScalar(added, ["warehouse_manager", "pipelines", "load_silver_table", "parameters", "SourceTable"]), "{table}");
  assert.deepEqual(projectYamlList(added, ["warehouse_manager", "never_run"]), ["PL Load All", "PL Nightly"]);
  assert.ok(added.includes("\ntests:\n"), "the rest of the file is untouched");
  // A client's own parameters and extra keys survive an edit; No leaves the block alone.
  const client = text
    .replace("        SchemaManagerRunId: '{run_id}'", "        RunId: '{run_id}'  # this client's name for it\n        Mode: 'full'")
    .replace("  notes: ''", "  notes: 'one combined pipeline'\n  custom_key: 'kept'");
  const edited = applyProjectWizardSettings(client, { ...settings, ...wm, warehouseManagerSilverDatabase: "Silver DW 2", warehouseManagerViewSchemas: "d365_fo=d365fo", warehouseManagerNotes: "one combined pipeline" });
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "silver", "database"]), "Silver DW 2");
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "pipelines", "create_silver_table", "parameters", "RunId"]), "{run_id}", "the client's parameter stays");
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "pipelines", "create_silver_table", "parameters", "Mode"]), "full");
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "pipelines", "create_silver_table", "parameters", "SchemaManagerRunId"]), "", "no default is re-added beside them");
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "bronze", "view_schemas", "d365_dataverse"]), "d365po", "a source system left out of the answer is kept");
  assert.equal(projectYamlScalar(edited, ["warehouse_manager", "custom_key"]), "kept");
  assert.equal(applyProjectWizardSettings(client, { ...settings, ...wm, warehouseManagerEnabled: false, warehouseManagerSilverDatabase: "ignored" }), client.endsWith("\n") ? client : `${client}\n`, "No keeps the block byte for byte");
  // ADF: the data factory per environment; the checks name bad answers.
  const adf = renderProjectWizardSettings({ ...settings, ...wm, warehouseManagerPlatform: "adf", warehouseManagerDevDataFactory: "adf-contoso-dev", warehouseManagerDevResourceGroup: "rg-data", warehouseManagerDevSubscriptionId: "11111111-1111-1111-1111-111111111111" });
  assert.equal(projectYamlScalar(adf, ["warehouse_manager", "environments", "dev", "data_factory", "name"]), "adf-contoso-dev");
  assert.equal(projectYamlScalar(adf, ["warehouse_manager", "environments", "dev", "workspace"]), "", "no Fabric workspace for ADF");
  assert.equal(parseProjectWizardSettings(adf, "/x").warehouseManagerDevSubscriptionId, "11111111-1111-1111-1111-111111111111");
  const problems = lib.projectSettingsProblems({ ...settings, ...wm, warehouseManagerPlatform: "synapse", warehouseManagerViewSchemas: "D365 FO=d365fo", warehouseManagerSilverSchema: "1silver", warehouseManagerDevSubscriptionId: "not-a-uuid" });
  assert.deepEqual(problems.map((p) => p.field).sort(), ["warehouseManagerDevSubscriptionId", "warehouseManagerPlatform", "warehouseManagerSilverSchema", "warehouseManagerViewSchemas"]);
  assert.equal(lib.projectSettingsProblems({ ...settings, ...wm, warehouseManagerEnabled: false, warehouseManagerPlatform: "synapse" }).length, 0, "off: nothing is checked");
});

await t("C2: a new contract declares fabric.layout and power_bi.table_mapping; parse and apply round-trip", () => {
  const { FABRIC_LAYOUTS, TABLE_MAPPING_RULES, proposedFabricLayout, tableMappingFromContract, projectYamlMapping, projectSettingsProblems, PROJECT_MESSAGES } = lib;
  assert.deepEqual([...FABRIC_LAYOUTS], ["warehouse", "lakehouse", "sql_database", "mixed"]);
  assert.deepEqual([...TABLE_MAPPING_RULES], ["same_name", "prefix"]);
  assert.equal(proposedFabricLayout("Warehouse", ""), "warehouse");
  assert.equal(proposedFabricLayout("", "fabric_lakehouse"), "lakehouse");
  assert.equal(proposedFabricLayout("", "fabric_sql_database"), "sql_database");
  assert.equal(proposedFabricLayout("", "azure_sql"), "");

  const text = renderProjectWizardSettings(settings);
  assert.equal(projectYamlScalar(text, ["fabric", "layout"]), "warehouse");
  assert.match(text, /^  warehouse_names: \['Contoso Warehouse'\]$/m, "the default endpoint item seeds warehouse_names");
  assert.match(text, /^  lakehouse_names: \[\]$/m);
  assert.equal(projectYamlScalar(text, ["power_bi", "table_mapping", "rule"]), "same_name");
  assert.equal(projectYamlScalar(text, ["power_bi", "table_mapping", "default_schema"]), "dbo");
  assert.match(text, /^    overrides: \{\}$/m);
  const parsed = parseProjectWizardSettings(text, "/p");
  assert.equal(parsed.fabricLayout, "warehouse");
  assert.equal(parsed.tableMappingRule, "same_name");
  assert.equal(parsed.tableMappingSchema, "dbo");
  assert.equal(parsed.tableMappingPrefix, "");
  const mapping = tableMappingFromContract(text);
  assert.equal(mapping.declared, true);
  assert.deepEqual(mapping.overrides, {});

  // An older contract without the block: applying the wizard adds it once, and
  // hand-written overrides survive a later edit.
  const older = text.split("\n").filter((line) => !/table_mapping|^    (rule|default_schema|view_prefix|overrides):|^  layout:/.test(line)).join("\n");
  assert.equal(tableMappingFromContract(older).declared, false, "no block, nothing declared");
  const applied = applyProjectWizardSettings(older, { ...parsed, repositories: [], tableMappingRule: "prefix", tableMappingPrefix: "v_", fabricLayout: "mixed" });
  assert.equal(projectYamlScalar(applied, ["fabric", "layout"]), "mixed");
  assert.equal(projectYamlScalar(applied, ["power_bi", "table_mapping", "rule"]), "prefix");
  assert.equal(projectYamlScalar(applied, ["power_bi", "table_mapping", "view_prefix"]), "v_");
  assert.match(applied, /^    overrides: \{\}$/m, "an empty overrides mapping is written as a flow mapping, not a quoted string");
  const withOverrides = applied.replace("    overrides: {}", "    overrides:\n      Sales: 'dbo.vFactSales'\n      'Date Table': 'dim.vDate'");
  assert.deepEqual(projectYamlMapping(withOverrides, ["power_bi", "table_mapping", "overrides"]), { Sales: "dbo.vFactSales", "Date Table": "dim.vDate" });
  const reapplied = applyProjectWizardSettings(withOverrides, { ...parsed, repositories: [], tableMappingRule: "same_name" });
  assert.deepEqual(tableMappingFromContract(reapplied).overrides, { Sales: "dbo.vFactSales", "Date Table": "dim.vDate" }, "overrides are never rewritten");
  assert.equal(projectYamlScalar(reapplied, ["power_bi", "table_mapping", "view_prefix"]), "", "a same_name rule drops the prefix");

  // The wizard's checks, the same words in the terminal and the form.
  const bad = projectSettingsProblems({ ...settings, fabricLayout: "onelake", tableMappingRule: "regex", tableMappingSchema: "1dbo" });
  assert.deepEqual(bad.map((p) => p.field), ["fabricLayout", "tableMappingRule", "tableMappingSchema"]);
  assert.equal(bad[0].message, PROJECT_MESSAGES.fabricLayout);
  assert.deepEqual(projectSettingsProblems({ ...settings, tableMappingRule: "prefix", tableMappingPrefix: "v-" }).map((p) => p.field), ["tableMappingPrefix"]);
  assert.deepEqual(projectSettingsProblems({ ...settings, tableMappingRule: "prefix", tableMappingPrefix: "v_" }), []);
  assert.deepEqual(projectSettingsProblems({ ...settings, fabricEnabled: false, fabricLayout: "onelake" }), [], "the Fabric block is checked only when Fabric is on");
});

await t("C2: the mapping predicts model tables and SQL objects, and names a mismatch instead of 'no dependents'", () => {
  const { expectedModelTables, expectedSqlObject, mappingCheckLines, mappingExpectationLine } = lib;
  const same = { declared: true, rule: "same_name", defaultSchema: "dbo", viewPrefix: "", overrides: { Calendar: "dim.vDate" } };
  assert.deepEqual(expectedModelTables(same, "dbo", "vSales"), ["vSales", "dbo.vSales"]);
  assert.deepEqual(expectedModelTables(same, "fin", "vGL"), ["fin.vGL"], "another schema needs the qualified name");
  assert.deepEqual(expectedModelTables(same, "dim", "vDate"), ["Calendar"], "an override wins over the rule");
  assert.equal(expectedSqlObject(same, "vSales"), "dbo.vSales");
  assert.equal(expectedSqlObject(same, "fin.vGL"), "fin.vGL");
  assert.equal(expectedSqlObject(same, "calendar"), "dim.vDate", "overrides match case-insensitively");

  const prefix = { declared: true, rule: "prefix", defaultSchema: "dbo", viewPrefix: "v_", overrides: {} };
  assert.deepEqual(expectedModelTables(prefix, "dbo", "v_Sales"), ["Sales"]);
  assert.deepEqual(expectedModelTables(prefix, "dbo", "FactSales"), [], "no prefix, no predicted table");
  assert.equal(expectedSqlObject(prefix, "Sales"), "dbo.v_Sales");

  assert.deepEqual(mappingCheckLines({ declared: false }, "dbo.vSales", []), [], "nothing declared, nothing said");
  const [holds] = mappingCheckLines(same, "dbo.vSales", ["vSales"]);
  assert.match(holds, /^Declared mapping holds .*'vSales' loads dbo\.vSales/);
  const [none] = mappingCheckLines(same, "dbo.vSales", []);
  assert.match(none, /^Declared mapping does not match/);
  assert.match(none, /'vSales' or 'dbo\.vSales' would load dbo\.vSales, and none is documented/);
  assert.match(none, /do not read this as "no Power BI dependents"/);
  const [other] = mappingCheckLines(same, "dbo.vSales", ["Sales Facts"]);
  assert.match(other, /^Declared mapping does not match .*loaded by 'Sales Facts', which rule same_name.*does not predict \(expected 'vSales' or 'dbo\.vSales'\)/);
  const [noPrefix] = mappingCheckLines(prefix, "dbo.FactSales", []);
  assert.match(noPrefix, /does not carry the prefix 'v_'/);
  const [withExtra] = mappingCheckLines(same, "dbo.vSales", ["vSales", "Budget"]);
  assert.match(withExtra, /Also loaded by 'Budget', outside the rule/);

  assert.equal(mappingExpectationLine({ declared: false }, "dbo", "vSales"), "");
  assert.match(mappingExpectationLine(same, "dbo", "vSales"), /a semantic-model table named 'vSales' or 'dbo\.vSales' is expected to load dbo\.vSales; .*confirm with data_doc lineage/);
  assert.match(mappingExpectationLine(prefix, "dbo", "FactSales"), /no semantic-model table is expected to load dbo\.FactSales/);
});

await t("an existing file: pick one part, and only that part is asked; fixed choices are pickers; a bad answer is asked again", async () => {
  const { PROJECT_WIZARD_PARTS, PROJECT_WIZARD_EVERYTHING } = await import(pathToFileURL(join(dist, "coop-tools.mjs")).href);
  const root = isolatedRoot("coop-project-parts-");
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".coop"));
  skipIfContaminated(root);
  const contract = join(root, ".coop", "project.yml");
  const original = "profile:\n  organization: 'Cooptimize'\n  client: 'Contoso'\n  default_branch: 'main'\nrepositories:\n  app:\n    description: 'App'\n    role: 'generic'\n    local_path: '.'\n    remote_name: 'origin'\n    default_branch: 'main'\n";
  writeFileSync(contract, original);
  const run = async (part, { inputs = {}, picks = {} } = {}) => {
    const asked = { input: [], confirm: [], select: [], notes: [] };
    const tries = {};
    const ctx = {
      cwd: root, hasUI: true, mode: "tui",
      ui: {
        input: async (label, def) => {
          asked.input.push(label);
          const key = Object.keys(inputs).find((k) => label.startsWith(k));
          if (!key) return def;
          const answers = [].concat(inputs[key]);
          tries[key] = (tries[key] ?? 0) + 1;
          return answers[Math.min(tries[key], answers.length) - 1];
        },
        confirm: async (title) => { asked.confirm.push(title); return title !== "Share with the team" && title !== "Repositories"; },
        select: async (label, options) => {
          asked.select.push([label, options]);
          if (label === "What do you want to change?") return part;
          const key = Object.keys(picks).find((k) => label.startsWith(k));
          return key ? picks[key] : options[0];
        },
        notify: (message) => asked.notes.push(String(message)),
      },
    };
    return { ok: await runProjectWizard({}, ctx), asked };
  };

  // The menu lists the same parts as the window's Project pane, then "everything".
  const first = await run("Project details (client, timezone, branch)", { inputs: { "Client / engagement": "Fabrikam" } });
  assert.equal(first.ok, true);
  assert.deepEqual(first.asked.select[0][1], [...PROJECT_WIZARD_PARTS.map(([, text]) => text), PROJECT_WIZARD_EVERYTHING]);
  assert.equal(first.asked.input.filter((label) => !label.startsWith("What should coop call you?")).length, 4, first.asked.input.join(" | "));
  assert.ok(!first.asked.confirm.some((title) => /Fabric|Power BI|Tabular|Schema Manager|Repository/.test(title)), first.asked.confirm.join(" | "));
  assert.equal(projectYamlScalar(readFileSync(contract, "utf8"), ["profile", "client"]), "Fabrikam");

  // The SQL part: the kind is a pick, and a server host that is not a host is asked again.
  const sql = await run("SQL targets and schema compare", {
    picks: { "Dev SQL target": "Azure SQL" },
    inputs: { "Dev SQL server host": ["not a host", "Contoso-Dev.database.windows.net"], "Dev database name": "ContosoDW" },
  });
  assert.equal(sql.ok, true, sql.asked.notes.join("\n"));
  assert.ok(sql.asked.select.some(([label, options]) => label.startsWith("Dev SQL target") && options.includes("None")), "the kind is a pick with a None row");
  assert.equal(sql.asked.input.filter((label) => label.startsWith("Dev SQL server host")).length, 2, "the bad host was asked again");
  assert.ok(!sql.asked.input.some((label) => label.startsWith("Client / engagement")), "no other part is asked");
  // Targets at a glance: the SQL part says what dev/test/prod are and what a named set is.
  assert.ok(sql.asked.notes.some((m) => m.startsWith("SQL targets: dev, test and prod are this client's main database in each environment")), sql.asked.notes.join("\n"));
  assert.ok(sql.asked.notes.some((m) => m.includes("A named target set is an extra database beside the main one") && m.includes("<env>@<set>") && m.includes("Project pane")), sql.asked.notes.join("\n"));
  assert.ok(!first.asked.notes.some((m) => m.includes("named target set") || m.startsWith("SQL targets:")), "another part does not print the SQL help");
  const text = readFileSync(contract, "utf8");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "kind"]), "azure_sql");
  assert.equal(projectYamlScalar(text, ["sql_targets", "dev", "server"]), "contoso-dev.database.windows.net");
  assert.equal(projectYamlScalar(text, ["profile", "client"]), "Fabrikam", "the other parts stay as the file has them");

  // Three bad answers stop the wizard and change nothing.
  const before = readFileSync(contract, "utf8");
  const bad = await run("SQL targets and schema compare", { inputs: { "Dev SQL server host": "not a host" } });
  assert.equal(bad.ok, false);
  assert.equal(readFileSync(contract, "utf8"), before);

  // Esc at the menu changes nothing.
  assert.equal((await run(undefined)).ok, false);
});

cleanupFixtures();
for (const s of skips) console.log(`  skipped: ${s}`);
console.log(`  ${n} project-wizard tests passed${skips.length ? ` (${skips.length} skipped)` : ""}`);
