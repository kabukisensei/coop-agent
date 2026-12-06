// The project form (master plan D1b2): .coop/project.yml as a form with the
// questions /setup-project asks. It marks the fields the guardrails read,
// shows what saving changes as a YAML diff first, and saves through the same
// writer (the main process rebuilds and checks every answer, keeps the fields
// it does not own and backs up the old file). The fields nothing reads
// (estate.live_discovery, the mcp.* action lists) never reach the form.
import { el, fill, icon, openModal, toast } from "./ui.mjs";
import { diffModel, renderDiff } from "./diff-view.mjs";

export const ROLE_LABELS = Object.freeze({ sql: "SQL / Warehouse", powerbi: "Power BI / Semantic models", mixed: "SQL + Power BI / mixed", generic: "General project" });
const KIND_LABELS = { fabric_warehouse: "Fabric Warehouse", fabric_lakehouse: "Fabric Lakehouse SQL endpoint", azure_sql: "Azure SQL Database", sql_server: "SQL Server" };
const GUARD_TITLE = "The guardrails read this. A change applies from the next session.";

/** The wizard's hint under the Fabric question for this machine's client platform. */
export function platformHint(platform) {
  if (platform === "azure_sql") return "This machine is set up as an Azure SQL client, so No is the usual answer.";
  if (platform === "both") return "This machine is set up as a Fabric and Azure SQL client.";
  if (platform === "fabric") return "This machine is set up as a Fabric client.";
  return "";
}

const FLAT = ["profileName", "organization", "client", "timezone", "defaultBranch", "tenantId", "fabricWorkspaceName", "fabricWorkspaceId", "sqlEndpointItemType", "sqlEndpointItemName", "sqlEndpointItemId", "sqlEndpointPropertiesId", "powerBiWorkspaceName", "powerBiWorkspaceId", "fabricLayout", "tableMappingRule", "tableMappingSchema", "tableMappingPrefix", "sqlTargetKind", "sqlTargetServer", "sqlTargetDatabase", "sqlTargetProdDatabase", "sqlTargetProdServer", "sqlTargetProdWorkspaceId", "sqlTargetProdItemId", "sqlTargetProdEndpointId", "sqlTargetTestDatabase", "sqlTargetTestServer", "sqlTargetTestWorkspaceId", "sqlTargetTestItemId", "sqlTargetTestEndpointId", "schemaCompareExclude", "schemaCompareRebuild", "schemaCompareDestructive", "tabularEditorPath", "bpaRulesPath",
  "warehouseManagerPlatform", "warehouseManagerBronzeDatabase", "warehouseManagerBronzeRawSchema", "warehouseManagerViewSchemas", "warehouseManagerSilverDatabase", "warehouseManagerSilverSchema", "warehouseManagerCreatePipeline", "warehouseManagerLoadPipeline", "warehouseManagerNeverRun", "warehouseManagerNotes",
  "warehouseManagerDevWorkspace", "warehouseManagerDevDataFactory", "warehouseManagerDevResourceGroup", "warehouseManagerDevSubscriptionId", "warehouseManagerTestWorkspace", "warehouseManagerTestDataFactory", "warehouseManagerTestResourceGroup", "warehouseManagerTestSubscriptionId"];
const WM_ENVS = [["Dev", "dev"], ["Test", "test"]];
const WM_PLATFORM_LABELS = { fabric: "Fabric pipelines", adf: "Azure Data Factory" };
const NAMED_ENVS = ["dev", "test", "prod"];
const NAMED_FIELDS = ["database", "server", "workspaceId", "itemId", "endpointId"];
const LAYOUT_LABELS = { warehouse: "Warehouse", lakehouse: "Lakehouse", sql_database: "SQL database", mixed: "Mixed (more than one kind)" };
const RULE_LABELS = { same_name: "Same name: a model table is named like its view", prefix: "Prefix: table <name> loads <schema>.<prefix><name>" };
const REPO_FIELDS = ["name", "description", "role", "localPath", "remoteName", "defaultBranch"];

/** The form's starting values: the contract's settings with the wizard's defaults. */
export function initialValues(data) {
  const s = data.settings;
  const values = Object.fromEntries(FLAT.map((key) => [key, typeof s[key] === "string" ? s[key] : ""]));
  values.profileName = "";
  values.fabricEnabled = Boolean(s.fabricEnabled);
  values.powerBiEnabled = typeof s.powerBiEnabled === "boolean" ? s.powerBiEnabled : Boolean(s.fabricEnabled);
  values.tabularEditorEnabled = Boolean(s.tabularEditorEnabled);
  values.tabularEditorPath = s.tabularEditorPath || "te";
  values.warehouseManagerEnabled = Boolean(s.warehouseManagerEnabled);
  values.warehouseManagerPlatform = s.warehouseManagerPlatform || "fabric";
  values.powerBiWorkspaceName = s.powerBiWorkspaceName || s.fabricWorkspaceName || "";
  values.sqlTargetKind = s.sqlTargetKind || data.proposedKind[s.fabricEnabled ? "fabric" : "noFabric"] || "";
  values.sqlTargetDatabase = s.sqlTargetDatabase || s.sqlEndpointItemName || "";
  values.tableMappingRule = s.tableMappingRule || "same_name";
  values.tableMappingSchema = s.tableMappingSchema || "dbo";
  values.repositories = s.repositories.map((repo) => ({ ...Object.fromEntries(REPO_FIELDS.map((key) => [key, repo[key] || ""])), isNew: Boolean(repo.isNew) }));
  values.namedTargets = (s.namedTargets || []).map((set) => ({
    name: set.name || "", kind: set.kind || "", isNew: false,
    ...Object.fromEntries(NAMED_ENVS.map((env) => [env, Object.fromEntries(NAMED_FIELDS.map((key) => [key, (set[env] && set[env][key]) || ""]))])),
  }));
  return values;
}

