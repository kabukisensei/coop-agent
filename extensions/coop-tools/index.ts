/**
 * coop-tools — native, LLM-callable Cooptimize tools for Pi.
 *
 * Registers read-only / advisory tools that shell out to the standalone Coop
 * CLIs and return machine-readable JSON the model can reason over:
 *
 *   data_doc    -> coop-data-doc <scan|build|check|lineage|impact> (lineage graph + manifest.json;
 *                                                                lineage = one object's up/downstream,
 *                                                                impact = what changed files feed)
 *   bpa_review  -> Tabular Editor BPA over semantic-model files  (advisory; never edits/blocks)
 *
 * These let the agent call the documentation/model-check tools directly instead
 * of asking the user to run them. They are advisory: they never modify source.
 * SQL and DAX standards are applied while coop writes (lib/standards.mjs feeds
 * the coop-standards wiki articles into every task); the former coop-sql-review /
 * coop-dax-review wrappers were retired (master plan ST1).
 *
 * It ALSO bridges coop-data-doc's single authoritative setup questionnaire over
 * strict JSONL so users can establish lineage docs without leaving the agent. Pi
 * dialogs render the native wizard's prompt events and return its answers when the
 * user deliberately runs /setup-docs or chooses the data-doc action from /start.
 *
 * Older coop-data-doc versions stop with upgrade guidance; there is no reduced
 * local fallback questionnaire.
 *
 * Project configuration is likewise available without leaving Coop: /setup-project
 * creates or edits .coop/project.yml, and /start exposes the same native-dialog
 * wizard alongside common tasks. Normal startup goes straight to the prompt.
 * Everything here is feature-detected and try/catch-wrapped so it can never crash pi.
 */

import type { ExtensionAPI, ExtensionContext, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildStandardsContext,
  findProjectContract,
  standardsMessageContent,
  sourceStatus,
} from "../../lib/standards.mjs";
import { agentDir as coopAgentDir, configPath as coopConfigPath } from "../../lib/paths.mjs";
import { docsRefreshNotice, featureEnabled, featuresOnLine } from "../../lib/features.mjs";
import { appendCorrection, clientRulesLine, clientRulesProblems, clientRulesRoot, correctionRefusal, loadClientRules, noteInContext } from "../../lib/client-rules.mjs";
import {
  CHECKER_SYSTEM_PROMPT,
  checkPlan,
  checkerUserPrompt,
  collectChange,
  findingsText,
  parseFindings,
  standardsForChecker,
  standardsQuery,
} from "../../lib/standards-check.mjs";
import {
  KINDS as FEEDBACK_KINDS,
  buildReport as buildFeedbackReport,
  collectRedactionTerms,
  deliverReport as deliverFeedback,
  environmentFacts as feedbackFacts,
  feedbackRepo,
  redactText as redactFeedback,
  sessionErrors as feedbackSessionErrors,
  splitPreview as splitFeedbackPreview,
} from "../../lib/feedback.mjs";
import { windowsTaskkillCommand } from "../../lib/fabric_request_headers.mjs";
import {
  NOT_INSTALLED_TEXT as SQL_SOURCE_NOT_INSTALLED,
  NOT_SET_UP_TEXT as SQL_SOURCE_NOT_SET_UP,
  NO_USER_TEXT as SQL_SOURCE_NO_USER,
  OFF_TEXT as SQL_SOURCE_OFF,
  SQLSC_BIN,
  preparedByLabel,
  agentIdentity,
  checkUpstream,
  commitLine,
  commitReleaseLines,
  committedObjects,
  findSqlscConfig,
  pullRefusalText,
  setSqlSourceEnabled,
  scriptConflictText,
  scriptConflicts,
  scriptPreflight,
  scriptPreflightText,
  sqlSourceArgs,
  sqlSourceEnabled,
  sqlSourceInput,
  sqlSourceSwitchText,
  sqlSourceText,
  sqlscInitRoot,
} from "../../lib/sqlsc.mjs";
import { sqlscPermissionsCommand } from "../../lib/sqlsc-permissions.mjs";
import { effectiveProfile } from "../../lib/user-profile.mjs";
// The /setup-project contract writer and the /setup-docs wizard driver live in
// lib/ so the coop window's forms run the same code (master plan D1b2).
import {
  CANONICAL_UUID,
  FABRIC_LAYOUTS,
  PROJECT_MESSAGES,
  SCHEMA_COMPARE_DESTRUCTIVE,
  SQL_TARGET_DISCOVERED_KINDS,
  SQL_TARGET_KINDS,
  SQL_TARGET_OTHER_ENVIRONMENTS,
  SQL_TARGETS_HELP,
  TABLE_MAPPING_RULES,
  WAREHOUSE_MANAGER_ENVIRONMENTS,
  WAREHOUSE_MANAGER_HELP,
  WAREHOUSE_MANAGER_PLATFORMS,
  applyProjectWizardSettings,
  badSchemaNames,
  badViewSchemaPairs,
  mappingCheckLines,
  mappingExpectationLine,
  proposedFabricLayout,
  tableMappingFromContract,
  boolValue,
  canonicalProjectUuid,
  cleanAnswer,
  clientPlatform,
  contractCreatedNote,
  contractLocationNote,
  estateMode,
  findGitRoot,
  findSiblingContract,
  isServerHost,
  proposeContractRoot,
  siblingRepositoryEntries,
  parseProjectWizardSettings,
  platformEquivalentsNote as contractPlatformEquivalentsNote,
  projectFileGapsNote,
  projectSqlEndpointType,
  projectYamlScalar,
  proposedSqlTargetKind,
  renderProjectWizardSettings,
  repositoryNames,
  repositoryShortName,
  saveUserProfileName,
  scalarValue,
  sqlTargetEntries,
  sqlTargetsNote as contractSqlTargetsNote,
  writeProjectContract,
  writtenSqlTargetProblems,
} from "../../lib/project-contract.mjs";
import { fabricDiscovery, isUuid as isFabricUuid } from "../../lib/fabric-discovery.mjs";
import {
  CONTRACT_FILE as PROJECT_FILE,
  HOME_TEMPLATE_DIR,
  contractRepository,
  createHomeRepository,
  getTeamContract,
  hasOrigin,
  shareContract,
  teamFileStatus,
} from "../../lib/project-share.mjs";
import {
  DATADOC_CONFIG,
  DEFAULT_OUTPUT_DIR,
  dataDocPrefillFromProject,
  driveJsonlSetup,
  linkCatalogDependencies,
  expandHomePath,
  findDataDocConfig,
  hasDevSqlTarget,
  hasLiveSources,
  isHomeFolder,
  parseExisting,
  resolveDataDocExecutable,
  samePath,
} from "../../lib/data-doc-setup.mjs";
// Re-exported unchanged: the extension's tests and callers keep importing them from here.
export {
  SQL_TARGET_DISCOVERED_KINDS,
  SQL_TARGET_KINDS,
  applyProjectWizardSettings,
  clientPlatform,
  contractCreatedNote,
  contractLocationNote,
  estateMode,
  findSiblingContract,
  proposeContractRoot,
  siblingRepositoryEntries,
  parseProjectWizardSettings,
  projectYamlScalar,
  proposedSqlTargetKind,
  projectFileGaps,
  projectFileGapsNote,
  projectSettingsProblems,
  projectYamlKeys,
  projectYamlList,
  readNamedTargets,
  renderProjectWizardSettings,
  saveUserProfileName,
  scalarValue,
  schemaCompareBlock,
  sqlTargetsBlock,
  upsertProjectYamlScalar,
} from "../../lib/project-contract.mjs";
import {
  clearContext as clearLineageContext,
  detailLines as lineageDetailLines,
  getEntry as lineageEntry,
  lineageFromDocs,
  lineageFromSqlImpact,
  prepareEditContext,
  pruneContexts as pruneLineageContexts,
  readContext as readLineageContext,
  recordLineage,
  summaryLine as lineageSummaryLine,
} from "../../lib/lineage-context.mjs";
export {
  JsonlLineDecoder,
  classifyManagedLines,
  dataDocPrefillFromProject,
  findDataDocConfig,
  hasDevSqlTarget,
  hasLiveSources,
  parseExisting,
  resolveDataDocExecutable,
} from "../../lib/data-doc-setup.mjs";

const SEVERITY = Type.Union([Type.Literal("error"), Type.Literal("warning"), Type.Literal("info")]);

const REVIEW_PARAMS = Type.Object({
  paths: Type.Optional(
    Type.Array(Type.String(), {
      description: "Files or directories to check. Defaults to the current directory.",
    }),
  ),
  min_severity: Type.Optional(SEVERITY),
  strict: Type.Optional(
    Type.Boolean({ description: "Exit non-zero if findings remain (CI gate). Default false." }),
  ),
});

const STANDARDS_CHECK_PARAMS = Type.Object({
  files: Type.Array(Type.String(), { description: "Changed SQL, DAX or model files." }),
});

const DATADOC_PARAMS = Type.Object({
  command: Type.Optional(
    Type.Union(
      [Type.Literal("scan"), Type.Literal("build"), Type.Literal("check"), Type.Literal("lineage"), Type.Literal("impact")],
      {
        description:
          "coop-data-doc subcommand. 'scan' (default) builds the lineage graph (read-only); 'build' also writes Markdown docs + portal; 'check' is a CI staleness gate; 'lineage' lists ONE object's upstream/downstream + relationships from the built graph — call it BEFORE touching that object; 'impact' lists every downstream object fed by changed source files — call it before presenting a change.",
      },
    ),
  ),
  object: Type.Optional(
    Type.String({
      description:
        "For command='lineage': the object to look up (e.g. 'dbo.fact_sales', or a table/measure name). Ambiguous names return candidates to choose from.",
    }),
  ),
  depth: Type.Optional(
    Type.Number({ description: "For command='lineage': hops up/downstream to include (default 1)." }),
  ),
  files: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "For command='impact': the changed SQL/DAX/model source files (relative to the current folder, absolute, or relative to a documented repo root).",
    }),
  ),
  against: Type.Optional(
    Type.String({
      description:
        "For command='impact': a git ref (e.g. 'main') whose committed graph.json is the baseline, to diff a rebuilt graph against it. Omit to use the current built graph with `files`.",
    }),
  ),
});

const SQL_IMPACT_PARAMS = Type.Object({
  object: Type.String({ description: "One SQL object: `schema.name` or `name` (dbo assumed); brackets allowed. Bound as a parameter, never spliced into SQL." }),
});

const CATALOG_SNAPSHOT_PARAMS = Type.Object({
  command: Type.Optional(Type.Union([Type.Literal("status"), Type.Literal("snapshot")], { description: "status (default) or snapshot." })),
});

const SCHEMA_COMPARE_PARAMS = Type.Object({
  source: Type.Optional(Type.String({ description: "From: dev, test, prod (or env@set for a sql_targets.named set), snapshot or repo[:<name>[/<sub>]] (a repositories entry's .sql files). Default: the contract's default." })),
  target: Type.Optional(Type.String({ description: "To: dev, test, prod, env@set or repo[:<name>[/<sub>]]. Default: prod of the source's set." })),
  schemas: Type.Optional(Type.Array(Type.String(), { description: "Only these schemas." })),
  exclude: Type.Optional(Type.Array(Type.String(), { description: "Leave these schemas out." })),
  rebuild: Type.Optional(Type.Array(Type.String(), { description: "Schemas whose changed tables are dropped and recreated." })),
  commented: Type.Optional(Type.Boolean({ description: "Comment destructive statements out." })),
});

const CLIENT_RULES_PARAMS = Type.Object({
  command: Type.Optional(Type.Literal("add_correction")),
  text: Type.String({ description: "The correction, one sentence." }),
});
const SQL_SOURCE_PARAMS = Type.Object({
  command: Type.Optional(Type.Union(
    ["status", "diff", "checkout", "release", "script", "get_latest", "commit", "deploy", "init"].map((c) => Type.Literal(c)),
    { description: "status (default), diff, checkout, release (coop's own), script (dev to files), get_latest (files to dev), commit (asks), deploy (to dev or test), init (set up; asks)." },
  )),
  objects: Type.Optional(Type.Array(Type.String(), { description: "Names like dbo.Customer; needed for checkout and release." })),
  note: Type.Optional(Type.String({ description: "checkout: the task, shown to the team." })),
  type: Type.Optional(Type.Union(["schema", "table", "view", "function", "procedure", "trigger"].map((c) => Type.Literal(c)), { description: "checkout of a new object." })),
  apply: Type.Optional(Type.Boolean({ description: "get_latest, deploy: run it (asks); default is a dry run." })),
  environment: Type.Optional(Type.Union([Type.Literal("dev"), Type.Literal("test"), Type.Literal("prod")], { description: "Reads: any. deploy: dev or test. Other writes go to dev." })),
  ref: Type.Optional(Type.String({ description: "deploy: the commit, branch or tag to release (default HEAD)." })),
  message: Type.Optional(Type.String({ description: "commit: what changed and why, one line." })),
  schemas: Type.Optional(Type.Array(Type.String(), { description: "init: only these schemas." })),
  exclude: Type.Optional(Type.Array(Type.String(), { description: "init: leave these out." })),
});

const FABRIC_SQL_QUERY_PARAMS = Type.Object({
  query: Type.String({ description: "One plain SELECT with a literal TOP bound. Sent to the helper over stdin, never argv." }),
  maximum_rows: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000, description: "Optional result cap at or below the query's TOP bound." })),
  environment: Type.Optional(Type.String({
    pattern: "^(dev|test|prod)(@[a-z][a-z0-9_-]{0,31})?$",
    description: "Read another sql_targets entry from the project file: dev, test or prod (for example prod, to compare it with dev), or <env>@<set> for an entry under sql_targets.named (dev@serverless reads the dev serverless pool beside the dev Warehouse). Omit for the default entry. Reads only.",
  })),
});

interface FabricSqlInvocation { bin: string; args: string[]; env?: Record<string, string> }

/** coop's own version (the VERSION file at the checkout root), "" when unreadable. */
function coopVersion(root = process.env.COOP_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")): string {
  try { return readFileSync(join(root, "VERSION"), "utf8").trim(); } catch { return ""; }
}

export function fabricSqlPythonResolverInvocation(
  root = process.env.COOP_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  platform = process.platform,
): FabricSqlInvocation {
  // One resolver, lib/common.ps1's Get-CoopFabricPython, on every platform
  // (master plan S1: coop has no bash runtime). Windows PowerShell 5.1 on Windows,
  // PowerShell 7 (pwsh) on a macOS/Linux developer box.
  return {
    bin: platform === "win32" ? "powershell.exe" : "pwsh",
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ". (Join-Path (Join-Path $env:COOP_ROOT 'lib') 'common.ps1'); $py = Get-CoopFabricPython; if (-not $py) { exit 65 }; [Console]::Out.WriteLine($py)"],
    env: { COOP_ROOT: root },
  };
}

export type SqlHelper = "sql_query.py" | "sql_impact.py" | "catalog_snapshot.py" | "schema_compare.py" | "live_docs.py";

export function fabricSqlHelperInvocation(
  python: string,
  root = process.env.COOP_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  helper: SqlHelper = "sql_query.py",
): FabricSqlInvocation {
  return { bin: python, args: [join(root, "lib", helper)] };
}

/** Where the Fabric Python (the ms-fabric-cli pipx venv's interpreter, the one
 *  with pyodbc) can be, in lib/common.ps1's Get-CoopFabricPython order:
 *  COOP_FABRIC_PYTHON alone when set; else that venv under COOP_PIPX_HOME,
 *  PIPX_HOME, then the platform's pipx default (%LOCALAPPDATA%\pipx\pipx and
 *  ~\pipx on Windows, ~/.local/pipx elsewhere). Computed here so a native SQL
 *  call does not start PowerShell, parse lib/common.ps1 and run a pipx probe to
 *  find a path that does not move (suite review 2026-10-26, pick 6). */
export function fabricPythonCandidates(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()): string[] {
  if (env.COOP_FABRIC_PYTHON) return [env.COOP_FABRIC_PYTHON];
  const venvs: string[] = [];
  if (env.COOP_PIPX_HOME) venvs.push(join(env.COOP_PIPX_HOME, "venvs"));
  if (env.PIPX_HOME) venvs.push(join(env.PIPX_HOME, "venvs"));
  if (platform === "win32") {
    if (env.LOCALAPPDATA) venvs.push(join(env.LOCALAPPDATA, "pipx", "pipx", "venvs"));
    venvs.push(join(home, "pipx", "venvs"));
  } else {
    venvs.push(join(home, ".local", "pipx", "venvs"));
  }
  const inner = platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"];
  return venvs.map((dir) => join(dir, "ms-fabric-cli", ...inner));
}

function usableExecutable(path: string): boolean {
  if (!path || path !== path.trim() || /[\r\n]/.test(path) || !isAbsolute(path)) return false;
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

interface SpawnOutcome { state: string; stdout: string; code: number | null }

/** End a supervised child and everything it started (#477): the Python helpers
 *  run the pinned packages as their own children (`coop-schema-compare` under
 *  lib/compare_tool.py), and a cancel that reached only the helper left the
 *  package running its live query to the end. On POSIX the child is spawned as
 *  a process-group leader and the group is signalled; on Windows `taskkill /T`
 *  walks the tree. Either way the child itself is signalled too, so a child
 *  whose group or tree cannot be reached still ends as before. */
function killProcessTree(child: ReturnType<typeof spawn>, signal: "SIGTERM" | "SIGKILL"): void {
  const pid = child.pid;
  const killChild = () => { try { child.kill(signal); } catch { /* already exited */ } };
  if (pid && process.platform === "win32") {
    const spec = windowsTaskkillCommand(process.env.SystemRoot, pid);
    if (spec) {
      try {
        // `taskkill /T` finds the tree by walking down from the child, so the child
        // is killed only once taskkill is done: a child killed first leaves its own
        // children orphaned before taskkill can reach them, and they run on (the dev
        // VM, 2026-10-28: a cancelled helper's grandchild survived every time).
        const killer = spawn(spec.command, spec.args, { env: spec.env, cwd: spec.cwd, shell: false, windowsHide: true, stdio: "ignore" });
        let done = false;
        const after = () => { if (!done) { done = true; killChild(); } };
        killer.on("exit", after);
        killer.on("error", after); // taskkill missing: the child's own kill still runs
        return;
      } catch { /* taskkill could not start: the child's own kill below */ }
    }
  } else if (pid) {
    try { process.kill(-pid, signal); } catch { /* group already gone, or not a leader */ }
  }
  killChild();
}

/** One supervised child process: bounded time and output, abortable, force-killed
 *  and reaped within a second of a stop, together with the processes it started
 *  (killProcessTree). `state` is "" when the child exited on its own (then `code`
 *  is its exit code), else why it was stopped. stdout is decoded as one UTF-8
 *  text, so a multi-byte character split across chunks is not read as U+FFFD. */
function supervisedSpawn(bin: string, args: string[], options: {
  cwd?: string; env?: NodeJS.ProcessEnv; input?: string; signal?: AbortSignal;
  timeoutMs: number; maxStdout: number; launchState: string; timeoutState: string; overflowState: string;
}): Promise<SpawnOutcome> {
  return new Promise((done) => {
    const child = spawn(bin, args, {
      cwd: options.cwd, stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "ignore"], shell: false, env: options.env,
      // Its own process group on POSIX, so a stop reaches the package it starts.
      detached: process.platform !== "win32",
    });
    child.stdout?.setEncoding("utf8");
    let stdout = "", finished = false, stopState = "";
    let forceTimer: ReturnType<typeof setTimeout> | undefined;
    let reapTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: SpawnOutcome) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer); clearTimeout(forceTimer); clearTimeout(reapTimer);
      options.signal?.removeEventListener("abort", onAbort);
      done(value);
    };
    const stop = (state: string) => {
      if (stopState) return;
      stopState = state;
      killProcessTree(child, "SIGTERM");
      forceTimer = setTimeout(() => killProcessTree(child, "SIGKILL"), 250);
      reapTimer = setTimeout(() => finish({ state, stdout, code: null }), 1_000);
    };
    const onAbort = () => stop("aborted");
    const timer = setTimeout(() => stop(options.timeoutState), options.timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (data: any) => {
      if (stopState) return;
      if (data.length > options.maxStdout - stdout.length) return stop(options.overflowState);
      stdout += data.toString();
    });
    child.on("error", () => finish({ state: stopState || options.launchState, stdout, code: null }));
    child.on("close", (code: number | null) => finish({ state: stopState, stdout, code }));
    if (options.input !== undefined) {
      child.stdin?.on("error", () => { /* child exited before consuming input */ });
      child.stdin?.end(options.input);
    }
  });
}

// The interpreter is resolved once per session and kept while the same
// environment names it and the file is still there; only a success is kept, so
// a missing runtime is looked for again on the next call (after `coop update`).
let fabricPythonCache: { key: string; python: string } | null = null;

export function resetFabricPythonCache(): void {
  fabricPythonCache = null;
}

function fabricPythonCacheKey(env: NodeJS.ProcessEnv = process.env): string {
  return [env.COOP_FABRIC_PYTHON, env.COOP_PIPX_HOME, env.PIPX_HOME, env.LOCALAPPDATA].map((value) => value || "").join("\u0000");
}

const RESOLVER_SPAWN = { timeoutMs: 30_000, maxStdout: 4_096, launchState: "selected_python_unavailable", timeoutState: "python_resolver_timeout", overflowState: "selected_python_unavailable" };

async function resolveFabricSqlPython(signal: AbortSignal | undefined): Promise<{ python?: string; state?: string }> {
  if (signal?.aborted) return { state: "aborted" };
  const key = fabricPythonCacheKey();
  if (fabricPythonCache && fabricPythonCache.key === key && usableExecutable(fabricPythonCache.python)) return { python: fabricPythonCache.python };
  fabricPythonCache = null;
  // The known places first: a file that is there and starts is the interpreter.
  for (const candidate of fabricPythonCandidates()) {
    if (!usableExecutable(candidate)) continue;
    const probe = await supervisedSpawn(candidate, ["-c", "import sys; raise SystemExit(0 if sys.executable else 1)"], { ...RESOLVER_SPAWN, signal });
    if (probe.state) return { state: probe.state };
    if (probe.code !== 0) return { state: "selected_python_unavailable" };
    fabricPythonCache = { key, python: candidate };
    return { python: candidate };
  }
  // Then lib/common.ps1's Get-CoopFabricPython, which also asks pipx itself where
  // its venvs are (a PIPX_LOCAL_VENVS nobody exported): the one resolver on every
  // platform (master plan S1), paid only when the known places miss.
  const invocation = fabricSqlPythonResolverInvocation();
  const out = await supervisedSpawn(invocation.bin, invocation.args, { ...RESOLVER_SPAWN, signal, env: { ...process.env, ...invocation.env } });
  if (out.state) return { state: out.state };
  if (out.code !== 0) return { state: "selected_python_unavailable" };
  const python = out.stdout.replace(/\r?\n$/, "");
  if (!usableExecutable(python)) return { state: "selected_python_unavailable" };
  fabricPythonCache = { key, python };
  return { python };
}

// The guardrails authorize native SQL from their trusted session snapshot of
// `.coop/project.yml`, while `lib/sql_query.py` reads the contract from disk when
// it connects. The two must name the same target, so the contract's text is noted
// when the session starts (or on the first native SQL call) and every call compares
// the file against it: a contract edited mid-session (by hand or by
// /setup-project) gets `contract_changed` until `/new` or a restart re-reads it,
// and a target the snapshot never approved is never connected (#284).
let contractSnapshot: { path: string | null; text: string } | null = null;

export function contractSnapshotFor(cwd: string): { path: string | null; text: string } {
  const path = findProjectYml(cwd);
  return { path, text: path ? safeRead(path) : "" };
}

export function noteContractSnapshot(cwd: string): void {
  contractSnapshot = contractSnapshotFor(cwd);
}

/** True when the contract on disk differs from the session's snapshot. */
export function contractChangedSince(snapshot: { path: string | null; text: string } | null, cwd: string): boolean {
  if (!snapshot) return false;
  const now = contractSnapshotFor(cwd);
  return now.path !== snapshot.path || now.text !== snapshot.text;
}

export const CONTRACT_CHANGED_HINT = "the project contract (.coop/project.yml) changed during this session; coop keeps native SQL on the target the session started with. Start a new session (/new) to use the edited contract; if the change added or changed a SQL target or Fabric SQL endpoint, exit and start coop again so the launch sign-in covers it.";
/** The one-line fix for a launch-identity state (deployment call 2026-10-23): /new is not enough. */
export const LAUNCH_IDENTITY_MISSING_HINT = "coop was launched when .coop/project.yml named no SQL target or Fabric SQL endpoint, or the launch sign-in failed (a 'live SQL sign-in unavailable' line at launch), so no sign-in token exists for this launch. Fix the file (sql_targets, with /setup-project or the Project pane) or the sign-in it named, then exit and start coop again; a new session (/new) is not enough.";
export const IDENTITY_MISMATCH_HINT = "the signed-in Azure account is not the one coop was launched with: sign in with that account (az login), or exit and start coop again.";
/** The shared hint suffix for a native SQL tool's unavailable states. */
export function sqlStateHint(details: any): string {
  const state = String(details?.state || "");
  if (state === "contract_changed") return ` ${CONTRACT_CHANGED_HINT}`;
  if (state === "launch_identity_missing") return ` ${LAUNCH_IDENTITY_MISSING_HINT}`;
  if (state === "identity_mismatch") return ` ${IDENTITY_MISMATCH_HINT}`;
  return "";
}

/** The pinned coop-schema-compare package reads the catalogs for catalog_snapshot
 *  and schema_compare (lib/compare_tool.py): its absence or silence is one state. */
export function compareToolHint(details: any): string {
  const state = String(details?.state || "");
  if (state === "tool_unavailable") return " The coop-schema-compare command (the pinned package) is not installed on this machine: run coop update, or coop doctor for the row that names it.";
  if (state === "tool_timeout") return " coop-schema-compare did not answer within its time limit; try again, or narrow the compare with schemas.";
  if (state === "tool_failed") return " coop-schema-compare ended without a result; run coop doctor to check its install.";
  return "";
}

/** How long a helper may run. One bounded query or one object's trace answers
 *  in seconds; a catalog snapshot reads every object's definition (hundreds on
 *  a real warehouse, which took over a minute on the client VM), and a schema
 *  compare reads two catalogs that way. */
export function sqlHelperTimeoutMs(helper: SqlHelper): number {
  return helper === "catalog_snapshot.py" || helper === "schema_compare.py" || helper === "live_docs.py" ? 300_000 : 60_000;
}

async function runFabricSqlHelper(params: any, signal: AbortSignal | undefined, cwd: string, helper: SqlHelper = "sql_query.py"): Promise<any> {
  if (signal?.aborted) return { ok: false, state: "aborted" };
  if (!contractSnapshot) noteContractSnapshot(cwd);
  else if (contractChangedSince(contractSnapshot, cwd)) return { ok: false, state: "contract_changed" };
  const selected = await resolveFabricSqlPython(signal);
  if (!selected.python) return { ok: false, state: selected.state || "selected_python_unavailable" };
  if (signal?.aborted) return { ok: false, state: "aborted" };
  const invocation = fabricSqlHelperInvocation(selected.python, undefined, helper);
  // The helpers print JSON with ensure_ascii=False: pin Python's stdout to UTF-8
  // (on Windows a pipe otherwise gets the ANSI code page and a non-ASCII value
  // raises UnicodeEncodeError).
  const out = await supervisedSpawn(invocation.bin, invocation.args, {
    cwd, signal, input: JSON.stringify(params),
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    timeoutMs: sqlHelperTimeoutMs(helper), maxStdout: 2_000_000,
    launchState: "helper_launch_failed", timeoutState: "timeout", overflowState: "helper_output_invalid",
  });
  if (out.state) return { ok: false, state: out.state };
  try {
    const parsed = JSON.parse(out.stdout);
    return parsed && typeof parsed === "object" ? parsed : { ok: false, state: "helper_output_invalid" };
  } catch {
    return { ok: false, state: "helper_output_invalid" };
  }
}

interface ReviewParams {
  paths?: string[];
  min_severity?: "error" | "warning" | "info";
  strict?: boolean;
}

function summarizeReview(bin: string, parsed: any, stdout: string, code: number): string {
  if (!parsed || typeof parsed !== "object") {
    return `${bin}: could not parse JSON (exit ${code}).\n${stdout.slice(0, 2000)}`;
  }
  const findings: any[] = parsed.findings || parsed.results || [];
  const sev = { error: 0, warning: 0, info: 0 } as Record<string, number>;
  for (const f of findings) {
    const s = String(f.severity || "").toLowerCase();
    if (s in sev) sev[s]++;
  }
  return (
    `${bin}: ${findings.length} finding(s) — ` +
    `${sev.error} error, ${sev.warning} warning, ${sev.info} info (exit ${code}).`
  );
}

// --- Model-visible results ----------------------------------------------------
// Pi hands the model a tool's `content` text only; `details` reach the UI and the
// session log, never the model (pi-ai's provider adapters serialize toolResult
// content, not details). So the names, rows and findings the model must act on
// are rendered into the text, capped so one call cannot flood the context; the
// full structured payload stays in details for the human.
export const MODEL_TEXT_CAP = 12_000;

/** `head`, then as many `lines` as fit in `cap` characters; a last line says how
 *  many were left out and what to do about it. */
export function modelText(head: string, lines: string[], omittedHint: string, cap = MODEL_TEXT_CAP): string {
  let out = head;
  let shown = 0;
  for (const line of lines) {
    if (out.length + 1 + line.length > cap) break;
    out += `\n${line}`;
    shown++;
  }
  const left = lines.length - shown;
  return left > 0 ? `${out}\n… ${left} more line(s) not shown: ${omittedHint}` : out;
}

/** "name (type)" for a coop-data-doc node reference (or a bare id). */
function refLabel(ref: any): string {
  if (ref === null || typeof ref !== "object") return String(ref);
  const name = ref.name || ref.id || "?";
  return ref.type ? `${name} (${ref.type})` : String(name);
}

function evidenceText(evidence: any): string {
  return `Evidence confidence: ${evidence?.state || "unknown"}; states: ${(evidence?.states || ["unknown"]).join(", ")}. Empty results do not prove zero impact.`;
}

/** The "Loaded by" lines for a lineage answer: the Power BI tables whose
 *  partition names the object (coop-data-doc 1.3.2+ `loaded_by`), each with the
 *  source string the model names and whether the graph holds the resolved link. */
