// Capture the two launch turns from a bundle of v0.46.3:
// COOP_TEST_DIST=<bundle directory> node tests/project-config-capture.mjs --write tests/fixtures/project-config-absent.json
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WS = "11111111-1111-1111-1111-111111111111";
const ITEM = "22222222-2222-2222-2222-222222222222";
// Azure SQL dev and prod, a Fabric Warehouse as test, a serverless pool and a Fabric set as named sets.
export const TARGETS = [
  "profile:", "  client: Contoso",
  "sql_targets:", "  default_environment: dev",
  "  dev:", "    kind: azure_sql", "    server: contoso-dev.database.windows.net", "    database: contoso_dw",
  "  test:", "    kind: fabric_warehouse", `    workspace_id: ${WS}`, `    item_id: ${ITEM}`, "    database: Contoso_DW",
  "  prod:", "    kind: azure_sql", "    server: contoso-prod.database.windows.net", "    database: contoso_dw",
  "  named:",
  "    lake:", "      dev:", "        kind: synapse_serverless", "        server: contoso-ondemand.sql.azuresynapse.net", "        database: lake",
  "    fabric:", "      dev:", "        kind: fabric_warehouse", `        workspace_id: ${WS}`, `        item_id: ${ITEM}`, "        database: Contoso_DW",
  "",
].join("\n");

export async function captureTurns(coopTools, project, prompt = "hello") {
  const handlers = {};
  coopTools({ registerTool() {}, registerCommand() {}, on: (name, fn) => { handlers[name] = fn; }, sendMessage() {}, appendEntry() {} });
  const ctx = { cwd: project, ui: { setStatus() {}, notify() {} }, hasUI: false };
  const first = await handlers.before_agent_start({ prompt }, ctx);
  const second = await handlers.before_agent_start({ prompt: "again" }, ctx);
  return { first, second };
}

export function normalizeTranscript(turns, contract) {
  const path = JSON.stringify(contract).slice(1, -1);
  return JSON.parse(JSON.stringify(turns).replaceAll(path, "<contract>"));
}

if (process.argv[2] === "--write") {
  const root = mkdtempSync(join(tmpdir(), "coop-config-capture-"));
  try {
    const project = join(root, "project");
    const contract = join(project, ".coop", "project.yml");
    mkdirSync(join(project, ".coop"), { recursive: true });
    writeFileSync(contract, TARGETS + "tools:\n  fabric_cli:\n    enabled: true\n");
    const home = join(root, "home");
    mkdirSync(home);
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    for (const key of ["COOP_DIR", "COOP_AGENT_DIR", "PI_CODING_AGENT_DIR", "COOP_PROJECT_YML"]) delete process.env[key];
    const { default: coopTools } = await import(pathToFileURL(join(process.env.COOP_TEST_DIST, "coop-tools.mjs")).href);
    const transcript = normalizeTranscript(await captureTurns(coopTools, project), contract);
    writeFileSync(process.argv[3], JSON.stringify(transcript, null, 2) + "\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