/**
 * The three places coop keeps its files (F2), as the Project pane and
 * `coop doctor` name them: [{ label, path, holds }] from the `coop:folders`
 * answer ({ machine, client, repository, standards, standardsTier, backups, drafts }).
 */
export function folderRows(folders) {
  const f = folders || {};
  const tier = f.standardsTier === "machine" ? "this machine" : f.standardsTier === "client" ? "this client" : f.standardsTier || "";
  return [
    { label: "this machine", path: f.machine || "", holds: "the program, the standards, your name and preferences" },
    { label: "this client", path: f.client || "", holds: "sessions, memory, backups, drafts" },
    { label: "the repository", path: f.repository || "", holds: "the team's project file, client skills and prompts" },
    { label: "standards", path: f.standards || "", holds: tier ? `(${tier})` : "" },
    { label: "backups", path: f.backups || "", holds: "(this client)" },
    { label: "drafts", path: f.drafts || "", holds: "(this client)" },
  ];
}

/**
 * One line per part of the form, from its values: what the file would hold,
 * so a closed part still answers "is this set up?".
 */
export const sectionStatus = Object.freeze({
  project: (v) => v.client || v.organization || "not named yet",
  repositories: (v) => (v.repositories.length ? `${v.repositories.length} ${v.repositories.length === 1 ? "repository" : "repositories"}` : "none: discovery mode"),
  fabric: (v) => (v.fabricEnabled ? v.fabricWorkspaceName || "on" : "off"),
  powerBi: (v) => (v.powerBiEnabled ? v.powerBiWorkspaceName || "on" : "off"),
  sqlTargets: (v) => (v.sqlTargetKind ? [KIND_LABELS[v.sqlTargetKind] || v.sqlTargetKind, v.sqlTargetDatabase].filter(Boolean).join(": ") : "none"),
  namedSets: (v) => ((v.namedTargets || []).length ? `${v.namedTargets.length} set${v.namedTargets.length === 1 ? "" : "s"}` : "none"),
  schemaCompare: (v) => (v.schemaCompareExclude || v.schemaCompareRebuild || v.schemaCompareDestructive ? "customised" : "defaults"),
  tabularEditor: (v) => (v.tabularEditorEnabled ? "on" : "off"),
  schemaManager: (v) => (v.warehouseManagerEnabled ? "on" : "off"),
});

/** What the window sends to save: only the fields the form owns. */
export function formInput(values) {
  const input = Object.fromEntries(FLAT.map((key) => [key, String(values[key] || "")]));
  input.fabricEnabled = Boolean(values.fabricEnabled);
  input.powerBiEnabled = Boolean(values.powerBiEnabled);
  input.tabularEditorEnabled = Boolean(values.tabularEditorEnabled);
  input.warehouseManagerEnabled = Boolean(values.warehouseManagerEnabled);
  input.repositories = values.repositories.map((repo) => Object.fromEntries(REPO_FIELDS.map((key) => [key, String(repo[key] || "")])));
  input.namedTargets = (values.namedTargets || []).map((set) => ({
    name: String(set.name || ""), kind: String(set.kind || ""),
    ...Object.fromEntries(NAMED_ENVS.map((env) => [env, Object.fromEntries(NAMED_FIELDS.map((key) => [key, String((set[env] && set[env][key]) || "")]))])),
  }));
  return input;
}