function loadedByLines(parsed: any): string[] {
  const hits: any[] = Array.isArray(parsed?.loaded_by) ? parsed.loaded_by : [];
  if (!hits.length) return [];
  const lines = ["Loaded by (Power BI tables whose partition names this object):"];
  for (const hit of hits) {
    const source = Array.isArray(hit?.source) ? hit.source.join(", ") : hit?.source;
    lines.push(`- ${refLabel(hit?.table ?? hit)}${source ? ` loads ${source}` : ""}${hit?.linked === false ? " (by name only; SQL object not documented or not linked)" : ""}`);
  }
  return lines;
}

/** The semantic-model table names a lineage slice says load the object. */
function loadedByTables(parsed: any): string[] {
  const hits: any[] = Array.isArray(parsed?.loaded_by) ? parsed.loaded_by : [];
  return hits.map((hit) => {
    const ref = hit?.table ?? hit;
    return ref && typeof ref === "object" ? String(ref.name || ref.id || "") : String(ref || "");
  }).filter(Boolean);
}

/** True when a lineage slice is about a SQL object (the side the mapping predicts a model table for). */
function isSqlObjectSlice(parsed: any, query: string): boolean {
  const type = String(parsed?.object?.type || parsed?.object?.kind || "").toLowerCase();
  if (type) return /view|table|function|procedure|sql/.test(type) && !/measure|report|semantic|dataset|column/.test(type);
  return /\./.test(String(parsed?.object?.name || query || ""));
}

/** The model-facing text for one `coop-data-doc lineage` slice; `mapping` is the contract's declared table mapping (C2), checked when present. */
export function lineageText(parsed: any, query: string, mapping?: ReturnType<typeof tableMappingFromContract> | null): string {
  const check = (name: string) => (mapping && isSqlObjectSlice(parsed, query) ? mappingCheckLines(mapping, name, loadedByTables(parsed)) : []);
  if (parsed?.ambiguous) {
    const matches: any[] = parsed.matches || [];
    return modelText(
      `'${query}' is ambiguous — ${matches.length} matches; re-call lineage with one of these names:`,
      [...matches.map((m) => `- ${refLabel(m)}`), ...loadedByLines(parsed)],
      "use a more specific name",
    );
  }
  const loadedBy = loadedByLines(parsed);
  if (parsed?.undocumented_source && !parsed?.object) {
    // The object is not in the docs (its database is not a documented source),
    // but a semantic model's partition names it: that is the Power BI blast radius.
    const n = (parsed.loaded_by || []).length;
    return modelText(
      `'${query}' is not a documented object, but ${n} Power BI table(s) load it by name (the SQL side is not in the docs; use sql_impact for its SQL dependents). ` +
        evidenceText(parsed?.evidence),
      [...loadedBy, ...check(query)],
      "read the Power BI tables' doc pages",
    );
  }
  const up: any[] = parsed?.upstream || [];
  const down: any[] = parsed?.downstream || [];
  const rels: any[] = parsed?.relationships || [];
  const head =
    `Observed lineage for ${refLabel(parsed?.object || query)}: ${up.length} upstream, ${down.length} downstream, ${rels.length} relationship(s). ` +
    evidenceText(parsed?.evidence) +
    (parsed?.object?.doc ? `\nDoc: ${parsed.object.doc}` : "");
  const lines: string[] = [];
  for (const [label, items] of [["Upstream", up], ["Downstream", down]] as const) {
    lines.push(items.length ? `${label}:` : `${label}: none observed`);
    for (const item of items) lines.push(`- ${refLabel(item)}`);
  }
  if (rels.length) {
    lines.push("Relationships:");
    for (const rel of rels) lines.push(`- ${typeof rel === "string" ? rel : JSON.stringify(rel)}`);
  }
  lines.push(...loadedBy);
  lines.push(...check(String(parsed?.object?.name || query)));
  return modelText(head, lines, "read the object's doc page, or re-call with a smaller depth");
}

/** The model-facing text for `coop-data-doc impact --evidence --format json`. */
export function impactText(parsed: any, seededBy: string): string {
  const impacts: Record<string, string[]> = parsed?.impacts && typeof parsed.impacts === "object" ? parsed.impacts : {};
  const seeds = Object.keys(impacts);
  if (!seeds.length) {
    return (
      `No documented object matched ${seededBy}. The built graph records each object's source file relative to its repo root, ` +
      "so check the paths; a new object, or a graph built before these edits, needs data_doc (build) first. " +
      evidenceText(parsed?.evidence)
    );
  }
  const reached = new Set<string>();
  for (const seed of seeds) for (const d of impacts[seed] || []) reached.add(d);
  const lines: string[] = [];
  for (const seed of seeds) {
    const down = impacts[seed] || [];
    lines.push(down.length ? `- ${seed} feeds ${down.length}:` : `- ${seed}: no observed downstream`);
    for (const d of down) lines.push(`  - ${d}`);
  }
  return modelText(
    `Observed downstream impact of ${seededBy}: ${seeds.length} changed object(s) feed ${reached.size} downstream object(s). ${evidenceText(parsed?.evidence)}`,
    lines,
    "call data_doc lineage for the objects that matter most",
  );
}

/** The `--files` values for `coop-data-doc impact`: each path as given (POSIX
 *  separators) plus its form relative to every documented repo root it sits in,
 *  since the graph records source files relative to their repo root. */
export function impactFileArgs(files: string[], cwd: string, env: Record<string, string | undefined> = process.env): string[] {
  const out = new Set<string>();
  const roots: string[] = [];
  const ymlPath = findDataDocConfig(cwd, env);
  if (ymlPath && existsSync(ymlPath)) {
    const cfg = parseExisting(safeRead(ymlPath));
    for (const repo of [cfg.sqlPath, cfg.pbiPath]) if (repo) roots.push(resolveRel(dirname(ymlPath), repo));
  }
  // `impact` runs in the folder that holds coop-data-doc.yml (which can be the
  // client home repository, not the session folder): a path given relative to
  // the session is also passed absolute so the companion can resolve it there.
  const runCwd = dataDocCwd(cwd, env);
  for (const file of files) {
    const given = file.trim();
    if (!given) continue;
    out.add(given.replace(/\\/g, "/").replace(/^\.\//, ""));
    const abs = resolveRel(cwd, given);
    if (runCwd !== cwd && !isAbsolute(given)) out.add(abs.replace(/\\/g, "/"));
    for (const root of roots) {
      const rel = relative(root, abs);
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) out.add(rel.replace(/\\/g, "/"));
    }
  }
  return [...out];
}

/** The model-facing lines for sql_impact's three catalog sections; with a declared
 *  `mapping` (C2), an empty downstream list also says what the Power BI side is expected to hold. */
export function sqlImpactLines(details: any, mapping?: ReturnType<typeof tableMappingFromContract> | null): string[] {
  const lines: string[] = [];
  for (const name of ["downstream", "upstream", "columns"]) {
    const part = details?.[name];
    const label = name[0].toUpperCase() + name.slice(1);
    if (!part || typeof part !== "object") continue;
    if (part.state !== "ok") {
      lines.push(`${label}: unavailable (${part.reason || "not reported"})`);
      continue;
    }
    lines.push(`${label} (${part.count}${part.truncated ? "+, capped" : ""}${name === "downstream" && part.coverage ? `; ${part.coverage}` : ""}):`);
    if (name === "downstream" && part.state === "ok" && !part.count) {
      lines.push("- none visible: a dependent whose definition this principal cannot read, a dynamic SQL reference or another database would not appear here; built lineage docs cover the rest of the estate");
      const expectation = mappingExpectationLine(mapping, details?.object?.schema || "", details?.object?.name || "");
      if (expectation) lines.push(`- ${expectation}`);
    }
    if (name === "downstream" && part.column_references === "unavailable") {
      lines.push("- column level unavailable on this target (sys.dm_sql_referenced_entities): which columns each dependent reads is not known");
    }
    for (const item of part.items || []) {
      if (name === "columns") {
        lines.push(`- ${item.name} ${item.type}${item.nullable ? " NULL" : " NOT NULL"}`);
        continue;
      }
      const qualified = [item.server, item.database, item.schema, item.name].filter(Boolean).join(".");
      const flags = item.resolved === false
        ? `, unresolved${item.mentioned_in_definition === false ? ", not named in the definition" : ""}`
        : "";
      const uses = name !== "downstream" ? ""
        : item.columns === "not readable" ? " columns not readable"
        : Array.isArray(item.columns)
          ? (item.columns.length ? ` uses ${item.columns.join(", ")}` : " uses no column by name")
          : "";
      lines.push(`- ${qualified} (${item.type || "unknown"}${flags})${uses}`);
    }
  }
  return lines;
}

/** The model-facing lines for fabric_sql_query: the column names, then one JSON array per row. */
export function sqlRowLines(details: any): string[] {
  const lines = [`Columns: ${JSON.stringify(details?.columns || [])}`];
  for (const row of details?.rows || []) lines.push(JSON.stringify(row));
  return lines;
}

const SEVERITY_ORDER: Record<string, number> = { error: 0, warning: 1, info: 2 };

/** The model-facing lines for bpa_review findings, errors first. */
export function bpaFindingLines(findings: any[], multipleModels: boolean): string[] {
  return [...findings]
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3))
    .map((f) => `- [${f.severity}] ${f.rule}: ${f.message} (${f.object}${multipleModels && f.file ? ` in ${basename(f.file)}` : ""})`);
}

// --- coop-data-doc setup wizard (JSONL bridge to the companion) ---------------
// coop never writes coop-data-doc.yml itself: `coop-data-doc setup --transport
// jsonl` owns the config (runJsonlSetup below). coop only READS the few scalars it
// needs (parseExisting) to prefill the wizard and to find the built docs. Keys and
// defaults mirror coop-data-doc/src/coop_data_doc/config.py; if that schema
// changes, mirror it here.
const NO_GRAPH_TEXT = "No built lineage graph yet — run data_doc (build) first, or /setup-docs to set it up. (You can still work without it.)";

interface DataDocSettings {
  projectName: string;
  sqlPath: string;
  pbiPath: string;
  outputDir: string;
}

interface DataDocSetupPrefill extends Partial<DataDocSettings> {
  sourceMode?: "both" | "sql" | "powerbi" | "none";
}

const errMsg = (e: any): string => (e && e.message ? e.message : String(e));

function notify(ctx: any, message: string, type: "info" | "warning" | "error" = "info"): void {
  try {
    if (typeof ctx?.ui?.notify === "function") ctx.ui.notify(message, type);
  } catch {
    /* never break pi */
  }
}

// --- Client instructions (FEATURES-DESIGN, CW1) ---------------------------------
// lib/client-rules.mjs is the one loader. Here: the switch, and the question card
// an approved correction must pass before it goes into the client's log.

/** The Client instructions switch in ~/.coop/config; false when it can't be read. */
function clientRulesSwitch(): boolean {
  try { return featureEnabled("instructions"); } catch { return false; }
}

const CLIENT_RULES_OFF = "Client instructions are off for this client. Turn them on with coop settings set instructions on (or the window's Settings), then /new.";
const CLIENT_RULES_RESTART = "Client instructions are on, but this coop started with them off, so client_rules and /correct are not here and nothing was loaded: restart coop to use them.";
const CORRECTION_ADD = "Add";
const CORRECTION_EDIT = "Edit";
const CORRECTION_NO = "No";

export type CorrectionOutcome =
  | { state: "added"; id: string; entry: string; path: string }
  | { state: "declined" | "headless" | "off" | "no_root"; why: string }
  | { state: "refused"; why: string };

/** The client repository this session's instructions come from: fixed at session
 *  start (a .coop/project.yml written later in a subfolder cannot redirect it);
 *  before any session start, the folder found from `cwd`. */
let pinnedClientRulesRoot: string | null = null;
export function pinClientRulesRoot(cwd: string | null): string {
  pinnedClientRulesRoot = cwd === null ? null : clientRulesRoot(cwd);
  return pinnedClientRulesRoot || "";
}
export function sessionClientRulesRoot(cwd: string): string {
  return pinnedClientRulesRoot !== null ? pinnedClientRulesRoot : clientRulesRoot(cwd);
}

/**
 * The "Add this to the client's corrections log? Add / Edit / No" card (No first,
 * the default; dismissing it is No). A line that relaxes a coop rule or holds a
 * secret is refused before and after any edit. Headless runs never add one.
 */
export async function approveCorrection(ctx: any, draft: string, now: Date = new Date(), signal?: AbortSignal): Promise<CorrectionOutcome> {
  if (!clientRulesSwitch()) return { state: "off", why: CLIENT_RULES_OFF };
  const root = sessionClientRulesRoot(ctx?.cwd || process.cwd());
  if (!root) return { state: "no_root", why: "no .coop/project.yml was found, so there is no client repository to keep corrections in" };
  let text = String(draft ?? "").replace(/\s+/g, " ").trim();
  const refusal = correctionRefusal(text);
  if (refusal) return { state: "refused", why: refusal };
  if (!ctx?.hasUI || typeof ctx?.ui?.select !== "function") {
    return { state: "headless", why: "approval is unavailable here (headless), so nothing was added; the corrections log changes only through the Add / Edit / No card" };
  }
  for (let round = 0; round < 5; round++) {
    const canEdit = typeof ctx.ui.editor === "function" || typeof ctx.ui.input === "function";
    const options = canEdit ? [CORRECTION_NO, CORRECTION_ADD, CORRECTION_EDIT] : [CORRECTION_NO, CORRECTION_ADD];
    const picked = await ctx.ui.select(`Add this to the client's corrections log (.coop/rules/corrections.md)?\n  ${text}`, options, signal ? { signal } : undefined);
    if (picked === CORRECTION_ADD) {
      const author = effectiveProfile().profile?.name || (() => { try { return userInfo().username; } catch { return ""; } })();
      const added = appendCorrection(root, text, { author, now });
      return { state: "added", ...added };
    }
    if (picked !== CORRECTION_EDIT || !canEdit) return { state: "declined", why: "you chose No, so nothing was added" };
    const edit = typeof ctx.ui.editor === "function" ? ctx.ui.editor : ctx.ui.input;
    const edited = await edit.call(ctx.ui, "Edit the correction (one sentence)", text);
    if (edited === undefined || edited === null) return { state: "declined", why: "the edit was cancelled, so nothing was added" };
    text = String(edited).replace(/\s+/g, " ").trim();
    const again = correctionRefusal(text);
    if (again) return { state: "refused", why: again };
  }
  return { state: "declined", why: "nothing was added" };
}

function correctionText(outcome: CorrectionOutcome): string {
  if (outcome.state === "added") {
    return `Added ${outcome.id} to .coop/rules/corrections.md. It applies to your sessions from the next message; the team gets it once the file is committed and pushed (committing it asks).`;
  }
  return `Not added: ${outcome.why}.`;
}

/** Prompt for text; Enter (blank) accepts `def`; returns null when cancelled.
 *  Strips control chars (incl. DEL/C1) that PyYAML's safe_load would later reject. */
async function askText(ctx: any, label: string, def: string): Promise<string | null> {
  if (typeof ctx?.ui?.input !== "function") return null;
  const raw = await ctx.ui.input(`${label}  ·  Enter = ${def || "(blank)"}`, def);
  if (raw === undefined || raw === null) return null; // Esc / cancel
  return cleanAnswer(raw) || def;
}

/** Yes/no dialog. Throws if no confirm UI is available (caller decides fallback). */
async function askConfirm(ctx: any, title: string, message: string): Promise<boolean> {
  if (typeof ctx?.ui?.confirm !== "function") throw new Error("no confirm UI");
  return await ctx.ui.confirm(title, message);
}

/** A pick from a fixed list (the value on file, or the proposal, comes first so
 *  Enter keeps it). Without a picker it falls back to the typed question, and
 *  the caller's own check still runs. null = Esc. */
async function askChoice(ctx: any, label: string, typedLabel: string, choices: Array<[string, string]>, def: string): Promise<string | null> {
  if (typeof ctx?.ui?.select !== "function") return askText(ctx, typedLabel, def);
  const ordered = [...choices.filter(([value]) => value === def), ...choices.filter(([value]) => value !== def)];
  const picked = await ctx.ui.select(label, ordered.map(([, text]) => text));
  if (picked === null || picked === undefined) return null;
  const hit = ordered.find(([, text]) => text === picked);
  return hit ? hit[0] : def;
}

/** A typed answer with a check: a bad answer says why and asks again (three
 *  tries), so one typo does not throw the earlier answers away. null = Esc;
 *  undefined = still bad after three tries (the caller stops). */
async function askChecked(ctx: any, label: string, def: string, ok: (value: string) => boolean, problem: string): Promise<string | null | undefined> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = await askText(ctx, label, def);
    if (answer === null) return null;
    if (ok(answer)) return answer;
    notify(ctx, problem, "error");
  }
  return undefined;
}

function safeRead(p: string): string {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

function resolveRel(cwd: string, p: string): string {
  return isAbsolute(p) ? p : resolve(cwd, p);
}

/** Markdown output dir holds built docs (mirrors what `coop-data-doc build` writes). */
function isBuilt(outAbs: string): boolean {
  return existsSync(join(outAbs, "manifest.json")) || existsSync(join(outAbs, "index.md"));
}

/** Where coop-data-doc runs for `cwd`: the folder of the config it would use,
 *  which for a repository the client home repository lists is that home
 *  repository (DR1), else `cwd` itself. */
export function dataDocCwd(cwd: string, env: Record<string, string | undefined> = process.env): string {
  try {
    const ymlPath = findDataDocConfig(cwd, env);
    return ymlPath ? dirname(ymlPath) : cwd;
  } catch {
    return cwd;
  }
}

/** The output dir holding the built lineage graph (graph.json, what `data_doc
 *  lineage` reads) for the companion's config (environment, then this folder or
 *  a parent; output.dir resolves against the config's folder), or null. One
 *  detection for the session-start note and sql_impact's lineage hint. */
export function builtLineageDir(cwd: string, env: Record<string, string | undefined> = process.env): string | null {
  try {
    const ymlPath = findDataDocConfig(cwd, env);
    if (!ymlPath || !existsSync(ymlPath)) return null;
    const cfg = parseExisting(safeRead(ymlPath));
    const outAbs = resolveRel(dirname(ymlPath), cfg.outputDir || DEFAULT_OUTPUT_DIR);
    return existsSync(join(outAbs, "graph.json")) ? outAbs : null;
  } catch {
    return null;
  }
}

/* --- Project-contract scoping (.coop/project.yml → review paths) -------------
 * The contract's `repositories.*.local_path` answers "which paths matter"; when
 * the model calls bpa_review without explicit paths, scope the review to those
 * repos instead of blind-scanning the cwd. Explicit paths always win. */

/** Nearest .coop/project.yml walking up from cwd — lib/standards.mjs's
 *  findProjectContract, with no bundled-template fallback (the bundled template
 *  is all TODO placeholders and must never scope a review). */
export function findProjectYml(cwd: string): string | null {
  return findProjectContract(cwd);
}

/** `repositories.<name>.local_path` values of a project.yml, read with
 *  lib/project-contract.mjs (the one JS contract reader). TODO/blank placeholders
 *  are returned in `todo` so the caller can note-and-skip rather than scan them. */
export function contractRepoPaths(text: string): { paths: string[]; todo: string[] } {
  const paths: string[] = [];
  const todo: string[] = [];
  for (const name of repositoryNames(text)) {
    const v = projectYamlScalar(text, ["repositories", name, "local_path"]);
    if (!v || /^TODO\b/i.test(v)) todo.push(name);
    else paths.push(v);
  }
  return { paths, todo };
}

export interface ContractScope {
  /** Absolute, existing repo paths declared by the contract (empty = no usable contract). */
  paths: string[];
  /** Repo names whose local_path is still a TODO placeholder (skipped, noted). */
  skippedTodo: string[];
  /** Declared local_paths that don't exist on this machine (skipped, noted). */
  skippedMissing: string[];
  /** The contract file that was read, or null when none was found. */
  contract: string | null;
}

/** Resolve the contract's declared repo paths against the contract's own repo root
 *  (the dir containing .coop/), keeping only paths that exist on this machine. */
export function contractReviewScope(cwd: string): ContractScope {
  const empty: ContractScope = { paths: [], skippedTodo: [], skippedMissing: [], contract: null };
  try {
    const file = findProjectYml(cwd);
    if (!file) return empty;
    const text = safeRead(file);
    if (!text) return { ...empty, contract: file };
    const { paths, todo } = contractRepoPaths(text);
    const base = resolve(file, "..", "..");
    const ok: string[] = [];
    const missing: string[] = [];
    for (const p of paths) {
      const abs = isAbsolute(p) ? p : resolve(base, p);
      if (existsSync(abs)) ok.push(abs);
      else missing.push(p);
    }
    return { paths: ok, skippedTodo: todo, skippedMissing: missing, contract: file };
  } catch {
    return empty; // scoping is an aid — never let it break a review call
  }
}

export interface TeConfig {
  enabled: boolean;
  exe: string;
  rules: string;
  models: string[];
}

export function contractTeConfig(text: string): TeConfig {
  const lines = text.split("\n");
  let exe = "", rules = "";
  let enabled = false;
  const models: string[] = [];
  
  let inTe = false;
  let inPbi = false;
  let inSm = false;

  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    const body = line.trim();
    if (!body || body.startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;

    if (indent === 2 && body.startsWith("tabular_editor_cli:")) { inTe = true; continue; }
    if (indent <= 2 && inTe && !body.startsWith("tabular_editor_cli:")) inTe = false;

    if (inTe) {
      if (body.startsWith("enabled:")) enabled = scalarValue(body.slice(body.indexOf(":") + 1)) === "true";
      if (body.startsWith("executable_path:")) exe = scalarValue(body.slice(body.indexOf(":") + 1));
      if (body.startsWith("bpa_rules_path:")) rules = scalarValue(body.slice(body.indexOf(":") + 1));
    }

    if (indent === 0 && body.startsWith("power_bi:")) { inPbi = true; continue; }
    if (indent === 0 && inPbi && !body.startsWith("power_bi:")) inPbi = false;

    if (inPbi && indent === 2 && body.startsWith("semantic_models:")) { inSm = true; continue; }
    if (inPbi && indent <= 2 && inSm && !body.startsWith("semantic_models:")) inSm = false;

    if (inSm && (body.startsWith("path:") || body.startsWith("- path:"))) {
      const v = scalarValue(body.substring(body.indexOf("path:") + 5));
      if (v && !/^TODO/i.test(v)) models.push(v);
    }
  }
  if (/^(null|~)$/i.test(rules)) rules = "";
  return { enabled, exe, rules, models };
}

function parseBpaOutput(stdout: string, legacy: boolean): any {
  const findings = [];
  const summary = { error: 0, warning: 0, info: 0 };

  if (!legacy) {
    const report = JSON.parse(stdout);
    // TE CLI 0.7.x: `findings` with `code`/`ruleName`/`severity`/`object`/`message` and a
    // `summary` of counts. Earlier previews: `results` with `ruleId`/`severityLabel`/`objectName`.
    if (report && Array.isArray(report.findings)) {
      if (!Number.isInteger(report.violations) || report.violations !== report.findings.length ||
          !Number.isInteger(report.ruleErrors) || report.ruleErrors < 0) {
        throw new Error("TE returned an invalid BPA JSON report.");
      }
      for (const item of report.findings) {
        const raw = String(item?.severity).toLowerCase();
        const severity = raw === "information" ? "info" : raw;
        if (!item || typeof item.code !== "string" || !item.code || typeof item.ruleName !== "string" ||
            typeof item.object !== "string" || !["error", "warning", "info"].includes(severity)) {
          throw new Error("TE returned an invalid BPA finding.");
        }
        const detail = typeof item.message === "string" ? item.message.trim() : "";
        findings.push({
          rule: item.code, severity, file: "", object: item.object,
          message: detail && detail !== item.ruleName ? `${item.ruleName}: ${detail}` : item.ruleName,
          ...(typeof item.objectPath === "string" && item.objectPath ? { objectPath: item.objectPath } : {}),
          ...(typeof item.objectType === "string" && item.objectType ? { objectType: item.objectType } : {}),
          ...(typeof item.category === "string" && item.category ? { category: item.category } : {}),
          ...(typeof item.fixable === "boolean" ? { fixable: item.fixable } : {}),
        });
        (summary as any)[severity]++;
      }
      const counts = report.summary;
      if (counts !== undefined) {
        // The envelope's own counts must agree with its findings, or the report is not whole.
        const expected = { errors: summary.error, warnings: summary.warning, info: summary.info, total: findings.length };
        if (!counts || typeof counts !== "object" ||
            Object.entries(expected).some(([k, v]) => counts[k] !== undefined && counts[k] !== v)) {
          throw new Error("TE returned a BPA JSON report whose summary does not match its findings.");
        }
      }
      return { findings, summary, ruleErrors: report.ruleErrors };
    }
    if (!report || !Array.isArray(report.results) ||
        !Number.isInteger(report.violations) || report.violations !== report.results.length ||
        !Number.isInteger(report.ruleErrors) || report.ruleErrors < 0) {
      throw new Error("TE returned an invalid BPA JSON report.");
    }
    for (const result of report.results) {
      const severity = String(result?.severityLabel).toLowerCase();
      if (!result || typeof result.ruleId !== "string" || typeof result.ruleName !== "string" ||
          typeof result.objectName !== "string" || !["error", "warning", "info"].includes(severity)) {
        throw new Error("TE returned an invalid BPA finding.");
      }
      findings.push({ rule: result.ruleId, severity, file: "", object: result.objectName, message: result.ruleName });
      (summary as any)[severity]++;
    }
    return { findings, summary, ruleErrors: report.ruleErrors };
  }
  
  const lines = stdout.split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = line.match(/^(.*?):\s*\[(.*?)\]\s*\((\w+)\)(?:\s+(.*))?$/);
    if (m) {
      const [, object, rule, sevRaw, message] = m;
      let severity = sevRaw.toLowerCase();
      if (!["error", "warning", "info"].includes(severity)) severity = "info";
      findings.push({
        rule: rule.trim(),
        severity,
        file: "", 
        object: object.trim(),
        message: (message || "").trim()
      });
      (summary as any)[severity]++;
    }
  }
  return { findings, summary };
}

/** `coop-data-doc build`'s error for a configured repo folder that doesn't exist. */
const MISSING_REPO_PATH = /Repo '([^']+)' path does not exist: (.+?)(?: \(configured in (.+)\))?\s*$/m;

/** Run `coop-data-doc build` and report the outcome. Returns true on exit 0. */
async function runBuild(pi: ExtensionAPI, ctx: any, outputDir?: string): Promise<boolean> {
  notify(ctx, "Building data docs… (this can take a moment on a large estate)", "info");
  let res: { stdout: string; stderr: string; code: number };
  try {
    res = await pi.exec("coop-data-doc", ["build"], { cwd: dataDocCwd(ctx.cwd), signal: ctx.signal });
  } catch (e: any) {
    notify(ctx, `Couldn't run coop-data-doc: ${errMsg(e)}. Is it installed? (coop install)`, "error");
    return false;
  }
  if (res.code === 0) {
    notify(ctx, `Data docs built ✓${outputDir ? `  (${outputDir})` : ""}. coop will use them for lineage.`, "info");
    return true;
  }
  const tail = (res.stderr || res.stdout || "").split("\n").filter(Boolean).slice(-3).join("  ");
  const missing = MISSING_REPO_PATH.exec(`${res.stderr || ""}\n${res.stdout || ""}`);
  if (missing && typeof ctx?.ui?.select === "function") {
    notify(ctx, `Build failed (exit ${res.code}): ${tail}`, "error");
    await offerMissingRepoFix(pi, ctx, missing[1], missing[2], missing[3] || join(ctx.cwd, DATADOC_CONFIG));
    return false;
  }
  notify(ctx, `Build failed (exit ${res.code}): ${tail}  — fix it, or re-run setup: coop data-doc setup`, "error");
  return false;
}

/** A build stopped on a missing repo folder: offer the two direct fixes (#102). */
async function offerMissingRepoFix(pi: ExtensionAPI, ctx: any, repo: string, path: string, configPath: string): Promise<void> {
  const RERUN = "Re-run setup (/setup-docs) and choose the right folder";
  const OPEN = `Open ${basename(configPath)} and fix the path`;
  const LATER = "Not now";
  const picked = await ctx.ui.select(`The ${repo} repo folder doesn't exist: ${path}. How do you want to fix it?`, [RERUN, OPEN, LATER]);
  if (picked === RERUN) await runSetupDocs(pi, ctx);
  else if (picked === OPEN) await editDataDocConfig(ctx, configPath);
  else notify(ctx, `When you're ready, run /setup-docs or fix the path in ${configPath}, then build with \`coop data-doc build\`.`, "info");
}

/** Open coop-data-doc.yml in Pi's editor (a text box in an RPC host) and save the edit. */
async function editDataDocConfig(ctx: any, configPath: string): Promise<void> {
  const before = safeRead(configPath);
  if (!before || typeof ctx?.ui?.editor !== "function") {
    notify(ctx, `Open ${configPath} in your editor, fix the repo path, then build with \`coop data-doc build\`.`, "info");
    return;
  }
  const edited = await ctx.ui.editor(`${configPath}: fix the repo path, then save`, before);
  if (edited === undefined || edited === null || String(edited) === before) {
    notify(ctx, `No changes saved to ${configPath}.`, "info");
    return;
  }
  try {
    const temp = `${configPath}.tmp-${process.pid}`;
    writeFileSync(temp, String(edited), "utf8");
    renameSync(temp, configPath);
  } catch (e: any) {
    notify(ctx, `Couldn't save ${configPath}: ${errMsg(e)}`, "error");
    return;
  }
  notify(ctx, `Saved ${configPath}. Build the docs with /start > Document the data sources I have, or \`coop data-doc build\`.`, "info");
}

/** /setup-docs and /start > Document never write coop-data-doc.yml into the home
 *  folder (the desktop shortcuts start coop there). Stop and say how to open coop
 *  in the project folder instead (#102). Returns true when it stopped. */
