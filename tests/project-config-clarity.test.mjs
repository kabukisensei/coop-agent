// The project file made clear (2026-12-05 call): what sql_targets.dev/test/prod
// and a sql_targets.named set are, said the same way in the example file, the
// README, the wizard-written file, the Project pane and doctor, with worked
// examples the real readers accept.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "coop-config-clarity-"));
// A home of this test's own, whoever runs the file: the wizard's backup of an
// edited project file goes under the home folder, never the caller's real one.
mkdirSync(join(tmp, "home"), { recursive: true });
process.env.HOME = join(tmp, "home");
process.env.USERPROFILE = join(tmp, "home");
for (const name of ["COOP_DIR", "COOP_AGENT_DIR", "PI_CODING_AGENT_DIR", "COOP_PROJECT_YML"]) delete process.env[name];
const lib = await import("../lib/project-contract.mjs");
const { loadProject } = await import("../desktop/lib/project-form.mjs");
const dist = process.env.COOP_TEST_DIST;
assert.ok(dist, "COOP_TEST_DIST names the folder with the bundled coop-tools.mjs (tests/run.sh sets it)");
const { runProjectWizard } = await import(pathToFileURL(`${dist}/coop-tools.mjs`).href);

let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log(`  ✓ ${name}`);
};

const PYTHON = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
assert.ok(PYTHON, "python3 is needed for the sql_targets reader");
const example = readFileSync(join(ROOT, ".coop", "project.example.yml"), "utf8").replace(/\r\n/g, "\n");
const readme = readFileSync(join(ROOT, "README.md"), "utf8").replace(/\r\n/g, "\n");

/** Write `text` as a project file in a fresh folder and return its path. */
function projectFile(name, text) {
  const dir = join(tmp, name, ".coop");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "project.yml");
  writeFileSync(path, text);
  return path;
}