export function mountProject(box, options, { coop, newSession }) {
  const state = { data: null, values: null, dirty: false, kindTouched: false, view: "form", preview: null, team: null, folders: null, open: new Map() };
  const body = el("div", { class: "pane-scroll project-form" });
  box.append(body);

  // F2: the three places coop keeps its files for this folder, folded under the
  // form: reference, not something the form asks.
  function foldersBlock(folders) {
    if (!folders) return null;
    return el("details", { class: "folder-fold" },
      el("summary", { text: "Where coop keeps its files" }),
      el("dl", { class: "folder-rows", "aria-label": "Where coop keeps its files" },
        ...folderRows(folders).flatMap((row) => [
          el("dt", { text: row.label }),
          el("dd", {}, el("code", { text: row.path }), el("span", { class: "hint", text: ` ${row.holds}` })),
        ])));
  }

  // --- Fields -------------------------------------------------------------

  const guard = () => el("span", { class: "chip guard", title: GUARD_TITLE }, icon("shield"), el("span", { text: "guardrails" }));

  function row({ field, label, hint, control, guarded, extra }) {
    // The label names its field for a screen reader, and a click on it lands there.
    const input = control instanceof Element ? (control.matches("input, select, textarea") ? control : control.querySelector("input, select, textarea")) : null;
    const id = input ? (input.id || `project-field-${String(field).replace(/[^A-Za-z0-9_-]/g, "-")}`) : "";
    if (input) input.id = id;
    return el("div", { class: "form-row", dataset: { field } },
      el("label", { class: "form-label", for: id || undefined }, el("span", { text: label }), guarded ? guard() : null),
      el("div", { class: "form-control" }, control, extra || null),
      hint ? el("div", { class: "hint", text: hint }) : null,
      el("div", { class: "form-problem", role: "alert", hidden: true }));
  }

  function changed() {
    state.dirty = true;
    clearProblems();
    refreshStatus();
  }

  function text(target, key, attrs = {}) {
    return el("input", { class: "field", type: "text", value: target[key] || "", spellcheck: "false", ...attrs, oninput: (event) => { target[key] = event.target.value; changed(); } });
  }

  function select(target, key, choices, onChange) {
    return el("select", { class: "field", onchange: (event) => { target[key] = event.target.value; changed(); if (onChange) onChange(event.target.value); } },
      choices.map(([value, label]) => el("option", { value, text: label, selected: value === (target[key] || "") })));
  }

  function toggle(key, label, onChange) {
    return el("label", { class: "form-toggle" },
      el("input", { type: "checkbox", class: "switch", checked: Boolean(state.values[key]), onchange: (event) => { state.values[key] = event.target.checked; changed(); onChange(event.target.checked); } }),
      el("span", { text: label }));
  }

  // Each part of the file is a fold with one line saying what it holds now, so
  // the form reads as a short list and only the part being changed is open.
  // `status` is a function of the form's values; the line follows every edit.
  const statusLines = [];
  function section(title, status, ...children) {
    const line = el("span", { class: "section-status" });
    if (!state.open.has(title)) state.open.set(title, title === "Project" || title === "You" || !state.data.exists);
    const fold = el("details", { class: "form-section", open: state.open.get(title), dataset: { section: title } },
      el("summary", { class: "section-head" }, el("h3", { text: title }), line, icon("chevron")),
      el("div", { class: "section-body" }, ...children));
    fold.addEventListener("toggle", () => state.open.set(title, fold.open));
    statusLines.push(() => { line.textContent = status ? String(status(state.values) || "") : ""; });
    return fold;
  }
  function refreshStatus() {
    for (const draw of statusLines) draw();
  }

  function list(items) {
    return items.length ? items.map((item) => el("code", { text: item })) : [el("span", { class: "hint", text: "none" })];
  }

  function commitRows(lists, sqlSource) {
    if (!lists) return null;
    return el("div", { class: "commit-lists" },
      el("div", { class: "form-label" }, el("span", { text: "Commit lists" }), guard()),
      el("div", {}, el("span", { class: "commit-kind", text: "Allowed to commit: " }), ...list(lists.allowed)),
      el("div", {}, el("span", { class: "commit-kind", text: "Never commit: " }), ...list(lists.never)),
      sqlSource ? el("div", { class: "sql-source-readiness" }, el("span", { class: "commit-kind", text: "SQL source control: " }), el("span", { text: sqlSource.note })) : null);
  }

  function repoCard(repo, index) {
    const at = (key) => `repositories.${index}.${key}`;
    const path = text(repo, "localPath");
    const browse = el("button", { type: "button", class: "btn", text: "Browse...", onclick: async () => {
      const result = await coop.pickFolder("project", repo.localPath);
      if (result.success) { repo.localPath = result.data; path.value = result.data; changed(); }
      else if (!result.cancelled) toast(result.error || "Could not choose a folder.", "warning");
    } });
    const lists = !repo.isNew ? state.data.commitLists.repositories[repo.name] : null;
    return el("div", { class: "repo-card" },
      el("div", { class: "repo-head" },
        repo.isNew ? null : el("strong", { text: repo.name }),
        repo.isNew ? el("span", { class: "chip", text: "new" }) : null,
        repo.isNew ? el("button", { type: "button", class: "btn link", text: "Remove", onclick: () => { state.values.repositories.splice(index, 1); changed(); renderForm(); } }) : null),
      repo.isNew ? row({ field: at("name"), label: "Repository short name", control: text(repo, "name") }) : null,
      row({ field: at("description"), label: "Description", control: text(repo, "description") }),
      row({ field: at("role"), label: "What kind of repository is this?", control: select(repo, "role", Object.entries(ROLE_LABELS)) }),
      row({ field: at("localPath"), label: "Local folder", hint: "Relative to the project folder, or a full path.", control: path, extra: browse, guarded: true }),
      row({ field: at("remoteName"), label: "Git remote name", control: text(repo, "remoteName") }),
      row({ field: at("defaultBranch"), label: "Default branch", control: text(repo, "defaultBranch") }),
      commitRows(lists, !repo.isNew ? (state.data.sqlSource || {})[repo.name] : null));
  }

  function renderForm() {
    state.view = "form";
    const { data, values } = state;
    const fabricBox = el("div", { class: "form-group", hidden: !values.fabricEnabled });
    const powerBiBox = el("div", { class: "form-group", hidden: !values.powerBiEnabled });
    const serverRow = row({ field: "sqlTargetServer", label: "Dev SQL server host", hint: "For example contoso-dev.database.windows.net. A host name only.", control: text(values, "sqlTargetServer"), guarded: true });
    const dbRow = row({ field: "sqlTargetDatabase", label: "Dev database name", control: text(values, "sqlTargetDatabase"), guarded: true });
    const kindChoices = [["", "None (no SQL target)"], ...data.kinds.map((kind) => [kind, KIND_LABELS[kind] || kind])];
    const kindSelect = select(values, "sqlTargetKind", kindChoices, () => { state.kindTouched = true; showTarget(); });
    // The test and prod entries (A1, deployment call 2026-10-23): schema compare's
    // default target is prod, so the file should name it instead of a hand edit.
    const envRows = [["Prod", "sqlTargetProd"], ["Test", "sqlTargetTest"]].map(([label, prefix]) => ({
      prefix,
      db: row({ field: `${prefix}Database`, label: `${label} database name`, hint: `Blank = no ${label.toLowerCase()} entry yet. The same kind as dev.`, control: text(values, `${prefix}Database`), guarded: prefix === "sqlTargetProd" }),
      server: row({ field: `${prefix}Server`, label: `${label} SQL server host`, control: text(values, `${prefix}Server`), guarded: prefix === "sqlTargetProd" }),
      ws: row({ field: `${prefix}WorkspaceId`, label: `${label} Fabric workspace ID`, control: text(values, `${prefix}WorkspaceId`), guarded: prefix === "sqlTargetProd" }),
      item: row({ field: `${prefix}ItemId`, label: `${label} Warehouse or Lakehouse item ID`, control: text(values, `${prefix}ItemId`), guarded: prefix === "sqlTargetProd" }),
      endpoint: row({ field: `${prefix}EndpointId`, label: `${label} Lakehouse sqlEndpointProperties.id`, control: text(values, `${prefix}EndpointId`), guarded: prefix === "sqlTargetProd" }),
    }));
    // Named target sets (a second engine beside the main one, for example a
    // Lakehouse SQL endpoint beside the Warehouse): a side is then <env>@<set>.
    const sets = values.namedTargets;
    // The two kinds of entry in plain words, from the same text the terminal wizard prints.
    const targetsHelp = data.targetsHelp || {};
    const setKindChoices = data.kinds.map((kind) => [kind, KIND_LABELS[kind] || kind]);
    const setCard = (set, index) => {
      const at = (key) => `namedTargets.${index}.${key}`;
      const envRowsOf = NAMED_ENVS.map((env) => {
        const label = env === "dev" ? "Dev" : env === "test" ? "Test" : "Prod";
        const guarded = env === "prod";
        return {
          db: row({ field: at(`${env}.database`), label: `${label} database name`, hint: `Blank = no ${env} entry.`, control: text(set[env], "database"), guarded }),
          server: row({ field: at(`${env}.server`), label: `${label} SQL server host`, control: text(set[env], "server"), guarded }),
          ws: row({ field: at(`${env}.workspaceId`), label: `${label} Fabric workspace ID`, control: text(set[env], "workspaceId"), guarded }),
          item: row({ field: at(`${env}.itemId`), label: `${label} Warehouse or Lakehouse item ID`, control: text(set[env], "itemId"), guarded }),
          endpoint: row({ field: at(`${env}.endpointId`), label: `${label} Lakehouse sqlEndpointProperties.id`, control: text(set[env], "endpointId"), guarded }),
        };
      });
      const showSet = () => {
        const discovered = Boolean(set.kind) && data.discoveredKinds.includes(set.kind);
        for (const r of envRowsOf) {
          r.db.hidden = !set.kind;
          r.server.hidden = !set.kind || discovered;
          r.ws.hidden = !discovered;
          r.item.hidden = !discovered;
          r.endpoint.hidden = set.kind !== "fabric_lakehouse";
        }
      };
      const card = el("div", { class: "repo-card" },
        el("div", { class: "repo-head" },
          set.isNew ? null : el("strong", { text: set.name }),
          set.isNew ? el("span", { class: "chip", text: "new" }) : null,
          set.isNew ? el("button", { type: "button", class: "btn link", text: "Remove", onclick: () => { sets.splice(index, 1); changed(); renderForm(); } }) : null),
        set.isNew ? row({ field: at("name"), label: "Set name", hint: "Lowercase letters, digits, _ or -, for example lakehouse. A compare side is then dev@lakehouse.", control: text(set, "name") }) : null,
        row({ field: at("kind"), label: "Kind", control: select(set, "kind", [["", "Choose a kind"], ...setKindChoices], showSet) }),
        ...envRowsOf.flatMap((r) => [r.db, r.server, r.ws, r.item, r.endpoint]));
      showSet();
      return card;
    };
    const showTarget = () => {
      const kind = values.sqlTargetKind;
      const discovered = Boolean(kind) && data.discoveredKinds.includes(kind);
      serverRow.hidden = !kind || discovered;
      dbRow.hidden = !kind;
      for (const r of envRows) {
        r.db.hidden = !kind;
        r.server.hidden = !kind || discovered;
        r.ws.hidden = !discovered;
        r.item.hidden = !discovered;
        r.endpoint.hidden = kind !== "fabric_lakehouse";
      }
    };
    const teBox = el("div", { class: "form-group", hidden: !values.tabularEditorEnabled });
    const prefixRow = row({ field: "tableMappingPrefix", label: "View prefix", hint: "What the model table names drop, for example v_.", control: text(values, "tableMappingPrefix") });
    const showPrefix = () => { prefixRow.hidden = values.tableMappingRule !== "prefix"; };
    const overridesRows = (overrides) => {
      const entries = Object.entries(overrides || {});
      return el("div", { class: "commit-lists" },
        el("div", { class: "form-label" }, el("span", { text: "Mapping overrides" })),
        el("div", { class: "hint", text: entries.length ? "Model table to SQL object, edited in the file itself (power_bi.table_mapping.overrides); they win over the rule." : "None. Add model table to SQL object pairs under power_bi.table_mapping.overrides in the file when a table breaks the rule." }),
        ...entries.map(([table, object]) => el("div", {}, el("code", { text: table }), el("span", { text: " loads " }), el("code", { text: object }))));
    };
    fabricBox.append(
      row({ field: "tenantId", label: "Azure tenant ID", hint: "Optional.", control: text(values, "tenantId"), guarded: true }),
      row({ field: "fabricWorkspaceName", label: "Default Fabric workspace name", hint: "Optional.", control: text(values, "fabricWorkspaceName") }),
      row({ field: "fabricWorkspaceId", label: "Default Fabric workspace ID", hint: "Optional; a lowercase UUID.", control: text(values, "fabricWorkspaceId") }),
      row({ field: "sqlEndpointItemType", label: "Default SQL endpoint item type", control: select(values, "sqlEndpointItemType", [["", "None"], ...data.endpointTypes.map((type) => [type, type])]) }),
      row({ field: "sqlEndpointItemName", label: "Default SQL endpoint item name", hint: "Optional.", control: text(values, "sqlEndpointItemName") }),
      row({ field: "sqlEndpointItemId", label: "Default SQL endpoint item ID", hint: "Optional; a lowercase UUID.", control: text(values, "sqlEndpointItemId") }),
      row({ field: "sqlEndpointPropertiesId", label: "Lakehouse sqlEndpointProperties.id", hint: "A lowercase UUID; required for a Lakehouse.", control: text(values, "sqlEndpointPropertiesId") }),
      row({ field: "fabricLayout", label: "Fabric layout", hint: "Which Fabric items hold this client's SQL. coop assumes nothing beyond what is declared here.", control: select(values, "fabricLayout", [["", "Not declared"], ...(data.layouts || []).map((layout) => [layout, LAYOUT_LABELS[layout] || layout])]) }));
    powerBiBox.append(
      row({ field: "powerBiWorkspaceName", label: "Default Power BI workspace name", hint: "Optional. A Pro or PPU workspace works; no Fabric capacity is needed.", control: text(values, "powerBiWorkspaceName") }),
      row({ field: "powerBiWorkspaceId", label: "Default Power BI workspace ID", hint: "Optional; the GUID in the workspace URL.", control: text(values, "powerBiWorkspaceId") }),
      row({ field: "tableMappingRule", label: "Model table to SQL object rule", hint: "How a semantic-model table maps to the view or table it loads. Lineage checks it and reports a mismatch instead of \"no dependents\".", control: select(values, "tableMappingRule", (data.mappingRules || []).map((rule) => [rule, RULE_LABELS[rule] || rule]), showPrefix) }),
      row({ field: "tableMappingSchema", label: "Default schema", hint: "For a model table named without a schema.", control: text(values, "tableMappingSchema") }),
      prefixRow,
      overridesRows(data.mappingOverrides));
    teBox.append(
      row({ field: "tabularEditorPath", label: "Tabular Editor CLI command or path", control: text(values, "tabularEditorPath") }),
      row({ field: "bpaRulesPath", label: "BPA rules file path", hint: "Optional.", control: text(values, "bpaRulesPath") }));
    // The Schema Manager block (warehouse_manager): the same questions as /setup-project.
    const wmBox = el("div", { class: "form-group", hidden: !values.warehouseManagerEnabled });
    const wmEnvRows = WM_ENVS.map(([label, env]) => {
      const p = `warehouseManager${label}`;
      return {
        workspace: row({ field: `${p}Workspace`, label: `${label} Fabric workspace`, hint: "Where the pipelines run; a name or id. Blank = none.", control: text(values, `${p}Workspace`) }),
        factory: row({ field: `${p}DataFactory`, label: `${label} Azure Data Factory name`, hint: "Blank = none.", control: text(values, `${p}DataFactory`) }),
        group: row({ field: `${p}ResourceGroup`, label: `${label} Data Factory resource group`, control: text(values, `${p}ResourceGroup`) }),
        subscription: row({ field: `${p}SubscriptionId`, label: `${label} Data Factory subscription id`, hint: "A lowercase UUID.", control: text(values, `${p}SubscriptionId`) }),
        env,
      };
    });
    const showWmPlatform = () => {
      const adf = values.warehouseManagerPlatform === "adf";
      for (const r of wmEnvRows) { r.workspace.hidden = adf; r.factory.hidden = !adf; r.group.hidden = !adf; r.subscription.hidden = !adf; }
    };
    wmBox.append(
      row({ field: "warehouseManagerPlatform", label: "Platform", hint: "Where the single-table pipelines run.", control: select(values, "warehouseManagerPlatform", (data.warehouseManagerPlatforms || ["fabric", "adf"]).map((v) => [v, WM_PLATFORM_LABELS[v] || v]), showWmPlatform) }),
      row({ field: "warehouseManagerBronzeDatabase", label: "Bronze database", hint: "The Lakehouse or database with the generated Bronze views. Blank = unknown.", control: text(values, "warehouseManagerBronzeDatabase") }),
      row({ field: "warehouseManagerBronzeRawSchema", label: "Bronze raw schema", hint: "Where the raw source tables land. Blank = unknown.", control: text(values, "warehouseManagerBronzeRawSchema") }),
      row({ field: "warehouseManagerViewSchemas", label: "Bronze view schema per source system", hint: "source=schema, comma-separated; for example d365_fo=d365fo, d365_dataverse=d365po.", control: text(values, "warehouseManagerViewSchemas") }),
      row({ field: "warehouseManagerSilverDatabase", label: "Silver database", hint: "The Warehouse or database with Silver. Blank = unknown.", control: text(values, "warehouseManagerSilverDatabase") }),
      row({ field: "warehouseManagerSilverSchema", label: "Silver schema", hint: "Blank = the same schema name as the Bronze view.", control: text(values, "warehouseManagerSilverSchema") }),
      row({ field: "warehouseManagerCreatePipeline", label: "Pipeline that regenerates one Silver table", hint: "Its name. Parameters are edited in the file itself (the defaults are written once).", control: text(values, "warehouseManagerCreatePipeline") }),
      row({ field: "warehouseManagerLoadPipeline", label: "Pipeline that fully reloads one Silver table", hint: "Its name.", control: text(values, "warehouseManagerLoadPipeline") }),
      row({ field: "warehouseManagerNeverRun", label: "Parent pipelines never run", hint: "Comma-separated; the ones that process every table. Blank = none.", control: text(values, "warehouseManagerNeverRun") }),
      row({ field: "warehouseManagerNotes", label: "How this client's Schema Manager differs", hint: "In your own words; blank = the default flow (commented column lines, regenerate, reload).", control: text(values, "warehouseManagerNotes") }),
      ...wmEnvRows.flatMap((r) => [r.workspace, r.factory, r.group, r.subscription]));
    const hint = platformHint(data.platform);
    const repos = values.repositories;
    statusLines.length = 0;
    fill(body,
      el("div", { class: "pane-summary" },
        el("span", { text: data.exists ? "Editing " : "No contract yet: saving creates " }),
        el("code", { text: data.path })),
      data.exists ? null : el("p", { class: "hint", text: data.locationNote || "" }),
      el("div", { class: "team-slot" }, teamLine()),
      el("p", { class: "hint", text: "Open the part you want to change. Review shows the change before anything is written." }),
      data.profileMissing ? section("You", null,
        row({ field: "profileName", label: "What should coop call you?", hint: "Your local profile, not the project. Leave blank to skip.", control: text(values, "profileName") })) : null,
      section("Project", sectionStatus.project,
        row({ field: "organization", label: "Organization", control: text(values, "organization") }),
        row({ field: "client", label: "Client / engagement", control: text(values, "client"), guarded: true }),
        row({ field: "timezone", label: "Timezone", control: text(values, "timezone") }),
        row({ field: "defaultBranch", label: "Project default branch", control: text(values, "defaultBranch") }),
        data.commitLists.top.length ? el("div", { class: "commit-lists" },
          el("div", { class: "form-label" }, el("span", { text: "Allowed to commit (all repositories)" }), guard()),
          el("div", {}, ...list(data.commitLists.top))) : null),
      section("Repositories", sectionStatus.repositories,
        el("p", { class: "hint", text: repos.length ? "Repositories already in the file stay; their commit lists are edited in the file itself." : "No local source yet: coop starts in discovery mode. Add a repository when you have one." }),
        ...repos.map((repo, index) => repoCard(repo, index)),
        el("button", { type: "button", class: "btn", onclick: () => {
          repos.push({ name: `repo${repos.length + 1}`, description: "Project source and docs", role: "generic", localPath: ".", remoteName: "origin", defaultBranch: values.defaultBranch || "main", isNew: true });
          changed();
          renderForm();
        } }, icon("plus"), el("span", { text: "Add a repository" }))),
      section("Microsoft Fabric", sectionStatus.fabric,
        toggle("fabricEnabled", "This project uses Microsoft Fabric (a Warehouse, Lakehouse or SQL database)", (on) => {
          fabricBox.hidden = !on;
          if (!state.kindTouched && !data.settings.sqlTargetKind) {
            values.sqlTargetKind = data.proposedKind[on ? "fabric" : "noFabric"] || "";
            kindSelect.value = values.sqlTargetKind;
            showTarget();
          }
        }),
        hint ? el("p", { class: "hint", text: hint }) : null,
        fabricBox),
      section("Power BI", sectionStatus.powerBi,
        toggle("powerBiEnabled", "This project uses Power BI semantic models or reports", (on) => { powerBiBox.hidden = !on; }),
        powerBiBox),
      section("SQL targets", sectionStatus.sqlTargets,
        targetsHelp.environments ? el("p", { class: "hint", text: targetsHelp.environments }) : null,
        row({ field: "sqlTargetKind", label: "Kind", hint: `Where coop runs read-only SQL by default (dev, never prod).${data.settings.sqlTargetKind ? "" : " The kind shown is proposed for this machine, as /setup-project proposes it; choose None to leave it out."}`, control: kindSelect, guarded: true }),
        serverRow, dbRow,
        ...envRows.flatMap((r) => [r.db, r.server, r.ws, r.item, r.endpoint])),
      section("Named target sets", sectionStatus.namedSets,
        targetsHelp.named ? el("p", { class: "hint", text: targetsHelp.named }) : null,
        el("p", { class: "hint", text: sets.length ? "Sets already in the file stay; an environment left blank keeps what the file has." : "A second engine beside the main one, for example a Lakehouse SQL endpoint beside the Warehouse. Needs the dev SQL target above." }),
        ...sets.map((set, index) => setCard(set, index)),
        sets.length < (data.maxNamedSets || 20) ? el("button", { type: "button", class: "btn", onclick: () => {
          sets.push({ name: "", kind: "", isNew: true, ...Object.fromEntries(NAMED_ENVS.map((env) => [env, Object.fromEntries(NAMED_FIELDS.map((key) => [key, ""]))])) });
          changed();
          renderForm();
        } }, icon("plus"), el("span", { text: "Add a target set" })) : null),
      section("Schema compare", sectionStatus.schemaCompare,
        row({ field: "schemaCompareExclude", label: "Schemas never compared", hint: "Comma-separated. Shared by everyone on the team, so two people get the same differences.", control: text(values, "schemaCompareExclude") }),
        row({ field: "schemaCompareRebuild", label: "Schemas whose changed tables are dropped and recreated", hint: "Comma-separated; full-load dim and fact schemas. Blank = tables are altered.", control: text(values, "schemaCompareRebuild") }),
        row({ field: "schemaCompareDestructive", label: "Destructive statements in the promotion script", hint: "Runnable writes DROPs as statements; commented writes them commented out, for a person to uncomment.", control: select(values, "schemaCompareDestructive", [["", "Runnable (default)"], ...(data.destructiveChoices || ["runnable", "commented"]).map((v) => [v, v === "commented" ? "Commented out" : "Runnable"])]) })),
      section("Tabular Editor", sectionStatus.tabularEditor,
        toggle("tabularEditorEnabled", "Use the Tabular Editor CLI for semantic-model BPA reviews", (on) => { teBox.hidden = !on; }),
        teBox),
      section("Schema Manager", sectionStatus.schemaManager,
        data.warehouseManagerHelp ? el("p", { class: "hint", text: data.warehouseManagerHelp }) : null,
        toggle("warehouseManagerEnabled", "This client adds source columns to Silver through a Schema Manager (the add-silver-columns skill reads this)", (on) => { wmBox.hidden = !on; }),
        el("p", { class: "hint", text: data.settings.warehouseManagerEnabled ? "The file has a warehouse_manager block: switched off, it stays as it is." : "Blanks are fine: coop discovers what it can read-only and asks before any write." }),
        wmBox),
      foldersBlock(state.folders),
      el("div", { class: "form-problems", role: "alert", hidden: true }),
      // The form is long: its buttons stay in view at the bottom of the pane.
      el("div", { class: "form-actions form-footer" },
        el("button", { type: "button", class: "btn primary", text: "Review changes", title: "Check the answers and show what saving would change", onclick: review }),
        el("button", { type: "button", class: "btn", text: "Discard edits", title: "Go back to what the file says now", onclick: () => reload(true) })));
    showTarget();
    showPrefix();
    showWmPlatform();
    refreshStatus();
  }

  // --- Problems -------------------------------------------------------------

  function clearProblems() {
    for (const node of body.querySelectorAll(".form-row.bad")) node.classList.remove("bad");
    for (const node of body.querySelectorAll(".form-problem")) { node.hidden = true; node.textContent = ""; }
    const all = body.querySelector(".form-problems");
    if (all) all.hidden = true;
  }

  function showProblems(problems) {
    clearProblems();
    let first = null;
    const loose = [];
    for (const problem of problems) {
      const rowNode = [...body.querySelectorAll(".form-row")].find((node) => node.dataset.field === problem.field);
      if (rowNode && !rowNode.closest("[hidden]")) {
        // A fix inside a closed part opens it.
        const fold = rowNode.closest("details.form-section");
        if (fold) fold.open = true;
        rowNode.classList.add("bad");
        const note = rowNode.querySelector(".form-problem");
        note.textContent = note.textContent ? `${note.textContent} ${problem.message}` : problem.message;
        note.hidden = false;
        if (!first) first = rowNode;
      } else loose.push(problem.message);
    }
    const all = body.querySelector(".form-problems");
    if (all) {
      fill(all, el("strong", { text: problems.length === 1 ? "One answer needs a fix before saving." : `${problems.length} answers need a fix before saving.` }), ...loose.map((message) => el("div", { text: message })));
      all.hidden = false;
    }
    (first || all).scrollIntoView({ block: "center" });
  }

  // --- Review and save --------------------------------------------------------

  async function review() {
    const result = await coop.projectPreview(formInput(state.values));
    if (!result.success) { toast(result.error || "Could not check the answers.", "error"); return; }
    if (result.data.problems.length) { showProblems(result.data.problems); return; }
    state.preview = result.data;
    renderReview();
  }

  function renderReview() {
    state.view = "review";
    const p = state.preview;
    const back = el("button", { type: "button", class: "btn", text: "Back to the form", onclick: renderForm });
    if (!p.changed) {
      fill(body, el("div", { class: "pane-summary", text: "Nothing to save: the file already says this." }), el("div", { class: "form-actions" }, back));
      return;
    }
    const save = el("button", { type: "button", class: "btn primary", text: p.exists ? "Save" : "Create .coop/project.yml", onclick: () => doSave(save) });
    fill(body, 
      el("div", { class: "pane-summary" }, el("span", { text: p.exists ? "Saving changes " : "Saving creates " }), el("code", { text: p.path })),
      el("p", { class: "hint", text: `Mode: ${p.mode}. The fields the form does not own stay as they are${p.exists ? ", and the old file is backed up" : ""}.` }),
      el("div", { class: "change-diff" }, renderDiff(diffModel(p.diff), { mode: "unified" }).node),
      el("div", { class: "form-actions" }, save, back));
  }

  async function doSave(button) {
    button.disabled = true;
    const result = await coop.projectSave(formInput(state.values), state.preview.token);
    button.disabled = false;
    if (!result.success) { toast(result.error || "Could not save.", "error", { timeout: 0 }); return; }
    if (result.data.problems && result.data.problems.length) { renderForm(); showProblems(result.data.problems); return; }
    renderSaved(result.data);
  }

  function renderSaved(saved) {
    state.view = "saved";
    state.dirty = false;
    fill(body, 
      el("div", { class: "pane-summary ok" }, icon("check"), el("span", { text: saved.created ? "Created " : "Saved " }), el("code", { text: saved.path })),
      saved.backup ? el("p", { class: "hint" }, el("span", { text: "Backup: " }), el("code", { text: saved.backup })) : null,
      saved.home && (saved.home.created || saved.home.initialized) ? el("p", { class: "hint", text: `Created the client home repository ${saved.home.root}${saved.home.initialized ? " (git init)" : ""}. Add its remote when the team should clone it.` }) : null,
      saved.next ? el("p", { class: "hint", text: saved.next }) : null,
      saved.profileSaved ? el("p", { class: "hint", text: `Saved your profile name (${saved.profileSaved}). coop uses it from the next session.` }) : null,
      el("p", { text: "The guardrails read the contract when a session starts. Start a new session before governed work so they use this one." }),
      saved.team ? el("p", { class: "hint", text: teamText(saved.team) }) : null,
      el("div", { class: "form-actions" },
        saved.team && saved.team.state !== "shared" ? el("button", { type: "button", class: "btn primary", text: "Share with the team", onclick: (event) => doShare(event.currentTarget) }) : null,
        el("button", { type: "button", class: saved.team && saved.team.state !== "shared" ? "btn" : "btn primary", text: "Start a new session", onclick: () => newSession() }),
        el("button", { type: "button", class: "btn", text: "Back to the form", onclick: () => reload(false) })));
  }

  // --- The team's copy (C1) ---------------------------------------------------------
  // One line and at most one button: nothing is applied silently, and sharing is
  // the one-file commit and push the main process runs after the click.

  function teamText(team) {
    switch (team && team.state) {
      case "shared": return `Shared with the team (same as origin/${team.defaultBranch}).`;
      case "not-shared": return team.defaultBranch && team.originExists ? `Not shared yet: your copy differs from the team's on origin/${team.defaultBranch}.` : "Not shared yet: your copy differs from the team's.";
      case "team-newer": return `The team's copy on origin/${team.defaultBranch} is newer than your unmodified file.`;
      case "team-has-it": return `The team already has a project file on origin/${team.defaultBranch}; this checkout does not.`;
      case "none": return "Not shared yet: neither this checkout nor origin has a project file.";
      default: return "";
    }
  }

  function teamLine() {
    const team = state.team;
    if (!team) return null;
    const text = teamText(team);
    if (!text) return null;
    const button = team.state === "team-has-it" || team.state === "team-newer"
      ? el("button", { type: "button", class: "btn", text: team.state === "team-newer" ? "Get the team's version" : "Get the team's project file", onclick: (event) => doGet(event.currentTarget) })
      : team.state === "not-shared" && state.data.exists
        ? el("button", { type: "button", class: "btn", text: "Share with the team", onclick: (event) => doShare(event.currentTarget) })
        : null;
    return el("div", { class: "pane-summary team-line" }, el("span", { class: "hint", text }), button);
  }

  async function doGet(button) {
    if (state.dirty) { toast("Save or discard your edits first.", "error"); return; }
    button.disabled = true;
    const result = await coop.projectGet();
    button.disabled = false;
    if (!result.success || !result.data.ok) { toast((result.data && result.data.reason) || result.error || "Could not get the team's project file.", "error", { timeout: 0 }); return; }
    toast(result.data.method === "pull" ? "Got the team's project file (fast-forward pull)." : `Got the team's project file (only .coop/project.yml changed). Backup (this client): ${result.data.backup || "kept"}`, "success");
    reload(false);
  }

  async function doShare(button, force = false) {
    button.disabled = true;
    const result = await coop.projectShare(force);
    button.disabled = false;
    if (!result.success) { toast(result.error || "Could not share.", "error", { timeout: 0 }); return; }
    const r = result.data;
    if (r.ok) {
      toast(r.state === "already-shared" ? "Your project file already matches the team's." : `Shared with the team (commit ${r.commit} pushed to ${r.branch}).${r.ignored ? " .gitignore covers .coop, so coop added only project.yml; the rest of .coop stays unshared." : ""}`, "success");
      reload(false);
      return;
    }
    if (r.state === "other-branch") {
      openModal({
        title: "Share from this branch?",
        body: el("p", { class: "dialog-message", text: `${r.reason}. Push .coop/project.yml to ${r.branch} anyway?` }),
        buttons: [{ label: "Stop" }, { label: `Push to ${r.branch}`, kind: "danger", onClick: () => doShare(button, true) }],
      });
      return;
    }
    toast(r.reason || "Could not share the project file.", "error", { timeout: 0 });
  }

  // --- Loading ------------------------------------------------------------------

  async function reload(confirmDiscard) {
    if (confirmDiscard && state.dirty) {
      const ok = await new Promise((resolve) => openModal({
        title: "Discard your edits?",
        body: el("p", { class: "dialog-message", text: "The form goes back to what .coop/project.yml says now." }),
        onCancel: () => resolve(false),
        buttons: [{ label: "Keep editing", onClick: () => resolve(false) }, { label: "Discard", kind: "danger", onClick: () => resolve(true) }],
      }));
      if (!ok) return;
    }
    fill(body, el("div", { class: "working" }, el("span", { class: "spinner" }), el("span", { text: "Reading .coop/project.yml" })));
    const result = await coop.projectLoad();
    if (!result.success) { fill(body, el("p", { class: "pane-empty", text: result.error || "Could not read the project contract." })); return; }
    // F2: the three places (machine, client, repository) sit above the form.
    try { const folders = await coop.folders(); state.folders = folders && folders.success ? folders.data : null; } catch { state.folders = null; }
    state.data = result.data;
    state.values = initialValues(result.data);
    state.dirty = false;
    state.kindTouched = false;
    state.team = null;
    renderForm();
    // The comparison with the team's copy may fetch: it lands after the form.
    try {
      const team = await coop.projectTeam();
      if (team.success && team.data && state.data === result.data) {
        state.team = team.data;
        // Only the team line changes: redrawing the form would drop the focus mid-typing.
        const slot = body.querySelector(".team-slot");
        if (state.view === "form") { if (slot) fill(slot, teamLine()); else renderForm(); }
      }
    } catch { /* no team line */ }
  }

  reload(false);
  return {
    show: () => {},
    refresh: () => reload(true),
  };
}