function stopInHomeFolder(ctx: any): boolean {
  const cwd = typeof ctx?.cwd === "string" ? ctx.cwd : "";
  if (!isHomeFolder(cwd)) return false;
  notify(ctx, [
    `coop didn't set up lineage docs: this session is open in your home folder (${resolve(cwd)}), and coop-data-doc.yml belongs in a project folder, so nothing was written.`,
    "Open coop in the project folder, then run /setup-docs (or /start > Document the data sources I have) again:",
    "- Terminal: cd \"<project folder>\", then run coop",
    "- coop chat window: click the folder name at the top of the window and choose the project folder",
  ].join("\n"), "warning");
  return true;
}

// --- JSONL wizard bridge ---------------------------------------------------
// When the installed coop-data-doc ships `setup --transport jsonl`, drive the
// REAL wizard from inside the agent: spawn it, forward each prompt through Pi's
// native dialogs, and stream the answers back. There is no duplicate wizard
// logic here — the terminal and in-agent flows share the one definition in
// coop-data-doc. Older versions stop with actionable upgrade guidance; there is
// deliberately no second, reduced questionnaire.

interface JsonlChoice {
  label: string;
  value: string;
  checked?: boolean;
}
interface JsonlPrompt {
  type: "prompt";
  id: string;
  kind: "text" | "path" | "confirm" | "select" | "checkbox";
  message: string;
  default?: unknown;
  choices?: JsonlChoice[];
}

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); }
  catch { return false; }
}

function nearestExistingDirectory(cwd: string, value: string): string {
  let current = resolve(cwd, expandHomePath(value || "."));
  while (!isDirectory(current)) {
    const parent = dirname(current);
    if (parent === current) return resolve(cwd);
    current = parent;
  }
  return current;
}

/** True when `candidate` (relative to `root`) is a folder strictly above `recorded`. */
export function isFolderAbove(root: string, candidate: string, recorded: string): boolean {
  const above = resolve(root, expandHomePath(candidate || "."));
  const below = resolve(root, expandHomePath(recorded || "."));
  if (samePath(above, below)) return false;
  const rel = relative(above, below);
  return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
}

function childDirectories(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || (entry.isSymbolicLink() && isDirectory(join(path, entry.name))))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch { return []; }
}

function displayPath(path: string, cwd: string): string {
  const rel = relative(cwd, path);
  return rel || ".";
}

/** A sibling Git checkout under `folder` (the session folder itself excluded). */
function hasNearbyRepo(folder: string, cwd: string): boolean {
  return childDirectories(folder).some((name) => {
    const path = join(folder, name);
    return !samePath(path, cwd) && existsSync(join(path, ".git"));
  });
}

/** Browse real folders with Pi's fuzzy selector. Typing filters the discovered
 *  children, Enter opens one, and the returned path is relative to the config
 *  folder where possible. Manual paste remains available as an escape hatch.
 *  A suggested folder that doesn't exist (coop-data-doc's `../pbi-repo`
 *  placeholder) is never an answer and never preselects a folder (#102): Enter
 *  opens "Type or paste the folder path" until the user opens a folder. Browsing
 *  starts beside the suggestion only when a real repo sits there, otherwise in
 *  the session folder, never the home folder's parent. */
export async function renderPathPrompt(ctx: any, p: JsonlPrompt): Promise<string | null> {
  const def = typeof p.default === "string" ? p.default : "";
  if (typeof ctx.ui?.select !== "function") {
    if (typeof ctx.ui?.input !== "function") return null;
    const raw = await ctx.ui.input(`${p.message}  ·  Enter = ${def || "(blank)"}`, def);
    if (raw === null || raw === undefined) return null;
    return String(raw).trim() || def;
  }

  const cwd = typeof ctx.cwd === "string" && ctx.cwd ? resolve(ctx.cwd) : process.cwd();
  const defaultAbs = resolve(cwd, expandHomePath(def || "."));
  const defaultExists = isDirectory(defaultAbs);
  const nearest = nearestExistingDirectory(cwd, def);
  let current = defaultExists || hasNearbyRepo(nearest, cwd) ? nearest : cwd;
  // Enter uses a folder only when it is the (existing) suggestion or one the user opened.
  let opened = defaultExists;
  const MANUAL = "⌨ Type or paste the folder path";

  for (;;) {
    const options: Array<{ label: string; path?: string }> = [];
    if (!opened) options.push({ label: MANUAL });
    options.push({ label: `✓ Use this folder: ${displayPath(current, cwd)}`, path: current });
    const parent = dirname(current);
    if (parent !== current) options.push({ label: `↑ Parent: ${displayPath(parent, cwd)}`, path: parent });
    for (const name of childDirectories(current)) {
      const path = join(current, name);
      options.push({ label: `📁 ${name}`, path });
    }
    if (opened) options.push({ label: MANUAL });

    const picked = await ctx.ui.select(`${p.message}  ·  Type to filter folders; Enter opens`, options.map((o) => o.label));
    if (picked === null || picked === undefined) return null;
    const selected = options.find((o) => o.label === picked);
    if (!selected) continue;
    if (selected.label === MANUAL) {
      if (typeof ctx.ui?.input !== "function") continue;
      const raw = await ctx.ui.input(p.message, defaultExists ? def : undefined);
      if (raw === null || raw === undefined) return null;
      const typed = String(raw).trim();
      if (typed) return typed;
      if (defaultExists) return def;
      continue; // nothing typed and no real suggestion: back to the folders
    }
    if (selected.label.startsWith("✓ ") && selected.path) {
      if (isAbsolute(def)) return selected.path;
      return relative(cwd, selected.path) || ".";
    }
    if (selected.path) { current = selected.path; opened = true; }
  }
}

/** Feature-detect `setup --transport jsonl` (cached per process). */
let jsonlSupported: boolean | null = null;
async function supportsJsonlTransport(pi: ExtensionAPI, ctx: any): Promise<boolean> {
  if (jsonlSupported !== null) return jsonlSupported;
  try {
    const res = await pi.exec("coop-data-doc", ["setup", "--help"], { cwd: ctx.cwd, signal: ctx.signal });
    jsonlSupported = /--transport/.test(`${res.stdout}\n${res.stderr}`);
  } catch {
    // Not installed (or not runnable) right now: say so, and probe again next
    // time rather than remembering "unsupported" for the whole process.
    return false;
  }
  return jsonlSupported;
}

/** Render one wizard prompt via Pi's native dialogs; return the answer (any JSON
 *  value) or null when the user cancelled (Esc). Exported for tests. */
export async function renderPrompt(ctx: any, p: JsonlPrompt): Promise<unknown> {
  if (p.kind === "confirm") {
    // Pi's confirm has no default: its TUI lists Yes first (Enter = Yes) and coop
    // web shows Yes as the first button. Render the wizard's default first
    // instead, so "Use it anyway?" (default No) answers No on Enter (#102).
    // Esc answers No, as Pi's confirm does.
    if (typeof p.default === "boolean" && typeof ctx.ui?.select === "function") {
      const picked = await ctx.ui.select(p.message, p.default ? ["Yes", "No"] : ["No", "Yes"]);
      return picked === "Yes";
    }
    if (typeof ctx.ui?.confirm !== "function") return null;
    return await ctx.ui.confirm("coop-data-doc setup", p.message);
  }
  if (p.kind === "select") {
    if (typeof ctx.ui?.select !== "function") return null;
    const choices = [...(p.choices || [])];
    if (typeof p.default === "string") {
      choices.sort((a, b) => Number(b.value === p.default) - Number(a.value === p.default));
    }
    const labels = choices.map((c) => c.label);
    const picked = await ctx.ui.select(p.message, labels);
    if (picked === null || picked === undefined) return null;
    const match = choices.find((c) => c.label === picked);
    return match ? match.value : picked;
  }
  if (p.kind === "checkbox") {
    if (typeof ctx.ui?.select !== "function") return null;
    return await askCheckbox(ctx, p);
  }
  if (p.kind === "path") return await renderPathPrompt(ctx, p);
  // text
  if (typeof ctx.ui?.input !== "function") return null;
  const def = typeof p.default === "string" ? p.default : "";
  const raw = await ctx.ui.input(`${p.message}  ·  Enter = ${def || "(blank)"}`, def);
  if (raw === null || raw === undefined) return null;
  return cleanAnswer(raw) || def;
}

/** Pi has no native multi-select: render a checkbox toggle loop over the wizard's
 *  authoritative choices. Returns the selected values, or null on cancel.
 *  Exported for tests. */
export async function askCheckbox(ctx: any, p: JsonlPrompt): Promise<string[] | null> {
  const choices = p.choices || [];
  if (!choices.length) return [];
  const selected = new Set(choices.filter((c) => c.checked).map((c) => c.value));
  const DONE = "✓ Done";
  const labelOf = (c: JsonlChoice): string => (selected.has(c.value) ? `☑ ${c.label}` : `☐ ${c.label}`);
  for (;;) {
    const options = [...choices.map(labelOf), DONE];
    const picked = await ctx.ui.select(p.message, options);
    if (picked === null || picked === undefined) return null; // Esc / cancel
    if (picked === DONE) return [...selected];
    const target = choices.find((c) => labelOf(c) === picked);
    if (target) {
      if (selected.has(target.value)) selected.delete(target.value);
      else selected.add(target.value);
    }
  }
}

/** What a completed setup reported beyond success; filled in by runJsonlSetup. */
export interface JsonlSetupOutcome {
  /** The wizard's reason the saved config can't build yet, when it said so. */
  notRunnable?: string;
}

/** Drive the authoritative JSONL wizard (lib/data-doc-setup.mjs), one prompt
 *  per Pi dialog. Terminal event and exit code must agree. */
export async function runJsonlSetup(_pi: ExtensionAPI, ctx: any, prefill: DataDocSetupPrefill = {}, outcome: JsonlSetupOutcome = {}): Promise<boolean> {
  let executable: string;
  try { executable = resolveDataDocExecutable(); }
  catch (e: any) { notify(ctx, errMsg(e), "error"); return false; }
  const selectedConfig = findDataDocConfig(ctx.cwd);
  const configBase = selectedConfig ? dirname(selectedConfig) : ctx.cwd;
  return await driveJsonlSetup({
    executable,
    cwd: ctx.cwd,
    env: process.env,
    prefill,
    outcome,
    ask: (prompt: JsonlPrompt) => renderPrompt({ ...ctx, cwd: configBase }, prompt),
    notify: (message: string, level: "info" | "warning" | "error") => notify(ctx, message, level),
  });
}

/**
 * After a completed /setup-docs (master plan DR1): the lineage docs live beside
 * the committed project file, in the client home repository when the client has
 * several repositories. When the output folder is inside that repository and it
 * has no check workflow yet, offer coop's template so `coop-data-doc check` runs
 * in its CI. coop writes the file; a human commits it with the docs.
 */
/** A Python tool's pin from config/release-manifest.json (the one pin list). */
function manifestPythonPin(name: string): string {
  const root = process.env.COOP_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const manifest = JSON.parse(readFileSync(join(root, "config", "release-manifest.json"), "utf8"));
  const pin = manifest?.python_tools?.[name];
  if (typeof pin !== "string" || !/^\d+\.\d+\.\d+$/.test(pin)) throw new Error(`release manifest has no python_tools.${name} pin`);
  return pin;
}

async function offerDataDocsCi(ctx: any): Promise<void> {
  const contract = findProjectContract(ctx.cwd);
  const configPath = findDataDocConfig(ctx.cwd);
  if (!contract || !configPath) return;
  const root = resolve(contract, "..", "..");
  if (!existsSync(join(root, ".git"))) return;
  const outputDir = resolveRel(dirname(configPath), parseExisting(safeRead(configPath)).outputDir || DEFAULT_OUTPUT_DIR);
  const rel = relative(root, outputDir).replace(/\\/g, "/");
  if (rel.startsWith("..") || isAbsolute(rel)) return; // built elsewhere: not this repository's docs
  // The workflow runs a bare `coop-data-doc check` at the repository root, so it
  // needs the config there too; a config saved in a source repository beside it
  // (setup run from there) would only give CI "No coop-data-doc.yml found".
  const configRel = relative(root, dirname(configPath)).replace(/\\/g, "/");
  if (configRel !== "") return;
  const workflow = join(root, ".github", "workflows", "data-docs-check.yml");
  if (existsSync(workflow)) return;
  const template = join(HOME_TEMPLATE_DIR, "github-workflow-data-docs-check.yml");
  if (!existsSync(template)) return;
  const addCi = await askConfirm(ctx, "Lineage docs CI", `Add coop's check workflow to ${root} (.github/workflows/data-docs-check.yml runs coop-data-doc check on every push, so docs older than the source fail there)?`);
  if (!addCi) return;
  try {
    mkdirSync(dirname(workflow), { recursive: true });
    // The template carries `coop-data-doc==<version>`; the pin comes from the
    // manifest at copy time, so the committed template never goes stale.
    writeFileSync(workflow, safeRead(template).replace("coop-data-doc==<version>", `coop-data-doc==${manifestPythonPin("coop-data-doc")}`), "utf8");
    notify(ctx, `Wrote ${workflow}. Commit it with the docs (coop shares only .coop/project.yml on its own).`, "info");
  } catch (e: any) {
    notify(ctx, `Could not write the workflow: ${errMsg(e)}`, "warning");
  }
}

/** Run the one authoritative coop-data-doc wizard; no local fallback exists. */
async function runQuickSetup(pi: ExtensionAPI, ctx: any, prefill: DataDocSetupPrefill): Promise<boolean> {
  if (!(await supportsJsonlTransport(pi, ctx))) {
    notify(ctx, jsonlSupported === false
      ? "Your coop-data-doc does not support the native JSONL setup wizard. Run `coop update` (requires coop-data-doc 1.1.1+), then retry /setup-docs."
      : "coop-data-doc could not run. Is it installed? Run `coop install`, then retry /setup-docs.", "error");
    return false;
  }
  const outcome: JsonlSetupOutcome = {};
  const ok = await runJsonlSetup(pi, ctx, { ...dataDocPrefillFromProject(dirname(findDataDocConfig(ctx.cwd) || join(ctx.cwd, DATADOC_CONFIG))), ...prefill }, outcome);
  if (ok) {
    // an sqlsc scripts folder with Dependencies.json: check lineage against it
    try {
      const configPath = findDataDocConfig(ctx.cwd);
      const linked = configPath ? await linkCatalogDependencies({ executable: resolveDataDocExecutable(), configPath }) : "";
      if (linked) notify(ctx, linked, "info");
    } catch (e: any) { notify(ctx, `Dependency list not linked: ${errMsg(e)}`, "warning"); }
    try { await offerDataDocsCi(ctx); } catch (e: any) { notify(ctx, `Lineage docs CI not offered: ${errMsg(e)}`, "warning"); }
  }
  if (ok && outcome.notRunnable !== undefined) {
    // A saved config that can't build is a warning, never an automatic build (#102).
    const reason = outcome.notRunnable || "the saved config doesn't validate";
    notify(ctx, `Not building yet: ${reason}. Run /setup-docs again and choose a folder that exists (or fix the path in ${DATADOC_CONFIG}), then build with \`coop data-doc build\`.`, "warning");
    return ok;
  }
  if (ok) {
    if (await askConfirm(ctx, "Build now?", "Build the lineage docs now? (you can also run `coop data-doc build` later)")) await runBuild(pi, ctx);
    else notify(ctx, "Build them whenever you're ready with `coop data-doc build`.", "info");
  }
  return ok;
}

// --- Lineage docs from the live dev database (coop-data-doc `snapshot`) ---------
// For a client whose SQL is not in a repository. lib/live_docs.py resolves the
// project file's dev targets (same identity pinning as every dev read) and runs
// the pinned coop-data-doc's read-only catalog snapshot into ./live/<source>
// beside coop-data-doc.yml; the docs are then built from those files. Dev only.

/** How old a live snapshot may get before coop refreshes it when a session starts. */
export const LIVE_DOCS_MAX_AGE_DAYS = 7;
const LIVE_FILES = "SQL files in a folder (a repository)";
const LIVE_DEV = `The live dev database (read-only; coop refreshes it when it is over ${LIVE_DOCS_MAX_AGE_DAYS} days old)`;

// hasLiveSources and hasDevSqlTarget live in lib/data-doc-setup.mjs: the window's
// Docs pane asks the same two questions before it offers the live choice.

/** One line per source for the person: what was read, what was skipped and why. */
export function liveDocsSummary(details: any): string {
  const rows: any[] = Array.isArray(details?.sources) ? details.sources : [];
  const part = (row: any): string => {
    if (row.state === "taken") {
      const counts = Object.keys(row.objects || {}).sort().map((key) => `${row.objects[key]} ${key}`).join(", ") || "no objects";
      const unread = row.unread ? `; ${row.unread} could not be read with this sign-in` : "";
      return `${row.name}: ${counts}${unread}`;
    }
    if (row.state === "fresh") return `${row.name}: up to date (${row.age_days} day(s) old)`;
    if (row.state === "not_a_dev_target") return `${row.name}: skipped, it is not a dev target of .coop/project.yml`;
    if (row.state === "tool_timeout") return `${row.name}: the read did not finish in time`;
    return `${row.name}: the read failed (run \`coop data-doc snapshot ${row.name}\` in a shell for the reason)`;
  };
  return rows.map(part).join("; ");
}

/** What changed in dev since the previous read, one clause per source that had
 *  one to compare with: `dev since 2026-11-17: added dbo.a (table); changed …`.
 *  At most five names per group, then "and N more"; the full list is in
 *  live/dev-changes.md. Empty when no source was compared (a first read). */
export function liveDocsChanges(details: any): string {
  const rows: any[] = Array.isArray(details?.sources) ? details.sources : [];
  const few = (names: string[]): string => names.length <= 5 ? names.join(", ") : `${names.slice(0, 5).join(", ")} and ${names.length - 5} more`;
  const parts: string[] = [];
  let file = "";
  for (const row of rows) {
    if (row.state !== "taken" || !row.changes || typeof row.changes !== "object") continue;
    const since = String(row.since || "").slice(0, 10);
    const groups = (["added", "changed", "removed"] as const)
      .filter((word) => Array.isArray(row.changes[word]) && row.changes[word].length)
      .map((word) => `${word} ${few(row.changes[word].map(String))}`);
    parts.push(`${row.name}${since ? ` since ${since}` : ""}: ${groups.length ? groups.join("; ") : "nothing changed"}`);
    if (row.changes_file) file = String(row.changes_file);
  }
  if (!parts.length) return "";
  return `What changed in dev: ${parts.join(". ")}.${file ? ` Full list: ${file}.` : ""}`;
}

function liveDocsFailure(details: any): string {
  const state = String(details?.state || "internal_error");
  if (state === "tool_unavailable") return "coop-data-doc is not installed (run coop update).";
  if (state === "no_dev_target") return "there is no dev SQL target. Add a dev SQL target in Project > SQL targets (or /setup-project).";
  if (state === "dev_is_prod") return "the dev SQL target points at production, so nothing was read. Point the dev target at a dev database in Project > SQL targets (or /setup-project).";
  if (state === "config_not_written") return "the installed coop-data-doc did not accept live sources (coop update installs the pinned one).";
  return `${state}.${sqlStateHint(details)}`;
}

/** `live/` holds one teammate's copy of the dev definitions, rewritten weekly:
 *  keep it out of the repository (each coop reads its own). The helper
 *  (lib/live_docs.py) writes the same file before its first snapshot; this is
 *  the second guard, after a read. */
function ignoreLiveFolder(configPath: string): void {
  try {
    const folder = join(dirname(configPath), "live");
    const ignore = join(folder, ".gitignore");
    // Only a real folder (never through a link or junction: the `*` would land in a
    // folder coop did not name), and create-new: whatever is at that name stays.
    if (!lstatSync(folder).isDirectory()) return;
    try { lstatSync(ignore); return; } catch { /* missing: write it */ }
    writeFileSync(ignore, "*\n", { encoding: "utf8", flag: "wx" });
  } catch { /* best effort */ }
}

/** The helper could not write `live/.gitignore` (its `live_ignore: "not_written"`): one line, nothing stops. */
function warnLiveIgnore(ctx: any, out: any): void {
  if (out?.live_ignore === "not_written") notify(ctx, "coop could not write live/.gitignore; add a .gitignore holding `*` to the live folder yourself so the dev definitions are never committed.", "warning");
}

/** /setup-docs, the live choice: write the dev targets as live sources, read them
 *  once, then hand over to the wizard with the SQL folder already answered. */
async function setUpLiveDocs(pi: ExtensionAPI, ctx: any, ymlPath: string): Promise<boolean> {
  notify(ctx, "Reading the dev database's object definitions (read-only, no data rows)…", "info");
  const setup = await runFabricSqlHelper({ command: "setup", config: ymlPath }, ctx.signal, ctx.cwd, "live_docs.py");
  if (!setup?.ok) {
    notify(ctx, `Live docs not set up: ${liveDocsFailure(setup)}`, "error");
    return false;
  }
  warnLiveIgnore(ctx, setup);
  const read = await runFabricSqlHelper({ command: "refresh", config: ymlPath }, ctx.signal, ctx.cwd, "live_docs.py");
  ignoreLiveFolder(ymlPath);
  // Said once: the refresh finds the same folder setup could not write.
  if (setup?.live_ignore !== "not_written") warnLiveIgnore(ctx, read);
  if (!read?.taken) {
    notify(ctx, `The dev database was not read: ${Array.isArray(read?.sources) && read.sources.length ? liveDocsSummary(read) : liveDocsFailure(read)}`, "error");
    return false;
  }
  notify(ctx, `Read from dev: ${liveDocsSummary(read)}. The wizard now asks the rest (Power BI folder, layers).`, read.state === "ok" ? "info" : "warning");
  return await runQuickSetup(pi, ctx, parseExisting(safeRead(ymlPath)));
}

/** Session start: refresh a live snapshot older than LIVE_DOCS_MAX_AGE_DAYS and
 *  rebuild the docs, in the background. A fresh snapshot costs one file read per
 *  source and no sign-in. Silent unless something was refreshed or a read failed. */
const liveRefreshStarted = new Set<string>();
async function refreshLiveDocs(pi: ExtensionAPI, ctx: any): Promise<void> {
  const ymlPath = findDataDocConfig(ctx.cwd);
  if (!ymlPath || liveRefreshStarted.has(ymlPath) || !hasLiveSources(safeRead(ymlPath))) return;
  liveRefreshStarted.add(ymlPath);
  const out = await runFabricSqlHelper({ command: "refresh", config: ymlPath, max_age_days: LIVE_DOCS_MAX_AGE_DAYS }, undefined, ctx.cwd, "live_docs.py");
  // A clone whose live/ could not take its .gitignore: said here too, once per config.
  warnLiveIgnore(ctx, out);
  if (!out?.taken) {
    // nothing due, or no sign-in in this session: say nothing unless a read was tried and failed
    if (Array.isArray(out?.sources) && out.sources.some((row: any) => row.state !== "fresh")) notify(ctx, `Lineage docs were not refreshed from dev: ${liveDocsSummary(out)}`, "warning");
    return;
  }
  await rebuildAfterLiveRead(pi, ctx, ymlPath, out);
}

/** `/setup-docs refresh` (and the window's "Refresh from dev" button): read the
 *  dev database again now, whatever the snapshot's age, and rebuild the docs. */
async function refreshLiveDocsNow(pi: ExtensionAPI, ctx: any): Promise<boolean> {
  const ymlPath = findDataDocConfig(ctx.cwd);
  if (!ymlPath || !hasLiveSources(safeRead(ymlPath))) {
    notify(ctx, "These docs do not come from a live dev database, so there is nothing to refresh. /setup-docs sets that up; `coop data-doc build` rebuilds docs made from files.", "warning");
    return false;
  }
  notify(ctx, "Reading the dev database's object definitions again (read-only, no data rows)…", "info");
  const out = await runFabricSqlHelper({ command: "refresh", config: ymlPath }, ctx.signal, ctx.cwd, "live_docs.py");
  warnLiveIgnore(ctx, out);
  if (!out?.taken) {
    notify(ctx, `The dev database was not read: ${Array.isArray(out?.sources) && out.sources.length ? liveDocsSummary(out) : liveDocsFailure(out)}`, "error");
    return false;
  }
  return await rebuildAfterLiveRead(pi, ctx, ymlPath, out);
}

async function rebuildAfterLiveRead(pi: ExtensionAPI, ctx: any, ymlPath: string, out: any): Promise<boolean> {
  ignoreLiveFolder(ymlPath);
  let built = false;
  try {
    const res = await pi.exec("coop-data-doc", ["build", "--non-interactive"], { cwd: dirname(ymlPath) });
    built = res.code === 0;
  } catch { /* reported below */ }
  notify(ctx, built
    ? `Lineage docs refreshed from the dev database (${liveDocsSummary(out)}).`
    : `The dev database was read (${liveDocsSummary(out)}) but the docs did not rebuild; run \`coop data-doc build\`.`, built ? "info" : "warning");
  const changes = liveDocsChanges(out);
  if (changes) notify(ctx, changes, "info");
  return built;
}

/** What `/setup-docs <word>` asks for: `live` goes straight to the live dev
 *  database, `refresh` reads dev again and rebuilds; anything else is the wizard. */
export function setupDocsMode(args: unknown): "live" | "refresh" | "" {
  const word = String(args ?? "").trim().toLowerCase();
  return word === "live" || word === "refresh" ? word : "";
}

/** /setup-docs: run (or re-run) the wizard for this folder, prefilled from its config. */
async function runSetupDocs(pi: ExtensionAPI, ctx: any, mode: "live" | "refresh" | "" = ""): Promise<boolean> {
  if (stopInHomeFolder(ctx)) return false;
  if (mode === "refresh") return await refreshLiveDocsNow(pi, ctx);
  const ymlPath = findDataDocConfig(ctx.cwd) || join(ctx.cwd, DATADOC_CONFIG);
  if (mode === "live") {
    if (!hasDevSqlTarget(ctx.cwd)) {
      notify(ctx, "The project file names no dev SQL target, so there is no dev database to read. /setup-project adds one.", "warning");
      return false;
    }
    return await setUpLiveDocs(pi, ctx, ymlPath);
  }
  // A project with a dev SQL target can document it straight from the database.
  if (typeof ctx?.ui?.select === "function" && hasDevSqlTarget(ctx.cwd)) {
    const live = hasLiveSources(safeRead(ymlPath));
    const picked = await ctx.ui.select("Where does the SQL for these docs come from?", live ? [LIVE_DEV, LIVE_FILES] : [LIVE_FILES, LIVE_DEV]);
    if (picked === undefined || picked === null) return false;
    if (picked === LIVE_DEV) return await setUpLiveDocs(pi, ctx, ymlPath);
  }
  const prefill = existsSync(ymlPath) ? parseExisting(safeRead(ymlPath)) : {};
  return await runQuickSetup(pi, ctx, prefill);
}

// --- Project contract wizard (.coop/project.yml) ----------------------------
// The one project wizard (the window's Project pane runs the same code): newcomers
// discover it from the startup menu or /setup-project, and existing contracts can be safely edited
// without replacing fields the wizard does not own. The text patcher deliberately
// touches only scalar paths exposed below; comments, custom sections, policies,
// and future/unknown keys stay byte-for-byte intact.
export interface ProjectRepositorySettings {
  name: string;
  description: string;
  role: "sql" | "powerbi" | "mixed" | "generic";
  localPath: string;
  remoteName: string;
  defaultBranch: string;
  isNew?: boolean;
}

export interface ProjectWizardSettings {
  organization: string;
  client: string;
  timezone: string;
  defaultBranch: string;
  repositories: ProjectRepositorySettings[];
  fabricEnabled: boolean;
  powerBiEnabled?: boolean;
  tenantId: string;
  fabricWorkspaceName: string;
  fabricWorkspaceId: string;
  sqlEndpointItemType?: string;
  sqlEndpointItemName?: string;
  sqlEndpointItemId?: string;
  sqlEndpointPropertiesId?: string;
  powerBiWorkspaceName: string;
  powerBiWorkspaceId: string;
  tabularEditorEnabled: boolean;
  tabularEditorPath: string;
  bpaRulesPath: string;
  /** sql_targets.dev (master plan SQ1): blank kind = no sql_targets block. */
  sqlTargetKind: string;
  sqlTargetServer: string;
  sqlTargetDatabase: string;
  /** fabric.layout and power_bi.table_mapping (master plan C2). */
  fabricLayout?: string;
  tableMappingRule?: string;
  tableMappingSchema?: string;
  /** warehouse_manager (the Schema Manager block the add-silver-columns skill reads). */
  warehouseManagerEnabled?: boolean;
  warehouseManagerPlatform?: string;
  tableMappingPrefix?: string;
}

/** The declared mapping of the contract above `cwd`, or an undeclared one. */
function contractTableMapping(cwd: string): ReturnType<typeof tableMappingFromContract> {
  const contract = findProjectContract(cwd);
  return tableMappingFromContract(contract ? safeRead(contract) : "");
}

export interface DailyLogRequirement {
  contractPath: string;
  projectRoot: string;
  logPath: string;
  displayPath: string;
  date: string;
  timezone: string;
}

function dateInTimezone(now: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const value = (type: string) => parts.find((part) => part.type === type)?.value || "";
    const year = value("year"), month = value("month"), day = value("day");
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    /* invalid timezone: fall back to the workstation's local date */
  }
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Resolve today's required daily-log file from the nearest project contract. */
export function requiredDailyLog(cwd: string, now = new Date()): DailyLogRequirement | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    const text = safeRead(contractPath);
    if (!boolValue(projectYamlScalar(text, ["logging", "require_task_log"]), false)) return null;
    const projectRoot = resolve(contractPath, "..", "..");
    const timezone = projectYamlScalar(text, ["profile", "timezone"])
      || Intl.DateTimeFormat().resolvedOptions().timeZone
      || "UTC";
    const date = dateInTimezone(now, timezone);
    const template = projectYamlScalar(text, ["logging", "daily_log_path"])
      || "docs/agent/logs/daily/{yyyy-mm-dd}.md";
    const rendered = template
      .replace(/\{yyyy-mm-dd\}/gi, date)
      .replace(/YYYY-MM-DD/g, date);
    const logPath = isAbsolute(rendered) ? resolve(rendered) : resolve(projectRoot, rendered);
    // Shown to the model, whose write tool resolves a relative path against the
    // folder coop runs in, not the project root: relative only when the log is
    // inside that folder, else the full path. A path relative to the project root
    // made coop write `docs/agent/logs/daily` inside whichever repository it was
    // started in (a SQL repository beside the client home repository, row LG1).
    const rel = relative(resolve(cwd), logPath);
    const displayPath = (!rel.startsWith("..") && !isAbsolute(rel) ? rel || basename(logPath) : logPath)
      .replace(/\\/g, "/");
    return { contractPath, projectRoot, logPath, displayPath, date, timezone };
  } catch {
    return null; // contract guidance must never break an agent turn
  }
}