/** lib/sql_targets.py (the runtime reader of sql_targets) on a project file. */
function sqlTargets(path, command) {
  const run = spawnSync(PYTHON, [join(ROOT, "lib", "sql_targets.py"), "--project", path, command], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

/** The example file with one commented-out block switched on: every line from
 *  the `# <key>:` line to the end of that comment run loses its `# ` prefix. */
function uncommentBlock(text, firstLine) {
  const lines = text.split("\n");
  const start = lines.indexOf(firstLine);
  assert.ok(start >= 0, `the example file has the line ${JSON.stringify(firstLine)}`);
  const indent = firstLine.length - firstLine.trimStart().length;
  const prefix = `${" ".repeat(indent)}# `;
  let end = start;
  while (end < lines.length && lines[end].startsWith(prefix)) end++;
  for (let i = start; i < end; i++) lines[i] = " ".repeat(indent) + lines[i].slice(prefix.length);
  return lines.join("\n");
}

try {
  await t("targets: one definition each, shared by the wizard, the Project pane and the wizard-written file", () => {
    const help = lib.SQL_TARGETS_HELP;
    assert.match(help.environments, /dev, test and prod are this client's main database in each environment/);
    assert.match(help.environments, /never prod/);
    assert.match(help.named, /extra database beside the main one/);
    assert.match(help.named, /<env>@<set>, for example dev@reporting/);
    assert.match(help.named, /never the default/);
    // The Project pane gets the same two sentences with the form's data.
    const root = join(tmp, "pane");
    mkdirSync(join(root, ".git"), { recursive: true });
    assert.deepEqual(loadProject(root, { env: { ...process.env, COOP_DIR: join(tmp, "no-coop-dir") } }).targetsHelp, { ...help });
    const pane = readFileSync(join(ROOT, "desktop", "renderer", "pane-project.mjs"), "utf8");
    assert.match(pane, /targetsHelp\.environments/, "the SQL targets part shows the definition");
    assert.match(pane, /targetsHelp\.named/, "the Named target sets part shows the definition");
    // A file the wizard writes explains the two kinds next to the key.
    const written = lib.sqlTargetsBlock({ sqlTargetKind: "azure_sql", sqlTargetServer: "contoso-dev.database.windows.net", sqlTargetDatabase: "ContosoDW" }).join("\n");
    assert.match(written, /# dev, test and prod are this client's main database in each environment\./);
    assert.match(written, /a named\n# set \(sql_targets\.named\), reached only by its name as <env>@<set> \(dev@reporting\)/);
    assert.equal(lib.projectYamlScalar(written, ["sql_targets", "dev", "database"]), "ContosoDW", "the comments leave the block readable");
  });

  await t("example file: the definitions sit next to the keys, and the named-set example is one the runtime reader accepts", () => {
    const head = example.slice(example.indexOf("# --- SQL connection targets"), example.indexOf("\nsql_targets:"));
    assert.match(head, /dev \/ test \/ prod\s+This client's MAIN database in each environment/);
    assert.match(head, /named\.<set>\s+An EXTRA, named group of databases beside the main one/);
    assert.match(head, /<env>@<set>\s*\n#\s+\(dev@reporting\); it is never the default/);
    assert.match(head, /Add a named\s*\n# set only when the client has a second database/);
    // The file as shipped: the runtime reader finds no error in it.
    const shipped = JSON.parse(sqlTargets(projectFile("example", example), "show"));
    assert.deepEqual(shipped.errors, [], "the example file has no sql_targets error");
    assert.deepEqual(shipped.named, {}, "the named set is an example in a comment, not a live entry");
    // Switched on, the worked example is ready and is addressed as the comment says.
    const on = uncommentBlock(example, "  # named:");
    const parsed = JSON.parse(sqlTargets(projectFile("example-named", on), "show"));
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.named.reporting.dev.state, "ready");
    assert.equal(parsed.named.reporting.dev.database, "ContosoReporting");
    assert.equal(parsed.named.reporting.prod.state, "ready");
    assert.ok(lib.sqlTargetEntries(on).some((e) => e.name === "dev@reporting" && e.database === "ContosoReporting"), "coop names it dev@reporting");
  });

  await t("README: Targets at a glance defines both kinds and its worked example resolves as the table says", () => {
    const start = readme.indexOf("### Targets at a glance");
    assert.ok(start > 0, "the README has a Targets at a glance section");
    const section = readme.slice(start, readme.indexOf("\n`logging.require_task_log", start));
    assert.match(section, /main database in each environment/);
    assert.match(section, /extra, named group of databases/);
    assert.match(section, /`<env>@<set>`, for example `dev@reporting`/);
    const yaml = /```yaml\n(sql_targets:[\s\S]*?)```/.exec(section);
    assert.ok(yaml, "the section has a worked example");
    const path = projectFile("readme", yaml[1]);
    const parsed = JSON.parse(sqlTargets(path, "show"));
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.default_environment, "dev");
    const uses = { dev: parsed.targets.dev, prod: parsed.targets.prod, "dev@reporting": parsed.named.reporting.dev, "prod@reporting": parsed.named.reporting.prod };
    for (const [name, database, server] of [
      ["dev", "ContosoDW", "contoso-dev.database.windows.net"],
      ["prod", "ContosoDW", "contoso-prod.database.windows.net"],
      ["dev@reporting", "ContosoReporting", "contoso-dev.database.windows.net"],
      ["prod@reporting", "ContosoReporting", "contoso-prod.database.windows.net"],
    ]) {
      assert.equal(uses[name].state, "ready", name);
      assert.equal(uses[name].database, database, name);
      assert.equal(uses[name].server, server, name);
      const where = server.startsWith("contoso-dev") ? "dev" : "prod";
      assert.ok(section.includes(`| \`${database}\` on the ${where} server |`), `the table says what ${name} is`);
    }
    // doctor's row for a named set ends with the name to use.
    const rows = sqlTargets(path, "doctor-lines").split("\n").filter(Boolean).map((line) => line.split("\t"));
    assert.ok(rows.some((r) => r[0] === "ok" && r[1].startsWith("sql_targets.named.reporting.dev: ") && r[1].endsWith("(named set: use it as dev@reporting)")), JSON.stringify(rows));
    assert.ok(rows.some((r) => r[0] === "ok" && r[1].startsWith("sql_targets.dev (default): ") && !r[1].includes("named set")), "a main entry's row is unchanged");
  });

  await t("Schema Manager (warehouse_manager): its own part of the file, asked and written whatever the SQL target kind", async () => {
    const help = lib.WAREHOUSE_MANAGER_HELP;
    assert.match(help, /Schema Manager \(some call it the Data Warehouse Manager\)/);
    assert.match(help, /its own optional part of the project file, warehouse_manager/);
    assert.match(help, /does not depend on the SQL target kind/);
    const base = "profile:\n  organization: 'Cooptimize'\n  client: 'Contoso'\n  default_branch: 'main'\nrepositories:\n  app:\n    description: 'App'\n    role: 'generic'\n    local_path: '.'\n    remote_name: 'origin'\n    default_branch: 'main'\n";
    const WS = "11111111-1111-1111-1111-111111111111";
    const ITEM = "22222222-2222-2222-2222-222222222222";
    const byKind = {
      azure_sql: `sql_targets:\n  default_environment: dev\n  dev:\n    kind: azure_sql\n    server: 'contoso-dev.database.windows.net'\n    database: 'ContosoDW'\n`,
      fabric_warehouse: `sql_targets:\n  default_environment: dev\n  dev:\n    kind: fabric_warehouse\n    workspace_id: '${WS}'\n    item_id: '${ITEM}'\n    database: 'Contoso_DW'\n`,
      "": "",
    };
    for (const [kind, targets] of Object.entries(byKind)) {
      const label = kind || "no SQL target";
      const original = base + targets;
      // The shared reader and writer (the Project pane's path): no kind switches the part off or flags it.
      const settings = lib.parseProjectWizardSettings(original, "/work");
      assert.equal(settings.sqlTargetKind, kind, label);
      assert.equal(settings.warehouseManagerEnabled, false, `${label}: no block yet`);
      for (const platform of lib.WAREHOUSE_MANAGER_PLATFORMS) {
        const wanted = { ...settings, warehouseManagerEnabled: true, warehouseManagerPlatform: platform, warehouseManagerSilverDatabase: "ContosoSilver" };
        assert.deepEqual(lib.projectSettingsProblems(wanted), [], `${label} + ${platform}: nothing to fix`);
        const saved = lib.applyProjectWizardSettings(original, wanted);
        assert.equal(lib.projectYamlScalar(saved, ["warehouse_manager", "platform"]), platform, `${label} + ${platform}: the block is written`);
        assert.equal(lib.projectYamlScalar(saved, ["sql_targets", "dev", "kind"]), kind, `${label}: the SQL target is as it was`);
      }
      // The terminal wizard: the Schema Manager part asks its question for this kind too, and says when it applies.
      const root = join(tmp, `wizard-${kind || "none"}`);
      mkdirSync(join(root, ".git"), { recursive: true });
      const contract = projectFile(`wizard-${kind || "none"}`, original);
      const asked = { confirm: [], notes: [] };
      const ctx = {
        cwd: root, hasUI: true, mode: "tui",
        ui: {
          input: async (_label, def) => def,
          confirm: async (title, message) => { asked.confirm.push([title, String(message || "")]); return title !== "Share with the team"; },
          select: async (question, options) => (question === "What do you want to change?" ? "Schema Manager" : options[0]),
          notify: (message) => asked.notes.push(String(message)),
        },
      };
      assert.equal(await runProjectWizard({}, ctx), true, `${label}: ${asked.notes.join("\n")}`);
      const question = asked.confirm.find(([title]) => title === "Schema Manager");
      assert.ok(question, `${label}: the Schema Manager question is asked`);
      assert.ok(question[1].includes(help), `${label}: the question says when the part applies`);
      const written = readFileSync(contract, "utf8");
      assert.equal(lib.projectYamlScalar(written, ["warehouse_manager", "platform"]), "fabric", `${label}: the wizard wrote the block`);
      assert.equal(lib.projectYamlScalar(written, ["sql_targets", "dev", "kind"]), kind, `${label}: the SQL target is as it was`);
      // The Project pane gets the same sentence, and shows it in its Schema Manager part.
      assert.equal(loadProject(root, { env: process.env }).warehouseManagerHelp, help);
    }
    const pane = readFileSync(join(ROOT, "desktop", "renderer", "pane-project.mjs"), "utf8");
    assert.match(pane, /section\("Schema Manager", sectionStatus\.schemaManager,\s*\n\s*data\.warehouseManagerHelp \?/, "the Schema Manager part opens with the sentence");
    // The example file and the README give the same answer next to the block.
    const block = example.slice(example.indexOf("# --- Schema Manager"), example.indexOf("# warehouse_manager:"));
    assert.match(block, /also called the Data Warehouse Manager \(optional\)/);
    assert.match(block, /does NOT depend on the SQL target kind/);
    assert.match(block, /on\s*\n?#? ?Azure SQL or on Fabric/);
    assert.match(block, /A client without one leaves the block out/);
    assert.match(readme, /\*\*Where is the Data Warehouse Manager in the project file\?\*\* It is this Schema\s+Manager: the `warehouse_manager` block, a section of its own/);
    assert.match(readme, /does not depend on the SQL target kind, so it is not "only for\s+Azure SQL"/);
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`project-config-clarity: ${n} test(s) passed`);