/** Per-turn instruction injected when logging.require_task_log is enabled. */
export function dailyLogSystemInstruction(requirement: DailyLogRequirement): string {
  return [
    "Cooptimize required daily-log postcondition:",
    "The nearest .coop/project.yml sets logging.require_task_log: true.",
    "For meaningful project work in this turn—implementation or configuration changes, source/docs edits, reviews, validation, generated documentation, or decisions/open questions—the daily log is a NON-SKIPPABLE completion postcondition.",
    `At the first point meaningful work must be logged, explicitly use the daily-logger skill and check whether ${requirement.displayPath} exists. If absent, create it from the daily-logger template with the first entry; if present, append without overwriting prior entries.`,
    "Do not check for or create the log at startup, and do not create it for ordinary read-only Q&A or status work.",
    "The contract flag is standing authorization for this log append, so do not ask again merely to update the log. Do not log ordinary read-only Q&A or status checks, and respect an explicit user request to skip logging for a particular task.",
    "Never put secrets in the log. Logging does not authorize git commit or push.",
  ].join(" ");
}

export type DailyLogToolEffect = "none" | "meaningful" | "log";

function shellMentionsPath(command: string, cwd: string, logPath: string): boolean {
  const normalized = command.replace(/\\/g, "/");
  const absolute = resolve(logPath).replace(/\\/g, "/");
  const rel = relative(cwd, logPath).replace(/\\/g, "/");
  return normalized.includes(absolute) || (rel && normalized.includes(rel.replace(/^\.\//, "")));
}

/** Deliberate per-task escape hatch; avoid broad matches such as "didn't log". */
export function dailyLogOptOut(prompt: string): boolean {
  return /\b(?:do not|don't|dont)\s+(?:(?:write|update|append|create)\s+(?:to\s+)?(?:the\s+)?(?:daily\s+)?log|log\s+(?:this(?:\s+(?:task|work|one))?|the\s+task|anything))\b/i.test(prompt)
    || /\bskip\s+(?:the\s+)?(?:daily\s+)?(?:log|logging)\b/i.test(prompt)
    || /\b(?:no|without)\s+(?:a\s+|the\s+)?(?:daily\s+)?log\b/i.test(prompt);
}

/** Classify successful tool calls for the quiet end-of-task logging verifier. */
export function dailyLogToolEffect(toolName: string, input: Record<string, unknown>, cwd: string, logPath: string): DailyLogToolEffect {
  if (toolName === "edit" || toolName === "write") {
    const rawPath = typeof input.path === "string" ? input.path.replace(/^@/, "") : "";
    if (!rawPath) return "none";
    const target = resolve(cwd, expandHomePath(rawPath));
    return samePath(target, logPath) ? "log" : "meaningful";
  }
  if (toolName === "bpa_review") return "meaningful";
  if (toolName === "data_doc") return input.command === "lineage" || input.command === "impact" ? "none" : "meaningful";
  if (toolName === "bash" || toolName === "powershell") {
    const command = typeof input.command === "string" ? input.command : "";
    if (!command) return "none";
    const mayWrite = /(?:apply_patch|(?:^|[;&|]\s*)(?:sed\s+-i|perl\s+-pi|tee|touch|cp|mv)\b|(?:^|\s)(?:>|>>)(?:\s|$))/i;
    if (shellMentionsPath(command, cwd, logPath) && mayWrite.test(command)) return "log";
    const mutationOrValidation = /(?:apply_patch|(?:^|[;&|]\s*)(?:sed\s+-i|perl\s+-pi|tee|touch|mkdir|cp|mv)\b|(?:^|\s)(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|\bpytest\b|\bdotnet\s+test\b|\bbash\s+tests\/|\bscripts\/check[^\s]*|\bgit\s+(?:commit|push)\b|(?:^|\s)(?:>|>>)(?:\s|$))/i;
    return mutationOrValidation.test(command) ? "meaningful" : "none";
  }
  return "none";
}

function fileMtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

async function chooseRole(ctx: any, label: string, current: ProjectRepositorySettings["role"]): Promise<ProjectRepositorySettings["role"] | null> {
  if (typeof ctx.ui?.select !== "function") return null;
  const choices = [
    { label: "SQL / Warehouse", value: "sql" as const },
    { label: "Power BI / Semantic models", value: "powerbi" as const },
    { label: "SQL + Power BI / mixed", value: "mixed" as const },
    { label: "General project", value: "generic" as const },
  ];
  const ordered = [...choices.filter((c) => c.value === current), ...choices.filter((c) => c.value !== current)];
  const picked = await ctx.ui.select(label, ordered.map((c) => c.label));
  if (picked === null || picked === undefined) return null;
  return ordered.find((c) => c.label === picked)?.value || current;
}

async function editRepository(ctx: any, root: string, repo: ProjectRepositorySettings, askName: boolean): Promise<ProjectRepositorySettings | null> {
  let name = repo.name;
  if (askName) {
    const raw = await askText(ctx, "Repository short name", name);
    if (raw === null) return null;
    name = repositoryShortName(raw, name);
  }
  const description = await askText(ctx, `${name}: description`, repo.description);
  if (description === null) return null;
  const role = await chooseRole(ctx, `${name}: what kind of repository is this?`, repo.role);
  if (role === null) return null;
  let localPath = await renderPathPrompt({ ...ctx, cwd: root }, {
    type: "prompt", id: `repo-${name}`, kind: "path", message: `${name}: choose its local folder`, default: repo.localPath,
  });
  if (localPath === null) return null;
  // The picker opens at the nearest existing folder when the recorded one is
  // missing, so one Enter too many turns `../fabric` into `..`. A folder above
  // the recorded one never replaces it silently.
  if (!askName && localPath !== repo.localPath && isFolderAbove(root, localPath, repo.localPath)) {
    const replace = await askConfirm(ctx, `${name}: local folder`,
      `${name}'s folder is recorded as ${repo.localPath}; the picker chose ${localPath}, a folder above it. Replace it? No keeps ${repo.localPath}.`);
    if (!replace) localPath = repo.localPath;
  }
  // A new repository's remote is "origin"; the question is asked only when an
  // entry on file is edited.
  let remoteName: string | null = repo.remoteName;
  if (!askName) remoteName = await askText(ctx, `${name}: Git remote name`, repo.remoteName);
  if (remoteName === null) return null;
  const defaultBranch = await askText(ctx, `${name}: default branch`, repo.defaultBranch);
  if (defaultBranch === null) return null;
  return { ...repo, name, description, role, localPath, remoteName, defaultBranch };
}

export const PROJECT_WIZARD_PARTS: ReadonlyArray<[string, string]> = [
  ["project", "Project details (client, timezone, branch)"],
  ["repositories", "Repositories"],
  ["fabric", "Microsoft Fabric"],
  ["powerbi", "Power BI"],
  ["sql", "SQL targets and schema compare"],
  ["tabular", "Tabular Editor"],
  ["manager", "Schema Manager"],
];
export const PROJECT_WIZARD_EVERYTHING = "Everything, one question at a time";

/** Native UI project setup/edit flow. Returns true only after a contract write. */
export async function runProjectWizard(pi: ExtensionAPI, ctx: any): Promise<boolean> {
  if (!ctx.hasUI || typeof ctx.ui?.input !== "function" || typeof ctx.ui?.confirm !== "function") {
    notify(ctx, "Project setup needs an interactive Coop UI: run /setup-project in the terminal coop, or use the coop window's Project pane.", "warning");
    return false;
  }
  let existing = findProjectYml(ctx.cwd);
  // C1 (the shared project file design): one committed contract per client, in
  // a repository the team clones. Before offering to create one, check whether
  // the team already has it on origin ("Get the team's project file").
  if (!existing) {
    const got = await offerTeamContract(ctx);
    if (got) existing = findProjectYml(ctx.cwd);
  }
  // An existing contract (above cwd, or in the client home repository beside
  // it) is edited in place, never shadowed by a second copy; a new one goes in
  // this repository, or in the client home repository beside several.
  let where = proposeContractRoot(ctx.cwd, { existing });
  const original = existing ? safeRead(existing) : "";
  const title = existing ? "Edit this Coop project" : "Set up this Coop project";
  notify(ctx, `${title}. Press Esc at any prompt to cancel without changing files.`, "info");
  notify(ctx, contractLocationNote(where), "info");
  let root = where.root;
  let settings = parseProjectWizardSettings(original, root);

  // An existing file: pick the one part to change, and every other part stays
  // as the file has it (the window's Project pane has the same parts). A new
  // file, or a UI with no picker, goes through all of them.
  let only: string | null = null;
  if (existing && typeof ctx.ui?.select === "function") {
    const picked = await ctx.ui.select("What do you want to change?", [...PROJECT_WIZARD_PARTS.map(([, text]) => text), PROJECT_WIZARD_EVERYTHING]);
    if (picked === null || picked === undefined) return false;
    only = PROJECT_WIZARD_PARTS.find(([, text]) => text === picked)?.[0] ?? null;
  }
  const want = (part: string) => only === null || only === part;

  // The one onboarding question the launch no longer asks (master plan FR1): the
  // name coop calls the user by. Asked only while the local profile is missing;
  // Enter on a blank answer skips it, and it is never written into project.yml.
  // No name from the per-user file or the machine-level one (master plan P1).
  if (want("project") && !effectiveProfile().profile) {
    const name = await askText(ctx, "What should coop call you? (your local profile, not the project)", "");
    if (name === null) return false;
    if (name) {
      const saved = saveUserProfileName(name);
      if (saved) notify(ctx, `Saved your profile name (${saved}). Coop will use it from the next session.`, "info");
      else notify(ctx, PROJECT_MESSAGES.profileName, "warning");
    }
  }

  let { organization, client, timezone, defaultBranch } = settings;
  if (want("project")) {
    const answers: Array<string | null> = [];
    for (const [label, current] of [["Organization", organization], ["Client / engagement", client], ["Timezone", timezone], ["Project default branch", defaultBranch]]) {
      const answer = await askText(ctx, label, current);
      if (answer === null) return false;
      answers.push(answer);
    }
    [organization, client, timezone, defaultBranch] = answers as string[];
  }
  settings.organization = organization;
  settings.client = client;
  settings.timezone = timezone;
  settings.defaultBranch = defaultBranch;

  if (!existing && where.kind === "home-repo") {
    // The client home repository is named after the client, so it is proposed
    // only now; No keeps the project file in this repository alone.
    const named = proposeContractRoot(ctx.cwd, { existing: null, client: client || basename(where.parent) });
    const fallback = proposeContractRoot(ctx.cwd, { existing: null, repository: true });
    const useHome = await askConfirm(ctx, "Where the project file goes", `Create the client home repository ${named.root} beside ${named.repos.join(", ")} (a small private repository the whole team clones: the project file, the lineage docs, the catalog snapshot and the client's prompts and skills) and put .coop/project.yml there?\n\nChoose No to keep it at ${fallback.root}, for this repository only.`);
    where = useHome ? named : fallback;
    root = where.root;
    const carried = settings;
    settings = parseProjectWizardSettings(original, root);
    Object.assign(settings, { organization: carried.organization, client: carried.client, timezone: carried.timezone, defaultBranch: carried.defaultBranch });
    if (useHome) settings.repositories = siblingRepositoryEntries(where.repos, defaultBranch);
  }

  if (!existing) {
    const hasLocalSource = await askConfirm(
      ctx,
      "Local source folders",
      "Do you have any local SQL, warehouse, Power BI, or project source folders to connect now? Choose No to start in discovery mode; you can add them later with /setup-project.",
    );
    if (!hasLocalSource) settings.repositories = [];
  }

  if (want("repositories")) {
  const editedRepos: ProjectRepositorySettings[] = [];
  for (const repo of settings.repositories) {
    const shouldEdit = repo.isNew || await askConfirm(ctx, `Repository: ${repo.name}`, `Edit ${repo.name}'s path, role, and branch?`);
    if (!shouldEdit) { editedRepos.push(repo); continue; }
    const edited = await editRepository(ctx, root, repo, Boolean(repo.isNew));
    if (!edited) return false;
    editedRepos.push(edited);
  }
  while (await askConfirm(ctx, "Repositories", "Add another repository to this project?")) {
    const seed: ProjectRepositorySettings = {
      name: `repo${editedRepos.length + 1}`,
      description: "Project source and docs",
      role: "generic",
      localPath: ".",
      remoteName: "origin",
      defaultBranch,
      isNew: true,
    };
    const added = await editRepository(ctx, root, seed, true);
    if (!added) return false;
    if (editedRepos.some((r) => r.name === added.name)) {
      notify(ctx, PROJECT_MESSAGES.repoName(added.name), "error");
      continue;
    }
    editedRepos.push(added);
  }
  settings.repositories = editedRepos;
  }

  // The install-time client platform only shapes the question; the answer (and
  // the contract it writes) decides per repository.
  const platform = clientPlatform();
  const platformHint = platform === "azure_sql"
    ? " This machine is set up as an Azure SQL client, so No is the usual answer."
    : platform === "both" || platform === "fabric"
      ? ` This machine is set up as a ${platform === "both" ? "Fabric and Azure SQL" : "Fabric"} client.`
      : "";
  // Two answers (2026-10-26): the Fabric side (Warehouse / Lakehouse, the SQL
  // endpoint) and the Power BI side (workspace, table mapping). A Power BI-only
  // client on Pro or PPU workspaces answers No / Yes and gets no empty fabric:
  // block, which would make the Warehouse target invalid.
  if (want("fabric")) settings.fabricEnabled = await askConfirm(ctx, "Microsoft Fabric", `Does this project use Microsoft Fabric (a Warehouse, Lakehouse or SQL database)?${platformHint}`);
  // Fabric ids are looked up by name from the Azure sign-in the launch already
  // made (lib/fabric-discovery.mjs): each id question proposes what the name
  // resolves to, and a name typed where an id is asked resolves too. Without
  // az, a sign-in or a network, the questions keep their typed answers.
  const makeDiscovery = (tenant: string) => fabricDiscovery({
    exec: typeof pi?.exec === "function" ? (command: string, args: string[], options: any) => pi.exec(command, args, { ...options, cwd: ctx.cwd, signal: ctx.signal }) : undefined,
    tenant,
  });
  let discovery = makeDiscovery(settings.tenantId);
  if (want("fabric") && settings.fabricEnabled) {
    const tenant = await askText(ctx, "Azure tenant ID (optional)", settings.tenantId);
    if (tenant === null) return false;
    if (tenant !== settings.tenantId) discovery = makeDiscovery(tenant);
    const fwName = await askText(ctx, "Default Fabric workspace name (optional)", settings.fabricWorkspaceName);
    if (fwName === null) return false;
    const fwIdTyped = await askText(ctx, "Default Fabric workspace ID (optional; Enter keeps the id the name resolves to)", settings.fabricWorkspaceId || await discovery.workspaceId(fwName));
    if (fwIdTyped === null) return false;
    const fwId = (await discovery.resolveWorkspace(fwIdTyped)) || fwIdTyped;
    const sqlItems = await discovery.sqlItems(fwId);
    const onlyItem = sqlItems.length === 1 ? sqlItems[0] : null;
    const endpointType = await askChoice(ctx, "Default SQL endpoint: which kind of item is it?", "Default SQL endpoint item type: Warehouse or Lakehouse (optional)",
      [["Warehouse", "Warehouse"], ["Lakehouse", "Lakehouse"], ["", "Not set"]], settings.sqlEndpointItemType || (onlyItem && onlyItem.type !== "SQLDatabase" ? onlyItem.type : ""));
    if (endpointType === null) return false;
    if (endpointType && endpointType !== "Warehouse" && endpointType !== "Lakehouse") {
      notify(ctx, PROJECT_MESSAGES.endpointType, "error");
      return false;
    }
    const typed = sqlItems.filter((item) => !endpointType || item.type === endpointType);
    const endpointName = await askText(ctx, "Default SQL endpoint item name (optional)", settings.sqlEndpointItemName || (typed.length === 1 ? typed[0].name : ""));
    if (endpointName === null) return false;
    const endpointIdTyped = await askText(ctx, "Default SQL endpoint item ID (canonical UUID; optional; Enter keeps the id the name resolves to)", settings.sqlEndpointItemId || (await discovery.resolveItem(fwId, endpointName, endpointType)));
    if (endpointIdTyped === null) return false;
    const endpointId = (await discovery.resolveItem(fwId, endpointIdTyped, endpointType)) || endpointIdTyped;
    const endpointPropertiesId = await askText(ctx, "Lakehouse sqlEndpointProperties.id (canonical UUID; required for Lakehouse)", settings.sqlEndpointPropertiesId || (endpointType === "Lakehouse" ? await discovery.lakehouseEndpointId(fwId, endpointId) : ""));
    if (endpointPropertiesId === null) return false;
    if ([fwId, endpointId, endpointPropertiesId].some((id) => id && !CANONICAL_UUID.test(id))) {
      notify(ctx, PROJECT_MESSAGES.uuids, "error");
      return false;
    }
    if (endpointType === "Lakehouse" && !endpointPropertiesId) {
      notify(ctx, PROJECT_MESSAGES.lakehouseId, "error");
      return false;
    }
    // The declared layout (C2): the contract states what coop would otherwise
    // assume, and lineage checks it.
    const layout = await askChoice(ctx, "Fabric layout: which items hold the SQL?", `Fabric layout: which items hold the SQL (${FABRIC_LAYOUTS.join(", ")}; optional)`,
      [["warehouse", "Warehouse"], ["lakehouse", "Lakehouse"], ["sql_database", "SQL database"], ["mixed", "Mixed"], ["", "Not set"]], settings.fabricLayout || proposedFabricLayout(endpointType, settings.sqlTargetKind));
    if (layout === null) return false;
    const layoutValue = layout.trim().toLowerCase();
    if (layoutValue && !(FABRIC_LAYOUTS as readonly string[]).includes(layoutValue)) {
      notify(ctx, PROJECT_MESSAGES.fabricLayout, "error");
      return false;
    }
    Object.assign(settings, {
      tenantId: tenant,
      fabricWorkspaceName: fwName,
      fabricWorkspaceId: fwId,
      sqlEndpointItemType: endpointType,
      sqlEndpointItemName: endpointName,
      sqlEndpointItemId: endpointId,
      sqlEndpointPropertiesId: endpointPropertiesId,
      fabricLayout: layoutValue,
    });
  }
  if (want("powerbi")) settings.powerBiEnabled = await askConfirm(ctx, "Power BI", "Does this project use Power BI semantic models or reports? Yes for Pro and PPU workspaces too; no Fabric capacity is needed.");
  if (want("powerbi") && settings.powerBiEnabled) {
    const pbiName = await askText(ctx, "Default Power BI workspace name (optional)", settings.powerBiWorkspaceName || (settings.fabricEnabled ? settings.fabricWorkspaceName : ""));
    if (pbiName === null) return false;
    const pbiIdTyped = await askText(ctx, "Default Power BI workspace ID (optional; the GUID in the workspace URL; Enter keeps the id the name resolves to)", settings.powerBiWorkspaceId || (settings.fabricEnabled && pbiName && pbiName === settings.fabricWorkspaceName ? settings.fabricWorkspaceId : await discovery.workspaceId(pbiName)));
    if (pbiIdTyped === null) return false;
    const pbiId = (await discovery.resolveWorkspace(pbiIdTyped)) || pbiIdTyped;
    // The declared mapping (C2): how a semantic-model table maps to the SQL
    // object it loads; lineage checks it.
    const rule = await askChoice(ctx, "How does a semantic-model table map to the SQL object it loads?", "Semantic-model table to SQL object rule: same_name (a table is named like its view) or prefix (table <name> loads <schema>.<prefix><name>)",
      [["same_name", "Same name: a table is named like its view"], ["prefix", "Prefix: table <name> loads <schema>.<prefix><name>"]], settings.tableMappingRule || "same_name");
    if (rule === null) return false;
    const ruleValue = rule.trim().toLowerCase();
    if (!(TABLE_MAPPING_RULES as readonly string[]).includes(ruleValue)) {
      notify(ctx, PROJECT_MESSAGES.mappingRule, "error");
      return false;
    }
    const schema = await askChecked(ctx, "Default schema for a model table named without one", settings.tableMappingSchema || "dbo", (v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.trim()), PROJECT_MESSAGES.mappingSchema);
    if (schema === null || schema === undefined) return false;
    let prefix = settings.tableMappingPrefix || "";
    if (ruleValue === "prefix") {
      const typed = await askChecked(ctx, "View prefix the model table names drop (for example v_)", prefix, (v) => /^[A-Za-z0-9_]*$/.test(v.trim()), PROJECT_MESSAGES.mappingPrefix);
      if (typed === null || typed === undefined) return false;
      prefix = typed.trim();
    }
    Object.assign(settings, {
      powerBiWorkspaceName: pbiName,
      powerBiWorkspaceId: pbiId,
      tableMappingRule: ruleValue,
      tableMappingSchema: schema.trim(),
      tableMappingPrefix: ruleValue === "prefix" ? prefix : "",
    });
  }

  // SQL connection target for the dev environment (sql_targets:, SQ1). Enter keeps
  // the proposal; blank means no sql_targets block (today's fabric:-only contract).
  if (want("sql")) {
  notify(ctx, `SQL targets: ${SQL_TARGETS_HELP.environments}`, "info");
  const kindDefault = settings.sqlTargetKind || proposedSqlTargetKind(platform, settings.fabricEnabled);
  const kind = await askChoice(ctx, "Dev SQL target: what kind of database does coop read and write in dev?", `Dev SQL target kind (${SQL_TARGET_KINDS.join(", ")}; blank = none)`,
    [["fabric_warehouse", "Fabric Warehouse"], ["fabric_lakehouse", "Fabric Lakehouse"], ["fabric_sql_database", "Fabric SQL database"], ["azure_sql", "Azure SQL"], ["synapse_serverless", "Synapse serverless"], ["", "None"]], kindDefault);
  if (kind === null) return false;
  const kindValue = kind.trim().toLowerCase();
  if (kindValue && !(SQL_TARGET_KINDS as readonly string[]).includes(kindValue)) {
    notify(ctx, PROJECT_MESSAGES.targetKind, "error");
    return false;
  }
  settings.sqlTargetKind = kindValue;
  if (kindValue) {
    if (!SQL_TARGET_DISCOVERED_KINDS.has(kindValue)) {
      const server = await askChecked(ctx, "Dev SQL server host (for example contoso-dev.database.windows.net)", settings.sqlTargetServer, isServerHost, PROJECT_MESSAGES.serverHost);
      if (server === null || server === undefined) return false;
      settings.sqlTargetServer = server.toLowerCase();
    }
    const database = await askText(ctx, "Dev database name", settings.sqlTargetDatabase || settings.sqlEndpointItemName || "");
    if (database === null) return false;
    settings.sqlTargetDatabase = database;
    // The other environments (A1, deployment call 2026-10-23): prod first, since
    // schema compare's default target is prod, then test. Blank = no entry yet;
    // the file keeps an entry the person leaves blank here.
    for (const { prefix, label } of SQL_TARGET_OTHER_ENVIRONMENTS) {
      const current = (settings as Record<string, unknown>)[`${prefix}Database`] as string | undefined;
      const envDatabase = await askText(ctx, `${label} database name (same kind as dev; blank = no ${label.toLowerCase()} entry yet)`, current || "");
      if (envDatabase === null) return false;
      (settings as Record<string, unknown>)[`${prefix}Database`] = envDatabase.trim();
      if (!envDatabase.trim()) continue;
      if (SQL_TARGET_DISCOVERED_KINDS.has(kindValue)) {
        const itemType = kindValue === "fabric_lakehouse" ? "Lakehouse" : "Warehouse";
        const wsTyped = await askText(ctx, `${label} Fabric workspace ID (canonical UUID, or the workspace name)`, ((settings as Record<string, unknown>)[`${prefix}WorkspaceId`] as string) || "");
        if (wsTyped === null) return false;
        const ws = (await discovery.resolveWorkspace(wsTyped)) || wsTyped;
        const itemTyped = await askText(ctx, `${label} ${itemType} item ID (canonical UUID, or the item name)`, ((settings as Record<string, unknown>)[`${prefix}ItemId`] as string) || "");
        if (itemTyped === null) return false;
        const item = (await discovery.resolveItem(ws, itemTyped, itemType)) || itemTyped;
        let endpoint = "";
        if (kindValue === "fabric_lakehouse") {
          const answer = await askText(ctx, `${label} Lakehouse sqlEndpointProperties.id (canonical UUID)`, ((settings as Record<string, unknown>)[`${prefix}EndpointId`] as string) || (isFabricUuid(ws) && isFabricUuid(item) ? await discovery.lakehouseEndpointId(ws, item) : ""));
          if (answer === null) return false;
          endpoint = answer.trim();
        }
        const ids = [ws.trim(), item.trim(), endpoint];
        if (ids.some((id) => id && !CANONICAL_UUID.test(id))) { notify(ctx, PROJECT_MESSAGES.uuids, "error"); return false; }
        if (!ws.trim() || !item.trim() || (kindValue === "fabric_lakehouse" && !endpoint)) { notify(ctx, PROJECT_MESSAGES.targetIncomplete(label), "error"); return false; }
        (settings as Record<string, unknown>)[`${prefix}WorkspaceId`] = ws.trim();
        (settings as Record<string, unknown>)[`${prefix}ItemId`] = item.trim();
        (settings as Record<string, unknown>)[`${prefix}EndpointId`] = endpoint;
      } else {
        const envServer = await askChecked(ctx, `${label} SQL server host`, ((settings as Record<string, unknown>)[`${prefix}Server`] as string) || "", isServerHost, PROJECT_MESSAGES.serverHost);
        if (envServer === null || envServer === undefined) return false;
        (settings as Record<string, unknown>)[`${prefix}Server`] = envServer.toLowerCase();
      }
    }
    // Schema compare defaults (schema_compare:, 0.38.3): the lists everyone on the
    // team should share, so two people get the same diff count. A first setup
    // takes the defaults (nothing excluded, runnable) without three questions.
    if (existing) {
    const exclude = await askText(ctx, "Schema compare: schemas never compared (comma-separated; blank = none)", settings.schemaCompareExclude || "");
    if (exclude === null) return false;
    const rebuild = await askText(ctx, "Schema compare: schemas whose changed tables are dropped and recreated (comma-separated; blank = none)", settings.schemaCompareRebuild || "");
    if (rebuild === null) return false;
    if (badSchemaNames(exclude).length || badSchemaNames(rebuild).length) { notify(ctx, PROJECT_MESSAGES.schemaNames, "error"); return false; }
    settings.schemaCompareExclude = exclude;
    settings.schemaCompareRebuild = rebuild;
    const destructive = await askChoice(ctx, "Schema compare: how does the promotion script carry destructive statements?", "Schema compare: destructive statements in the promotion script (runnable or commented)",
      [["runnable", "Runnable"], ["commented", "Commented out"]], settings.schemaCompareDestructive || "runnable");
    if (destructive === null) return false;
    if (!(SCHEMA_COMPARE_DESTRUCTIVE as readonly string[]).includes(destructive.trim().toLowerCase())) { notify(ctx, PROJECT_MESSAGES.destructive, "error"); return false; }
    settings.schemaCompareDestructive = destructive.trim().toLowerCase();
    }
    // Named target sets (a second engine beside the main one) are edited in the
    // coop window's Project pane or the file: the terminal wizard keeps them as they are.
    notify(ctx, `${SQL_TARGETS_HELP.named} This wizard keeps the file's named sets as they are: add or edit one in the coop window's Project pane or under sql_targets.named in the file.`, "info");
  }
  }

  if (want("tabular")) settings.tabularEditorEnabled = await askConfirm(ctx, "Tabular Editor", "Use the Tabular Editor CLI for semantic-model BPA reviews?");
  if (want("tabular") && settings.tabularEditorEnabled) {
    const te = await askText(ctx, "Tabular Editor CLI command or path", settings.tabularEditorPath || "te");
    if (te === null) return false;
    const rules = await askText(ctx, "BPA rules file path (optional)", settings.bpaRulesPath);
    if (rules === null) return false;
    settings.tabularEditorPath = te;
    settings.bpaRulesPath = rules;
  }

  // Schema Manager (warehouse_manager, design 2026-11-10): the add-silver-columns
  // skill reads it. Blanks are allowed (the skill discovers read-only and asks);
  // a No leaves an existing block exactly as the file has it.
  const wm = settings as Record<string, unknown>;
  const hadBlock = Boolean(settings.warehouseManagerEnabled);
  if (want("manager")) settings.warehouseManagerEnabled = await askConfirm(ctx, "Schema Manager", `Does this client add source columns to Silver through a Schema Manager (generated Bronze views, one pipeline that regenerates a Silver table and one that reloads it)? The add-silver-columns skill reads these answers. ${WAREHOUSE_MANAGER_HELP}${hadBlock ? " The file already has a warehouse_manager block: Yes edits it, No leaves it as it is." : " Blanks are fine: coop discovers what it can read-only and asks before any write."}`);
  if (want("manager") && settings.warehouseManagerEnabled) {
    const platform = await askChoice(ctx, "Schema Manager: where do its pipelines run?", `Schema Manager platform: ${WAREHOUSE_MANAGER_PLATFORMS.join(" (Fabric pipelines) or ")} (Azure Data Factory)`,
      [["fabric", "Fabric pipelines"], ["adf", "Azure Data Factory"]], settings.warehouseManagerPlatform || "fabric");
    if (platform === null) return false;
    const platformValue = platform.trim().toLowerCase();
    if (!(WAREHOUSE_MANAGER_PLATFORMS as readonly string[]).includes(platformValue)) { notify(ctx, PROJECT_MESSAGES.warehouseManagerPlatform, "error"); return false; }
    settings.warehouseManagerPlatform = platformValue;
    const questions: Array<[string, string]> = [
      ["warehouseManagerBronzeDatabase", "Bronze database: the Lakehouse or database with the generated Bronze views (blank = unknown)"],
      ["warehouseManagerBronzeRawSchema", "Bronze raw schema: where the raw source tables land (blank = unknown)"],
      ["warehouseManagerViewSchemas", "Bronze view schema per source system (source=schema, comma-separated; for example d365_fo=d365fo, d365_dataverse=d365po)"],
      ["warehouseManagerSilverDatabase", "Silver database: the Warehouse or database with Silver (blank = unknown)"],
      ["warehouseManagerSilverSchema", "Silver schema (blank = the same schema name as the Bronze view)"],
      ["warehouseManagerCreatePipeline", "Pipeline that regenerates ONE Silver table (name; blank = unknown)"],
      ["warehouseManagerLoadPipeline", "Pipeline that fully reloads ONE Silver table (name; blank = unknown)"],
      ["warehouseManagerNeverRun", "Parent pipelines that process every table and are never run (comma-separated; blank = none)"],
      ["warehouseManagerNotes", "How this client's Schema Manager differs from the default flow (blank = the default flow)"],
    ];
    for (const { prefix, label } of WAREHOUSE_MANAGER_ENVIRONMENTS) {
      if (platformValue === "adf") {
        questions.push(
          [`${prefix}DataFactory`, `${label} Azure Data Factory name (blank = none)`],
          [`${prefix}ResourceGroup`, `${label} Data Factory resource group (blank = none)`],
          [`${prefix}SubscriptionId`, `${label} Data Factory subscription id (canonical UUID; blank = none)`],
        );
      } else {
        questions.push([`${prefix}Workspace`, `${label} Fabric workspace where the pipelines run (name or id; blank = none)`]);
      }
    }
    for (const [field, label] of questions) {
      const answer = await askText(ctx, label, (wm[field] as string) || "");
      if (answer === null) return false;
      wm[field] = answer.trim();
    }
    for (const field of ["warehouseManagerBronzeRawSchema", "warehouseManagerSilverSchema"]) {
      if (wm[field] && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(wm[field] as string)) { notify(ctx, PROJECT_MESSAGES.warehouseManagerSchema, "error"); return false; }
    }
    if (badViewSchemaPairs(wm.warehouseManagerViewSchemas as string).length) { notify(ctx, PROJECT_MESSAGES.warehouseManagerViewSchemas, "error"); return false; }
    for (const { prefix } of WAREHOUSE_MANAGER_ENVIRONMENTS) {
      const id = wm[`${prefix}SubscriptionId`] as string;
      if (id && !CANONICAL_UUID.test(id)) { notify(ctx, PROJECT_MESSAGES.warehouseManagerSubscription, "error"); return false; }
    }
  }

  const mode = estateMode(settings.repositories);
  const repoSummary = settings.repositories.length
    ? settings.repositories.map((r) => `${r.name} (${r.role}: ${r.localPath})`).join("\n")
    : "No local source yet (discovery mode)";
  const path = existing || where.path;
  const confirmed = await askConfirm(ctx, title, `${existing ? "Update" : "Create"} ${path} for ${client || "this project"}?\n\nMode: ${mode}\n${repoSummary}`);
  if (!confirmed) { notify(ctx, "Project setup cancelled — no files changed.", "info"); return false; }
  const output = existing ? applyProjectWizardSettings(original, settings) : renderProjectWizardSettings(settings);
  const targetProblems = writtenSqlTargetProblems(output, settings);
  if (targetProblems.length) { notify(ctx, `${targetProblems.map((p) => p.message).join(" ")} No files were changed.`, "error"); return false; }
  if (!existing && where.kind === "home-repo") {
    const home = createHomeRepository(root, client);
    if (home.error) { notify(ctx, `Could not create the client home repository ${root}: ${home.error}. No files were changed.`, "error"); return false; }
    if (home.created || home.initialized) notify(ctx, `Created the client home repository ${root}${home.initialized ? " (git init)" : ""}. Add its remote (for example cooptimize/${basename(root)}) when the team should clone it.`, "info");
  }
  const backup = writeProjectContract(path, output);
  notify(ctx, `Project contract ${existing ? "updated" : "created"}: ${path}${backup ? `. Backup (this client): ${backup}` : ""}`, "info");
  if (!existing) notify(ctx, contractCreatedNote(root), "info");
  notify(ctx, sqlTargetTouched(original, output)
    ? "A SQL target changed: exit and start coop again before governed SQL work, so the launch sign-in covers it (/new alone keeps the old target)."
    : "Run /new or restart Coop before governed work so the guardrails load the updated contract.", "info");
  await offerShare(ctx, path);

  if (!settings.repositories.length) {
    notify(ctx, "Discovery mode is ready. Coop can read metadata and rows on any environment, including production. Writes require approval.", "info");
  }
  return true;
}

// --- The shared project file (C1): get, share, and the session-start check ----
// Sharing is the one Git write coop performs on its own, after the user's yes:
// lib/project-share.mjs stages and commits .coop/project.yml alone and pushes the
// current branch; nothing else is ever staged. Every path here is best-effort
// and silent where there is no Git repository or no origin remote.

/** "Get the team's project file": when this repository has no contract but
 *  origin has one, offer the one-click get. Returns true when the file arrived. */
async function offerTeamContract(ctx: any): Promise<boolean> {
  try {
    const repo = findGitRoot(ctx.cwd);
    if (!repo || !hasOrigin(repo)) return false;
    const status = teamFileStatus(repo, { fetchTimeout: 10_000 });
    if (status.state !== "team-has-it") return false;
    const get = await askConfirm(ctx, "The team's project file", `The team already has ${PROJECT_FILE} on origin/${status.defaultBranch}, and this checkout does not. Get it? (a fast-forward pull when nothing else would move, else only that file)`);
    if (!get) return false;
    const result = getTeamContract(repo);
    if (!result.ok) { notify(ctx, `Could not get the team's project file: ${result.reason}`, "warning"); return false; }
    notify(ctx, `Got the team's project file (${result.method === "pull" ? "fast-forward pull" : "only .coop/project.yml changed"}): ${result.path}${result.backup ? `. Backup (this client): ${result.backup}` : ""}`, "info");
    return true;
  } catch (e: any) {
    notify(ctx, `Could not check origin for the team's project file: ${errMsg(e)}`, "warning");
    return false;
  }
}

/** "Share with the team", after a save: one yes, then the one-file commit and push. */
async function offerShare(ctx: any, contractPath: string): Promise<void> {
  try {
    const repo = contractRepository(contractPath);
    if (!repo) { notify(ctx, `${PROJECT_FILE} is not shared yet: ${resolve(contractPath, "..", "..")} is not a Git repository, and the team's project file belongs in a repository the team clones.`, "info"); return; }
    if (!hasOrigin(repo)) { notify(ctx, `${PROJECT_FILE} is not shared yet: ${repo} has no origin remote. Add one, then /project-share.`, "info"); return; }
    const share = await askConfirm(ctx, "Share with the team", `Share ${PROJECT_FILE} with the team now? coop commits that one file (message "coop: project file updated by <your name>") and pushes the current branch; nothing else is staged or committed.`);
    if (!share) { notify(ctx, "Not shared yet. Share it any time with /project-share (or the window's Project pane).", "info"); return; }
    await runShare(ctx, repo);
  } catch (e: any) {
    notify(ctx, `Share failed: ${errMsg(e)}`, "warning");
  }
}

const IGNORED_NOTE = ` This repository's .gitignore covers ${PROJECT_FILE}, so coop added that one file anyway; the rest of .coop stays ignored and unshared.`;

async function runShare(ctx: any, repo: string): Promise<void> {
  let result = shareContract(repo);
  if (result.state === "other-branch") {
    const anyway = await askConfirm(ctx, "Share from this branch?", `${result.reason}.\n\nPush ${PROJECT_FILE} to ${result.branch} anyway? Choose No to stop (switch to ${result.defaultBranch} first, then /project-share).`);
    if (!anyway) { notify(ctx, "Not shared. Nothing was committed or pushed.", "info"); return; }
    result = shareContract(repo, { force: true });
  }
  if (result.ok) {
    notify(ctx, result.state === "already-shared" ? "Your project file already matches the team's; nothing to share." : `Shared ${PROJECT_FILE} with the team (commit ${result.commit} pushed to ${result.branch}).${result.ignored ? IGNORED_NOTE : ""}`, "info");
    return;
  }
  notify(ctx, `Could not share the project file: ${result.reason}${result.state === "push-refused" && result.committed ? " (the commit exists locally; push it when the remote accepts it)" : ""}`, "warning");
}

/** The session-start check: one line when the team's copy is newer than an
 *  unmodified local file, when the local file carries unshared edits, or when
 *  the team has a file this checkout lacks. Silent otherwise. */
export function projectFileNote(cwd: string): { text: string; state: string } | null {
  if (process.env.COOP_PROJECT_SYNC === "0") return null;
  const contract = findProjectYml(cwd);
  const repo = contract ? contractRepository(contract) : findGitRoot(cwd);
  if (!repo || !hasOrigin(repo)) return null;
  const status = teamFileStatus(repo, { fetchTimeout: 8_000 });
  switch (status.state) {
    case "team-newer": return { state: status.state, text: `The team's ${PROJECT_FILE} on origin/${status.defaultBranch} is newer than your unmodified copy. /project-get gets the team's version; the guardrails keep the file they started with until /new.` };
    case "not-shared": return { state: status.state, text: `Your ${PROJECT_FILE} differs from the team's copy${status.defaultBranch && status.originExists ? ` on origin/${status.defaultBranch}` : ""} (not shared yet). /project-share shares it, or keep yours for now.` };
    case "team-has-it": return { state: status.state, text: `The team already has ${PROJECT_FILE} on origin/${status.defaultBranch}, and this checkout does not. /project-get gets it.` };
    default: return null;
  }
}

// --- "Start Here" menu (on demand via /start) --------------------------------
// A guided menu of common Cooptimize tasks for people who want it. Normal Coop
// startup goes straight to the prompt; this menu opens only when the user runs
// /start. Everything is best-effort so it can never break a session.
const MENU_TITLE = "Welcome to coop 👋  What would you like to do?";
const MENU_HELP = 'Pick an option — or choose "I\'ll type it myself" to just start chatting.';
const TYPE_IT = "Something else — I'll type it myself";

const MODEL_LOGIN_COMMAND = "/login openai-codex";

/** Path used by the Pi process currently hosting this extension (the one agent-dir
 *  chain in lib/paths.mjs: PI_CODING_AGENT_DIR, COOP_NO_ISOLATE, COOP_AGENT_DIR, default). */
export function modelLoginAuthPath(): string {
  return join(coopAgentDir(), "auth.json");
}

/**
 * True when auth.json holds at least one stored provider credential. Pi writes an
 * empty `{}` on startup, so a non-empty file is not proof of a login (#167).
 */
export function authHasCredential(authPath: string): boolean {
  try {
    if (!existsSync(authPath) || statSync(authPath).size === 0) return false;
    const data = JSON.parse(readFileSync(authPath, "utf8").replace(/^\uFEFF/, ""));
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    return Object.values(data).some((v) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length > 0);
  } catch {
    return false;
  }
}

/** Only an explicit launcher handoff may replace the user's empty editor. */
export function shouldPrimeModelLogin(ctx: Pick<ExtensionContext, "hasUI" | "mode">): boolean {
  return ctx.hasUI && ctx.mode === "tui" && /^(1|true|yes|on)$/i.test(process.env.COOP_PRIME_MODEL_LOGIN || "");
}

/**
 * Put Pi's real built-in login command in the editor. Pi does not execute slash
 * commands supplied as CLI arguments; those become model prompts instead. During
 * installer login-only mode, watch for Pi to persist credentials and then return
 * control to the installer so its final doctor check can run.
 */
function primeModelLogin(ctx: ExtensionContext): boolean {
  if (!shouldPrimeModelLogin(ctx)) return false;
  ctx.ui.setEditorText(MODEL_LOGIN_COMMAND);
  notify(ctx, "Final setup: press Enter to sign in with your Cooptimize OpenAI account.", "info");
  delete process.env.COOP_PRIME_MODEL_LOGIN;

  if (/^(1|true|yes|on)$/i.test(process.env.COOP_LOGIN_ONLY || "")) {
    const authPath = modelLoginAuthPath();
    let credentialSeenAt = 0;
    const timer = setInterval(() => {
      try {
        if (!authHasCredential(authPath)) return;
        if (!credentialSeenAt) credentialSeenAt = Date.now();
        // Fresh login selects OpenAI's default model after credentials are saved.
        // Prefer that positive readiness signal; the timeout covers a preselected
        // model, where Pi intentionally keeps the existing choice after login.
        const modelReady = ctx.model?.provider === "openai-codex";
        if (!modelReady && Date.now() - credentialSeenAt < 3000) return;
        clearInterval(timer);
        notify(ctx, "Model sign-in complete. Finishing Coop setup…", "info");
        setTimeout(() => ctx.shutdown(), 250);
      } catch {
        // The auth file can be atomically replaced while Pi saves it; retry.
      }
    }, 300);
    timer.unref?.();
  }
  return true;
}

interface MenuItem {
  label: string;
  run: (pi: ExtensionAPI, ctx: any) => Promise<void>;
}

/** "Document my data" choice: set up (no config), build (not built yet), else explore. */
async function documentDataFlow(pi: ExtensionAPI, ctx: any): Promise<void> {
  if (stopInHomeFolder(ctx)) return;
  const cwd: string = ctx.cwd;
  const ymlPath = findDataDocConfig(cwd) || join(cwd, DATADOC_CONFIG);
  if (!existsSync(ymlPath)) {
    await runQuickSetup(pi, ctx, {});
    return;
  }
  const cfg = parseExisting(safeRead(ymlPath));
  const outAbs = resolveRel(dirname(ymlPath), cfg.outputDir || DEFAULT_OUTPUT_DIR);
  if (!isBuilt(outAbs)) {
    await runBuild(pi, ctx, cfg.outputDir);
    return;
  }
  pi.sendUserMessage(
    "Give me a plain-language tour of my data estate from the lineage docs: the main data sources, the key tables and semantic models, and how they flow downstream. Flag anything that looks undocumented or risky. Use the data_doc tool.",
    { deliverAs: "followUp" },
  );
}

/**
 * Return the team-knowledge note string if at least one configured knowledge repo clone exists,
 * or null otherwise.
 */
export function teamKnowledgeNote(coopDir?: string, homeDir?: string): string | null {
  // coopDir is the PARENT of .coop (the COOP_DIR meaning); the default is the
  // profile dir from lib/paths.mjs.
  const home = homeDir || process.env.HOME || homedir();
  const cfgPath = coopDir ? join(coopDir, ".coop", "config") : coopConfigPath();
  if (!existsSync(cfgPath)) return null;
  try {
    const raw = readFileSync(cfgPath, "utf8");
    const cfg = JSON.parse(raw);
    if (!cfg?.knowledge?.enabled || !Array.isArray(cfg?.knowledge?.repos)) return null;
    const paths: string[] = [];
    for (const r of cfg.knowledge.repos) {
      if (!r || typeof r.local_path !== "string" || !r.local_path.trim()) continue;
      let p = r.local_path.trim();
      if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
        p = join(home, p.slice(1).replace(/^[/\\]/, ""));
      }
      if (existsSync(p)) {
        paths.push(p);
      }
    }
    if (paths.length === 0) return null;
    return `Team knowledge available at ${paths.join(", ")}; see the team-knowledge skill for design and change work (a simple read or status check needs no knowledge search)`;
  } catch {
    return null;
  }
}

/** Fabric target(s) the nearest project contract already pins. Returned as an
 *  agent-visible, human-hidden note so a simple read (one bounded SELECT, a
 *  table or workspace listing, a connection check) goes straight to the
 *  `fabric-sqlendpoint` tool with the contract ids instead of rediscovering
 *  them through team-knowledge searches, memory, skills, or Fabric catalog
 *  calls. Null when the contract has no usable Warehouse/Lakehouse target.
 *  A plain read never asks and a write keeps its question (the guardrails
 *  decide) — this only removes the detour, never a gate. */
/* --- Committed dev catalog snapshot (master plan SQ9) --------------------------
 * lib/catalog_snapshot.py (the pinned coop-schema-compare) writes the dev/test catalog as one file per object
 * under the contract's snapshot folder; this reads the same folder rule and the
 * manifest it wrote, with no Python and no connection, for the session-start
 * note and the tool's status text. */

const CATALOG_SNAPSHOT_MAX_AGE_DAYS = 7;
const CATALOG_COUNT_KEYS = ["tables", "views", "procedures", "functions"] as const;

export type CatalogSnapshotStatus = {
  state: "missing" | "ok" | "stale";
  path: string;
  environment: string;
  maxAgeDays: number;
  /** The contract has a sql_targets section (SQ1), so a snapshot can be taken. */
  sqlTarget: boolean;
  takenAt?: string;
  ageDays?: number;
  objects?: Record<string, number>;
};

function isTodo(value: string): boolean {
  return !value || /^todo/i.test(value.trim());
}

/** The snapshot folder the contract names: catalog.path, else the data_docs
 *  repository's catalog/<env>, else .coop/catalog/<env> beside the contract. */
export function catalogSnapshotFolder(contractPath: string, text: string): { folder: string; environment: string; maxAgeDays: number } {
  const root = dirname(dirname(contractPath));
  const env = (projectYamlScalar(text, ["sql_targets", "default_environment"]) || "dev").trim().toLowerCase();
  const environment = env === "test" ? "test" : "dev";
  const rawAge = parseInt(projectYamlScalar(text, ["catalog", "max_age_days"]) || "", 10);
  const maxAgeDays = Number.isFinite(rawAge) && rawAge > 0 ? rawAge : CATALOG_SNAPSHOT_MAX_AGE_DAYS;
  const configured = projectYamlScalar(text, ["catalog", "path"]);
  if (!isTodo(configured)) return { folder: resolve(root, configured.trim()), environment, maxAgeDays };
  for (const name of repositoryNames(text)) {
    const role = (projectYamlScalar(text, ["repositories", name, "role"]) || "").trim().toLowerCase().replace(/-/g, "_");
    const localPath = projectYamlScalar(text, ["repositories", name, "local_path"]);
    if (role === "data_docs" && !isTodo(localPath)) {
      return { folder: resolve(root, expandHomePath(localPath.trim()), "catalog", environment), environment, maxAgeDays };
    }
  }
  return { folder: join(root, ".coop", "catalog", environment), environment, maxAgeDays };
}

/** The committed snapshot's state for the folder the contract above cwd names, or
 *  null when there is no contract. */
export function catalogSnapshotStatus(cwd: string, now = Date.now()): CatalogSnapshotStatus | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    const text = safeRead(contractPath);
    const { folder, environment, maxAgeDays } = catalogSnapshotFolder(contractPath, text);
    const root = dirname(dirname(contractPath));
    const rel = relative(root, folder).replace(/\\/g, "/") || ".";
    const path = rel.startsWith("..") ? folder.replace(/\\/g, "/") : rel;
    const sqlTarget = !!(projectYamlScalar(text, ["sql_targets", "default_environment"]) || projectYamlScalar(text, ["sql_targets", "dev", "kind"]) || projectYamlScalar(text, ["sql_targets", "test", "kind"]));
    let manifest: any = null;
    try { manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")); } catch { manifest = null; }
    if (!manifest || typeof manifest !== "object" || manifest.coop_catalog_snapshot !== true) {
      return { state: "missing", path, environment, maxAgeDays, sqlTarget };
    }
    const objects: Record<string, number> = {};
    for (const key of CATALOG_COUNT_KEYS) objects[key] = Number(manifest.objects?.[key]) || 0;
    const takenAt = typeof manifest.taken_at === "string" ? manifest.taken_at : "";
    const taken = Date.parse(takenAt);
    if (!Number.isFinite(taken)) return { state: "stale", path, environment, maxAgeDays, sqlTarget, takenAt, objects };
    const ageDays = Math.max(0, (now - taken) / 86_400_000);
    return { state: ageDays > maxAgeDays ? "stale" : "ok", path, environment, maxAgeDays, sqlTarget, takenAt, ageDays: Math.round(ageDays * 10) / 10, objects };
  } catch {
    return null;
  }
}

/** One agent-visible line about the snapshot for the session-start note. A
 *  missing snapshot is offered only where the contract names a SQL target. */
export function catalogSnapshotNote(cwd: string, now = Date.now()): string | null {
  const status = catalogSnapshotStatus(cwd, now);
  if (!status || (status.state === "missing" && !status.sqlTarget)) return null;
  const counts = status.objects ? CATALOG_COUNT_KEYS.map((key) => `${status.objects![key]} ${key}`).join(", ") : "";
  if (status.state === "ok") {
    return `A committed catalog snapshot of the ${status.environment} target is under ${status.path} (${counts}; taken ${status.takenAt}, ${status.ageDays} day(s) old). ` +
      `BEFORE writing or changing SQL for an object, read its file there (<schema>/<name>.sql: tables with their columns and types, views, procedures and functions as the catalog holds them) so the tables and columns you use exist. ` +
      `It is read-only reference, never a file to edit or deploy; the catalog_snapshot tool (command="snapshot") refreshes it.`;
  }
  if (status.state === "stale") {
    return `The committed catalog snapshot under ${status.path} is ${status.ageDays ?? "an unknown number of"} day(s) old (the contract allows ${status.maxAgeDays}). ` +
      `Before writing SQL from it, offer to refresh it with the catalog_snapshot tool (command="snapshot"; a read-only dev/test catalog read that rewrites the folder, which the user then commits).`;
  }
  return `No committed catalog snapshot exists yet (it would live under ${status.path}). ` +
    `When the user wants SQL written or changed and no SQL source is at hand, offer the catalog_snapshot tool (command="snapshot"): it reads the ${status.environment} target's tables, columns and object definitions read-only and writes them as files the user commits, so coop knows what exists before it writes.`;
}

/** True when the edit touched a SQL target or the Fabric SQL endpoint: the launch
 *  sign-in covers only what the file named at launch, so /new is not enough. */
export function sqlTargetTouched(before: string, after: string): boolean {
  const slice = (text: string) => {
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const out: string[] = [];
    let keep = false;
    for (const line of lines) {
      const top = /^([A-Za-z0-9_.-]+)\s*:/.exec(line);
      if (top) keep = top[1] === "sql_targets" || top[1] === "fabric";
      if (keep && line.trim() && !line.trim().startsWith("#")) out.push(line.trimEnd());
    }
    return out.join("\n");
  };
  return slice(before) !== slice(after);
}

/** The once-per-folder note about sections an older project file lacks (A2). */
export function projectGapsNote(cwd: string): string | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    return projectFileGapsNote(safeRead(contractPath), contractPath);
  } catch {
    return null;
  }
}

/** Once per contract: every SQL target the file declares, by the name
 *  fabric_sql_query's `environment` takes (a serverless pool beside the Warehouse
 *  is `dev@<set>`), so the agent never reports a configured target as unreachable. */
export function sqlTargetsNote(cwd: string): { contractPath: string; content: string } | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    const content = contractSqlTargetsNote(safeRead(contractPath));
    return content ? { contractPath, content } : null;
  } catch {
    return null; // contract guidance must never break a turn
  }
}

/** Once per contract, and only when the file has a `platform_equivalents` list
 *  with a usable entry: the Azure to Fabric pairs, so "move this from here to
 *  here" resolves through the file. Null otherwise: nothing is added to the turn. */
export function platformEquivalentsNote(cwd: string): { contractPath: string; content: string } | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    const content = contractPlatformEquivalentsNote(safeRead(contractPath));
    return content ? { contractPath, content } : null;
  } catch {
    return null; // contract guidance must never break a turn
  }
}

export function fabricTargetNote(cwd: string): { contractPath: string; content: string } | null {
  try {
    const contractPath = findProjectYml(cwd);
    if (!contractPath) return null;
    const text = safeRead(contractPath);
    const workspaceId = canonicalProjectUuid(projectYamlScalar(text, ["fabric", "default_workspace_id"]));
    const itemType = projectSqlEndpointType(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_type"]));
    const itemId = canonicalProjectUuid(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_id"]));
    const endpointId = itemType === "Lakehouse"
      ? canonicalProjectUuid(projectYamlScalar(text, ["fabric", "default_sql_endpoint", "sqlEndpointProperties", "id"]))
      : itemId;
    if (!workspaceId || !itemType || !itemId || !endpointId) return null;
    const itemName = projectYamlScalar(text, ["fabric", "default_sql_endpoint", "item_name"]) || itemType;
    const workspaceName = projectYamlScalar(text, ["fabric", "default_workspace_name"]);
    let environment = "";
    for (const env of ["dev", "test", "prod"]) {
      const name = projectYamlScalar(text, ["fabric", "environment_names", env]);
      if (name && workspaceName && name === workspaceName) { environment = env; break; }
    }
    const rel = relative(cwd, contractPath).replace(/\\/g, "/") || contractPath;
    const workspaceLabel = workspaceName ? `"${workspaceName}" (${workspaceId})` : workspaceId;
    const envLabel = environment ? `, environment ${environment}` : "";
    const content =
      `Fabric target from the project contract (${rel}): workspace ${workspaceLabel}${envLabel}; ` +
      `${itemType} "${itemName}" item ${itemId}` +
      (endpointId !== itemId ? ` (SQL endpoint ${endpointId})` : "") + `. ` +
      `For a SIMPLE READ — one bounded SELECT TOP (n), a table or column listing, a connection check — call the ` +
      `fabric-sqlendpoint execute_query tool DIRECTLY with workspaceId ${workspaceId} and itemId ${endpointId}. ` +
      `Do not search team knowledge, memory, or the Fabric catalog, load skills, or discover tools first: these ids are the answer, ` +
      `and a plain read needs no approval (writes still ask). ` +
      `Save team knowledge, lineage, and standards for design or change work.`;
    return { contractPath, content };
  } catch {
    return null; // contract guidance must never break a turn
  }
}

export interface ShareLearningSessionSignals {
  knowledgeAvailable: boolean;
  /** Distinct failed tool results observed this session (isError tool_results). */
  toolFailures?: number;
  alreadySuggested?: boolean;
}

/**
 * Heuristic for suggesting /share-learning at turn settle. The ONLY runtime
 * signal wired today is repeated tool failures (>= 2 distinct failed
 * tool_result events with knowledge configured and not already suggested this
 * session). Automatic user-correction/steer/retry-specific detection is
 * DEFERRED — manual /share-learning still covers corrections and discoveries.
 * Do not read this predicate as implementing correction detection.
 */
export function shouldSuggestShareLearning(signals: ShareLearningSessionSignals): boolean {
  if (!signals.knowledgeAvailable) return false;
  if (signals.alreadySuggested) return false;
  const failures = signals.toolFailures ?? 0;
  return failures >= 2;
}

/** The task guides at the top of the Start menu: what the team builds most
 *  (a fact, a dimension, a model cleanup, ...). Each is a prompt template in
 *  prompts/<name>.md, so the terminal also has it as /<name>; the menu sends the
 *  template's text, which uses the request and project context and names the
 *  coop-standards articles that apply. The window's empty page offers the first
 *  three (desktop/renderer/welcome.mjs EXAMPLES). */
export const TASK_GUIDES: ReadonlyArray<{ name: string; label: string; fallback: string }> = Object.freeze([
  { name: "new-fact", label: "\u{1F4CA}  Set up a fact table", fallback: "Guide me through setting up a new gold fact table in SQL, following the Cooptimize standards. Use the workflow’s When to ask rule to settle the grain, sources, dimensions and measures, and write a spec for my approval before editing anything." },
  { name: "new-dimension", label: "\u{1F9E9}  Set up a dimension", fallback: "Guide me through setting up a new gold dimension table in SQL, following the Cooptimize standards. Use the workflow’s When to ask rule to settle the business key, sources and attributes, and write a spec for my approval before editing anything." },
  { name: "clean-model", label: "\u{1F9F9}  Clean up a semantic model", fallback: "Review a Power BI semantic model against the Cooptimize semantic model standards, list what to fix most important first, and fix only what I approve." },
  { name: "dax-measure", label: "\u{1F9EE}  Add or fix a DAX measure", fallback: "Help me add or fix a DAX measure in a Power BI semantic model, following the Cooptimize DAX and Measure Metadata standards. Use the workflow’s When to ask rule to settle the business question, and wait for my approval before editing." },
  { name: "new-load", label: "\u{1F504}  Build a silver load or gold view", fallback: "Help me build or change a silver table load or a gold view or stored procedure in SQL, following the Cooptimize standards. Use the workflow’s When to ask rule to settle the layer, object and sources, and write a spec for my approval before editing anything." },
  { name: "model-table", label: "\u{1F517}  Add a table to the model and relate it", fallback: "Help me add a SQL table to a Power BI semantic model and relate it, following the Cooptimize semantic model standards. Use the workflow’s When to ask rule to settle the model and table, and wait for my approval before editing." },
  { name: "clean-unused", label: "\u{1F5D1}\uFE0F  Clean up unused tables and columns", fallback: "Help me find tables and columns nothing uses any more, from the data_doc lineage and sql_impact on dev, and remove them safely. List the candidates with their evidence and what the docs cannot see, wait for my approval, change dev only one item at a time, and prepare the promotion script for a person to run." },
]);

/** A guide's text: prompts/<name>.md under the coop root without its `# /name`
 *  heading, or the one-line fallback when the file cannot be read. */
export function taskGuidePrompt(name: string, root = process.env.COOP_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")): string {
  const guide = TASK_GUIDES.find((g) => g.name === name);
  try {
    const text = readFileSync(join(root, "prompts", `${name}.md`), "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const body = text.replace(/^#\s+\/\S+[^\n]*\n+/, "").trim();
    if (body) return body;
  } catch {
    // fall through to the one-line version
  }
  return guide ? guide.fallback : "";
}

/** The task guides, then the seven common workflows (master plan FR1, section 9), each wired to a prompt,
 *  skill or native wizard coop already ships. A choice either runs a native wizard
 *  or sends a friendly, first-person request AS the user (the menu just pre-writes
 *  the prompt a newcomer would otherwise have to compose); the agent uses the workflow’s
 *  question rule for missing details. The retired `sql-review` / `dax-review` tools are the standards
 *  self-check now (ST1), so item 1 asks for that. */
export function buildStartMenu(): MenuItem[] {
  return [
    ...TASK_GUIDES.map((guide) => ({
      label: guide.label,
      run: async (pi: ExtensionAPI) => { pi.sendUserMessage(taskGuidePrompt(guide.name), { deliverAs: "followUp" }); },
    })),
    {
      label: "🔎  Check SQL, DAX or a model against our standards",
      run: async (pi) => {
        pi.sendUserMessage(
          "I'd like to check some T-SQL / Fabric Warehouse SQL, DAX, or a semantic model against our Cooptimize standards. Use the workflow’s When to ask rule to identify the file or folder, read it, compare it with the standards articles you were given for that domain, and walk me through what does not meet them (with file and line references and the standard section each one comes from). For a semantic model, also run bpa_review when Tabular Editor is configured.",
          { deliverAs: "followUp" },
        );
      },
    },
    {
      label: "🧭  Trace the impact of a change",
      run: async (pi) => {
        pi.sendUserMessage(
          "Before I change something, I want to see its impact. Use the workflow’s When to ask rule to identify the SQL object, table, measure, or semantic model. For a live SQL object run sql_impact first, then use the data_doc lineage for the same object, and show me what's upstream and downstream and what could break.",
          { deliverAs: "followUp" },
        );
      },
    },
    {
      label: "🛠️  Fix or edit an object on dev, with approval",
      run: async (pi) => {
        pi.sendUserMessage(
          "I want to fix or edit a SQL object, a DAX measure or a semantic model on the dev target. Use coop-workflow’s When to ask rule to settle the change. For authored SQL, DAX or model changes, use the quick lane if eligible or the full lane. In the full lane use /spec-first and /slice-next with plan approval and verification on dev. Honor every write approval.",
          { deliverAs: "followUp" },
        );
      },
    },
    { label: "📚  Document a warehouse or semantic model", run: documentDataFlow },
    { label: "🏗️  Start a client project (set up or edit this Coop project)", run: runProjectWizard },
    {
      label: "📝  Write today's log or a handoff",
      run: async (pi) => {
        pi.sendUserMessage(
          "Help me write up my work. Use the workflow’s When to ask rule to settle whether I need the daily log or weekly roll-up (daily-logger) or a handoff (/handoff), then help me capture what I worked on and turn it into a clean entry.",
          { deliverAs: "followUp" },
        );
      },
    },
    {
      label: "🔐  Sign in or check health",
      run: async (pi) => {
        pi.sendUserMessage(
          "Check that this machine is ready: run `coop doctor` and explain anything that is not green in plain language, with the exact command to fix it. If Azure sign-in is missing for this project's tenant, give me the `az login --tenant <id> --allow-no-subscriptions` command to run. If `coop doctor` says my COOP profile is missing, tell me to pick \"Start a client project\" from /start (it asks my name) or run `coop onboard`.",
          { deliverAs: "followUp" },
        );
      },
    },
  ];
}

/** True when this Pi process should open the Start Here menu once at startup: the
 *  launcher sets COOP_FIRST_RUN=1 on the first interactive launch per profile dir
 *  (master plan FR1). Only a dialog-capable TUI can show it. */
export function shouldOpenFirstRunMenu(
  ctx: Pick<ExtensionContext, "hasUI" | "mode">,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return ctx.hasUI && ctx.mode === "tui" && /^(1|true|yes|on)$/i.test(env.COOP_FIRST_RUN || "");
}

/** Render the on-demand Start Here menu and dispatch the choice. */
async function showStartMenu(pi: ExtensionAPI, ctx: any): Promise<void> {
  if (typeof ctx?.ui?.select !== "function") {
    notify(ctx, "This coop build has no menu UI here — just type what you'd like to do.", "info");
    return;
  }
  const items = buildStartMenu();
  const options = [...items.map((i) => i.label), TYPE_IT];
  const choice = await ctx.ui.select(`${MENU_TITLE}\n${MENU_HELP}`, options);
  if (!choice || choice === TYPE_IT) return; // Esc / dismiss / "type it myself" → normal blank prompt
  const item = items.find((i) => i.label === choice);
  if (item) await item.run(pi, ctx);
}

// ---------------------------------------------------------------------------
// Compaction over the chosen transport (issue #236)
//
// Pi 0.87.1 (and still 1.5.2) builds its compaction request without the session's
// `transport` setting: `AgentSession._runDefaultCompaction()` calls `compact()` with
// no transport, so the OpenAI Codex provider falls back to "auto" and opens a
// WebSocket for the summary request even when `/settings` says `sse`. On a large
// context that request can sit silent until `WebSocket idle timeout after 300000ms`,
// for manual `/compact` and threshold/overflow compaction alike.
//
// Bounded workaround until upstream forwards the transport: when the effective Pi
// settings say `transport: "sse"` and the model is one whose provider reads
// `transport` (Codex), coop answers `session_before_compact` with a compaction it
// generated through Pi's own exported `compact()`, passing a stream function that
// forwards `transport` and the idle timeout. Every other transport, model, or
// error on the way in returns `undefined`, so Pi's default path is untouched. A
// provider failure DURING the SSE summary propagates: Pi reports
// `session_compact_failed` (fromExtension) and keeps the session history intact.

/** Pi `settings.json` keys this hook reads (global agent dir only; `transport` is global-only). */
export interface PiTransportSettings {
  transport: "auto" | "sse" | "websocket" | "websocket-cached";
  /** HTTP/WebSocket idle timeout Pi would apply (`retry.provider.timeoutMs`, else `httpIdleTimeoutMs`, else 300000). */
  timeoutMs: number;
  retry: { enabled: boolean; maxRetries: number; baseDelayMs: number; maxAgentDelayMs: number };
}

const PI_DEFAULT_HTTP_IDLE_TIMEOUT_MS = 300000;
const PI_DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 60000;
/** Provider APIs whose stream options honour `transport` (Pi 1.5.2: only Codex). */
export const TRANSPORT_AWARE_APIS = new Set(["openai-codex-responses"]);

function timeoutSetting(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value === 0 ? 2147483647 : Math.floor(value);
}

/** Read the transport-related keys of `<agentDir>/settings.json` the way Pi resolves them. */
export function readPiTransportSettings(dir: string = coopAgentDir()): PiTransportSettings {
  let raw: any = {};
  try {
    raw = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
  } catch {
    raw = {};
  }
  if (!raw || typeof raw !== "object") raw = {};
  let transport: PiTransportSettings["transport"] = "auto";
  if (raw.transport === "sse" || raw.transport === "websocket" || raw.transport === "websocket-cached") transport = raw.transport;
  else if (!("transport" in raw) && typeof raw.websockets === "boolean") transport = raw.websockets ? "websocket" : "sse";
  const retry = raw.retry && typeof raw.retry === "object" ? raw.retry : {};
  const provider = retry.provider && typeof retry.provider === "object" ? retry.provider : {};
  const timeoutMs =
    timeoutSetting(provider.timeoutMs) ?? timeoutSetting(raw.httpIdleTimeoutMs) ?? PI_DEFAULT_HTTP_IDLE_TIMEOUT_MS;
  return {
    transport,
    timeoutMs,
    retry: {
      enabled: typeof retry.enabled === "boolean" ? retry.enabled : true,
      maxRetries: typeof retry.maxRetries === "number" ? retry.maxRetries : 3,
      baseDelayMs: typeof retry.baseDelayMs === "number" ? retry.baseDelayMs : 2000,
      maxAgentDelayMs: typeof retry.maxAgentDelayMs === "number" ? retry.maxAgentDelayMs : PI_DEFAULT_MAX_AGENT_RETRY_DELAY_MS,
    },
  };
}

/** Seams for tests; production loads Pi's own `compact()` and pi-ai's `streamSimple()` lazily. */
export interface CompactionTransportDeps {
  readSettings: () => PiTransportSettings;
  loadCompact: () => Promise<(...args: any[]) => Promise<any>>;
  loadStreamSimple: () => Promise<(model: any, context: any, options?: any) => any>;
  /** Session thinking level when the event context carries none (`pi.getThinkingLevel`). */
  getThinkingLevel?: () => unknown;
}

const defaultCompactionTransportDeps: CompactionTransportDeps = {
  readSettings: () => readPiTransportSettings(),
  loadCompact: async () => (await import("@earendil-works/pi-coding-agent")).compact,
  loadStreamSimple: async () => (await import("@earendil-works/pi-ai")).streamSimple,
};

/**
 * `session_before_compact` handler. Returns `{ compaction }` only when coop ran the
 * summary itself over the configured SSE transport; `undefined` leaves Pi's default.
 */
export function createCompactionTransportHandler(deps: CompactionTransportDeps = defaultCompactionTransportDeps) {
  return async (event: any, ctx: any): Promise<{ compaction: any } | undefined> => {
    let settings: PiTransportSettings;
    let compact: (...args: any[]) => Promise<any>;
    let streamSimple: (model: any, context: any, options?: any) => any;
    let auth: any;
    const model = ctx?.model;
    try {
      settings = deps.readSettings();
      if (settings.transport !== "sse") return undefined;
      if (!model || !TRANSPORT_AWARE_APIS.has(String(model.api))) return undefined;
      if (!event?.preparation) return undefined;
      compact = await deps.loadCompact();
      streamSimple = await deps.loadStreamSimple();
      auth = await ctx.modelRegistry?.getApiKeyAndHeaders?.(model);
    } catch {
      return undefined; // seam unavailable on this Pi: keep Pi's own compaction
    }
    if (!auth || auth.ok === false) return undefined;
    const headers: Record<string, string> | undefined = auth.headers
      ? Object.fromEntries(Object.entries(auth.headers).filter(([, v]) => typeof v === "string") as [string, string][])
      : undefined;
    const requestModel = auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;
    let thinkingLevel = ctx.thinkingLevel;
    if (thinkingLevel === undefined && deps.getThinkingLevel) {
      try { thinkingLevel = deps.getThinkingLevel(); } catch { thinkingLevel = undefined; }
    }
    const streamFn = (m: any, context: any, options: any = {}) =>
      streamSimple(m, context, {
        ...options,
        transport: settings.transport,
        timeoutMs: options.timeoutMs ?? settings.timeoutMs,
        maxRetries: options.maxRetries ?? settings.retry.maxRetries,
        maxRetryDelayMs: options.maxRetryDelayMs ?? settings.retry.maxAgentDelayMs,
      });
    const compaction = await compact(
      event.preparation,
      requestModel,
      auth.apiKey,
      headers,
      event.customInstructions,
      event.signal,
      thinkingLevel,
      streamFn,
      auth.env,
      settings.retry,
      undefined, // retry callbacks: Pi's spinner is not reachable from here
      undefined, // sessionId: a fresh routing id, as Pi's own compaction uses
    );
    return { compaction };
  };
}

// ---------------------------------------------------------------------------
// Codex sign-in refresh on a long session
//
// Pi 0.87.1 (and still 1.5.2) caches the OpenAI Codex WebSocket per session and
// account for up to 55 minutes and keeps reusing it after Pi refreshes the
// ChatGPT sign-in token, so a long conversation keeps talking over a connection
// opened with the previous token. The official Codex client keys its cached
// connection on the auth revision and drops it on every refresh. After a refresh
// the Codex backend can reject the next turn with "native turn auth context
// mismatch: scopes"; Pi treats that as final, so the session stayed stuck until
// coop was restarted.
//
// coop mirrors the official client and recovers in place:
// - before each Codex request, when the stored sign-in token differs from the one
//   the session last used, close the session's cached Codex connections
//   (pi-ai's `cleanupSessionResources`) so the request opens a fresh one;
// - when a turn still fails with an auth context mismatch, close them too and mark
//   the error as a lost connection, so Pi's own auto-retry (`retry` settings,
//   backoff, failed attempt kept out of the model's view) sends it again.
// Only a token fingerprint is kept in memory, never the token. Other providers,
// other errors and every failure on the way in leave Pi's behaviour unchanged.

/** The Codex backend's rejection of a turn sent with a stale sign-in context. */
export const CODEX_AUTH_CONTEXT_MISMATCH = /auth context mismatch/i;
/** Appended to the error so Pi's retry pattern ("connection lost") picks it up. */
export const CODEX_AUTH_RETRY_NOTE = "coop reset the Codex connection after a sign-in refresh: connection lost, retrying";

/** Seams for tests; production loads pi-ai's `cleanupSessionResources` lazily. */
export interface CodexAuthRecoveryDeps {
  loadCleanup: () => Promise<(sessionId?: string) => void>;
}

const defaultCodexAuthRecoveryDeps: CodexAuthRecoveryDeps = {
  loadCleanup: async () => (await import("@earendil-works/pi-ai")).cleanupSessionResources,
};

function isCodexModel(model: any): boolean {
  return Boolean(model) && TRANSPORT_AWARE_APIS.has(String(model.api));
}

function sessionIdOf(ctx: any): string | undefined {
  try {
    const id = ctx?.sessionManager?.getSessionId?.();
    return typeof id === "string" && id ? id : undefined;
  } catch {
    return undefined;
  }
}

/** `before_provider_request` + `message_end` handlers for the Codex sign-in refresh. */
export function createCodexAuthRecovery(deps: CodexAuthRecoveryDeps = defaultCodexAuthRecoveryDeps) {
  const lastTokenBySession = new Map<string, string>();
  const resetConnections = async (sessionId: string): Promise<boolean> => {
    try {
      const cleanup = await deps.loadCleanup();
      if (typeof cleanup !== "function") return false;
      cleanup(sessionId);
      return true;
    } catch {
      return false;
    }
  };
  return {
    /** Never changes the payload; closes stale connections when the token changed. */
    beforeProviderRequest: async (_event: any, ctx: any): Promise<undefined> => {
      try {
        const model = ctx?.model;
        const sessionId = sessionIdOf(ctx);
        if (!sessionId || !isCodexModel(model)) return undefined;
        const auth = await ctx.modelRegistry?.getApiKeyAndHeaders?.(model);
        if (!auth || auth.ok === false || typeof auth.apiKey !== "string" || !auth.apiKey) return undefined;
        const fingerprint = createHash("sha256").update(auth.apiKey).digest("hex").slice(0, 16);
        const previous = lastTokenBySession.get(sessionId);
        lastTokenBySession.set(sessionId, fingerprint);
        if (previous !== undefined && previous !== fingerprint) await resetConnections(sessionId);
      } catch {
        // Best effort: the request goes out exactly as Pi built it.
      }
      return undefined;
    },
    /** Turns the stale-sign-in rejection into a retryable error after a reset. */
    messageEnd: async (event: any, ctx: any): Promise<{ message: any } | undefined> => {
      const message = event?.message;
      if (!message || message.role !== "assistant" || message.stopReason !== "error") return undefined;
      const text = typeof message.errorMessage === "string" ? message.errorMessage : "";
      if (!CODEX_AUTH_CONTEXT_MISMATCH.test(text) || text.includes(CODEX_AUTH_RETRY_NOTE)) return undefined;
      if (message.api !== undefined && !TRANSPORT_AWARE_APIS.has(String(message.api))) return undefined;
      const sessionId = sessionIdOf(ctx);
      if (!sessionId || !(await resetConnections(sessionId))) return undefined;
      lastTokenBySession.delete(sessionId);
      return { message: { ...message, errorMessage: `${text} (${CODEX_AUTH_RETRY_NOTE})` } };
    },
    /** Forget fingerprints when the process's sessions end. */
    clear: () => lastTokenBySession.clear(),
  };
}

// ---------------------------------------------------------------------------
// Fresh-context standards check (master plan SC1)
//
// One separate model request that sees only the change and the standards
// articles, never the conversation that wrote it. Pure helpers: lib/standards-check.mjs.
// ---------------------------------------------------------------------------

/** Seams for tests; production loads pi-ai's `completeSimple()` lazily. */
export interface StandardsCheckDeps {
  readSettings: () => PiTransportSettings;
  loadComplete: () => Promise<(model: any, context: any, options?: any) => Promise<any>>;
  standards: (query: string, cwd: string) => { records: readonly any[] };
  collect: (files: string[], cwd: string) => ReturnType<typeof collectChange>;
  getThinkingLevel?: () => unknown;
}

const defaultStandardsCheckDeps: StandardsCheckDeps = {
  readSettings: () => readPiTransportSettings(),
  loadComplete: async () => (await import("@earendil-works/pi-ai/compat")).completeSimple,
  // refresh:false: the task's own start already refreshed the wiki; the check never waits on the network.
  standards: (query, cwd) => buildStandardsContext(query, { cwd, refresh: false }),
  collect: (files, cwd) => collectChange(files, cwd),
};

/** `standards_check` execute(): never throws; an unavailable check says so and leaves the in-context self-check standing. */
export function createStandardsCheck(deps: StandardsCheckDeps = defaultStandardsCheckDeps) {
  const reply = (text: string, details: Record<string, unknown>) => ({ content: [{ type: "text" as const, text }], details: { tool: "standards_check", ...details } });
  const unavailable = (why: string) => reply(`standards_check unavailable: ${why}. Do the step 7 self-check yourself, rule by rule, and say the fresh check did not run.`, { state: "unavailable", reason: why });
  return async (_id: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) => {
    const files: string[] = Array.isArray(params?.files) ? params.files.map((f: unknown) => String(f)) : [];
    if (!files.length) return reply("standards_check: pass `files`, the SQL, DAX or model files you changed.", { state: "no_files" });
    let change: ReturnType<typeof collectChange>;
    try { change = deps.collect(files, ctx.cwd); } catch (e: any) { return unavailable(`could not read the change (${String(e?.message || e).slice(0, 120)})`); }
    if (!change.checked.length) return reply(`standards_check: nothing to check. Not checked: ${change.skipped.join("; ") || "no files"}.`, { state: "nothing_to_check", skipped: change.skipped });
    const plan = checkPlan(change);
    let standards: { titles: string[]; text: string };
    try {
      standards = standardsForChecker(deps.standards(standardsQuery(change.checked.map((c) => c.file), change.text), ctx.cwd).records as any[]);
    } catch (e: any) { return unavailable(`the standards could not be resolved (${String(e?.message || e).slice(0, 120)})`); }
    if (!standards.titles.length) return unavailable("no standards articles apply to these files");
    const model = ctx?.model;
    let complete: (model: any, context: any, options?: any) => Promise<any>;
    let auth: any;
    let settings: PiTransportSettings;
    try {
      if (!model) return unavailable("no model is selected");
      settings = deps.readSettings();
      complete = await deps.loadComplete();
      auth = await ctx.modelRegistry?.getApiKeyAndHeaders?.(model);
    } catch { return unavailable("this Pi does not expose a one-off model request"); }
    if (!auth || auth.ok === false) return unavailable("the model sign-in is not available");
    const headers: Record<string, string> | undefined = auth.headers
      ? Object.fromEntries(Object.entries(auth.headers).filter(([, v]) => typeof v === "string") as [string, string][])
      : undefined;
    const requestModel = auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;
    let thinkingLevel = ctx.thinkingLevel;
    if (thinkingLevel === undefined && deps.getThinkingLevel) {
      try { thinkingLevel = deps.getThinkingLevel(); } catch { thinkingLevel = undefined; }
    }
    const options: Record<string, unknown> = { signal, apiKey: auth.apiKey, headers, env: auth.env, cacheRetention: "none", sessionId: randomUUID(), timeoutMs: settings.timeoutMs, maxRetries: settings.retry.maxRetries };
    if (settings.transport === "sse" && TRANSPORT_AWARE_APIS.has(String(model.api))) options.transport = settings.transport;
    if (model.reasoning && typeof thinkingLevel === "string" && thinkingLevel !== "off") {
      // QL1: a small change (SMALL_CHANGE_LINES or fewer) is read at low effort; the checker still sees every line and article.
      options.reasoning = plan.light && ["medium", "high", "xhigh"].includes(thinkingLevel) ? "low" : thinkingLevel;
    }
    let response: any;
    try {
      response = await complete(requestModel, {
        systemPrompt: CHECKER_SYSTEM_PROMPT,
        messages: [{ role: "user", content: [{ type: "text", text: checkerUserPrompt(change.text, standards.text) }], timestamp: Date.now() }],
      }, options);
    } catch (e: any) { return unavailable(`the model request failed (${String(e?.message || e).slice(0, 160)})`); }
    if (!response || response.stopReason === "error" || response.stopReason === "aborted") return unavailable(`the model request failed (${String(response?.errorMessage || response?.stopReason || "no response").slice(0, 160)})`);
    const answer = (Array.isArray(response.content) ? response.content : []).filter((c: any) => c?.type === "text").map((c: any) => String(c.text || "")).join("");
    const parsed = parseFindings(answer, { titles: standards.titles, files: change.checked.map((c) => c.file) });
    if (!parsed.ok) return unavailable("the checker's answer was not readable");
    const result = { findings: parsed.findings, dropped: parsed.dropped, checked: change.checked, skipped: change.skipped, truncated: change.truncated, titles: standards.titles };
    return reply(findingsText(result), { state: "ok", ...result, effort: options.reasoning ?? null, changedLines: plan.changedLines });
  };
}

export default function coopTools(pi: ExtensionAPI) {
  // Client instructions (CW1): the switch as this extension instance read it when
  // Pi loaded it; client_rules and /correct are registered from this one reading.
  const clientRulesRegistered = clientRulesSwitch();
  // The first sql_source status of a session names a missing commit line once
  // per repository; session_start forgets them (one Pi process can carry
  // several sessions and folders: the dev VM, 2026-10-21, never saw it).
  const commitHintShown = new Set<string>();
  pi.registerTool({
    name: "sql_impact",
    label: "SQL impact (live catalog trace)",
    description: "Read-only live impact trace of ONE SQL object on the contract's default dev/test sql_targets entry: three fixed parameterized catalog queries for downstream dependents, upstream references and columns. An unavailable section means the target could not be asked; an empty downstream list means none visible to this principal in this database, never 'could not look'. Accepts only `object`.",
    promptSnippet: "Live catalog trace of one SQL object's dependents, references and columns",
    promptGuidelines: [
      "Before planning or editing a live SQL object, call sql_impact with its name, then data_doc lineage for the same object when built docs exist, and report drift between them. Metadata only: use fabric_sql_query for rows.",
    ],
    parameters: SQL_IMPACT_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const details = await runFabricSqlHelper(params, signal, ctx.cwd, "sql_impact.py");
      const docsHint = builtLineageDir(ctx.cwd) ? " Built lineage docs exist here: call data_doc (command=\"lineage\") for the same object to cover the rest of the estate." : "";
      const section = (name: string) => {
        const part = details?.[name];
        if (!part || typeof part !== "object") return `${name}: ?`;
        return part.state === "ok" ? `${name}: ${part.count}${part.truncated ? "+" : ""}${name === "downstream" ? " visible" : ""}` : `${name}: unavailable`;
      };
      const text = details?.ok
        ? modelText(
          `sql_impact: ${details.object?.schema}.${details.object?.name} (${details.object?.type}) on ${details.target?.kind} ${details.target?.environment}: ${["downstream", "upstream", "columns"].map(section).join(", ")}.${docsHint}`,
          sqlImpactLines(details, contractTableMapping(ctx.cwd)),
          "query sys.dm_sql_referencing_entities or INFORMATION_SCHEMA.COLUMNS with fabric_sql_query for the rest",
        )
        : `sql_impact unavailable: ${String(details?.state || "internal_error")}.${sqlStateHint(details)}`;
      return { content: [{ type: "text" as const, text }], details };
    },
  });

  pi.registerTool({
    name: "catalog_snapshot",
    label: "Catalog snapshot",
    description: "Committed dev catalog snapshot: one file per table, view, procedure and function. command=status (default): exists and how old. command=snapshot: read the dev/test catalog read-only (never production) and rewrite the folder to commit.",
    promptSnippet: "Committed dev catalog snapshot: status or refresh",
    promptGuidelines: [
      "Read the object's snapshot file before writing SQL; if the snapshot is missing or stale, offer catalog_snapshot (command=\"snapshot\") once.",
    ],
    parameters: CATALOG_SNAPSHOT_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const command = params?.command === "snapshot" ? "snapshot" : "status";
      if (command === "status") {
        const status = catalogSnapshotStatus(ctx.cwd);
        const text = status
          ? `catalog_snapshot status: ${status.state} (${status.path}, ${status.environment}${status.takenAt ? `, taken ${status.takenAt}, ${status.ageDays ?? "?"} day(s) old, max ${status.maxAgeDays}` : ""}${status.objects ? `; ${CATALOG_COUNT_KEYS.map((key) => `${status.objects![key]} ${key}`).join(", ")}` : ""}).`
          : "catalog_snapshot status: no .coop/project.yml above this folder, so no snapshot location.";
        return { content: [{ type: "text" as const, text }], details: status || { state: "project_unavailable" } };
      }
      const details = await runFabricSqlHelper({ command }, signal, ctx.cwd, "catalog_snapshot.py");
      const counts = details?.objects ? CATALOG_COUNT_KEYS.map((key) => `${details.objects[key] ?? 0} ${key}`).join(", ") : "";
      const lines: string[] = [];
      if (Array.isArray(details?.unavailable)) for (const item of details.unavailable) lines.push(`- unavailable: ${String(item)}`);
      if (details?.skipped) lines.push(`- ${details.skipped} object(s) skipped (unsafe name or unreadable definition; see manifest.json)`);
      if (details?.truncated?.objects || details?.truncated?.columns) lines.push("- the catalog is larger than the snapshot caps; the manifest says which list was cut");
      const text = details?.ok
        ? modelText(
          `catalog_snapshot: wrote ${counts} under ${details.path} (${details.target?.environment} ${details.target?.kind} ${details.target?.database}, taken ${details.taken_at}). Ask the user to commit that folder with the client repository; read <schema>/<name>.sql there before writing SQL against an object.`,
          lines,
          "see manifest.json in the snapshot folder",
        )
        : `catalog_snapshot unavailable: ${String(details?.state || "internal_error")}.${sqlStateHint(details)}${compareToolHint(details)}${details?.state === "output_not_snapshot" ? ` The folder ${details.path} holds files that are not a coop snapshot; move them or set catalog.path in .coop/project.yml.` : ""}`;
      return { content: [{ type: "text" as const, text }], details };
    },
  });

  pi.registerTool({
    name: "schema_compare",
    label: "Schema compare",
    description: "Read-only compare of two schemas (sql_targets entries, the snapshot or a repo's .sql files) with an ordered promotion script. Writes report.md and deploy.sql under .coop/schema-compare, never runs them.",
    promptSnippet: "Compare dev, prod or repo schemas; ordered promotion script, nothing applied",
    promptGuidelines: [
      "To move SQL changes between environments, call schema_compare first; deploy.sql is the person's to run. Pass only the choices the user names for this run: the project file holds the client's defaults.",
    ],
    parameters: SCHEMA_COMPARE_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const input: Record<string, unknown> = {};
      if (typeof params?.source === "string") input.source = params.source;
      if (typeof params?.target === "string") input.target = params.target;
      if (Array.isArray(params?.schemas)) input.schemas = params.schemas;
      if (Array.isArray(params?.exclude)) input.exclude = params.exclude;
      if (Array.isArray(params?.rebuild)) input.rebuild = params.rebuild;
      if (typeof params?.commented === "boolean") input.commented = params.commented;
      const details = await runFabricSqlHelper(input, signal, ctx.cwd, "schema_compare.py");
      const lines: string[] = [];
      for (const c of Array.isArray(details?.changes) ? details.changes : []) {
        const name = c.kind === "schema" ? String(c.schema) : `${c.schema}.${c.name}`;
        lines.push(`- ${c.kind} ${name}: ${c.action}${c.destructive ? " (destructive)" : ""}${c.cosmetic ? ` (${c.cosmetic} only)` : ""}${c.detail ? `, ${c.detail}` : ""}`);
      }
      if (details?.changes_truncated) lines.push("- more changes in report.md");
      for (const choice of Array.isArray(details?.choices) ? details.choices : []) lines.push(`- choice: ${String(choice)}`);
      for (const note of Array.isArray(details?.notes) ? details.notes : []) lines.push(`- note: ${String(note)}`);
      if (details?.complete === false) lines.push("- partial: a side was not read whole, so a missing difference proves nothing; unknown changes are compared by hand");
      const side = (s: any) => `${s?.environment ?? "?"}${s?.set ? `@${s.set}` : ""} ${s?.kind ?? ""} ${s?.database ?? ""}`.trim();
      // The list below is the whole diff: report.md repeats it for people, and
      // deploy.sql is read only when promoting, so a compare costs one tool result.
      const where = details?.changes_truncated
        ? `The first ${Array.isArray(details?.changes) ? details.changes.length : 0} changes are listed below; the full table is ${details?.path}/report.md. The script, ${details?.path}/deploy.sql, is for promoting: open it only when the user wants to promote.`
        : `Every change is listed below; ${details?.path}/report.md repeats this table for people, so do not read it. The script, ${details?.path}/deploy.sql, is for promoting: open it only when the user wants to promote.`;
      // report-detail.md (coop-schema-compare 0.1.17+) is the reviewer's account of what differs:
      // named for the person, never read to answer.
      const reviewer = typeof details?.detail === "string" && details.detail ? ` For a reviewer, ${details?.path}/${details.detail} says what changed in each object; point the user to it and do not read it.` : "";
      const text = details?.ok
        ? modelText(
          `schema_compare: ${side(details.source)} -> ${side(details.target)}: ${details.counts?.total ?? 0} difference(s) (${details.counts?.add ?? 0} add, ${details.counts?.alter ?? 0} alter, ${details.counts?.drop ?? 0} drop, ${details.counts?.destructive ?? 0} destructive${details.counts?.cosmetic ? `; ${details.counts.cosmetic} formatting or column-order only` : ""}). Script: ${details.script?.statements ?? 0} statement(s) to run, ${details.script?.commented ?? 0} commented out, ${details.script?.destructive ?? 0} destructive object(s). ${where}${reviewer} Nothing was applied; a run against the target goes through the governed write path, one statement at a time, after the user has read the script.`,
          lines,
          "see report.md",
        )
        : `schema_compare unavailable: ${String(details?.state || "internal_error")}${details?.side ? ` (side: ${details.side})` : ""}.${sqlStateHint(details)}${compareToolHint(details)}${details?.state === "snapshot_missing" ? " No committed catalog snapshot exists; run catalog_snapshot (command=\"snapshot\") first or compare a live entry." : ""}${details?.state === "snapshot_incomplete" ? " The committed snapshot is damaged (a file its manifest lists is missing or unreadable); take it again with catalog_snapshot (command=\"snapshot\")." : ""}${details?.state === "target_invalid" ? " That side is not a ready sql_targets entry in .coop/project.yml: add sql_targets.<env> (or sql_targets.named.<set>.<env> for <env>@<set>) with /setup-project or the Project pane, then /new." : ""}${details?.state === "repo_missing" ? " No repositories entry with role sql or mixed and a local_path matches; name one as repo:<name>." : ""}${details?.state === "repo_ambiguous" ? " Several sql or mixed repositories exist; name one as repo:<name>." : ""}${details?.state === "repo_unavailable" ? " That repository folder (or its sql_root/subfolder) does not exist on this machine." : ""}${details?.state === "setting_invalid" ? ` ${details.setting} in .coop/project.yml is not valid.` : ""}`;
      return { content: [{ type: "text" as const, text }], details };
    },
  });

  // Registered only while the user's switch is on (/sql-source on, then /new or
  // a restart): off, the tool and its guidance cost no model context at all.
  // The marker below puts it in the all-on budget total only (context-budget.py).
  // coop:feature sql-source
  if (sqlSourceEnabled()) pi.registerTool({
    name: "sql_source",
    label: "SQL source control",
    // Metadata kept short: every string here is fixed context (scripts/check-context-budget.ps1).
    description: "SQL source control (coop-sqlsc): checkout, status, script dev to files, get_latest files to dev, commit (asks; never pushes), init.",
    promptSnippet: "SQL source control: checkout, status, script, get_latest",
    promptGuidelines: [
      "Under SQL source control: sql_source checkout before changing an object (stop if someone else has it); script after a live dev change, get_latest after a file edit, then commit with a message. Off, not set up or not installed: carry on as usual.",
    ],
    parameters: SQL_SOURCE_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const input = sqlSourceInput(params);
      if ("error" in input) {
        return { content: [{ type: "text" as const, text: `sql_source: ${input.error}.` }], details: { state: "input_invalid", error: input.error } };
      }
      // Switched off since this session started (/sql-source off): say so.
      if (!sqlSourceEnabled()) return { content: [{ type: "text" as const, text: SQL_SOURCE_OFF }], details: { state: "off" } };
      const contract = findProjectContract(ctx.cwd);
      const config = findSqlscConfig(ctx.cwd, contract);
      // Setting up (Aaron, 2026-10-21): git init when needed, then sqlsc init;
      // the guardrails asked once before this runs.
      if (input.command === "init") {
        if (config) return { content: [{ type: "text" as const, text: `sql_source init: already set up (${config}); run sql_source status.` }], details: { state: "already_set_up", config } };
        const where = sqlscInitRoot(ctx.cwd, contract);
        if ("error" in where) return { content: [{ type: "text" as const, text: `sql_source init: ${where.error}.` }], details: { state: "no_repository" } };
        const file = join(where.root, "sqlsc.yml");
        const notes: string[] = [];
        let res;
        try {
          if (!existsSync(join(where.root, ".git"))) {
            const git = await pi.exec("git", ["init", where.root], { cwd: where.root, signal });
            if (git.code !== 0) return { content: [{ type: "text" as const, text: `sql_source init: git init failed: ${(git.stderr || git.stdout).trim().slice(0, 200)}` }], details: { state: "failed" } };
            notes.push(`- git init: ${where.root} is a new git repository (no remote yet: a person adds it and pushes)`);
          }
          res = await pi.exec(SQLSC_BIN, sqlSourceArgs(input, file, ""), { cwd: where.root, signal });
        } catch (e: any) {
          return { content: [{ type: "text" as const, text: SQL_SOURCE_NOT_INSTALLED }], details: { state: "not_installed", error: errMsg(e) } };
        }
        let out: any = null;
        try { out = JSON.parse(res.stdout); } catch { /* not JSON */ }
        if (!out) return { content: [{ type: "text" as const, text: `sql_source init failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}` }], details: { state: "failed", exitCode: res.code } };
        const { head, lines } = sqlSourceText(input, out);
        lines.push(...notes);
        // The commit permissions the new repository needs (2026-11-11): the
        // person sees the exact project-file change and approves it on its own;
        // declined or headless, nothing is written and the line says how.
        if (out.ok !== false) {
          const allowed = commitLine(file, contract);
          if (!allowed.covered) {
            const interactive = ctx?.hasUI && typeof ctx?.ui?.confirm === "function";
            const repair = await sqlscPermissionsCommand({ cwd: ctx.cwd, configFile: file, contractPath: contract, confirm: interactive ? (t: string, m: string) => askConfirm(ctx, t, m) : null });
            if (repair.wrote) lines.push(`- ${repair.text} The baseline commit waits for that.`);
            else lines.push(`- the baseline commit needs ${allowed.line}; ${repair.state === "declined" ? "the user declined the change" : repair.text.replace(/\s+/g, " ").slice(0, 600)}`);
          }
        }
        return { content: [{ type: "text" as const, text: modelText(head, lines, "") }], details: { state: out.ok === false ? "refused" : "ok", command: "init", config: file, result: out } };
      }
      if (!config) return { content: [{ type: "text" as const, text: SQL_SOURCE_NOT_SET_UP }], details: { state: "not_set_up" } };
      let email = "";
      try {
        const res = await pi.exec("git", ["-C", dirname(config), "config", "--get", "user.email"], { cwd: dirname(config), signal });
        if (res.code === 0) email = res.stdout.trim();
      } catch { /* no git: no identity */ }
      const agent = agentIdentity(email);
      if (!agent) return { content: [{ type: "text" as const, text: SQL_SOURCE_NO_USER }], details: { state: "no_user", config } };
      let res;
      let pullNote = "";
      try {
        // Nothing lost between SSMS and the files: before scripting, read status
        // and refuse objects changed on both sides (lib/sqlsc.mjs scriptConflicts).
        if (input.command === "script") {
          const status = await pi.exec(SQLSC_BIN, sqlSourceArgs({ ...input, command: "status", objects: [], environment: "" }, config, agent), { cwd: dirname(config), signal });
          // A failed or unreadable status proves nothing: stop before writing (#414).
          const preflight = signal?.aborted ? { ok: false as const, reason: "cancelled" } : scriptPreflight(status);
          if (!preflight.ok) {
            return { content: [{ type: "text" as const, text: scriptPreflightText(preflight.reason) }], details: { state: "preflight_failed", command: input.command, config, user: agent, reason: preflight.reason, exitCode: status.code } };
          }
          const conflicts = scriptConflicts(preflight.out, input.objects);
          if (conflicts.length) {
            const { head, lines } = scriptConflictText(conflicts);
            return { content: [{ type: "text" as const, text: modelText(head, lines, "name fewer objects") }], details: { state: "conflict", command: input.command, config, user: agent, conflicts } };
          }
        }
        // Pull first (Aaron, 2026-10-20): a teammate may have pushed since this
        // copy last pulled. coop fetches and checks that the branch can
        // fast-forward, or stops; the pull itself is sqlsc's, so that it sees
        // which files came in and holds them back (#435).
        if (input.command === "commit") {
          const pull = await checkUpstream((bin, args, opts) => pi.exec(bin, args, { ...opts, signal }), dirname(config));
          if (!pull.ok) {
            return { content: [{ type: "text" as const, text: pullRefusalText(pull) }], details: { state: "behind", command: input.command, config, user: agent, pull } };
          }
          pullNote = pull.behind ? pull.note : "";
        }
        res = await pi.exec(SQLSC_BIN, sqlSourceArgs(input, config, agent, input.command === "commit" ? preparedByLabel(coopVersion()) : ""), { cwd: dirname(config), signal });
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: SQL_SOURCE_NOT_INSTALLED }], details: { state: "not_installed", error: errMsg(e) } };
      }
      let out: any = null;
      try { out = JSON.parse(res.stdout); } catch { /* not JSON */ }
      if (!out && (res.code === 127 || /not recognized|not found|ENOENT/i.test(res.stderr))) {
        return { content: [{ type: "text" as const, text: SQL_SOURCE_NOT_INSTALLED }], details: { state: "not_installed" } };
      }
      if (!out) {
        const text = `sql_source ${input.command} failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`;
        return { content: [{ type: "text" as const, text }], details: { state: "failed", exitCode: res.code } };
      }
      const { head, lines } = sqlSourceText(input, out);
      if (input.command === "commit" && out.git && out.git.pulled) lines.push(`- sqlsc pulled ${out.git.pulled} commit(s) from ${out.git.upstream || "the upstream"} first${Array.isArray(out.git.pulled_files) && out.git.pulled_files.length ? ` (brought in ${out.git.pulled_files.join(", ")})` : ""}`);
      else if (pullNote) lines.push(`- ${pullNote}`);
      // The first status of a session names the project-file line coop's
      // commits need when it is missing (Aaron, 2026-10-21).
      if (input.command === "status" && !commitHintShown.has(config) && out.ok !== false) {
        commitHintShown.add(config);
        const allowed = commitLine(config, contract);
        if (!allowed.covered) lines.push(allowed.conflicts.length
          ? `- coop cannot commit these files: agent_never_commit for this repository has ${allowed.conflicts.join(", ")}; the user narrows that rule by hand (coop never removes one), then /new`
          : `- coop can commit these files only once the project file has ${allowed.line}, then /new`);
      }
      // A commit releases coop's own checkouts of what it committed, like a
      // person's Check in (Aaron, 2026-10-21); sqlsc refuses anyone else's.
      const committed = input.command === "commit" ? committedObjects(out) : [];
      if (committed.length) {
        let released: any = null;
        try {
          const rel = await pi.exec(SQLSC_BIN, sqlSourceArgs({ ...input, command: "release", objects: committed, environment: "" }, config, agent), { cwd: dirname(config), signal });
          released = JSON.parse(rel.stdout);
        } catch { /* no answer: the line below says the checkout stays */ }
        // The file list can fill modelText before a refused checkout is shown.
        lines.unshift(...commitReleaseLines(committed, released));
      }
      return {
        content: [{ type: "text" as const, text: modelText(head, lines, "run sql_source with fewer objects") }],
        details: { state: out.ok === false ? "refused" : "ok", command: input.command, config, user: agent, result: out },
      };
    },
  });

  // Client instructions (CW1): the one way coop adds to the client's corrections
  // log, through the Add / Edit / No card. Registered only while the switch is on
  // (then /new or a restart); the marker below puts it in the all-on total only.
  // coop:feature instructions
  if (clientRulesRegistered) pi.registerTool({
    name: "client_rules",
    label: "Client instructions",
    // Metadata kept short: every string here is fixed context (scripts/check-context-budget.ps1).
    description: "Add an approved correction to the client's instructions (asks: Add / Edit / No).",
    promptSnippet: "Save a correction the user gave",
    promptGuidelines: ["When the user corrects how you work for this client, offer client_rules with one sentence; it asks them first."],
    parameters: CLIENT_RULES_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const command = String((params as any)?.command || "add_correction");
      if (command !== "add_correction") return { content: [{ type: "text" as const, text: `client_rules: unknown command ${command}.` }], details: { state: "input_invalid" } };
      const outcome = await approveCorrection(ctx, String((params as any)?.text ?? ""), new Date(), signal);
      return { content: [{ type: "text" as const, text: correctionText(outcome) }], details: outcome };
    },
  });

  pi.registerTool({
    name: "fabric_sql_query",
    label: "Fabric SQL Query (pyodbc fallback)",
    description: "Governed pyodbc read of one bounded SELECT against the contract's default sql_targets entry, or the entry `environment` names (dev, test or prod, to compare them, or <env>@<set> for a second engine under sql_targets.named such as dev@serverless), (Azure SQL, Fabric SQL database, Synapse serverless, Fabric Warehouse/Lakehouse), or the canonical Fabric SQL target without sql_targets. When a managed fabric-sqlendpoint MCP tool exists, attempt it first and call fabric_sql_query only after that actual attempt fails (unavailable/missing, authentication, timeout, connection, transport). Never use it for SQL/business/query rejection. Accepts no target, server, credential, or token fields.",
    promptSnippet: "Post-MCP-failure pyodbc fallback for one bounded Fabric SELECT TOP read",
    promptGuidelines: [
      "With a managed fabric-sqlendpoint MCP server, attempt it first; call fabric_sql_query only after an actual unavailable/authentication/timeout/connection/transport/tool-missing failure, never for SQL/business/query rejection, and never cascade automatically. Direct sql_targets kinds (Azure SQL, Fabric SQL database, Synapse) have no MCP server: fabric_sql_query is the live read route.",
      "Use only one plain SELECT with a literal TOP bound; mutations, batches, cross-database names, and unbounded reads are rejected before authentication or connection.",
    ],
    parameters: FABRIC_SQL_QUERY_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const details = await runFabricSqlHelper(params, signal, ctx.cwd);
      const text = details?.ok
        ? modelText(
          `fabric_sql_query: ${details.row_count} row(s) returned${details.truncated ? " (capped)" : ""}.`,
          sqlRowLines(details),
          "narrow the SELECT (fewer columns or a smaller TOP) to see them",
        )
        : `fabric_sql_query unavailable: ${String(details?.state || "internal_error")}.${sqlStateHint(details)}`;
      return { content: [{ type: "text" as const, text }], details };
    },
  });

  pi.registerTool({
    name: "standards_check",
    label: "Standards check (fresh look)",
    description: "Read-only second look at files you changed: a separate model request sees only the change and the standards.",
    promptSnippet: "Fresh standards check of your change",
    promptGuidelines: [
      "Before presenting a SQL, DAX or model change, call standards_check once with the changed files; fix its findings or state why not.",
    ],
    parameters: STANDARDS_CHECK_PARAMS,
    executionMode: "sequential",
    execute: createStandardsCheck({ ...defaultStandardsCheckDeps, getThinkingLevel: () => pi.getThinkingLevel() }) as any,
  });

  pi.registerTool({
    name: "bpa_review",
    label: "Tabular Editor BPA",
    description:
      "Run Tabular Editor BPA against semantic-model files using built-in or configured rules and return findings as JSON. Advisory only — never edits model files.",
    promptSnippet: "Check semantic models with Tabular Editor BPA (advisory, JSON output)",
    promptGuidelines: [
      "Use bpa_review to check semantic models before proposing or reviewing changes.",
      "Treat results as advisory; summarize findings by severity.",
    ],
    parameters: REVIEW_PARAMS,
    executionMode: "parallel",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const contract = findProjectYml(ctx.cwd);
      if (!contract) return { content: [{ type: "text" as const, text: "No .coop/project.yml found." }] };
      const cfg = contractTeConfig(safeRead(contract));
      if (!cfg.enabled) return { content: [{ type: "text" as const, text: "Tabular Editor CLI is not enabled in .coop/project.yml." }] };
      if (!cfg.exe) return { content: [{ type: "text" as const, text: "Tabular Editor executable_path is missing in .coop/project.yml." }] };
      const legacy = /^TabularEditor(?:\.exe)?$/i.test(cfg.exe.replace(/\\/g, "/").split("/").pop() || "");
      if (legacy && !cfg.rules) return { content: [{ type: "text" as const, text: "Legacy TabularEditor.exe requires bpa_rules_path. Configure the cross-platform te CLI to use built-in rules." }] };

      let models = cfg.models;
      const p = params as ReviewParams;
      if (p.paths && p.paths.length) models = p.paths;
      if (!models.length) return { content: [{ type: "text" as const, text: "No semantic models to review (none in project.yml power_bi.semantic_models or passed explicitly)." }] };

      const allFindings: any[] = [];
      const allSummary = { error: 0, warning: 0, info: 0 };
      let finalCode = 0;
      let allStdout = "";
      let allStderr = "";
      let ruleErrors = 0;
      const invocations: string[][] = [];

      for (const model of models) {
        const projectRoot = resolve(contract, "..", "..");
        const absModel = isAbsolute(model) ? model : resolve(projectRoot, model);
        const absRules = cfg.rules ? resolve(projectRoot, cfg.rules) : "";
        const args = legacy ? [absModel, "-A", absRules, "-V"] :
          ["bpa", "run", "--model", absModel, "--output-format", "json", "--non-interactive", ...(absRules ? ["--rules", absRules] : [])];
        invocations.push(args);
        let res;
        try {
          res = await pi.exec(cfg.exe, args, { cwd: ctx.cwd, signal });
        } catch (e: any) {
          return {
            content: [{ type: "text" as const, text: `Failed to run Tabular Editor: ${errMsg(e)}` }],
            details: { tool: "bpa_review", analysisFailed: true, invocations },
          };
        }
        allStdout += res.stdout + "\n";
        allStderr += (res.stderr || "") + "\n";
        if (res.code !== 0) finalCode = res.code;
        let parsed;
        try {
          parsed = parseBpaOutput(res.stdout, legacy);
        } catch (e: any) {
          return {
            content: [{ type: "text" as const, text: `BPA results could not be read (exit ${res.code}): ${errMsg(e)}` }],
            details: { tool: "bpa_review", analysisFailed: true, invocations, exitCode: res.code, reportRejected: true, stdout: allStdout, stderr: allStderr },
          };
        }
        const { findings, summary } = parsed;
        ruleErrors += parsed.ruleErrors || 0;
        allFindings.push(...findings.map((finding: any) => ({ ...finding, file: absModel })));
        allSummary.error += summary.error;
        allSummary.warning += summary.warning;
        allSummary.info += summary.info;
        if (res.code !== 0 && !(res.code === 1 && findings.length > 0 && !parsed.ruleErrors)) {
          return {
            content: [{ type: "text" as const, text: `Tabular Editor BPA did not complete successfully (exit ${res.code}). See details for diagnostics and any partial findings.` }],
            details: { tool: "bpa_review", analysisFailed: true, invocations, exitCode: res.code, report: { findings: allFindings, summary: allSummary, ruleErrors }, stdout: allStdout, stderr: allStderr },
          };
        }
      }

      const report = { findings: allFindings, summary: allSummary, ruleErrors };
      const scopeLine = `Scope: ${models.join(", ")}`;
      return {
        content: [{
          type: "text" as const,
          text: modelText(
            `${summarizeReview("bpa_review", report, allStdout, finalCode)}\n${scopeLine}${ruleErrors ? `\nBPA could not evaluate ${ruleErrors} rule(s); results are incomplete.` : ""}`,
            bpaFindingLines(allFindings, models.length > 1),
            "fix the errors shown, then re-run bpa_review",
          ),
        }],
        details: { tool: "bpa_review", analysisFailed: ruleErrors > 0, invocations, report, exitCode: finalCode, stdout: allStdout, stderr: allStderr },
      };
    },
  });

  // Pi reads error overrides from tool_result hooks, not from execute's result.
  pi.on("tool_result", async (event: any) => {
    if (event.toolName === "bpa_review" && event.details?.analysisFailed === true) return { isError: true };
  });

  pi.registerTool({
    name: "data_doc",
    label: "Data Documentation",
    description:
      "Understand and document whatever SQL and/or Power BI source is available with coop-data-doc. Commands: 'scan' (default) writes the lineage graph (graph.json); 'build' also writes per-object Markdown docs and a portal, indexed by manifest.json; 'check' is a CI staleness gate; 'lineage' lists ONE object's upstream inputs, downstream dependents and relationships; 'impact' lists every downstream object that changed source files feed. Any stage of source coverage is valid. Without a coop-data-doc.yml or built graph, proceed without it (an aid, not a gate): never 'scan' or 'build' unasked; name /setup-docs only if the user asks. Outputs are committable; source is never touched.",
    promptSnippet: "SQL+Power BI estate: lineage graph, one object's up/downstream, what a change feeds",
    promptGuidelines: [
      "When built lineage docs exist, call data_doc with command='lineage', object='<name>' before changing a SQL object, DAX measure or semantic model. Don't reconstruct lineage by hand; without built docs, sql_impact is the check.",
      "After editing SQL, DAX or model source files and before presenting the change, call data_doc with command='impact', files=[the changed paths] and report every downstream object it lists.",
      "Default to 'lineage' and 'impact' (read-only); 'scan' or 'build' only when the user asks. Read the focused per-object Markdown via manifest.json, not the whole tree.",
      "Without a coop-data-doc.yml or built graph ('no built graph'), proceed without it; no scan, build or /setup-docs unless the user asks.",
    ],
    parameters: DATADOC_PARAMS,
    executionMode: "sequential",
    async execute(_id, params, signal, _onUpdate, ctx) {
      const p = params as { command?: string; object?: string; depth?: number; files?: string[]; against?: string };
      const command = p.command || "scan";

      // --- lineage: one object's up/downstream from the BUILT graph (read-only) ---
      if (command === "lineage") {
        if (!p.object || !p.object.trim()) {
          return {
            content: [{ type: "text" as const, text: "data_doc lineage needs an 'object' (e.g. 'dbo.fact_sales' or a table/measure name)." }],
            details: { tool: "coop-data-doc", command },
          };
        }
        // Options first, then `--` so a model-supplied object that starts with `-`
        // is treated as a positional name, not parsed as a coop-data-doc flag.
        const args = ["lineage"];
        if (p.depth && p.depth > 0) args.push("--depth", String(Math.floor(p.depth)));
        args.push("--", p.object.trim());
        let res;
        try {
          res = await pi.exec("coop-data-doc", args, { cwd: dataDocCwd(ctx.cwd), signal });
        } catch (e: any) {
          return {
            content: [{ type: "text" as const, text: `coop-data-doc could not run: ${errMsg(e)}. Is it installed? (coop install)` }],
            details: { tool: "coop-data-doc", command, error: errMsg(e) },
          };
        }
        let parsed: any = null;
        try {
          parsed = JSON.parse(res.stdout);
        } catch {
          /* leave parsed null */
        }
        const noGraph = /no built graph/i.test(res.stderr + res.stdout);
        const text =
          res.code === 0 && parsed
            ? lineageText(parsed, p.object, contractTableMapping(ctx.cwd))
            : noGraph
              ? NO_GRAPH_TEXT
              : `lineage failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`;
        return {
          content: [{ type: "text" as const, text }],
          details: { tool: "coop-data-doc", command, object: p.object, exitCode: res.code, lineage: parsed ?? res.stdout, stderr: res.stderr },
        };
      }

      // --- impact: every downstream object the changed files feed (read-only) ---
      if (command === "impact") {
        const files = (p.files || []).map((f) => String(f).trim()).filter(Boolean);
        const against = String(p.against || "").trim();
        if (!files.length && !against) {
          return {
            content: [{ type: "text" as const, text: "data_doc impact needs `files` (the changed source files) or `against` (a git ref whose committed graph.json is the baseline)." }],
            details: { tool: "coop-data-doc", command },
          };
        }
        if (against && (against.startsWith("-") || !/^[\w./~^@{}-]+$/.test(against))) {
          return {
            content: [{ type: "text" as const, text: `data_doc impact: '${against}' is not a git ref name.` }],
            details: { tool: "coop-data-doc", command, against },
          };
        }
        // `--opt=value` keeps a value that starts with '-' from being read as a flag.
        const args = ["impact", "--format=json", "--evidence"];
        if (against) args.push(`--git=${against}`);
        else {
          // Without a ref the current built graph is its own baseline: the
          // changed files seed the impact, and their objects' downstream is read
          // from the graph as built.
          const graphDir = builtLineageDir(ctx.cwd);
          if (!graphDir) {
            return { content: [{ type: "text" as const, text: NO_GRAPH_TEXT }], details: { tool: "coop-data-doc", command } };
          }
          args.push(`--baseline=${join(graphDir, "graph.json")}`);
        }
        for (const file of impactFileArgs(files, ctx.cwd)) args.push(`--files=${file}`);
        let res;
        try {
          res = await pi.exec("coop-data-doc", args, { cwd: dataDocCwd(ctx.cwd), signal });
        } catch (e: any) {
          return {
            content: [{ type: "text" as const, text: `coop-data-doc could not run: ${errMsg(e)}. Is it installed? (coop install)` }],
            details: { tool: "coop-data-doc", command, error: errMsg(e) },
          };
        }
        let parsed: any = null;
        try {
          parsed = JSON.parse(res.stdout);
        } catch {
          /* leave parsed null */
        }
        const seededBy = files.length
          ? `${files.length} changed file(s)${against ? ` against ${against}` : ""}`
          : `the rebuilt graph against ${against}`;
        const text =
          res.code === 0 && parsed
            ? impactText(parsed, seededBy)
            : /no built graph/i.test(res.stderr + res.stdout)
              ? NO_GRAPH_TEXT
              : `impact failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`;
        return {
          content: [{ type: "text" as const, text }],
          details: { tool: "coop-data-doc", command, files, against, args, exitCode: res.code, impact: parsed ?? res.stdout, stderr: res.stderr },
        };
      }

      // --- scan / build / check ---
      let res;
      try {
        res = await pi.exec("coop-data-doc", [command], { cwd: dataDocCwd(ctx.cwd), signal });
      } catch (e: any) {
        return {
          content: [{ type: "text" as const, text: `coop-data-doc could not run: ${errMsg(e)}. Is it installed? (coop install)` }],
          details: { tool: "coop-data-doc", error: errMsg(e) },
        };
      }
      const tail = String(res.stdout || "").split("\n").slice(-25).join("\n");
      // No coop-data-doc.yml yet → point at the in-agent setup wizard (but it's optional).
      const missingConfig = /Config file not found|No coop-data-doc\.yml/i.test(res.stderr + res.stdout);
      const setupHint = missingConfig
        ? `\n\nThis folder has no coop-data-doc.yml. Work without lineage docs (sql_impact is the gate) and do not run scan or build again; the user sets docs up with /setup-docs when they want them.`
        : "";
      return {
        content: [
          {
            type: "text" as const,
            text:
              `coop-data-doc ${command} finished (exit ${res.code}).\n` +
              (res.code === 0 && (command === "scan" || command === "build")
                ? `Machine-readable artifacts: graph.json${command === "build" ? " + manifest.json + Markdown docs + portal" : ""}.\n`
                : "") +
              `\n${tail}${setupHint}`,
          },
        ],
        details: { tool: "coop-data-doc", command, exitCode: res.code, stderr: res.stderr },
      };
    },
  });

  // Normal sessions start at the prompt. The only automatic handoff is the model
  // provider login required when a fresh install has no credentials yet.
  // #236: honour `transport: "sse"` for manual and automatic compaction.
  pi.on(
    "session_before_compact",
    createCompactionTransportHandler({ ...defaultCompactionTransportDeps, getThinkingLevel: () => pi.getThinkingLevel() }),
  );

  // A long Codex session survives a sign-in refresh (see createCodexAuthRecovery).
  const codexAuthRecovery = createCodexAuthRecovery();
  pi.on("before_provider_request", codexAuthRecovery.beforeProviderRequest);
  pi.on("message_end", codexAuthRecovery.messageEnd);

  pi.on("session_start", async (_event: SessionStartEvent, ctx: ExtensionContext) => {
    // The contract native SQL runs against is the one this session starts with
    // (#284); /new, /resume and /fork re-read it here.
    noteContractSnapshot(ctx.cwd);
    commitHintShown.clear();
    // The lineage context is per session (SQ8): a session switch starts empty, and
    // the files of Pi processes that are gone leave with it.
    clearLineageContext();
    pendingSqlEdits.clear();
    try { pruneLineageContexts(); } catch { /* best effort */ }
    // Learning-nudge lifecycle is per SESSION: reset the failure tally, the
    // dedupe set, and the once-only flags so a fresh session can be nudged
    // again. Turns within one session accumulate (two failures across two
    // turns can trigger the nudge).
    sessionToolFailures = 0;
    seenToolErrorIds.clear();
    learningNudgeAnnounced = false;
    announcedTeamKnowledge = false;
    // The hidden lineage, Fabric-target and catalog-snapshot notes are per
    // session too: a /new, /resume or /fork starts a fresh context that needs them again.
    announcedCwds.clear();
    announcedFabricTargets.clear();
    announcedSqlTargets.clear();
    announcedPlatformEquivalents.clear();
    announcedCatalogSnapshots.clear();
    announcedProjectGaps.clear();
    // Docs built from the live dev database: refresh when over a week old (background).
    void refreshLiveDocs(pi, ctx).catch(() => { /* never break a session start */ });
    const primedLogin = primeModelLogin(ctx);
    // The shared project file (C1): say once per session when the team's copy
    // moved, when this copy is unshared, or when the team has a file this
    // checkout lacks. Never applied silently; the guardrails keep their snapshot.
    try {
      const note = projectFileNote(ctx.cwd);
      if (note) notify(ctx, note.text, note.state === "team-newer" ? "warning" : "info");
    } catch { /* best effort */ }
    // The Features list (FEATURES-DESIGN): one line naming the features that are
    // on for this client (~/.coop/config); nothing at all while every one is off.
    try {
      const features = featuresOnLine();
      if (features) notify(ctx, features, "info");
    } catch { /* best effort */ }
    // Daily lineage refresh (CW6): the last background run's one line ("Docs
    // refreshed 08:21, 3 files changed." or why it was skipped), when it ran in
    // the last day. Off reads nothing.
    try {
      if (featureEnabled("docs-refresh")) {
        const refreshed = docsRefreshNotice();
        if (refreshed) notify(ctx, refreshed.text, refreshed.level);
      }
    } catch { /* best effort */ }
    // Client instructions (CW1): one line saying what was loaded, and one per line
    // or file left out and why. Off reads nothing at all.
    // Pi re-runs this extension for /new (a new runtime), so the tool and command
    // follow the switch there. Should a Pi keep this instance across a session
    // start, keep them in step with the note: off hides client_rules from the
    // model; on without them registered loads nothing and says to restart coop.
    const rulesSwitch = clientRulesSwitch();
    clientRulesOn = rulesSwitch && clientRulesRegistered;
    if (rulesSwitch && !clientRulesRegistered) notify(ctx, CLIENT_RULES_RESTART, "info");
    if (clientRulesRegistered) syncClientRulesTool(rulesSwitch);
    pinClientRulesRoot(null);
    if (clientRulesOn) {
      try {
        const rules = loadClientRules(pinClientRulesRoot(ctx.cwd));
        notify(ctx, clientRulesLine(rules), "info");
        for (const problem of clientRulesProblems(rules)) notify(ctx, problem, "warning");
      } catch { /* a bad file never blocks a session */ }
    }
    // First launch (master plan FR1): the common-workflows menu, once per profile
    // dir. The flag is cleared first so `/new` in the same process never reopens it.
    if (shouldOpenFirstRunMenu(ctx)) {
      delete process.env.COOP_FIRST_RUN;
      try {
        if (primedLogin) {
          notify(ctx, "After you sign in, run /start for the menu of common workflows.", "info");
        } else {
          await showStartMenu(pi, ctx);
        }
      } catch (e: any) {
        notify(ctx, `Couldn't open the menu: ${errMsg(e)}. Run /start any time, or just type what you'd like to do.`, "error");
      }
    }
  });

  // --- Native lineage awareness + required daily-log postcondition ----------
  // Once per folder, if BUILT coop-data-doc outputs exist, inject an (agent-visible,
  // human-hidden) note so coop consults the lineage for up/downstream impact before
  // touching an object. Every turn whose project contract requires a daily task log
  // also gets a system-prompt postcondition. Silent when neither applies; wrapped so
  // contract/logging guidance can never break a turn.
  const announcedCwds = new Set<string>();
  const announcedFabricTargets = new Set<string>();
  const announcedSqlTargets = new Set<string>();
  const announcedPlatformEquivalents = new Set<string>();
  // SQ8: the SQL object each in-flight edit or write is about (by toolCallId).
  const pendingSqlEdits = new Map<string, string>();
  const announcedCatalogSnapshots = new Set<string>();
  const announcedProjectGaps = new Set<string>();
  let announcedTeamKnowledge = false;
  // Client instructions (CW1): the switch as this session read it (session start).
  let clientRulesOn = clientRulesRegistered;
  // Hide client_rules from the model while the switch is off (and show it again,
  // only if coop hid it); Pi has no way to unregister a tool.
  let clientRulesHidden = false;
  const syncClientRulesTool = (on: boolean) => {
    try {
      const names = (pi as any).getActiveTools?.();
      if (!Array.isArray(names)) return;
      if (!on && names.includes("client_rules")) { (pi as any).setActiveTools(names.filter((n: string) => n !== "client_rules")); clientRulesHidden = true; }
      else if (on && clientRulesHidden) { if (!names.includes("client_rules")) (pi as any).setActiveTools([...names, "client_rules"]); clientRulesHidden = false; }
    } catch { /* best effort: the tool itself refuses while off */ }
  };
  let sessionToolFailures = 0;
  // Distinct failed tool_result events (dedupe by toolCallId so a replayed
  // result is never counted twice).
  const seenToolErrorIds = new Set<string>();
  let learningNudgeAnnounced = false;
  let dailyRun: {
    requirement: DailyLogRequirement;
    baselineMtime: number;
    meaningful: boolean;
    logTouched: boolean;
  } | null = null;
  const pendingDailyEffects = new Map<string, DailyLogToolEffect>();
  const missedLogAt = new Map<string, number>();

  // Quick lane (row QL1): the standards articles go into the conversation once.
  // A later prompt in the same area whose articles are already in the model's
  // context (same text, same revision) gets a one-line reminder instead of the
  // ~7-8K tokens again. Compaction, /new, /tree or a fork that drops the earlier
  // message drops it from this view too, so the articles are sent again.
  function standardsInContext(ctx: ExtensionContext): string {
    try {
      const entries = (ctx as any)?.sessionManager?.buildContextEntries?.();
      if (!Array.isArray(entries)) return "";
      return entries
        .filter((entry: any) => entry?.type === "custom_message")
        .map((entry: any) => typeof entry.content === "string"
          ? entry.content
          : Array.isArray(entry.content) ? entry.content.map((part: any) => (part && typeof part.text === "string" ? part.text : "")).join("\n") : "")
        .join("\n");
    } catch {
      return ""; // no view of the context: send the articles, as before
    }
  }

  pi.on("before_agent_start", async (event, ctx: ExtensionContext) => {
    try {
      const cwd: string = ctx.cwd;
      const standardsContext = buildStandardsContext(event.prompt || "", { cwd });
      pendingDailyEffects.clear();
      const requirement = requiredDailyLog(cwd);
      dailyRun = requirement && !dailyLogOptOut(event.prompt || "")
        ? { requirement, baselineMtime: fileMtime(requirement.logPath), meaningful: false, logTouched: false }
        : null;

      if (!requirement) {
        try { ctx.ui.setStatus("coop-daily-log", undefined); } catch { /* best effort */ }
      }

      if (requirement) {
        const warnedAt = missedLogAt.get(requirement.logPath);
        if (warnedAt && fileMtime(requirement.logPath) > warnedAt) {
          missedLogAt.delete(requirement.logPath);
          try { ctx.ui.setStatus("coop-daily-log", undefined); } catch { /* best effort */ }
        }
      }

      let message: any;
      if (!announcedCwds.has(cwd)) {
        const outAbs = builtLineageDir(cwd);
        if (outAbs) {
          announcedCwds.add(cwd);
          const relOut = relative(cwd, outAbs) || ".";
          message = {
            customType: "coop-lineage",
            display: false,
            content:
              `An observed lineage graph is available under ${relOut}: graph.json${existsSync(join(outAbs, "manifest.json")) ? ", manifest.json" : ""}. Its coverage may be partial or unknown; empty lineage does not prove zero impact. ` +
              `BEFORE analyzing or changing any SQL object, DAX measure, or semantic model, look up its observed up/downstream impact via the data_doc tool (command="lineage", object="<name>"). ${existsSync(join(outAbs, "manifest.json")) ? "Read available object docs via manifest.json and its immediate neighbors. " : "Use the graph as it is; do not run data_doc build on your own. "}If the graph looks stale, say so once; the user decides whether to rebuild it.`,
            details: { outputDir: relOut },
          };
        }
      }

      // Once per contract: hand the agent the Warehouse target the contract
      // already pins so a simple read skips the discovery detour.
      const fabricTarget = fabricTargetNote(cwd);
      if (fabricTarget && !announcedFabricTargets.has(fabricTarget.contractPath)) {
        announcedFabricTargets.add(fabricTarget.contractPath);
        if (message) {
          message.content = `${message.content}\n\n${fabricTarget.content}`;
        } else {
          message = {
            customType: "coop-fabric-target",
            display: false,
            content: fabricTarget.content,
            details: { contractPath: fabricTarget.contractPath },
          };
        }
      }

      const sqlTargets = sqlTargetsNote(cwd);
      if (sqlTargets && !announcedSqlTargets.has(sqlTargets.contractPath)) {
        announcedSqlTargets.add(sqlTargets.contractPath);
        if (message) message.content = `${message.content}\n\n${sqlTargets.content}`;
        else message = { customType: "coop-sql-targets", display: false, content: sqlTargets.content, details: { contractPath: sqlTargets.contractPath } };
      }

      // Once per contract, only when the file lists them: the Azure to Fabric
      // equivalents (platform_equivalents). A file without the list adds nothing.
      const equivalents = platformEquivalentsNote(cwd);
      if (equivalents && !announcedPlatformEquivalents.has(equivalents.contractPath)) {
        announcedPlatformEquivalents.add(equivalents.contractPath);
        if (message) message.content = `${message.content}\n\n${equivalents.content}`;
        else message = { customType: "coop-platform-equivalents", display: false, content: equivalents.content, details: { contractPath: equivalents.contractPath } };
      }

      // Once per folder: the committed catalog snapshot (SQ9), so SQL work starts
      // from the tables and columns that exist, or from an offer to snapshot them.
      if (!announcedCatalogSnapshots.has(cwd)) {
        const catalogNote = catalogSnapshotNote(cwd);
        if (catalogNote) {
          announcedCatalogSnapshots.add(cwd);
          if (message) {
            message.content = `${message.content}\n\n${catalogNote}`;
          } else {
            message = { customType: "coop-catalog-snapshot", display: false, content: catalogNote };
          }
        }
      }

      if (!announcedTeamKnowledge) {
        const tk = teamKnowledgeNote();
        if (tk) {
          announcedTeamKnowledge = true;
          if (message) {
            message.content = `${message.content}\n\n${tk}`;
          } else {
            message = {
              customType: "coop-team-knowledge",
              display: false,
              content: tk,
            };
          }
        }
      }

      // The model's context text, read once per turn and only when a check needs it.
      let contextText: string | null = null;
      const contextNow = () => (contextText === null ? (contextText = standardsInContext(ctx)) : contextText);
      if (standardsContext.records.length) {
        const patternTexts = standardsContext.patterns.map((pattern: any) => {
          const snippets = pattern.sections.map((section: any) => `### ${section.heading} (${section.path})\n${section.content}`).join("\n\n");
          return `[semantic_model] optional authority=${pattern.authority_class} source=${pattern.source} root=${pattern.source_root} selective=true (relevant Incremental BI excerpts only; not mandatory)${snippets ? `\n${snippets}` : ""}`;
        });
        const content = standardsMessageContent(standardsContext.records as any[], patternTexts, contextNow());
        if (message) message.content = `${message.content}\n\n${content}`;
        else message = {
          customType: "coop-standards",
          display: false,
          content,
          // Pi message details cross a structured-clone boundary: expose data only,
          // never the executable resolver.
          details: {
            domains: standardsContext.domains,
            records: standardsContext.records,
            patterns: standardsContext.patterns,
          },
        };
      }

      // Once per folder, after the standards (whose message type callers key on): the
      // sections an older project file lacks (A2), so coop
      // offers /setup-project instead of working around a missing sql_targets.prod
      // or schema_compare with prompt-only choices.
      if (!announcedProjectGaps.has(cwd)) {
        const gapsNote = projectGapsNote(cwd);
        if (gapsNote) {
          announcedProjectGaps.add(cwd);
          if (message) {
            message.content = `${message.content}\n\n${gapsNote}`;
          } else {
            message = { customType: "coop-project-gaps", display: false, content: gapsNote };
          }
        }
      }

      // Client instructions (CW1), last: read every turn (an approved correction
      // applies at once) and sent again whenever the note with this exact text is
      // no longer in the model's context (new session, compaction, /new, a fork),
      // as QL1 does for the standards. Off reads nothing.
      if (clientRulesOn) {
        try {
          const rules = loadClientRules(sessionClientRulesRoot(cwd));
          if (rules.note && !noteInContext(rules, contextNow())) {
            if (message) message.content = `${message.content}\n\n${rules.note}`;
            else message = { customType: "coop-client-instructions", display: false, content: rules.note, details: { files: rules.loaded, hash: rules.hash } };
          }
        } catch { /* a bad file never breaks a turn */ }
      }

      if (!message && !requirement) return;
      return {
        ...(message ? { message } : {}),
        ...(requirement
          ? { systemPrompt: `${event.systemPrompt}\n\n${dailyLogSystemInstruction(requirement)}` }
          : {}),
      };
    } catch {
      return; // never break a turn
    }
  });

  pi.on("tool_call", async (event: any, ctx: ExtensionContext) => {
    try { await holdLineageForEdit(event, ctx); } catch { /* the context is an aid; the gate decides */ }
    if (!dailyRun) return;
    const effect = dailyLogToolEffect(event.toolName, event.input || {}, ctx.cwd, dailyRun.requirement.logPath);
    if (effect !== "none") pendingDailyEffects.set(event.toolCallId, effect);
  });

  // --- Session lineage context (master plan SQ8) ------------------------------
  // Before an edit or write of a .sql file, coop holds the downstream of the object
  // the file defines: the committed catalog snapshot first (local), then the built
  // lineage docs (coop-data-doc, local); the live catalog only through sql_impact,
  // whose result lands here too. An object already in the context costs no lookup.
  // The guardrails (loaded after this extension, so their hook runs after this
  // one) read the same store and stop an edit whose lookup never happened.
  const EDIT_LINEAGE_TIMEOUT_MS = 15_000;
  function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("timeout")), ms);
      promise.then((v) => { clearTimeout(timer); done(v); }, (e) => { clearTimeout(timer); fail(e); });
    });
  }
  async function holdLineageForEdit(event: any, ctx: ExtensionContext): Promise<void> {
    const tool = event?.toolName;
    if (tool !== "edit" && tool !== "write") return;
    // Pi's edit and write drop one leading `@` (resolveToCwd): look up the file Pi opens.
    const rawPath = String(event?.input?.path ?? "").replace(/^@/, "");
    if (!/\.sql$/i.test(rawPath)) return;
    const filePath = resolve(ctx.cwd, expandHomePath(rawPath));
    const content = tool === "write" ? String(event.input?.content ?? "") : "";
    const prepared = prepareEditContext(ctx.cwd, filePath, content);
    if (!prepared) return;
    if (prepared.entry.sources.docs === "absent" && builtLineageDir(ctx.cwd)) {
      let found: any = null;
      let asked = false;
      try {
        // Bounded: the context is an aid and the gate decides, so a companion that
        // hangs (a huge graph, a first-run antivirus scan) must not hold the edit.
        const res = await withTimeout(pi.exec("coop-data-doc", ["lineage", "--", prepared.object], { cwd: dataDocCwd(ctx.cwd) }), EDIT_LINEAGE_TIMEOUT_MS);
        let parsed: any = null;
        try { parsed = JSON.parse(res.stdout); } catch { parsed = null; }
        if (res.code === 0 && parsed) found = lineageFromDocs(parsed);
        // Only a companion that ran counts as the docs asked (same rule as the
        // explicit data_doc lineage path): a crash or a missing graph is not a miss.
        asked = res.code === 0 || !!found;
      } catch { asked = false; }
      if (asked) recordLineage(prepared.object, "docs", found);
    }
    if (event.toolCallId !== undefined && event.toolCallId !== null) pendingSqlEdits.set(String(event.toolCallId), prepared.object);
  }

  pi.on("tool_result", async (event: any) => {
    try {
      if (event.toolName === "sql_impact") {
        const resolved = event.details?.object;
        const object = resolved?.name ? `${resolved.schema || "dbo"}.${resolved.name}` : String(event.input?.object ?? "");
        if (!object) return;
        // Any answer counts as the live catalog asked: a target that could not be
        // reached is a miss the gate accepts, never a lookup owed forever.
        recordLineage(object, "live", lineageFromSqlImpact(event.details));
        return;
      }
      if (event.toolName === "data_doc" && event.details?.command === "lineage" && event.details.object) {
        const parsed = event.details.lineage;
        const found = parsed && typeof parsed === "object" ? lineageFromDocs(parsed) : null;
        if (event.details.exitCode === 0 || found) recordLineage(String(event.details.object), "docs", found);
        return;
      }
      const object = pendingSqlEdits.get(String(event.toolCallId));
      if (!object) return;
      pendingSqlEdits.delete(String(event.toolCallId));
      if (event.isError) return;
      const line = lineageSummaryLine(lineageEntry(object));
      if (!line) return;
      const content = Array.isArray(event.content) ? event.content : [{ type: "text", text: String(event.content ?? "") }];
      return { content: [...content, { type: "text", text: line }] };
    } catch {
      return;
    }
  });

  pi.on("session_shutdown", async () => {
    codexAuthRecovery.clear();
    clearLineageContext();
    pendingSqlEdits.clear();
  });

  pi.on("tool_result", async (event: any) => {
    if (event.isError) {
      // Count DISTINCT failed calls: a replayed delivery of the same
      // toolCallId must never increment the tally twice.
      const id = event.toolCallId;
      if (id === undefined || id === null) {
        sessionToolFailures++;
      } else if (!seenToolErrorIds.has(id)) {
        seenToolErrorIds.add(id);
        sessionToolFailures++;
      }
    }
    if (!dailyRun) return;
    const effect = pendingDailyEffects.get(event.toolCallId);
    pendingDailyEffects.delete(event.toolCallId);
    if (!effect || event.isError) return;
    if (effect === "log") dailyRun.logTouched = true;
    if (effect === "meaningful") dailyRun.meaningful = true;
  });

  pi.on("agent_settled", async (_event, ctx: ExtensionContext) => {
    try {
      if (!learningNudgeAnnounced) {
        const kbNote = teamKnowledgeNote();
        if (
          kbNote &&
          shouldSuggestShareLearning({
            knowledgeAvailable: true,
            toolFailures: sessionToolFailures,
            alreadySuggested: false,
          })
        ) {
          learningNudgeAnnounced = true;
          notify(ctx, "This session may be worth a team learning — run /share-learning", "info");
        }
      }

      if (!dailyRun) return;
      const run = dailyRun;
      dailyRun = null;
      pendingDailyEffects.clear();
      const logUpdated = run.logTouched || fileMtime(run.requirement.logPath) > run.baselineMtime;
      if (logUpdated) {
        missedLogAt.delete(run.requirement.logPath);
        try { ctx.ui.setStatus("coop-daily-log", undefined); } catch { /* best effort */ }
        return;
      }
      if (!run.meaningful) return;
      const warning = `Required daily log wasn't updated: ${run.requirement.displayPath}. Ask Coop to finish the log (the daily-logger skill).`;
      missedLogAt.set(run.requirement.logPath, Date.now());
      try { ctx.ui.setStatus("coop-daily-log", `daily log missing · ${run.requirement.date}`); } catch { /* best effort */ }
      notify(ctx, warning, "warning");
    } catch {
      /* a verifier warning must never break the session */
    }
  });

  pi.registerCommand("start", {
    description: 'Open the coop "Start Here" menu of common tasks',
    handler: async (_args, ctx) => {
      try {
        await showStartMenu(pi, ctx);
      } catch (e: any) {
        notify(ctx, `Couldn't open the menu: ${errMsg(e)}. Just type what you'd like to do.`, "error");
      }
    },
  });

  pi.registerCommand("setup-project", {
    description: "Set up or edit this folder's .coop/project.yml (interactive wizard)",
    handler: async (_args, ctx) => {
      try {
        await runProjectWizard(pi, ctx);
      } catch (e: any) {
        notify(ctx, `Project setup failed: ${errMsg(e)}. No source files were changed.`, "error");
      }
    },
  });

  pi.registerCommand("project-share", {
    description: "Share .coop/project.yml with the team (commit that one file and push)",
    handler: async (_args, ctx) => {
      try {
        if (!ctx.hasUI || typeof ctx.ui?.confirm !== "function") { notify(ctx, "project-share needs an interactive session. In a shell: coop project share", "warning"); return; }
        const contract = findProjectYml(ctx.cwd);
        if (!contract) { notify(ctx, `No ${PROJECT_FILE} here. /setup-project creates one.`, "warning"); return; }
        const repo = contractRepository(contract);
        if (!repo) { notify(ctx, `${contract} is not in a Git repository: the team's project file belongs in a repository the team clones.`, "warning"); return; }
        if (!hasOrigin(repo)) { notify(ctx, `${repo} has no origin remote to share to.`, "warning"); return; }
        const share = await askConfirm(ctx, "Share with the team", `Share ${PROJECT_FILE} with the team? coop commits that one file and pushes the current branch; nothing else is staged or committed.`);
        if (!share) { notify(ctx, "Not shared. Nothing was committed or pushed.", "info"); return; }
        await runShare(ctx, repo);
      } catch (e: any) {
        notify(ctx, `Share failed: ${errMsg(e)}`, "error");
      }
    },
  });

  pi.registerCommand("project-get", {
    description: "Get the team's .coop/project.yml from origin (nothing else moves)",
    handler: async (_args, ctx) => {
      try {
        const contract = findProjectYml(ctx.cwd);
        const repo = contract ? contractRepository(contract) : findGitRoot(ctx.cwd);
        if (!repo) { notify(ctx, "This folder is not in a Git repository.", "warning"); return; }
        if (!hasOrigin(repo)) { notify(ctx, `${repo} has no origin remote.`, "warning"); return; }
        const status = teamFileStatus(repo);
        if (!status.originExists) { notify(ctx, `origin has no ${PROJECT_FILE} yet. /setup-project creates one here, then /project-share.`, "info"); return; }
        if (status.state === "shared") { notify(ctx, "Your project file already matches the team's.", "info"); return; }
        if (status.state === "not-shared" && ctx.hasUI && typeof ctx.ui?.confirm === "function") {
          const replace = await askConfirm(ctx, "Replace your edits?", `Your ${PROJECT_FILE} has edits the team does not have. Replace it with the team's version? (a backup is kept; choose No to keep yours and /project-share it instead)`);
          if (!replace) { notify(ctx, "Kept your version.", "info"); return; }
        }
        const result = getTeamContract(repo);
        if (!result.ok) { notify(ctx, `Could not get the team's project file: ${result.reason}`, "warning"); return; }
        notify(ctx, `Got the team's project file (${result.method === "pull" ? "fast-forward pull" : "only .coop/project.yml changed"}): ${result.path}${result.backup ? `. Backup (this client): ${result.backup}` : ""}. Run /new so the guardrails use it.`, "info");
      } catch (e: any) {
        notify(ctx, `Get failed: ${errMsg(e)}`, "error");
      }
    },
  });

  pi.registerCommand("setup-docs", {
    description: "Set up or rebuild coop-data-doc lineage docs for this folder (interactive wizard; `live` reads the dev database, `refresh` reads it again now)",
    handler: async (args, ctx) => {
      try {
        const mode = setupDocsMode(args);
        if (!ctx.hasUI && mode !== "refresh") {
          notify(ctx, "setup-docs needs an interactive terminal. In a shell, run: coop data-doc setup", "warning");
          return;
        }
        await runSetupDocs(pi, ctx, mode);
      } catch (e: any) {
        notify(ctx, `setup-docs failed: ${errMsg(e)}. You can run the same wizard in a shell: coop data-doc setup`, "error");
      }
    },
  });

  pi.registerCommand("impact", {
    description: "Show the downstream coop holds for a SQL object this session (/impact [schema.name])",
    handler: async (args: string, ctx: ExtensionContext) => {
      const name = String(args || "").trim();
      const data = readLineageContext();
      const keys = Object.keys(data.entries);
      let text: string;
      if (name) {
        const entry = lineageEntry(name);
        text = entry
          ? lineageDetailLines(entry).join("\n")
          : `coop holds no lineage for ${name} this session. It fills before a SQL edit, or when sql_impact or data_doc lineage runs.`;
      } else if (!keys.length) {
        text = "coop holds no lineage context yet this session. It fills before the first SQL edit, or when sql_impact or data_doc lineage runs.";
      } else {
        text = keys.map((key) => lineageSummaryLine(data.entries[key])).join("\n");
      }
      try {
        pi.sendMessage({ customType: "coop-lineage-context", content: `Lineage context (this session):\n${text}`, display: true });
      } catch (e: any) {
        notify(ctx, `Lineage context unavailable: ${errMsg(e)}`, "warning");
      }
    },
  });

  // The per-user switch for SQL source control (SQ12): `/sql-source on|off`,
  // plain `/sql-source` shows the state. Remembered in ~/.coop/config for this
  // Windows user; the shell guardrails for sqlsc hold whether it is on or off.
  pi.registerCommand("sql-source", {
    description: "SQL source control (sqlsc) for this Windows user: /sql-source on | off | permissions | (show)",
    handler: async (args: string, ctx: ExtensionContext) => {
      const want = String(args || "").trim().toLowerCase();
      try {
        // The commit permissions this repository needs (2026-11-11): the exact
        // project-file change, one approval, a backup; never in headless mode.
        if (want === "permissions") {
          const contract = findProjectContract(ctx.cwd);
          const config = findSqlscConfig(ctx.cwd, contract);
          const interactive = ctx?.hasUI && typeof ctx?.ui?.confirm === "function";
          const result = await sqlscPermissionsCommand({ cwd: ctx.cwd, configFile: config, contractPath: contract, confirm: interactive ? (t: string, m: string) => askConfirm(ctx, t, m) : null });
          notify(ctx, result.text, result.state === "written" || result.state === "ok" || result.state === "declined" ? "info" : "warning");
          return;
        }
        if (want === "on" || want === "off") {
          const on = setSqlSourceEnabled(want === "on");
          notify(ctx, `${sqlSourceSwitchText(on)} (saved for this Windows user; the sql_source tool loads at the next /new or restart)`, "info");
          if (on) {
            const contract = findProjectContract(ctx.cwd);
            const config = findSqlscConfig(ctx.cwd, contract);
            const allowed = config ? commitLine(config, contract) : { line: "agent_allowed_to_commit for the scripts folder and sqlsc.yml, .gitattributes, .gitignore (offered when coop sets SQL source control up)", covered: false };
            notify(ctx, `First time in a repository: ask coop for sql_source status${config ? "" : " (no sqlsc.yml yet: ask coop to set it up with sql_source init; you approve it)"}. When the files are behind the dev database, coop scripts the whole database into them and commits that as the baseline (you approve the commit); from then on every dev change coop makes is scripted and committed in the same task.`, "info");
            if (!allowed.covered) notify(ctx, `coop commits SQL files only where the project file allows it: ${allowed.line}, then /new.`, "info");
          }
          return;
        }
        if (want && want !== "status") {
          notify(ctx, "Usage: /sql-source on | /sql-source off | /sql-source permissions (lets coop commit sqlsc's files here, after you approve the change) | /sql-source (shows the state)", "warning");
          return;
        }
        notify(ctx, sqlSourceSwitchText(sqlSourceEnabled()), "info");
      } catch (e: any) {
        notify(ctx, `Could not change the SQL source control switch: ${errMsg(e)}`, "error");
      }
    },
  });

  // Feedback and bug reports (Aaron, 2026-11-10): a redacted report the person
  // checks and edits, then a pre-filled issue on the private feedback repository
  // opened in their browser. coop sends nothing itself (lib/feedback.mjs). Pi
  // owns /bug in the terminal; the window's /bug and Help menu run this command.
  // Client instructions (CW1): registered only while the switch is on, so off
  // leaves the command list exactly as before.
  if (clientRulesRegistered) pi.registerCommand("correct", {
    description: "Save a correction to the client's instructions (asks: Add / Edit / No)",
    handler: async (args: string, ctx: ExtensionContext) => {
      try {
        if (!clientRulesSwitch()) { notify(ctx, CLIENT_RULES_OFF, "info"); return; }
        const text = String(args || "").trim();
        if (!text) {
          pi.sendUserMessage("Draft the correction I just gave you as one sentence, then save it with client_rules (command add_correction); it asks me first.", { deliverAs: "followUp" });
          return;
        }
        const outcome = await approveCorrection(ctx, text);
        notify(ctx, correctionText(outcome), outcome.state === "added" ? "info" : outcome.state === "declined" ? "info" : "warning");
      } catch (e: any) {
        notify(ctx, `The correction was not saved: ${errMsg(e)}.`, "error");
      }
    },
  });

  pi.registerCommand("feedback", {
    description: "Report a bug or send an idea or question to the coop team (you check a redacted preview first)",
    handler: async (args: string, ctx: ExtensionContext) => {
      try {
        await runFeedback(ctx, String(args || "").trim());
      } catch (e: any) {
        notify(ctx, `Feedback failed: ${errMsg(e)}. Nothing was sent.`, "error");
      }
    },
  });

  pi.registerCommand("standards-status", {
    description: "Show effective standards and independent source states",
    handler: async (_args: string, ctx: ExtensionContext) => {
      try {
        const status = sourceStatus({ cwd: ctx.cwd });
        notify(ctx, `Canonical remote: ${status.canonical_remote}. See the JSON status in the conversation.`, "info");
        pi.sendUserMessage(`Standards status (read-only):\n\n\`\`\`json\n${JSON.stringify(status, null, 2)}\n\`\`\``, { deliverAs: "followUp" });
      } catch (e: any) {
        notify(ctx, `Standards status unavailable: ${errMsg(e)}`, "warning");
      }
    },
  });
}

/** The /feedback flow: kind, title, description, an editable redacted preview, then the browser. */
export async function runFeedback(ctx: any, args = "", deps: { deliver?: typeof deliverFeedback; env?: NodeJS.ProcessEnv } = {}): Promise<void> {
  if (!ctx?.hasUI || typeof ctx.ui?.select !== "function" || typeof ctx.ui?.editor !== "function") {
    notify(ctx, "/feedback needs an interactive session. In a shell: coop feedback", "warning");
    return;
  }
  const env = deps.env || process.env;
  const repo = feedbackRepo(env);
  const picked = await ctx.ui.select(`Send feedback to the coop team (${repo}, private)`, FEEDBACK_KINDS.map((k: any) => k.label));
  const kind = FEEDBACK_KINDS.find((k: any) => k.label === picked);
  if (!kind) { notify(ctx, "No feedback sent.", "info"); return; }
  let title = args;
  if (!title) title = String((await ctx.ui.input("A short title", kind.id === "bug" ? "What went wrong, in a few words" : "In a few words")) || "").trim();
  if (!title) { notify(ctx, "No feedback sent: a title is needed.", "info"); return; }
  const description = await ctx.ui.editor(kind.heading, "");
  if (description === undefined) { notify(ctx, "No feedback sent.", "info"); return; }
  let projectFile = "";
  try { projectFile = findProjectContract(ctx.cwd, env) || ""; } catch { projectFile = ""; }
  const names = collectRedactionTerms({ projectFiles: projectFile ? [projectFile] : [], env, cwd: ctx.cwd || "" });
  let branch: any[] = [];
  try { branch = ctx.sessionManager?.getBranch?.() ?? []; } catch { branch = []; }
  const model = ctx.model ? `${ctx.model.provider || ""}/${ctx.model.id || ""}`.replace(/^\//, "") : "";
  const report = buildFeedbackReport({
    kind: kind.id,
    title,
    description: String(description || ""),
    facts: feedbackFacts({ model, env }),
    errors: feedbackSessionErrors(branch),
    names,
  });
  const edited = await ctx.ui.editor(
    `Check this report. It goes to ${repo} (private to the coop team) only after you press Submit on GitHub. Names, paths, servers, ids, secrets and SQL were replaced with <...>; edit or delete anything else.`,
    `# ${report.title}\n\n${report.body}`,
  );
  if (edited === undefined || !String(edited).trim()) { notify(ctx, "No feedback sent.", "info"); return; }
  // The person's edits go through the same redaction again: a name pasted back in is caught too.
  const split = splitFeedbackPreview(String(edited));
  const counts: Record<string, number> = {};
  const finalTitle = redactFeedback(split.title || report.title, names, { counts }).text;
  const finalBody = redactFeedback(split.body, names, { counts }).text;
  if (typeof ctx.ui.confirm === "function") {
    const go = await ctx.ui.confirm("Open GitHub", `Open the new-issue page on ${repo} in your browser with this report filled in? Nothing is filed until you press Submit there.`);
    if (!go) { notify(ctx, "No feedback sent.", "info"); return; }
  }
  const result = (deps.deliver || deliverFeedback)({ repo, kind: kind.id, title: finalTitle, body: finalBody, env });
  const where = result.file ? ` A copy is saved at ${result.file}.` : "";
  if (result.opened) {
    notify(ctx, `Opened the new-issue page on ${repo}: check it and press Submit.${result.cut ? " The report was too long for the link, so it was cut; the full text is on your clipboard." : result.copied ? " The report is also on your clipboard." : ""}${where}`, "info");
  } else {
    notify(ctx, `Couldn't open the browser. ${result.copied ? "The report is on your clipboard: paste" : "Paste the saved report"} into a new issue at https://github.com/${repo}/issues/new, or send it in Teams.${where}`, "warning");
  }
}

