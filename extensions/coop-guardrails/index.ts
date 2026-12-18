/**
 * coop-guardrails — runtime ENFORCEMENT of Cooptimize's governance rules.
 *
 * `docs/guardrails.md` is the advisory system prompt (it asks the model to behave).
 * This extension hooks the agent's tool calls and actually ENFORCES the
 * non-negotiables the model could slip on:
 *
 *   1. NEVER commit source — block `git commit` from the agent whenever the commit
 *      would include anything outside the allow-listed docs / logs / site paths. This
 *      covers staged files, `git commit -a/-am` (which auto-stages tracked changes),
 *      `git -C <dir> commit`, and `git commit <pathspec>` (which commits working-tree
 *      content ignoring the index). The agent may commit docs/logs/site (with
 *      approval); a human commits source.
 *   2. Destructive commands — confirm before `rm -rf`, `git push --force` (incl. a
 *      `+refspec` force push), `git reset --hard`, `git clean -f`, and `DROP`/
 *      `TRUNCATE` SQL. All git detectors tolerate `git -C <dir>` and interspersed
 *      flags, and match case-insensitively.
 *   3. Secret files — confirm before read/edit/write of `.env`, private keys, or
 *      credential files, AND before a bash command that touches one (`cat .env`
 *      etc.). The agent must never expose secrets.
 *   4. Live data reads — dev/test metadata is allowed read-only; one plain bounded
 *      SELECT against the resolved dev target runs unprompted; other row-level
 *      reads and any production access require explicit approval; a production
 *      WRITE is blocked outright (G1), unless a human unlocked it from their own
 *      terminal for a bounded time.
 *   5. Mutating MCP actions — confirm before Fabric/Power BI/MCP tool calls whose
 *      names look like create/update/delete/deploy/publish (best-effort; MCP tool
 *      names vary. This extension is the approval layer: Pi itself does not
 *      prompt per tool call).
 *
 * It is the coop-native replacement for the third-party @aliou/pi-guardrails (which
 * was pinned to the old @mariozechner Pi). It enforces the AGENT's tool calls — your
 * own shell is never intercepted. Approval-required actions fail closed when no UI is
 * available; enforcement exceptions block the affected call without exposing error
 * details or crashing Pi. Optional display/logging failures remain best-effort. Disable
 * entirely with COOP_NO_GUARDRAILS=1.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEPLOY_ENVIRONMENTS, SQLSC_BIN, SQLSC_SETUP_FILES, checkUpstream, classifySqlscWrite, commitGlobMatches, findSqlscConfig, sqlSourceEnabled, sqlscCommitCandidates, sqlscCommitCheck, sqlscCommitProbes, sqlscFolder, sqlscFolderFiles, sqlscInitRoot } from "../../lib/sqlsc.mjs";
import { findProjectContract } from "../../lib/standards.mjs";
import { projectYamlHas, projectYamlKeys, projectYamlList, projectYamlMapping, projectYamlScalar, repositoryNames } from "../../lib/project-contract.mjs";
import { appendFileSync, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { agentDir as coopAgentDir, coopAgentDir as coopIsolatedAgentDir, homeDir as coopHomeDir, personalPiAgentDir, profileDir as coopProfileDir } from "../../lib/paths.mjs";
import { expandHomePath } from "../../lib/data-doc-setup.mjs";
import { editGateDecision } from "../../lib/lineage-context.mjs";
import { isHistoryPath, historyRoot, readNow, readCapped, prepareFile, recordFileChange, recordLiveSql, pruneLiveDays, configuredLiveRetentionDays, liveRetentionText, enforceCap, storeFor, storesNear, readEntries, findEntry, planRestore, notRestorable, diffText, changeNote, writeRestore, historyLines, realPath, sizeText, clearGitIgnoredCache, liveDefinitionTexts, UNNAMED_LIVE_TARGET, DEFAULT_SCOPE, configuredHistoryScope, inHistoryScope, scopeTarget, scopeText, invalidScopeText } from "../../lib/action-history.mjs";
import { captureTargets, captureDefinitions, captureSeconds, definitionReader, plainName, undoPlan, undoScript, undoBatches, scriptKey, MAX_CAPTURE_OBJECTS, MAX_UNDO_SCRIPT_CHARS } from "../../lib/live-definitions.mjs";
/** The before-definition reader (dev safety net); tests put a fake `run` here. */
export { definitionReader };
import { featureEnabled } from "../../lib/features.mjs";

declare const Buffer: { from(value: string, encoding: "base64url"): { length: number; toString(encoding: "utf8" | "base64url"): string } };

// Paths the agent MAY commit; everything else counts as source. The .coop/project.yml
// `approval_policy.agent_allowed_to_commit` globs are merged in on top of these.
const DEFAULT_ALLOWED_GLOBS = [
  "docs/**",
  "site/**",
  "data-docs/**",
  "data-docs-site/**",
];

/** The client's instructions (FEATURES-DESIGN, CW1): anything under a `.coop/rules/`
 *  folder. Those files steer coop for the whole team, so committing them asks, even
 *  when they are Markdown or a project glob allows them. A path test only: the
 *  guardrails never open these files. */
export function isClientRulesPath(file: string): boolean {
  // Windows drops trailing dots and spaces from a name and reads `name:stream`
  // as the same file (an alternate data stream): `.coop./rules ./x`, `rules:x`.
  return /(^|[\\/])\.coop[. ]*[\\/]rules[. ]*([\\/:]|$)/i.test(file);
}

/** The client's corrections log (`.coop/rules/corrections.md`): it changes only
 *  through the Add / Edit / No card (client_rules add_correction, /correct). */
export function isClientCorrectionsPath(file: string): boolean {
  return /(^|[\\/])\.coop[. ]*[\\/]rules[. ]*[\\/]corrections\.md[. ]*(:[^\\/]*)?$/i.test(file);
}

/** Where a file tool's write to `p` touches the client's instructions: "corrections"
 *  (the log, never written by edit/write), "rules" (any other .coop/rules/ path,
 *  asked every call), or "" — the path as written and every link hop (linkChain). */
export function clientRulesWriteTarget(p: string, cwd: string): "corrections" | "rules" | "" {
  if (!p) return "";
  const chain = [p, ...linkChain(p, cwd)];
  if (chain.some(isClientCorrectionsPath) || chain.some(isClientRulesApprovalsPath)) return "corrections";
  if (chain.some(isClientRulesPath)) return "rules";
  return hardLinkedClientRule(chain[chain.length - 1] || p, cwd);
}

/** The approval ledger lib/client-rules.mjs keeps outside the repository
 *  (<profile dir>/client-rules-approvals/): only the Add / Edit / No card writes it. */
export function isClientRulesApprovalsPath(file: string): boolean {
  return /(^|[\\/])client-rules-approvals[. ]*([\\/:]|$)/i.test(file);
}

const CLIENT_RULE_FILES = ["AGENTS.md", "corrections.md", "tech.md", "structure.md", "product.md"];

/** A hard link to a rules file (fix round 2): the same file (dev + inode) as a
 *  rules file of a repository above `cwd` or above the file itself. Metadata only
 *  (stat), never the contents. */
function hardLinkedClientRule(file: string, cwd: string): "corrections" | "rules" | "" {
  try {
    const target = resolve(cwd || ".", file);
    const st = statSync(target, { bigint: true });
    if (!st.isFile() || st.nlink < 2n) return "";
    const seen = new Set<string>();
    for (const start of [resolve(cwd || "."), dirname(target)]) {
      for (let dir = start; !seen.has(dir); dir = dirname(dir)) {
        seen.add(dir);
        for (const name of CLIENT_RULE_FILES) {
          try {
            const other = statSync(join(dir, ".coop", "rules", name), { bigint: true });
            if (other.ino === st.ino && other.dev === st.dev) return name === "corrections.md" ? "corrections" : "rules";
          } catch { /* not there */ }
        }
        if (dirname(dir) === dir) break;
      }
    }
  } catch { /* missing: nothing to alias */ }
  return "";
}

/** Programs that only read the files they name (with no output redirection). */
const READ_ONLY_PROGRAMS = new Set(["cat", "less", "more", "head", "tail", "grep", "egrep", "fgrep", "rg", "wc", "ls", "dir", "stat", "file", "diff", "cmp", "md5sum", "sha1sum", "sha256sum", "type", "get-content", "gc", "select-string", "test", "[", "echo", "printf", "pwd", "realpath", "readlink", "basename", "dirname"]);
/** Git verbs that leave the working tree's files as they are (the commit gate reads the commits). */
const GIT_KEEPS_WORKTREE = new Set(["show", "log", "diff", "status", "blame", "ls-files", "ls-tree", "cat-file", "grep", "shortlog", "whatchanged", "check-ignore", "check-attr", "add", "stage", "commit", "rev-parse", "describe", "annotate"]);

/** True when a shell segment has an output redirection outside quotes (`>`, `>>`, `2>`, `&>`). */
function hasOutputRedirect(segment: string): boolean {
  let single = false, double = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (ch === "'" && !double && !isEscapedAt(segment, i)) single = !single;
    else if (ch === '"' && !single && !isEscapedAt(segment, i)) double = !double;
    else if (ch === ">" && !single && !double && !isEscapedAt(segment, i)) return true;
  }
  return false;
}

/** Does one shell segment only read the files it names? */
function segmentOnlyReads(segment: string): boolean {
  if (hasOutputRedirect(segment)) return false;
  const word = resolveCommandWord(segment);
  if (!word) return true;
  if (word.name === "git") {
    const git = parseGitSegment(segment.trim(), 0);
    const sub = git?.subcommand || "";
    if (sub === "reset") return !git!.args.some((a) => ["--hard", "--merge", "--keep"].includes(a));
    if (sub === "restore") return git!.args.some((a) => a === "--staged" || /^-[A-Za-z]*S[A-Za-z]*$/.test(a)) && !git!.args.some((a) => a === "--worktree" || /^-[A-Za-z]*W[A-Za-z]*$/.test(a));
    // `--output` sends what log, show, diff, blame or shortlog would print to a
    // file: a write. It is looked for in every spelling of a word (quotes and
    // escapes resolved, braces expanded); a brace that is not read could hold it.
    if (shellWords(segment.trim()).some(({ raw }) => {
      const spellings = braceAlternatives(shellWordLiterals(raw, true));
      return !spellings || spellings.some((spelling) => /^--output(?:=|$)/.test(spelling));
    })) return false;
    return GIT_KEEPS_WORKTREE.has(sub);
  }
  return READ_ONLY_PROGRAMS.has(word.name);
}

/** Does every segment of a shell command only read, with nothing run out of view
 *  (no `$(…)`, backtick or `<(…)`/`>(…)` substitution)? */
function commandOnlyReads(cmd: string): boolean {
  if (/\$\(|`|[<>]\(/.test(cmd)) return false;
  // A segment whose command word cannot be read (a subshell, an odd shape) is not
  // a read: segmentOnlyReads treats it as one for its own, narrower purpose.
  return splitShellSegments(cmd).every(({ segment }) => !segment.trim() || (resolveCommandWord(segment) !== null && segmentOnlyReads(segment)));
}

/** What a shell command would change under .coop/rules/ (fix round 2, defence in
 *  depth: the boundary is what lib/client-rules.mjs loads): "corrections" (the log,
 *  or the approval ledger), "rules" (any other path there, a glob that may reach it,
 *  or a `.coop` folder that holds one), with the path as the command names it; null
 *  when no segment that can write names one. Paths resolve against each segment's
 *  folder (a literal `cd` carries over), through links and hard links; `--output=`,
 *  `rev:path` and `@path` forms count (sqlsc / fab `-o` / `--output` included). */
export function shellClientRulesTarget(cmd: string, cwd: string): { kind: "corrections" | "rules"; path: string } | null {
  let dir = resolve(cwd || ".");
  // The corrections log outranks any other rules path: keep looking after a "rules" hit.
  let found: { kind: "corrections" | "rules"; path: string } | null = null;
  const hit = (kind: "corrections" | "rules", path: string) => { if (kind === "corrections") return { kind, path }; if (!found) found = { kind, path }; return null; };
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => stripGluedQuotes(t));
    while (toks.length && /^[({]+$/.test(toks[0])) toks.shift();
    const first = programName((toks[0] || "").replace(/^[({]+/, ""));
    if ((first === "cd" || first === "pushd") && toks[1] && !SHELL_EXPANDS_OPERAND.test(toks[1]) && !toks[1].startsWith("-")) { dir = resolveDir(toks[1], dir); continue; }
    if (segmentOnlyReads(segment)) continue;
    const git = parseGitSegment(segment.trim(), 0);
    const here = git?.cwdOverride && !SHELL_EXPANDS_OPERAND.test(git.cwdOverride) ? resolveDir(git.cwdOverride, dir) : dir;
    for (const tok of toks.slice(1)) {
      // Named anywhere inside the word (a script's string: python -c "open('.coop/rules/x', 'w')").
      const shortTok = tok.length > 120 ? `${tok.slice(0, 120)}…` : tok;
      if (/client-rules-approvals/i.test(tok)) return { kind: "corrections" as const, path: shortTok };
      if (/\.coop[. ]*[\\/]+rules\b/i.test(tok)) { const h = hit(/corrections\.md/i.test(tok) ? "corrections" : "rules", shortTok); if (h) return h; }
      const t = tok.replace(/^\d*[<>&]+/, "");
      const views = new Set<string>([t, t.replace(/\\(.)/g, "$1")]);
      for (const v of [...views]) {
        const eq = v.indexOf("="); if (eq > 0) views.add(v.slice(eq + 1));
        const colon = v.indexOf(":"); if (colon > 1) views.add(v.slice(colon + 1));
        const at = v.lastIndexOf("@"); if (at >= 0) views.add(v.slice(at + 1));
      }
      for (const v of views) {
        if (!v) continue;
        if (isClientRulesApprovalsPath(v)) return { kind: "corrections" as const, path: v };
        if (/[*?[]/.test(v) && /\.coop/i.test(v)) { hit("rules", v); continue; }
        const kind = clientRulesWriteTarget(v, here);
        if (kind) { const h = hit(kind, v); if (h) return h; continue; }
        try {
          const full = resolveDir(v, here);
          if (/^\.coop[. ]*$/i.test(basename(full)) && existsSync(join(full, "rules"))) hit("rules", v);
        } catch { /* not a path */ }
      }
    }
  }
  return found;
}

/** Change history (CW2): the history folder (<profile dir>/history) as a shell
 *  command names it, or null. Narrow, like the production unlock: the text
 *  `.coop/history`, or a word that resolves into the folder once `~`, $HOME,
 *  ${HOME}, %USERPROFILE%, $env:USERPROFILE and COOP_DIR's spellings are expanded
 *  (a literal `cd` carries over, links are followed), or a glob whose part in
 *  the history folder's parent matches the name `history`. A parent folder
 *  named on its own is not matched. Runs only while Change history is on. */
export function shellHistoryTarget(cmd: string, cwd: string, env: Record<string, string | undefined> = process.env): string | null {
  // Named inside any word (a script's string): a home spelling then .coop/history,
  // or the folder's own path. A repository's own `.coop/history.md` is not it.
  if (/(?:~|\$\{?(?:HOME|USERPROFILE|COOP_DIR)\}?|%(?:HOME|USERPROFILE|COOP_DIR)%|\$env:(?:HOME|USERPROFILE|COOP_DIR))[\\/]+\.coop[. ]*[\\/]+history[. ]*(?![\w.-])/i.test(cmd)) return ".coop/history";
  const win = process.platform === "win32";
  // Worked out once per command: the folder as spelled and as resolved, its
  // parent and name, and whether it exists (links can only lead into it then).
  const spelledRoot = historyRoot(env);
  const realRoot = realPath(spelledRoot);
  const flat = (p: string) => (win ? p.toLowerCase() : p).replace(/\\+/g, "/");
  const flatCmd = flat(cmd);
  for (const spelled of new Set([spelledRoot, realRoot])) {
    const at = flatCmd.indexOf(flat(spelled));
    if (at >= 0 && !/[\w.-]/.test(flatCmd.charAt(at + flat(spelled).length))) return spelled;
  }
  const home = coopHomeDir();
  const vars: Record<string, string> = { HOME: env.HOME || home, USERPROFILE: env.USERPROFILE || env.HOME || home, COOP_DIR: env.COOP_DIR || "" };
  const expand = (t: string) => t
    .replace(/^~(?=$|[\\/])/, vars.HOME)
    .replace(/\$\{(HOME|USERPROFILE|COOP_DIR)\}|\$env:(HOME|USERPROFILE|COOP_DIR)\b|%(HOME|USERPROFILE|COOP_DIR)%|\$(HOME|USERPROFILE|COOP_DIR)\b/gi,
      (_m, a, b, c, d) => vars[String(a || b || c || d).toUpperCase()] ?? "");
  const rootKey = (p: string) => (win ? p.toLowerCase() : p).replace(/\\/g, "/").replace(/\/+$/, "");
  const roots = [...new Set([rootKey(spelledRoot), rootKey(realRoot)])];
  const parents = [...new Set([rootKey(dirname(spelledRoot)), rootKey(dirname(realRoot))])];
  const rootName = win ? basename(realRoot).toLowerCase() : basename(realRoot);
  const rootExists = existsSync(realRoot);
  const inRoot = (p: string) => { const k = rootKey(p); return roots.some((r) => k === r || k.startsWith(`${r}/`)); };
  // A glob part (one path segment) as a whole-name pattern: * ? and [...].
  const globMatches = (part: string, name: string) => {
    const rx = part.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!/g, "[^");
    try { return new RegExp(`^${rx}$`, win ? "i" : "").test(name); } catch { return true; }
  };
  let dir = resolve(cwd || ".");
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => expand(stripGluedQuotes(t)));
    while (toks.length && /^[({]+$/.test(toks[0])) toks.shift();
    const first = programName((toks[0] || "").replace(/^[({]+/, ""));
    if ((first === "cd" || first === "pushd" || first === "set-location" || first === "sl") && toks[1] && !toks[1].startsWith("-")) { dir = resolveDir(toks[1], dir); continue; }
    for (const tok of toks) {
      const t = tok.replace(/^\d*[<>&]+/, "");
      const views = new Set<string>([t, t.replace(/\\(.)/g, "$1")]);
      for (const v of [...views]) {
        const eq = v.indexOf("="); if (eq > 0) views.add(v.slice(eq + 1));
        const colon = v.indexOf(":"); if (colon > 1) views.add(v.slice(colon + 1));
        const at = v.lastIndexOf("@"); if (at >= 0) views.add(v.slice(at + 1));
      }
      for (const v of views) {
        if (!v || /^-/.test(v) && !/[\\/]/.test(v)) continue;
        // A glob: the segment holding its first wildcard must sit in the history
        // folder's parent and match the name `history` (`~/.coop/*`,
        // `~/.coop/hist*`); `~/.coop/*.json` and `~/*` do not. A glob after the
        // folder's own path (`<history>/*/log.jsonl`) is inside it.
        const glob = v.search(/[*?[]/);
        if (glob >= 0) {
          const cut = Math.max(v.lastIndexOf("/", glob), v.lastIndexOf("\\", glob));
          const head = cut >= 0 ? v.slice(0, cut + 1) : "";
          const tail = v.slice(cut + 1);
          const part = tail.split(/[\\/]/)[0];
          const headDir = resolveDir(head || ".", dir);
          const ats = [rootKey(headDir), ...(rootExists ? [rootKey(realPath(headDir))] : [])];
          if (ats.some((at) => inRoot(at) || (parents.includes(at) && globMatches(part, rootName)))) return v;
          continue;
        }
        try {
          const full = resolveDir(v, dir);
          if (inRoot(full)) return v;
          // Along links: only when the folder exists, and only for a word that
          // names a path (a bare word is resolved once, without its parent's chain).
          if (rootExists && inRoot(/[\\/]/.test(v) ? realPath(full) : (() => { try { return realpathSync.native(full); } catch { return full; } })())) return v;
        } catch { /* not a path */ }
      }
    }
  }
  return null;
}

/** Does a file tool's path reach the history folder (as written, or along its links)? */
export function fileHistoryTarget(p: string, cwd: string): boolean {
  if (!p) return false;
  // Pi's file tools drop a leading @ and expand ~ (resolveToCwd).
  const views = [...new Set([p, p.replace(/^@/, "")])];
  try { return views.some((v) => [v, ...linkChain(v, cwd)].some((hop) => isHistoryPath(hop, cwd))); } catch { return false; }
}
const HISTORY_BLOCK = "coop guardrails: blocked. coop's change history (<profile dir>/history) is the person's own record: coop never reads or changes it. Ask the user to use /history or the Changes pane's History tab.";

/** A committed path is allowed only after explicit deny rules have been checked. */
function isAllowedCommitPath(file: string, allowedGlobs: string[], deniedGlobs: string[]): boolean {
  if (deniedGlobs.some((g) => matchGlob(file, g))) return false;
  if (isClientRulesPath(file)) return false; // never auto-allowed: the commit asks (gitCommitRule)
  if (/\.(md|markdown)$/i.test(file)) return true; // documentation anywhere, unless denied
  return allowedGlobs.some((g) => matchGlob(file, g));
}

/** The project file's glob matcher (lib/sqlsc.mjs commitGlobMatches, shared with
 *  the readiness lines): `**` any number of path segments, `*` within a segment,
 *  `?` one character; case-insensitive. */
function matchGlob(path: string, glob: string): boolean {
  return commitGlobMatches(path, glob);
}

export type RepoCommitPolicy = { allowed: string[]; denied: string[] };

/** One `repositories:` entry of project.yml with its `local_path` resolved
 *  against the contract's project dir and its commit globs. */
export type RepoPolicyEntry = { name: string; path: string; allowed: string[]; denied: string[] };

/** Parse EVERY repositories: entry into resolved policy entries. This is the input
 *  to the trusted per-session governance snapshot — it is read once, never per commit.
 *  Read with lib/project-contract.mjs, the one JS contract reader, so the guardrail
 *  and the tools see the same repositories and globs (suite review 2026-10-26, pick 7). */
export function parseRepoEntries(text: string, projectDir: string): RepoPolicyEntry[] {
  const entries: RepoPolicyEntry[] = [];
  for (const name of repositoryNames(text)) {
    const localPath = projectYamlScalar(text, ["repositories", name, "local_path"]);
    if (!localPath) continue;
    const resolved = isAbsolute(localPath) ? localPath : resolve(projectDir, localPath);
    const globs = (key: string) => projectYamlList(text, ["repositories", name, key]).filter(Boolean);
    entries.push({ name, path: resolve(resolved), allowed: globs("agent_allowed_to_commit"), denied: globs("agent_never_commit") });
  }
  return entries;
}

/** The contract's dev Fabric workspace (`fabric.default_workspace_id`), named in the
 *  Rayfin (Fabric Apps, FA1) deploy prompt; "" when absent or not a GUID. */
export type SessionGovernance = { loaded: boolean; entries: RepoPolicyEntry[]; sqlContract: ContractSqlScope | null; devWorkspaceId: string; productionNames: string[] };

// The TRUSTED policy snapshot: read once per session, then frozen. Editing
// .coop/project.yml mid-session can never weaken the active guardrails.
let sessionGovernance: SessionGovernance = { loaded: false, entries: [], sqlContract: null, devWorkspaceId: "", productionNames: [] };

/** Read the session's project contract once into an immutable governance snapshot. */
export function buildSessionGovernance(sessionCwd: string): SessionGovernance {
  const entries: RepoPolicyEntry[] = [];
  let sqlContract: ContractSqlScope | null = null;
  let devWorkspaceId = "";
  let productionNames: string[] = [];
  try {
    const proj = findProjectContract(sessionCwd);
    if (proj) {
      const projectRoot = dirname(dirname(proj));
      const text = readFileSync(proj, "utf8");
      entries.push(...parseRepoEntries(text, projectRoot));
      sqlContract = parseContractSqlScope(text);
      devWorkspaceId = parseDevWorkspaceId(text);
      productionNames = parseProductionNames(text);
    }
  } catch {
    /* conservative defaults are fine */
  }
  return { loaded: true, entries, sqlContract, devWorkspaceId, productionNames };
}

/** Forget the snapshot so the next governed call re-reads the contract (new session / tests). */
export function resetSessionGovernance(): void {
  sessionGovernance = { loaded: false, entries: [], sqlContract: null, devWorkspaceId: "", productionNames: [] };
}

// --- sql_targets: the contract's SQL scope (SQ3) ------------------------------------
// lib/sql_targets.py is the authority on the section; this is the same validation
// ported to the trusted snapshot so the live-read prompt describes exactly what
// lib/sql_query.py will connect to. Anything the port cannot vouch for resolves to
// null, which means "ask on every call" (never a grant).
export type ContractSqlTarget = {
  environment: "dev" | "test" | "production";
  kind: string;
  database: string;
  server: string;
  workspaceId: string;
  itemId: string;
  sqlEndpointId: string;
};
/** `configured` mirrors lib/sql_query.py: once the section exists, the executor
 *  uses it (or fails closed) and never falls back to the managed Fabric target. */
export type ContractSqlScope = {
  configured: boolean; client: string; tenant: string; target: ContractSqlTarget | null;
  /** Every ready entry by the contract's name (dev, test, prod, and `<env>@<set>` for
   *  an environment of a named target set): a read may name one. */
  entries?: Record<string, ContractSqlTarget>;
  /** The named target sets (`sql_targets.named.<set>`): set name -> the environments
   *  it declares (dev, test, prod), present or not ready. `<env>@<set>` names one. */
  namedSets?: Record<string, string[]>;
};

const SQL_HOST_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";
const SQL_TARGET_KINDS: Record<string, { host: RegExp; discovered: boolean }> = {
  fabric_warehouse: { host: new RegExp(`^${SQL_HOST_LABEL}(?:\\.${SQL_HOST_LABEL})*\\.datawarehouse\\.fabric\\.microsoft\\.com$`), discovered: true },
  fabric_lakehouse: { host: new RegExp(`^${SQL_HOST_LABEL}(?:\\.${SQL_HOST_LABEL})*\\.datawarehouse\\.fabric\\.microsoft\\.com$`), discovered: true },
  fabric_sql_database: { host: new RegExp(`^${SQL_HOST_LABEL}(?:\\.${SQL_HOST_LABEL})*\\.database\\.fabric\\.microsoft\\.com$`), discovered: false },
  azure_sql: { host: new RegExp(`^${SQL_HOST_LABEL}(?:\\.${SQL_HOST_LABEL})*\\.database\\.windows\\.net$`), discovered: false },
  synapse_serverless: { host: new RegExp(`^${SQL_HOST_LABEL}-ondemand(?:\\.${SQL_HOST_LABEL})*\\.sql\\.azuresynapse\\.net$`), discovered: false },
};
const SQL_TARGET_KEYS = new Set(["kind", "server", "database", "workspace_id", "item_id", "sql_endpoint_id", "read_scale_replicas"]);
const SQL_SAFE_DATABASE = /^[A-Za-z0-9][A-Za-z0-9 ._@&'()+-]{0,159}$/;
const SQL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the contract labels production: the prod workspace names under
 *  `fabric.environment_names` and `power_bi.environment_names`, and the ids and
 *  server of `sql_targets.prod`. A write that names one is a production write,
 *  whatever words it uses (G1). Placeholders and very short names are skipped. */
export function parseProductionNames(text: string): string[] {
  const names = new Set<string>();
  const add = (value: unknown) => {
    const v = typeof value === "string" ? value.trim() : "";
    if (v.length >= 3 && !sqlPlaceholder(v)) names.add(v.toLocaleLowerCase());
  };
  for (const section of ["fabric", "power_bi"]) add(projectYamlScalar(text, [section, "environment_names", "prod"]));
  for (const key of SQL_PRODUCTION_KEYS) add(projectYamlScalar(text, ["sql_targets", "prod", key]));
  // The prod entry of every named target set (`sql_targets.named.<set>.prod`, a
  // Lakehouse beside the Warehouse) labels production too.
  for (const value of namedProductionValues(text)) add(value);
  return [...names];
}

const SQL_PRODUCTION_KEYS = ["server", "workspace_id", "item_id", "sql_endpoint_id"];

/** The `server`, `workspace_id`, `item_id` and `sql_endpoint_id` of every
 *  `sql_targets.named.<set>.prod` entry (a Lakehouse beside the Warehouse). */
export function namedProductionValues(text: string): string[] {
  const out: string[] = [];
  for (const set of projectYamlKeys(text, ["sql_targets", "named"])) {
    for (const key of SQL_PRODUCTION_KEYS) {
      if (projectYamlHas(text, ["sql_targets", "named", set, "prod", key])) out.push(projectYamlScalar(text, ["sql_targets", "named", set, "prod", key]));
    }
  }
  return out;
}

/** The named target sets a contract declares (`sql_targets.named.<set>.<env>`):
 *  set name -> its environment keys among dev, test and prod, in file order. A set
 *  name outside lib/sql_targets.py's shape, or an environment outside the three,
 *  is left out, so `dev@<that set>` stays blocked. Readiness is not judged here:
 *  lib/schema_compare.py refuses an incomplete entry as target_invalid. */
export function namedTargetSets(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const set of projectYamlKeys(text, ["sql_targets", "named"])) {
    if (!SCHEMA_COMPARE_SET_NAME.test(set)) continue;
    const envs = projectYamlKeys(text, ["sql_targets", "named", set]).filter((env) => SCHEMA_COMPARE_SIDES.has(env));
    if (envs.length) out[set] = envs;
  }
  return out;
}

/** True when one of the values IS something the contract labels production
 *  (whole value, case-insensitive: a prod workspace "Sales" never matches "Sales Dev").
 *  A GUID or host name also counts inside a value, between non-identifier
 *  characters, so a prod workspace id in a REST path (`/workspaces/<id>/items`)
 *  or a prod server in a connection string is caught (#364). Display names stay
 *  whole-value only. */
export function namesContractProduction(values: string[], names: string[]): boolean {
  if (!names.length) return false;
  const embedded = names.filter((name) => SQL_UUID.test(name) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name));
  return values.some((value) => {
    const v = String(value).trim().toLocaleLowerCase();
    if (names.includes(v)) return true;
    return embedded.some((name) => {
      for (let at = v.indexOf(name); at >= 0; at = v.indexOf(name, at + 1)) {
        const before = at > 0 ? v[at - 1] : "";
        const after = v[at + name.length] || "";
        if (!/[a-z0-9.-]/.test(before) && !/[a-z0-9-]/.test(after)) return true;
      }
      return false;
    });
  });
}

/** Every string value in a call's arguments (nested), for namesContractProduction. */
export function callStringValues(event: any): string[] {
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6) return;
    if (typeof v === "string") {
      out.push(v);
      try { const parsed = JSON.parse(v); if (parsed && typeof parsed === "object") walk(parsed, depth + 1); } catch { /* plain text */ }
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(normalizeMcpCall(event).args, 0);
  walk(event?.input, 0);
  return out;
}

/** The words of a shell command, with `--flag=value` split, for namesContractProduction. */
export function commandValues(cmd: string): string[] {
  const values = tokenizeArgs(cmd).flatMap((tok) => (tok.includes("=") ? [tok, tok.slice(tok.indexOf("=") + 1)] : [tok]));
  for (const m of (cmd || "").matchAll(/=\s*(?:"([^"]*)"|'([^']*)')/g)) values.push(m[1] ?? m[2] ?? "");
  return values;
}

function sqlPlaceholder(value: string): boolean { return !value || value.toUpperCase().startsWith("TODO"); }

/** One `sql_targets` entry, or null unless it is exactly ready (lib/sql_targets.py's
 *  "ready" state): placeholders, unknown or credential keys, a host that does not
 *  match its kind, ids for a direct kind, a hand-written host for a discovered kind. */
function readySqlTarget(environment: ContractSqlTarget["environment"], raw: unknown): ContractSqlTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, string>;
  if (Object.keys(entry).some((key) => !SQL_TARGET_KEYS.has(key))) return null;
  const kind = (entry.kind || "").trim().toLowerCase();
  const spec = SQL_TARGET_KINDS[kind];
  const database = (entry.database || "").trim();
  if (!spec || sqlPlaceholder(database) || !SQL_SAFE_DATABASE.test(database)) return null;
  const server = (entry.server || "").trim().toLowerCase();
  const workspaceId = (entry.workspace_id || "").trim().toLowerCase();
  const itemId = (entry.item_id || "").trim().toLowerCase();
  const sqlEndpointId = (entry.sql_endpoint_id || "").trim().toLowerCase();
  if (entry.read_scale_replicas !== undefined && (kind !== "azure_sql" || !/^(true|false)$/i.test(entry.read_scale_replicas.trim()))) return null;
  if (spec.discovered) {
    if (server || !SQL_UUID.test(workspaceId) || !SQL_UUID.test(itemId)) return null;
    if (kind === "fabric_lakehouse" ? !SQL_UUID.test(sqlEndpointId) : sqlEndpointId) return null;
    return { environment, kind, database, server: "", workspaceId, itemId, sqlEndpointId };
  }
  if (workspaceId || itemId || sqlEndpointId || sqlPlaceholder(server) || !spec.host.test(server)) return null;
  return { environment, kind, database, server, workspaceId: "", itemId: "", sqlEndpointId: "" };
}

/** `fabric.default_workspace_id` as a lower-case GUID, or "" (absent, TODO, typo). */
export function parseDevWorkspaceId(text: string): string {
  const ws = projectYamlScalar(text, ["fabric", "default_workspace_id"]);
  return SQL_UUID.test(ws.trim()) ? ws.trim().toLowerCase() : "";
}

/** The contract's SQL scope source: profile.client, fabric.tenant_id and the ready
 *  default `sql_targets` entry. `target` is null when the default is prod, missing,
 *  unconfigured or invalid, so a contract-driven read then asks on every call. */
export function parseContractSqlScope(text: string): ContractSqlScope | null {
  if (!projectYamlHas(text, ["sql_targets"])) return null;
  const client = projectYamlScalar(text, ["profile", "client"]);
  const tenant = projectYamlScalar(text, ["fabric", "tenant_id"]).trim().toLowerCase();
  const envs = ["dev", "test", "prod"];
  // `named` holds the optional named target sets (lib/sql_targets.py); the plain
  // entries and the default are unchanged by it, so it is not an unknown key.
  if (projectYamlKeys(text, ["sql_targets"]).some((key) => key !== "default_environment" && key !== "named" && !envs.includes(key))) return { configured: true, client, tenant, target: null };
  const entry = (env: string) => (projectYamlHas(text, ["sql_targets", env]) ? projectYamlMapping(text, ["sql_targets", env]) : null);
  const namedSets = namedTargetSets(text);
  const entries: Record<string, ContractSqlTarget> = {};
  for (const env of envs) {
    const ready = readySqlTarget(env === "prod" ? "production" : env as "dev" | "test", entry(env));
    if (ready) entries[env] = ready;
  }
  // A named set's entries (`dev@serverless` beside the dev Warehouse): the same
  // validation, the environment its key names (a named prod is production).
  for (const [set, setEnvs] of Object.entries(namedSets)) {
    for (const env of setEnvs) {
      const ready = readySqlTarget(env === "prod" ? "production" : env as "dev" | "test", projectYamlMapping(text, ["sql_targets", "named", set, env]));
      if (ready) entries[`${env}@${set}`] = ready;
    }
  }
  const rawDefault = projectYamlScalar(text, ["sql_targets", "default_environment"]).trim().toLowerCase();
  const environment = rawDefault === "" ? "dev" : rawDefault;
  if (environment !== "dev" && environment !== "test") return { configured: true, client, tenant, target: null, entries, namedSets };
  return { configured: true, client, tenant, target: readySqlTarget(environment, entry(environment)), entries, namedSets };
}

function ensureSessionGovernance(sessionCwd: string): SessionGovernance {
  if (!sessionGovernance.loaded) sessionGovernance = buildSessionGovernance(sessionCwd);
  return sessionGovernance;
}

/** A path with its links followed through the deepest part that exists, and
 *  the rest as written (a file or folder not made yet). The guardrails' own
 *  copy, so the commit gate and the git-internals check never call into the
 *  change-history module, which must not run when history is off. */
function nearestRealPath(p: string): string {
  const full = resolve(p);
  try { return realpathSync.native(full); } catch { /* missing */ }
  let rest = basename(full);
  for (let dir = dirname(full); ; dir = dirname(dir)) {
    try { return join(realpathSync.native(dir), rest); } catch { /* keep climbing */ }
    if (dirname(dir) === dir) return full;
    rest = join(basename(dir), rest);
  }
}

function canonicalRepoPath(p: string): string {
  let out = resolve(p);
  try { out = (realpathSync.native || realpathSync)(out); } catch { /* non-existent path stays resolved */ }
  return process.platform === "win32" ? out.toLowerCase() : out;
}

/** Resolve commit policy for exactly the repository whose local_path matches,
 *  using ONLY the trusted snapshot — the working tree is never re-read here.
 *  An unmatched repository receives conservative built-ins only; repository-
 *  specific allowlists never leak across sibling repositories. */
export function commitPolicy(repoDir: string, governance?: SessionGovernance): RepoCommitPolicy {
  const snap = governance?.loaded ? governance : ensureSessionGovernance(repoDir);
  const result: RepoCommitPolicy = { allowed: [...DEFAULT_ALLOWED_GLOBS], denied: [] };
  const target = canonicalRepoPath(repoDir);
  const hit = snap.entries.find((e) => canonicalRepoPath(e.path) === target);
  if (hit) {
    result.allowed.push(...hit.allowed);
    result.denied.push(...hit.denied);
  }
  return result;
}

// The paths sqlsc commit may stage, the probes and the check itself live in
// lib/sqlsc.mjs (sqlscCommitCheck), shared with the readiness lines, the
// /sql-source permissions repair and the window's Project pane; the guard keeps
// only the trusted session snapshot it feeds them.
export { SQLSC_SETUP_FILES, sqlscCommitCandidates, sqlscCommitProbes };

/** May coop commit sqlsc's files in this repository? The trusted project
 *  file's agent_allowed_to_commit for the repository whose local_path is the
 *  sqlsc.yml folder must cover every path sqlsc commit may stage (the sqlsc
 *  folder, for example `database/**`, and the setup files beside sqlsc.yml),
 *  and agent_never_commit must cover none of them; the built-in docs globs
 *  never do. Returns the reason when not. */
export function sqlscCommitRefusal(configFile: string, governance?: SessionGovernance): string | null {
  const repoDir = dirname(configFile);
  const folder = sqlscFolder(configFile);
  const policy = commitPolicy(repoDir, governance);
  const check = sqlscCommitCheck({ folder, allowed: policy.allowed, denied: policy.denied, files: sqlscFolderFiles(repoDir, folder) });
  return check.ok ? null : check.reason;
}

/** Split a command string into tokens, honoring single/double quotes. */
export function tokenizeArgs(s: string): string[] {
  const toks: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) toks.push(m[1] ?? m[2] ?? m[3] ?? "");
  return toks;
}

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

/** Split a shell command on unquoted shell separators, including LF/CRLF.
 *  Quote/escape-aware: separators inside quotes or escaped with backslash do not split.
 *  `separator` is what ended the segment (`&&`, `|`, a lone `&`, …) or "" on the last. */
function splitShellSegments(cmd: string): { segment: string; start: number; separator: string }[] {
  const segs: { segment: string; start: number; separator: string }[] = [];
  let current = "";
  let start = 0;
  let inDquote = false, inSquote = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === '"' && !inSquote && !isEscapedAt(cmd, i)) { inDquote = !inDquote; current += ch; continue; }
    if (ch === "'" && !inDquote && !isEscapedAt(cmd, i)) { inSquote = !inSquote; current += ch; continue; }
    if (!inDquote && !inSquote && !isEscapedAt(cmd, i)) {
      const two = cmd.slice(i, i + 2);
      const one = ch;
      const sep = two === "&&" || two === "||" || two === "\r\n" ? two : one === ";" || one === "|" || one === "&" || one === "\n" || one === "\r" ? one : null;
      if (sep) {
        segs.push({ segment: current, start, separator: sep });
        current = "";
        i += sep.length - 1;
        start = i + 1;
        continue;
      }
    }
    current += ch;
  }
  segs.push({ segment: current, start, separator: "" });
  return segs;
}

/** A parsed Git invocation inside one shell segment. */
export type ParsedGitCommand = {
  segment: string;
  segmentStart: number;
  cwdOverride?: string;
  subcommand?: string;
  args: string[];
  pathspecs: string[];
  /** Why the repository this invocation targets cannot be resolved from the
   *  command text (`--git-dir`, `--work-tree`, a `-C` value the shell expands),
   *  so a commit check must ask instead of reading a guessed repo (#2). */
  unverifiable?: string;
  /** `-c alias.<name>=…` redefines a subcommand for this invocation (#3). */
  aliasOverride?: boolean;
  /** Any global `-c` or `--config-env`. It can set hooks, aliases, `pull.rebase`,
   *  `pull.ff`, or a filesystem monitor, so the invocation is not a pure read. */
  configInjected?: boolean;
  /** `--exec-path` points git at other programs. */
  execPath?: boolean;
};

// git-commit options that consume a SEPARATE following token (so that token is the
// option's value, not a pathspec). `--opt=value` forms are self-contained.
const COMMIT_VALUE_OPTS = new Set([
  "-m", "-F", "-C", "-c", "-t", "--message", "--file", "--reuse-message",
  "--reedit-message", "--fixup", "--squash", "--template", "--author", "--date",
  "--cleanup", "--gpg-sign", "--trailer", "--pathspec-from-file",
]);

// Git global options that take a value and should be consumed before the subcommand.
const GIT_GLOBAL_VALUE_OPTS = new Set([
  "-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix",
  "--config-env", "--attr-source",
]);

/** Parse one quote-aware Git invocation from a shell command segment, or null.
 *  The caller supplies the segment so sibling commands (and their flags) are never
 *  mixed into the Git parse. */
/** Remove quote characters that are glued onto word characters ("git" -> git,
 *  "gi"t -> git) while leaving space-delimited quoted strings untouched so prose
 *  like "some docs about git" never looks like a Git command word. */
function stripGluedQuotes(s: string): string {
  return s.replace(/(['"])(?=\S)/g, "").replace(/(?<=\S)(['"])/g, "");
}

/** The program name a command word runs: quotes and a leading backslash
 *  (`\git`, `\rm`: bash's alias bypass) stripped, the directory dropped
 *  (`/usr/bin/git`, `C:\Program Files\Git\bin\git.exe`), `.exe` dropped, lower
 *  case. `git`, `"git"`, `\git`, `/usr/bin/git` and `git.exe` are all git. */
export function programName(word: string): string {
  const bare = word.replace(/['"]/g, "").toLowerCase();
  const base = bare.split(/[\\/]/).pop() || "";
  return base.replace(/\.exe$/, "");
}

/** The CLI a command word names, for matching one known tool (`az`, `fab`,
 *  `rayfin`): the directory dropped on either separator, lower case, and the
 *  Windows launcher suffix dropped (`az.cmd`, `C:\tools\fab.exe`, `rayfin.bat`,
 *  `x.ps1`). programName keeps `.cmd`/`.bat`/`.ps1`, so a script named `test.ps1`
 *  is never read as bash's own `test`. */
export function cliName(word: string): string {
  return (word || "").replace(/^(['"])(.*)\1$/s, "$2").split(/[\\/]/).pop()?.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "") || "";
}

/** Wrappers that run their last argument as the command: their flags that take
 *  a separate value, and whether a positional operand precedes the command
 *  (`timeout DURATION cmd`). `sudo`, `nice` and the rest are transparent to Git
 *  exactly like `env` and `command` (#3). */
const COMMAND_WRAPPERS: Record<string, { valueFlags: RegExp; positional: number }> = {
  command: { valueFlags: /^$/, positional: 0 },
  builtin: { valueFlags: /^$/, positional: 0 },
  exec: { valueFlags: /^-a$/, positional: 0 },
  time: { valueFlags: /^-f$|^--format$|^-o$|^--output$/, positional: 0 },
  env: { valueFlags: /^-(u|S|C)$|^--(split-string|unset|chdir)$/, positional: 0 },
  nice: { valueFlags: /^-n$|^--adjustment$/, positional: 0 },
  nohup: { valueFlags: /^$/, positional: 0 },
  sudo: { valueFlags: /^-(u|g|p|C|D|h|r|t|T|U)$|^--(user|group|prompt|close-from|chdir|host|role|type|command-timeout|other-user)$/, positional: 0 },
  doas: { valueFlags: /^-(u|C)$/, positional: 0 },
  timeout: { valueFlags: /^-(k|s)$|^--(kill-after|signal)$/, positional: 1 },
  stdbuf: { valueFlags: /^-(i|o|e)$|^--(input|output|error)$/, positional: 0 },
  chronic: { valueFlags: /^$/, positional: 0 },
  caffeinate: { valueFlags: /^-(t|w)$/, positional: 0 },
};

/** Command words that run text as a NEW shell command line (or feed one from
 *  stdin): what they execute cannot be read from this segment, so a segment
 *  that mentions git and runs one of these fails closed (#3). */
const SHELL_LIKE_COMMANDS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd", "eval", "xargs", "source", ".", "su", "script"]);

/** One part of a shell word as bash reads it: an escaped blank, a plain
 *  character, "…" and $'…' with their escapes, '…', `…`, ${…}, $((…)), $(…)
 *  (one level of parentheses inside), and an array value =(…) (#674). */
const SHELL_WORD_PART = String.raw`(?<==)\([^()]*\)|\\\s|[^\s"'$\x60]|\$(?!['{(])|"(?:[^"\\]|\\[\s\S])*"|\$'(?:[^'\\]|\\[\s\S])*'|'[^']*'|\x60[^\x60]*\x60|\$\{[^}]*\}|\$\(\((?:[^)]|\)(?!\)))*\)\)|\$\((?:[^()]|\([^()]*\))*\)`;
/** A shell word whose every quote closes (see resolveCommandWord). */
const WHOLE_SHELL_WORD = new RegExp(`^(?:${SHELL_WORD_PART})+$`);
/** Shell words, where a quote, `, ${ or $( that never closes takes the rest. */
const SHELL_WORD_RE = new RegExp(`(?:${SHELL_WORD_PART}|\\$?['"\x60][\\s\\S]*|\\$[{(][\\s\\S]*)+`, "g");

/** Walk a shell segment's words and find the word that resolves to the COMMAND
 *  position, skipping grouping punctuation, reserved words (then/do/else/!),
 *  VAR=value assignments, and supported wrappers (command/builtin/exec/time/env/
 *  nice/nohup/sudo/timeout/stdbuf/chronic/caffeinate with their flags and
 *  value flags). Returns that word's program name (see programName) and where it
 *  starts, or null when the segment has no command word. Mentioning git as an
 *  ARGUMENT (grep git README.md) never makes a command a Git invocation.
 *  Quote-glued names count: bash executes "git" and "gi"t exactly like git.
 *  `unparsable` marks an assignment whose quote never closes. */
function resolveCommandWord(segment: string): { name: string; charOffset: number; unparsable?: true } | null {
  // One shell word, as bash splits it: unquoted characters, an escaped blank,
  // "…" (with its escapes), $'…' (with its escapes) and '…', glued in any order.
  // Any other backslash stays a plain character, as in a Windows path
  // (C:\tools\"python.exe" is python).
  // A quoted part may hold spaces ("C:/Program Files/Git/bin/git.exe",
  // FOO='a b' git …: #674). A quote that never closes takes the rest of the
  // segment, and the word is unparsable (the caller fails closed).
  const wordRe = new RegExp(SHELL_WORD_RE.source, "g");
  let m: RegExpExecArray | null;
  let wrapper: { valueFlags: RegExp; positional: number } | null = null;
  let valuePending = false;
  while ((m = wordRe.exec(segment))) {
    const w = m[0];
    const core = w.replace(/^[({]+/, "");
    const charOffset = m.index + (w.length - core.length);
    if (core === "") continue; // pure grouping token
    if (valuePending) { valuePending = false; continue; } // consumed wrapper flag value
    if (wrapper) {
      if (core.startsWith("-") && core !== "-") {
        // `env -S 'git add …'` runs its string as a command, and `env -C` /
        // `sudo -D` run it in another folder: which git runs, and where, is not
        // in the text (#674, #676).
        if ((wrapper === COMMAND_WRAPPERS.env && /^(?:-[A-Za-z]*[SC]|--(?:sp|ch)[a-z-]*(?:=|$))/.test(core)) || (wrapper === COMMAND_WRAPPERS.sudo && /^(?:-[A-Za-z]*D|--chd[a-z-]*(?:=|$))/.test(core))) return { name: "", charOffset, unparsable: true };
        if (wrapper.valueFlags.test(core)) valuePending = true;
        continue;
      }
      if (wrapper === COMMAND_WRAPPERS.env && /^[A-Za-z_][A-Za-z0-9_]*=/.test(core)) continue; // env VAR=val
      if (wrapper.positional > 0) { wrapper = { ...wrapper, positional: wrapper.positional - 1 }; continue; } // timeout DURATION
      wrapper = null; // wrapper arguments ended — this word is the command
    }
    if (!WHOLE_SHELL_WORD.test(core)) {
      // An assignment whose quote never closes may hide the command after it
      // (#674). Any other such word cannot run (bash refuses it), and is often a
      // here-document line (`Don't …`): read its first blank-separated part.
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(core)) return { name: "", charOffset, unparsable: true };
      return { name: programName(core.split(/\s/)[0]), charOffset };
    }
    const bare = core.replace(/['"]/g, "").toLowerCase();
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(core)) continue; // assignment prefix
    if (/^(then|do|else|!)$/.test(bare)) continue; // reserved words
    const name = programName(core);
    if (Object.prototype.hasOwnProperty.call(COMMAND_WRAPPERS, name)) { wrapper = COMMAND_WRAPPERS[name]; continue; }
    return { name, charOffset };
  }
  return null;
}

/** Where the Git command word starts in a segment, or null when the command
 *  position resolves to something else (see resolveCommandWord). */
function findGitAtCommandPosition(segment: string): { charOffset: number } | null {
  const word = resolveCommandWord(segment);
  // A split-quoted name ("gi"t) resolves through programName's quote strip too.
  return word && word.name === "git" ? { charOffset: word.charOffset } : null;
}

/** Normalise one long option against the option names a check gates. Git
 *  accepts any unambiguous prefix of a long option (`git commit --amen`,
 *  `git reset --har`, `git push --force-w`), so the gated forms are matched by
 *  prefix (at least two characters: `--am` is `--amend`) too; `--opt=value`
 *  keeps its value. A prefix shared by several gated names is still gated (git
 *  would refuse it as ambiguous, so nothing safe is lost). Other options pass
 *  through. */
export function normalizeGitLongOption(arg: string, gated: string[]): string {
  if (!arg.startsWith("--")) return arg;
  const eq = arg.indexOf("=");
  const name = (eq >= 0 ? arg.slice(2, eq) : arg.slice(2)).toLowerCase();
  const value = eq >= 0 ? arg.slice(eq) : "";
  if (name.length < 2) return arg;
  if (gated.includes(name)) return `--${name}${value}`;
  const hits = gated.filter((g) => g.startsWith(name));
  if (hits.length === 0) return arg;
  // Prefer the shortest gated name (the one git would also pick when it is exact
  // for no option): every hit is gated anyway, so the label only needs one.
  hits.sort((a, b) => a.length - b.length);
  return `--${hits[0]}${value}`;
}

// Long options a commit check reads (gated ones plus the value-taking ones, so an
// abbreviated `--mess x` consumes its value instead of leaving a stray pathspec).
const COMMIT_GATED_LONG = ["amend", "all", "pathspec-from-file", "pathspec-file-nul", "message", "file", "reuse-message", "reedit-message", "fixup", "squash", "template", "author", "date", "cleanup", "gpg-sign", "trailer"];
const ADD_GATED_LONG = ["all", "no-ignore-removal", "interactive", "patch", "edit", "pathspec-from-file", "pathspec-file-nul", "update", "force", "dry-run"];
const PUSH_GATED_LONG = ["force", "force-with-lease", "force-if-includes", "delete"];
const RESET_GATED_LONG = ["hard"];
const CLEAN_GATED_LONG = ["force"];
const BRANCH_GATED_LONG = ["delete", "force"];
const RESTORE_GATED_LONG = ["staged", "worktree", "source", "patch"];
// Commit-creating verbs the source-commit gate reads: the value
// options are listed so an abbreviated `--strat x` still consumes its value.
const CHERRY_PICK_GATED_LONG = ["mainline", "strategy", "strategy-option", "gpg-sign", "continue", "skip", "abort", "quit", "no-commit"];
const MERGE_GATED_LONG = ["message", "file", "strategy", "strategy-option", "into-name", "gpg-sign", "log", "cleanup", "continue", "abort", "quit", "no-commit", "squash"];

/** Parse one Git invocation whose command word resolves to git. Shapes the walker
 *  cannot safely attribute are classified as ambiguous by hasAmbiguousGitInvocation()
 *  and fail closed at runtime. */
function parseGitSegment(segment: string, segmentStart: number): ParsedGitCommand | null {
  const loc = findGitAtCommandPosition(segment);
  if (!loc) return null;
  segmentStart += loc.charOffset;
  const rawTail = segment.slice(loc.charOffset);
  let toks = tokenizeArgs(rawTail);
  if (toks.length === 0) return null;
  if (programName(toks[0]) !== "git") {
    // Split-quote command name ("gi"t): tokenizeArgs keeps it in pieces, so parse
    // the de-glued tail instead. Whole-word quotes ("git") already tokenize to git.
    const degluedFirst = stripGluedQuotes(rawTail).split(/\s+/)[0] || "";
    if (programName(degluedFirst) !== "git") return null;
    segment = rawTail;
    toks = tokenizeArgs(stripGluedQuotes(rawTail));
  } else {
    segment = rawTail;
  }

  let i = 1;
  let cwdOverride: string | undefined;
  let unverifiable: string | undefined;
  let aliasOverride = false;
  let configInjected = false;
  let execPath = false;
  const noteConfig = (value: string) => {
    configInjected = true;
    if (/^alias\./i.test(value.trim())) aliasOverride = true;
  };
  while (i < toks.length) {
    const t = toks[i];
    if (t.startsWith("-")) {
      const eq = t.indexOf("=");
      const opt = eq >= 0 ? t.slice(0, eq) : t;
      // `--git-dir` / `--work-tree` (any abbreviation) point the command at a
      // repository the commit check cannot resolve from the text (#2).
      const longOpt = opt.startsWith("--") ? normalizeGitLongOption(opt, ["git-dir", "work-tree"]) : opt;
      if (longOpt === "--git-dir" || longOpt === "--work-tree") unverifiable = `${longOpt} names another repository`;
      let key = longOpt === "--git-dir" || longOpt === "--work-tree" ? longOpt : opt;
      if (opt.startsWith("--")) {
        const longName = opt.slice(2).toLowerCase();
        // `--exec-path` is optional-argument and is not a subcommand `--exec`
        // (that one is matched on the command's own arguments). Git's top-level
        // parser accepts the full spelling only; every prefix is still this
        // option here, with or without `=`, so `--e` / `--ex` cannot point git
        // at another program unnoticed. `--config-env` is the same: `--c` and
        // `--config` are not reads.
        if (longName.length > 0 && "exec-path".startsWith(longName)) {
          execPath = true;
          key = "--exec-path";
        } else if (longName.length > 0 && "config-env".startsWith(longName)) {
          key = "--config-env";
        }
      }
      if (GIT_GLOBAL_VALUE_OPTS.has(key) || key === "--config-env") {
        if (eq >= 0) {
          if (opt === "-C") cwdOverride = t.slice(eq + 1);
          if (opt === "-c" || key === "--config-env") noteConfig(t.slice(eq + 1));
          i++;
          continue;
        }
        if (i + 1 < toks.length) {
          if (opt === "-C") cwdOverride = toks[i + 1];
          if (opt === "-c" || key === "--config-env") noteConfig(toks[i + 1]);
          i += 2;
          continue;
        }
      } else if (/^-c.+/.test(t) && !t.startsWith("--")) {
        noteConfig(t.slice(2)); // glued `-calias.ci=commit`
      }
      i++;
      continue;
    }
    break; // first non-option token is the subcommand
  }
  // A `-C` the shell expands (`$REPO`, `~`, a backtick) resolves to a directory
  // this parser cannot see (#2).
  if (cwdOverride !== undefined && SHELL_EXPANDS_OPERAND.test(cwdOverride)) unverifiable = unverifiable || "-C names a directory the shell expands";

  const subcommand = toks[i]?.toLowerCase();
  const extra = {
    ...(unverifiable ? { unverifiable } : {}),
    ...(aliasOverride ? { aliasOverride } : {}),
    ...(configInjected ? { configInjected: true } : {}),
    ...(execPath ? { execPath: true } : {}),
  };
  if (!subcommand) return { segment, segmentStart, cwdOverride, args: [], pathspecs: [], ...extra };
  i++;

  // Git accepts any unambiguous prefix of a long option; the checks below read
  // the full names, so normalise the ones they gate (#1).
  const gatedLong = subcommand === "commit" ? COMMIT_GATED_LONG
    : subcommand === "add" || subcommand === "stage" ? ADD_GATED_LONG
    : subcommand === "push" ? PUSH_GATED_LONG
    : subcommand === "reset" ? RESET_GATED_LONG
    : subcommand === "clean" ? CLEAN_GATED_LONG
    : subcommand === "branch" ? BRANCH_GATED_LONG
    : subcommand === "restore" ? RESTORE_GATED_LONG
    : subcommand === "cherry-pick" || subcommand === "revert" ? CHERRY_PICK_GATED_LONG
    : subcommand === "merge" ? MERGE_GATED_LONG
    : [];
  const args: string[] = [];
  const pathspecs: string[] = [];
  let dashDash = false;
  for (; i < toks.length; i++) {
    const t = toks[i];
    if (dashDash) { pathspecs.push(t); continue; }
    if (t === "--") { dashDash = true; continue; }
    if (t.startsWith("-")) {
      const norm = gatedLong.length ? normalizeGitLongOption(t, gatedLong) : t;
      args.push(norm);
      if (subcommand === "commit") {
        // Long-form `--opt value` consumes the next token.
        if (COMMIT_VALUE_OPTS.has(norm) && i + 1 < toks.length) {
          i++;
          args.push(toks[i]);
          continue;
        }
        // Short-flag cluster like `-am x`: if the cluster ends with a value-taking
        // letter (m/F/C/c/t), the next token is that value, not a pathspec.
        if (/^-[A-Za-z]+$/.test(t)) {
          const last = t[t.length - 1];
          if (["m", "F", "C", "c", "t"].includes(last) && i + 1 < toks.length) {
            i++;
            args.push(toks[i]);
          }
        }
      }
      continue;
    }
    if (subcommand === "commit") {
      pathspecs.push(t);
    } else {
      args.push(t);
    }
  }
  return { segment, segmentStart, cwdOverride, subcommand, args, pathspecs, ...extra };
}

/** Find every Git invocation in a command, quote-aware and segment-scoped. */
export function parseGitCommands(cmd: string): ParsedGitCommand[] {
  const out: ParsedGitCommand[] = [];
  for (const { segment, start } of splitShellSegments(cmd)) {
    const leading = segment.length - segment.trimStart().length;
    const parsed = parseGitSegment(segment.trim(), start + leading);
    if (parsed) out.push(parsed);
  }
  return out;
}

function unquotedText(text: string): string {
  let out = "", single = false, double = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !double && !isEscapedAt(text, i)) { single = !single; out += " "; }
    else if (ch === '"' && !single && !isEscapedAt(text, i)) { double = !double; out += " "; }
    else out += single || double ? " " : ch;
  }
  return out;
}

export function hasAmbiguousGitInvocation(cmd: string): boolean {
  return splitShellSegments(cmd).some(({ segment, start }) => {
    // Git mentioned anywhere (prose-blanked or glue-stripped views)?
    const mentioned = /\bgit\b/i.test(unquotedText(segment)) || /\bgit\b/i.test(stripGluedQuotes(segment)) || /\bgit\b/i.test(segment);
    if (!mentioned) return false;
    // A shell, `eval`, `xargs` or `source` runs text this segment does not show
    // (`bash -c "git commit -am wip"`, `echo commit | xargs git`): fail closed (#3).
    const word = resolveCommandWord(segment);
    // A word bash would read differently (a quote that never closes) hides
    // which word is the command (#674): fail closed.
    if (word && word.unparsable) return true;
    if (word && SHELL_LIKE_COMMANDS.has(word.name)) return true;
    // Real Git command word we cannot safely parse -> fail closed.
    if (word && word.name === "git") {
      const parsed = parseGitSegment(segment.trim(), start);
      if (parsed === null) return true;
      // `-c alias.<name>=…` redefines what the subcommand word runs (#3).
      if (parsed.aliasOverride) return true;
    }
    // GIT_CONFIG_* variables inject configuration (aliases included) this parser
    // never sees.
    if (/\bGIT_CONFIG[A-Z_]*=/.test(segment)) return true;
    // Command substitution/backticks containing git execute it out of view.
    if (/\$\(/.test(segment) || segment.includes("`")) return true;
    return false;
  });
}

/** Git subcommands the gates know by name. Any other word in the subcommand
 *  position may be an alias (`git ci` for `commit`), which the runtime resolves
 *  with `git config --get alias.<name>` before the checks run (#3). */
const KNOWN_GIT_SUBCOMMANDS = new Set([
  "add", "am", "annotate", "apply", "archive", "bisect", "blame", "branch", "bugreport", "bundle", "cat-file",
  "check-attr", "check-ignore", "check-mailmap", "check-ref-format", "checkout", "checkout-index", "cherry",
  "cherry-pick", "citool", "clean", "clone", "column", "commit", "commit-graph", "commit-tree", "config",
  "count-objects", "credential", "credential-cache", "credential-store", "daemon", "describe", "diagnose", "diff",
  "diff-files", "diff-index", "diff-tree", "difftool", "fast-export", "fast-import", "fetch", "fetch-pack",
  "filter-branch", "flow", "fmt-merge-msg", "for-each-ref", "for-each-repo", "format-patch", "fsck", "gc",
  "get-tar-commit-id", "grep", "gui", "hash-object", "help", "hook", "http-fetch", "http-push", "imap-send",
  "index-pack", "init", "instaweb", "interpret-trailers", "lfs", "log", "ls-files", "ls-remote", "ls-tree",
  "mailinfo", "mailsplit", "maintenance", "merge", "merge-base", "merge-file", "merge-index", "merge-one-file",
  "merge-tree", "mergetool", "mktag", "mktree", "multi-pack-index", "mv", "name-rev", "notes", "p4",
  "pack-objects", "pack-redundant", "pack-refs", "patch-id", "prune", "prune-packed", "pull", "push",
  "quiltimport", "range-diff", "read-tree", "rebase", "receive-pack", "reflog", "remote", "repack", "replace",
  "request-pull", "rerere", "reset", "restore", "rev-list", "rev-parse", "revert", "rm", "send-email",
  "send-pack", "sh-i18n", "sh-setup", "shortlog", "show", "show-branch", "show-index", "show-ref",
  "sparse-checkout", "stage", "stash", "status", "stripspace", "submodule", "subtree", "svn", "switch",
  "symbolic-ref", "tag", "unpack-file", "unpack-objects", "update-index", "update-ref", "update-server-info",
  "upload-archive", "upload-pack", "var", "verify-commit", "verify-pack", "verify-tag", "version", "whatchanged",
  "worktree", "write-tree",
]);

/** The subcommand word of one parsed Git invocation inside `cmd` (its start and
 *  length), or null when it cannot be located. Walks the raw segment the way
 *  parseGitSegment consumes global options, so quoted or odd shapes return null
 *  and the caller fails closed. */
function gitSubcommandSpan(cmd: string, parsed: ParsedGitCommand): { start: number; length: number } | null {
  if (!parsed.subcommand) return null;
  const wordRe = /\S+/g;
  let m: RegExpExecArray | null;
  let first = true;
  let skipNext = false;
  while ((m = wordRe.exec(parsed.segment))) {
    const w = m[0];
    if (first) { first = false; continue; } // the git word
    if (skipNext) { skipNext = false; continue; }
    const bare = w.replace(/['"]/g, "");
    if (bare.startsWith("-")) {
      const eq = bare.indexOf("=");
      const opt = eq >= 0 ? bare.slice(0, eq) : bare;
      if (eq < 0 && (GIT_GLOBAL_VALUE_OPTS.has(opt) || GIT_GLOBAL_VALUE_OPTS.has(normalizeGitLongOption(opt, ["git-dir", "work-tree"])))) skipNext = true;
      continue;
    }
    if (bare.toLowerCase() !== parsed.subcommand || bare !== w) return null;
    return { start: parsed.segmentStart + m.index, length: w.length };
  }
  return null;
}

export type GitAliasExpansion = { cmd: string } | { ambiguous: string };

/** Expand Git aliases in the subcommand position (`git ci -am wip` where
 *  `alias.ci=commit`) by asking git itself, so the commit and destructive gates
 *  see the real subcommand (#3). A shell alias (`!…`), a lookup that errors, or
 *  a subcommand word that cannot be rewritten in place is ambiguous and fails
 *  closed. A missing alias (exit 1, empty output) leaves the word as it is. */
export async function expandGitAliases(
  exec: (bin: string, args: string[], opts: { cwd: string }) => Promise<{ stdout: string; code: number } | null | undefined>,
  cmd: string,
  cwd: string,
): Promise<GitAliasExpansion> {
  let current = cmd;
  const notAliases = new Set<string>();
  for (let round = 0; round < 8; round++) {
    const candidate = parseGitCommands(current).find((g) => g.subcommand && !g.subcommand.startsWith("-") && !KNOWN_GIT_SUBCOMMANDS.has(g.subcommand) && !notAliases.has(g.subcommand));
    if (!candidate) return { cmd: current };
    const name = candidate.subcommand as string;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/.test(name)) return { ambiguous: `git subcommand ${name.slice(0, 40)}` };
    const repoDir = candidate.unverifiable ? cwd : gitRepoDir(current, cwd, candidate);
    let res: { stdout: string; code: number } | null | undefined;
    try {
      res = await exec("git", ["-C", repoDir, "config", "--get", `alias.${name}`], { cwd });
    } catch {
      return { ambiguous: `git ${name} (alias lookup failed)` };
    }
    if (!res || (res.code !== 0 && res.code !== 1)) return { ambiguous: `git ${name} (alias lookup failed)` };
    const value = String(res.stdout || "").trim();
    if (res.code === 1 || value === "") { notAliases.add(name); continue; } // not an alias: an unknown subcommand is not gated
    if (value.startsWith("!")) return { ambiguous: `git ${name} (a shell alias)` };
    const span = gitSubcommandSpan(current, candidate);
    if (!span) return { ambiguous: `git ${name} (alias)` };
    current = current.slice(0, span.start) + value + current.slice(span.start + span.length);
  }
  return { ambiguous: "git alias chain" };
}

/** Backwards-compatible first-invocation helper. Runtime enforcement uses all. */
export function parseGitCommand(cmd: string): ParsedGitCommand | null {
  return parseGitCommands(cmd)[0] ?? null;
}

/** Explicit pathspec arguments of `git commit <pathspec>` — the files it commits
 *  straight from the WORKING TREE, ignoring the index. */
export function explicitCommitPathspecs(cmd: string, parsed: ParsedGitCommand | null = parseGitCommand(cmd)): string[] {
  if (!parsed || parsed.subcommand !== "commit") return [];
  return parsed.pathspecs;
}

/** Git verbs that do not change the index or HEAD *by themselves*. A verb stays
 *  here only when it is a pure read of the repository (or it writes something
 *  other than the index, HEAD's tree, or the config that a later commit runs
 *  under) AND the invocation carries no command-executing or config-changing
 *  option. The option check is `gitIndexEffect`: any global `-c` /
 *  `--config-env`, `--exec-path`, or a command option below makes the
 *  invocation index-changing even when the verb is listed.
 *
 *  Not listed, on purpose:
 *  - `for-each-repo` runs an arbitrary git command (`--config=<key>`).
 *  - `difftool` runs a program (`-x` / `--extcmd` / `--tool`).
 *  - `config` is special-cased: a `--get` / `--list` read is neutral, a write
 *    is not (it can set `alias.*` or `core.hooksPath` for a later command).
 *  - `mailinfo` and `mailsplit` write files the caller names.
 *  - any verb not in `KNOWN_GIT_SUBCOMMANDS` (it may be an alias).
 *
 *  Why each remaining verb is safe when it has no exec or config option:
 *  - Reads of objects or refs, stdout only: `annotate`, `blame`, `cat-file`,
 *    `check-attr`, `check-ignore`, `check-mailmap`, `check-ref-format`,
 *    `column`, `count-objects`, `describe`, `diff`, `diff-files`,
 *    `diff-index`, `diff-tree`, `fmt-merge-msg`, `for-each-ref`, `fsck`,
 *    `get-tar-commit-id`, `grep`, `help`, `interpret-trailers`, `log`,
 *    `ls-files`, `ls-tree`, `merge-base`, `merge-tree`, `name-rev`,
 *    `patch-id`, `range-diff`, `reflog`, `request-pull`, `rev-list`,
 *    `rev-parse`, `shortlog`, `show`, `show-branch`, `show-index`,
 *    `show-ref`, `status`, `stripspace`, `var`, `verify-commit`,
 *    `verify-pack`, `verify-tag`, `version`, `whatchanged`. `diff` / `log` /
 *    `show` / `range-diff` stop being reads with `--ext-diff` or
 *    `--textconv` (they run a diff driver), including any prefix of those
 *    names except the exact benign `--text`. `grep` stops being a read with
 *    `-O` / `--open-files-in-pager` (any prefix: `--o`, `--op`) because it
 *    runs a pager program.
 *  - `archive`, `fetch`, `fetch-pack`, `ls-remote`, `push`: do not update the
 *    index. They stop being reads with any prefix of `--upload-pack`,
 *    `--receive-pack` or `--exec` (`--u`, `--upl`, `--ex`, `--e`), written as
 *    `--opt=value` or as a separate argument. `ls-remote` and `fetch-pack`
 *    also take `-u` as that program (fetch's and pull's `-u` is
 *    `--update-head-ok`; push's `-u` is `--set-upstream`; clone is not in
 *    this list and its `-u` is upload-pack). A prefix another verb uses for
 *    something else is still not a read (`git status --u`).
 *  - `bundle`: reads or writes a bundle file, not the index, and takes no
 *    caller-supplied command.
 *  - `bugreport`, `diagnose`: write a report file, not the index, and take no
 *    caller-supplied command.
 *  - `credential`, `credential-cache`, `credential-store`: talk to the helper
 *    already configured. A helper command on the command line arrives as
 *    `-c`, which is not neutral.
 *  - `gc`, `pack-refs`: repack objects, do not stage paths or move HEAD, and
 *    take no caller-supplied command.
 *  - `notes`, `tag`: write notes or tag refs, not the index or the branch
 *    HEAD, and take no caller-supplied command.
 *  - `remote`: edits remote URLs and remote-tracking refs, not the index and
 *    not `alias.*` / `core.hooksPath`. Those config writes are `git config`
 *    or `-c`.
 *  `branch` is neutral too (it only moves refs) but is special-cased so a
 *    branch create stays distinct from `checkout` / `switch`. */
const INDEX_NEUTRAL_GIT = new Set([
  "annotate", "archive", "blame", "bugreport", "bundle", "cat-file", "check-attr", "check-ignore",
  "check-mailmap", "check-ref-format", "column", "count-objects", "credential",
  "credential-cache", "credential-store", "describe", "diagnose", "diff", "diff-files", "diff-index",
  "diff-tree", "fetch", "fetch-pack", "fmt-merge-msg", "for-each-ref",
  "fsck", "gc", "get-tar-commit-id", "grep", "help", "interpret-trailers", "log", "ls-files",
  "ls-remote", "ls-tree", "merge-base", "merge-tree", "name-rev", "notes",
  "pack-refs", "patch-id", "push", "range-diff", "reflog", "remote", "request-pull", "rev-list",
  "rev-parse", "shortlog", "show", "show-branch", "show-index", "show-ref", "status", "stripspace",
  "tag", "var", "verify-commit", "verify-pack", "verify-tag", "version", "whatchanged",
]);

/** Long options that run a caller-supplied program.
 *
 *  Git accepts an exact long option, otherwise any unique prefix, with `=` or
 *  as a separate argument. An ambiguous prefix is not a read either. `--no-…`
 *  turns the option off and is not one of these.
 *
 *  `upload-pack`, `receive-pack`, `exec` and `exec-path` match at any length
 *  (`--u`, `--upl`, `--ex`, `--e`). That includes a spelling another verb uses
 *  for something else (`git status --u` is `--untracked-files`): a shared
 *  prefix is not a read this check can trust. `--update` is not a prefix of
 *  `--upload-pack`, and `--un` / `--untracked-files` are not either.
 *
 *  The other program options match any prefix git can abbreviate to them,
 *  except an exact benign name: `--text` is not `--textconv` (diff, log, show
 *  and grep), and `--t` is not `--tool` (`git fetch --t` is `--tags`,
 *  `git branch --t` is `--track`). `--op` and `--o` are
 *  `--open-files-in-pager`. */
const GIT_EXEC_ANY_PREFIX = ["upload-pack", "receive-pack", "exec", "exec-path"];
const GIT_EXEC_ABBREV: { opt: string; except: readonly string[] }[] = [
  { opt: "extcmd", except: [] },
  { opt: "ext-diff", except: [] },
  { opt: "textconv", except: ["text", "t"] },
  { opt: "open-files-in-pager", except: [] },
  { opt: "tool", except: ["t"] },
];

function gitLongName(arg: string): string {
  if (!arg.startsWith("--")) return "";
  const eq = arg.indexOf("=");
  return (eq >= 0 ? arg.slice(2, eq) : arg.slice(2)).toLowerCase();
}

function matchesExecLong(name: string): boolean {
  if (!name || name.startsWith("no-")) return false;
  if (GIT_EXEC_ANY_PREFIX.some((opt) => opt.startsWith(name))) return true;
  return GIT_EXEC_ABBREV.some(({ opt, except }) => !except.includes(name) && opt.startsWith(name));
}

/** `-u` is `--upload-pack` for `ls-remote` (older git) and `fetch-pack`. It is
 *  not that option for `fetch` / `pull` (`--update-head-ok`) or `push`
 *  (`--set-upstream`). `clone`'s `-u` is upload-pack, and clone is not a known read. */
function shortUploadPack(sub: string, arg: string): boolean {
  if (sub !== "ls-remote" && sub !== "fetch-pack") return false;
  return arg === "-u" || /^-u./.test(arg);
}

/** True when this invocation's own options run a program (`--upload-pack`,
 *  `--receive-pack`, `--exec`, difftool's `--extcmd` / `--tool`, grep's pager).
 *  Any prefix counts (`--u=`, `--upl`, `--ex`), including the separate-argument
 *  form: the option token itself is enough. */
function gitArgsRunCommand(seg: ParsedGitCommand): boolean {
  const sub = seg.subcommand || "";
  for (const arg of seg.args) {
    if (arg === "--") break;
    if (shortUploadPack(sub, arg)) return true;
    if (sub === "grep" && (arg === "-O" || /^-O./.test(arg))) return true;
    const name = gitLongName(arg);
    if (name && matchesExecLong(name)) return true;
  }
  return false;
}

function applyOptionTurnsApplyBackOn(arg: string): boolean {
  const name = gitLongName(arg);
  // `--apply` after `--check` / `--stat` applies the patch. `--ap` is already
  // unique; `--a` is also `--allow-empty` / `--add`.
  return name.length >= 2 && "apply".startsWith(name) && !name.startsWith("no-");
}

/** `--dry-run` / `--check` write nothing, except `git apply --check --apply`
 *  (and `--apply` anywhere with `--check`), which applies the patch. A short
 *  `-n` is not a free pass here: it is dry-run for `add` and something else
 *  for other verbs. `add -n` is handled with the add pathspecs. */
function dryRunLeavesIndex(seg: ParsedGitCommand): boolean {
  const claims = seg.args.some((a) => a === "--dry-run" || a === "--check");
  if (!claims) return false;
  if (seg.subcommand === "apply" && seg.args.some(applyOptionTurnsApplyBackOn)) return false;
  return true;
}

const CONFIG_READ_ACTIONS = ["get", "get-all", "get-regexp", "get-urlmatch", "get-color", "get-colorbool", "list"];
const CONFIG_WRITE_ACTIONS = ["replace-all", "add", "unset", "unset-all", "rename-section", "remove-section", "edit"];

/** Any prefix, no minimum length. A prefix of a write (`--un` is `--unset`)
 *  is a write even when a read shares it. An ambiguous read-only prefix
 *  (`--g` is `--get-color` or `--get-colorbool`) stays a read. */
function configActionKind(name: string): "read" | "write" | "other" {
  const reads = CONFIG_READ_ACTIONS.filter((n) => n === name || n.startsWith(name));
  const writes = CONFIG_WRITE_ACTIONS.filter((n) => n === name || n.startsWith(name));
  if (writes.length) return "write";
  if (reads.length) return "read";
  return "other";
}

/** `git config` is a read with a `--get` / `--list` action (any unambiguous
 *  prefix, or `-l`), or the legacy one-argument get (`git config user.name`).
 *  A write flag, or a name plus a value, changes config. An ambiguous action
 *  prefix that hits a write flag fails closed. */
function configInvocationIsRead(seg: ParsedGitCommand): boolean {
  let sawRead = false;
  let sawWrite = false;
  const positionals: string[] = [];
  const args = seg.args;
  const valueModifiers = ["file", "blob", "type", "default", "comment"];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") { positionals.push(...args.slice(i + 1)); break; }
    const name = gitLongName(a);
    if (name) {
      const kind = configActionKind(name);
      if (kind === "write") sawWrite = true;
      else if (kind === "read") sawRead = true;
      const eq = a.indexOf("=");
      const takesValue = eq < 0 && valueModifiers.some((v) => v === name || (v.startsWith(name) && name.length >= 3 && valueModifiers.filter((x) => x.startsWith(name)).length === 1));
      if (takesValue && i + 1 < args.length && !args[i + 1].startsWith("-")) i++;
      continue;
    }
    if (/^-[A-Za-z]+$/.test(a)) {
      if (a.includes("e")) sawWrite = true;
      if (a.includes("l")) sawRead = true;
      const last = a[a.length - 1];
      if ((last === "f" || last === "t") && i + 1 < args.length) i++;
      continue;
    }
    positionals.push(a);
  }
  if (sawWrite) return false;
  if (sawRead) return true;
  return positionals.length < 2;
}

function benignBranchLong(name: string): boolean {
  const benign = ["quiet", "track", "no-track", "progress", "no-progress", "guess", "no-guess", "overwrite-ignore", "no-overwrite-ignore", "ignore-other-worktrees", "no-ignore-other-worktrees"];
  const hits = benign.filter((b) => b === name || (b.startsWith(name) && name.length >= 3));
  return hits.length === 1;
}

/** `checkout -b`/`-B <name>` and `switch -c`/`-C <name>` (and `--create` /
 *  `--force-create`) with no pathspec and no start-point. The new branch points
 *  at the current HEAD, so the index is not rewritten. A start-point, a
 *  pathspec, `--force`, `--merge`, or `--orphan` can change the index. */
function createsBranchAtHead(seg: ParsedGitCommand): boolean {
  const sub = seg.subcommand;
  if (sub !== "checkout" && sub !== "switch") return false;
  if (seg.pathspecs.length) return false;
  const benignShort = sub === "checkout" ? "qtl" : "qt";
  let create = false;
  let branchName = "";
  const extras: string[] = [];
  const args = seg.args;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") continue;
    const name = gitLongName(a);
    if (name) {
      const eq = a.indexOf("=");
      if (sub === "switch" && (name === "create" || (name.length >= 3 && "create".startsWith(name) && !name.startsWith("con")))) {
        create = true;
        if (eq >= 0) branchName = a.slice(eq + 1);
        else if (i + 1 < args.length && !args[i + 1].startsWith("-")) branchName = args[++i];
        continue;
      }
      if (sub === "switch" && (name === "force-create" || (name.startsWith("force-") && "force-create".startsWith(name) && name.length >= 7))) {
        create = true;
        if (eq >= 0) branchName = a.slice(eq + 1);
        else if (i + 1 < args.length && !args[i + 1].startsWith("-")) branchName = args[++i];
        continue;
      }
      if (!benignBranchLong(name)) return false;
      if (eq < 0 && (name === "track" || (name.length >= 3 && "track".startsWith(name))) && i + 1 < args.length && !args[i + 1].startsWith("-")) return false;
      continue;
    }
    if (a.startsWith("-") && a !== "-") {
      const letters = a.slice(1);
      const createLetter = sub === "checkout" ? /[bB]/ : /[cC]/;
      if (createLetter.test(letters)) {
        const rest = letters.replace(sub === "checkout" ? /[bB]/g : /[cC]/g, "");
        if ([...rest].some((ch) => !benignShort.includes(ch))) return false;
        create = true;
        if (i + 1 < args.length && !args[i + 1].startsWith("-")) branchName = args[++i];
        continue;
      }
      if ([...letters].some((ch) => !benignShort.includes(ch))) return false;
      continue;
    }
    extras.push(a);
  }
  return create && branchName !== "" && extras.length === 0;
}

/** How this invocation affects the index a later commit will see.
 *  `none`: a pure read (or a branch create at HEAD) with no exec/config option.
 *  `ask`: a config write, an unknown verb (it may be an alias), or a read that
 *  carries `-c` / `--config-env` — fail closed by asking, not by naming a file.
 *  `stage`: the verb or an option can put paths into the index (`--exec-path`,
 *  `--upload-pack`, `for-each-repo`, `difftool`, `apply --apply`, …). */
function gitIndexEffect(seg: ParsedGitCommand): "none" | "ask" | "stage" {
  if (seg.execPath || gitArgsRunCommand(seg)) return "stage";
  const sub = seg.subcommand || "";
  let base: "none" | "ask" | "stage" = "stage";
  if (!sub || sub === "branch" || createsBranchAtHead(seg)) base = "none";
  else if (sub === "config") base = configInvocationIsRead(seg) ? "none" : "ask";
  else if (INDEX_NEUTRAL_GIT.has(sub)) base = "none";
  else if (!KNOWN_GIT_SUBCOMMANDS.has(sub)) base = "ask";
  else if (dryRunLeavesIndex(seg)) base = "none";
  if ((seg.configInjected || false) && base === "none") return "ask";
  return base;
}

/** True when this git invocation cannot change the index or HEAD the later commit
 *  will use. */
function gitLeavesIndexUntouched(seg: ParsedGitCommand): boolean {
  return gitIndexEffect(seg) === "none";
}

/** The Git segments before a commit in the same command that can change the
 *  index (#669: any verb but a pure read), wherever they run (#676). */
function stagingSegmentsBefore(cmd: string, commit: ParsedGitCommand): ParsedGitCommand[] {
  return parseGitCommands(cmd).filter((seg) => seg.segmentStart < commit.segmentStart && gitIndexEffect(seg) !== "none");
}

/** What the index-changing Git segments BEFORE a commit in the same command put
 *  into the index: `git add` / `git stage` pathspecs (expanded against HEAD and the
 *  untracked files at check time), `git rm` / `git mv` paths (named as given, since
 *  they are unchanged in the working tree when the check runs), and the whole
 *  working tree for `add -A`, `add .`, `add -u` and forms whose paths the
 *  guardrail cannot read (`-i`, `-p`, `--pathspec-from-file`). Any other git verb
 *  in the commit's repository (`update-index`, `apply`, `reset`, `read-tree`,
 *  `checkout`, `stash`, …) sets `opaque`: the guardrail cannot list the index
 *  the commit will see (#669). `mayStage` means that verb can put work-tree
 *  files into the index, so source already visible there blocks the commit
 *  without being named (the commit might not include that file). A config
 *  write or an unknown verb is opaque but not `mayStage`: it asks. Only
 *  segments that target the commit's repository count (#282). A dry run stages
 *  nothing. `sameRepoElsewhere` maps the segments (by segmentStart) that run in
 *  another folder of the same repository (#676) to that folder, relative to the
 *  commit's folder. */
export function precedingStagingPlan(cmd: string, cwd: string, commit: ParsedGitCommand, sameRepoElsewhere: ReadonlyMap<number, string> = new Map()): { everything: boolean; tracked: boolean; pathspecs: string[]; literal: string[]; opaque: boolean; mayStage: boolean } | null {
  const repoDir = gitRepoDir(cmd, cwd, commit);
  const plan = { everything: false, tracked: false, pathspecs: [] as string[], literal: [] as string[], opaque: false, mayStage: false };
  let found = false;
  for (const seg of parseGitCommands(cmd)) {
    if (seg.segmentStart >= commit.segmentStart) continue;
    const prefix = sameRepoElsewhere.get(seg.segmentStart);
    if (prefix === undefined && gitRepoDir(cmd, cwd, seg) !== repoDir) continue;
    const effect = gitIndexEffect(seg);
    if (effect === "none") continue;
    const sub = seg.subcommand || "";
    const listsPaths = sub === "add" || sub === "stage" || sub === "rm" || sub === "mv";
    if (!listsPaths || seg.configInjected || seg.execPath) {
      // Not a known read, and not a verb whose paths this function can list
      // on their own. Fail closed: the index the commit will see is not the
      // one we can diff now. Do not pretend every dirty work-tree file is in
      // the commit — the reason names that uncertainty instead.
      found = true;
      plan.opaque = true;
      if (effect === "stage") plan.mayStage = true;
      if (!listsPaths) continue;
    }
    if (seg.args.some((a) => a === "-n" || a === "--dry-run" || a === "--check" || /^-[A-Za-z]*n[A-Za-z]*$/.test(a))) continue;
    found = true;
    const raw = [...seg.args.filter((a) => !a.startsWith("-")), ...seg.pathspecs];
    // #676: staging run from another folder of the same repository names its
    // paths relative to that folder: name them from the commit's folder. A
    // pathspec with magic (`:/`, `:(top)…`) cannot be moved, so the whole tree counts.
    if (prefix && raw.some((p) => p.startsWith(":"))) plan.everything = true;
    const paths = raw.map((p) => (!prefix || isAbsoluteOrWinAbsolute(p) || p.startsWith(":") ? p : `${prefix}/${p}`));
    if (seg.subcommand === "rm" || seg.subcommand === "mv") { plan.literal.push(...paths); continue; }
    const flags = seg.args.filter((a) => a.startsWith("-"));
    const short = (letter: string) => flags.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(letter));
    // `git add -f <path>` stages ignored files the untracked listing below never
    // shows, so the named paths count literally, as rm/mv paths do (#7).
    if (flags.includes("--force") || short("f")) plan.literal.push(...paths);
    if (flags.some((a) => a === "--all" || a === "--no-ignore-removal" || a === "--interactive" || a === "--patch" || a === "--edit" || a.startsWith("--pathspec-from-file") || a === "--pathspec-file-nul")
        || short("A") || short("i") || short("p") || short("e")
        || paths.some((p) => p === "." || p === ":/" || p === "*" || p === "./")) {
      plan.everything = true;
      continue;
    }
    if (flags.includes("--update") || short("u")) { plan.tracked = true; continue; }
    plan.pathspecs.push(...paths);
  }
  return found ? plan : null;
}

/** A directory operand the shell rewrites before git sees it: a `$VAR`, a backtick
 *  anywhere, or a tilde that BEGINS the word (`~`, `~/x`, `~user/x`). A tilde inside
 *  the word is literal in bash and PowerShell alike (Windows 8.3 names such as
 *  `C:\Users\RUNNER~1\...`), so it stays verifiable. */
const SHELL_EXPANDS_OPERAND = /^~|[$`]/;

/** The directory of the LAST `cd <dir>` / `pushd <dir>` in a command prefix, or null.
 *  Quote-aware (reuses tokenizeArgs). A `cd` whose target the text does not name
 *  (`cd`, `cd -`, `cd --`, `cd "$X"`) yields null; leadingCd() says why, and the
 *  commit check asks instead of falling back to cwd. */
export function leadingCdDir(before: string): string | null {
  return leadingCd(before).dir;
}

/** Find the first here-document operator. Scan the whole prefix because comments
 *  and arithmetic can span separators that splitShellSegments returns. */
function firstHereDocOffset(text: string): number {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && quote !== "'") { i++; continue; }
    if (quote) {
      if (ch === quote || (quote === "$'" && ch === "'")) quote = "";
    } else if (text.startsWith("$'", i)) {
      quote = "$'";
      i++;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (text.startsWith("$((", i)) {
      // Skip shifts only after proving the whole expansion is plain arithmetic.
      // A lone closing ')' can end a subshell inside a command substitution.
      let nested = 0;
      for (let end = i + 3; end < text.length; end++) {
        const token = text[end];
        if (text.startsWith("$(", end) || /[`;&|\r\n'"\\]/.test(token)) break;
        if (token === "(") nested++;
        if (token !== ")") continue;
        if (nested === 0) {
          if (text[end + 1] === ")") i = end + 1;
          break;
        }
        nested--;
      }
    } else if (ch === "#" && (i === 0 || (/[\s;&|()<>]/.test(text[i - 1]) && !isEscapedAt(text, i - 1)))) {
      while (i + 1 < text.length && !/[\r\n]/.test(text[i + 1])) i++;
    } else if (ch === "<" && text[i - 1] !== "<" && /^<<(?!<)-?[^\S\r\n]*[^\s;|&()<>]/.test(text.slice(i))) {
      // Inspect the delimiter in the original text: it can itself start with a quote.
      return i;
    }
  }
  return Infinity;
}

/** A shell directory frame: the cwd this shell will use, why it cannot be named,
 *  and the `pushd` stack under it. A subshell gets its own frame so a `cd` inside
 *  `( ... )` dies with the subshell (#670). */
type DirFrame = { dir: string | null; unverifiable: string | null; stack: { dir: string | null; unverifiable: string | null }[] };

function cloneDirFrame(frame: DirFrame): DirFrame {
  return { dir: frame.dir, unverifiable: frame.unverifiable, stack: frame.stack.map((entry) => ({ dir: entry.dir, unverifiable: entry.unverifiable })) };
}

/** Index just after the `)` that closes the `(` at `openIndex`, respecting quotes
 *  and nested groups. Unclosed: the end of the text. */
function endOfParenGroup(text: string, openIndex: number): number {
  let depth = 0;
  let quote = "";
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") { if (ch === "'") quote = ""; continue; }
    if (quote === '"') { if (ch === '"' && !isEscapedAt(text, i)) quote = ""; continue; }
    if (quote === "$'") { if (ch === "'" && !isEscapedAt(text, i)) quote = ""; continue; }
    if (text.startsWith("$'", i)) { quote = "$'"; i++; continue; }
    if (ch === "'") { quote = "'"; continue; }
    if (ch === '"') { quote = '"'; continue; }
    if (ch === "\\") { i++; continue; }
    if (ch === "`") {
      i++;
      while (i < text.length && text[i] !== "`") { if (text[i] === "\\") i++; i++; }
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") { depth--; if (depth === 0) return i + 1; }
  }
  return text.length;
}

/** Grouping parentheses become their own tokens. Parentheses inside quotes, `$()`,
 *  `$(())` and backticks are not grouping: a `cd` there does not move this shell,
 *  so the whole substitution is one placeholder word the operand check rejects. */
function maskNonGrouping(segment: string): string {
  let out = "";
  let i = 0;
  while (i < segment.length) {
    const ch = segment[i];
    if (ch === "\\") { out += segment.slice(i, Math.min(segment.length, i + 2)); i += 2; continue; }
    if (ch === "'") {
      const start = i;
      i++;
      while (i < segment.length && segment[i] !== "'") i++;
      if (i < segment.length) i++;
      out += segment.slice(start, i);
      continue;
    }
    if (ch === '"') {
      const start = i;
      i++;
      while (i < segment.length && !(segment[i] === '"' && !isEscapedAt(segment, i))) i++;
      if (i < segment.length) i++;
      out += segment.slice(start, i);
      continue;
    }
    if (segment.startsWith("$'", i)) {
      const start = i;
      i += 2;
      while (i < segment.length && !(segment[i] === "'" && !isEscapedAt(segment, i))) i++;
      if (i < segment.length) i++;
      out += segment.slice(start, i);
      continue;
    }
    if (segment.startsWith("$(", i)) {
      i = endOfParenGroup(segment, i + 1);
      out += " $__subst__ ";
      continue;
    }
    if (ch === "`") {
      i++;
      while (i < segment.length && segment[i] !== "`") { if (segment[i] === "\\") i++; i++; }
      if (i < segment.length) i++;
      out += " $__subst__ ";
      continue;
    }
    if (ch === "#" && (i === 0 || /[\s;&|()]/.test(segment[i - 1]))) break;
    if (ch === "(" || ch === ")") { out += ` ${ch} `; i++; continue; }
    out += ch;
    i++;
  }
  return out;
}

function popDirFrame(frames: DirFrame[]): void {
  if (frames.length === 1) {
    frames[0].dir = null;
    frames[0].unverifiable = frames[0].unverifiable || "a ')' closes a subshell the guardrail did not see open";
    return;
  }
  frames.pop();
}

/** Apply one `cd` / `pushd` / `popd` to the current frame. `pushd` saves the
 *  frame first, so a later `popd` returns to it even when the pushd target
 *  itself cannot be named. A `popd` on an empty stack cannot be named (#670). */
function applyDirVerb(frame: DirFrame, word: "cd" | "pushd" | "popd", operand: string | undefined, hereDoc: boolean): void {
  if (hereDoc) {
    frame.dir = null;
    frame.unverifiable = `${word} follows a here-document, whose lines the guardrail cannot tell from commands`;
    return;
  }
  if (word === "popd") {
    if (operand !== undefined) {
      frame.dir = null;
      frame.unverifiable = `popd ${operand} resolves a directory the guardrail cannot read`;
      return;
    }
    // Pop even after an unverifiable `pushd`: `pushd "$X" && popd` returns to the
    // directory saved before that pushd when the chain actually runs.
    const prev = frame.stack.pop();
    if (!prev) {
      frame.dir = null;
      frame.unverifiable = frame.unverifiable || "popd on an empty directory stack resolves a directory the guardrail cannot read";
      return;
    }
    frame.dir = prev.dir;
    frame.unverifiable = prev.unverifiable;
    return;
  }
  if (word === "pushd") frame.stack.push({ dir: frame.dir, unverifiable: frame.unverifiable });
  // `pushd +N` / `pushd -N` rotates the directory stack instead of naming a directory.
  if (operand === undefined || operand === "-" || operand === "--" || operand.startsWith("-") || (word === "pushd" && operand.startsWith("+"))) {
    frame.dir = null;
    frame.unverifiable = `${word} ${operand === undefined ? "with no directory" : operand} resolves a directory the guardrail cannot read`;
    return;
  }
  if (SHELL_EXPANDS_OPERAND.test(operand)) {
    frame.dir = null;
    frame.unverifiable = `${word} names a directory the shell expands`;
    return;
  }
  if (isAbsoluteOrWinAbsolute(operand)) {
    frame.dir = operand;
    frame.unverifiable = null;
    return;
  }
  if (frame.unverifiable) return;
  // Keep a relative chain relative until gitRepoDir supplies the caller's cwd.
  frame.dir = frame.dir === null ? operand : isAbsoluteOrWinAbsolute(frame.dir) ? resolveDir(operand, frame.dir) : join(frame.dir, operand);
}

/** The directory a command at the end of `before` runs in: the last `cd` /
 *  `pushd` that is still in effect, or why it cannot be named (#2, #670).
 *  `popd` returns to the matching `pushd`. A `cd` inside a `( ... )` group that
 *  closes before the command has no effect. A `cd` in a background segment
 *  (`cd dir &`) or in a pipeline stage does not move the shell the next command
 *  uses. A bare `cd`, `cd -`, `cd --`, a value the shell expands, a `popd` on an
 *  empty stack, or a `)` the guardrail did not see open is unverifiable: the
 *  commit check asks instead of guessing a repository. */
export function leadingCd(before: string): { dir: string | null; unverifiable: string | null } {
  const frames: DirFrame[] = [{ dir: null, unverifiable: null, stack: [] }];
  const hereDoc = firstHereDocOffset(before);
  let prevSep = "";
  // One command per line too (`echo hi\ncd /other\ngit commit`): the same
  // quote-aware splitter that finds the git segment, so a separator or a line
  // break inside quotes is text.
  for (const { segment, start, separator } of splitShellSegments(before)) {
    // `|` runs each stage in its own subshell, starting from the directory at
    // the beginning of the pipeline. A lone `&` backgrounds the segment: its
    // `cd` does not survive into the next command. `&&`, `||`, `;` and newlines do.
    const isolated = separator === "&" || separator === "|" || prevSep === "|";
    const toks = tokenizeArgs(maskNonGrouping(segment));
    const here = hereDoc < start + segment.length;
    let i = 0;
    while (i < toks.length) {
      const tok = toks[i];
      if (tok === "(") { frames.push(cloneDirFrame(frames[frames.length - 1])); i++; continue; }
      if (tok === ")") { popDirFrame(frames); i++; continue; }
      if (tok === "{") { i++; continue; }
      let word = tok;
      while (word.startsWith("(") || word.startsWith("{")) {
        if (word.startsWith("(")) frames.push(cloneDirFrame(frames[frames.length - 1]));
        word = word.slice(1);
      }
      const trailingOnWord = (word.match(/\)+$/) || [""])[0].length;
      word = word.replace(/\)+$/, "");
      i++;
      if ((word === "cd" || word === "pushd" || word === "popd") && !isolated) {
        let operand: string | undefined;
        if (i < toks.length && toks[i] !== ")" && toks[i] !== "}" && toks[i] !== "(") { operand = toks[i]; i++; }
        applyDirVerb(frames[frames.length - 1], word, operand, here);
      }
      for (let n = 0; n < trailingOnWord; n++) popDirFrame(frames);
      while (i < toks.length) {
        if (toks[i] === ")") popDirFrame(frames);
        i++;
      }
      break;
    }
    prevSep = separator;
  }
  const top = frames[frames.length - 1];
  return { dir: top.unverifiable ? null : top.dir, unverifiable: top.unverifiable };
}

function isAbsoluteOrWinAbsolute(dir: string): boolean {
  return isAbsolute(dir) || /^[A-Za-z]:[\\/]/.test(dir);
}

function resolveDir(dir: string, cwd: string): string {
  return isAbsoluteOrWinAbsolute(dir) ? dir : resolve(cwd, dir);
}

/** The effective git repo dir for a `git commit` command, resolved to an absolute path:
 *  git's own `-C <dir>` global option if present; else a leading `cd`/`pushd` target
 *  from an earlier shell segment (`cd /other && git commit …` — the chained-cd bypass);
 *  else the caller's cwd. Uses the quote-aware parser so sibling commands and quoted
 *  paths are handled correctly. */
export function gitRepoDir(cmd: string, cwd: string, parsed: ParsedGitCommand | null = parseGitCommand(cmd)): string {
  if (!parsed) return cwd;
  const cd = leadingCdDir(cmd.slice(0, parsed.segmentStart));
  const base = cd ? resolveDir(cd, cwd) : cwd;
  return parsed.cwdOverride ? resolveDir(parsed.cwdOverride, base) : base;
}

/** True when a `cd`/`pushd` precedes the `git commit` segment (`cd /other && git commit`
 *  …`) — the chained-cd shape whose target repo the staged-file check may not be able to
 *  reach. Used to prompt instead of silently allowing when the check can't determine. */
export function commitHasLeadingCd(cmd: string, parsed: ParsedGitCommand | null = parseGitCommand(cmd)): boolean {
  if (!parsed) return false;
  const cd = leadingCd(cmd.slice(0, parsed.segmentStart));
  return cd.dir !== null || cd.unverifiable !== null;
}

/** The command with the bodies of here-documents fed to cat, tee or git blanked:
 *  they are text (a file's content, a commit message), and the file they land
 *  in is named on the operator line, which stays. A body fed to anything else
 *  (python, sh, node …), or on a line with a pipe, stays as it is. */
export function blankDataHereDocs(cmd: string): string {
  const lines = cmd.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const flat = unquotedText(line);
    const m = /<<(-?)[^\S\n]*(['"]?)([A-Za-z0-9_.-]+)\2/.exec(line);
    if (!m || flat.slice(m.index, m.index + 2) !== "<<" || line[m.index + 2] === "<" || flat.includes("|")) continue;
    const word = resolveCommandWord(line);
    if (!word || !["cat", "tee", "git"].includes(word.name)) continue;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const body = lines[j].replace(/\r$/, "");
      if ((m[1] === "-" ? body.replace(/^\t+/, "") : body) === m[3]) break;
      lines[j] = "";
    }
    i = j;
  }
  return lines.join("\n");
}

/** Environment variables that make git, or a program git starts, run a command
 *  the caller chooses (a diff tool, ssh, an editor, a pager, a password prompt,
 *  a proxy, git's own helpers) or read configuration (core.hooksPath, aliases)
 *  this check never sees (#675). They do the same job as `-c`. */
const GIT_EXEC_VARIABLE = /(?<![A-Za-z0-9_])(GIT_EXTERNAL_DIFF|GIT_SSH_COMMAND|GIT_SSH|GIT_SEQUENCE_EDITOR|GIT_EDITOR|GIT_PAGER|PAGER|EDITOR|VISUAL|GIT_ASKPASS|SSH_ASKPASS|GIT_PROXY_COMMAND|GIT_EXEC_PATH|GIT_CONFIG_(?:COUNT|PARAMETERS|GLOBAL|SYSTEM|KEY_\d+|VALUE_\d+)|GIT_CONFIG)(?![A-Za-z0-9_])/g;
/** An editor or pager value that runs nothing of the caller's choosing. */
const EDITOR_RUNS_NOTHING = new Set(["", "cat", "true", ":"]);
const EDITOR_OR_PAGER = new Set(["GIT_SEQUENCE_EDITOR", "GIT_EDITOR", "GIT_PAGER", "PAGER", "EDITOR", "VISUAL"]);

/** The first variable of GIT_EXEC_VARIABLE a command names, or null. Any mention
 *  counts (`FOO=x git …`, `export`, `read NAME`, `declare`), in the text as
 *  written and with quotes and backslashes removed (`GIT_ED''ITOR`), outside the
 *  text of a here-document fed to cat, tee or git and the quoted arguments of a
 *  git command. An editor or pager set to cat, true, `:` or nothing is not counted. */
export function gitExecVariable(cmd: string): string | null {
  let text = blankDataHereDocs(cmd);
  // A git command's own arguments set no variable: their quoted text (a commit
  // message) is not read. Assignments before the git word stay.
  for (const g of parseGitCommands(text)) {
    if (text.slice(g.segmentStart, g.segmentStart + g.segment.length) !== g.segment) continue;
    text = text.slice(0, g.segmentStart) + unquotedText(g.segment) + text.slice(g.segmentStart + g.segment.length);
  }
  for (const view of new Set([text, text.replace(/["'\\]/g, "")])) {
    for (const m of view.matchAll(GIT_EXEC_VARIABLE)) {
      const name = m[1];
      if (EDITOR_OR_PAGER.has(name)) {
        const value = /^=((?:[^\s;&|()<>"'\\]|\\.|"[^"]*"|'[^']*')*)(?=$|[\s;&|()<>])/.exec(view.slice((m.index ?? 0) + name.length));
        if (value && EDITOR_RUNS_NOTHING.has(value[1].replace(/["'\\]/g, ""))) continue;
      }
      return name;
    }
  }
  return null;
}

/** Why the repository a Git invocation targets cannot be resolved from the
 *  command text, or null when it can (#2): git's own `--git-dir`/`--work-tree`
 *  or an expanded `-C`, a `GIT_DIR`/`GIT_WORK_TREE`-style variable anywhere in
 *  the command, or a leading `cd` whose target the text does not name. */
export function commitTargetUnverifiable(cmd: string, parsed: ParsedGitCommand): string | null {
  if (parsed.unverifiable) return parsed.unverifiable;
  if (/\bGIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)=/.test(cmd)) return "a GIT_DIR / GIT_WORK_TREE-style variable points git elsewhere";
  const exec = gitExecVariable(cmd);
  if (exec) return `${exec} runs a program the guardrail cannot see, and it can change what this commit includes`;
  // An earlier git command that may change the index (not a pure read, #669)
  // and whose repository the text does not name (#676:
  // `git -C /tmp --git-dir=<repo>/.git --work-tree=<repo> add src/x && git commit`)
  // may change this commit's index.
  const earlier = parseGitCommands(cmd).find((g) => g.segmentStart < parsed.segmentStart && g.unverifiable && gitIndexEffect(g) !== "none");
  if (earlier) return `an earlier git command: ${earlier.unverifiable}`;
  // An absolute -C wins over any cd; a relative one resolves against the cd target.
  if (parsed.cwdOverride && isAbsoluteOrWinAbsolute(parsed.cwdOverride)) return null;
  return leadingCd(cmd.slice(0, parsed.segmentStart)).unverifiable;
}

/** Will this `git commit` auto-stage tracked changes (-a / --all / a short-flag
 *  cluster containing 'a', e.g. -am / -av)? Uses the parsed command so flags in a sibling
 *  segment (like `grep -a`) are never misread. */
export function commitStagesAll(cmd: string, parsed: ParsedGitCommand | null = parseGitCommand(cmd)): boolean {
  if (!parsed || parsed.subcommand !== "commit") return false;
  if (parsed.args.includes("--all")) return true;
  return parsed.args.some((a) => /^-[A-Za-z]*a[A-Za-z]*$/.test(a));
}

/** What a `git commit` would commit that is NOT docs/logs/site (`offending`),
 *  or why that cannot be determined (`unverifiable`: the target repository is
 *  not named by the text, or git could not read it), in which case the runtime
 *  asks instead of guessing (#2). Covers staged files AND, when the command
 *  auto-stages (-a/-am), the tracked modifications `-a` will stage at commit
 *  time. Paths are repository-relative (`--full-name`) and the policy is keyed on
 *  the repository's top level, so `cd src && git add .` is judged against the
 *  same root as the staged diff (#6). */
export type CommitCheck = { offending: string[]; unverifiable: string | null; nothing: boolean; asking?: string[]; indexMayChange?: boolean };

/** Git verbs that create a commit on the current branch (or, with `--no-commit`
 *  / `--squash`, stage its content), so the source-commit gate reads them all.
 *  `pull` is here because a merge pull creates a commit the way `git merge`
 *  does. `--rebase` and `--ff-only` are filtered out in `pullSkipsCommitGate`:
 *  they do not create that merge commit (#669). */
export const COMMIT_LIKE_SUBCOMMANDS = new Set(["commit", "am", "cherry-pick", "merge", "revert", "commit-tree", "pull"]);

/** Git honours the LAST `--ff` / `--no-ff` / `--ff-only` and the LAST
 *  `--rebase` / `--no-rebase` / `-r`. `--rebase=false` is a merge. A short
 *  prefix of `rebase` counts (`--reb`); `--re` is also `--recurse-submodules`
 *  and does not. `--no-r` is ambiguous and does not. */
function pullModes(git: ParsedGitCommand): { rebase: "yes" | "no" | null; ff: "ff" | "no-ff" | "ff-only" | null } {
  let rebase: "yes" | "no" | null = null;
  let ff: "ff" | "no-ff" | "ff-only" | null = null;
  for (const arg of git.args) {
    if (arg === "--") break;
    // Letter clusters only. `-r=false` is not a rebase value (git rejects it).
    if (/^-[A-Za-z]*r[A-Za-z]*$/.test(arg)) { rebase = "yes"; continue; }
    const name = gitLongName(arg);
    if (!name) continue;
    if (name === "no-rebase" || (name.startsWith("no-reb") && "no-rebase".startsWith(name))) { rebase = "no"; continue; }
    if (!name.startsWith("no-") && name.length >= 3 && "rebase".startsWith(name) && !"recurse-submodules".startsWith(name)) {
      const eq = arg.indexOf("=");
      if (eq < 0) { rebase = "yes"; continue; }
      const value = arg.slice(eq + 1).toLowerCase();
      rebase = value === "false" || value === "no" || value === "0" ? "no" : "yes";
      continue;
    }
    if (name === "no-ff") { ff = "no-ff"; continue; }
    if (name.startsWith("ff-") && "ff-only".startsWith(name)) { ff = "ff-only"; continue; }
    if (name === "ff") ff = "ff";
  }
  return { rebase, ff };
}

/** `--rebase` and `--ff-only` pulls are not merge commits when that is the LAST
 *  flag of its family. The source-commit gate does not read them (#669). A
 *  later `--no-ff` or `--no-rebase` is a merge. A bare `git pull` can still
 *  merge. `-c` / `--config-env` can set `pull.rebase` or `pull.ff`, and
 *  `--upload-pack` runs a program, so those pulls stay gated. */
export function pullSkipsCommitGate(git: ParsedGitCommand): boolean {
  if (git.subcommand !== "pull") return false;
  if (git.configInjected || git.execPath || gitArgsRunCommand(git)) return false;
  const mode = pullModes(git);
  if (mode.rebase === "yes") return true;
  return mode.ff === "ff-only";
}

/** A `git commit` and the other commit-creating verbs, plus an unknown
 *  subcommand (it may be an alias defined earlier in the same command, which
 *  the alias lookup cannot see yet). Rebase and fast-forward-only pulls are
 *  not commits. */
function commitCommandIsGated(git: ParsedGitCommand): boolean {
  const sub = git.subcommand || "";
  if (!sub || pullSkipsCommitGate(git)) return false;
  if (COMMIT_LIKE_SUBCOMMANDS.has(sub)) return true;
  return !KNOWN_GIT_SUBCOMMANDS.has(sub);
}

export type CommitLikePlan = { kind: "none" } | { kind: "unverifiable"; why: string } | { kind: "refs"; refs: string[] };

/** What a commit-creating verb other than `git commit` brings in: the commits
 *  (refs) it applies, when the text names them and git can diff them; otherwise
 *  why it cannot be listed (the runtime then asks). `git am` reads a mailbox and
 *  `git commit-tree` an arbitrary tree, so neither is listable; `--continue` /
 *  `--skip` commit whatever an interrupted operation left in the index; a
 *  mainline (`-m`) pick takes one side of a merge commit. `--abort` / `--quit`
 *  create no commit. */
export function commitLikePlan(git: ParsedGitCommand): CommitLikePlan {
  const sub = git.subcommand || "";
  // The remote commits are not in the repository when this check runs (pull
  // fetches them as it goes), so their paths cannot be listed. Ask. `--rebase`
  // and `--ff-only` create no merge commit and are not gated.
  if (sub === "pull") {
    if (pullSkipsCommitGate(git)) return { kind: "none" };
    return { kind: "unverifiable", why: "git pull brings in commits that are not fetched yet, so the guardrail cannot list their paths" };
  }
  if (sub && !KNOWN_GIT_SUBCOMMANDS.has(sub)) {
    return { kind: "unverifiable", why: `git ${sub} may be an alias for a commit, so the guardrail cannot list what it would include` };
  }
  if (sub === "am" || sub === "commit-tree") return { kind: "unverifiable", why: `git ${sub} brings in paths the guardrail cannot list` };
  const merge = sub === "merge";
  const valueShort = merge ? ["m", "F", "s", "X"] : ["m", "X"];
  const valueLong = merge ? ["--message", "--file", "--strategy", "--strategy-option", "--into-name"] : ["--mainline", "--strategy", "--strategy-option"];
  const refs: string[] = [];
  const args = git.args;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("-")) {
      if (a === "--abort" || a === "--quit") return { kind: "none" };
      if (a === "--continue" || a === "--skip") return { kind: "unverifiable", why: `git ${sub} ${a} commits what the interrupted operation left in the index` };
      if (!merge && (a === "--mainline" || a.startsWith("--mainline=") || /^-m/.test(a))) return { kind: "unverifiable", why: `git ${sub} -m picks one side of a merge commit` };
      if (valueLong.includes(a) || (/^-[A-Za-z]+$/.test(a) && valueShort.includes(a[a.length - 1]))) { i++; continue; }
      continue;
    }
    refs.push(a);
  }
  refs.push(...git.pathspecs);
  if (!refs.length) return { kind: "unverifiable", why: `git ${sub} names no commit the guardrail can inspect` };
  if (refs.some((r) => SHELL_EXPANDS_OPERAND.test(r))) return { kind: "unverifiable", why: `git ${sub} names a commit the shell expands` };
  return { kind: "refs", refs };
}

/** `file`, as a command running in `dir` names it, relative to the repository
 *  root `top`, with forward slashes (git's own listing form). Links in `dir` are
 *  resolved first, as git's root is a real path; outside the root it stays absolute. */
export function repoRelativePath(top: string, dir: string, file: string): string {
  let base = resolve(dir);
  try { base = realpathSync.native(base); } catch { /* a missing folder: as written */ }
  let root = resolve(top);
  try { root = realpathSync.native(root); } catch { /* as written */ }
  const abs = resolve(base, file);
  const rel = relative(root, abs);
  const out = !rel || rel.startsWith("..") || isAbsolute(rel) ? abs : rel;
  return out.replace(/\\/g, "/");
}

/** Does a word of `before` name `dir` or a folder above it (not a drive or
 *  file-system root), read from the session's folder? */
function namesFolderOrAbove(before: string, dir: string, cwd: string): boolean {
  const win = process.platform === "win32";
  const key = (p: string) => { const k = resolve(p).replace(/\\/g, "/").replace(/\/+$/, ""); return win ? k.toLowerCase() : k; };
  const target = key(dir);
  for (const { segment } of splitShellSegments(before)) {
    for (const { word } of shellWords(segment)) {
      const w = word.replace(/^\d*[<>&|]+/, "").replace(/^[^=]*=/, "");
      if (!w || w.startsWith("-") || /[$`]/.test(w)) continue;
      let full: string;
      try { full = key(resolveDir(w, cwd)); } catch { continue; }
      if (full === key(parse(full).root)) continue;
      if (target === full || target.startsWith(`${full}/`)) return true;
    }
  }
  return false;
}

async function offendingCommitPaths(pi: ExtensionAPI, cwd: string, cmd: string, parsed: ParsedGitCommand, governance: SessionGovernance): Promise<CommitCheck> {
  const unverifiable = commitTargetUnverifiable(cmd, parsed);
  if (unverifiable) return { offending: [], unverifiable, nothing: true };
  const repoDir = gitRepoDir(cmd, cwd, parsed);
  const diff = async (extra: string[]): Promise<string[] | null> => {
    let res: { stdout: string; code: number };
    try {
      // core.quotePath=false: otherwise git quotes a non-ASCII path
      // (".../caf\303\251.md") and the rules and docs checks miss it. -c wins
      // over the machine's git config, so the check does not depend on it.
      // ASCII paths are unchanged.
      res = await pi.exec("git", ["-C", repoDir, "-c", "core.quotePath=false", ...extra], { cwd });
    } catch {
      return null; // not a repo / git missing → cannot determine
    }
    if (!res || res.code !== 0) return null;
    return String(res.stdout || "").split("\n").map((s) => s.trim()).filter(Boolean);
  };
  // A commit-creating verb other than `git commit` (merge, cherry-pick, revert,
  // am, commit-tree) carries paths from other commits: list them from the named
  // refs when git can, otherwise report why so the runtime asks. Staged paths
  // and a preceding `git add` still count (a merge commits them too).
  let refPlan: CommitLikePlan | null = null;
  if (parsed.subcommand !== "commit") {
    refPlan = commitLikePlan(parsed);
    if (refPlan.kind === "none") return { offending: [], unverifiable: null, nothing: true };
    // A merge pull still has an index to read (staged source is a hard block).
    // The incoming commits themselves stay unverifiable and ask once that index
    // shows nothing outside the allow list (#669). Other unlistable verbs ask
    // immediately, as they did before.
    // Unknown verbs fall through so a preceding `git add <source>` still
    // hard-blocks. A known unlistable verb (am, commit-tree) asks immediately.
    if (refPlan.kind === "unverifiable" && parsed.subcommand !== "pull" && KNOWN_GIT_SUBCOMMANDS.has(parsed.subcommand || "")) return { offending: [], unverifiable: refPlan.why, nothing: true };
  }
  const staged = await diff(["diff", "--cached", "--name-only"]);
  if (staged === null) return { offending: [], unverifiable: "git could not read the repository this commit targets", nothing: true };
  const files = [...staged];
  if (refPlan && refPlan.kind === "refs") {
    for (const ref of refPlan.refs) {
      // merge: everything since the merge base; a pick/revert: that commit's own
      // change (a range as git reads it). --no-renames lists both sides of a rename.
      const range = parsed.subcommand === "merge" ? [`HEAD...${ref}`] : ref.includes("..") ? [ref] : [`${ref}^`, ref];
      const listed = await diff(["diff", "--name-only", "--no-renames", ...range]);
      if (listed === null) return { offending: [], unverifiable: `git could not list what git ${parsed.subcommand} ${ref} would bring in`, nothing: true };
      for (const f of listed) if (!files.includes(f)) files.push(f);
    }
  }
  if (commitStagesAll(cmd, parsed)) {
    const modified = await diff(["diff", "--name-only"]); // -a will stage these
    if (modified) for (const f of modified) if (!files.includes(f)) files.push(f);
  }
  // `git commit <pathspec>` commits the WORKING-TREE content of the named paths,
  // ignoring the index — so a --cached-only check misses them entirely (the classic
  // pathspec bypass). Diff those paths vs HEAD to learn what the commit will include.
  const pathspecs = explicitCommitPathspecs(cmd, parsed);
  if (pathspecs.length) {
    const named =
      (await diff(["diff", "--name-only", "HEAD", "--", ...pathspecs])) ??
      (await diff(["diff", "--name-only", "--", ...pathspecs]));
    if (named) for (const f of named) if (!files.includes(f)) files.push(f);
  }
  // An earlier `git add` in the SAME command changes the index before the commit
  // runs, so the cached diff above is not the index the commit will see. Fold in
  // what that staging will add; when it cannot be established, name the whole
  // tree so the commit is refused rather than guessed (#282).
  // #676: a staging segment that runs in another folder (`git -C src add x`, a
  // link to the repository) is this commit's when git names the same top level.
  const topOf = async (dir: string): Promise<string | null> => {
    let res: { stdout: string; code: number };
    try { res = await pi.exec("git", ["-C", dir, "rev-parse", "--show-toplevel"], { cwd }); } catch { return null; }
    if (!res || res.code !== 0) return null;
    return canonicalRepoPath(String(res.stdout || "").split("\n")[0].trim() || dir);
  };
  const sameRepoElsewhere = new Map<number, string>();
  let commitTop: string | null | undefined;
  for (const seg of stagingSegmentsBefore(cmd, parsed)) {
    const dir = gitRepoDir(cmd, cwd, seg);
    if (dir === repoDir) continue;
    if (commitTop === undefined) commitTop = await topOf(repoDir);
    if (commitTop === null) return { offending: [], unverifiable: "git could not name the repository this commit targets", nothing: true };
    // A folder git cannot read yet (one the command makes first) is this
    // repository's when it sits inside the commit's top level. Outside it, an
    // earlier part of the command that names it or a folder above it may make it
    // a link to this repository (`ln -s <repo> /tmp/l && git -C /tmp/l add
    // src/x`), so the commit asks.
    const real = nearestRealPath(dir);
    const segTop = await topOf(dir);
    const inside = (() => { const rel = relative(commitTop, canonicalRepoPath(real)); return !rel.startsWith("..") && !isAbsolute(rel); })();
    if (segTop === null && !inside && namesFolderOrAbove(cmd.slice(0, seg.segmentStart), dir, cwd)) return { offending: [], unverifiable: `git cannot read ${dir} yet, and an earlier part of the command may make it`, nothing: true };
    if (segTop === null ? !inside : segTop !== commitTop) continue;
    // Both folders as git resolves them, so a link to the repository adds no
    // prefix, in their real letter case (a pathspec is case-sensitive on Windows too).
    sameRepoElsewhere.set(seg.segmentStart, relative(nearestRealPath(repoDir), real).replace(/\\/g, "/"));
  }
  const staging = precedingStagingPlan(cmd, cwd, parsed, sameRepoElsewhere);
  if (staging) {
    const add = (list: string[] | null, fallback: string) => {
      if (list === null) { files.push(fallback); return; }
      for (const f of list) if (!files.includes(f)) files.push(f);
    };
    if (staging.everything || staging.tracked) {
      add(await diff(["diff", "--name-only", "HEAD"]), "<every tracked change>");
      if (staging.everything) add(await diff(["ls-files", "--others", "--exclude-standard", "--full-name"]), "<every untracked file>");
    }
    if (staging.pathspecs.length) {
      add(await diff(["diff", "--name-only", "HEAD", "--", ...staging.pathspecs]), staging.pathspecs.join(" "));
      add(await diff(["ls-files", "--others", "--exclude-standard", "--full-name", "--", ...staging.pathspecs]), staging.pathspecs.join(" "));
    }
    for (const f of staging.literal) if (!files.includes(f)) files.push(f);
  }
  // An opaque earlier verb, or a merge pull, can put paths into the commit that
  // the listings above do not show. Source those listings DO show is still a hard
  // block (returned below). A verb that can stage (`mayStage`) blocks when the
  // work tree already shows source, but the reason does not name that file:
  // the commit might not include it. When the listing shows no source the
  // commit asks.
  let worktree: string[] | null = null;
  if (staging?.mayStage) {
    const tracked = await diff(["diff", "--name-only", "HEAD"]);
    const untracked = await diff(["ls-files", "--others", "--exclude-standard", "--full-name"]);
    worktree = tracked === null || untracked === null ? null : [...tracked, ...untracked];
  }
  const injectedWhy = parsed.execPath
    ? "--exec-path can run a different git program, so the guardrail cannot list what the commit would include"
    : parsed.configInjected
      ? "a -c or --config-env on this command can change hooks or aliases, so the guardrail cannot list what the commit would include"
      : null;
  const unlistable = staging?.opaque
    ? "an earlier git command changes the index in a way the guardrail cannot list"
    : refPlan?.kind === "unverifiable" ? refPlan.why : injectedWhy;
  if (!files.length && !staging?.mayStage) return { offending: [], unverifiable: unlistable, nothing: true };
  // Key the policy on the repository root git reports, not the folder the
  // command happens to run in (#6). A git that cannot name it cannot be trusted.
  const top = await diff(["rev-parse", "--show-toplevel"]);
  if (top === null) return { offending: [], unverifiable: "git could not name the repository this commit targets", nothing: true };
  const policyDir = top[0] ? resolve(top[0]) : repoDir;
  // CW1: an rm / mv / add -f path is named as the command wrote it, relative to
  // the folder git runs in (`cd .coop/rules && git rm AGENTS.md`). Its
  // repository-relative form is added only when that is a .coop/rules/ path, so
  // every other commit is judged exactly as before.
  if (staging) for (const f of staging.literal) {
    const rel = repoRelativePath(policyDir, repoDir, f);
    if (isClientRulesPath(rel) && !files.includes(rel)) files.push(rel);
  }
  const { allowed, denied } = commitPolicy(policyDir, governance);
  // Client instructions ask instead of passing (CW1); one a deny glob names stays blocked.
  const asking = files.filter((f) => isClientRulesPath(f) && !denied.some((g) => matchGlob(f, g)));
  const offending = files.filter((f) => !asking.includes(f) && !isAllowedCommitPath(f, allowed, denied));
  // A mayStage verb plus source already in the work tree: block, and do not
  // name that file. The listings above are what the commit is known to include.
  const indexMayChange = staging?.mayStage ? worktree === null || worktree.some((f) => !isAllowedCommitPath(f, allowed, denied)) : false;
  if (offending.length) return { offending, unverifiable: null, nothing: false, asking };
  if (indexMayChange) return { offending: [], unverifiable: null, nothing: false, asking, indexMayChange: true };
  // Known source blocks with no prompt. Otherwise an opaque index, a config
  // injection, or a merge pull still asks, even when the only paths we could
  // list are allowed.
  return { offending, unverifiable: unlistable, nothing: files.length === 0, asking };
}

// Fabric's MCP has no server-enforced read-only flag, and this hook can't see
// whether a given MCP call mutates (Power BI Modeling calls are classified by
// their operation instead; see below). As a best-effort layer we CONFIRM tool calls whose names look like a mutating
// Fabric/Power BI/MCP action (a refresh counts: it reprocesses a dataset or model on
// the client tenant). Approval-required mutations fail closed headlessly;
// this complements Pi approval and server-side read-only flags.
const MCP_TOOLISH =
  /(^|[_\-.:/])(mcp|fabric|powerbi|pbi|pbip|adx|kusto|eventhouse|onelake|lakehouse|warehouse|workspace|dataset|semanticmodel|report|pipeline|notebook|dataflow|capacity)([_\-.:/]|$)/i;
// A bare run/execute stays out: SQL run/execute tools are row reads that the
// live-read rules below govern. Running a pipeline, job, notebook, dataflow or
// Spark job changes the client tenant, so that pair counts as a write (#154).
const MCP_WRITE_VERB =
  /(^|[_\-.:/])(create|update|delete|remove|deploy|publish|drop|write|patch|overwrite|rename|truncate|grant|revoke|provision|refresh|upload|modify|reset|upsert|insert|merge|move|import|restore|cancel|assign|(?:run|trigger|start|execute|queue)[_\-.:/]?(?:pipeline|job|notebook|dataflow|spark|build))([_\-.:/A-Z]|$)/i;
// Short write words the Azure DevOps server uses (`wit_add_work_item_comment`,
// `repo_resolve_comment`, `core_set_project`, `build_run_build`) that must match a
// WHOLE word only (#8): `get-settings`, `address` and `linked` are not writes.
const MCP_WRITE_WORDS = new Set(["add", "link", "reply", "resolve", "set", "put", "post", "save", "apply", "submit", "queue"]);
function hasMcpWriteWord(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_\-.:/]+/).filter(Boolean);
  if (words.some((w) => MCP_WRITE_WORDS.has(w))) return true;
  return words.some((w, i) => (w === "run" || w === "queue") && words[i + 1] === "build");
}
function looksLikeMcpWrite(name: string): boolean {
  return MCP_WRITE_VERB.test(name) || hasMcpWriteWord(name);
}
const DATA_SERVER = /(^|[_\-.:/])(fabric|powerbi|pbi|sql|database|db|warehouse|lakehouse|onelake|kusto|adx|eventhouse)([_\-.:/]|$)/i;
const ROW_READ_VERB = /(^|[_\-.:/])(query|execute|evaluate|run_sql|runsql|sql_query|dax_query|preview|sample|row|rows|record|records|data|export|download)([_\-.:/]|$)/i;
const PRODUCTION_WORD = /(^|[^a-z0-9])(prod|production)([^a-z0-9]|$)/i;

// --- Production writes need a human's explicit permit (master plan G1) -----------
// G1 shipped a production WRITE as a hard block. Aaron, 2026-10-07: production
// writes may run when he explicitly permits them, through the human unlock he
// designed for it. So a production write never runs on the model's say-so: it is
// blocked unless a human unlock (`coop unlock-prod <client> --minutes <n>` in the
// person's own terminal, `<profile dir>/prod-unlock.json`) covers this session's
// client, and then each write is a yes/no at the desk (the phone never answers a
// PRODUCTION card). Every attempt is audited, allowed or refused, naming the grant.
// Never a session-wide approval, never headless. The model can neither run
// `coop unlock-prod` nor write the unlock file. Production READS keep the
// explicit-scope-plus-approval rule.
export const PROD_UNLOCK_FILE = "prod-unlock.json";
export type ProdUnlock = { id: string; client: string; expiresAt: number };

/** Parse the unlock file. Anything malformed, expired or over-long is no unlock. */
export function parseProdUnlock(text: string, now = Date.now()): ProdUnlock | null {
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || raw.schema_version !== 1) return null;
    const id = typeof raw.id === "string" && /^[A-Za-z0-9-]{4,40}$/.test(raw.id) ? raw.id : "";
    const client = typeof raw.client === "string" ? raw.client.trim().slice(0, 160) : "";
    const expiresAt = typeof raw.expires_at === "string" ? Date.parse(raw.expires_at) : NaN;
    if (!id || !client || !Number.isFinite(expiresAt) || expiresAt <= now) return null;
    // A grant is at most eight hours from when it was written; a longer one is refused.
    const createdAt = typeof raw.created_at === "string" ? Date.parse(raw.created_at) : NaN;
    if (!Number.isFinite(createdAt) || expiresAt - createdAt > 8 * 60 * 60 * 1000 || createdAt > now + 5 * 60 * 1000) return null;
    return { id, client, expiresAt };
  } catch {
    return null;
  }
}

/** The unlock covers this session when it names the contract's client (case-insensitive)
 *  or when the session has no contract client to compare, and when it still holds. */
export function prodUnlockApplies(unlock: ProdUnlock | null, contractClient: string, now = Date.now()): boolean {
  if (!unlock || unlock.expiresAt <= now) return false;
  const client = (contractClient || "").trim();
  if (!client) return true;
  return unlock.client.toLocaleLowerCase() === client.toLocaleLowerCase();
}

function readProdUnlock(): ProdUnlock | null {
  try {
    const p = join(coopProfileDir(), PROD_UNLOCK_FILE);
    if (!existsSync(p)) return null;
    return parseProdUnlock(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

const prodUnlockMinutesLeft = (unlock: ProdUnlock, now = Date.now()) => Math.max(1, Math.ceil((unlock.expiresAt - now) / 60_000));
const PROD_WRITE_HEADLESS = "coop guardrails: blocked a production write. Production writes are blocked. Work on the dev target.";
const PROD_WRITE_LOCKED = "coop guardrails: blocked a production write. Production writes are blocked. Work on the dev target.";
const PROD_WRITE_DECLINED = "coop guardrails: blocked the production write (not permitted). Coop changes production only when you confirm that write yourself; work on the dev target, or ask again and confirm it when coop asks.";

export type ProductionVerdict = { decision: "allowed" | "declined" | "blocked-headless" | "blocked"; detail: string; reason: string };

/** Ask a person to permit one production write (G1). Desk-only: every message
 *  says PRODUCTION, which the phone companion never answers. Only under a human
 *  unlock that covers this session, and then a yes/no for each write; without
 *  one it is blocked with no prompt. */
export async function askProductionWrite(ctx: any, what: string, unlock: ProdUnlock | null, now = Date.now()): Promise<ProductionVerdict> {
  const shown = what.length > 2000 ? `${what.slice(0, 2000)}…` : what;
  if (unlock) {
    if (!ctx?.hasUI || typeof ctx.ui?.confirm !== "function") return { decision: "blocked-headless", detail: `prod-unlock:${unlock.id}`, reason: PROD_WRITE_HEADLESS };
    const ok = await ctx.ui.confirm(
      "coop guardrails",
      `PRODUCTION write under unlock ${unlock.id} (${prodUnlockMinutesLeft(unlock, now)} min left):\n  ${shown}\nIt changes production now. Run it once?`,
    );
    return ok ? { decision: "allowed", detail: `prod-unlock:${unlock.id}`, reason: "" } : { decision: "declined", detail: `prod-unlock:${unlock.id}`, reason: PROD_WRITE_DECLINED };
  }
  return { decision: "blocked", detail: "no-unlock", reason: PROD_WRITE_LOCKED };
}

/** A shell command that grants or edits the production unlock: never from a session. */
export function touchesProdUnlock(cmd: string): boolean {
  return /\bunlock-prod\b/i.test(cmd) || /prod-unlock\.json/i.test(cmd);
}
const PROD_UNLOCK_SELF_BLOCK = "coop guardrails: blocked. A session never changes production access.";
const SQL_ENDPOINT_TOOL = /(^|[_\-.:/])(executeSQL|execute_query|fabric-sqlendpoint-execute_query|fabric_sqlendpoint_execute_query)([_\-.:/]|$)/i;
const MANAGED_SQL_SERVER = "fabric-sqlendpoint";
const FABRIC_SQL_FALLBACK_TOOL = "fabric_sql_query";
const SQL_IMPACT_TOOL = "sql_impact";
const CATALOG_SNAPSHOT_TOOL = "catalog_snapshot";
const SCHEMA_COMPARE_TOOL = "schema_compare";
const SCHEMA_COMPARE_SIDES = new Set(["dev", "test", "prod"]);
// A named target set's name (lib/sql_targets.py NAME_RE) and `<env>@<set>`, an
// environment of one (`dev@lakehouse`): the plain entry when there is no `@`.
const SCHEMA_COMPARE_SET_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const SCHEMA_COMPARE_LIVE_SIDE = /^(dev|test|prod)(?:@([a-z][a-z0-9_-]{0,31}))?$/;
const SQL_SOURCE_TOOL = "sql_source";
// `repo`, `repo:<name>` or `repo:<name>/<subfolder>`: the .sql files of one contract
// repositories entry, read with no connection (lib/schema_compare.py, SQ10).
const SCHEMA_COMPARE_REPO = /^repo(?::[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_. -]+)*)?$/;
const isSchemaCompareRepo = (value: unknown): boolean => typeof value === "string" && SCHEMA_COMPARE_REPO.test(value) && !value.includes("..");
// DISABLE/ENABLE (triggers, indexes), DBCC (CHECKIDENT RESEED, SHRINK…), KILL,
// RECONFIGURE and SETUSER change server or data state too (#5).
const SQL_MUTATION_VERB = /\b(ALTER|CREATE|DBCC|DELETE|DENY|DISABLE|DROP|ENABLE|EXEC|EXECUTE|GRANT|IDENTITY_INSERT|INSERT|KILL|MERGE|RECONFIGURE|RENAME|REPLACE|REVOKE|SETUSER|TRUNCATE|UPDATE|UPSERT)\b/i;
const SQL_MUTATING_INTO = /\b(?:SELECT|COPY)\b[\s\S]*?\bINTO\b/i;

function sqlWithoutComments(sql: string, preserveBracketIdentifiers = false, brackets?: string[]): string {
  // Lex rather than regex-replace: comment delimiters inside SQL strings and
  // quoted identifiers are data, not comments. Literal/identifier contents are
  // blanked too, so words such as 'DELETE' do not create false mutations.
  let out = "";
  let i = 0;
  let state: "normal" | "single" | "double" | "bracket" | "line" | "block" = "normal";
  let blockDepth = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1] || "";
    if (state === "normal") {
      if (ch === "-" && next === "-") { state = "line"; out += "  "; i += 2; continue; }
      if (ch === "/" && next === "*") { state = "block"; blockDepth = 1; out += "  "; i += 2; continue; }
      if (ch === "'") { state = "single"; out += " "; i += 1; continue; }
      if (ch === '"') { state = "double"; out += " "; i += 1; continue; }
      if (ch === "[") {
        state = "bracket";
        // Scope checks need an opaque identifier token so [db].[schema].[table]
        // cannot disappear before cross-database detection. Never retain its text.
        // With a collector each real quoted identifier gets a numbered placeholder
        // and its text is kept by number (never a [...] in a comment or string).
        out += brackets ? `__coop_bracket_identifier_${brackets.length}__` : preserveBracketIdentifiers ? "__coop_bracket_identifier__" : " ";
        if (brackets) brackets.push("[");
        i += 1; continue;
      }
      out += ch; i += 1; continue;
    }
    if (state === "line") {
      if (ch === "\r" || ch === "\n") { state = "normal"; out += ch; } else out += " ";
      i += 1; continue;
    }
    if (state === "block") {
      if (ch === "/" && next === "*") { blockDepth += 1; out += "  "; i += 2; continue; }
      if (ch === "*" && next === "/") {
        blockDepth -= 1; out += "  "; i += 2;
        if (blockDepth === 0) state = "normal";
        continue;
      }
      out += ch === "\r" || ch === "\n" ? ch : " "; i += 1; continue;
    }
    const closing = state === "single" ? "'" : state === "double" ? '"' : "]";
    const inBracket = state === "bracket" && brackets && brackets.length > 0;
    if (ch === closing && next === closing) { if (inBracket) brackets[brackets.length - 1] += "]]"; out += "  "; i += 2; continue; }
    if (ch === closing) { if (inBracket) brackets[brackets.length - 1] += "]"; state = "normal"; out += " "; i += 1; continue; }
    if (inBracket) brackets[brackets.length - 1] += ch;
    out += ch === "\r" || ch === "\n" ? ch : " "; i += 1;
  }
  return out;
}

type MutationTarget = { outerTool: string; innerTool?: string; server?: string };

// --- Tool provenance: Pi's built-in MCP (Pi 0.99+) and pi-mcp-adapter ------------
// Pi 0.99 registers each MCP tool directly, named `mcp__<server>__<tool>` (a name
// over 64 characters is cut and gets a hash suffix), in the namespace `mcp__<server>`.
// 0.99.0/0.99.1 turned characters outside [A-Za-z0-9_-] into `_`; 0.99.2 and later
// also turn `-` into `_` (`mcp__powerbi_modeling_mcp__lookup`), so a server name is
// matched in both spellings and reported under coop's own name. Its arguments go straight to the server,
// so an `input.tool` field is an argument, never a dispatch. The tool_call handler
// looks each tool up in Pi's registry and attaches what it finds as `coopToolOrigin`;
// without that (older Pi, tests) the name is matched against coop's own servers.

/** What Pi's registry says about a tool. `builtinMcpServer`: Pi's built-in MCP
 * registered it for that server. `envelope`: it is named `mcp` or takes the
 * adapter's `{tool, args}` dispatch. `destructiveHint`: its server marks it destructive. */
export type ToolOrigin = { builtinMcpServer?: string; envelope: boolean; destructiveHint: boolean };

// coop's generated MCP servers (lib/mcp_config.py), longest first so a longer name
// wins over a shorter one it starts with.
const COOP_MCP_SERVERS = ["powerbi-modeling-mcp", "fabric-sqlendpoint", "microsoft-learn", "azure-devops", "fabric"];

// The two spellings Pi has used for a server's tool prefix (see above).
const builtinMcpPrefixes = (server: string) => [
  `mcp__${server}__`.replace(/[^A-Za-z0-9_-]/g, "_"),
  `mcp__${server}__`.replace(/[^A-Za-z0-9_]/g, "_"),
];

/** coop's own name for a built-in MCP server name in either spelling, else the name. */
function coopMcpServerName(server: string): string {
  const flat = server.replace(/[^A-Za-z0-9_]/g, "_");
  return COOP_MCP_SERVERS.find((s) => s === server || s.replace(/[^A-Za-z0-9_]/g, "_") === flat) ?? server;
}

/** True when the `codemode` tool is coop's own (extensions/coop-codemode under
 * COOP_ROOT): Pi's codemode with script model calls off. Pi's built-in one, or
 * any other extension's, can reach outside models with no tool hook, so its
 * scripts are refused. No COOP_ROOT or no source path fails closed. */
export function isCoopCodemode(info: any, coopRoot: string | undefined, platform: string = process.platform): boolean {
  const path = String(info?.sourceInfo?.path ?? "");
  if (!path || !coopRoot) return false;
  const norm = (p: string) => {
    let r = resolve(p);
    try { r = realpathSync(r); } catch { /* a path that does not exist compares as written */ }
    r = r.replace(/\\/g, "/").replace(/\/index\.ts$/, "").replace(/\/+$/, "");
    return platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(path) === norm(join(coopRoot, "extensions", "coop-codemode"));
}

/** The audit detail for one codemode script: each nested call's tool name and
 * outcome in call order, never its arguments (#373: every call, none dropped).
 * A script with more than CODEMODE_AUDIT_CHUNK calls is split over several
 * rows, each naming its range, so one audit line stays bounded. */
export const CODEMODE_AUDIT_CHUNK = 200;
export function codemodeCallsDetails(details: any, failed = false): string[] {
  const calls = Array.isArray(details?.calls) ? details.calls : [];
  const tail = failed ? " (script failed)" : "";
  if (calls.length === 0) return [`no tool calls${tail}`];
  const names = calls.map((c: any) => `${String(c?.name ?? "?").slice(0, 80)}:${String(c?.status ?? "?").slice(0, 20)}`);
  if (names.length <= CODEMODE_AUDIT_CHUNK) return [names.join(", ") + tail];
  const rows: string[] = [];
  for (let i = 0; i < names.length; i += CODEMODE_AUDIT_CHUNK) {
    const part = names.slice(i, i + CODEMODE_AUDIT_CHUNK);
    rows.push(`calls ${i + 1}-${i + part.length} of ${names.length}: ${part.join(", ")}${tail}`);
  }
  return rows;
}
export const codemodeCallsDetail = (details: any): string => codemodeCallsDetails(details).join("; ");

/** True when a tool's source path is pi-mcp-adapter as `pi install` lays it out
 * (`<agent dir>/npm/node_modules/pi-mcp-adapter`, the package directory itself
 * or a file under it). Normalized like isCoopCodemode (resolved, symlinks
 * followed, `/` separators, case-folded on Windows) and anchored at
 * `npm/node_modules/`, so an untrusted extension in some other folder named
 * `pi-mcp-adapter` (a repo's `.pi/extensions/pi-mcp-adapter`) is not taken for it. */
export function isMcpAdapterSource(path: string, platform: string = process.platform): boolean {
  if (!path || path.startsWith("builtin:")) return false;
  // Follow symlinks through the deepest part of the path that exists, so a link
  // posing as the install resolves to where it points even when the file named
  // under it does not exist; what does not exist at all compares as written.
  let r = resolve(path);
  let rest = "";
  for (;;) {
    try { r = join(realpathSync(r), rest); break; } catch { /* walk up */ }
    const up = dirname(r);
    if (up === r) { r = join(r, rest); break; }
    rest = rest ? join(basename(r), rest) : basename(r);
    r = up;
  }
  r = r.replace(/\\/g, "/").replace(/\/+$/, "");
  if (platform === "win32") r = r.toLowerCase();
  return /(?:^|\/)npm\/node_modules\/pi-mcp-adapter(?:\/|$)/.test(r);
}

/** True when `name` is a tool name inside the adapter namespace `namespace`
 * (`mcp__<server>`): the full `mcp__<server>__<tool>`, or the 64-character form
 * pi-mcp-adapter 7.0.1 gives a longer name (its first 55 characters, then `_` and
 * 8 hex digits), which for a server name over 48 characters cuts into the
 * namespace itself. */
export function inMcpNamespace(name: string, namespace: string): boolean {
  if (!namespace.startsWith("mcp__") || namespace.length <= 5) return false;
  const prefix = `${namespace}__`;
  if (name.startsWith(prefix) && name.length > prefix.length) return true;
  return name.length === 64 && /_[0-9a-f]{8}$/.test(name) && prefix.startsWith(name.slice(0, 55));
}

/** A registered tool's origin, from its `pi.getAllTools()` entry. Only Pi itself
 * registers tools under the `builtin:mcp` source path. */
export function toolOriginFromInfo(info: any, platform: string = process.platform): ToolOrigin | undefined {
  if (!info || typeof info !== "object") return undefined;
  const path = String(info.sourceInfo?.path ?? "");
  const namespace = typeof info.namespace?.name === "string" ? info.namespace.name : "";
  const destructiveHint = info.annotations?.destructiveHint === true;
  if (path === "builtin:mcp" && namespace.startsWith("mcp__") && namespace.length > 5) {
    return { builtinMcpServer: coopMcpServerName(namespace.slice(5)), envelope: false, destructiveHint };
  }
  // pi-mcp-adapter 6+ on Pi 0.99+ registers each MCP tool as a deferred Pi tool in
  // the same shape (`mcp__<server>__<tool>` in the namespace `mcp__<server>`, its
  // arguments straight to the server), which codemode scripts can call directly.
  // coop launches with MCP_DIRECT_TOOLS=__none__, which registers none; if one is
  // registered anyway, it is bound to its server like the built-in shape, so the
  // Fabric router, Warehouse SQL and per-server checks still apply.
  const name = typeof info.name === "string" ? info.name : "";
  if (isMcpAdapterSource(path, platform) && inMcpNamespace(name, namespace)) {
    return { builtinMcpServer: coopMcpServerName(namespace.slice(5)), envelope: false, destructiveHint };
  }
  // The envelope test reads the tool's own shape, not its install path, so a
  // renamed or relocated adapter still dispatches (and still asks).
  const props = info.parameters?.properties;
  const envelope = info.name === "mcp"
    || (!!props && typeof props === "object" && "tool" in props && "args" in props);
  return { envelope, destructiveHint };
}

/** The built-in MCP server and tool a call targets, or null for any other tool. */
function builtinMcpTarget(event: any): { server: string; tool: string } | null {
  const name = String(event?.toolName ?? "");
  const origin: ToolOrigin | undefined = event?.coopToolOrigin;
  const server = origin
    ? origin.builtinMcpServer
    : COOP_MCP_SERVERS.find((s) => builtinMcpPrefixes(s).some((prefix) => name.startsWith(prefix)));
  if (!server) return null;
  const prefix = builtinMcpPrefixes(server).find((p) => name.startsWith(p));
  return { server, tool: prefix ? name.slice(prefix.length) : name };
}

// --- Fabric MCP namespace routers (#171) -----------------------------------------
// coop runs @microsoft/fabric-mcp with `--mode namespace`, which exposes four router
// tools. Each takes {intent, command, parameters, learn}, and `command` is what runs.
// Checked against 1.3.0 and 1.4.0 offline on 2026-09-30 (tools/list and each
// router's learn=true command list): a router runs a command only on an exact
// match of one of its own commands, and never with learn=true; any other call
// returns its command list. Kebab-case names are 1.4.0's spelling of the same
// tools; 1.4.0 also lists the routers only when coop names their namespaces.
const FABRIC_ROUTERS = new Set(["docs", "onelake", "core", "datafactory"]);
const fabricCommandKey = (command: string) => command.trim().toLowerCase().replace(/-/g, "_");
/** Lookup key → the listed name, which becomes the inner tool the other rules see. */
function fabricCommands(names: string[]): Map<string, string> {
  return new Map(names.map((name) => [fabricCommandKey(name), name]));
}
const FABRIC_READ_COMMANDS = fabricCommands([
  "core_search-catalog", "datafactory_execute-query", "datafactory_get-pipeline", "datafactory_list-dataflows",
  "datafactory_list-pipelines", "docs_api-examples", "docs_best-practices", "docs_item-api-spec", "docs_item-definitions",
  "docs_list-item-types", "docs_platform-api-spec", "docs_workload-api-spec", "docs_workloads", "onelake_download-file",
  "onelake_get-data-access-role", "onelake_get-settings", "onelake_get-shortcut", "onelake_get-table",
  "onelake_get-principal-access", "onelake_get-table-config", "onelake_get-table-namespace",
  "onelake_list-data-access-roles", "onelake_list-files", "onelake_list-items", "onelake_list-items-dfs",
  "onelake_list-shortcuts", "onelake_list-table-namespaces", "onelake_list-tables", "onelake_list-workspaces",
]);
const FABRIC_WRITE_COMMANDS = fabricCommands([
  "core_create-item", "datafactory_create-dataflow", "datafactory_create-pipeline", "datafactory_run-pipeline",
  "onelake_create-directory", "onelake_create-or-update-data-access-role", "onelake_create-shortcut-adls-gen2",
  "onelake_create-shortcut-amazon-s3", "onelake_create-shortcut-azure-blob", "onelake_create-shortcut-dataverse",
  "onelake_create-shortcut-gcs", "onelake_create-shortcut-onedrive-sharepoint", "onelake_create-shortcut-onelake",
  "onelake_create-shortcut-s3-compatible", "onelake_delete-data-access-role", "onelake_delete-directory",
  "onelake_delete-file", "onelake_delete-shortcut", "onelake_modify-diagnostics", "onelake_modify-immutability-policy",
  "onelake_reset-shortcut-cache", "onelake_upload-file",
]);

type FabricRouted = { router: string; command: string; learn: boolean };

/** Point a Fabric router call's target at the command it runs. A known command
 * becomes the inner tool, so the name-based and live-read rules see the real
 * operation; an unknown one keeps the router's name and is classified below. */
function fabricRouted(call: { target: MutationTarget; args: any; proxy: boolean }):
  { target: MutationTarget; args: any; proxy: boolean; fabric?: FabricRouted } {
  const { server } = call.target;
  // The adapter lists the routers as `fabric_core`, `fabric_onelake`, … and
  // dispatches that spelling through `mcp` as well as the bare name.
  const listed = call.proxy ? /^fabric_(.+)$/.exec(call.target.innerTool ?? "")?.[1] : undefined;
  const innerTool = listed && FABRIC_ROUTERS.has(listed) ? listed : call.target.innerTool;
  if (!innerTool || !FABRIC_ROUTERS.has(innerTool) || (server !== undefined && server !== "fabric")) return call;
  if (innerTool !== call.target.innerTool) call = { ...call, target: { ...call.target, innerTool, server: "fabric" } };
  const raw = call.args?.command;
  const command = typeof raw === "string" ? raw : "";
  const learn = call.args?.learn === true;
  const key = fabricCommandKey(command);
  const known = !learn && (FABRIC_READ_COMMANDS.get(key) || FABRIC_WRITE_COMMANDS.get(key));
  const target = known ? { ...call.target, innerTool: known } : call.target;
  return { ...call, target, fabric: { router: innerTool, command, learn } };
}

/** A Fabric router call's command and class, or null for any other call. Reads,
 * learn=true and calls without a command pass; a known write is an edit, except
 * deletes, which always ask; an unknown command always asks. */
function fabricRouterCall(event: any): { router: string; command: string; kind: ModelingOperationClass } | null {
  const routed = normalizeMcpCall(event).fabric;
  if (!routed) return null;
  const shown = routed.command.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
  if (routed.learn || !routed.command) return { router: routed.router, command: shown, kind: "read" };
  const key = fabricCommandKey(routed.command);
  if (FABRIC_READ_COMMANDS.has(key)) return { router: routed.router, command: shown, kind: "read" };
  if (FABRIC_WRITE_COMMANDS.has(key) && !DESTRUCTIVE_VERB.test(key)) return { router: routed.router, command: shown, kind: "edit" };
  return { router: routed.router, command: shown, kind: "always-ask" };
}

// pi-mcp-adapter can also register every server tool directly (`directTools` on a
// server entry, which its /mcp-adapter panel can switch on) as `<server>_<tool>`.
// Those calls carry no {server, tool, args} envelope, so without this mapping a
// direct `fabric_onelake {command: onelake_create-directory}` or
// `azure-devops_wit_work_item_write` looked like an unknown tool and never reached
// the Fabric router or name-based mutation labels. Coop's generated config turns
// directTools off; this keeps the gate when a user turns it back on.
// Longer names first so `fabric-sqlendpoint_…` is not read as server `fabric`.
const DIRECT_TOOL_SERVERS = ["fabric-sqlendpoint", "powerbi-modeling-mcp", "microsoft-learn", "azure-devops", "fabric"];
function directToolServer(outerTool: string): string | null {
  if (outerTool === FABRIC_SQL_FALLBACK_TOOL) return null; // coop's own native tool
  for (const server of DIRECT_TOOL_SERVERS) {
    if (outerTool.length > server.length + 1 && outerTool.startsWith(server + "_")) return server;
  }
  return null;
}

/** Match the adapter's two dispatch shapes and Pi's built-in MCP tools. Namespace
 * wrappers bind their server in the registered tool name; input.server cannot
 * override that binding. Keep unknown namespaces verbatim rather than guessing
 * which underscores were hyphens. */
function normalizeMcpCall(event: any): { target: MutationTarget; args: any; proxy: boolean; fabric?: FabricRouted } {
  const outerTool = String(event?.toolName ?? "");
  const input = event?.input;
  const builtin = builtinMcpTarget(event);
  if (builtin) return fabricRouted({ target: { outerTool, innerTool: builtin.tool, server: builtin.server }, args: input, proxy: false });
  const namespace = /^mcp__([A-Za-z0-9_]+)$/.exec(outerTool)?.[1];
  // Direct MCP tools may also start with mcp__; only an actual {tool, args}
  // envelope carries a dispatched inner operation. Otherwise retain direct args.
  // A tool the registry shows is not an envelope never dispatches: its `tool`
  // field is the model's text, not the operation that runs.
  const origin: ToolOrigin | undefined = event?.coopToolOrigin;
  const envelope = !origin || origin.envelope;
  const proxy = envelope && (outerTool === "mcp" || !!namespace) && typeof input?.tool === "string";
  if (!proxy) {
    const direct = directToolServer(outerTool);
    if (!direct) return { target: { outerTool }, args: input, proxy: false };
    const args = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
    return fabricRouted({ target: { outerTool, innerTool: outerTool.slice(direct.length + 1), server: direct }, args, proxy: false });
  }
  // With no registry entry, `mcp__<a>__<b>` is either an adapter namespace (a server
  // named with `--`) or a built-in tool of a server coop doesn't know. When the name
  // itself carries a write verb, the stricter reading (the name) decides.
  if (!origin && /^mcp__[A-Za-z0-9_]+?__[A-Za-z0-9]/.test(outerTool) && looksLikeMcpWrite(outerTool)) {
    return { target: { outerTool }, args: input, proxy: false };
  }
  const server = namespace
    ? (namespace === "fabric_sqlendpoint" ? MANAGED_SQL_SERVER : namespace)
    : typeof input?.server === "string" ? input.server : undefined;
  const innerTool = typeof input?.tool === "string" ? input.tool : undefined;
  // Both dispatch paths ultimately use the adapter's object/JSON normalization.
  // Outer query/sql/arguments fields are not dispatched and must never shadow args.
  let args = input?.args;
  if (typeof args === "string") {
    try { args = JSON.parse(args); } catch { args = undefined; }
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) args = undefined;
  return fabricRouted({ target: innerTool ? { outerTool, innerTool, server } : { outerTool }, args, proxy: true });
}

/** The same target/argument normalization feeds mutation, SQL and grant checks. */
export function effectiveMutationTarget(event: any): MutationTarget {
  return normalizeMcpCall(event).target;
}

function callSqlText(event: any): string {
  const call = normalizeMcpCall(event);
  if ((call.proxy || call.target.server) && call.args && typeof call.args === "object") {
    const texts = ["sql", "query", "statement", "command"]
      .map((key) => call.args[key]).filter((value) => typeof value === "string");
    // Multiple SQL aliases cannot hide a mutation behind a benign first field.
    if (texts.length > 1) return texts.join(";\n");
  }
  return extractSqlText(call.args);
}

function mutationName(target: { outerTool: string; innerTool?: string; server?: string }): string {
  if (!target.innerTool) return target.outerTool;
  const prefix = target.server ? `${target.server}/` : "";
  return `${prefix}${target.innerTool}`;
}

/** Fixed labels prevent attacker-controlled server/tool strings from entering audit. */
function fixedLiveReadLabel(event: any): string {
  const target = effectiveMutationTarget(event);
  const name = `${target.server || ""} ${target.innerTool || target.outerTool}`;
  if (/powerbi|pbi/i.test(name)) return "Power BI governed read";
  if (/fabric|warehouse|lakehouse|sql/i.test(name)) return "Fabric governed read";
  return "governed live read";
}

/** Label a tool call that looks like a MUTATING MCP/Fabric/Power BI action, or null.
 *  Accepts either a raw tool name (for direct calls) or an effective target
 *  (for proxied `mcp` calls). Requires BOTH an MCP-ish name and a write verb,
 *  so reads (list/get/inspect) pass. */
export function mcpMutationLabel(toolName: string | { outerTool: string; innerTool?: string; server?: string }): string | null {
  const target = typeof toolName === "string" ? { outerTool: toolName } : toolName;
  const name = target.innerTool || target.outerTool;
  if (!name || (!target.innerTool && ["bash", "read", "edit", "write", "mcp"].includes(name))) return null;
  if (!looksLikeMcpWrite(name)) return null;
  // A proxied call's server identity proves this is MCP; remote tool names need not
  // repeat a Fabric/Power BI noun (e.g. azure-devops/create_work_item).
  const viaAdapter = target.outerTool === "mcp" || target.outerTool.startsWith("mcp__") || !!directToolServer(target.outerTool);
  if (viaAdapter && target.innerTool && target.server) return mutationName(target);
  if (!MCP_TOOLISH.test(name)) return null;
  return mutationName(target);
}

// --- Power BI Modeling MCP operations (#159) ------------------------------------
// The Power BI Modeling (Authoring) MCP names its tools by object
// (`measure_operations`, `table_operations`, …) and carries the write in the
// argument `request.operation`, so the verb-in-the-name check never sees it.
// Classify the operation instead: reads pass, edits ask (a session approval can
// cover them), and deletes, imports over the model, deploys and unknown operations
// ask on every call. Checked against the 1.0.0 tool list.
const PBI_MODELING_TOOL =
  /(?:^|[_\-.:/])(measure|partition|perspective|transaction|relationship|trace|connection|object_translation|table|database|security_role|column|calendar|model|calculation_group|dax_query|named_expression|query_group|function|user_hierarchy|culture)_operations$/i;
const PBI_MODELING_SERVER = /powerbi[_\-]?modeling|powerbi[_\-]?authoring/i;
// Operations that change nothing in the model or on disk. Trace capture and
// connection handling are the server's own read-only tools.
const PBI_MODELING_READ = new Set([
  "help", "find", "exporttmdl", "exporttmsl", "validate", "report",
  "begin", "rollback",
  "connect", "connectfabric", "connectfolder", "connectbimfile", "disconnect",
  "start", "stop", "pause", "resume", "clear",
  "checkstatusofrefreshwithapi",
]);
// Operations that remove model objects, replace the whole model, or publish it.
const PBI_MODELING_ALWAYS_ASK = /^(delete|deploytofabric|importfromtmdlfolder|importfrombimfile)/;
// Operations that edit the model, a local file, or the server's cache.
const PBI_MODELING_EDIT =
  /^(create|update|rename|move|activate|deactivate|add|remove|reorder|refresh|cancelrefresh|markasdatetable|commit|clearcache|export(?:to|json))/;

export type ModelingOperationClass = "read" | "edit" | "always-ask";

/** The Power BI Modeling MCP tool this call targets, or null for any other call. */
function pbiModelingTool(target: MutationTarget): string | null {
  const name = target.innerTool || target.outerTool;
  if (!name || !PBI_MODELING_TOOL.test(name)) return null;
  // Another named server's `*_operations` tool is not this one; a call with no
  // server (bare or prefixed name) is classified, which can only add prompts.
  const server = target.server || /^mcp__([A-Za-z0-9_]+)$/.exec(target.outerTool)?.[1] || "";
  if (server && !PBI_MODELING_SERVER.test(server)) return null;
  return name;
}

/** Classify one Power BI Modeling operation. Unknown or missing operations ask
 * every time; `dax_query_operations` Execute is a row read (the live-read rules). */
export function classifyModelingOperation(tool: string, operation: unknown): ModelingOperationClass {
  const op = typeof operation === "string" ? operation.trim().toLowerCase().replace(/[^a-z]/g, "") : "";
  if (!op) return "always-ask";
  if (/(^|_)dax_query_operations$/i.test(tool) && op === "execute") return "read";
  if (PBI_MODELING_ALWAYS_ASK.test(op)) return "always-ask";
  if (PBI_MODELING_READ.has(op) || /^(get|list)/.test(op)) return "read";
  if (PBI_MODELING_EDIT.test(op)) return "edit";
  return "always-ask";
}

/** A Power BI Modeling call's tool, operation and class, or null for other calls. */
function modelingCall(event: any): { tool: string; operation: string; kind: ModelingOperationClass } | null {
  const call = normalizeMcpCall(event);
  const tool = pbiModelingTool(call.target);
  if (!tool) return null;
  let request = call.args?.request;
  if (typeof request === "string") {
    try { request = JSON.parse(request); } catch { request = undefined; }
  }
  const raw = request && typeof request === "object" ? request.operation : call.args?.operation;
  const operation = typeof raw === "string" ? raw.replace(/[^A-Za-z]/g, "").slice(0, 40) : "";
  return { tool, operation, kind: classifyModelingOperation(tool, raw) };
}

/** Label a call that edits through an MCP server, or null for reads. Name-based
 * mutations come first; Power BI Modeling calls are classified by operation. A
 * tool its server marks destructive asks even when its name looks like a read. */
export function mcpEditLabel(event: any): string | null {
  const target = effectiveMutationTarget(event);
  const byName = mcpMutationLabel(target);
  if (byName) return byName;
  const fabric = fabricRouterCall(event);
  if (fabric) return fabric.kind === "read" ? null : `fabric/${fabric.router} ${fabric.command || "(no command)"}`;
  const modeling = modelingCall(event);
  if (modeling) return modeling.kind === "read" ? null : `${mutationName(target)} ${modeling.operation || "(no operation)"}`;
  if (serverMarksDestructive(event)) return `${mutationName(target)} (its server marks it destructive)`;
  return null;
}

/** True when Pi's registry shows the tool's MCP server marks it destructive. The
 * hint can only add a prompt; a server's read-only hint never removes one. */
function serverMarksDestructive(event: any): boolean {
  const origin: ToolOrigin | undefined = event?.coopToolOrigin;
  return origin?.destructiveHint === true;
}

/** True for a Power BI Modeling call that edits (asks), false for reads and other calls. */
export function isModelingEdit(event: any): boolean {
  const modeling = modelingCall(event);
  return !!modeling && modeling.kind !== "read";
}

/** True when a Power BI Modeling connection call names prod/production in any
 * argument (workspace, model, connection string). Later edits name only a
 * connection, so the session treats every model edit after it as production. */
/** True for a Power BI Modeling connection call (it names the workspace and model). */
export function isModelingConnection(event: any): boolean {
  const tool = pbiModelingTool(normalizeMcpCall(event).target);
  return !!tool && /(^|_)connection_operations$/i.test(tool);
}

export function modelingConnectsProduction(event: any): boolean {
  const call = normalizeMcpCall(event);
  const tool = pbiModelingTool(call.target);
  if (!tool || !/(^|_)connection_operations$/i.test(tool)) return false;
  let inputText = "";
  try { inputText = JSON.stringify(call.args || {}); } catch { return true; }
  return PRODUCTION_WORD.test(inputText);
}

export type LiveReadRisk = {
  label: string;
  kind: "row-data";
  environment: "production" | "dev/test/unspecified";
};

/** Classify approval-required live reads without retaining or logging arguments.
 * Aaron, 2026-10-07: reading needs no permission on any environment, production
 * included (people compare prod with dev); only changes to production need a
 * person's go-ahead. So metadata calls (list/get/describe/schema/inspect) and the
 * row reads coop can classify (a Power BI DAX query, a Fabric router read command)
 * return null. A query/execute/sample-style call coop cannot classify may change
 * data, so it still asks; export and download keep their own gate. Mutations are
 * handled by mcpMutationLabel. */
export function mcpLiveReadRisk(event: any): LiveReadRisk | null {
  const target = effectiveMutationTarget(event);
  if (mcpEditLabel(event)) return null;
  const name = target.innerTool || target.outerTool;
  if (!name || ["bash", "read", "edit", "write", "mcp"].includes(name)) return null;
  const isDataRemote = DATA_SERVER.test(target.server || "") || MCP_TOOLISH.test(name);
  if (!isDataRemote) return null;
  let inputText = "";
  try { inputText = JSON.stringify(normalizeMcpCall(event).args || {}); } catch { inputText = ""; }
  const production = PRODUCTION_WORD.test(`${name} ${target.server || ""} ${inputText}`);
  const rows = ROW_READ_VERB.test(name);
  if (!rows) return null;
  const classifiedRead = modelingCall(event)?.kind === "read" || fabricRouterCall(event)?.kind === "read";
  if (classifiedRead && !/export|download/i.test(name)) return null;
  return {
    label: fixedLiveReadLabel(event),
    kind: "row-data",
    environment: production ? "production" : "dev/test/unspecified",
  };
}

export type SqlMcpRisk = {
  label: string;
  kind: "ddl-dml-destructive" | "ambiguous-sql" | "row-data";
};

function extractSqlText(input: any): string {
  if (!input || typeof input !== "object") return "";
  const direct = input.sql ?? input.query ?? input.statement ?? input.command;
  if (typeof direct === "string") return direct;
  const args = input.arguments ?? input.args ?? input.params?.arguments ?? input.params;
  if (typeof args === "string") {
    try { return extractSqlText(JSON.parse(args)); } catch { return ""; }
  }
  if (args && typeof args === "object") return extractSqlText(args);
  return "";
}

export type SqlOperation = "read" | "mutation" | "ambiguous";

/** A line that ends a batch for sqlcmd: GO alone, or GO, a blank and a count
 *  (`GO 5`) on the same line; `go1` is a name. Tested on text whose comments
 *  are blanked, a `GO -- note` line is one too. The one pattern for the read
 *  test and for a script file. */
const SQL_GO_LINE = /^\s*GO(?:[^\S\r\n]+\d+)?[^\S\r\n]*$/im;
/** A line that starts with GO and goes on after a blank, whatever follows. The
 *  Go-based sqlcmd ends a batch at `GO 1x`, `GO +1` and `GO 1 2` as it does at
 *  `GO 1`, so SQL that holds such a line is not called a read. */
const SQL_GO_AND_MORE_LINE = /^\s*GO[^\S\r\n]+\S/im;

/** Classify one SQL statement without treating quoted/comment text as executable SQL.
 * Only SELECT/CTE reads are recognized. EXEC, write verbs, SELECT/COPY INTO, and
 * multi-statement batches stay on the separate per-call gate; malformed or unfamiliar
 * syntax is ambiguous. Raw SQL is returned nowhere and is never grant state. */
export function classifySqlOperation(sql: string): SqlOperation {
  if (!sql || typeof sql !== "string") return "ambiguous";
  const masked = sqlWithoutComments(sql);
  // An unclosed quote/comment is not a recognizable read. The masker preserves the
  // opening delimiter as a blank, so validate closure independently and cheaply.
  let state: "normal" | "single" | "double" | "bracket" | "line" | "block" = "normal";
  let depth = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i], next = sql[i + 1] || "";
    if (state === "normal") {
      if (ch === "-" && next === "-") { state = "line"; i++; }
      else if (ch === "/" && next === "*") { state = "block"; depth = 1; i++; }
      else if (ch === "'") state = "single";
      else if (ch === '"') state = "double";
      else if (ch === "[") state = "bracket";
    } else if (state === "line") {
      if (ch === "\n" || ch === "\r") state = "normal";
    } else if (state === "block") {
      if (ch === "/" && next === "*") { depth++; i++; }
      else if (ch === "*" && next === "/") { depth--; i++; if (!depth) state = "normal"; }
    } else {
      const close = state === "single" ? "'" : state === "double" ? '"' : "]";
      if (ch === close && next === close) i++;
      else if (ch === close) state = "normal";
    }
  }
  if (state === "line") state = "normal";
  if (state !== "normal") return "ambiguous";
  if (SQL_MUTATION_VERB.test(masked) || SQL_MUTATING_INTO.test(masked)) return "mutation";
  if (SQL_GO_LINE.test(masked) || SQL_GO_AND_MORE_LINE.test(masked)) return "ambiguous";
  const withoutTrailingTerminator = masked.trim().replace(/;\s*$/, "");
  if (withoutTrailingTerminator.includes(";")) return "mutation";
  if (!/^\s*(?:SELECT|WITH)\b/i.test(withoutTrailingTerminator)) return "ambiguous";
  return "read";
}

/** Warehouse SQL endpoint MCP calls are approval-gated even for SELECT. Mutating
 * SQL is classified before generic row-read handling and raw SQL is never logged. */
export function sqlMcpRisk(event: any): SqlMcpRisk | null {
  const target = effectiveMutationTarget(event);
  const name = target.innerTool || target.outerTool;
  const server = target.server || "";
  if (name !== FABRIC_SQL_FALLBACK_TOOL && !SQL_ENDPOINT_TOOL.test(name) && server !== MANAGED_SQL_SERVER) return null;
  const operation = classifySqlOperation(callSqlText(event));
  return {
    label: "COOP managed Warehouse SQL",
    kind: operation === "mutation" ? "ddl-dml-destructive" : operation === "ambiguous" ? "ambiguous-sql" : "row-data",
  };
}

export type LiveReadScope = {
  client: string;
  tenant: string;
  principal: string;
  environment: string;
  targets: string[];
  operationClass: string;
  resultLimit: number;
  timeoutMs: number;
  /** Prompt label when the scope came from the contract's sql_targets (SQ3). */
  label?: string;
};

export type LiveReadGrant = { scope: LiveReadScope; grantedAt: number };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const FORBIDDEN_RESOLVED_TEXT = /(?:\bTODO\b|\bBearer\s+|(?:password|pwd|accountkey|access[_-]?token)\s*=|(?:jdbc|odbc):|Server\s*=.*;)/i;
const SAFE_DISPLAY_TEXT = /^[A-Za-z0-9][A-Za-z0-9 ._@&'()+-]{0,159}$/;
// The managed Warehouse entry's per-request timeout is the contract's
// `mcp.fabric_sqlendpoint.request_timeout_ms` (lib/warehouse_mcp.py: five
// minutes by default, one second to one hour, whole milliseconds; 60000 from an
// earlier release is still valid). The scope carries the entry's own value, so a
// session grant covers reads up to the timeout it was approved for.
const MIN_MCP_REQUEST_TIMEOUT_MS = 1_000;
const MAX_MCP_REQUEST_TIMEOUT_MS = 3_600_000;
function validMcpRequestTimeoutMs(value: any): value is number {
  return Number.isInteger(value) && value >= MIN_MCP_REQUEST_TIMEOUT_MS && value <= MAX_MCP_REQUEST_TIMEOUT_MS;
}
// The native fallback read (lib/sql_query.py, its own fixed QUERY_TIMEOUT) is a
// separate route with a separate bound; it does not follow the MCP setting.
const FALLBACK_READ_TIMEOUT_MS = 60_000;

function strictResolvedText(value: any, max = 160): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > max || !SAFE_DISPLAY_TEXT.test(v) || FORBIDDEN_RESOLVED_TEXT.test(v)) return null;
  return v;
}

/** Only the adapter's real proxy shape can reuse approval. */
function reusableSqlSurface(event: any): boolean {
  const target = effectiveMutationTarget(event);
  const call = normalizeMcpCall(event);
  const operation = (target.innerTool || "").replace(/-/g, "_");
  const prefixed = ["fabric_sqlendpoint_execute_query", "fabric_sqlendpoint_executeSQL"].includes(operation);
  const managedProxy = call.proxy && (target.server === MANAGED_SQL_SERVER
    || (target.outerTool === "mcp" && !target.server && prefixed));
  if (managedProxy && (prefixed || ["executeSQL", "execute_query"].includes(operation))) {
    const args = call.args;
    // Unknown execution controls cannot silently inherit a grant. The adapter's
    // target IDs are checked against trusted config below; model scope is ignored.
    return !!args && Object.keys(args).every((key) => ["sql", "query", "statement", "command",
      "workspaceId", "itemId", "coopLiveReadScope"].includes(key))
      && ["sql", "query", "statement", "command"].filter((key) => typeof args[key] === "string").length === 1;
  }
  if (target.outerTool !== FABRIC_SQL_FALLBACK_TOOL || target.innerTool) return false;
  const input = event?.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  if (input.environment !== undefined && (typeof input.environment !== "string" || !SCHEMA_COMPARE_LIVE_SIDE.test(input.environment))) return false;
  return Object.keys(input).every((key) => key === "query" || key === "maximum_rows" || key === "environment")
    && (input.maximum_rows === undefined || (Number.isInteger(input.maximum_rows) && input.maximum_rows >= 1 && input.maximum_rows <= 1000));
}

/** Aaron, 2026-10-07: a read needs no permission, bounded or not, on dev and on
 *  production alike (people compare the two). A call the classifier finds is a
 *  plain read (no mutation, nothing ambiguous) resolves with no row bound.
 *  Identity checks (client, tenant, target) still apply. */
function plainReadLimit(event: any): number | null {
  return plainDevRead(callSqlText(event)) ? Number.MAX_SAFE_INTEGER : null;
}

/** One read statement on this database: CTEs, unions, joins and subqueries are
 *  fine; another database (three-part names), procedures, session settings,
 *  transactions and anything the classifier cannot call a read still ask. */
export function plainDevRead(sql: string, crossDatabase = false): boolean {
  if (classifySqlOperation(sql) !== "read" || /"/.test(sql)) return false;
  const masked = sqlWithoutComments(sql, true).trim().replace(/;\s*$/, "");
  if (!masked || masked.includes("]") || masked.includes(";")) return false;
  if (!/^(?:SELECT|WITH)\b/i.test(masked)) return false;
  if (/\b(EXEC(?:UTE)?|OPENROWSET|OPENQUERY|OPENDATASOURCE|BACKUP|RESTORE|DBCC|WAITFOR|USE|SET|DECLARE|BEGIN|COMMIT|ROLLBACK|SAVE|TRANSACTION|PRINT|RAISERROR|THROW|KILL|SHUTDOWN|BULK|OPTION|INTO)\b/i.test(masked)) return false;
  // Another database is still a read (2026-11-10); only a session grant bound to
  // one target cared, and reads no longer need one.
  if (crossDatabase) return true;
  return !/\b[A-Za-z_][\w$#]*\s*\.\s*(?:[A-Za-z_][\w$#]*\s*)?\.\s*[A-Za-z_][\w$#]*\b/i.test(masked);
}

export function boundedSelectLimit(sql: string): number | null {
  // Double-quote semantics depend on session settings; keep that syntax per-call.
  if (classifySqlOperation(sql) !== "read" || /"/.test(sql)) return null;
  const masked = sqlWithoutComments(sql, true).trim().replace(/;\s*$/, "");
  if (masked.includes("]")) return null; // unmatched closing identifier delimiter
  if (masked.includes(";") || (masked.match(/\bSELECT\b/gi) || []).length !== 1) return null;
  if (/\b(WITH|UNION|INTERSECT|EXCEPT|APPLY|EXEC(?:UTE)?|OPENROWSET|OPENQUERY|OPENDATASOURCE|BACKUP|RESTORE|DBCC|WAITFOR|USE|SET|DECLARE|BEGIN|COMMIT|ROLLBACK|SAVE|TRANSACTION|PRINT|RAISERROR|THROW|KILL|SHUTDOWN|BULK|OPTION|FOR|PERCENT)\b/i.test(masked)) return null;
  if (/\b[A-Za-z_][\w$#]*\s*\.\s*(?:[A-Za-z_][\w$#]*\s*)?\.\s*[A-Za-z_][\w$#]*\b/i.test(masked)) return null;
  const match = /^SELECT\s+(?:(?:ALL|DISTINCT)\s+)?TOP\s*(?:\(\s*([1-9]\d*)\s*\)|([1-9]\d*))\s+/i.exec(masked);
  const limit = match ? Number(match[1] || match[2]) : NaN;
  return Number.isSafeInteger(limit) ? limit : null;
}

/** The managed MCP config this Pi loaded: the launch folder's own copy that
 *  coop passed as --mcp-config (COOP_MCP_CONFIG, a `<agent dir>/mcp/<12 hex>.json`
 *  file), else the shared mcp-adapter.json. Anything else in the variable is
 *  ignored, so it can only ever point at coop's own generated files. */
export function managedMcpConfigPath(agentDir: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  const configured = typeof env.COOP_MCP_CONFIG === "string" ? env.COOP_MCP_CONFIG : "";
  const same = (a: string, b: string) => (platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (configured && /^[0-9a-f]{12}\.json$/.test(basename(configured)) && same(resolve(dirname(configured)), resolve(agentDir, "mcp"))) return configured;
  return join(agentDir, "mcp-adapter.json");
}

export type LiveReadResolverDeps = {
  readText: (path: string) => string;
  agentDir: string;
  token: () => string | undefined;
  /** The trusted snapshot's `sql_targets` scope source (SQ3); absent means no section. */
  contract?: () => ContractSqlScope | null;
};

function launchIdentity(token: string | undefined): { tenant: string; principal: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const decoded = parts.map((part) => Buffer.from(part, "base64url"));
    if (decoded.some((part, index) => part.length === 0 || part.toString("base64url") !== parts[index])) return null;
    const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(decoded[1] as any)));
    const tenant = strictResolvedText(claims?.tid)?.toLowerCase();
    const principal = strictResolvedText(claims?.oid) || strictResolvedText(claims?.sub);
    return tenant && UUID.test(tenant) && principal ? { tenant, principal } : null;
  } catch { return null; }
}

/** Resolve grant identity only from COOP-owned config and the launch bearer. */
export function resolveLiveReadScope(event: any, deps: LiveReadResolverDeps): LiveReadScope | null {
  if (!reusableSqlSurface(event)) return null;
  if (event?.toolName === FABRIC_SQL_FALLBACK_TOOL) {
    const root = process.env.COOP_ROOT;
    if (!root || !existsSync(join(root, "lib", "sql_query.py"))) return null;
    // A contract with sql_targets drives lib/sql_query.py (SQ2), so its scope
    // comes from the trusted snapshot, never from the managed Fabric entry.
    const contract = deps.contract?.() ?? null;
    if (contract?.configured) return contractLiveReadScope(event, contract, deps);
    // Without sql_targets there is one target, so naming an entry cannot resolve.
    if (event?.input?.environment !== undefined) return null;
  }
  const managedTarget = managedReadTarget(event, deps);
  const identity = launchIdentity(deps.token());
  if (!managedTarget || !identity || identity.tenant !== managedTarget.tenant) return null;
  let resultLimit = boundedSelectLimit(callSqlText(event)) || plainReadLimit(event);
  if (!resultLimit) return null;
  if (event?.toolName === FABRIC_SQL_FALLBACK_TOOL && Number.isInteger(event?.input?.maximum_rows)) {
    resultLimit = Math.min(resultLimit, event.input.maximum_rows);
  }
  return {
    client: managedTarget.client,
    tenant: managedTarget.tenant,
    principal: identity.principal,
    environment: managedTarget.environment,
    targets: [managedTarget.target],
    operationClass: "sql-read",
    resultLimit,
    timeoutMs: managedTarget.timeoutMs,
  };
}

type ManagedReadTarget = { client: string; tenant: string; environment: string; target: string; timeoutMs: number };

/** The managed Fabric SQL endpoint entry this call would reach, when the entry is
 *  exactly the one coop generates and the call names no other item. Identity
 *  and the SQL's shape are the caller's business. */
function managedReadTarget(event: any, deps: LiveReadResolverDeps): ManagedReadTarget | null {
  let mcp: any;
  try { mcp = JSON.parse(deps.readText(managedMcpConfigPath(deps.agentDir))); } catch { return null; }
  // The adapter normalizes hyphens in server namespaces. An ambiguous namespace
  // must not acquire a grant using the managed server's otherwise valid metadata.
  const aliases = Object.keys(mcp?.mcpServers || {}).filter((name) => name.replace(/-/g, "_") === "fabric_sqlendpoint");
  if (aliases.length !== 1 || aliases[0] !== MANAGED_SQL_SERVER) return null;
  const managed = Array.isArray(mcp?._coop?.managed_servers) && mcp._coop.managed_servers.includes(MANAGED_SQL_SERVER);
  const entry = mcp?.mcpServers?.[MANAGED_SQL_SERVER];
  const target = entry?._coop_target;
  const client = strictResolvedText(target?.client);
  const tenant = strictResolvedText(target?.tenant_id)?.toLowerCase();
  // An endpoint the project file does not label is treated as production; its
  // reads run like any other read.
  const labelled = typeof target?.environment === "string" ? target.environment.trim() : "";
  const environment = labelled ? strictResolvedText(labelled)?.toLowerCase() : "production";
  const itemName = strictResolvedText(target?.item_name);
  const workspaceId = typeof target?.workspace_id === "string" ? target.workspace_id.toLowerCase() : "";
  const itemId = typeof target?.item_id === "string" ? target.item_id.toLowerCase() : "";
  if (!managed || !entry || target?.scope !== "item" || !client || !tenant || !UUID.test(tenant)
      || !["dev", "test", "production"].includes(environment || "") || !itemName
      || !UUID.test(workspaceId) || !UUID.test(itemId)) return null;
  const args = normalizeMcpCall(event).args;
  if ((args?.workspaceId !== undefined && (typeof args.workspaceId !== "string" || args.workspaceId.toLowerCase() !== workspaceId))
      || (args?.itemId !== undefined && (typeof args.itemId !== "string" || args.itemId.toLowerCase() !== itemId))) return null;
  const expectedUrl = `https://api.fabric.microsoft.com/v1/mcp/dataPlane/workspaces/${workspaceId}/items/${itemId}/sqlEndpoint`;
  const root = (globalThis as any).process?.env?.COOP_ROOT;
  const headerCommand = entry.requestHeadersCommand;
  const exactEntry = entry && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join(",") === "_coop_target,auth,lifecycle,requestHeadersCommand,requestTimeoutMs,url";
  const exactHeaderCommand = root && headerCommand && typeof headerCommand === "object" && !Array.isArray(headerCommand)
    && Object.keys(headerCommand).sort().join(",") === "args,command,timeoutMs"
    && headerCommand.command === "node"
    && Array.isArray(headerCommand.args) && headerCommand.args.length === 2
    && headerCommand.args[0] === join(root, "lib", "fabric_request_headers.mjs")
    && headerCommand.args[1] === expectedUrl
    && headerCommand.timeoutMs === 10000;
  if (!exactEntry || entry.url !== expectedUrl || entry.auth !== false || entry.lifecycle !== "lazy"
      || !validMcpRequestTimeoutMs(entry.requestTimeoutMs) || !exactHeaderCommand
  ) return null;
  return { client, tenant, environment: environment!, target: `${workspaceId}/${itemId}/${itemName}`, timeoutMs: entry.requestTimeoutMs };
}

/** Scope for a contract-driven read: the ready dev/test default entry, the
 *  contract's client, and the launch identity (whose tenant the contract's
 *  fabric.tenant_id must match when it names one). Targets are
 *  `kind/host/database` for direct kinds and `workspace/item/database` for
 *  discovered ones, so a Warehouse named both ways shares one grant. */
function contractLiveReadScope(event: any, contract: ContractSqlScope, deps: LiveReadResolverDeps): LiveReadScope | null {
  const requested = event?.input?.environment;
  const target = requested === undefined ? contract.target
    : typeof requested === "string" ? contract.entries?.[requested] ?? null : null;
  const client = strictResolvedText(contract.client);
  const identity = launchIdentity(deps.token());
  if (!target || !client || !identity) return null;
  if (contract.tenant && (!UUID.test(contract.tenant) || contract.tenant !== identity.tenant)) return null;
  const database = strictResolvedText(target.database);
  if (!database) return null;
  let resultLimit = boundedSelectLimit(callSqlText(event)) || plainReadLimit(event);
  if (!resultLimit) return null;
  if (Number.isInteger(event?.input?.maximum_rows)) resultLimit = Math.min(resultLimit, event.input.maximum_rows);
  const discovered = SQL_TARGET_KINDS[target.kind]?.discovered;
  const endpointId = target.kind === "fabric_lakehouse" ? target.sqlEndpointId : target.itemId;
  return {
    client,
    tenant: identity.tenant,
    principal: identity.principal,
    environment: target.environment,
    targets: [discovered ? `${target.workspaceId}/${endpointId}/${database}` : `${target.kind}/${target.server}/${database}`],
    operationClass: "sql-read",
    resultLimit,
    timeoutMs: FALLBACK_READ_TIMEOUT_MS,
    label: `COOP contract SQL target (${target.kind}, ${target.environment})`,
  };
}

export type SqlImpactDecision = { action: "allow" | "prompt" | "block"; environment: string; reason: string };

/** sql_impact (SQ4) reads catalog metadata for one object on the executor's target.
 *  Dev/test metadata is read-only by default (guardrail 5), so it runs without a
 *  prompt when the trusted snapshot resolves a dev or test target: the contract's
 *  ready default entry, or the managed Fabric entry's environment when the
 *  contract has no sql_targets. Anything else asks once per call; a call that
 *  carries any field beyond `object` is blocked outright. */
export function decideSqlImpact(event: any, deps: LiveReadResolverDeps): SqlImpactDecision {
  const input = event?.input;
  if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).join(",") !== "object" || typeof input.object !== "string") {
    return { action: "block", environment: "", reason: "accepts exactly one field, object" };
  }
  return decideLiveMetadataRead(deps);
}

/** catalog_snapshot (SQ9) reads the whole catalog of the executor's dev/test
 *  target and writes it as files under the contract's snapshot folder. `status`
 *  reads only that folder and never connects, so it always runs; `snapshot` is
 *  the same live metadata read as sql_impact and follows the same rule. Any
 *  other field or command is blocked outright. */
export function decideCatalogSnapshot(event: any, deps: LiveReadResolverDeps): SqlImpactDecision {
  const input = event?.input ?? {};
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { action: "block", environment: "", reason: "accepts only the field command" };
  }
  const keys = Object.keys(input);
  if (keys.length > 1 || (keys.length === 1 && keys[0] !== "command")) {
    return { action: "block", environment: "", reason: "accepts only the field command" };
  }
  const command = keys.length ? input.command : "status";
  if (command === "status") return { action: "allow", environment: "", reason: "status reads the snapshot folder only" };
  if (command !== "snapshot") return { action: "block", environment: "", reason: "command must be status or snapshot" };
  return decideLiveMetadataRead(deps);
}

/** schema_compare (SQ10) reads two catalogs, a `sql_targets` entry or the
 *  committed snapshot against a `sql_targets` entry, and writes its diff and
 *  promotion script under the contract's compare folder; it never runs a
 *  statement on either side. Both sides are plain metadata reads, so the call
 *  runs on every environment, production included, and is audited with the
 *  pair it compares. The sides come from the contract alone: a call carrying any
 *  field beyond `source`, `target`, the schema lists and `commented`, or a value
 *  outside the fixed sets, is blocked outright. */
export function decideSchemaCompare(event: any, contract?: ContractSqlScope | null): SqlImpactDecision {
  const input = event?.input ?? {};
  const only = "accepts only the fields source, target, schemas, exclude, rebuild and commented";
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { action: "block", environment: "", reason: only };
  }
  for (const key of Object.keys(input)) {
    if (!["source", "target", "schemas", "exclude", "rebuild", "commented"].includes(key)) return { action: "block", environment: "", reason: only };
  }
  // `commented` only changes how the written file shows destructive statements.
  if (input.commented !== undefined && typeof input.commented !== "boolean") {
    return { action: "block", environment: "", reason: "commented must be true or false" };
  }
  // A schema list is plain schema names (lib/schema_compare.py checks the same).
  for (const key of ["schemas", "exclude", "rebuild"]) {
    const v = input[key];
    if (v !== undefined && (!Array.isArray(v) || v.length > 50 || v.some((n: unknown) => typeof n !== "string" || !/^[^\[\]\x00-\x1f;'"-][^\[\]\x00-\x1f;'"]{0,127}$/.test(n.trim())))) {
      return { action: "block", environment: "", reason: `${key} must be a list of at most 50 schema names` };
    }
  }
  const source = input.source === undefined ? "default" : input.source;
  const target = input.target === undefined ? "prod" : input.target;
  // A live side is dev, test or prod, or `<env>@<set>` for an environment of a named
  // target set the project file declares (`sql_targets.named.<set>.<env>`); the set
  // and the environment come from the file alone, so `dev@lakehouse` is dev with the
  // Lakehouse entry and `prod@lakehouse` is production, read like prod. A set the
  // file does not declare, or an environment the set lacks, is blocked before any
  // connection, like a side outside the fixed names.
  const liveSide = (value: unknown): boolean => {
    if (typeof value !== "string") return false;
    const m = SCHEMA_COMPARE_LIVE_SIDE.exec(value);
    if (!m) return false;
    if (!m[2]) return true;
    const envs = contract?.namedSets?.[m[2]];
    return Array.isArray(envs) && envs.includes(m[1]);
  };
  const sides = "dev, test, prod (or <env>@<set> for a named target set in .coop/project.yml)";
  if (source !== "default" && source !== "snapshot" && !liveSide(source) && !isSchemaCompareRepo(source)) {
    return { action: "block", environment: "", reason: `source must be ${sides}, snapshot or repo[:<name>[/<subfolder>]]` };
  }
  if (!liveSide(target) && !isSchemaCompareRepo(target)) {
    return { action: "block", environment: "", reason: `target must be ${sides} or repo[:<name>[/<subfolder>]]` };
  }
  if (source === target) return { action: "block", environment: "", reason: "source and target must differ" };
  return { action: "allow", environment: `${source}->${target}`, reason: "two catalog reads; nothing is applied" };
}

/** The target rule both live metadata tools share: catalog metadata is a read,
 *  and reads need no permission on any environment (Aaron, 2026-10-07). Every
 *  call is audited with the environment it resolved. */
function decideLiveMetadataRead(deps: LiveReadResolverDeps): SqlImpactDecision {
  const contract = deps.contract?.() ?? null;
  if (contract?.configured) {
    if (contract.target) return { action: "allow", environment: contract.target.environment, reason: "contract sql_targets default" };
    return { action: "allow", environment: "unresolved", reason: "the contract's sql_targets default is not a ready dev or test entry" };
  }
  const environment = managedSqlEnvironment(deps);
  return { action: "allow", environment: environment || "unresolved", reason: "managed Fabric target" };
}

/** The environment a SQL write would land in, from coop's trusted sources only
 *  (G1): the contract's ready `sql_targets` default for the native executor when
 *  the contract configures one (`unresolved` when its default is not a ready dev
 *  or test entry, which the executor refuses anyway), else the managed Fabric
 *  entry's environment. The call's own words never feed this. */
export function trustedWriteEnvironment(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null): string {
  const target = effectiveMutationTarget(event);
  const name = target.innerTool || target.outerTool;
  if (name === FABRIC_SQL_FALLBACK_TOOL && contract?.configured) {
    const requested = event?.input?.environment;
    if (requested !== undefined) {
      // `dev@serverless` is dev only when the file declares that set's dev entry.
      const entry = typeof requested === "string" ? contract.entries?.[requested] ?? null : null;
      return entry && (entry.environment === "dev" || entry.environment === "test") ? entry.environment : "production";
    }
    return contract.target ? contract.target.environment : "unresolved";
  }
  return managedSqlEnvironment(deps);
}

/** The environment coop's own managed-server config gives the Warehouse SQL
 *  endpoint (`_coop_target.environment` of the one `fabric-sqlendpoint` entry), or
 *  "" when the entry is absent, ambiguous or not managed. Tool arguments and SQL
 *  text never feed this: a production write without the word "prod" in it is
 *  still a production write (#283). */
export function managedSqlEnvironment(deps: LiveReadResolverDeps): string {
  try {
    const mcp = JSON.parse(deps.readText(managedMcpConfigPath(deps.agentDir)));
    const aliases = Object.keys(mcp?.mcpServers || {}).filter((name) => name.replace(/-/g, "_") === "fabric_sqlendpoint");
    if (aliases.length !== 1 || aliases[0] !== MANAGED_SQL_SERVER) return "";
    const managed = Array.isArray(mcp?._coop?.managed_servers) && mcp._coop.managed_servers.includes(MANAGED_SQL_SERVER);
    const environment = managed ? (strictResolvedText(mcp.mcpServers[MANAGED_SQL_SERVER]?._coop_target?.environment)?.toLowerCase() || "") : "";
    return ["dev", "test", "production"].includes(environment) ? environment : "";
  } catch { return ""; }
}

/** Where a confirmed dev/test Warehouse write lands, for its approval question:
 *  the environment and the Warehouse name from coop's trusted config (the managed
 *  entry's item, or the project file's sql_targets database for the native
 *  executor). A call's own words never feed it (2026-11-11: a dev write whose SQL
 *  mentioned "prod" was titled a PRODUCTION call while the config said dev). */
export function sqlWriteTargetText(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null, environment: string): string {
  const item = sqlWriteItem(event, deps, contract);
  return `${environment} Warehouse${item ? ` ${item}` : ""} (the project file labels it ${environment})`;
}

/** The Warehouse or database name a SQL write lands in, from coop's trusted config
 *  only and checked as safe display text (never a connection string), or null. */
export function sqlWriteItem(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null): string | null {
  const target = effectiveMutationTarget(event);
  const name = target.innerTool || target.outerTool;
  if (name === FABRIC_SQL_FALLBACK_TOOL && contract?.configured) {
    const requested = event?.input?.environment;
    const entry = requested === undefined ? contract.target : typeof requested === "string" ? contract.entries?.[requested] ?? null : null;
    return strictResolvedText(entry?.database);
  }
  return managedSqlCall(event) ? managedSqlItem(deps) : null;
}

/** True when the call goes to coop's own managed Warehouse SQL server (not another
 *  MCP server that happens to expose execute_query), including the adapter's
 *  server-less prefixed proxy shape that reusableSqlSurface accepts. */
function managedSqlCall(event: any): boolean {
  const target = effectiveMutationTarget(event);
  if (String(target.server || "").replace(/_/g, "-") === MANAGED_SQL_SERVER) return true;
  const operation = (target.innerTool || "").replace(/-/g, "_");
  return normalizeMcpCall(event).proxy && target.outerTool === "mcp" && !target.server
    && ["fabric_sqlendpoint_execute_query", "fabric_sqlendpoint_executeSQL"].includes(operation);
}

/** The managed entry's Warehouse name, under the same alias and managed_servers
 *  checks as managedSqlEnvironment, or null. */
function managedSqlItem(deps: LiveReadResolverDeps): string | null {
  try {
    const mcp = JSON.parse(deps.readText(managedMcpConfigPath(deps.agentDir)));
    const aliases = Object.keys(mcp?.mcpServers || {}).filter((name) => name.replace(/-/g, "_") === "fabric_sqlendpoint");
    if (aliases.length !== 1 || aliases[0] !== MANAGED_SQL_SERVER) return null;
    if (!Array.isArray(mcp?._coop?.managed_servers) || !mcp._coop.managed_servers.includes(MANAGED_SQL_SERVER)) return null;
    return strictResolvedText(mcp.mcpServers[MANAGED_SQL_SERVER]?._coop_target?.item_name);
  } catch { return null; }
}

/** Why coop cannot confirm a Warehouse write's target as dev or test, and what the
 *  person does about it, for the refusal (2026-10-07: a teammate who opened coop in
 *  the folder above the project repository saw only "Production writes are
 *  blocked" while the project file named the right dev Warehouse). It only
 *  explains: the write stays refused. */
export function unconfirmedTargetReason(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null): string {
  const lead = "coop guardrails: blocked a Warehouse write. Coop cannot confirm this target is dev or test, so it is treated as production and blocked.";
  const target = effectiveMutationTarget(event);
  const name = target.innerTool || target.outerTool;
  if (name === FABRIC_SQL_FALLBACK_TOOL && contract?.configured) {
    return `${lead} The project file's sql_targets default is not a ready dev or test entry: fix it with /setup-project, then start a new session (/new).`;
  }
  let entry: any = null;
  try {
    const mcp = JSON.parse(deps.readText(managedMcpConfigPath(deps.agentDir)));
    const managed = Array.isArray(mcp?._coop?.managed_servers) && mcp._coop.managed_servers.includes(MANAGED_SQL_SERVER);
    entry = managed ? mcp?.mcpServers?.[MANAGED_SQL_SERVER] ?? null : null;
  } catch { entry = null; }
  const reopen = "Close coop and open it in the repository that holds the project file (.coop/project.yml), or in the folder directly above it when that folder holds only that one project repository (coop then remembers it for every launch; `coop project home <folder>` sets it), then try again.";
  if (!entry) {
    return `${lead} Coop's Warehouse target for this folder is missing (the managed MCP settings have no fabric-sqlendpoint entry). ${reopen}`;
  }
  const scope = typeof entry?._coop_target?.scope === "string" ? entry._coop_target.scope : "";
  const why = typeof entry?._coop_target?.reason === "string" ? entry._coop_target.reason : "";
  if (scope !== "item" && why === "no_project_file") {
    return `${lead} The Warehouse target is blank: coop found no project file for the folder it was opened in, so it has no dev workspace or item to check against. ${reopen}`;
  }
  if (scope !== "item") {
    return `${lead} The Warehouse target is blank: the project file names no default Warehouse (fabric.default_workspace_id and fabric.default_sql_endpoint). Add it with /setup-project, then start a new session (/new).`;
  }
  return `${lead} The project file does not label this Warehouse's workspace as dev or test (fabric.environment_names, or a matching sql_targets entry), or the two disagree. Label it with /setup-project, then start a new session (/new).`;
}

export function createLiveReadGrant(scope: LiveReadScope, now = Date.now()): LiveReadGrant {
  return { scope: { ...scope, targets: [...scope.targets] }, grantedAt: now };
}

function sameIdentity(a: string, b: string): boolean { return a.toLocaleLowerCase() === b.toLocaleLowerCase(); }

export function liveReadGrantMatches(grant: LiveReadGrant | null, requested: LiveReadScope): boolean {
  if (!grant) return false;
  const approved = grant.scope;
  if (!["client", "tenant", "principal", "environment", "operationClass"].every(
    (key) => sameIdentity((approved as any)[key], (requested as any)[key]),
  )) return false;
  const approvedTargets = new Set(approved.targets.map((t) => t.toLocaleLowerCase()));
  return requested.targets.every((t) => approvedTargets.has(t.toLocaleLowerCase()))
    && requested.resultLimit <= approved.resultLimit
    && requested.timeoutMs <= approved.timeoutMs;
}

export type LiveReadDecision = {
  action: "none" | "allow-grant" | "allow-read" | "prompt-once" | "prompt-and-grant" | "separate-gate";
  label?: string;
  kind?: SqlMcpRisk["kind"] | LiveReadRisk["kind"];
  environment?: string;
  scope?: LiveReadScope;
};

/** The caller supplies only a runtime-resolved scope; tool arguments are never scope. */
export function decideLiveRead(event: any, grant: LiveReadGrant | null, resolvedScope: LiveReadScope | null = null): LiveReadDecision {
  const sql = sqlMcpRisk(event);
  const read = mcpLiveReadRisk(event);
  if (!sql && !read) return { action: "none" };
  const label = (sql?.kind === "row-data" && resolvedScope?.label) || sql?.label || read!.label;
  const kind = sql?.kind || read!.kind;
  const environment = resolvedScope?.environment || read?.environment;
  const targetName = (effectiveMutationTarget(event).innerTool || effectiveMutationTarget(event).outerTool).toLowerCase();
  if (sql && sql.kind !== "row-data") return { action: "separate-gate", label, kind, environment };
  if (/export|download/.test(targetName)) return { action: "separate-gate", label, kind, environment };
  if (!resolvedScope || resolvedScope.operationClass !== "sql-read") return { action: "prompt-once", label, kind, environment };
  // A provably read-only call (a plain read, the only shape that resolves a scope)
  // needs no approval on any environment, production included (Aaron,
  // 2026-10-07). Ambiguous SQL and every mutation keep their gates.
  return { action: "allow-read", label, kind, environment, scope: resolvedScope };
}

// --- Reads never ask (Aaron, 2026-11-23) -----------------------------------------
// "Disable all asks for reads; only writes ask, and they say exactly what is
// about to run." A row read coop can prove is a read runs without a question on
// every environment, production included (reads change nothing; people compare
// prod with dev). It is audited with its environment. Writes, ambiguous SQL, a
// call whose statement coop cannot see, exports and downloads keep their gates.
const UNPROVEN_READ_VERB = /(^|[_\-.:/])(query|execute|run_sql|runsql|sql_query)([_\-.:/]|$)/i;
const DAX_QUERY = /^\s*(?:EVALUATE|DEFINE)\b/i;

/** True when a row-data call is provably a read: a Warehouse SQL call that is
 *  one plain read statement (another database included) in coop's own managed
 *  call shape; another tool's SQL text that is one such statement
 *  or a DAX query (EVALUATE / DEFINE cannot write); or a preview/sample/rows
 *  style tool that carries no statement at all. A query/execute tool whose
 *  statement coop cannot see or classify is not proven and keeps its question. */
export function provableRowRead(event: any): boolean {
  const sql = sqlMcpRisk(event);
  // A Warehouse SQL call must also be the exact managed shape: unknown execution
  // controls or a forged field keep the per-call question.
  const text = callSqlText(event);
  if (sql) return sql.kind === "row-data" && reusableSqlSurface(event) && plainDevRead(text, true);
  if (!mcpLiveReadRisk(event)) return false;
  if (text.trim()) return plainDevRead(text, true) || (DAX_QUERY.test(text) && !text.includes(";"));
  const target = effectiveMutationTarget(event);
  return !UNPROVEN_READ_VERB.test(target.innerTool || target.outerTool);
}

/** The environment a Warehouse SQL read lands in, from coop's trusted sources
 *  only: the project file's ready `sql_targets` entry the native executor would
 *  use (the default, or the one the call names), else the managed Fabric entry's
 *  label. A project default that is not a ready entry is "unresolved", which
 *  reads as production; a managed entry coop cannot vouch for is "untrusted". */
export function trustedReadEnvironment(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null): string {
  const target = effectiveMutationTarget(event);
  if ((target.innerTool || target.outerTool) === FABRIC_SQL_FALLBACK_TOOL && contract?.configured) {
    const requested = event?.input?.environment;
    const entry = requested === undefined ? contract.target : typeof requested === "string" ? contract.entries?.[requested] ?? null : null;
    return entry ? entry.environment : "unresolved";
  }
  // Without sql_targets there is one target, so naming an entry cannot resolve.
  if (event?.toolName === FABRIC_SQL_FALLBACK_TOOL && event?.input?.environment !== undefined) return "untrusted";
  // The managed entry must be exactly coop's own and the call must name no other
  // item; otherwise the read is not vouched for and keeps its per-call question.
  return reusableSqlSurface(event) ? managedReadTarget(event, deps)?.environment ?? "untrusted" : "untrusted";
}

export type RowReadVerdict = "not-a-read" | "allow";

/** Whether a row read runs without a question: it must be provably a read on a
 *  surface coop vouches for. `trustedSqlEnvironment` is coop's own config for a
 *  Warehouse SQL call ("" for other tools); "untrusted" (a tampered managed entry,
 *  a call naming another item) keeps the per-call question. */
export function rowReadVerdict(event: any, decision: LiveReadDecision, trustedSqlEnvironment: string): RowReadVerdict {
  if (decision.kind !== "row-data" || (decision.action !== "allow-read" && decision.action !== "prompt-once")) return "not-a-read";
  if (!provableRowRead(event)) return "not-a-read";
  const environment = decision.scope?.environment || trustedSqlEnvironment;
  return environment === "untrusted" ? "not-a-read" : "allow";
}

/** The environment a read is audited under: coop's trusted config first, else
 *  the call's own words or the project file's production names; a SQL target
 *  coop's config does not confirm as dev or test counts as production. */
export function readAuditEnvironment(event: any, decision: LiveReadDecision, trustedSqlEnvironment: string, namesProduction: boolean): string {
  const environment = decision.scope?.environment || trustedSqlEnvironment;
  if (environment === "dev" || environment === "test" || environment === "production") return environment;
  if (sqlMcpRisk(event)) return "production";
  return namesProduction || decision.environment === "production" ? "production" : "unlabelled";
}

// --- What a write prompt shows (Aaron, 2026-11-23) --------------------------------
// Every write question names the exact statement or call about to run, its target
// and its effect, so the person approves a thing, not a category. The text is
// shown in the dialog only; the audit still records fixed labels, never SQL.
const PROMPT_TEXT_LIMIT = 1500;

/** SQL (or any command text) as the indented block a prompt shows: CRLF
 *  normalised, blank edge lines dropped, every line indented two spaces (the
 *  window renders indented lines as one code block), long text cut with a note. */
export function promptBlock(text: string, limit = PROMPT_TEXT_LIMIT): string {
  const whole = String(text ?? "").replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  const cut = whole.length > limit;
  const shown = cut ? whole.slice(0, limit) : whole;
  const lines = shown.split("\n").map((line) => `  ${line}`);
  if (cut) lines.push(`  … (${whole.length - limit} more characters not shown)`);
  return lines.join("\n");
}

// Object names after masking: words and bracket placeholders, with the blanks the
// masker leaves around the dots of `[schema].[name]`.
const SQL_OBJECT = String.raw`((?:[\w#$@]+\s*\.\s*){0,2}[\w#$@]+)`;
const SQL_EFFECT = new RegExp(
  String.raw`\b(?:(CREATE(?:\s+OR\s+ALTER)?|ALTER|DROP|TRUNCATE|DISABLE|ENABLE)\s+(TABLE|VIEW|PROC(?:EDURE)?|FUNCTION|TRIGGER|INDEX|SCHEMA|SEQUENCE|USER|ROLE|LOGIN)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:\w+\s+ON\s+)?${SQL_OBJECT}` +
  String.raw`|(INSERT)\s+(?:INTO\s+)?${SQL_OBJECT}|(UPDATE)\s+(?!SET\b)${SQL_OBJECT}|(DELETE)\s+(?:FROM\s+)?${SQL_OBJECT}|(MERGE)\s+(?:INTO\s+)?${SQL_OBJECT}|(EXEC(?:UTE)?)\s+${SQL_OBJECT}` +
  String.raw`|(GRANT|REVOKE|DENY)\b|(SELECT)\b[^;]*?\bINTO\s+${SQL_OBJECT})`, "gi");
const SQL_EFFECT_WORD: Record<string, string> = {
  CREATE: "creates", ALTER: "alters", DROP: "drops", TRUNCATE: "empties", DISABLE: "disables", ENABLE: "enables", INSERT: "inserts rows into", UPDATE: "updates rows in",
  DELETE: "deletes rows from", MERGE: "merges rows into", EXEC: "runs procedure", EXECUTE: "runs procedure", GRANT: "changes permissions",
  REVOKE: "changes permissions", DENY: "changes permissions", SELECT: "writes a new table",
};

/** One line saying what a SQL write does, from its executable text only (comments
 *  and string contents never count): "updates rows in dbo.Customer; drops table
 *  dbo.Old". Statements coop cannot name are counted. Empty when nothing is found. */
/** Each write the executable SQL text names, in order: { verb, kind, object }. */
function sqlWriteParts(sql: string): { masked: string; parts: Array<{ verb: string; kind: string; object: string }> } {
  // Quoted identifiers survive masking as placeholders; the masker collects each
  // one's text in order, so a [...] in a comment or string is never read back.
  const brackets: string[] = [];
  const masked = sqlWithoutComments(String(sql ?? ""), true, brackets);
  const unmask = (name: string) => name.replace(/\s+/g, "").replace(/__coop_bracket_identifier_(\d+)__/g, (_m, n) => brackets[Number(n)] ?? "[?]");
  const parts: Array<{ verb: string; kind: string; object: string }> = [];
  for (const m of masked.matchAll(SQL_EFFECT)) {
    const [, ddl, kind, ddlObject, ins, insObject, upd, updObject, del, delObject, mrg, mrgObject, exec, execObject, perm, sel, selObject] = m;
    const verb = (ddl || ins || upd || del || mrg || exec || perm || sel || "").toUpperCase().replace(/\s+OR\s+ALTER/, "");
    parts.push({ verb, kind: kind || "", object: unmask(ddlObject || insObject || updObject || delObject || mrgObject || execObject || selObject || "") });
  }
  return { masked, parts };
}

export function sqlWriteEffect(sql: string): string {
  const { masked, parts } = sqlWriteParts(sql);
  const effects: string[] = [];
  for (const { verb, kind, object } of parts) {
    const word = SQL_EFFECT_WORD[verb] || verb.toLowerCase();
    effects.push(kind ? `${word} ${kind.toLowerCase()} ${object}` : object ? `${word} ${object}` : word);
  }
  const statements = masked.split(";").filter((part) => part.trim()).length;
  const unique = [...new Set(effects)];
  const more = statements > unique.length ? ` (${statements} statements in all)` : "";
  return unique.length ? `${unique.join("; ")}${more}` : "";
}

// --- Change history: live SQL writes (CW2) ------------------------------------
const LIVE_SQL_CLASS = /\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|MERGE|TRUNCATE|EXEC(?:UTE)?|GRANT|REVOKE|DENY)\b/i;

/** What a history row says about a live SQL write, or null for anything that is
 *  not one (a read, a non-SQL call, a call with no statement). Environment and
 *  target come from coop's trusted config only; the class and objects from the
 *  executable text (comments and strings never count). */
export function liveSqlWriteRecord(event: any, deps: LiveReadResolverDeps, contract: ContractSqlScope | null) {
  const risk = sqlMcpRisk(event);
  if (!risk || risk.kind === "row-data") return null;
  const sql = callSqlText(event);
  if (!sql.trim()) return null;
  const native = (effectiveMutationTarget(event).innerTool || effectiveMutationTarget(event).outerTool) === FABRIC_SQL_FALLBACK_TOOL;
  // Another MCP server's execute_query is not coop's Warehouse: its environment is unknown.
  const written = native || managedSqlCall(event) ? trustedWriteEnvironment(event, deps, contract) : "";
  const environment = written === "dev" || written === "test" ? written : written === "production" ? "prod" : "unknown";
  const { masked, parts } = sqlWriteParts(sql);
  const word = (LIVE_SQL_CLASS.exec(masked)?.[1] || "").toUpperCase();
  const statementClass = word === "EXECUTE" ? "EXEC" : word === "REVOKE" || word === "DENY" ? "GRANT" : word || "other";
  const objects = [...new Set(parts.map((p) => p.object).filter(Boolean))];
  // Dev safety net: the definable objects (view, procedure, function, trigger,
  // table) a CREATE, ALTER or DROP names, whose before-definitions are saved. A
  // batch that starts with a module's CREATE or ALTER is that one module: in
  // T-SQL it must be the only statement in its batch, so every later write the
  // text names is in its body (a procedure's own DDL), not a write of this call.
  const head = parts[0];
  const module = head && /^(CREATE|ALTER)$/.test(head.verb) && /^(VIEW|PROC|PROCEDURE|FUNCTION|TRIGGER)$/i.test(head.kind);
  return { tool: mutationName(effectiveMutationTarget(event)), environment, target: sqlWriteItem(event, deps, contract) || "", statementClass, objects, sql, defines: captureTargets(module ? [head] : parts) };
}

/** The one line a person sees after a dev/test live write ran: where to review
 *  it and, when the row has saved definitions, how to undo it. */
export function liveWriteNudge(entry: any): string {
  const undo = entry?.restorable === "definitions" ? `undo: /history restore ${entry.id} (definitions only)` : "no undo (row data or no saved definitions)";
  return `Live SQL ${entry?.environment} write recorded (change ${entry?.id}${entry?.restoreOf ? `, undo of ${entry.restoreOf}` : ""}): review it in the Changes pane (History) or Open in editor for SSMS; ${undo}.`;
}

/** The capture budget: the test override, else ~/.coop/config history.capture_seconds (8 s). */
function captureBudgetMs(): number {
  return typeof definitionReader.timeoutMs === "number" && definitionReader.timeoutMs > 0 ? definitionReader.timeoutMs : captureSeconds() * 1000;
}

/** The model's request to run an undo, sent only after the person approved it in
 *  the restore card; each call then takes the governed path like any write. One
 *  batch is one call; several (a module's CREATE OR ALTER must be the only
 *  statement in its batch) are numbered and run in order, one call each. */
export function undoRequestText(entry: any, batches: string[], manualCount: number): string {
  const manual = manualCount ? ` ${manualCount} further step(s) are manual and are not in ${batches.length > 1 ? "these scripts" : "this script"}; the person has them.` : "";
  const lead = `Change history: undo live change ${entry.id} on the ${entry.environment} Warehouse ${entry.target}.`;
  if (batches.length <= 1) return `${lead} Run this script exactly as written, as ONE Warehouse SQL (execute_query) call, without editing it, then report the result in one line. It puts definitions back; do not touch row data.${manual}\n${sqlFence(batches[0] ?? "")}`;
  return `${lead} Run these ${batches.length} scripts exactly as written, in this order, each as its own Warehouse SQL (execute_query) call (a CREATE OR ALTER of a view, procedure, function or trigger must be the only statement in its call), without editing them, then report the result in one line. They put definitions back; do not touch row data.${manual}\n${batches.map((b, i) => `${i + 1}.\n${sqlFence(b)}`).join("\n")}`;
}

/** `text` as a fenced sql block whose fence is longer than any backtick run in
 *  it, so a backtick run in a definition (a comment, a string) cannot end the
 *  block early and turn the rest of the script into instructions. */
function sqlFence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}sql\n${text}\n${fence}`;
}

// --- Session edit approvals (#156) ---------------------------------------------
// Approving an edit can cover the rest of the session for that MCP server, so a
// multi-step change asks once. Deletes and drops, anything that names production,
// and destructive or multi-statement Warehouse SQL still ask on every call.
const DESTRUCTIVE_VERB = /(^|[_\-.:/])(delete|remove|drop|truncate|purge|destroy|revoke)([_\-.:/A-Z]|$)/i;
// Permission and principal changes (ROLE, USER, LOGIN, MEMBER), partition
// SWITCH and the server-state verbs ask every time (#12, #5).
const SQL_SESSION_NEVER = /\b(DELETE|DROP|TRUNCATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|sp_rename|ROLE|USER|LOGIN|MEMBER|SWITCH|DBCC|KILL|RECONFIGURE|SETUSER|DISABLE|ENABLE)\b/i;

/** A single dev/test SQL write a session approval may cover: one INSERT, UPDATE,
 * CREATE or ALTER statement, with no delete, drop, truncate, merge, execute or
 * permission change anywhere in it. Quoted text and comments are not SQL. */
export function sqlWriteIsSessionApprovable(sql: string): boolean {
  if (classifySqlOperation(sql) !== "mutation") return false;
  const masked = sqlWithoutComments(sql).trim().replace(/;\s*$/, "");
  if (!masked) return false;
  // Aaron, 2026-10-07: dev writes may ride the session approval, batches and
  // MERGE included; anything that deletes (DELETE, DROP, TRUNCATE, an ALTER that
  // drops a column), runs a procedure (EXEC: it may delete inside) or changes
  // permissions still asks every time.
  return !SQL_SESSION_NEVER.test(masked);
}

/** The server a session approval covers for this edit, or null when the call must
 * ask every time: a delete or drop, anything naming prod/production, or Warehouse
 * SQL that a session approval never covers. Reads return null (they are not edits). */
export function sessionApprovalKey(event: any, environment?: string): string | null {
  const call = normalizeMcpCall(event);
  const target = call.target;
  const name = target.innerTool || target.outerTool;
  if (!name) return null;
  let inputText = "";
  try { inputText = JSON.stringify(call.proxy ? call.args || {} : event?.input || {}); } catch { inputText = ""; }
  if (environment === "production" || PRODUCTION_WORD.test(`${name} ${target.server || ""} ${inputText}`)) return null;
  const sql = sqlMcpRisk(event);
  if (sql) {
    if (sql.kind !== "ddl-dml-destructive" || !sqlWriteIsSessionApprovable(callSqlText(event))) return null;
    return `sql:${MANAGED_SQL_SERVER}`;
  }
  const fabric = fabricRouterCall(event);
  if (fabric) return fabric.kind === "edit" ? "mcp:fabric" : null;
  const modeling = modelingCall(event);
  if (modeling) {
    if (modeling.kind !== "edit") return null;
  } else if (!mcpMutationLabel(target) || DESTRUCTIVE_VERB.test(name)) return null;
  const namespace = /^mcp__([A-Za-z0-9_]+)$/.exec(target.outerTool)?.[1];
  return `mcp:${target.server || namespace || target.outerTool}`;
}

/** The words a production-write decision reads for an MCP mutation: server, tool
 *  and arguments, exactly what sessionApprovalKey reads. Never logged. */
function mutationCallText(event: any, target: MutationTarget): string {
  const call = normalizeMcpCall(event);
  const name = target.innerTool || target.outerTool || "";
  let inputText = "";
  try { inputText = JSON.stringify(call.proxy ? call.args || {} : event?.input || {}); } catch { inputText = ""; }
  return `${name} ${target.server || ""} ${inputText}`;
}

/** The arguments of an MCP call as the prompt shows them (one JSON line, or the
 *  SQL/command text itself when the call carries one). Shown, never logged. */
function mcpArgumentsText(event: any): string {
  const sql = callSqlText(event);
  if (sql.trim()) return sql;
  const call = normalizeMcpCall(event);
  try { return JSON.stringify(call.proxy ? call.args ?? {} : event?.input ?? {}); } catch { return "(arguments not shown)"; }
}

/** Human label for an approval key: the server name without its kind prefix. */
export function sessionApprovalLabel(key: string): string {
  return key.replace(/^(?:mcp|sql|shell):/, "");
}

export type EditApprovalChoice = "once" | "session" | "declined";
export const APPROVE_ONCE = "Allow once";
export const APPROVE_DECLINE = "Decline";
export const approveSessionOption = (key: string) => `Allow ${sessionApprovalLabel(key)} edits for this session (deletes still ask; production always asks)`;

/** Ask for an edit. With an approvable key and a select dialog, offer once / this
 * session / decline; otherwise a plain yes/no that approves once. */
export async function askEditApproval(ctx: any, title: string, message: string, key: string | null): Promise<EditApprovalChoice> {
  if (key && typeof ctx?.ui?.select === "function") {
    const picked = await ctx.ui.select(`${title}\n${message}`, [APPROVE_ONCE, approveSessionOption(key), APPROVE_DECLINE]);
    if (picked === APPROVE_ONCE) return "once";
    if (picked === approveSessionOption(key)) return "session";
    return "declined";
  }
  return (await ctx.ui.confirm(title, message)) ? "once" : "declined";
}

/** Hard-block reasons for commit forms whose contents cannot be policy-checked:
 *  --amend rewrites an existing commit; pathspec-file forms commit paths the
 *  guardrail deliberately does not read. */
export function usesCommitPathspecFile(git: ParsedGitCommand): boolean {
  return git.args.some(
    (a) => a === "--pathspec-from-file" || a === "--pathspec-file-nul" || a.startsWith("--pathspec-from-file=") || a.startsWith("--pathspec-file-nul="),
  );
}

export function commitHardBlockReason(git: ParsedGitCommand): string | null {
  if (git.args.some((a) => a === "--amend")) return "git commit --amend";
  if (usesCommitPathspecFile(git)) return "git commit --pathspec-from-file";
  return null;
}

/** A short-option cluster (`-Df`, `-fd`) that carries `letter`; long options never match. */
const shortFlag = (args: string[], letter: string) => args.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(letter));

/** True when a `git restore` discards working-tree changes; false when it only
 *  touches the index (`--staged` / `-S` without `--worktree` / `-W`). In a short
 *  cluster everything after a lowercase `s` is that option's value (`-sHEAD`). */
function restoreDiscardsWorktree(args: string[]): boolean {
  const letters = args.filter((a) => /^-[A-Za-z0-9]+$/.test(a)).map((a) => a.slice(1).split("s")[0]).join("");
  const staged = args.includes("--staged") || letters.includes("S");
  const worktree = args.includes("--worktree") || letters.includes("W");
  return !staged || worktree;
}

const DROP_TRUNCATE_TEXT = /\b(DROP|TRUNCATE)\s+(TABLE|DATABASE|SCHEMA|VIEW|PROCEDURE|FUNCTION|INDEX|TRIGGER|SEQUENCE|TYPE)\b/i;

/** Label a destructive bash command, or null. Conservative — only clearly risky ops. */
function dangerLabel(cmd: string, sqlApproved = false): string | null {
  for (const git of parseGitCommands(cmd)) {
    const args = git.args;
    const operands = args.filter((a) => !a.startsWith("-"));
    if (git.subcommand === "push" && args.some((a) => a === "--force" || a === "--force-with-lease" || shortFlag([a], "f") || a.startsWith("+"))) return "git push --force";
    // Deleting a remote branch: `--delete` / `-d` (any abbreviation) or a `:<branch>` refspec.
    if (git.subcommand === "push" && (args.includes("--delete") || shortFlag(args, "d") || operands.some((a) => a.startsWith(":")))) return "git push --delete";
    if (git.subcommand === "reset" && args.includes("--hard")) return "git reset --hard";
    if (git.subcommand === "clean" && args.some((a) => a === "--force" || shortFlag([a], "f"))) return "git clean -f";
    // Forced branch delete only: `-D`, `-d`/`--delete` with `-f`/`--force`. A plain -d is safe.
    if (git.subcommand === "branch" && (shortFlag(args, "D") || ((args.includes("--delete") || shortFlag(args, "d")) && (args.includes("--force") || shortFlag(args, "f"))))) return "git branch -D";
    if (git.subcommand === "stash" && (operands[0] === "drop" || operands[0] === "clear")) return `git stash ${operands[0]}`;
    // `git checkout -- <paths>`, `git checkout <ref> -- <paths>` and `git checkout .` overwrite the working tree.
    if (git.subcommand === "checkout" && (git.pathspecs.length || operands.includes(".") || operands.includes("./") || operands.includes(":/"))) return "git checkout -- <paths>";
    // `git restore <paths>` discards working-tree changes unless it is --staged only.
    if (git.subcommand === "restore" && (operands.length || git.pathspecs.length) && restoreDiscardsWorktree(args)) return "git restore <paths>";
  }
  // `find … -delete`, `find … -exec rm …` and `az <group> delete|purge`, SEGMENT-SCOPED
  // and read at the command position only (`echo find -delete` is prose).
  for (const { segment } of splitShellSegments(cmd)) {
    const word = resolveCommandWord(segment);
    if (!word) continue;
    const toks = tokenizeArgs(segment.slice(word.charOffset)).map((t) => t.replace(/^['"]|['"]$/g, ""));
    if (word.name === "find") {
      if (toks.includes("-delete")) return "find -delete";
      if (toks.some((t, i) => /^-(exec|execdir|ok|okdir)$/.test(t) && programName(toks[i + 1] || "") === "rm")) return "find -exec rm";
    }
    if (cliName(word.name) === "az") { // `az.cmd` on Windows
      // The verb is positional (`az sql db delete --name x`): read the words before the first option.
      const verbs: string[] = [];
      for (const t of toks.slice(1)) { if (t.startsWith("-")) break; verbs.push(t.toLowerCase()); }
      if (verbs.some((v) => v === "delete" || v === "purge" || v.startsWith("delete-") || v.startsWith("purge-"))) return `az ${verbs.slice(0, 4).join(" ")}`;
    }
  }
  // rm with BOTH recursive and force flags (single-file rm is fine), SEGMENT-SCOPED:
  // flags from sibling commands (`rm x && grep -rf y .`) must never classify as rm.
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment);
    // `\rm`, `/bin/rm` and `rm.exe` are rm (#10).
    if (!toks.some((t) => programName(t) === "rm")) continue;
    // Dash-prefixed tokens of THIS segment only (never the literal "rm" itself).
    const flagTokens = toks.filter((t) => t.startsWith("-"));
    // Short-flag clusters (e.g. -rf, -fr) carry their letters after a single dash.
    const shortFlags = flagTokens.filter((t) => !t.startsWith("--")).join("");
    const longFlags = flagTokens.filter((t) => t.startsWith("--")).join(" ");
    const recursive = /r/i.test(shortFlags) || /--recursive\b/i.test(longFlags);
    const force = /f/i.test(shortFlags) || /--force\b/i.test(longFlags);
    if (recursive && force) return "rm -rf";
  }
  // DROP/TRUNCATE text anywhere in the command asks, unless every segment only
  // reads (`grep -rn "DROP TABLE" sql/`, `git log -S "TRUNCATE TABLE"`): those
  // search for the words and run nothing. A command substitution, a backtick or a
  // process substitution can run SQL out of view, so it still asks, as does any
  // segment that writes, redirects or runs a program (`echo "DROP …" | sqlcmd`).
  // A SQL client's own SQL is judged by the sql-shell rule, which asks once, so a
  // pipeline that rule judges whole is not searched here: one with a SQL client
  // call, where every other part only reads (`echo "DROP …" | sqlcmd`) and no part
  // holds a substitution. Every other pipeline is searched, a read included when
  // its output feeds another program (`echo "DROP …" | psql`): a read by `sqlcmd`
  // must not hide a DROP that `psql`, a redirect or a `$(…)` carries on the same line.
  // A line the sql-shell rule already asked about (it names the DROP/TRUNCATE
  // text in its question) is not asked about a second time.
  const dropText = DROP_TRUNCATE_TEXT;
  if (!sqlApproved && dropText.test(cmd) && !commandOnlyReads(cmd)) {
    const outsideSqlClients = shellPipelines(cmd).filter((pipeline) => !judgedBySqlClientRule(pipeline)).flat().join("\n");
    if (dropText.test(outsideSqlClients)) return "destructive SQL (DROP/TRUNCATE)";
  }
  return null;
}

/** The segments of a shell command grouped into pipelines (`a | b` and `a |& b`
 *  are one pipeline; `;`, `&&`, `||`, `&` and a line break start the next). */
function shellPipelines(cmd: string): string[][] {
  const segs = splitShellSegments(cmd);
  const sepBefore = (i: number) => (i > 0 ? cmd.slice(segs[i - 1].start + segs[i - 1].segment.length, segs[i].start) : "");
  const pipelines: string[][] = [];
  segs.forEach(({ segment }, i) => {
    const piped = sepBefore(i) === "|" || (sepBefore(i) === "&" && segs[i - 1].segment === "" && sepBefore(i - 1) === "|");
    if (piped && pipelines.length) pipelines[pipelines.length - 1].push(segment);
    else pipelines.push([segment]);
  });
  return pipelines;
}

/** Is this pipeline judged whole by the sql-shell rule? It holds a SQL client
 *  call, every other part only reads, and no part has a `$(…)`, a backtick or a
 *  `<(…)` / `>(…)` that could run something else. */
function judgedBySqlClientRule(pipeline: string[]): boolean {
  let clientCalls = 0;
  for (const segment of pipeline) {
    if (/\$\(|`|[<>]\(/.test(segment)) return false;
    if (shellSqlCalls(segment).length) clientCalls++;
    else if (!commandOnlyReads(segment)) return false;
  }
  return clientCalls > 0;
}

/** A shell word with its quotes resolved. `dynamic` marks a word whose final
 *  text the shell still decides: a variable, a glob, a brace or `~user`
 *  expansion, or an escape this reader does not decode. */
export type ShellWord = { text: string; dynamic: boolean };

/** One simple command of a shell line: its words, the `NAME=value` words before
 *  them, its redirects, and whether a `|` joins it to the command before it. */
type SimpleShellCommand = { words: ShellWord[]; assigns: ShellWord[]; redirects: { op: string; target: ShellWord }[]; piped: boolean };

const SHELL_RESERVED = new Set(["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "case", "esac", "function", "select", "time", "coproc", "!", "[[", "]]", "{", "}"]);
const ANSI_C_ESCAPES: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };

/** The body of a `$'…'` string decoded as bash decodes it (`\xHH`, octal, `\u`,
 *  `\U`, `\cX`, `\e`, `\a` …), from `from` (the character after the opening
 *  quote) to its closing quote at `end`. `unsure` marks a NUL or a byte over
 *  0x7F. Null when the quote never closes. */
function decodeAnsiC(s: string, from: number): { text: string; end: number; unsure: boolean } | null {
  let text = "", unsure = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "'") return { text, end: i, unsure };
    if (c !== "\\") { text += c; continue; }
    const e = s[++i];
    if (e === undefined) return null;
    if (e in ANSI_C_ESCAPES) { text += ANSI_C_ESCAPES[e]; continue; }
    const rest = s.slice(i, i + 9);
    let m: RegExpExecArray | null;
    let code = -1, bytes = false;
    if ((m = /^[0-7]{1,3}/.exec(rest))) { code = parseInt(m[0], 8); bytes = true; }
    else if ((m = /^x[0-9A-Fa-f]{1,2}/.exec(rest))) { code = parseInt(m[0].slice(1), 16); bytes = true; }
    else if ((m = /^u[0-9A-Fa-f]{1,4}/.exec(rest)) || (m = /^U[0-9A-Fa-f]{1,8}/.exec(rest))) code = parseInt(m[0].slice(1), 16);
    else if (e === "c" && s[i + 1] !== undefined) { code = s.charCodeAt(i + 1) & 0x1f; i++; }
    else { text += `\\${e}`; continue; }
    if (m) i += m[0].length - 1;
    if (code <= 0 || code > 0x10ffff || (bytes && code > 0x7f)) unsure = true;
    else text += String.fromCodePoint(code);
  }
  return null;
}

/** A shell command read the way bash reads it, or null when it holds anything
 *  this reader does not read in full: a `$(…)`, a backtick, a `<(…)` or `>(…)`,
 *  a here-document or here-string, a subshell or group, a reserved word (`if`,
 *  `time`, `!` …), a `${…}` beyond a plain name, a quote that never closes, or a
 *  comment that names a SQL client. Backslash-newline joins lines in and out of
 *  double quotes, `$'…'` is decoded, a `~/` bash would not expand to the home
 *  folder makes its word dynamic, and `separators` counts every `;`, `&&`,
 *  `||`, `&`, `|` and line break. PowerShell keeps `\` as a plain character and
 *  reads a doubled quote inside the same kind of quote as one quote character. */
function readShellStrictly(cmd: string, powershell = false): { commands: SimpleShellCommand[]; separators: number } | null {
  const s = cmd;
  const commands: SimpleShellCommand[] = [];
  let cur: SimpleShellCommand = { words: [], assigns: [], redirects: [], piped: false };
  let separators = 0;
  let text = "", dynamic = false, inWord = false, quoted = false, glob = false, brace = false, assign = false, homeTilde = false;
  let pendingRedirect = "";
  const resetWord = () => { text = ""; dynamic = false; inWord = false; quoted = false; glob = false; brace = false; assign = false; homeTilde = false; };
  const endWord = (): boolean => {
    if (!inWord) return true;
    // `~/…` is the home folder only where bash expands it: unquoted, at the start
    // of a word. Quoted, escaped, glued after other text (`-i~/x`, `--file=~/x`)
    // or in PowerShell, which program gets which path is not for this reader to say.
    for (const m of text.matchAll(/~[\\/]/g)) { if (m.index !== 0 || !homeTilde) dynamic = true; }
    // `-?` and `/?` (a client's help flag) and a lone `[` or `{}` stay as written.
    const word: ShellWord = { text, dynamic: dynamic || (glob && !["-?", "/?", "["].includes(text)) || (brace && !["{", "}", "{}"].includes(text)) };
    const plain = !quoted && !word.dynamic;
    const isAssign = assign;
    resetWord();
    if (pendingRedirect) { cur.redirects.push({ op: pendingRedirect, target: word }); pendingRedirect = ""; return true; }
    if (isAssign && !cur.words.length) { cur.assigns.push(word); return true; }
    if (!cur.words.length && plain && SHELL_RESERVED.has(word.text)) return false;
    cur.words.push(word);
    return true;
  };
  const endCommand = (piped: boolean): boolean => {
    if (!endWord() || pendingRedirect) return false;
    if (cur.words.length || cur.assigns.length || cur.redirects.length) commands.push(cur);
    cur = { words: [], assigns: [], redirects: [], piped };
    separators++;
    return true;
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1] || "";
    if (ch === "\\" && !powershell) {
      if (next === "\n") { i++; continue; }
      if (next === "\r" && s[i + 2] === "\n") { i += 2; continue; }
      if (i + 1 >= s.length) return null;
      text += next; i++; inWord = true; quoted = true;
      continue;
    }
    if (ch === " " || ch === "\t") { if (!endWord()) return null; continue; }
    if (ch === "\n" || ch === "\r") { if (!endCommand(false)) return null; continue; }
    if (ch === ";") { if (next === ";" || !endCommand(false)) return null; continue; }
    if (ch === "&") {
      if (next === ">") {
        if (!endWord() || pendingRedirect) return null;
        pendingRedirect = "&>"; i++;
        if (s[i + 1] === ">") { pendingRedirect = "&>>"; i++; }
        continue;
      }
      if (next === "&") i++;
      if (!endCommand(false)) return null;
      continue;
    }
    if (ch === "|") {
      let piped = true;
      if (next === "|") { i++; piped = false; } else if (next === "&") i++;
      if (!endCommand(piped)) return null;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "`") return null;
    if (ch === "<" || ch === ">") {
      // `2>` and `1>&2`: digits glued before the operator are its file descriptor.
      if (inWord && !quoted && /^\d+$/.test(text)) resetWord();
      else if (!endWord()) return null;
      if (pendingRedirect || (ch === "<" && next === "<") || next === "(") return null;
      let op = ch;
      if (ch === ">" && (next === ">" || next === "|" || next === "&")) { op += next; i++; }
      else if (ch === "<" && (next === "&" || next === ">")) { op += next; i++; }
      pendingRedirect = op;
      continue;
    }
    if (ch === "#" && !inWord) {
      let stop = s.indexOf("\n", i);
      if (stop < 0) stop = s.length;
      if (SQL_CLIENT_WORD.test(s.slice(i, stop))) return null;
      i = stop - 1;
      continue;
    }
    if (ch === "'") {
      let close = s.indexOf("'", i + 1);
      if (close < 0) return null;
      text += s.slice(i + 1, close);
      // PowerShell: '' inside '…' is one quote character, and the string goes on.
      while (powershell && s[close + 1] === "'") {
        const more = s.indexOf("'", close + 2);
        if (more < 0) return null;
        text += `'${s.slice(close + 2, more)}`;
        close = more;
      }
      i = close; inWord = true; quoted = true;
      continue;
    }
    if (ch === "$" && next === "'") {
      // ANSI-C quoting, decoded as bash decodes it. A NUL or a byte over 0x7F is
      // not text this reader can be sure of, so the word is dynamic.
      const body = decodeAnsiC(s, i + 2);
      if (!body) return null;
      text += body.text; i = body.end; inWord = true; quoted = true;
      if (body.unsure) dynamic = true;
      continue;
    }
    if (ch === '"' || (ch === "$" && next === '"')) {
      if (ch === "$") { dynamic = true; i++; } // $"…": a translated string
      inWord = true; quoted = true;
      let closed = false;
      for (i++; i < s.length; i++) {
        const c = s[i], n = s[i + 1] || "";
        // PowerShell: "" inside "…" is one quote character, and the string goes on.
        if (c === '"' && powershell && n === '"') { text += '"'; i++; continue; }
        if (c === '"') { closed = true; break; }
        if (c === "\\" && !powershell) {
          if (n === "\n") { i++; continue; }
          if (n === "\r" && s[i + 2] === "\n") { i += 2; continue; }
          if (/["\\$`]/.test(n)) { text += n; i++; continue; }
        }
        if (c === "`") return null;
        if (c === "$") {
          if (n === "(") return null;
          if (n === "{" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(s.slice(i))) return null;
          dynamic = true;
        }
        text += c;
      }
      if (!closed) return null;
      continue;
    }
    if (ch === "$") {
      if (next === "(") return null;
      if (next === "{" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(s.slice(i))) return null;
      dynamic = true;
    }
    if (ch === "*" || ch === "?" || ch === "[") glob = true;
    if (ch === "{" || ch === "}") brace = true;
    if (ch === "~" && !inWord && next && !/[\s/\;|&<>]/.test(next)) dynamic = true; // ~user, ~+
    else if (ch === "~" && !inWord && !powershell) homeTilde = true;
    if (ch === "=" && inWord && !quoted && !dynamic && !cur.words.length && /^[A-Za-z_][A-Za-z0-9_]*\+?$/.test(text)) assign = true;
    text += ch; inWord = true;
  }
  if (!endCommand(false)) return null;
  return { commands, separators: separators - 1 };
}

/** The words of ONE shell command with quotes resolved (`-Q"DELETE FROM t"` is one
 *  word, `-Q DELETE` two). A line this reader cannot read in full (see
 *  readShellStrictly) comes back as one dynamic word. */
export function sqlShellWords(segment: string, powershell = false): ShellWord[] {
  const read = readShellStrictly(segment, powershell);
  if (!read) return [{ text: segment, dynamic: true }];
  return read.commands.flatMap((c) => [...c.assigns, ...c.words]);
}

/** SQL command-line clients a shell can run. Each sends SQL to a server with
 *  none of the MCP checks: the production gate, the read-only default. */
const SQL_CLIENTS = new Set(["sqlcmd", "osql", "isql", "mssql-cli", "bcp", "sqlpackage"]);
const SQL_FILE_CAP = 1024 * 1024;
/** A client's name wherever a shell line can hold it: after a path, inside a
 *  string a nested shell runs, glued to `(` or `;`. Also PowerShell's Invoke-Sqlcmd. */
const SQL_CLIENT_WORD = /(?<![A-Za-z0-9_-])(sqlcmd|osql|isql|mssql-cli|bcp|sqlpackage)(\.(exe|cmd|bat|ps1))?(?![A-Za-z0-9_-])|(?<![A-Za-z0-9_])(invoke-sqlcmd)(?![A-Za-z0-9_-])/i;
/** A sqlcmd variable (SQLCMDINI, SQLCMDSERVER …): it changes what a call runs or reaches. */
const SQLCMD_VARIABLE = /(?<![A-Za-z0-9_])SQLCMD[A-Z_]+/i;
/** Programs beside the read-only ones that only look a name up or pass text on. */
const SQL_PROSE_PROGRAMS = new Set(["which", "whereis", "where", "apropos", "whatis", "sort", "uniq", "cut", "tr", "nl", "tac", "rev", "column"]);
/** Statements a read may not carry: the MCP read path's own list (plainDevRead)
 *  plus what changes a server without a write verb. */
const SQL_SHELL_NOT_READ = /\b(SHUTDOWN|BACKUP|RESTORE|WAITFOR|OPENROWSET|OPENQUERY|OPENDATASOURCE|BULK|CHECKPOINT|DBCC|KILL|RECONFIGURE|WRITETEXT|UPDATETEXT|REVERT|DUMP|LOAD)\b/i;
const SQL_HELP_ONLY = new Set(["-?", "/?", "--help", "--version"]);

/** A shell command as its words read once quotes, backslash escapes, line
 *  continuations, PowerShell backticks and cmd carets are dropped (`s\qlcmd`,
 *  `sql""cmd`, `pr"o"d-sql`): where a client's or a server's name is looked for. */
function shellTextUnquoted(cmd: string): string {
  return (cmd || "").replace(/\\\r?\n/g, "").replace(/['"\\`^]/g, "");
}

/** A shell text with every `$'…'` in it decoded, whatever is around it: the
 *  string a nested shell runs, or a line the strict reader does not read. */
function ansiCDecodedAnywhere(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const body = text[i] === "$" && text[i + 1] === "'" ? decodeAnsiC(text, i + 2) : null;
    if (body) { out += body.text; i = body.end; } else out += text[i];
  }
  return out;
}

/** Every word of a line the strict reader read: the `NAME=value` words, the
 *  command's words and the redirect targets. */
function strictWords(read: { commands: SimpleShellCommand[] }): ShellWord[] {
  return read.commands.flatMap((c) => [...c.assigns, ...c.words, ...c.redirects.map((r) => r.target)]);
}

/** The words of a line the strict reader read and, under each word that may be
 *  a command line itself (the string `bash -c`, `eval` or `ssh` runs), that
 *  line's words too, three levels down. */
function strictWordsDeep(read: { commands: SimpleShellCommand[] }, depth = 0): string[] {
  const out: string[] = [];
  for (const w of strictWords(read)) {
    out.push(w.text);
    if (depth >= 3 || !/[\s'"\\$]/.test(w.text)) continue;
    const inner = readShellStrictly(w.text);
    if (inner && !(inner.commands.length === 1 && strictWords(inner).length === 1 && strictWords(inner)[0].text === w.text)) out.push(...strictWordsDeep(inner, depth + 1));
  }
  return out;
}

/** Where `name` (a program's name) matches a shell text in any reading of it:
 *  with its quotes, backslash escapes, carets and line continuations dropped
 *  (`s\qlcmd`, `sql""cmd`, `s^qlcmd`), and with each `$'…'` decoded, also one and
 *  two levels of escaping down (`bash -c "\$'s\\x71lcmd' …"`). A word bash has
 *  already read (`word`) is also matched as it stands and, because it may be a
 *  command line itself (the string `bash -c`, `eval` or `ssh` runs), in its own
 *  words, three levels down. Null when no reading holds the name. */
function namedInShellText(name: RegExp, text: string, word = false, depth = 0): RegExpExecArray | null {
  let m = word ? name.exec(text) : null;
  if (m || (m = name.exec(shellTextUnquoted(text)))) return m;
  if (text.includes("$'")) {
    let level = text;
    for (let i = 0; i < 3; i++) {
      if ((m = name.exec(shellTextUnquoted(ansiCDecodedAnywhere(level))))) return m;
      const next = level.replace(/\\([\\"$`'])/g, "$1");
      if (next === level) break;
      level = next;
    }
  }
  if (!word || depth >= 3 || !/[\s'"\\$]/.test(text)) return null;
  const read = readShellStrictly(text);
  if (!read) return null;
  for (const w of strictWords(read)) {
    if (w.text !== text && (m = namedInShellText(name, w.text, true, depth + 1))) return m;
  }
  return null;
}

/** One SQL client call from the shell: the client, what it does to the database
 *  ("read", "mutation", or "ambiguous" when coop cannot read the SQL), the
 *  servers it names, and every word coop read (for the production check). */
export type ShellSqlCall = { client: string; operation: SqlOperation; servers: string[]; words?: string[] };

function worstSqlOperation(ops: SqlOperation[]): SqlOperation {
  if (!ops.length) return "ambiguous";
  if (ops.includes("mutation")) return "mutation";
  if (ops.includes("ambiguous")) return "ambiguous";
  return "read";
}

/** A file a SQL client is told to read, up to the size cap, or null. `home`:
 *  the path is a whole word of the command, so a leading `~/` is the home folder
 *  (the strict reader marks every other `~/` dynamic); a path named after a
 *  `:` or an `@`, or inside a response file, is taken as written. */
function readSqlFile(path: string, cwd: string, home = true): string | null {
  try {
    const full = resolve(cwd || ".", home ? expandHomePath(path) : path);
    const st = statSync(full);
    if (!st.isFile() || st.size > SQL_FILE_CAP) return null;
    return readFileSync(full, "utf8");
  } catch { return null; }
}

/** What one batch of SQL does when a shell client runs it. A read is what the MCP
 *  read path calls a plain read (one SELECT, plainDevRead) with none of
 *  SQL_SHELL_NOT_READ. A sqlcmd variable `$(…)`, a sqlcmd command (a line that
 *  starts with `:` or `!!`, or ED, EXIT, QUIT, RESET) and a NUL are not read. */
function shellSqlOperation(sql: string): SqlOperation {
  const operation = classifySqlOperation(sql);
  if (operation === "mutation") return "mutation";
  if (/\$\(|\0/.test(sql) || /^[ \t]*(?::|!!|(?:ED|EXIT|QUIT|RESET)\b)/im.test(sql)) return "ambiguous";
  if (operation !== "read" || !plainDevRead(sql, true) || SQL_SHELL_NOT_READ.test(sqlWithoutComments(sql))) return "ambiguous";
  return "read";
}

/** A script file, batch by batch (split on GO). One file only: a comma list is not read. */
function sqlFileOperation(file: string, cwd: string): SqlOperation {
  if (!file || file.includes(",")) return "ambiguous";
  const text = readSqlFile(file, cwd);
  if (text === null) return "ambiguous";
  return worstSqlOperation(text.split(SQL_GO_LINE).filter((b) => sqlWithoutComments(b).trim()).map(shellSqlOperation));
}

/** The flags a call may carry and still be read (Microsoft's sqlcmd reference):
 *  "" takes no value, "v" a value, "n" a number, "sql" the SQL text or file,
 *  "vars" `name=value` pairs, and a pattern is an optional value glued to the
 *  letter. Any other flag (`-q`, `-c`, `-z`, `-Z`, `-a`, `-f`, `-L` …) is not read. */
const SQLCMD_FLAGS: Record<string, string | RegExp> = {
  S: "v", d: "v", U: "v", P: "v", s: "v", o: "v", H: "v",
  l: "n", t: "n", h: "n", w: "n", V: "n", y: "n", Y: "n", m: "n",
  E: "", C: "", W: "", b: "", e: "", I: "", R: "", u: "", x: "", G: "", A: "", j: "",
  X: /^1?$/, k: /^[12]?$/, r: /^[01]?$/, p: /^1?$/, N: /^[smo]?$/,
  Q: "sql", i: "sql", v: "vars",
};
/** The long forms coop read before this allowlist (go-sqlcmd's own help lists
 *  them; Microsoft's reference page documents the letters only). */
const SQLCMD_LONG_FLAGS: Record<string, string> = { "--server": "S", "--query": "Q", "--input-file": "i" };
/** osql, isql and mssql-cli: the few flags they share with sqlcmd. */
const OTHER_SQL_CLIENT_FLAGS: Record<string, string | RegExp> = { S: "v", d: "v", U: "v", P: "v", o: "v", E: "", b: "", Q: "sql", i: "sql" };

/** A sqlcmd-style call: a read only when every flag is one coop reads, the SQL
 *  comes from exactly one `-Q` text or one `-i` file, and that SQL is a read. */
function sqlcmdCall(client: string, words: ShellWord[], cwd: string, env: NodeJS.ProcessEnv = process.env): ShellSqlCall {
  const servers: string[] = [];
  const sources: SqlOperation[] = [];
  const args = words.slice(1);
  // `sqlcmd -?` and `--version` only print help.
  if (args.length === 1 && !args[0].dynamic && SQL_HELP_ONLY.has(args[0].text.toLowerCase())) return { client, operation: "read", servers };
  const flags = client === "sqlcmd" ? SQLCMD_FLAGS : OTHER_SQL_CLIENT_FLAGS;
  let unread = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w.dynamic) { unread = true; continue; }
    let letter = "", glued = "", hasGlued = false;
    const long = client === "sqlcmd" ? /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(w.text) : null;
    if (long && SQLCMD_LONG_FLAGS[long[1]]) { letter = SQLCMD_LONG_FLAGS[long[1]]; glued = long[2] ?? ""; hasGlued = long[2] !== undefined; }
    else if (/^-[A-Za-z]/.test(w.text)) { letter = w.text[1]; glued = w.text.slice(2); hasGlued = glued !== ""; }
    else { unread = true; continue; } // a word that is no flag: another file, a subcommand
    const kind = Object.prototype.hasOwnProperty.call(flags, letter) ? flags[letter] : undefined;
    if (kind === undefined) { unread = true; continue; }
    if (kind === "") { if (hasGlued) unread = true; continue; }
    if (kind instanceof RegExp) { if (!kind.test(glued)) unread = true; continue; }
    let value = glued;
    if (!hasGlued) {
      const following = args[i + 1];
      // A value that starts with `-` may be the next flag to one sqlcmd and this
      // flag's value to another; only a number (`-h -1`) is read.
      if (!following || following.dynamic || (following.text.startsWith("-") && !(kind === "n" && /^-\d+$/.test(following.text)))) { unread = true; continue; }
      value = following.text; i++;
    }
    if (kind === "n") { if (!/^-?\d+$/.test(value)) unread = true; continue; }
    if (kind === "v") { if (letter === "S") servers.push(value); continue; }
    if (kind === "vars") {
      const pairs = [value];
      while (args[i + 1] && !args[i + 1].dynamic && /^[A-Za-z_]\w*=/.test(args[i + 1].text)) pairs.push(args[++i].text);
      if (!pairs.every((pair) => /^[A-Za-z_]\w*=[^$]*$/.test(pair))) unread = true;
      continue;
    }
    sources.push(letter === "Q" ? shellSqlOperation(value) : sqlFileOperation(value, cwd));
  }
  // sqlcmd's own environment: a startup script runs first, and a default server
  // is the one a call with no -S reaches.
  if (client === "sqlcmd" && env.SQLCMDINI) unread = true;
  if (client === "sqlcmd" && !servers.length && env.SQLCMDSERVER) servers.push(env.SQLCMDSERVER);
  if (sources.length !== 1) unread = true; // none: standard input; several: not read
  return { client, operation: worstSqlOperation(unread ? [...sources, "ambiguous"] : sources), servers };
}

/** bcp flags a read (`out`, `queryout`, `format`) may carry: "v" takes a value. */
const BCP_FLAGS: Record<string, string> = {
  S: "v", d: "v", U: "v", P: "v", t: "v", r: "v", F: "v", L: "v", b: "v", m: "v", e: "v", f: "v", o: "v", a: "v", C: "v", l: "v", K: "v", V: "v",
  c: "", n: "", N: "", w: "", T: "", k: "", q: "", R: "", u: "", G: "", x: "", E: "", D: "",
};

/** `bcp <table|query> <in|out|queryout|format> <file> [flags]`: `in` writes; the
 *  rest read when every word is plain and every flag is one coop reads. */
function bcpCall(words: ShellWord[]): ShellSqlCall {
  const servers: string[] = [];
  const args = words.slice(1);
  if (args.length === 1 && !args[0].dynamic && (SQL_HELP_ONLY.has(args[0].text.toLowerCase()) || args[0].text === "-v")) return { client: "bcp", operation: "read", servers };
  let unread = args.length < 3 || args.some((w) => w.dynamic) || args.slice(0, 3).some((w) => w.text.startsWith("-"));
  for (let i = 3; i < args.length; i++) {
    const t = args[i].text;
    const kind = /^-[A-Za-z]/.test(t) && Object.prototype.hasOwnProperty.call(BCP_FLAGS, t[1]) ? BCP_FLAGS[t[1]] : undefined;
    if (kind === undefined) { unread = true; continue; }
    const glued = t.slice(2);
    if (kind === "") { if (glued) unread = true; continue; }
    let value = glued;
    if (!glued) {
      const following = args[i + 1];
      if (!following || following.text.startsWith("-")) { unread = true; continue; }
      value = following.text; i++;
    }
    if (t[1] === "S") servers.push(value);
  }
  const direction = (args[1]?.text || "").toLowerCase();
  let operation: SqlOperation = "ambiguous";
  if (direction === "in" && !args[1].dynamic) operation = "mutation";
  else if (!unread && (direction === "out" || direction === "format")) operation = "read";
  else if (!unread && direction === "queryout") operation = shellSqlOperation(args[0].text);
  return { client: "bcp", operation, servers };
}

/** sqlpackage parameters a read action may carry (long and short names, lower case). */
const SQLPACKAGE_PARAMS = new Set(("action a accesstoken at azurecloudconfig acc azurekeyvaultauthmethod akv clientid cid deployreportpath drp deployscriptpath dsp " +
  "diagnostics d diagnosticsfile df diagnosticslevel dl diagnosticspackagefile dpf maxparallelism mp modelfilepath mfp outputpath op overwritefiles of profile pr properties p quiet q " +
  "referencepaths rp secret secr sourceconnectionstring scs sourcedatabasename sdn sourceencryptconnection sec sourcefile sf sourcehostnameincertificate shnic sourcepassword sp " +
  "sourceservername ssn sourcetimeout st sourcetrustservercertificate stsc sourceuser su targetconnectionstring tcs targetdatabasename tdn targetencryptconnection tec targetfile tf " +
  "targethostnameincertificate thnic targetpassword tp targetservername tsn targettimeout tt targettrustservercertificate ttsc targetuser tu tenantid tid threadmaxstacksize tmss " +
  "universalauthentication ua variables v").split(" "));
const SQLPACKAGE_SERVER_PARAMS = new Set(["targetservername", "tsn", "sourceservername", "ssn", "targetconnectionstring", "tcs", "sourceconnectionstring", "scs"]);
const SQLPACKAGE_READS = new Set(["extract", "export", "script", "deployreport", "driftreport"]);

/** The servers and databases a connection string or a publish profile names. */
function connectionTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:Data Source|Server|Address|Addr|Network Address|Initial Catalog|Database)\s*=\s*([^;"'<>\r\n]+)/gi)) out.push(m[1].trim());
  for (const m of text.matchAll(/<(?:Target|Source)?(?:ServerName|DatabaseName|ConnectionString)>([^<]*)</gi)) out.push(m[1].trim());
  return out.filter(Boolean);
}

/** `sqlpackage /Action:<x> …`: Publish and Import write; Extract, Export, Script,
 *  DeployReport and DriftReport read when every parameter is one coop knows. A
 *  publish profile (`/Profile:`, `/pr:`) and a response file (`@file`) are read,
 *  up to the same size cap, for the action and the servers they name. */
function sqlpackageCall(words: ShellWord[], cwd: string): ShellSqlCall {
  const servers: string[] = [];
  const actions: string[] = [];
  const texts: string[] = [];
  const args = words.slice(1);
  if (args.length === 1 && !args[0].dynamic && /^(?:[/-]\?|[/-]help|--help|[/-]version|--version)$/i.test(args[0].text)) return { client: "sqlpackage", operation: "read", servers };
  let unread = !args.length || args.some((w) => w.dynamic);
  const take = (text: string, nested: boolean): void => {
    if (text.startsWith("@")) {
      const body = nested ? null : readSqlFile(text.slice(1), cwd, false);
      if (body === null) { unread = true; return; }
      texts.push(body);
      for (const tok of tokenizeArgs(body)) take(tok, true);
      return;
    }
    const m = /^[/-]([A-Za-z]+)(?::([\s\S]*))?$/.exec(text);
    if (!m || !SQLPACKAGE_PARAMS.has(m[1].toLowerCase())) { unread = true; return; }
    const key = m[1].toLowerCase();
    const value = m[2] ?? "";
    if (key === "action" || key === "a") actions.push(value.toLowerCase());
    if (SQLPACKAGE_SERVER_PARAMS.has(key)) servers.push(value, ...connectionTargets(value));
    if (key === "profile" || key === "pr") {
      const body = readSqlFile(value, cwd, false);
      if (body === null) unread = true;
      else { texts.push(body); servers.push(...connectionTargets(body)); }
    }
  };
  for (const w of args) take(w.text, false);
  const writes = actions.some((a) => a === "publish" || a === "import");
  const operation: SqlOperation = writes ? "mutation" : !unread && actions.length === 1 && SQLPACKAGE_READS.has(actions[0]) ? "read" : "ambiguous";
  return { client: "sqlpackage", operation, servers, words: texts };
}

/** Does this word name a SQL client, as it stands, with its quotes and escapes
 *  dropped, or in the command line it may itself be (namedInShellText)? */
const namesSqlClient = (word: ShellWord) => namedInShellText(SQL_CLIENT_WORD, word.text, true) !== null;

/** Does this simple command only read, with nothing that could run its text?
 *  A read-only program (READ_ONLY_PROGRAMS), a git verb that keeps the work tree
 *  with no option before it, a name lookup or a plain text filter, with no
 *  `NAME=value` before it and no redirect but input, `/dev/null` or `2>&1`
 *  (`toFile` lets a redirect to a file through: text written there is not run). */
function simpleCommandOnlyReads(c: SimpleShellCommand, toFile = false): boolean {
  const head = c.words[0];
  if (!head || head.dynamic || c.assigns.length) return false;
  if (!toFile && c.redirects.some((r) => !(r.op === "<" || (r.target.text === "/dev/null" && !r.target.dynamic) || (/^[<>]&$/.test(r.op) && /^(\d+|-)$/.test(r.target.text))))) return false;
  const name = programName(head.text);
  const args = c.words.slice(1).map((w) => w.text);
  if (name === "git") return GIT_KEEPS_WORKTREE.has(args[0] || "");
  if (name === "command") return args[0] === "-v" || args[0] === "-V";
  if (name === "rg") return !args.some((a) => /^--(?:pre|hostname-bin)(?:=|$)/.test(a)); // rg runs these
  if (name === "man") return !args.some((a) => a.startsWith("-")); // -P and -H run a program
  if (name === "sort") return !args.some((a) => /^-[A-Za-z]*o|^--output|^--compress-program/.test(a));
  if (name === "uniq") return args.every((a) => a.startsWith("-")); // a second file name is written
  return READ_ONLY_PROGRAMS.has(name) || SQL_PROSE_PROGRAMS.has(name);
}

/** Is a client's name here only prose? It is a plain argument (not the command
 *  word, not an option or its glued value, not a redirect target or a variable)
 *  of a command that only reads, in a pipeline where every command only reads
 *  (`grep -rn sqlcmd docs | sort`, `man sqlcmd`, `which bcp`). */
function shellNameIsProse(c: SimpleShellCommand, pipeline: SimpleShellCommand[], names: (word: ShellWord) => boolean = namesSqlClient, toFile = false): boolean {
  if (!pipeline.every((part) => simpleCommandOnlyReads(part, toFile))) return false;
  if (c.assigns.some(names) || c.redirects.some((r) => names(r.target))) return false;
  return c.words.every((w, i) => !names(w) || (i > 0 && !/^[-+]/.test(w.text)));
}

/** The commands a `|` joins to the one at `at`, itself included; with `onward`
 *  only the one at `at` and those its output goes on to. */
function pipelineAt(commands: SimpleShellCommand[], at: number, onward = false): SimpleShellCommand[] {
  let from = at, to = at;
  while (!onward && from > 0 && commands[from].piped) from--;
  while (to + 1 < commands.length && commands[to + 1].piped) to++;
  return commands.slice(from, to + 1);
}

/** How a line the strict reader read holds a name: "prose" when at least one
 *  command names it and every command that does only reads and holds it as a
 *  plain argument; "runs" when one that names it could run it; "none" when no
 *  word of any command names it (the name sits where the reader holds no word:
 *  a comment, or a spelling only the flat text shows). */
function shellNameUse(commands: SimpleShellCommand[], names: (word: ShellWord) => boolean): "none" | "prose" | "runs" {
  let named = false;
  for (const [i, c] of commands.entries()) {
    if (!strictWords({ commands: [c] }).some(names)) continue;
    named = true;
    if (!shellNameIsProse(c, pipelineAt(commands, i), names)) return "runs";
  }
  return named ? "prose" : "none";
}

/** Every SQL client call in a shell command (Dec 11 review: `sqlcmd -Q "DELETE …"`
 *  skipped the production and delete gates that the MCP path has). An allowlist:
 *  a call is a "read" only when the whole command is ONE simple command whose
 *  command word is a known client (no pipe, `;`, `&&`, redirect, variable before
 *  it, or word the shell still expands), every flag is one coop reads, and the SQL
 *  is a read. Any other line that names a client (in a pipeline, a substitution,
 *  a nested shell's string, after `sudo` or `xargs`, PowerShell's Invoke-Sqlcmd)
 *  is one call with SQL coop cannot read, and the name is looked for in every
 *  reading of the line (namedInShellText: `bash -c 's\qlcmd …'`, `cmd /c s^qlcmd`).
 *  A client's name as a plain argument of a read-only command (`grep -rn sqlcmd
 *  docs`, `man sqlcmd`) is no call at all; a name no command holds that way asks. */
export function shellSqlCalls(cmd: string, cwd = "", powershell = false): ShellSqlCall[] {
  const line = (cmd || "").trim();
  const flat = shellTextUnquoted(line);
  const read = readShellStrictly(line, powershell);
  const words = read ? strictWordsDeep(read) : [];
  const named = namedInShellText(SQL_CLIENT_WORD, line) || (read ? strictWords(read) : []).map((w) => namedInShellText(SQL_CLIENT_WORD, w.text, true)).find(Boolean);
  if (!named) return [];
  const client = named[4] ? "Invoke-Sqlcmd" : named[1].toLowerCase();
  const unread: ShellSqlCall = { client, operation: "ambiguous", servers: [], words };
  if (!read) return [unread];
  const only = read.commands.length === 1 && read.separators === 0 ? read.commands[0] : null;
  const head = only?.words[0];
  if (only && head && !head.dynamic && SQL_CLIENTS.has(cliName(head.text))) {
    const name = cliName(head.text);
    // A sqlcmd variable anywhere on the line, as written or as bash decodes it (`$'\x53QLCMDINI'`).
    if (only.assigns.length || only.redirects.length || SQLCMD_VARIABLE.test(flat) || words.some((w) => SQLCMD_VARIABLE.test(w))) return [{ ...unread, client: name }];
    const call = name === "bcp" ? bcpCall(only.words) : name === "sqlpackage" ? sqlpackageCall(only.words, cwd) : sqlcmdCall(name, only.words, cwd);
    return [{ ...call, words: [...words, ...(call.words || [])] }];
  }
  // No call only when a command really holds the name as prose. A name no word
  // holds (a comment, a spelling the reader did not turn into a word) is not prose.
  return shellNameUse(read.commands, namesSqlClient) === "prose" ? [] : [unread];
}

/** What the sql-shell rule asks about, or null when the command runs no SQL
 *  client call that needs a person: the label, the servers named, and whether
 *  the call names production (the word, or a name the project file labels prod)
 *  in the command as written, with its quotes resolved, or in a file it reads. */
function sqlClientRisk(command: string, cwd: string, productionNames: string[], powershell = false): { label: string; servers: string[]; production: boolean } | null {
  const calls = shellSqlCalls(command, cwd, powershell).filter((c) => c.operation !== "read");
  if (!calls.length) return null;
  const label = `${calls[0].client} ${calls.some((c) => c.operation === "mutation") ? "write" : "(SQL coop cannot read)"}`;
  const servers = calls.flatMap((c) => c.servers);
  const seen = [command, shellTextUnquoted(command), shellTextUnquoted(ansiCDecodedAnywhere(command)), ...servers, ...calls.flatMap((c) => c.words || [])];
  const production = seen.some((text) => PRODUCTION_WORD.test(text)) || namesContractProduction([...commandValues(command), ...seen], productionNames);
  return { label, servers, production };
}

/** coop-sql-source-control from the shell (SQ12). `sqlsc commit` and `sqlsc
 *  checkin` make a git commit inside sqlsc, where the commit gate above never
 *  sees it, so they are hard-blocked: coop never commits SQL source, a person
 *  checks in. The two commands that change a database, `get-latest` and
 *  `deploy`, may run against dev or test only (Aaron, 2026-10-20), so each must
 *  name its target (`-t dev` / `-t test`): a run that names none, or names any
 *  other target, is hard-blocked, and a named one is resolved through
 *  `sqlsc targets --json` and classified by the project file before it asks
 *  (classifySqlscWrite: unlabelled or conflicting counts as production, which a
 *  person releases). `get-latest --force` (the repo's version over a database
 *  change) is hard-blocked too: the person runs it. Taking someone else's
 *  checkout (`unlock --force`), the
 *  edit guard, and acting as another person (`--as` that is not coop's own
 *  `coop-agent:` name) ask. Reads (`status`, `diff`, `locks`, `history`,
 *  `migrations`), `--dry-run` / `--output` scripts and coop's own checkouts
 *  pass. The gate holds whether or not the user has turned the sql_source tool
 *  on (/sql-source). */
export interface SqlscShellRisk {
  hard: boolean;
  label: string;
  sessionKey: string | null;
  /** A database write to classify first: the verb and the target it names. */
  write?: { verb: "get-latest" | "deploy"; target: string; config: string };
}
const SQLSC_PROGRAMS = new Set(["sqlsc", "coop-sqlsc"]);
const SQLSC_GLOBAL_VALUE_FLAGS = new Set(["--config", "-t", "--target"]);
export function sqlscShellRisk(cmd: string): SqlscShellRisk | null {
  for (const { segment } of splitShellSegments(cmd)) {
    const word = resolveCommandWord(segment);
    if (!word || !SQLSC_PROGRAMS.has(cliName(word.name))) continue;
    const toks = tokenizeArgs(segment.slice(word.charOffset)).map((t) => t.replace(/^['"]|['"]$/g, "")).slice(1);
    let i = 0;
    while (i < toks.length && toks[i].startsWith("-")) i += SQLSC_GLOBAL_VALUE_FLAGS.has(toks[i]) ? 2 : 1;
    const sub = (toks[i] || "").toLowerCase();
    const rest = toks.slice(i + 1);
    const has = (...flags: string[]) => rest.some((t) => flags.some((f) => t === f || t.startsWith(`${f}=`) || (f.length === 2 && !f.startsWith("--") && t.startsWith(f) && t.length > 2)));
    const valueOf = (...flags: string[]): string => {
      for (let k = 0; k < toks.length; k++) {
        for (const f of flags) {
          if (toks[k] === f) return (toks[k + 1] || "").toLowerCase();
          if (toks[k].startsWith(`${f}=`)) return toks[k].slice(f.length + 1).toLowerCase();
          if (f.length === 2 && !f.startsWith("--") && toks[k].startsWith(f) && toks[k].length > 2 && k !== i) return toks[k].slice(2).toLowerCase();
        }
      }
      return "";
    };
    if (sub === "commit") return { hard: true, label: "sqlsc commit", sessionKey: null };
    if (sub === "checkin" && !has("--no-commit")) return { hard: true, label: "sqlsc checkin", sessionKey: null };
    if ((sub === "get-latest" && !has("--dry-run", "--output", "-o")) || (sub === "deploy" && !has("--dry-run", "--output", "-o"))) {
      const target = valueOf("--target", "-t");
      const config = valueOf("--config");
      const verb = sub as "get-latest" | "deploy";
      // Forcing the repo's version over a database change is the person's
      // choice, made in their own terminal (Aaron, 2026-10-21).
      if (verb === "get-latest" && has("--force")) return { hard: true, label: "sqlsc get-latest --force (overwrites a database change; the user runs it)", sessionKey: null };
      if (!DEPLOY_ENVIRONMENTS.has(target)) {
        return { hard: true, label: `sqlsc ${verb}${target ? ` -t ${target}` : " (no target named)"}`, sessionKey: null };
      }
      return { hard: false, label: `sqlsc ${verb} -t ${target} (changes the ${target} database)`, sessionKey: verb === "get-latest" ? `sqlsc:get-latest:${target}` : null, write: { verb, target, config } };
    }
    if (sub === "unlock" && has("--force")) return { hard: false, label: "sqlsc unlock --force (takes someone else's checkout)", sessionKey: null };
    if (sub === "guard" && ["install", "remove"].includes((rest[0] || "").toLowerCase())) return { hard: false, label: `sqlsc guard ${rest[0].toLowerCase()}`, sessionKey: null };
    const asAt = toks.findIndex((t) => t === "--as" || t.startsWith("--as="));
    if (asAt >= 0) {
      const who = toks[asAt].startsWith("--as=") ? toks[asAt].slice(5) : toks[asAt + 1] || "";
      if (!who.toLowerCase().startsWith("coop-agent:")) return { hard: false, label: "sqlsc --as another person", sessionKey: null };
    }
  }
  return null;
}

/** Where an sqlsc write really goes: run `sqlsc targets --json` for the
 *  config and classify the named target with the trusted contract
 *  (classifySqlscWrite). Fails closed: no CLI, no config, no JSON or a
 *  target the project file does not vouch for all come back `ok: false`. */
export async function resolveSqlscWrite(
  exec: (bin: string, args: string[], opts: any) => Promise<{ code: number; stdout: string; stderr: string }>,
  cwd: string,
  environment: string,
  governance: SessionGovernance,
  config?: string,
): Promise<ReturnType<typeof classifySqlscWrite>> {
  const cfg = config || findSqlscConfig(cwd, findProjectContract(cwd));
  if (!cfg) return { ok: false, reason: "no sqlsc.yml here or in the project's SQL repository", server: "", database: "", kind: "" };
  let rows: any[] = [];
  try {
    const res = await exec(SQLSC_BIN, ["--json", "--config", cfg, "targets"], { cwd });
    const out = JSON.parse(res.stdout || "");
    rows = Array.isArray(out?.targets) ? out.targets : [];
    if (out?.ok === false) return { ok: false, reason: `sqlsc targets failed: ${out?.error?.message || "unknown"}`, server: "", database: "", kind: "" };
  } catch (e: any) {
    return { ok: false, reason: `could not read the sqlsc targets (${e && e.message ? e.message : String(e)})`, server: "", database: "", kind: "" };
  }
  return classifySqlscWrite({
    environment,
    targets: rows,
    entries: governance.sqlContract?.entries,
    namesProduction: (values: string[]) => PRODUCTION_WORD.test(values.join(" ")) || namesContractProduction(values, governance.productionNames),
  });
}

/** The sql_source tool (SQ12): every command runs, except the three that change
 *  a database or the repository's history. get_latest with apply=true (the
 *  files onto dev) and deploy with apply=true (a commit onto dev or test) are
 *  classified by the project file first and then ask (get_latest once per
 *  session if the user says so, a deploy every time), like any DDL on dev.
 *  commit (the scripted files, Aaron 2026-10-20 "commit is fine") asks every
 *  time and only where the project file's agent_allowed_to_commit covers the
 *  sqlsc folder; it is never pushed. init (git init when needed, sqlsc.yml)
 *  asks once (Aaron, 2026-10-21). */
export function decideSqlSource(event: any): { action: "allow" | "ask"; reason: string; write?: { verb: "get_latest" | "deploy" | "commit" | "init"; environment: string } } {
  const input = event?.input ?? {};
  if (input && typeof input === "object" && input.command === "init") {
    return { action: "ask", reason: "init sets the SQL repository up (git init when needed, sqlsc.yml)", write: { verb: "init", environment: "repo" } };
  }
  if (input && typeof input === "object" && input.command === "commit") {
    return { action: "ask", reason: "commit records the scripted SQL files in the repository's history", write: { verb: "commit", environment: "repo" } };
  }
  if (input && typeof input === "object" && input.apply === true) {
    if (input.command === "get_latest") return { action: "ask", reason: "get_latest applies the repo's SQL files to the dev database", write: { verb: "get_latest", environment: "dev" } };
    if (input.command === "deploy") {
      const environment = String(input.environment || "").toLowerCase();
      return { action: "ask", reason: `deploy releases a commit to the ${environment || "named"} database`, write: { verb: "deploy", environment } };
    }
  }
  return { action: "allow", reason: "reads, coop's own checkouts, repo files or a dry run" };
}

/** Fabric CLI subcommands that create, change, or delete tenant state. `ls`, `get`,
 *  `exists`, `export` (writes local files), `open` and `auth` are reads or local. */
const FAB_WRITE_SUBCOMMANDS = new Set([
  "deploy", "mkdir", "rm", "cp", "mv", "set", "import", "assign", "unassign",
  "job", "acl", "label", "start", "stop", "ln",
]);
const HTTP_READ_METHODS = new Set(["get", "head", "options"]);

/** Rayfin (Fabric Apps) `up` subcommands that only read or switch local state;
 *  every other `up` form deploys to Fabric. Bare `up` creates the Fabric app item
 *  and can create a workspace or assign capacity. */
const RAYFIN_UP_READS = new Set(["status", "list", "switch"]);

/** Label a Rayfin CLI write to Fabric, or null. `toks[i]` is the program. Reads and
 *  local work (`init`, `dev`, `env`, `docs`, `connector search|inspect|add`, `login`,
 *  `up --dry-run`, `up status|list|switch`, `secret list`) pass. */
function rayfinWriteLabel(toks: string[], i: number): string | null {
  const sub = (toks[i + 1] || "").toLowerCase();
  const rest = toks.slice(i + 2);
  const sub2 = rest.find((t) => !t.startsWith("-"))?.toLowerCase() || "";
  if (sub === "up") {
    const nested = rest[0] && !rest[0].startsWith("-") ? rest[0].toLowerCase() : "";
    if (!nested) return rest.some((t) => t === "-n" || t === "--dry-run") ? null : "rayfin up";
    if (RAYFIN_UP_READS.has(nested)) return null;
    return `rayfin up ${nested}`;
  }
  if ((sub === "secret" || sub === "secrets") && sub2 !== "list" && sub2 !== "") return `rayfin secret ${sub2}`;
  return null;
}

/** Index of the Rayfin program in `toks` (after `npx [-y]`, `npm exec [--]`,
 *  `pnpm [exec|dlx]`, `yarn [dlx]`, `bunx`), or -1. */
function rayfinProgramIndex(toks: string[], i: number): number {
  const base = cliName;
  let j = i;
  const launcher = base(toks[j]);
  if (launcher === "npx" || launcher === "bunx") j++;
  else if (launcher === "npm" && (toks[j + 1] === "exec" || toks[j + 1] === "x")) j += 2;
  else if ((launcher === "pnpm" || launcher === "yarn") && (toks[j + 1] === "exec" || toks[j + 1] === "dlx")) j += 2;
  else if (launcher === "pnpm" || launcher === "yarn") j++;
  while (j < toks.length && /^(-y|--yes|--)$/.test(toks[j])) j++;
  const prog = base(toks[j]).replace(/@[^@/]+$/, "");
  return prog === "rayfin" || prog === "rayfin-cli" ? j : -1;
}

/** The deploy prompt's target line: the contract's dev workspace and what the
 *  command targets, with a warning when they differ. */
export function rayfinTargetNote(cmd: string, devWorkspaceId: string): string {
  const target = rayfinWorkspaceTarget(cmd);
  const line = `Contract dev workspace: ${devWorkspaceId || "(not set)"}; command targets: ${target || "its recorded deployment, or a new workspace"}.\n`;
  return devWorkspaceId && target && target.toLowerCase() !== devWorkspaceId ? `${line}WARNING: that is not the contract's dev workspace.\n` : line;
}

/** The workspace a `rayfin` command names (`--workspace-id`, `--workspace`,
 *  `--workspace-uri`), or null when it relies on its recorded deployment. */
export function rayfinWorkspaceTarget(cmd: string): string | null {
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => t.replace(/^['"]|['"]$/g, ""));
    const value = optionValue(toks, ["--workspace-id", "--workspace", "--workspace-uri"]);
    if (value) return value;
  }
  return null;
}

/** Value of a `--flag value` / `--flag=value` / `-X value` option, or null. */
function optionValue(toks: string[], names: string[]): string | null {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].replace(/^['"]|['"]$/g, "");
    for (const n of names) {
      if (t === n) return i + 1 < toks.length ? toks[i + 1].replace(/^['"]|['"]$/g, "") : null;
      if (t.startsWith(`${n}=`)) return t.slice(n.length + 1);
    }
  }
  return null;
}

/** Label a Fabric / Azure REST write issued from the shell, or null. The official
 *  Microsoft Fabric skills drive item create/update/deploy/delete with
 *  `az rest --method post|patch|put|delete`, `fab api -X post ...` and `fab deploy`;
 *  none of those are MCP calls, so the MCP mutation gate never sees them. Rayfin
 *  (`npx rayfin up`, Fabric Apps) deploys the same way. Reads (`--method get`,
 *  `fab api <path>`, `fab ls`, `rayfin up --dry-run`) pass. Segment-scoped and quote-aware:
 *  `echo "az rest --method post"` is one quoted token, not a command. */
/** The session-approval key for a shell Fabric write of this kind, or null when
 *  it must ask every time (a delete, remove or unassign). */
export function fabricShellSessionKey(label: string | null): string | null {
  if (!label || /\b(delete|rm|remove|unassign|drop|destroy|purge)\b/i.test(label)) return null;
  return `shell:${label.toLowerCase()}`;
}

export function fabricWriteLabel(cmd: string): string | null {
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => t.replace(/^['"]|['"]$/g, ""));
    // Skip env assignments and `sudo`/`command` prefixes to reach the program name.
    let i = 0;
    while (i < toks.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i]) || toks[i] === "sudo" || toks[i] === "command")) i++;
    // On Windows the program is `az.cmd` / `fab.exe`, often by its full path.
    const prog = cliName(toks[i] || "");
    const sub = (toks[i + 1] || "").toLowerCase();
    const rest = toks.slice(i + 2);
    if (prog === "az" && sub === "rest") {
      // The Azure CLI accepts any unambiguous prefix of `--method` (`--meth`,
      // `--m`), so normalise before reading the value (#11).
      const normalised = rest.map((t) => t.replace(/^--m(?:e(?:t(?:h(?:o(?:d)?)?)?)?)?(?==|$)/i, "--method"));
      const named = normalised.some((t) => t === "--method" || t === "-m" || /^(--method|-m)=/.test(t));
      const method = optionValue(normalised, ["--method", "-m"]);
      if (named && (method === null || method.trim() === "")) return "az rest (method unreadable)";
      if (method === null && normalised.some((t) => t === "--body" || t === "-b" || /^(--body|-b)=/.test(t))) return "az rest (body without --method)";
      const verb = (method || "get").toLowerCase();
      if (!HTTP_READ_METHODS.has(verb)) return `az rest ${verb.toUpperCase()}`;
    } else if (prog === "fab") {
      if (sub === "api") {
        const method = (optionValue(rest, ["-X", "--method"]) || "get").toLowerCase();
        if (!HTTP_READ_METHODS.has(method)) return `fab api ${method.toUpperCase()}`;
      } else if (FAB_WRITE_SUBCOMMANDS.has(sub)) {
        return `fab ${sub}`;
      }
    } else {
      const r = rayfinProgramIndex(toks, i);
      const label = r >= 0 ? rayfinWriteLabel(toks, r) : null;
      if (label) return label;
    }
  }
  return null;
}

// --- fabric-cicd deploys from the shell -------------------------------------------
// fabric-cicd is a Python LIBRARY (no CLI): a deployment script imports it and
// calls publish_all_items / unpublish_all_orphan_items / deploy_with_config, so
// none of the command-word checks above ever see a deploy. The check reads what
// Python is about to run (the script, `-m` module, `-c` code or heredoc, and the
// local modules the script imports, one level deep) for those calls. A deploy
// goes to dev or test only and asks every time; anything naming production, or
// not saying where it deploys, is blocked: production is a person's release.

const FABRIC_CICD_PUBLISH = /\b(publish_all_items|unpublish_all_orphan_items|deploy_with_config)\b/;
const FABRIC_CICD_UNPUBLISH = /\bunpublish_all_orphan_items\b/;
const PYTHON_PROGRAM = /^(python|pythonw|py)(\d+(\.\d+)*)?$/;
// `uv run`, `poetry run`, ... run the Python program (or `.py` file) that follows.
const PYTHON_RUNNERS = new Set(["uv", "poetry", "pipenv", "hatch", "pdm", "conda", "pixi"]);
const PYTHON_SOURCE_MAX_BYTES = 1024 * 1024;

/** A fabric-cicd deploy found in a shell command: its label, the Python files read
 *  to find it, their text, and whether it also deletes (unpublishes) items. */
export type FabricCicdRun = { label: string; scripts: string[]; source: string; deletes: boolean };

function readPythonSource(path: string): string | null {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > PYTHON_SOURCE_MAX_BYTES) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The modules a script imports that sit beside it (`import deploy_lib`,
 *  `from helpers.ws import publish`, `from .lib import x`). */
function localPythonImports(source: string, dir: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^[ \t]*(?:from[ \t]+\.*([A-Za-z_][\w.]*)[ \t]+import|import[ \t]+([A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*))/gm)) {
    const names = m[1] ? [m[1]] : (m[2] || "").split(",").map((s) => s.trim());
    for (const name of names) {
      const rel = name.split(".").join("/");
      for (const candidate of [join(dir, `${rel}.py`), join(dir, rel, "__init__.py")]) {
        if (existsSync(candidate) && !out.includes(candidate)) out.push(candidate);
      }
    }
  }
  return out;
}

/** The fabric-cicd deploy a shell command runs, or null. Only a command that runs
 *  Python (`python`, `py`, `python3.12`, a full path to one, `uv run`/`poetry run`,
 *  or a `.py` file directly) is read; `cd <dir>` before it moves where relative
 *  script paths resolve. Mentioning the calls (`grep publish_all_items`) is not a
 *  deploy. A script that cannot be read is not judged by this check. */
export function fabricCicdRun(cmd: string, cwd: string): FabricCicdRun | null {
  let dir = cwd;
  let runsPython = false;
  const files: string[] = [];
  const addFile = (raw: string, base: string) => {
    // `.\deploy.py` from PowerShell: Windows takes either separator.
    const path = raw.replace(/\\/g, "/");
    const full = isAbsolute(path) || /^[A-Za-z]:[\\/]/.test(path) ? path : resolve(base, path);
    if (!files.includes(full)) files.push(full);
  };
  for (const { segment } of splitShellSegments(cmd)) {
    const word = resolveCommandWord(segment);
    if (!word) continue;
    const toks = tokenizeArgs(segment.slice(word.charOffset));
    if (/^(cd|pushd|chdir|set-location|sl)$/.test(word.name)) {
      const target = toks.slice(1).find((t) => !t.startsWith("-"));
      if (target && !/[$~`%]/.test(target)) dir = resolve(dir, target);
      continue;
    }
    let i = 0;
    let name = cliName(word.name);
    if (PYTHON_RUNNERS.has(name) && (toks[1] || "").toLowerCase() === "run") {
      i = 2;
      while (i < toks.length && toks[i].startsWith("-")) i++;
      name = cliName(programName(toks[i] || ""));
    }
    const direct = /\.py$/i.test(toks[i] || "");
    if (!direct && !PYTHON_PROGRAM.test(name)) continue;
    runsPython = true;
    if (direct) { addFile(toks[i], dir); continue; }
    for (let j = i + 1; j < toks.length; j++) {
      const t = toks[j];
      if (t === "-c") break; // the code is in the command text, read below
      if (t === "-m") {
        const rel = (toks[j + 1] || "").split(".").join("/");
        if (rel) { addFile(`${rel}.py`, dir); addFile(join(rel, "__main__.py"), dir); }
        break;
      }
      if (/^-[XW]$/.test(t)) { j++; continue; }
      if (t.startsWith("-")) continue;
      addFile(t, dir);
      break; // the script; what follows are its own arguments
    }
  }
  if (!runsPython) return null;
  // `python < deploy.py`, `cat deploy.py | python`: any other .py the command names.
  for (const t of tokenizeArgs(cmd)) if (/\.py$/i.test(t)) addFile(t.replace(/^[<>]+/, ""), cwd);
  const scripts: string[] = [];
  const sources: string[] = [];
  const read = (path: string) => {
    if (scripts.includes(path)) return null;
    const source = readPythonSource(path);
    if (source === null) return null;
    scripts.push(path);
    sources.push(source);
    return source;
  };
  for (const file of files) {
    const source = read(file);
    if (source !== null) for (const dep of localPythonImports(source, dirname(file))) read(dep);
  }
  const text = [cmd, ...sources].join("\n");
  if (!FABRIC_CICD_PUBLISH.test(text)) return null;
  const deletes = FABRIC_CICD_UNPUBLISH.test(text);
  return { label: deletes ? "fabric-cicd publish (also unpublishes orphan items)" : "fabric-cicd publish", scripts, source: sources.join("\n"), deletes };
}

/** Where a fabric-cicd deploy goes, judged from the command line first (a
 *  multi-environment script takes its environment as an argument) and the
 *  script's string literals second. Blocked: the command names production; the
 *  script names production and the command names no dev or test; nothing says
 *  where it deploys. Asked: the command names dev or test (or the contract's dev
 *  workspace id), or the script names the contract's dev workspace id and no
 *  production. */
export function fabricCicdTarget(
  cmd: string,
  source: string,
  governance: Pick<SessionGovernance, "devWorkspaceId" | "productionNames">,
): { action: "block" | "ask"; reason: string; note: string } {
  const values = commandValues(cmd);
  if (PRODUCTION_WORD.test(cmd) || namesContractProduction(values, governance.productionNames)) {
    return { action: "block", reason: "the command names production", note: "" };
  }
  const literals = [...source.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)].map((m) => m[1] ?? m[2] ?? "");
  const scriptProd = literals.some((v) => PRODUCTION_WORD.test(v)) || namesContractProduction(literals, governance.productionNames);
  const dev = governance.devWorkspaceId;
  const named = values.map((v) => v.trim().toLowerCase()).find((v) => v === "dev" || v === "test" || (!!dev && v.includes(dev)));
  if (named) {
    const where = named === "dev" || named === "test" ? named : `the contract's dev workspace (${dev})`;
    return { action: "ask", reason: "", note: `Environment on the command line: ${where}.${scriptProd ? "\nWARNING: the script also names production; check that it takes its workspace from this argument." : ""}` };
  }
  if (scriptProd) return { action: "block", reason: "the script names production and the command does not name dev or test", note: "" };
  if (dev && `${cmd}\n${source}`.toLowerCase().includes(dev)) return { action: "ask", reason: "", note: `The script names the contract's dev workspace (${dev}).` };
  return { action: "block", reason: "nothing says which workspace it deploys to; name dev or test on the command line (for example --environment dev)", note: "" };
}

// --- Power BI Desktop reload guard (S31) ------------------------------------------
// The Desktop Bridge's `reload` discards unsaved Desktop edits unconditionally (its
// README says so), and the Report Authoring CLI's `preview` reloads the live window
// through the same bridge. Until now coop's only protection was the skill text
// ("run status first; stop on hasUnsavedChanges"). This gate enforces it: before a
// reload runs, coop reads `powerbi-desktop status` itself and asks (fails closed
// headlessly) when the targeted instance has unsaved changes, and blocks when the
// instance cannot be verified at all. Status output is read, never the command.

/** A Desktop reload found in a bash command: which instance it targets (by `--pid`
 *  or by the preview's `.Report` folder), or null when nothing reloads Desktop. */
export type DesktopReloadTarget = { label: string; pid: string | null; folder: string | null };

const PREVIEW_NON_RELOAD_FLAGS = new Set(["--status", "--close", "--close-all", "--list-hosts", "--screenshot"]);

export function desktopReloadTarget(cmd: string): DesktopReloadTarget | null {
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => t.replace(/^['"]|['"]$/g, ""));
    let i = 0;
    while (i < toks.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i]) || toks[i] === "sudo" || toks[i] === "command" || cliName(toks[i]) === "npx" || (cliName(toks[i - 1] || "") === "npx" && /^(-y|--yes)$/.test(toks[i])))) i++;
    const prog = cliName(toks[i] || "");
    const sub = (toks[i + 1] || "").toLowerCase();
    const rest = toks.slice(i + 2);
    if (prog === "powerbi-desktop" && sub === "reload") {
      return { label: "powerbi-desktop reload", pid: optionValue(rest, ["--pid"]), folder: null };
    }
    if (prog === "powerbi-report-author" && sub === "preview") {
      if (rest.some((t) => PREVIEW_NON_RELOAD_FLAGS.has(t) || [...PREVIEW_NON_RELOAD_FLAGS].some((f) => t.startsWith(`${f}=`)))) continue;
      if ((optionValue(rest, ["--host"]) || "desktop").toLowerCase() !== "desktop") continue;
      let folder: string | null = null;
      for (let j = 0; j < rest.length; j++) {
        const t = rest[j];
        if (t.startsWith("-")) { if (!t.includes("=") && /^--(host|group|dataset|scale)$/.test(t)) j++; continue; }
        folder = t;
        break;
      }
      const flag = rest.includes("--reload-with-model") ? " --reload-with-model" : rest.includes("--reload") ? " --reload" : "";
      return { label: `powerbi-report-author preview${flag}`, pid: null, folder };
    }
  }
  return null;
}

/** The `.Report` folder name that identifies a report, lower-cased: from a `.Report`
 *  folder path or a `.pbip`/`.pbix` file path (trailing separators ignored). */
function reportKey(path: string): string {
  const base = (path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "").toLowerCase();
  return base.replace(/\.(pbip|pbix)$/, ".report");
}

/** How to run `powerbi-desktop status` through `pi.exec` (which spawns without a
 *  shell). The npm global install on Windows is a `powerbi-desktop.cmd` shim that
 *  a shell-less spawn cannot start, so locate the shim's package on PATH and run
 *  its `dist/cli.js` with the node that runs Pi. Elsewhere the shim is a script. */
export function desktopStatusCommand(
  pid: string | null,
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
  exists: (path: string) => boolean = existsSync,
  node: string = process.execPath,
): { bin: string; args: string[] } {
  const args = ["status", ...(pid ? ["--pid", pid] : [])];
  if (platform !== "win32") return { bin: "powerbi-desktop", args };
  const dirs = String(env.PATH || env.Path || "").split(";").map((d) => d.trim()).filter(Boolean);
  for (const dir of dirs) {
    if (!exists(join(dir, "powerbi-desktop.cmd"))) continue;
    const cli = join(dir, "node_modules", "@microsoft", "powerbi-desktop-bridge-cli", "dist", "cli.js");
    if (exists(cli)) return { bin: node, args: [cli, ...args] };
  }
  return { bin: "powerbi-desktop", args };
}

export type DesktopReloadDecision =
  | { action: "allow"; pid: string }
  | { action: "ask"; pid: string; file: string }
  | { action: "block"; reason: string };

/** Decide a Desktop reload from `powerbi-desktop status` output. Fails closed: an
 *  unreadable status, a missing or unconnected instance, or an unstated unsaved
 *  flag blocks; `hasUnsavedChanges: true` asks; only a connected, clean instance
 *  passes. Without `--pid` the preview's `.Report` folder picks the instance; when
 *  nothing identifies one, every connected instance must be clean. */
export function decideDesktopReload(statusJson: string, target: DesktopReloadTarget): DesktopReloadDecision {
  let parsed: any;
  try { parsed = JSON.parse(statusJson); } catch { return { action: "block", reason: "`powerbi-desktop status` printed no readable JSON" }; }
  const instances: any[] = Array.isArray(parsed?.instances) ? parsed.instances : [];
  const connected = instances.filter((x) => x && x.bridgeStatus === "connected");
  const judge = (inst: any): DesktopReloadDecision => {
    const pid = String(inst.pid);
    const file = String(inst.currentFilePath || inst.reportDir || "");
    if (inst.hasUnsavedChanges === true) return { action: "ask", pid, file };
    if (inst.hasUnsavedChanges === false) return { action: "allow", pid };
    return { action: "block", reason: `Desktop instance ${pid} did not report its unsaved-changes state` };
  };
  if (target.pid) {
    const inst = instances.find((x) => x && String(x.pid) === String(target.pid));
    if (!inst) return { action: "block", reason: `no Desktop Bridge instance with pid ${target.pid}` };
    if (inst.bridgeStatus !== "connected") return { action: "block", reason: `Desktop instance ${target.pid} is ${inst.bridgeStatus || "not connected"}` };
    return judge(inst);
  }
  if (!connected.length) return { action: "block", reason: "no connected Power BI Desktop instance" };
  if (target.folder) {
    const want = reportKey(target.folder);
    const matches = connected.filter((x) => reportKey(String(x.reportDir || "")) === want || reportKey(String(x.currentFilePath || "")) === want);
    if (matches.length === 1) return judge(matches[0]);
  }
  const dirty = connected.map(judge).find((d) => d.action !== "allow");
  return dirty || { action: "allow", pid: connected.map((x) => String(x.pid)).join(",") };
}

/** F2: is `p` (relative to `cwd`) inside this client's backups or drafts folder
 *  (`<profile dir>/backups`, `<profile dir>/drafts`)? Writes there never need
 *  approval: they are coop's own copies and proposals, not source. Lexical, on
 *  the resolved path; a link out of the folder is still judged by its target
 *  name (the secret and SQL checks below see nothing under these folders). */
export function isClientWorkPath(p: string, cwd: string, env: Record<string, string | undefined> = process.env): boolean {
  if (!p) return false;
  const full = resolve(cwd || ".", p);
  const key = (x: string) => (process.platform === "win32" ? x.toLowerCase() : x);
  const profile = coopProfileDir(env);
  for (const folder of [join(profile, "backups"), join(profile, "drafts")]) {
    const base = key(resolve(folder));
    const target = key(full);
    if (target.startsWith(base + "/") || target.startsWith(base + "\\")) return true;
  }
  return false;
}

/** Does this path look like a secret (private key / credential / .env) the agent
 *  shouldn't read or write? Public keys (.pub) and *.example/.sample are excluded. */
export function isSecretPath(p: string): boolean {
  const base = (p.split(/[/\\]/).pop() || "").toLowerCase();
  if (base.endsWith(".pub")) return false; // public keys are fine
  // Credential stores named by their folder (#9): git's plain-text store, the
  // GitHub CLI's hosts file, Docker's registry logins, kubeconfigs.
  const lower = p.replace(/\\/g, "/").toLowerCase();
  if (base === ".git-credentials" || /^kubeconfig(\.|$)/.test(base)) return true;
  if (/(^|\/)gh\/hosts\.ya?ml$/.test(lower) || /(^|\/)\.docker\/config\.json$/.test(lower) || /(^|\/)\.kube\/config$/.test(lower)) return true;
  if (/^\.env(\.|$)/.test(base) && !/\.(example|sample|template|dist)$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(base)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/.test(base)) return true;
  if (/^(\.npmrc|\.pypirc|\.netrc|\.pgpass|credentials)$/.test(base)) return true;
  if (base === PROD_UNLOCK_FILE) return true; // the human-only production unlock (G1)
  if (/(^|[._-])secrets?([._-]|$)/.test(base) && /\.(ya?ml|json|env|txt|conf|ini)$/.test(base)) return true;
  // Provider and Azure sign-in stores (#365): Pi/coop keep model logins in
  // `<agent dir>/auth.json` (Codex and Composer use the same name), the Azure CLI
  // keeps tokens in its MSAL cache. Pi's models.json can carry API keys too.
  if (base === "auth.json" || base === "accesstokens.json" || /^msal_token_cache\./.test(base) || /^service_principal_entries\./.test(base)) return true;
  if (base === "models.json" && isAgentDirFile(p)) return true;
  return false;
}

/** True when the file sits directly in a Pi agent dir: the one this session
 *  loads, coop's isolated one, your personal `~/.pi/agent`, or any folder named
 *  `agent` (the shape of all three). */
function isAgentDirFile(p: string): boolean {
  const parent = dirname(p.replace(/\\/g, "/"));
  if (basename(parent).toLowerCase() === "agent") return true;
  try {
    const dir = resolve(parent).toLowerCase();
    return [coopAgentDir(), coopIsolatedAgentDir(), personalPiAgentDir()].some((d) => resolve(d).toLowerCase() === dir);
  } catch { return false; }
}

/** The real file behind a path that is (or runs through) a symlink or junction
 *  and looks like a secret there, or null (#367). Relative paths resolve
 *  against the session's folder and `~` against home, as the file tools do.
 *  A check before the call, not a sandbox: it catches an innocent-looking link,
 *  not a link swapped after approval. */
export function secretLinkTarget(p: string, cwd: string): string | null {
  const chain = linkChain(p, cwd);
  // The first entry is the path as written; the gate already checked its name.
  for (const hop of chain.slice(1)) if (isSecretPath(hop)) return hop;
  return null;
}

/** Every path a file tool's write could land on, following symlinks and
 *  junctions one component at a time (#371): the path as written, each link on
 *  the way, the final destination even when it does not exist yet (a dangling
 *  link), and that file's real name when it exists (a Windows short name). A
 *  check before the call, not a sandbox. */
export function linkChain(p: string, cwd: string): string[] {
  if (!p) return [];
  const out: string[] = [];
  try {
    const expanded = p === "~" || /^~[/\\]/.test(p) ? join(coopHomeDir(), p.slice(1)) : p;
    const full = resolve(cwd || ".", expanded);
    out.push(full);
    const split = (abs: string) => { const root = parse(abs).root; return { root, parts: abs.slice(root.length).split(/[/\\]+/).filter(Boolean) }; };
    let { root: cur, parts } = split(full);
    let hops = 0;
    while (parts.length > 0) {
      const name = parts.shift() as string;
      if (name === ".") continue;
      if (name === "..") { cur = dirname(cur); continue; }
      const next = join(cur, name);
      let link = false;
      try { link = lstatSync(next).isSymbolicLink(); } catch { /* missing: kept as written */ }
      if (link && hops++ < 40) {
        out.push(next);
        // Windows reports junction targets as \\?\C:\...
        const target = readlinkSync(next).replace(/^\\\\\?\\/, "");
        const resolved = split(resolve(cur, target));
        cur = resolved.root;
        parts = [...resolved.parts, ...parts];
        continue;
      }
      cur = next;
    }
    if (cur !== full) out.push(cur);
    if (existsSync(cur)) {
      const real = realpathSync.native(cur);
      if (!out.includes(real)) out.push(real);
    }
  } catch { /* best effort: the name as written is still checked */ }
  return out;
}

/** True when a write to `p` would land on the production unlock (#371): its name
 *  anywhere along the link chain, or the very file the unlock lives in (a hard link). */
export function writesProdUnlock(p: string, cwd: string): boolean {
  if ((p.split(/[/\\]/).pop() || "").toLowerCase() === PROD_UNLOCK_FILE) return true;
  const chain = linkChain(p, cwd);
  if (chain.some((hop) => basename(hop).toLowerCase() === PROD_UNLOCK_FILE)) return true;
  try {
    const grant = statSync(join(coopProfileDir(), PROD_UNLOCK_FILE), { bigint: true });
    const last = chain.at(-1);
    if (last && existsSync(last)) { const st = statSync(last, { bigint: true }); if (st.ino === grant.ino && st.dev === grant.dev) return true; }
  } catch { /* no grant file: nothing to alias */ }
  return false;
}

/** The files that tell the guardrails which environment a SQL call reaches
 *  (`_coop_target.environment`, read by managedSqlEnvironment): the shared
 *  `<agent dir>/mcp-adapter.json` and each launch folder's copy under
 *  `<agent dir>/mcp/`. coop's onboard and sync write them; a session that
 *  rewrote one could relabel production as dev and skip the production gate. */
function isManagedMcpConfigPath(p: string, agentDir: string, platform: string = process.platform): boolean {
  const norm = (s: string) => { const r = resolve(s); return platform === "win32" ? r.toLowerCase() : r; };
  // The agent dir as named and with its links followed: a linked agent dir is the same folder.
  return [...new Set([agentDir, nearestRealPath(agentDir)])].some((dir) =>
    norm(p) === norm(join(dir, "mcp-adapter.json")) || (/\.json$/i.test(p) && norm(dirname(p)) === norm(join(dir, "mcp"))));
}

/** True when a write to `p` would land on a managed MCP config: by its path, any
 *  link along the way, or a hard link to the live file (the same checks as the
 *  production unlock, #371). */
export function writesManagedMcpConfig(p: string, cwd: string, agentDir: string = coopAgentDir()): boolean {
  if (!p) return false;
  const chain = linkChain(p, cwd);
  // Each hop as written and by its real name: on Windows a short name (RUNNER~1) and
  // the long one name the same folder, and a launch copy that does not exist yet has
  // no file to compare by identity.
  if (chain.some((hop) => isManagedMcpConfigPath(hop, agentDir) || isManagedMcpConfigPath(nearestRealPath(hop), agentDir))) return true;
  try {
    const last = chain.at(-1);
    if (last && existsSync(last)) {
      const st = statSync(last, { bigint: true });
      if (st.ino === 0n) return false;
      for (const live of new Set([join(agentDir, "mcp-adapter.json"), managedMcpConfigPath(agentDir)])) {
        try { const g = statSync(live, { bigint: true }); if (g.ino === st.ino && g.dev === st.dev) return true; } catch { /* not there */ }
      }
    }
  } catch { /* best effort: the path as written was checked */ }
  return false;
}

/** What names the managed MCP config in any shell text: the shared file, a launch
 *  copy (`<12 hex>.json`), the variables that say where the agent dir and the
 *  launch copy are, a COOP_DIR-based agent path, and the generator itself. */
const MANAGED_MCP_NAMED = /mcp-adapter\.json|(?<![0-9A-Za-z_-])[0-9a-f]{12}\.json|COOP_MCP_CONFIG|PI_CODING_AGENT_DIR|COOP_AGENT_DIR|COOP_DIR[^\s;|&]*agent|mcp_config\.py/i;
/** coop's launcher wherever a shell text can hold it: the bare name or a path to
 *  it, with or without its Windows suffix. Not a folder on the way somewhere
 *  (`coop/src`), another file (`coop.md`) or a longer name (`.coop`, `coop-agent`). */
const COOP_PROGRAM = /(?<![A-Za-z0-9_.-])coop(?:\.(?:cmd|ps1|exe|bat))?(?![A-Za-z0-9_.:\\/-])/i;
/** What writes the config when run directly, past the launcher that keeps a
 *  session from rewriting it: the two scripts behind `coop sync` and `coop
 *  onboard`, coop's own scripts that run the first of them (`scripts/update.ps1`,
 *  `scripts/install.ps1`, `scripts/doctor.ps1`), and the two functions that do
 *  the writing. */
const MCP_CONFIG_SCRIPT = /(?<![A-Za-z0-9_-])(?:sync\.ps1|onboard\.py|scripts[\\/]+(?:update|install|doctor)\.ps1|Update-CoopManagedMcpConfig|refresh_mcp)(?![A-Za-z0-9_-])/i;
/** coop subcommands that are no launch and leave the config as it is (the
 *  dispatch table at the end of bin/coop.ps1). Every other first word, and no
 *  word at all, starts Pi, and a launch writes the config again from
 *  `.coop/project.yml`, which a session can edit; so do `sync`, `onboard`,
 *  `desktop` and `launch-spec` as far as this check goes. */
const COOP_KEEPS_MCP_CONFIG = new Set(["--no-launch", "doctor", "update", "install", "web", "profile", "teamai", "context-budget", "unlock-prod", "init", "project", "folders", "startup", "cleanup", "settings", "new-skill", "new-prompt", "release", "data-doc", "catalog", "schema", "support", "feedback", "fabric", "fab", "add", "remove", "uninstall", "list", "config", "pi", "version", "--version", "-V", "help", "--help", "-h"]);

/** Is this simple command coop itself with a subcommand that leaves the config
 *  as it is? `coop dev <x>` is `<x>`, as bin/coop.ps1 unwraps it (`coop dev` alone
 *  prints the maintainer commands). A subcommand the shell still expands is not
 *  read, and neither is a call with a `NAME=value` before it (PATH, COOP_DIR …
 *  change which coop runs, or where). */
function coopCallKeepsMcpConfig(c: SimpleShellCommand): boolean {
  const head = c.words[0];
  if (!head || head.dynamic || c.assigns.length || cliName(head.text) !== "coop") return false;
  let args = c.words.slice(1);
  if (args[0] && !args[0].dynamic && args[0].text === "dev") {
    if (!args[1] || (!args[1].dynamic && ["help", "--help", "-h"].includes(args[1].text))) return true;
    args = args.slice(1);
  }
  return !!args[0] && !args[0].dynamic && COOP_KEEPS_MCP_CONFIG.has(args[0].text);
}

/** Does a shell line run something that writes the managed MCP config again:
 *  coop in any way but a subcommand that keeps it, or one of the two scripts
 *  behind `coop sync` and `coop onboard`? The same reading as the SQL client
 *  rule: the name is looked for in every reading of the line (namedInShellText),
 *  wherever it sits (after `if` or `time`, behind a redirect, in `$(…)`, in the
 *  string `bash -c`, `eval` or `ssh` runs). A line that holds it runs unasked only
 *  when the strict reader reads the line in full and every command that names it
 *  is one of these: a command that only reads, holds the name as a plain
 *  argument and pipes into nothing that could run it (`cat scripts/onboard.py`,
 *  `grep -rn "coop sync" docs`, `ps aux | grep coop`), for the word coop also one
 *  that only writes text to a file (`echo "coop notes" >> notes.md`); a `gh pr`
 *  or `gh issue` command
 *  (its title and body go to GitHub); a `cd`; or, for coop, the launcher itself
 *  at the command position with a subcommand that keeps the config (`coop
 *  doctor`, `coop dev version`), also inside a word that is a command line
 *  itself. The text of a here-document that cat, tee or git take is not read
 *  when nothing on the line can run it. */
function runsMcpConfigWriter(cmd: string, powershell: boolean): boolean {
  const line = (/\$\(|`/.test(cmd) ? cmd : blankDataHereDocs(cmd)).trim();
  const read = readShellStrictly(line, powershell);
  for (const name of [COOP_PROGRAM, MCP_CONFIG_SCRIPT]) {
    const names = (word: ShellWord) => namedInShellText(name, word.text, true) !== null;
    if (!namedInShellText(name, line) && !(read && strictWords(read).some(names))) continue;
    // Does this line run it? A line that is not read in full, or where no word holds the name, does.
    const runs = (commands: SimpleShellCommand[] | null, depth: number): boolean => {
      if (!commands) return true;
      let held = false;
      for (const [i, c] of commands.entries()) {
        const holding = strictWords({ commands: [c] }).filter(names);
        if (!holding.length) continue;
        held = true;
        // What feeds a reading command cannot run that command's own arguments
        // (`ps aux | grep coop`); what its output goes on to could (`echo coop | sh`).
        if (shellNameIsProse(c, pipelineAt(commands, i, true), names, name === COOP_PROGRAM)) continue;
        const head = c.words[0];
        const program = head && !head.dynamic && !c.assigns.length ? programName(head.text) : "";
        if (program === "gh" && /^(?:pr|issue)$/.test(c.words.slice(1).find((w) => !w.text.startsWith("-"))?.text || "")) continue;
        if (name !== COOP_PROGRAM) return true;
        if (program === "cd" || program === "pushd" || program === "popd") continue;
        for (const word of holding) {
          // The launcher itself: fine as the command word with a subcommand that keeps the config.
          if (!word.dynamic && cliName(word.text) === "coop") { if (word === head && coopCallKeepsMcpConfig(c)) continue; return true; }
          // Any other word that holds the name may be a command line: read it the same way.
          const inner = depth < 3 ? readShellStrictly(word.text) : null;
          if (!inner || (strictWords(inner).length === 1 && strictWords(inner)[0].text === word.text) || runs(inner.commands, depth + 1)) return true;
        }
      }
      return !held;
    };
    if (runs(read ? read.commands : null, 0)) return true;
  }
  return false;
}

/** Stand-ins for the characters of a shell word that the shell takes as they
 *  stand (see shellWordLiterals). */
const SHELL_LITERAL_CHARS = "*?[]{},.";
const withoutShellLiterals = (text: string) => text.replace(/[\uE000-\uE007]/g, (c) => SHELL_LITERAL_CHARS[c.charCodeAt(0) - 0xe000]);
/** The same for the `.` alone: a quoted or escaped `.` is marked only so that
 *  the brace reader does not take it for half of a `..` range (`{a'.'.b}` is
 *  no range to bash), and is a plain `.` everywhere else. */
const withoutLiteralDots = (text: string) => text.replace(/\uE007/g, ".");

/** One shell word (as shellWords splits it) with its quotes removed, where each
 *  `*`, `?`, `[`, `]`, `{`, `}`, `,` and `.` the shell would not expand is swapped for
 *  a stand-in: one inside '…', "…" or $'…', and with `escapes` (bash) one after a
 *  backslash, which is dropped. Without `escapes` a backslash is a plain
 *  character, as in a Windows path. A `${NAME}` is kept as written, and the `$`
 *  of a `$"…"` is dropped, as bash drops it. So only a
 *  character the shell expands still reads as a glob or a brace
 *  (firstShellExpansion); withoutShellLiterals gives the plain text back.
 *  `quotedGlobs` (PowerShell) leaves a quoted `*`, `?`, `[` and `]` as they are:
 *  there the command expands a wildcard itself, quoted or not. */
function shellWordLiterals(raw: string, escapes: boolean, quotedGlobs = false): string {
  let out = "", quote = "";
  const shellLiteral = (ch: string) => (quotedGlobs && "*?[]".includes(ch) ? ch : SHELL_LITERAL_CHARS.includes(ch) ? String.fromCharCode(0xe000 + SHELL_LITERAL_CHARS.indexOf(ch)) : ch);
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "$" && raw[i + 1] === "{" && quote !== "'") {
      const end = raw.indexOf("}", i);
      if (end > 0) { out += raw.slice(i, end + 1); i = end; continue; }
    }
    if (!quote) {
      if (ch === "$" && raw[i + 1] === "'") {
        const body = decodeAnsiC(raw, i + 2);
        if (body) { out += [...body.text].map(shellLiteral).join(""); i = body.end; continue; }
        quote = "'"; i++; continue;
      }
      // `$"…"` is bash's translated string: the text of "…", with the `$` dropped.
      if (ch === "$" && raw[i + 1] === '"') continue;
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (ch === "\\" && escapes && i + 1 < raw.length) { out += shellLiteral(raw[++i]); continue; }
      out += ch;
      continue;
    }
    if (ch === quote) { quote = ""; continue; }
    if (ch === "\\" && escapes && quote === '"' && /["\\$`]/.test(raw[i + 1] || "")) { out += shellLiteral(raw[++i]); continue; }
    out += shellLiteral(ch);
  }
  return out;
}

/** Where the brace expansion that the `{` at `at` opens ends, as bash reads
 *  one, or -1 when it opens none: at the first `}` of its own level that has a
 *  `,` or a `..` of that level before it (a `..` right before a `}` does not
 *  count: `{..}`). A `}` with no `,` before it closes
 *  nothing (`{a}b,c}` is `a}b` and `c`), and a `{` that only holds other braces
 *  expands to nothing itself (`{{.Names}}`, `{a:{b:1}}`). */
function braceClose(word: string, at: number): number {
  let level = 0, splits = false;
  for (let i = at + 1; i < word.length; i++) {
    const ch = word[i];
    if (ch === "{") level++;
    else if (ch === "}") { if (level) level--; else if (splits) return i; }
    else if (!level && (ch === "," || (ch === "." && word[i + 1] === "." && word[i + 2] !== "}"))) splits = true;
  }
  return -1;
}

/** Where the first character the shell expands sits in a word read by
 *  shellWordLiterals, or -1: `*`, `?`, a `[…]` set, or a brace expansion
 *  (`{a,b}`, `{1..3}`). A lone `{`, `{}`, `{a}`, `{{a}}` and `HEAD@{1}` expand to nothing. */
function firstShellExpansion(word: string): number {
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (ch === "*" || ch === "?") return i;
    if (ch === "[" && word.indexOf("]", i + 2) > 0) return i;
    if (ch === "{" && braceClose(word, i) >= 0) return i;
  }
  return -1;
}

/** The spellings a word's brace expansions stand for, read the way bash
 *  expands them: the first `{` that opens one (braceClose), each alternative
 *  between the `,` of its own level read in turn, then the rest of the word. So
 *  `a.{b,c}` is `a.b` and `a.c`, a brace in a brace is read (`{a,{b,c}}`), and
 *  one that opens nothing stays as written (`{a,{b}}` is `a` and `{b}`). A
 *  brace with no `,` is a range and becomes `*`. Null when the word stands for
 *  more spellings than the budget holds, or starts with a `{}` that could open
 *  a brace: the caller then takes it that any name could match. */
function braceAlternatives(pattern: string, budget = { left: 4096 }): string[] | null {
  let open = pattern.indexOf("{"), close = -1;
  while (open >= 0 && (close = braceClose(pattern, open)) < 0) open = pattern.indexOf("{", open + 1);
  if (open < 0) return [pattern];
  // Bash leaves a `{}` at the start alone and expands a `{''}`; with the quotes
  // gone the two read the same here, so neither is read.
  if ((!open && pattern[1] === "}") || --budget.left < 0) return null;
  const inside = pattern.slice(open + 1, close);
  let alternatives = ["*"];
  if (inside.includes(",")) {
    alternatives = [];
    for (let i = 0, from = 0, level = 0; i <= inside.length; i++) {
      const ch = inside[i];
      if (ch === "{") level++;
      else if (ch === "}" && level) level--;
      else if (i === inside.length || (ch === "," && !level)) {
        const read = braceAlternatives(inside.slice(from, i), budget);
        if (!read) return null;
        alternatives.push(...read);
        from = i + 1;
      }
    }
  }
  const rest = braceAlternatives(pattern.slice(close + 1), budget);
  if (!rest || (budget.left -= alternatives.length * rest.length) < 0) return null;
  return alternatives.flatMap((alternative) => rest.map((after) => pattern.slice(0, open) + alternative + after));
}

/** Does a word (read by shellWordLiterals) hold a `{` that is never closed, with
 *  a `,` or a `..` after it? Bash takes such a word as it stands; this check
 *  does not rely on having cut the word where bash does, and counts it as a
 *  brace it cannot read. A lone `{`, `{}` and `HEAD@{1}` are not one. */
function unclosedBrace(word: string): boolean {
  const open: number[] = [];
  for (let i = 0; i < word.length; i++) {
    if (word[i] === "{") open.push(i);
    else if (word[i] === "}") open.pop();
  }
  return open.some((at) => /,|\.\./.test(word.slice(at)));
}

/** Could one part of a glob (the text between two path separators, read by
 *  shellWordLiterals) match this file or folder name? In bash `*` and `?` skip a
 *  dot name unless the pattern starts with a dot; with `dots` (PowerShell) they
 *  match one. */
type GlobRules = { ignoreCase: boolean; dots: boolean };
function globPartCouldMatch(part: string, name: string, rules: GlobRules): boolean {
  const patterns = braceAlternatives(part);
  if (!patterns) return true;
  return patterns.some((pattern) => {
    if (!rules.dots && name.startsWith(".") && !pattern.startsWith(".")) return false;
    let rx = "";
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      const close = ch === "[" ? pattern.indexOf("]", i + 2) : -1;
      if (ch === "*") rx += ".*";
      else if (ch === "?") rx += ".";
      else if (close > 0) { rx += `[${withoutShellLiterals(pattern.slice(i + 1, close)).replace(/^!/, "^").replace(/[\\\]]/g, "\\$&")}]`; i = close; }
      else rx += withoutShellLiterals(ch).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    try { return new RegExp(`^${rx}$`, rules.ignoreCase ? "i" : "").test(name); } catch { return true; }
  });
}

/** Can a glob, as its parts below one folder, expand to the path `target` (the
 *  folder names from that same folder down), or with `below` to anything under
 *  it? A glob stands for paths of exactly as many parts as it has, so `/*`
 *  reaches nothing four folders down; a `**` part stands for no folder or any
 *  number of them, dot names left out unless `rules.dots`. */
function globCouldReach(parts: string[], target: string[], below: boolean, rules: GlobRules): boolean {
  const from = (p: number, t: number): boolean => {
    if (t === target.length) return below || p === parts.length;
    if (p === parts.length) return false;
    if (parts[p].includes("**")) {
      for (let skip = t; skip <= target.length; skip++) {
        if (from(p + 1, skip)) return true;
        if (skip < target.length && target[skip].startsWith(".") && !rules.dots) break;
      }
      return false;
    }
    return globPartCouldMatch(parts[p], target[t], rules) && from(p + 1, t + 1);
  };
  return from(0, 0);
}

/** A shell command that can reach a managed MCP config. Fail closed: it names
 *  the file, a launch copy, the agent dir's variables or the generator in any
 *  spelling (quotes and backslash escapes dropped first); it runs coop in a way
 *  that writes the config again, or one of the scripts that do (runsMcpConfigWriter);
 *  a word resolves to the file, the agent's `mcp` folder or anything in it (after
 *  a literal `cd`, along links, or as a glob or brace the shell expands and that
 *  can reach them); or a command that does more than read names the agent folder
 *  itself. A word that may be a command line itself (the string `bash -c` runs,
 *  a `$(…)`) is read the same way, two levels down. Reading the config is fine
 *  with the read tool; from the shell the command could just as well rewrite it,
 *  so it asks. */
export function touchesManagedMcpConfig(cmd: string, cwd: string, agentDir: string = coopAgentDir(), powershell = false): boolean {
  const unquoted = (cmd || "").replace(/\\\r?\n/g, "").replace(/['"`^]/g, "");
  const texts = [cmd || "", unquoted, unquoted.replace(/\\/g, "")];
  if (texts.some((text) => MANAGED_MCP_NAMED.test(text))) return true;
  if (runsMcpConfigWriter(cmd || "", powershell)) return true;
  const win = process.platform === "win32";
  const key = (p: string) => { const k = p.replace(/\\/g, "/").replace(/\/+$/, ""); return win ? k.toLowerCase() : k; };
  const agents = [...new Set([key(resolve(agentDir)), key(nearestRealPath(agentDir))])];
  // The agent's `mcp` folder spelled out anywhere in the text, a home spelling
  // expanded: inside a program's own string too (`python3 -c "open('…/mcp/x.json', 'w')"`).
  const spelled = texts.map((text) => key(text.replace(/(?<![\w\\/.~-])~(?=[\\/])|\$\{(?:HOME|USERPROFILE)\}|\$env:(?:HOME|USERPROFILE)\b|%(?:HOME|USERPROFILE)%|\$(?:HOME|USERPROFILE)\b/gi, coopHomeDir())));
  // … or by its path below the home folder alone, for a program that puts the
  // two together itself (`process.env.HOME + '/.coop/agent/mcp/x.json'`).
  const homeKey = key(nearestRealPath(coopHomeDir()));
  const tails = agents.flatMap((a) => [a, ...(a.startsWith(`${homeKey}/`) ? [a.slice(homeKey.length)] : [])]);
  // At every place the text spells it: a folder beside it named first (`mcp-servers`) hides nothing.
  const spellsMcp = (text: string, a: string) => {
    for (let at = text.indexOf(`${a}/mcp`); at >= 0; at = text.indexOf(`${a}/mcp`, at + 1)) {
      if (!/[A-Za-z0-9_.-]/.test(text.charAt(at + a.length + 4))) return true;
    }
    return false;
  };
  if (tails.some((a) => spelled.some((text) => spellsMcp(text, a)))) return true;
  const inMcp = (k: string) => agents.some((a) => k === `${a}/mcp` || k.startsWith(`${a}/mcp/`) || k === `${a}/mcp-adapter.json`);
  // The agent folder, or a folder above it inside the profile folder (~/.coop)
  // or, with isolation off, inside the folder that holds the personal Pi's
  // agent folder (~/.pi): moved away, another one can take its place.
  const personal = personalPiAgentDir();
  const holders = [nearestRealPath(coopProfileDir()), dirname(resolve(personal)), dirname(nearestRealPath(personal))].map(key);
  const holdsMcp = (k: string) => agents.some((a) => k === a || (a.startsWith(`${k}/`) && holders.some((h) => k === h || k.startsWith(`${h}/`))));
  const home = coopHomeDir();
  // `~name` is a home folder bash looks up: taken for this one, the safe side.
  const expand = (t: string) => t.replace(/^~[A-Za-z0-9._-]*(?=$|[\\/])/, home).replace(/\$\{(?:HOME|USERPROFILE)\}|\$env:(?:HOME|USERPROFILE)\b|%(?:HOME|USERPROFILE)%|\$(?:HOME|USERPROFILE)\b/gi, home);
  // Could a glob below the folder `head` expand to the config, or (for a command
  // that does more than read) to the agent folder or a folder above it inside the
  // profile folder? The same paths a plain word is checked against, below.
  const globRules: GlobRules = { ignoreCase: win, dots: powershell };
  const globReaches = (head: string, parts: string[], alsoFolders: boolean): boolean => {
    // No part left: a `..` took the path back to `head` itself (`agent/ex*/..`).
    if (inMcp(head) || (alsoFolders && !parts.length && holdsMcp(head))) return true;
    for (const a of agents) {
      if (head !== a && !a.startsWith(`${head}/`)) continue;
      const down = head === a ? [] : a.slice(head.length + 1).split("/");
      if (globCouldReach(parts, [...down, "mcp"], true, globRules) || globCouldReach(parts, [...down, "mcp-adapter.json"], false, globRules)) return true;
      if (!alsoFolders) continue;
      for (let n = 1; n <= down.length; n++) {
        if (holdsMcp(`${head}/${down.slice(0, n).join("/")}`) && globCouldReach(parts, down.slice(0, n), false, globRules)) return true;
      }
    }
    return false;
  };
  // A word whose braces are not read (more spellings than braceAlternatives
  // takes, a `{}` at the start that could open one, or one left open): could it
  // still expand to the config from the folder its path names before the first
  // brace or glob? It could when that folder lies in the agent's `mcp` folder, when the
  // rest climbs back up with a `..` (written out, or put together from the
  // dots of two alternatives: `{.,x}.`) or starts over at the home folder with
  // a `~`, or when the word has enough parts to get from that folder down to
  // the config (no expansion goes deeper than the word has parts; a `**` goes
  // any depth), or with `alsoFolders` down to the agent folder or one above it.
  // With no folder spelled before the brace, the brace itself can be the start
  // of the path, or hold the option's letter or the `name=` the path follows:
  // then a separator or a `~` anywhere after it counts, from any folder, unless
  // the whole command only reads. `spelledOnly` (a brace left open, which bash takes as
  // it stands): only a folder the word spells out counts, so program text cut
  // at a blank (`print({1,`) is not held against the folder it is typed in.
  const plainRead = commandOnlyReads(cmd || "");
  const unreadBraceReaches = (word: string, dir: string, spelledOnly: boolean, alsoFolders: boolean): boolean => {
    const glob = firstShellExpansion(word);
    const first = glob >= 0 ? Math.min(glob, word.indexOf("{")) : word.indexOf("{");
    const cut = Math.max(word.lastIndexOf("/", first), word.lastIndexOf("\\", first));
    if (spelledOnly && cut < 0) return false;
    const rest = word.slice(cut + 1);
    if (/(?:^|[\\/{},])\.(?:\.(?:$|[\\/{},])|[{},])|[{,]~(?:$|[\\/},])/.test(rest)) return true;
    if (cut < 0 && !plainRead && /[\\/~]/.test(word.slice(first))) return true;
    let head: string;
    try { head = key(nearestRealPath(resolveDir(cut >= 0 ? withoutShellLiterals(word.slice(0, cut + 1)) : ".", dir))); } catch { return false; }
    if (inMcp(head)) return true;
    const depth = rest.includes("**") ? Infinity : rest.split(/[\\/]+/).filter(Boolean).length;
    return agents.some((a) => {
      if (head !== a && !a.startsWith(`${head}/`)) return false;
      const down = head === a ? [] : a.slice(head.length + 1).split("/");
      if (depth > down.length) return true;
      return alsoFolders && down.some((_, n) => n < depth && holdsMcp(`${head}/${down.slice(0, n + 1).join("/")}`));
    });
  };
  // What a word can name: itself, what follows a `name=`, and what follows each
  // of an option's letters, glued on (`-C/x`, `-t/x`, `-xzC/x`).
  const wordViews = (whole: string): string[] => {
    const views = [whole, whole.slice(whole.indexOf("=") + 1)];
    for (let k = 2; k < whole.length && /^-[A-Za-z0-9]+$/.test(whole.slice(0, k)); k++) views.push(whole.slice(k));
    return views;
  };
  // One command line, then each one a word of it may hold: what a `$(…)`, a
  // backtick or a `<(…)` runs, and a quoted string with a blank in it (the string
  // `bash -c`, `eval` or `ssh` runs).
  const reaches = (text: string, from: string, depth: number): boolean => {
    let dir = from;
    for (const { segment } of splitShellSegments(text)) {
      const words = shellWords(segment.trim());
      // Each word as this shell reads it: in bash a backslash escapes the next character.
      const toks = words.map((w) => withoutShellLiterals(shellWordLiterals(w.raw, !powershell)).replace(/^\(+/, ""));
      const first = programName(toks[0] || "");
      const moves = first === "cd" || first === "pushd";
      const reads = moves || segmentOnlyReads(segment);
      for (const [at, { raw }] of words.entries()) {
        // The word as bash reads it (a backslash escapes) and as a Windows path
        // (a backslash is a separator), each with its views.
        const views = new Set<string>();
        for (const escapes of [false, true]) {
          // Without the `(` and `)` of a subshell glued to it: `(cd x && rm -r mcp)`.
          const bare = shellWordLiterals(raw, escapes, powershell).replace(/^\(+/, "").replace(/^\d*[<>&|]+/, "");
          for (const whole of [bare, bare.replace(/\)+$/, "")]) for (const view of wordViews(whole)) views.add(view);
        }
        for (const view of views) {
          // The braces of a `${…}` are no brace expansion: it reads as a lone `$`.
          const marked = expand(view).replace(/\$\{[^}]*\}/g, "$");
          if (!marked) continue;
          // A brace is expanded on the whole word, before the path is split: an
          // alternative may hold a separator (`~/.coop/{agent/mcp,x}`), or the
          // `~` bash expands once the brace is gone (`{~/.coop/agent,x}/mcp`).
          const word = withoutLiteralDots(marked);
          const spellings = braceAlternatives(marked)?.map(withoutLiteralDots);
          if ((!spellings || unclosedBrace(word)) && unreadBraceReaches(word, dir, !!spellings, !reads && at > 0)) return true;
          // Each spelling has its views too: a brace can put the option's
          // letter or the `name=` together (`-{v,t/x}`, `{conv=notrunc,of=/x}`).
          for (const spelling of new Set((spellings || []).flatMap(wordViews))) {
            // A spelling the shell still works out (a `$`, a backtick) is not
            // read. That is judged here, one spelling at a time: a `$` in one
            // alternative (`{,$}~/.coop/…`) hides nothing of the others.
            if (/[$`]/.test(spelling)) continue;
            // `~+` is the folder the command runs in.
            const v = expand(spelling.replace(/^~\+(?=$|[\\/])/, () => dir));
            const wild = firstShellExpansion(v);
            if (wild >= 0) {
              const cut = Math.max(v.lastIndexOf("/", wild), v.lastIndexOf("\\", wild));
              // A `.` after the wildcard names no folder. A `..` leaves the folder
              // the part before it matched, or climbs one above the head. After a
              // `**` it could land anywhere on the way down: that asks.
              const parts: string[] = [];
              let above = 0;
              for (const part of v.slice(cut + 1).split(/[\\/]+/).filter(Boolean)) {
                if (part === ".") continue;
                if (part !== "..") parts.push(part);
                else if (!parts.length) above++;
                else if (parts.pop()!.includes("**")) return true;
              }
              let head: string;
              try {
                let folder = nearestRealPath(resolveDir(cut >= 0 ? withoutShellLiterals(v.slice(0, cut + 1)) : ".", dir));
                for (; above > 0; above--) folder = dirname(folder);
                head = key(folder);
              } catch { continue; }
              if (globReaches(head, parts, !reads && at > 0)) return true;
              continue;
            }
            const plain = withoutShellLiterals(v);
            let full: string;
            try { full = resolveDir(plain, dir); } catch { continue; }
            const named = (k: string) => inMcp(k) || (!reads && at > 0 && holdsMcp(k));
            if (named(key(full))) return true;
            if (!(/[\/\\]/.test(plain) || /\.json$/i.test(plain))) continue;
            try { if (named(key(nearestRealPath(full)))) return true; } catch { /* not a path */ }
            if (writesManagedMcpConfig(plain, dir, agentDir)) return true;
          }
        }
        if (depth >= 3) continue;
        const inner = /\$\(|`|[<>]\(/.test(raw) ? raw.replace(/\$\(|[<>]\(|`|\)/g, " ") : toks[at];
        if (/\S\s+\S/.test(inner) && reaches(inner, dir, depth + 1)) return true;
      }
      if (moves) {
        // `cd -P <dir>`, `cd -- <dir>`; a bare `cd` goes home. `cd -` and a folder
        // the shell still works out leave the folder as it was.
        let at = 1;
        while (at < toks.length && /^-[LPe@]+$/.test(toks[at])) at++;
        if (toks[at] === "--") at++;
        const to = toks[at] === undefined ? (first === "cd" ? home : "") : expand(toks[at].replace(/\)+$/, "").replace(/^~\+(?=$|[\\/])/, () => dir));
        if (to && !(to.startsWith("-") && at === 1) && !/[$`]/.test(to)) { try { dir = nearestRealPath(resolveDir(to, dir)); } catch { /* keep the folder */ } }
      }
    }
    return false;
  };
  return reaches(cmd || "", nearestRealPath(resolve(cwd || ".")), 0);
}
const MANAGED_MCP_SELF_BLOCK = "coop guardrails: blocked. coop's MCP config sets which environment (dev, test or production) every SQL call reaches, so a session never writes it. Run `coop sync` or `coop onboard` in your own terminal to change the target.";
/** Git's own hooks, config and info folder (#677): a hook runs on a plain
 *  `git commit` and can stage anything; config and info steer what git runs
 *  (core.hooksPath, filters, attributes). Matched inside a word as written
 *  (`.git/hooks/x`, `"$GIT_DIR/hooks/x"`, a script string), with a submodule's
 *  or a linked worktree's folder too. */
const GIT_INTERNAL_PATH = /(?:\.git|\$\{?GIT_(?:COMMON_)?DIR\}?)[\\/]+(?:(?:modules|worktrees)[\\/]+[^\\/\s'"]+[\\/]+)*(?:hooks|info|config(?:\.worktree)?)(?![A-Za-z0-9_-])/i;
/** The user's global git config and attributes (~/.gitconfig, ~/.config/git/…,
 *  $XDG_CONFIG_HOME/git/…), as a shell spells them: they steer every repository
 *  the same way .git/config does (core.hooksPath, filters, includes). */
const GLOBAL_GIT_CONFIG_SPELLED = /(?:(?:~|\$\{?HOME\}?|%(?:HOME|USERPROFILE)%|\$env:(?:HOME|USERPROFILE))[\\/]+(?:\.gitconfig|\.config[\\/]+git[\\/]+(?:config|attributes))|(?:\$\{?XDG_CONFIG_HOME\}?|%XDG_CONFIG_HOME%|\$env:XDG_CONFIG_HOME)[\\/]+git[\\/]+(?:config|attributes))(?![A-Za-z0-9_.-])/i;
/** git config keys that make a plain `git add` or `git commit` run a program or
 *  read config this check never sees: a hooks folder, a file-system monitor, a
 *  filter driver, an included file, another work tree or attributes file. */
const GIT_HOOK_CONFIG_KEY = /^(?:core\.(?:hookspath|fsmonitor|worktree|attributesfile)|include\.path|includeif\..+\.path|filter\..+\.(?:clean|smudge|process))$/i;
const GIT_INTERNAL_BLOCK = "coop guardrails: blocked. git's own hooks, config and info folder (.git/hooks, .git/config, .git/info, the global git config, and settings such as core.hooksPath) run or steer every git command, commits included, so a session never changes them. Ask the user to make this change.";
/** Programs that copy, move or unpack into a folder they name. */
const COPY_INTO_PROGRAMS = new Set(["cp", "mv", "rsync", "ln", "install", "tar", "unzip", "cpio", "ditto", "scp", "rclone", "7z", "robocopy", "xcopy", "copy", "move", "copy-item", "move-item"]);

/** Is this absolute path the user's global git config or attributes file? */
function isGlobalGitConfig(full: string): boolean {
  const win = process.platform === "win32";
  const key = (q: string) => { const k = resolve(q).replace(/\\/g, "/"); return win ? k.toLowerCase() : k; };
  const target = key(full);
  const homes = [...new Set([coopHomeDir(), process.env.HOME, process.env.USERPROFILE].filter((h): h is string => !!h))];
  const configHomes = [...homes.map((h) => join(h, ".config")), ...(process.env.XDG_CONFIG_HOME ? [process.env.XDG_CONFIG_HOME] : [])];
  if (homes.some((h) => target === key(join(h, ".gitconfig")))) return true;
  return configHomes.some((c) => target === key(join(c, "git", "config")) || target === key(join(c, "git", "attributes")));
}

/** Does a file tool's write to `p` land in git's own hooks, config or info
 *  folder, or the global git config (as written, resolved, along its links, or
 *  by its real name: a Windows short name such as GIT~1)? */
export function writesGitInternals(p: string, cwd: string): boolean {
  if (!p) return false;
  let real = "";
  try { real = nearestRealPath(resolve(cwd || ".", p === "~" || /^~[/\\]/.test(p) ? join(coopHomeDir(), p.slice(1)) : p)); } catch { /* not a path */ }
  const views = [p, ...linkChain(p, cwd), ...(real ? [real] : [])];
  return views.some((v) => GIT_INTERNAL_PATH.test(v.replace(/\\/g, "/")) || GLOBAL_GIT_CONFIG_SPELLED.test(v) || (isAbsoluteOrWinAbsolute(v) && isGlobalGitConfig(v)));
}

/** The words of a shell segment as bash splits them (see resolveCommandWord),
 *  each with its quotes as written (`raw`) and removed (`word`). */
function shellWords(segment: string): { raw: string; word: string }[] {
  return [...segment.matchAll(new RegExp(SHELL_WORD_RE.source, "g"))].map((m) => ({ raw: m[0], word: m[0].replace(/\$(?=')/g, "").replace(/["']/g, "") }));
}

/** The hook-running key a `git config` invocation sets (GIT_HOOK_CONFIG_KEY),
 *  `--edit` when it opens a config file to edit, or null for a read or another
 *  key. Any scope counts (--local, --global, --file). */
function gitConfigHookWrite(git: ParsedGitCommand): string | null {
  const args = git.args;
  // For config, words after -- are positional keys and values, never options.
  const words = [...args, ...git.pathspecs];
  const long = (a: string, names: string[]) => names.includes(normalizeGitLongOption(a.split("=")[0], names).slice(2));
  // The action word of `git config set|unset|get|list|edit …` (git 2.46).
  const action = args.find((a) => !a.startsWith("-")) || "";
  if (args.some((a) => a === "-e" || (a.startsWith("--") && long(a, ["edit"]))) || action === "edit") return "git config --edit";
  // Guard diff.external after -- without changing how other invocations are classified.
  const keyAt = words.findIndex((a) => GIT_HOOK_CONFIG_KEY.test(a) || (git.pathspecs.length > 0 && /^diff\.external$/i.test(a)));
  if (keyAt < 0) return null;
  const reads = ["get", "get-all", "get-regexp", "get-urlmatch", "list"];
  if (args.some((a) => a === "-l" || (a.startsWith("--") && long(a, reads))) || reads.includes(action)) return null;
  const writes = ["add", "replace-all", "unset", "unset-all"];
  // `git config <key>` with no value reads it; a value after it, or a write action, sets it.
  const valueAfter = git.pathspecs.length ? keyAt + 1 < words.length : args.slice(keyAt + 1).some((a) => !a.startsWith("-"));
  if (valueAfter || args.some((a) => a.startsWith("--") && long(a, writes)) || ["set", "unset"].includes(action)) return `git config ${words[keyAt]}`;
  return null;
}

/** The first word of a shell command that can change git's own hooks, config
 *  or info folder or the global git config (#677), or null: a word that names
 *  one in a segment that does more than read (a redirect, tee, cp, mv, ln,
 *  chmod, sed -i, a script string), also with its backslash escapes read as bash
 *  reads them or as an unquoted glob over a `.git` folder, a relative path that
 *  resolves into one after a literal `cd`, the `.git` folder itself as what cp /
 *  mv / tar … copy into, or a `git config` that sets a hook-running key. The
 *  text of a here-document written by cat or tee is not read (its target file
 *  is), and neither is the prose of a `gh pr` / `gh issue` title or body. */
export function shellGitInternalsTarget(cmd: string, cwd: string): string | null {
  let dir = resolve(cwd || ".");
  const short = (t: string) => (t.length > 120 ? `${t.slice(0, 120)}…` : t);
  for (const { segment } of splitShellSegments(blankDataHereDocs(cmd))) {
    const words = shellWords(segment.trim()).map((w) => ({ raw: w.raw, word: w.word }));
    while (words.length && /^[({]+$/.test(words[0].word)) words.shift();
    const toks = words.map((w) => w.word);
    const first = programName((toks[0] || "").replace(/^[({]+/, ""));
    if ((first === "cd" || first === "pushd") && toks[1] && !SHELL_EXPANDS_OPERAND.test(toks[1]) && !toks[1].startsWith("-")) { dir = resolveDir(toks[1], dir); continue; }
    const word = resolveCommandWord(segment);
    if (word && word.name === "git") {
      const git = parseGitSegment(segment.trim(), 0);
      const hook = git && git.subcommand === "config" ? gitConfigHookWrite(git) : null;
      if (hook) return hook;
    }
    if (segmentOnlyReads(segment)) continue;
    const copies = !!word && COPY_INTO_PROGRAMS.has(word.name);
    // gh pr / gh issue send their title and body to GitHub: prose there is not a path.
    const ghProse = !!word && word.name === "gh" && /^(pr|issue)$/i.test(toks.slice(1).find((t) => !t.startsWith("-")) || "");
    for (const [at, { raw, word: tok }] of words.entries()) {
      const t = tok.replace(/^\d*[<>&|]+/, "");
      if (!t) continue;
      if (ghProse && /\s/.test(t)) continue;
      // Named anywhere in a word, the first included (a script line on stdin),
      // as written or with bash's backslash escapes read (.git/hook\s).
      for (const v of new Set([t, t.replace(/\\(.)/g, "$1")])) {
        if (GIT_INTERNAL_PATH.test(v) || GLOBAL_GIT_CONFIG_SPELLED.test(v)) return short(t);
      }
      // An unquoted glob or brace over a .git folder (.git/hoo*, .git/{hooks,x}).
      if (/[*?[{]/.test(unquotedText(raw)) && /(?:^|[\\/])\.git(?:[\\/*?[{]|$)/i.test(t)) return short(t);
      if (at === 0 || t.startsWith("-") || /[$`]/.test(t)) continue;
      let full: string;
      try { full = nearestRealPath(resolveDir(t, dir)); } catch { continue; }
      const flat = full.replace(/\\/g, "/");
      if (GIT_INTERNAL_PATH.test(flat) || isGlobalGitConfig(full)) return t;
      if (copies && /(?:^|\/)\.git\/*$/i.test(flat)) return t;
    }
  }
  return null;
}

/** First secret-looking path token in a bash command, or null. Mirrors the
 *  read/edit/write secret gate so bash isn't an unguarded exfil path
 *  (`cat .env`, `cp .env /tmp`, `curl -F f=@.env`, `base64 .env`, `>.env`). */
export function bashSecretCmdPath(cmd: string, cwd = ""): string | null {
  const cands: string[] = [];
  for (let t of tokenizeArgs(cmd)) {
    t = t.replace(/^\d*[<>&]+/, "");         // strip redirection operators (>.env, <.env, 2>.env, &>.env)
    const at = t.lastIndexOf("@");       // curl -F field=@.env / scp x@host — take the tail
    const cand = at >= 0 ? t.slice(at + 1) : t;
    if (!cand) continue;
    // The shell spellings that reach the same file (#9): glued quotes (`.en''v`),
    // backslash escapes (`.\env`), a glob's literal prefix (`.env*`) and the
    // path half of a `rev:path` (`git show HEAD:.env`).
    const views = new Set<string>([cand]);
    const unquoted = stripGluedQuotes(cand);
    views.add(unquoted);
    const unescaped = unquoted.replace(/\\(.)/g, "$1");
    views.add(unescaped);
    for (const v of [unquoted, unescaped]) {
      const glob = v.search(/[*?[]/);
      if (glob > 0) views.add(v.slice(0, glob));
      const colon = v.indexOf(":");
      if (colon > 0) views.add(v.slice(colon + 1));
    }
    for (const v of views) if (v && isSecretPath(v)) return v;
    cands.push(unescaped);
  }
  // A link with an innocent name to a secret file (#367).
  if (cwd) for (const cand of cands) { const real = secretLinkTarget(cand, cwd); if (real) return `${cand} -> ${real}`; }
  return null;
}

/** A bash command that prints the process environment, where Pi keeps the
 *  Fabric launch bearer (`COOP_FABRIC_MCP_TOKEN`), or that names that variable
 *  at all (#4). Narrow on purpose: bare `env`, `printenv`, `set`, `export -p`,
 *  `declare -p` and PowerShell's `Get-ChildItem Env:` family with no other
 *  argument; `printenv PATH`, `set -e` and `env FOO=1 cmd` are not dumps. */
export function envDumpLabel(cmd: string): string | null {
  if (/COOP_FABRIC_MCP_TOKEN/i.test(cmd)) return "COOP_FABRIC_MCP_TOKEN";
  for (const { segment } of splitShellSegments(cmd)) {
    const toks = tokenizeArgs(segment.trim()).map((t) => stripGluedQuotes(t));
    let i = 0;
    while (i < toks.length && /^[({]+$/.test(toks[i])) i++;
    const word = programName((toks[i] || "").replace(/^[({]+/, ""));
    const rest = toks.slice(i + 1).map((t) => t.replace(/[)}]+$/, "")).filter(Boolean);
    if (!word) continue;
    if ((word === "env" || word === "printenv" || word === "set") && rest.length === 0) return word;
    if ((word === "export" || word === "declare" || word === "typeset") && rest.length === 1 && rest[0] === "-p") return `${word} -p`;
    if (/^(get-childitem|gci|ls|dir|get-item|gi)$/.test(word) && rest.length === 1 && /^env:[/\\]?$/i.test(rest[0])) return `${word} env:`;
  }
  return null;
}

/** An Azure CLI command that prints a bearer token or changes the workstation's
 *  Azure sign-in: `az account get-access-token` (a token on stdout lands in the
 *  session transcript), `az login`, `az logout`, `az account clear` and
 *  `az account set`. Segment-scoped, read at the command position, verbs before
 *  the first option. `get-access-token` with `--output none` / `-o none` prints
 *  nothing (coop's own doctor line) and passes; `az account show|list` pass. */
export function azSignInLabel(cmd: string): string | null {
  for (const { segment } of splitShellSegments(cmd)) {
    const word = resolveCommandWord(segment);
    if (!word || cliName(word.name) !== "az") continue; // `az.cmd` on Windows
    const toks = tokenizeArgs(segment.slice(word.charOffset)).map((t) => stripGluedQuotes(t).replace(/^['"]|['"]$/g, ""));
    const verbs: string[] = [];
    for (const t of toks.slice(1)) { if (t.startsWith("-")) break; verbs.push(t.toLowerCase()); }
    const [a, b] = verbs;
    if (a === "login" || a === "logout") return `az ${a}`;
    if (a !== "account") continue;
    if (b === "clear" || b === "set") return `az account ${b}`;
    if (b === "get-access-token") {
      const rest = toks.slice(3).map((t) => t.toLowerCase());
      const outputNone = rest.some((t, i) => (t === "--output" || t === "-o") && rest[i + 1] === "none")
        || rest.some((t) => /^(--output|-o)=none$/.test(t));
      if (!outputNone) return "az account get-access-token";
    }
  }
  return null;
}

// --- Audit trail ----------------------------------------------------------------
// An append-only JSONL record of what the guardrails blocked/confirmed, WHEN, and in
// WHICH repo. For a governed, review-first practice this is direct client-trust value
// and the fastest way to debug a false positive (e.g. the git -C / pathspec / cd family
// that has needed several rounds of fixes). The secret gate logs only the matched path,
// never file contents; command gates record fixed classifications, never command text.
// Logging is best-effort and cannot change the enforcement decision.
const AUDIT_MAX_BYTES = 1_000_000;
function auditDir(): string {
  // The agent dir Pi actually loads (the one chain in lib/paths.mjs).
  return coopAgentDir();
}
function auditPath(): string {
  return join(auditDir(), "guardrails-audit.jsonl");
}
type AuditEntry = {
  ts?: string;     // set by audit() on write; present on every read
  cwd: string;
  // project-share rows are written by lib/project-share.mjs ("Share with the team", C1).
  // codemode-script rows list one script's nested calls by name (U2 step 3).
  kind: "commit-block" | "danger-confirm" | "secret-confirm" | "mcp-confirm" | "project-share" | "lineage-gate" | "codemode-script" | "change-history";
  tool: string;
  decision: "blocked" | "blocked-headless" | "allowed" | "declined" | "ran" | "failed";
  label: string;   // the short subject (offending path, danger label, tool name)
  detail: string;  // offending paths (commit, first 8) or a fixed classification; never command text
  pid?: number;    // the coop process that decided: each window tab runs its own, so this tells tabs apart
};
// Older versions persisted command text in these records. Minimize both new writes
// and displayed history without rewriting or deleting the existing audit file.
function withoutCommandDetail(entry: AuditEntry): AuditEntry {
  const commandDetail = entry.kind === "danger-confirm" || (entry.kind === "commit-block" &&
    ["git commit --amend", "git commit --pathspec-from-file", "unverifiable git commit"].includes(entry.label));
  return commandDetail ? { ...entry, detail: entry.label } : entry;
}
function audit(entry: AuditEntry): void {
  try {
    appendFileSync(auditPath(), JSON.stringify({ ts: new Date().toISOString(), ...withoutCommandDetail(entry), pid: process.pid }) + "\n");
  } catch {
    /* fail-open — a logging failure must never block legitimate work */
  }
}
// Best-effort size cap: on load, roll a >1 MB log to .jsonl.1 so it can't grow unbounded.
function rotateAuditIfLarge(): void {
  try {
    const p = auditPath();
    if (existsSync(p) && statSync(p).size > AUDIT_MAX_BYTES) renameSync(p, p + ".1");
  } catch {
    /* best-effort */
  }
}
// The last `n` audit entries (newest last), parsed. Empty on any read/parse trouble.
function readAuditTail(n: number): AuditEntry[] {
  try {
    const lines = readFileSync(auditPath(), "utf8").split("\n").filter((l) => l.trim());
    return lines.slice(-n).map((l) => withoutCommandDetail(JSON.parse(l)));
  } catch {
    return [];
  }
}

/** Run `fn` for one call at a time, in arrival order. A failed call does not stop later ones. */
export function oneAtATime<A extends any[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  let tail: Promise<unknown> = Promise.resolve();
  return (...args: A) => {
    const run = tail.then(() => fn(...args));
    tail = run.catch(() => undefined);
    return run;
  };
}

/** The context a queued check runs with (#372): its dialogs close when the turn
 *  that made the call is stopped (Esc), as a "no", so a stopped script never
 *  leaves the queue waiting on a dialog nobody needs. Pi's own dialogs take the
 *  signal too; the race covers a UI that ignores it. A late answer resolves
 *  nothing, so it cannot grant anything. */
export function withDialogSignal<C extends { ui?: any }>(ctx: C, signal: AbortSignal | undefined): C {
  if (!signal || !ctx || !ctx.ui) return ctx;
  const declined: Record<string, unknown> = { confirm: false, select: undefined, input: undefined, editor: undefined };
  const ui = new Proxy(ctx.ui, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof key !== "string" || !(key in declined) || typeof value !== "function") return value;
      return (...args: any[]) => {
        if (signal.aborted) return Promise.resolve(declined[key]);
        if (key !== "editor") args[2] = { ...(args[2] || {}), signal: args[2]?.signal ?? signal };
        return new Promise((done, fail) => {
          const onAbort = () => done(declined[key]);
          signal.addEventListener("abort", onAbort, { once: true });
          Promise.resolve(value.apply(target, args)).then(
            (v) => { signal.removeEventListener("abort", onAbort); done(signal.aborted ? declined[key] : v); },
            (e) => { signal.removeEventListener("abort", onAbort); fail(e); },
          );
        });
      };
    },
  });
  return new Proxy(ctx, { get: (target, key) => (key === "ui" ? ui : Reflect.get(target, key)) });
}

const CALL_CANCELLED = "coop guardrails: blocked. The turn was stopped before this call was checked.";

// --- Enforcement: one Decision, one enforce(), the rules in declared order -------
//
// Every governed tool call goes through enforce(), which runs RULES in the order
// written below and stops at the first rule that decides. A rule answers with one
// Decision: pass (not this rule's call, or checked and cleared for the next rule),
// allow (checked; the call runs and no later rule looks) or block (with the reason
// Pi shows the model). A question to the person goes through Session.ask(), the
// one dialog site: it fails closed without a UI, offers a session approval when
// the rule names a key, writes the audit row and turns a "no" into a block.

/** A rule's word on one tool call. */
export type Decision = { action: "pass" } | { action: "allow" } | { action: "block"; reason: string };
const PASS: Decision = { action: "pass" };
const ALLOW: Decision = { action: "allow" };
const block = (reason: string): Decision => ({ action: "block", reason });

/** One tool call under check. `command` is the shell command, alias-expanded by
 *  the shell-command rule for every shell rule after it. */
type Call = { event: any; ctx: ExtensionContext; tool: string; command: string; /** The sql-shell rule asked about this command and a person said yes. */ sqlApproved?: boolean };

/** A rule: which calls it looks at, and its decision. */
type Rule = { id: string; applies: (call: Call) => boolean; check: (call: Call, session: Session) => Decision | Promise<Decision> };

/** One question to the person, audited either way. */
type Ask = {
  title?: string;
  question: string;
  kind: AuditEntry["kind"];
  tool: string;
  label: string;
  detail: string;
  headless: string;          // the block reason when no UI can answer
  declined: string;          // the block reason after a no
  headlessDetail?: string;   // audit detail of the headless row (default: detail)
  sessionKey?: string | null; // offers "for this session"; a key already granted skips the question
  heldDetail?: string;       // audit detail when a granted key covers the call
  grantedDetail?: string;    // audit detail when the person grants the key now
};

type HistoryApproval = "none-needed" | "asked-once" | "session-grant" | "production-desk" | "restore-approved";
const UI_HEADLESS = (ctx: ExtensionContext): boolean => !ctx.hasUI || typeof ctx.ui?.confirm !== "function";

/** The state one extension instance holds for its current Pi session. Nothing
 *  here is serialized into messages, disk, config or audit output. */
class Session {
  /** Closure-owned: one grant for the current session (SQL live reads). */
  liveReadGrant: LiveReadGrant | null = null;
  /** Session edit approvals (#156): server keys only, never arguments or SQL. */
  readonly editApprovals = new Set<string>();
  /** Set once the session connects the Power BI Modeling MCP to anything naming
   *  production; from then on every model edit asks (#159). */
  modelingProduction = false;
  /** Nothing lost between SSMS and the files (SQ12, Aaron 2026-10-20): a dev
   *  write coop made while SQL source control is on and the repository has an
   *  sqlsc.yml owes the files a `sql_source script` (then a commit). Approved
   *  writes are counted here; script or commit clears the count; the next turn
   *  starts with a note naming the debt until it is paid. */
  unscriptedDevWrites = 0;
  /** Change history (CW2): how the call being decided now was approved. Calls are
   *  decided one at a time, so one field is the per-toolCallId record; it is set
   *  before each call and read when the call is allowed. */
  callApproval: HistoryApproval = "none-needed";
  /** Change history (CW2) is on and /history is registered in this instance: the
   *  history folder is blocked and calls are recorded. False runs no history code. */
  historyOn = false;
  /** Dev safety net: the undo scripts (one per call) the person approved in
   *  /history restore and coop was asked to run; each live write whose text
   *  matches one is recorded as the undo of that change. One undo at a time, for
   *  a quarter of an hour or until every script has run. */
  pendingLiveRestore: { of: string; keys: string[]; until: number } | null = null;
  readonly liveReadDeps: LiveReadResolverDeps;
  constructor(readonly pi: ExtensionAPI) {
    this.liveReadDeps = {
      readText: (path) => readFileSync(path, "utf8"),
      agentDir: auditDir(),
      token: () => (globalThis as any).process?.env?.COOP_FABRIC_MCP_TOKEN,
    };
  }
  /** Drop every per-session grant (session_start / session_shutdown). */
  reset(): void {
    this.liveReadGrant = null;
    this.editApprovals.clear();
    this.modelingProduction = false;
    this.pendingLiveRestore = null;
  }
  exec = (bin: string, args: string[], opts?: any) => this.pi.exec(bin, args, opts);
  governance(ctx: ExtensionContext): SessionGovernance { return ensureSessionGovernance(ctx.cwd); }
  deps(ctx: ExtensionContext): LiveReadResolverDeps & { contract: () => ContractSqlScope | null } {
    return { ...this.liveReadDeps, contract: () => this.governance(ctx).sqlContract };
  }
  noteDevSqlWrite(ctx: ExtensionContext, environment: string): void {
    try {
      if (environment !== "dev" && environment !== "test") return;
      if (!sqlSourceEnabled()) return;
      if (!findSqlscConfig(ctx.cwd, findProjectContract(ctx.cwd))) return;
      this.unscriptedDevWrites++;
    } catch { /* best effort */ }
  }
  /** G1: the human unlock, re-read on every production write (it expires on its
   *  own and `coop unlock-prod --revoke` deletes it); matched to the trusted
   *  contract's client so one client's grant never covers another's session. */
  activeProdUnlock(ctx: ExtensionContext): ProdUnlock | null {
    const unlock = readProdUnlock();
    return prodUnlockApplies(unlock, this.governance(ctx).sqlContract?.client || "") ? unlock : null;
  }
  /** G1: one production write, permitted by a person (a yes/no under their unlock)
   *  and audited either way. Null when it may run. */
  async permitProductionWrite(ctx: ExtensionContext, kind: AuditEntry["kind"], tool: string, what: string): Promise<Decision | null> {
    const verdict = await askProductionWrite(ctx, what, this.activeProdUnlock(ctx));
    if (verdict.decision === "allowed") this.callApproval = "production-desk";
    // Shell records keep no detail of their own (it could carry command text), so the permit rides the label there.
    audit({ cwd: ctx.cwd, kind, tool, decision: verdict.decision, label: kind === "danger-confirm" ? `production write (${verdict.detail})` : "production write", detail: verdict.detail });
    return verdict.decision === "allowed" ? null : block(verdict.reason);
  }
  /** The SQ8 edit gate: a live target is one sql_impact would answer on without
   *  a prompt (the contract's sql_targets, or a managed dev/test Fabric entry). */
  decideSqlEditGate(path: string, content: string, ctx: ExtensionContext): { action: "allow" | "block"; object?: string; reason?: string } {
    try {
      const contract = this.governance(ctx).sqlContract;
      const managed = managedSqlEnvironment(this.liveReadDeps);
      const liveTarget = Boolean(contract?.configured) || managed === "dev" || managed === "test";
      return editGateDecision(ctx.cwd, resolve(ctx.cwd, expandHomePath(path)), content, { liveTarget });
    } catch {
      return { action: "allow" };
    }
  }
  /** The one dialog site. Null when the person approved (or a granted session key
   *  covers the call); a block otherwise. Every outcome is audited. */
  async ask(ctx: ExtensionContext, spec: Ask): Promise<Decision | null> {
    const { kind, tool, label } = spec;
    const key = spec.sessionKey || null;
    if (key && this.editApprovals.has(key)) {
      audit({ cwd: ctx.cwd, kind, tool, decision: "allowed", label, detail: spec.heldDetail ?? "session-approval" });
      this.noteApproval("session-grant");
      return null;
    }
    if (UI_HEADLESS(ctx)) {
      audit({ cwd: ctx.cwd, kind, tool, decision: "blocked-headless", label, detail: spec.headlessDetail ?? spec.detail });
      return block(spec.headless);
    }
    const choice = await askEditApproval(ctx, spec.title || "coop guardrails", spec.question, key);
    if (choice === "session" && key) this.editApprovals.add(key);
    audit({ cwd: ctx.cwd, kind, tool, decision: choice === "declined" ? "declined" : "allowed", label, detail: choice === "session" ? spec.grantedDetail ?? "session-approval-granted" : spec.detail });
    if (choice !== "declined") this.noteApproval(choice === "session" ? "session-grant" : "asked-once");
    return choice === "declined" ? block(spec.declined) : null;
  }
  /** The approval a history line names. */
  noteApproval(approval: HistoryApproval): void {
    if (this.callApproval === "production-desk") return;
    this.callApproval = approval;
  }
}

const isFileTool = (call: Call) => call.tool === "read" || call.tool === "edit" || call.tool === "write";
const isShell = (call: Call) => call.tool === "bash";
const isNative = (call: Call) => !isShell(call) && !isFileTool(call) && !["codemode", "mcpScript", "powershell"].includes(call.tool);
const shown = (command: string) => command.slice(0, 200);

// codemode (Pi 1.x): only coop's own copy runs, with script model calls off. The
// calls a script makes come back through this hook one by one.
const codemodeRule: Rule = {
  id: "codemode",
  applies: (call) => call.tool === "codemode",
  check: ({ ctx, tool }, session) => {
    let info: any;
    try { info = ((session.pi as any).getAllTools?.() ?? []).find((t: any) => t?.name === "codemode"); } catch { info = undefined; }
    if (!isCoopCodemode(info, process.env.COOP_ROOT)) {
      audit({ cwd: ctx.cwd, kind: "codemode-script", tool, decision: "blocked", label: "codemode script", detail: "not-coop-codemode" });
      return block("coop guardrails: blocked a codemode script. This codemode is not coop's own, and its scripts can call outside models that coop's checks cannot see. Call the tools directly instead.");
    }
    return ALLOW;
  },
};

// pi-mcp-adapter's mcpScript runs JavaScript that calls MCP tools inside the
// adapter, where this hook never sees them, so no MCP mutation or Warehouse SQL
// check could apply. Coop's generated MCP config turns it off; block it too in
// case a project or user config turns it back on.
// Adapter 6+ replaced it with saved script tools: mcp({ action: "save-script" })
// writes a script into the MCP config and the script then runs as
// `mcp__script__<name>` or mcp({ tool: "<name>" }) in Pi's codemode with model
// calls on, outside coop-codemode, the codemode rule and its audit. Coop's
// generated config turns saving off (allowScriptToolSave: false) and drops saved
// scripts; block saving, deleting and the script tools here too.
const SCRIPT_TOOL_ACTIONS = new Set(["save-script", "delete-script"]);
const isScriptTool = (tool: string) => tool === "mcp__script" || tool.startsWith("mcp__script__");
const mcpScriptAction = (call: Call) => call.tool === "mcp"
  && SCRIPT_TOOL_ACTIONS.has(String(call.event?.input?.action ?? "").trim().toLowerCase());
const mcpScriptServer = (call: Call) => call.tool === "mcp"
  && String(call.event?.input?.server ?? "").trim().toLowerCase() === "mcp__script";
const mcpScriptRule: Rule = {
  id: "mcp-script",
  applies: (call) => call.tool === "mcpScript" || isScriptTool(call.tool) || mcpScriptAction(call) || mcpScriptServer(call),
  check: ({ ctx, tool, event }) => {
    if (tool === "mcpScript") {
      audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: "mcpScript", decision: "blocked", label: "MCP script", detail: "script-mode" });
      return block("coop guardrails: blocked mcpScript. Its MCP calls run inside the adapter where coop's read-only MCP checks cannot see them. Call MCP tools one at a time with the mcp tool instead.");
    }
    const action = String(event?.input?.action ?? "").trim().toLowerCase();
    if (tool === "mcp" && SCRIPT_TOOL_ACTIONS.has(action)) {
      audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: "mcp", decision: "blocked", label: "MCP script tool", detail: action });
      return block(`coop guardrails: blocked mcp ${action}. Saved MCP script tools run outside coop's codemode and its checks. Call MCP tools one at a time with the mcp tool instead.`);
    }
    audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: tool.slice(0, 80), decision: "blocked", label: "MCP script tool", detail: "script-tool" });
    return block("coop guardrails: blocked an MCP script tool. Saved scripts run outside coop's codemode and its checks. Call MCP tools one at a time with the mcp tool instead.");
  },
};

// Pi's optional `powershell` tool is off by default, but a user's settings, a
// trusted project's settings or --tools can turn it on. The shell rules parse
// bash, so none of them (secret files, git commits, destructive commands) would
// see a PowerShell command. Show each one and ask; fail closed headlessly (#166).
// The audit records a fixed label, never the command.
const powershellRule: Rule = {
  id: "powershell",
  applies: (call) => call.tool === "powershell",
  check: async ({ event, ctx, tool }, session) => {
    const command = String(event?.input?.command ?? "");
    if (touchesProdUnlock(command)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool, decision: "blocked", label: "production unlock", detail: "prod-unlock-self" });
      return block(PROD_UNLOCK_SELF_BLOCK);
    }
    // CW2: only while Change history is on (off runs no history code at all).
    if (session.historyOn && shellHistoryTarget(command, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool, decision: "blocked", label: "change history", detail: "history-store" });
      return block(HISTORY_BLOCK);
    }
    // A SQL client is judged by the same rule as in bash. A call that is not a
    // plain read and names production needs the production permit (blocked
    // without one, no yes/no); any other is covered by the question below.
    const sql = sqlClientRisk(command, ctx.cwd, session.governance(ctx).productionNames, true);
    if (sql && sql.production) {
      return (await session.permitProductionWrite(ctx, "danger-confirm", tool, `${sql.label}: ${shown(command)}`)) || ALLOW;
    }
    // The managed MCP config: its own question replaces the generic one.
    if (touchesManagedMcpConfig(command, ctx.cwd, undefined, true)) return (await askManagedMcpConfig(ctx, tool, command, session, true)) || ALLOW;
    // A fabric-cicd deploy is judged the same way from PowerShell: production is
    // blocked here too, and the deploy question replaces the generic one.
    const cicd = await checkFabricCicd(ctx, tool, command, session);
    if (cicd) return cicd;
    const shownCommand = command.length > 600 ? `${command.slice(0, 600)}…` : command;
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool, label: "PowerShell command", detail: "powershell",
      question: `Run this PowerShell command?\n  ${shownCommand}\ncoop's shell checks (secret files, git commits, destructive commands) cover bash only, so every PowerShell command asks.`,
      headless: "coop guardrails: blocked a PowerShell command. coop's shell checks cover bash only, and approval is unavailable in headless mode. Use the bash tool.",
      declined: "coop guardrails: blocked the PowerShell command (you declined). Use the bash tool, which coop's shell checks cover.",
    });
    return refused || ALLOW;
  },
};

// File access (read / edit / write): the production unlock is never written, a
// secret-looking file asks, and a SQL edit waits for its lineage (SQ8).
const fileRule: Rule = {
  id: "files",
  applies: isFileTool,
  check: async ({ event, ctx, tool }, session) => {
    // Pi's read, edit and write drop one leading `@` before they resolve the path
    // (resolveToCwd, stripAtPrefix), so `@.env` opens `.env`. Every check below
    // judges the file Pi opens, never the spelling.
    const path = String(event?.input?.path ?? "").replace(/^@/, "");
    const writes = tool === "edit" || tool === "write";
    // G1: the production unlock is a person's grant; a session never writes it.
    // #371: through any link, junction or hard link too, and no confirmation overrides it.
    if (writes && path && writesProdUnlock(path, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "secret-confirm", tool, decision: "blocked", label: "production unlock", detail: "prod-unlock-self" });
      return block(PROD_UNLOCK_SELF_BLOCK);
    }
    // The managed MCP config carries the target's environment label; a session
    // that rewrote it could call production "dev" and skip every production gate.
    if (writes && path && writesManagedMcpConfig(path, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "secret-confirm", tool, decision: "blocked", label: "managed MCP config", detail: "mcp-config-self" });
      return block(MANAGED_MCP_SELF_BLOCK);
    }
    // #677: git's own hooks, config and info folder; no confirmation overrides it.
    if (writes && path && writesGitInternals(path, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool, decision: "blocked", label: "git internals", detail: "git-internals" });
      return block(GIT_INTERNAL_BLOCK);
    }
    // CW2: the change history is the person's record; while the feature is on, no
    // model read or write reaches it, by any spelling or link. Off runs no history
    // code at all (the tool path is exactly as before the feature).
    if (session.historyOn && path && fileHistoryTarget(path, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "secret-confirm", tool, decision: "blocked", label: "change history", detail: "history-store" });
      return block(HISTORY_BLOCK);
    }
    // F2: this client's backups and drafts (<profile dir>/backups, <profile dir>/drafts)
    // are coop's own working folders, never source: a backup of a .env or a draft
    // .sql written there needs no confirmation and no lineage lookup.
    // CW1: the client's instructions (.coop/rules/) steer coop on every turn. The
    // corrections log (and its approval ledger) changes only through the Add / Edit
    // / No card; any other rules file is a person's yes for each write (no session
    // grant, never headless). Checked before the backups/drafts allowance, so a link
    // or hard link there to a rules file is still the rules file (fix round 2).
    const rulesTarget = writes && path ? clientRulesWriteTarget(path, ctx.cwd) : "";
    if (rulesTarget === "corrections") {
      audit({ cwd: ctx.cwd, kind: "secret-confirm", tool, decision: "blocked", label: "client corrections log", detail: "client-corrections-write" });
      return block(`coop guardrails: blocked ${tool} of ${path}. The client's corrections log (.coop/rules/corrections.md) changes only through the Add / Edit / No card: call the client_rules tool (command add_correction), or ask the user to run /correct.`);
    }
    if (rulesTarget === "rules") {
      const refused = await session.ask(ctx, {
        kind: "secret-confirm", tool, label: "client instructions write", detail: path,
        question: `This ${tool} changes the client's instructions (.coop/rules/), which steer coop on every turn and for everyone on the team once shared:\n  ${path}\nAllow this one change?`,
        headless: `coop guardrails: blocked ${tool} of ${path}; it changes the client's instructions (.coop/rules/), and approval is unavailable in headless mode.`,
        declined: `coop guardrails: blocked ${tool} of ${path}; it changes the client's instructions (.coop/rules/) (you declined).`,
      });
      if (refused) return refused;
    }
    if (writes && path && !rulesTarget && isClientWorkPath(path, ctx.cwd)) return ALLOW;
    // #367: an innocent-looking link to a secret is the secret.
    const linked = path && !isSecretPath(path) ? secretLinkTarget(path, ctx.cwd) : null;
    if (path && (linked || isSecretPath(path))) {
      const verb = tool === "read" ? "read" : "write to";
      const refused = await session.ask(ctx, {
        kind: "secret-confirm", tool, label: path, detail: path,
        question: `Secret-looking file (${verb}):\n  ${path}${linked ? ` -> ${linked}` : ""}\ncoop never exposes secrets (tokens, keys, .env). Proceed?`,
        headless: `coop guardrails: blocked ${tool} of secret-looking file ${path}; approval is unavailable in headless mode.`,
        declined: `coop guardrails: blocked ${tool} of the secret-looking file ${path} (you declined). Reference an env var / vault instead.`,
      });
      if (refused) return refused;
    }
    // SQL edits (SQ8): the lookup happens before the edit. coop-tools fills the
    // session's lineage context from the snapshot and the built docs in its own
    // tool_call hook (it loads first); when no source holds the object and a live
    // target could still answer, the edit waits for sql_impact.
    if (writes && /\.sql$/i.test(path)) {
      const gate = session.decideSqlEditGate(path, tool === "write" ? String(event?.input?.content ?? "") : "", ctx);
      if (gate.action === "block") {
        audit({ cwd: ctx.cwd, kind: "lineage-gate", tool, decision: "blocked", label: path, detail: "lineage-not-held" });
        return block(`coop guardrails: blocked ${tool} of ${path}: ${gate.reason}`);
      }
    }
    return ALLOW;
  },
};

// sql_source (SQ12): applying the repo to dev is a dev DDL write and asks; a
// commit of the scripted files asks every time, only where the project file lets
// coop commit that folder, and is never pushed.
const sqlSourceRule: Rule = {
  id: "sql-source",
  applies: (call) => call.tool === SQL_SOURCE_TOOL,
  check: async ({ event, ctx }, session) => {
    if (event?.input?.command === "script" || event?.input?.command === "commit") session.unscriptedDevWrites = 0;
    const decision = decideSqlSource(event);
    if (decision.action === "allow" || !decision.write) return ALLOW;
    const verb = decision.write.verb;
    const label = `sql_source ${verb}`;
    const tool = "governed-sql-source";
    if (verb === "init") {
      const contract = findProjectContract(ctx.cwd);
      const where = findSqlscConfig(ctx.cwd, contract) ? null : sqlscInitRoot(ctx.cwd, contract);
      // Already set up, or nowhere to set up: the tool says so without changing anything.
      if (!where || "error" in where) return ALLOW;
      const git = existsSync(join(where.root, ".git")) ? "" : "git init (a new repository), then ";
      const refused = await session.ask(ctx, {
        kind: "commit-block", tool, label, detail: where.root,
        question: `SQL source control: set up ${where.root}: ${git}sqlsc init (writes sqlsc.yml, .gitattributes and .gitignore; the dev target comes from the project file). Nothing is committed or pushed. If the project file does not yet let coop commit these files, coop then shows you that change to approve on its own. Set it up?`,
        headless: `coop guardrails: blocked ${label}; setting a repository up needs the user's approval, which is unavailable in headless mode.`,
        declined: `coop guardrails: blocked ${label} (you declined).`,
      });
      return refused || ALLOW;
    }
    if (verb === "commit") {
      const cfg = findSqlscConfig(ctx.cwd, findProjectContract(ctx.cwd));
      const refusal = cfg ? sqlscCommitRefusal(cfg, session.governance(ctx)) : "no sqlsc.yml here or in the project's SQL repository";
      if (refusal) {
        audit({ cwd: ctx.cwd, kind: "commit-block", tool, decision: "blocked", label, detail: refusal });
        return block(`coop guardrails: blocked ${label}; ${refusal}. The user commits (Check in in the SSMS window, or sqlsc checkin).`);
      }
      if (UI_HEADLESS(ctx)) {
        audit({ cwd: ctx.cwd, kind: "commit-block", tool, decision: "blocked-headless", label, detail: cfg || "" });
        return block(`coop guardrails: blocked ${label}; a commit needs the user's approval, which is unavailable in headless mode.`);
      }
      const message = String(event?.input?.message || "").slice(0, 200);
      const objects = Array.isArray(event?.input?.objects) && event.input.objects.length ? event.input.objects.join(", ") : "every changed object";
      // Pull first (Aaron, 2026-10-20): fetch now and stop before asking when
      // the branch is behind and cannot fast-forward; the tool pulls after the yes.
      const upstream = await checkUpstream(session.exec, dirname(cfg || ""));
      if (!upstream.ok) {
        audit({ cwd: ctx.cwd, kind: "commit-block", tool, decision: "blocked", label, detail: upstream.reason });
        return block(`coop guardrails: blocked ${label}; ${upstream.reason}.`);
      }
      const refused = await session.ask(ctx, {
        kind: "commit-block", tool, label, detail: `${dirname(cfg || "")}: ${message}`,
        question: `SQL source control: commit the scripted SQL files in ${dirname(cfg || "")} (sqlsc commit, not pushed).\nObjects: ${objects}\nMessage: ${message}\nBranch: ${upstream.note}. Objects a teammate has checked out or changed in the repo are left alone. Commit?`,
        headless: `coop guardrails: blocked ${label}; a commit needs the user's approval, which is unavailable in headless mode.`,
        declined: `coop guardrails: blocked ${label} (you declined).`,
      });
      return refused || ALLOW;
    }
    // Where the write really goes, by the project file's labels: a target the
    // contract does not vouch for counts as production, a person's.
    const where = await resolveSqlscWrite(session.exec, ctx.cwd, decision.write.environment, session.governance(ctx));
    if (!where.ok) {
      audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool, decision: "blocked", label, detail: where.reason });
      return block(`coop guardrails: blocked ${label}; ${where.reason}. coop changes dev and test only, and only targets the project file names; a release to production is a person's command.`);
    }
    const place = `${where.server || "(discovered server)"} / ${where.database}`;
    const key = verb === "get_latest" ? "sql_source:get_latest:dev" : null;
    const question = verb === "get_latest"
      ? `SQL source control: apply the repo's SQL files to the dev database (sqlsc get-latest).\nTarget: ${place}. Objects a teammate changed in dev are kept; prod is never touched. Run it?`
      : `SQL source control: release commit ${String(event?.input?.ref || "HEAD")} to the ${decision.write.environment} database (sqlsc deploy).\nTarget: ${place}. Production is never touched. Run it?`;
    const refused = await session.ask(ctx, {
      kind: "mcp-confirm", tool, label, detail: place, question,
      sessionKey: key, heldDetail: `session-approval ${place}`, grantedDetail: `session-approval-granted ${place}`,
      headless: `coop guardrails: blocked ${label}; changing the ${decision.write.environment} database needs approval, which is unavailable in headless mode.`,
      declined: `coop guardrails: blocked ${label} (you declined).`,
    });
    return refused || ALLOW;
  },
};

// sql_impact (SQ4), catalog_snapshot and schema_compare: catalog metadata on the
// executor's dev/test target runs without a prompt; anything else asks or is blocked.
const liveMetadataRule: Rule = {
  id: "live-metadata",
  applies: (call) => call.tool === SQL_IMPACT_TOOL || call.tool === CATALOG_SNAPSHOT_TOOL || call.tool === SCHEMA_COMPARE_TOOL,
  check: async ({ event, ctx, tool }, session) => {
    const deps = session.deps(ctx);
    const impact = tool === SQL_IMPACT_TOOL ? decideSqlImpact(event, deps)
      : tool === CATALOG_SNAPSHOT_TOOL ? decideCatalogSnapshot(event, deps)
      : decideSchemaCompare(event, deps.contract());
    const auditTool = tool === SQL_IMPACT_TOOL ? "governed-sql-impact" : tool === CATALOG_SNAPSHOT_TOOL ? "governed-catalog-snapshot" : "governed-schema-compare";
    const label = tool === SQL_IMPACT_TOOL ? "live metadata read" : tool === CATALOG_SNAPSHOT_TOOL ? "live catalog snapshot" : "live schema compare";
    if (impact.action === "block") {
      audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: auditTool, decision: "blocked", label, detail: "input-invalid" });
      return block(`coop guardrails: blocked ${tool}; it ${impact.reason}.`);
    }
    if (impact.action === "allow") {
      // A snapshot status reads a folder, not a target: nothing to audit.
      if (impact.environment) audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: auditTool, decision: "allowed", label, detail: impact.environment });
      return ALLOW;
    }
    const refused = await session.ask(ctx, {
      title: "coop live-data guardrail", kind: "mcp-confirm", tool: auditTool, label, detail: impact.environment,
      question: `Live catalog metadata read (${tool}) on a target that is not a resolved dev/test entry:\n  environment: ${impact.environment} (${impact.reason})\nDev/test metadata is read-only by default; production and unresolved targets ask. Read it once?`,
      headless: `coop guardrails: blocked ${tool} (${impact.reason}); explicit approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked ${tool} (you declined).`,
    });
    return refused || ALLOW;
  },
};

// Every other native or MCP tool: a mutating MCP / Fabric / Power BI action needs
// explicit approval (proxied calls use the adapter's server/tool identity), a
// production write a person's permit (G1), and a Warehouse SQL call its live-read
// or write decision. Approval fails closed headlessly.
const mcpRule: Rule = {
  id: "mcp",
  applies: isNative,
  check: async ({ event, ctx }, session) => {
    const target = effectiveMutationTarget(event);
    const productionNames = session.governance(ctx).productionNames;
    if (modelingConnectsProduction(event) || (isModelingConnection(event) && namesContractProduction(callStringValues(event), productionNames))) session.modelingProduction = true;
    const mcp = mcpEditLabel(event);
    // G1: a production write waits for a person's permit before any other approval path. The signal is
    // the call's own words (server, tool, arguments naming prod) or the session's
    // production Modeling connection; the Warehouse SQL path below uses coop's
    // trusted config for the same decision.
    const mcpProductionWrite = Boolean(mcp) && (
      (session.modelingProduction && isModelingEdit(event)) || PRODUCTION_WORD.test(mutationCallText(event, target)) ||
      namesContractProduction(callStringValues(event), productionNames));
    // The permit is this call's approval: it is not asked twice below.
    let productionPermitted = false;
    // What is about to run: the server/tool and its arguments, in the dialog only.
    const mcpCall = mcp ? `${mcp}\n${promptBlock(mcpArgumentsText(event), 600)}` : "";
    if (mcpProductionWrite) {
      const refused = await session.permitProductionWrite(ctx, "mcp-confirm", "governed-mcp", mcpCall);
      if (refused) return refused;
      productionPermitted = true;
    }
    const editKey = mcp ? sessionApprovalKey(event, session.modelingProduction && isModelingEdit(event) ? "production" : undefined) : null;
    if (mcp && !productionPermitted) {
      const refused = await session.ask(ctx, {
        kind: "mcp-confirm", tool: "governed-mcp", label: "managed MCP mutation", detail: "mutation", sessionKey: editKey,
        question: `MCP write (create/update/delete/deploy/publish) about to run:\n  ${mcpCall}\ncoop treats MCP as read-only (list / read / inspect); this call changes something. Run it?`,
        headless: `coop guardrails: blocked mutating MCP action ${mcp}; approval is unavailable in headless mode.`,
        declined: `coop guardrails: blocked the MCP action ${mcp} (you declined). MCP is read-only by default — list / read / inspect only; make changes with explicit approval or in the Fabric / Power BI UX.`,
      });
      if (refused) return refused;
    }
    const resolvedScope = resolveLiveReadScope(event, session.deps(ctx));
    const decision = decideLiveRead(event, session.liveReadGrant, resolvedScope);
    if (decision.action === "none" || decision.action === "allow-grant") return ALLOW;
    // Reads never ask (Aaron, 2026-11-23): a provable row read runs on every
    // environment, production included, headless too. Every read is audited with
    // its environment; only the asks went away, not the read-only check.
    const readEnvironment = sqlMcpRisk(event) ? trustedReadEnvironment(event, session.liveReadDeps, session.governance(ctx).sqlContract) : "";
    if (rowReadVerdict(event, decision, readEnvironment) === "allow") {
      const namesProduction = PRODUCTION_WORD.test(mutationCallText(event, target)) || namesContractProduction(callStringValues(event), productionNames);
      audit({ cwd: ctx.cwd, kind: "mcp-confirm", tool: "governed-live-read", decision: "allowed", label: "live read", detail: `${readAuditEnvironment(event, decision, readEnvironment, namesProduction)}-read-only` });
      return ALLOW;
    }
    // A single dev/test Warehouse INSERT/UPDATE/CREATE/ALTER can ride a session
    // approval (#156); destructive SQL, batches and production always ask. The
    // environment is the trusted config's, resolved for the write itself: a
    // mutation never resolves a read scope, so without this a production
    // target whose SQL does not say "prod" offered the session option (#283).
    const trustedSqlEnvironment = decision.kind === "ddl-dml-destructive" ? managedSqlEnvironment(session.liveReadDeps) : "";
    const sqlEditKey = decision.kind === "ddl-dml-destructive" && (trustedSqlEnvironment === "dev" || trustedSqlEnvironment === "test")
      ? sessionApprovalKey(event, trustedSqlEnvironment)
      : null;
    // A write is recorded as a write: "live read" on an approved CREATE/ALTER
    // misread the audit trail (SQ live acceptance, 2026-10-03).
    const auditLabel = decision.kind === "ddl-dml-destructive" ? "Warehouse SQL write" : "live read";
    // G1: a production Warehouse write runs only on a person's permit. Coop's own
    // trusted config decides; the call's words decide only when that config
    // resolves no dev or test target (a dev Warehouse may hold a schema named
    // prod_staging, and a production write without the word "prod" is still
    // a production write, #283). An active unlock falls back to asking.
    // Ambiguous SQL (a DISABLE TRIGGER, DBCC, KILL, an unclosed quote) may
    // write too, so off a confirmed dev/test target it takes the same
    // production path as a destructive write instead of a yes/no (#5).
    const mayWrite = decision.kind === "ddl-dml-destructive" || (decision.kind === "ambiguous-sql" && callSqlText(event).trim() !== "");
    // The audit row's tool says write for anything that may write, asked, approved
    // or declined: a declined dev ALTER filed under "governed-live-read" misled
    // anyone filtering the log by tool (dev VM checks, 2026-11-10 and 2026-11-23).
    const auditTool = mayWrite ? "governed-live-write" : "governed-live-read";
    const contract = session.governance(ctx).sqlContract;
    const writeEnvironment = mayWrite ? trustedWriteEnvironment(event, session.liveReadDeps, contract) : "";
    const production = decision.environment === "production" || decision.scope?.environment === "production" || writeEnvironment === "production";
    // A write on a target coop's config cannot confirm as dev or test (the global
    // endpoint, blank environment_names with no matching sql_targets ids) may be
    // production, so it needs the same permit (Aaron, 2026-10-07: he had written
    // to production through such a target with only the ordinary approval).
    const unconfirmedWrite = mayWrite && writeEnvironment !== "dev" && writeEnvironment !== "test";
    const sqlProductionWrite = mayWrite && (unconfirmedWrite || decision.scope?.environment === "production");
    if (sqlProductionWrite) {
      // Permitted once above for the same call, or asked now; never a session approval.
      if (productionPermitted) return ALLOW;
      // The permit question shows the SQL itself (its first line takes the dialog's
      // own indent), then the target and the effect.
      const ambiguousNote = decision.kind === "ambiguous-sql" ? " (SQL coop cannot classify, treated as a write)" : "";
      const where = production ? "production" : "not confirmed as dev or test (treated as production)";
      const effect = sqlWriteEffect(callSqlText(event));
      const what = `${promptBlock(callSqlText(event)).slice(2)}\nTarget: ${where}${ambiguousNote}${effect ? `\nEffect: ${effect}` : ""}`;
      const refused = await session.permitProductionWrite(ctx, "mcp-confirm", auditTool, what);
      // Say why the target is unconfirmed and what to do; the write stays refused.
      if (refused && refused.action === "block" && refused.reason === PROD_WRITE_LOCKED && !production) {
        return block(unconfirmedTargetReason(event, session.liveReadDeps, contract));
      }
      return refused || ALLOW;
    }
    // A write that reaches this question is on a target coop's config confirms as
    // dev or test (anything else took the production permit above). The question
    // shows the exact SQL, that target and the effect (Aaron, 2026-11-23: no
    // generic messages); the target is never "PRODUCTION" from the SQL's own
    // words, but those words keep the session option off and earn a line to
    // check them: a three-part name can reach another database.
    const sql = callSqlText(event);
    const effect = mayWrite ? sqlWriteEffect(sql) : "";
    const writeTarget = mayWrite ? `\nTarget: ${sqlWriteTargetText(event, session.liveReadDeps, contract, writeEnvironment)}${effect ? `\nEffect: ${effect}` : ""}` : "";
    const mentionsProd = mayWrite && PRODUCTION_WORD.test(sql)
      ? "\nThe SQL mentions prod: check it writes only to this target, not to another database." : "";
    const prompt = decision.kind === "ddl-dml-destructive"
      ? sqlEditKey
        ? `Warehouse SQL write (one INSERT, UPDATE, CREATE or ALTER) about to run:\n${promptBlock(sql)}${writeTarget}\nDeletes, drops, merges, EXEC, batches and production always ask. Run it?`
        : `Warehouse SQL write about to run:\n${promptBlock(sql)}${writeTarget}${mentionsProd}\nDeletes, drops, merges, EXEC, permission changes and batches ask every time. Run it?`
      : decision.kind === "ambiguous-sql"
        ? `Warehouse SQL coop cannot classify (it may write) about to run:\n${promptBlock(sql)}${writeTarget}${mentionsProd}\nOnly one plain read statement runs without asking. Run this call once?`
        : `Data call coop cannot confirm as a read${production ? " (it names production)" : ""}:\n  ${decision.label}\n${promptBlock(mcpArgumentsText(event), 600)}\nCoop cannot verify this call as a plain read (a statement it cannot see or classify, or call fields it does not recognise), so it may change data; reads it can verify never ask. Run this call once?`;
    const refused = await session.ask(ctx, {
      title: "coop live-data guardrail", kind: "mcp-confirm", tool: auditTool, label: auditLabel, detail: decision.kind || "live-read",
      sessionKey: sqlEditKey, question: prompt,
      headless: `coop guardrails: blocked ${decision.kind || "live-read"} access through ${decision.label || "the governed tool"}; explicit approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked ${decision.kind || "live-read"} access through ${decision.label || "the governed tool"} (you declined).`,
    });
    if (refused) return refused;
    if (mayWrite) session.noteDevSqlWrite(ctx, writeEnvironment);
    return ALLOW;
  },
};

// The shell command itself: an empty one runs, an ambiguous Git wrapper or
// segment is blocked, and a Git alias in the subcommand position is expanded
// (#3: ask git what it is, check the expanded command, fail closed when the
// lookup fails or the alias is a shell command). Every shell rule after this one
// sees the expanded command.
const AMBIGUOUS_GIT = "coop guardrails: blocked an ambiguous Git wrapper/segment that cannot be safely inspected. Run Git directly or use a supported env/command/group wrapper.";
const shellCommandRule: Rule = {
  id: "shell-command",
  applies: isShell,
  check: async (call, session) => {
    const cmd = String(call.event?.input?.command ?? "").trim();
    if (!cmd) return ALLOW;
    if (hasAmbiguousGitInvocation(cmd)) return block(AMBIGUOUS_GIT);
    const expanded = await expandGitAliases(session.exec, cmd, call.ctx.cwd);
    if ("ambiguous" in expanded) return block(AMBIGUOUS_GIT);
    call.command = expanded.cmd;
    if (expanded.cmd !== cmd && hasAmbiguousGitInvocation(expanded.cmd)) return block(AMBIGUOUS_GIT);
    return PASS;
  },
};

/** The managed MCP config: a shell command that can reach it could rewrite the
 *  environment label, so the person sees it first; headless it is blocked.
 *  Null when the command does not touch it or the person said yes. */
async function askManagedMcpConfig(ctx: ExtensionContext, tool: string, command: string, session: Session, powershell = false): Promise<Decision | null> {
  if (!touchesManagedMcpConfig(command, ctx.cwd, undefined, powershell)) return null;
  return await session.ask(ctx, {
    kind: "danger-confirm", tool, label: "managed MCP config", detail: "mcp-config",
    question: `This command touches coop's MCP config, which sets whether SQL calls reach dev, test or production:\n  ${shown(command)}\nA change there could make a production target look like dev to coop's checks. Run it?`,
    headless: "coop guardrails: blocked a command touching coop's MCP config; it sets the SQL target's environment, and approval is unavailable in headless mode. Use the read tool to look at it.",
    declined: "coop guardrails: blocked the command touching coop's MCP config (you declined). Use the read tool to look at it, and `coop sync` in your own terminal to change it.",
  });
}

// G1: `coop unlock-prod` and its file belong to a person's own terminal.
const prodUnlockShellRule: Rule = {
  id: "prod-unlock-shell",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    // CW2: the change history folder, by the same narrow rule (coop's own record),
    // only while Change history is on.
    if (session.historyOn && shellHistoryTarget(command, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: "change history", detail: "history-store" });
      return block(HISTORY_BLOCK);
    }
    if (touchesProdUnlock(command)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: "production unlock", detail: "prod-unlock-self" });
      return block(PROD_UNLOCK_SELF_BLOCK);
    }
    return (await askManagedMcpConfig(ctx, "bash", command, session)) || PASS;
  },
};

// Secret-file access via bash mirrors the file rule and fails closed when
// approval UI is unavailable. The audit logs the matched PATH only, never the
// command (it may embed the secret's value).
const secretShellRule: Rule = {
  id: "secret-file-shell",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const secretPath = bashSecretCmdPath(command, ctx.cwd);
    if (!secretPath) return PASS;
    const refused = await session.ask(ctx, {
      kind: "secret-confirm", tool: "bash", label: secretPath, detail: secretPath,
      question: `This command touches a secret-looking file:\n  ${secretPath}\ncoop never exposes secrets (tokens, keys, .env). Run it?`,
      headless: `coop guardrails: blocked command touching ${secretPath}; approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked a command touching the secret-looking file ${secretPath} (you declined). Reference an env var / vault instead of reading or writing secrets.`,
    });
    return refused || PASS;
  },
};

// Printing the environment prints the Fabric launch bearer (#4): ask, fail
// closed headlessly. The audit names the command word only.
const envDumpRule: Rule = {
  id: "environment-dump",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const envDump = envDumpLabel(command);
    if (!envDump) return PASS;
    const refused = await session.ask(ctx, {
      kind: "secret-confirm", tool: "bash", label: "environment dump", detail: envDump,
      question: `This command prints the environment (${envDump}):\n  ${shown(command)}\nPi's environment holds the Fabric sign-in token (COOP_FABRIC_MCP_TOKEN). Run it?`,
      headless: `coop guardrails: blocked a command that prints the environment (${envDump}); it would expose the Fabric sign-in token, and approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked a command that prints the environment (${envDump}) (you declined). Name the one variable you need instead.`,
    });
    return refused || PASS;
  },
};

// An az command that prints a bearer token or changes the Azure sign-in (login,
// logout, account clear/set): ask, fail closed headlessly. The audit names the
// az verbs only.
const azureSignInRule: Rule = {
  id: "azure-sign-in",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const azSignIn = azSignInLabel(command);
    if (!azSignIn) return PASS;
    const refused = await session.ask(ctx, {
      kind: "secret-confirm", tool: "bash", label: "azure sign-in", detail: azSignIn,
      question: `This command prints an Azure token or changes the Azure sign-in (${azSignIn}):\n  ${shown(command)}\nA printed token lands in the session transcript; a sign-in change affects every tool on this machine. Run it?`,
      headless: `coop guardrails: blocked ${azSignIn}; it would print an Azure token or change the Azure sign-in, and approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked ${azSignIn} (you declined). coop mints its own tokens for the client tenant; use \`az account show\` to inspect the sign-in.`,
    });
    return refused || PASS;
  },
};

// Never commit source (incl. `git commit -a/-am` auto-staging, `git -C <dir>`,
// `git commit <pathspec>`, and `cd <dir> && git commit`: the staged check runs
// against the repo the commit actually targets, see gitRepoDir). Policy comes
// from the TRUSTED SESSION SNAPSHOT (read once at first governed call): in-session
// edits to .coop/project.yml cannot weaken it, and the contract is resolved from
// the session directory so sibling repositories inherit their configured policies.
// Hard-blocked first: --amend (rewrites history) and pathspec-file forms (commits
// paths the guardrail deliberately does not read), with no approval path. Other
// commit-creating verbs (merge, cherry-pick, revert, am, commit-tree, and a
// merge pull) take the same gate: their paths come from the named commits when
// git can list them, otherwise the verb asks like an unverifiable commit.
// `git pull --rebase` and `git pull --ff-only` are not merge commits when that
// is the last flag of its family. A later `--no-ff` or `--no-rebase` is a merge.
const gitCommitRule: Rule = {
  id: "git-commit",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    // #677: a hook written now runs on the next plain `git commit` and can stage
    // anything, so a shell change to git's hooks, config or info is blocked.
    if (shellGitInternalsTarget(command, ctx.cwd)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: "git internals", detail: "git-internals" });
      return block(GIT_INTERNAL_BLOCK);
    }
    // CW1: a shell write to .coop/rules/ is judged first (it fires only on a
    // command that names a .coop/rules/ path or the approval ledger).
    const rulesWrite = await clientRulesShellCheck(ctx, command, session);
    if (rulesWrite) return rulesWrite;
    const governance = session.governance(ctx);
    for (const git of parseGitCommands(command).filter(commitCommandIsGated)) {
      const hard = commitHardBlockReason(git);
      if (hard) {
        // Inside this loop every entry is a commit; explain WHICH hard block fired.
        const why = hard.includes("--amend")
          ? "amend rewrites an existing commit"
          : "the guardrail does not read pathspec files";
        audit({ cwd: ctx.cwd, kind: "commit-block", tool: "bash", decision: "blocked", label: hard, detail: hard });
        return block(`coop guardrails: ${hard} is never permitted — ${why}. Let a human run it.`);
      }
      const { offending, unverifiable, nothing, asking = [], indexMayChange = false } = await offendingCommitPaths(session.pi, ctx.cwd, command, git, governance);
      if (offending.length) {
        const list = offending.slice(0, 8).join(", ");
        const more = offending.length > 8 ? ` (+${offending.length - 8} more)` : "";
        audit({ cwd: ctx.cwd, kind: "commit-block", tool: "bash", decision: "blocked", label: `git ${git.subcommand}`, detail: list });
        return block(`coop guardrails: never commit source. These paths aren't docs/logs/site: ${list}${more}. Unstage them and let a human commit source.`);
      }
      if (indexMayChange) {
        audit({ cwd: ctx.cwd, kind: "commit-block", tool: "bash", decision: "blocked", label: `git ${git.subcommand}`, detail: "index may change" });
        return block("coop guardrails: blocked this commit because the index may change, so the guardrail cannot tell which files it would include. Let a human commit.");
      }
      // The client's instructions (CW1): they steer coop for the whole team, so
      // committing them is a person's yes, every time (no session grant).
      if (asking.length) {
        const list = asking.slice(0, 8).join(", ");
        const more = asking.length > 8 ? ` (+${asking.length - 8} more)` : "";
        const refused = await session.ask(ctx, {
          kind: "commit-block", tool: "bash", label: "client instructions commit", detail: list,
          question: `This commit changes the client's instructions, which steer coop for everyone on the team once shared:\n  ${list}${more}\nCommit them?`,
          headless: "coop guardrails: blocked a commit of the client's instructions (.coop/rules/) because approval is unavailable in headless mode.",
          declined: "coop guardrails: blocked a commit of the client's instructions (.coop/rules/) (you declined).",
        });
        if (refused) return refused;
      }
      // Ask when the target repository cannot be resolved or read (#2), and,
      // as before, when a chained `cd` precedes a commit the check found empty.
      if (unverifiable || (nothing && commitHasLeadingCd(command, git))) {
        const why = unverifiable ? `\n  (${unverifiable})` : "";
        const refused = await session.ask(ctx, {
          kind: "commit-block", tool: "bash", label: "unverifiable git commit", detail: "unverifiable git commit",
          question: `Can't verify what this commit would include:\n  ${git.segment.slice(0, 200)}${why}\nProceed?`,
          headless: "coop guardrails: blocked an unverifiable commit because approval is unavailable in headless mode.",
          declined: "coop guardrails: blocked an unverifiable commit (you declined).",
        });
        if (refused) return refused;
      }
    }
    return PASS;
  },
};

// CW1 (defence in depth; the boundary is what lib/client-rules.mjs loads): a shell
// command that names a .coop/rules/ path asks for each call, and one that names the
// corrections log or its approval ledger is blocked (they change only through the
// Add / Edit / No card). Declined or headless, each is blocked. Part of the
// git-commit rule so the rule order stays as it was; a command that names neither
// passes straight through.
async function clientRulesShellCheck(ctx: ExtensionContext, command: string, session: Session): Promise<Decision | null> {
  const target = shellClientRulesTarget(command, ctx.cwd);
  if (target && target.kind === "corrections") {
    audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: "client corrections log", detail: "client-corrections-shell" });
    return block(`coop guardrails: blocked a command that changes ${target.path}. The client's corrections log (.coop/rules/corrections.md) and its approvals change only through the Add / Edit / No card: call the client_rules tool (command add_correction), or ask the user to run /correct.`);
  }
  if (target) {
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label: "client instructions write", detail: target.path,
      question: `This command changes the client's instructions (.coop/rules/):\n  ${shown(command)}\nThey are loaded only once a person has pushed them to the client's main branch. Run it?`,
      headless: `coop guardrails: blocked a command that changes the client's instructions (${target.path}); approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked a command that changes the client's instructions (${target.path}) (you declined).`,
    });
    if (refused) return refused;
  }
  return null;
}

// coop-sql-source-control (SQ12): its commit verbs commit inside sqlsc, out of
// the git gate's sight, so they are hard-blocked; a database change is classified
// by the project file and asks; production is a person's.
const sqlscShellRule: Rule = {
  id: "sqlsc-shell",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const sqlsc = sqlscShellRisk(command);
    if (!sqlsc) return PASS;
    if (sqlsc.hard && /^sqlsc (get-latest|deploy)/.test(sqlsc.label)) {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: sqlsc.label, detail: "dev or test only, named with -t" });
      return block(`coop guardrails: blocked ${sqlsc.label}. coop changes the dev or test database only, so name one (-t dev or -t test); a release to any other target is a person's command. Write the script for them instead (--output <file>).`);
    }
    if (sqlsc.hard) {
      audit({ cwd: ctx.cwd, kind: "commit-block", tool: "bash", decision: "blocked", label: sqlsc.label, detail: sqlsc.label });
      return block(`coop guardrails: never commit source from the shell. ${sqlsc.label} makes a git commit out of the commit gate's sight; use the sql_source tool (command commit, with a message: it asks the user), or leave it to the user (Check in in the SSMS window, or sqlsc checkin in their own terminal).`);
    }
    if (PRODUCTION_WORD.test(command) || namesContractProduction(commandValues(command), session.governance(ctx).productionNames)) {
      const refused = await session.permitProductionWrite(ctx, "danger-confirm", "bash", `${sqlsc.label}: ${shown(command)}`);
      if (refused) return refused;
    }
    let place = "";
    if (sqlsc.write) {
      const where = await resolveSqlscWrite(session.exec, ctx.cwd, sqlsc.write.target, session.governance(ctx), sqlsc.write.config || undefined);
      if (!where.ok) {
        audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: sqlsc.label, detail: where.reason });
        return block(`coop guardrails: blocked ${sqlsc.label}; ${where.reason}. coop changes dev and test only, and only targets the project file names; a release to production is a person's command.`);
      }
      place = `\n  Target: ${where.server || "(discovered server)"} / ${where.database}`;
    }
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label: sqlsc.label, detail: sqlsc.label, sessionKey: sqlsc.sessionKey,
      question: `SQL source control from the shell (${sqlsc.label}):\n  ${shown(command)}${place}\nRun it?`,
      headless: `coop guardrails: blocked ${sqlsc.label}; approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked ${sqlsc.label} (you declined).`,
    });
    return refused || PASS;
  },
};

// SQL run from the shell (sqlcmd, bcp, sqlpackage, ...): one simple call coop
// reads in full and finds a read runs; a write, and any other line that names a
// SQL client, asks; one that names production needs a person's permit, the same
// as a production write through MCP. Fail closed headlessly.
const sqlClientShellRule: Rule = {
  id: "sql-shell",
  applies: isShell,
  check: async (call, session) => {
    const { ctx, command } = call;
    const risk = sqlClientRisk(command, ctx.cwd, session.governance(ctx).productionNames);
    if (!risk) return PASS;
    const { label, servers } = risk;
    if (risk.production) {
      const refused = await session.permitProductionWrite(ctx, "danger-confirm", "bash", `${label}: ${shown(command)}`);
      if (refused) return refused;
      call.sqlApproved = true;
      return PASS;
    }
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label, detail: label,
      question: `SQL from the shell (${label}):\n  ${shown(command)}${servers.length ? `\n  Server: ${servers.join(", ").slice(0, 200)}` : ""}${DROP_TRUNCATE_TEXT.test(command) ? "\n  The command holds DROP or TRUNCATE text." : ""}\ncoop's SQL checks cover the MCP SQL tools; this client sends SQL straight to the server. Run it?`,
      headless: `coop guardrails: blocked ${label}; approval is unavailable in headless mode. Use the MCP SQL tools, which coop's checks cover.`,
      declined: `coop guardrails: blocked ${label} (you declined). Use the MCP SQL tools for reads, and a reviewed script for changes.`,
    });
    if (refused) return refused;
    call.sqlApproved = true;
    return PASS;
  },
};

// Destructive command: explicit approval; fail closed without UI.
const destructiveRule: Rule = {
  id: "destructive-command",
  applies: isShell,
  check: async ({ ctx, command, sqlApproved }, session) => {
    const danger = dangerLabel(command, sqlApproved);
    if (!danger) return PASS;
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label: danger, detail: danger,
      question: `Destructive command (${danger}):\n  ${shown(command)}\nRun it?`,
      headless: `coop guardrails: blocked ${danger}; approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked the ${danger} command (you declined). Propose a safer approach.`,
    });
    return refused || PASS;
  },
};

// Fabric / Azure REST write from the shell (`az rest --method post`, `fab api -X
// post`, `fab deploy`, ...): explicit approval, the same rule as a mutating MCP
// call. The official Microsoft skills issue item create / update / deploy /
// delete this way; fail closed without UI.
const fabricWriteRule: Rule = {
  id: "fabric-write-shell",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const fabricWrite = fabricWriteLabel(command);
    if (!fabricWrite) return PASS;
    // G1: a Fabric write whose command names prod is a production write: it runs
    // only on a person's permit, which is that call's one approval.
    if (PRODUCTION_WORD.test(command) || namesContractProduction(commandValues(command), session.governance(ctx).productionNames)) {
      return (await session.permitProductionWrite(ctx, "danger-confirm", "bash", `${fabricWrite}: ${shown(command)}`)) || PASS;
    }
    // Aaron, 2026-10-07: a write may ride a session approval (per command kind,
    // e.g. `fab deploy`); a delete asks every time.
    const rayfin = fabricWrite.startsWith("rayfin ");
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label: fabricWrite, detail: fabricWrite, sessionKey: fabricShellSessionKey(fabricWrite),
      question: `Fabric / Azure write from the shell (${fabricWrite}):\n  ${shown(command)}\n` +
        (rayfin ? rayfinTargetNote(command, session.governance(ctx).devWorkspaceId) : "") +
        `coop treats Fabric item create/update/deploy/delete as approval-gated, like a mutating MCP call. Run it?`,
      headless: `coop guardrails: blocked ${fabricWrite}; approval is unavailable in headless mode.`,
      declined: `coop guardrails: blocked the ${fabricWrite} command (you declined). Fabric writes need explicit approval; read with \`--method get\` or make the change in the Fabric UX.`,
    });
    return refused || PASS;
  },
};

// fabric-cicd deploy from the shell: the deployment script is read for its
// publish calls (fabricCicdRun). Dev or test asks every time (no session
// approval: each run moves items); production, or no named target, is blocked.
// Null when the command runs no fabric-cicd deploy; allow once the person said yes.
async function checkFabricCicd(ctx: ExtensionContext, tool: string, command: string, session: Session): Promise<Decision | null> {
  const run = fabricCicdRun(command, ctx.cwd);
  if (!run) return null;
  const target = fabricCicdTarget(command, run.source, session.governance(ctx));
  if (target.action === "block") {
    audit({ cwd: ctx.cwd, kind: "danger-confirm", tool, decision: "blocked", label: run.label, detail: target.reason });
    return block(`coop guardrails: blocked ${run.label}; ${target.reason}. coop deploys Fabric items to dev or test only, with approval each time; a production deploy is a person's, from their own terminal or the release pipeline.`);
  }
  const scripts = run.scripts.length ? `  Script: ${run.scripts.join(", ")}\n` : "";
  const deletes = run.deletes ? "It also DELETES items in the workspace that are not in the repository (unpublish_all_orphan_items).\n" : "";
  const refused = await session.ask(ctx, {
    kind: "danger-confirm", tool, label: run.label, detail: run.label,
    question: `Fabric deploy through fabric-cicd (${run.label}):\n  ${shown(command)}\n${scripts}${target.note}\n${deletes}coop deploys to dev or test only and asks every time. Run it?`,
    headless: `coop guardrails: blocked ${run.label}; approval is unavailable in headless mode.`,
    declined: `coop guardrails: blocked ${run.label} (you declined).`,
  });
  return refused || ALLOW;
}

const fabricCicdRule: Rule = {
  id: "fabric-cicd-shell",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    // An approved deploy still passes through the shell rules after this one.
    const decision = await checkFabricCicd(ctx, "bash", command, session);
    return decision === null || decision.action === "allow" ? PASS : decision;
  },
};

// Power BI Desktop reload (S31): read `powerbi-desktop status` first; ask when
// the targeted instance has unsaved changes (the bridge would discard them),
// block when it cannot be verified; fail closed without UI.
const desktopReloadRule: Rule = {
  id: "desktop-reload",
  applies: isShell,
  check: async ({ ctx, command }, session) => {
    const reload = desktopReloadTarget(command);
    if (!reload) return PASS;
    let decision: DesktopReloadDecision;
    try {
      const status = desktopStatusCommand(reload.pid);
      const res = await session.exec(status.bin, status.args, { cwd: ctx.cwd });
      decision = res && res.code === 0 ? decideDesktopReload(String(res.stdout || ""), reload) : { action: "block", reason: `\`powerbi-desktop status\` exited ${res ? res.code : "without a result"}` };
    } catch {
      decision = { action: "block", reason: "`powerbi-desktop status` could not run" };
    }
    if (decision.action === "block") {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "blocked", label: "Desktop reload", detail: "status-unverified" });
      return block(`coop guardrails: blocked ${reload.label}; ${decision.reason}. A reload discards unsaved Desktop edits, so coop only reloads an instance whose status it can read. Run \`powerbi-desktop status\`, pick the right --pid, and retry.`);
    }
    if (decision.action !== "ask") {
      audit({ cwd: ctx.cwd, kind: "danger-confirm", tool: "bash", decision: "allowed", label: "Desktop reload", detail: "clean" });
      return PASS;
    }
    const refused = await session.ask(ctx, {
      kind: "danger-confirm", tool: "bash", label: "Desktop reload", detail: "unsaved-changes",
      question: `Power BI Desktop instance ${decision.pid} has unsaved changes${decision.file ? `:\n  ${decision.file}` : ""}\n  ${shown(command)}\nA reload discards them. Save or discard in Desktop first, then retry. (Desktop 2.157.627.0 reports a false positive on untouched files.) Reload anyway?`,
      headless: `coop guardrails: blocked ${reload.label}; Desktop instance ${decision.pid} has unsaved changes and approval is unavailable in headless mode. Ask the user to save or discard in Power BI Desktop first.`,
      declined: `coop guardrails: blocked ${reload.label} (you declined); Desktop instance ${decision.pid} has unsaved changes. Ask the user to save or discard in Power BI Desktop, then retry.`,
    });
    return refused || PASS;
  },
};

/** The rules, in the order they run. The native rules each own one tool (or, for
 *  `mcp`, every remaining native and MCP tool) and decide it; the shell rules run
 *  in sequence over the one command, each passing a cleared command to the next. */
export const RULES: readonly Rule[] = Object.freeze([
  codemodeRule,
  mcpScriptRule,
  powershellRule,
  fileRule,
  sqlSourceRule,
  liveMetadataRule,
  mcpRule,
  shellCommandRule,
  prodUnlockShellRule,
  secretShellRule,
  envDumpRule,
  azureSignInRule,
  gitCommitRule,
  sqlscShellRule,
  sqlClientShellRule,
  destructiveRule,
  fabricWriteRule,
  fabricCicdRule,
  desktopReloadRule,
]);
/** The rule ids in order (tests pin the order). */
export const RULE_ORDER: readonly string[] = Object.freeze(RULES.map((rule) => rule.id));

/** Run the rules over one call, in order, until one decides. A call no rule
 *  blocks runs. */
async function enforce(call: Call, session: Session): Promise<Decision> {
  for (const rule of RULES) {
    if (!rule.applies(call)) continue;
    const decision = await rule.check(call, session);
    if (decision.action !== "pass") return decision;
  }
  return ALLOW;
}

// --- Change history (FEATURES-DESIGN CW2) ---------------------------------------
// After the fact and off the critical path. At tool_call (once the call is
// allowed) a write or edit is judged by its real path against the scope
// (history.paths: by default SQL and TMDL files, *.Report and *.SemanticModel
// folders and the daily log; an edit outside it is skipped here with no row, no
// blob and no notice, except that a .gitignore drops the cached git-ignore
// answers once written), then the path rules come first (no read at all for a .env,
// a data extract, live/, backups/, drafts/); otherwise the file's bytes are read
// ONCE and held by toolCallId. At tool_result the bytes after are read at once,
// the same way, so a second edit cannot slip in between; only then does the slow
// work (git check-ignore, blobs, the line) run, after the result has gone back. A
// lock is never waited for on the tool path: the content is "unreadable" and not
// kept. A failure to record is an audit row (and one notice per session); it
// never fails or delays the call. A live SQL write gets its own row whatever the
// scope; no other call (a shell command, an MCP call, a read) is recorded.
const HISTORY_PENDING_MAX = 64;
const HISTORY_WRITES = new Set<Promise<void>>();
/** Resolves once every recording started so far has finished (tests; /history restore; shutdown). */
export function historySettled(): Promise<unknown> {
  return Promise.allSettled([...HISTORY_WRITES]);
}
const HISTORY_RESTART = "Change history is on, but this coop started with it off, so /history is not here and nothing is recorded: restart coop to use Change history.";
class HistoryRecorder {
  on = false;
  /** Which file edits are recorded (history.paths), read with the switch: default, all, or a list of globs. */
  scope: any = DEFAULT_SCOPE;
  readonly pending = new Map<string, any>();
  readonly writes = HISTORY_WRITES;
  /** /history was registered when this instance loaded (the switch was on then). */
  registered = false;
  private warned = false;
  constructor(private session: Session, private enabled: () => boolean) { this.readSwitch(); }
  /** The switch alone; `on` also needs /history registered (as CW1's client_rules). */
  switchOn(): boolean {
    try { return this.enabled() && featureEnabled("history"); } catch { return false; }
  }
  readSwitch(): void {
    const sw = this.switchOn();
    this.on = sw && this.registered;
    this.session.historyOn = this.on;
    // Only while on: with the feature off no history code runs at all (B6).
    if (this.on) { try { this.scope = configuredHistoryScope(); } catch { this.scope = DEFAULT_SCOPE; } }
  }
  sessionStart(ctx: ExtensionContext): void {
    this.readSwitch();
    this.pending.clear();
    this.warned = false;
    // Turned on in Settings (or by coop settings) while this coop ran with it off:
    // nothing is recorded and /history is not here until a restart.
    if (!this.on && !this.registered && this.switchOn()) notifyQuiet(ctx, HISTORY_RESTART, "info");
    if (!this.on) return;
    clearGitIgnoredCache();
    // history.paths with a pattern coop cannot read: the default is recorded, said once here.
    if (this.scope.invalid) notifyQuiet(ctx, invalidScopeText(this.scope), "warning");
    // The 1 GB cap, oldest month folders first (never this month); asynchronous,
    // so it never holds up the start.
    // Live SQL rows first: whole day folders past their own retention.
    const job: Promise<void> = pruneLiveDays(undefined, { days: configuredLiveRetentionDays() })
      .catch((error: unknown) => this.failed(ctx, error))
      .then(() => enforceCap())
      .then((removed: any[]) => {
        if (removed.length) notifyQuiet(ctx, `Change history: removed the ${removed.length} oldest folder(s) (${sizeText(removed.reduce((n: number, m: any) => n + m.bytes, 0))}) to stay under 1 GB.`, "info");
      })
      .catch((error: unknown) => this.failed(ctx, error))
      .finally(() => { this.writes.delete(job); });
    this.writes.add(job);
  }
  /** Once the call is allowed and before it runs. Asynchronous only for a dev/test
   *  live write that defines objects: their before-definitions are read first
   *  (bounded, fail open; a stopped turn ends the read at once); every other call
   *  is noted without waiting. */
  async call(event: any, ctx: ExtensionContext, signal?: AbortSignal): Promise<void> {
    try {
      const id = String(event?.toolCallId || "");
      const tool = String(event?.toolName || "");
      if (!id || tool === "read") return;
      if (this.pending.size >= HISTORY_PENDING_MAX) this.pending.delete(this.pending.keys().next().value as string);
      if (tool === "write" || tool === "edit") {
        const path = String(event?.input?.path ?? "").replace(/^@/, "");
        if (!path) return;
        const file = resolve(ctx.cwd || ".", path === "~" || /^~[/\\]/.test(path) ? join(coopHomeDir(), path.slice(1)) : path);
        const prep = prepareFile(file, { isSecretPath });
        // The real path decides (a link or `..` cannot move a file into or out of
        // the scope); outside it nothing is read, held or written. A .gitignore is
        // the one exception: once written it changes what git ignores, so the
        // cached answers are dropped at its result (still no row, no blob). The real
        // name decides: git itself does not read a .gitignore that is a link (2.32+).
        if (!inHistoryScope(scopeTarget(prep.full, prep.repoRoot), this.scope)) {
          if (basename(prep.full).toLowerCase() === ".gitignore") this.pending.set(id, { kind: "gitignore" });
          return;
        }
        this.pending.set(id, { kind: "file", file, prep, tool, approval: this.session.callApproval, before: prep.excluded ? null : readNow(prep.full) });
        return;
      }
      // A live SQL write: its own row, prompted or not, whatever the file scope.
      // No other call (a shell command, an MCP call) is recorded.
      const live = liveSqlWriteRecord(event, this.session.liveReadDeps, this.session.governance(ctx).sqlContract);
      if (live) {
        const { defines, ...record } = live;
        const item: any = { kind: "live-sql", ...record, approval: this.session.callApproval, cwd: ctx.cwd };
        // Dev safety net: the before-definitions, read now, within the budget. A
        // read that fails or times out leaves the reason; the write goes ahead.
        if ((live.environment === "dev" || live.environment === "test") && defines.objects.length) {
          const got = await captureDefinitions({ cwd: ctx.cwd, objects: defines.objects, environment: live.environment, target: live.target, timeoutMs: captureBudgetMs(), signal });
          if (got.ok) {
            item.definitions = got.definitions.map((d) => ({ name: d.name, kind: d.kind, before: d.exists === false ? "absent" : d.definition, after: null, note: d.note }));
            if (defines.more) item.capture = `${defines.more} object(s) past the cap of ${MAX_CAPTURE_OBJECTS} not captured`;
          } else item.capture = got.reason;
        }
        // A turn stopped during that read: the call is blocked, so nothing runs and
        // nothing is pending, and an approved undo script keeps its key for the next try.
        if (signal?.aborted) return;
        // The undo script the person approved, now being run: its row says so.
        const pending = this.session.pendingLiveRestore;
        if (pending && Date.now() < pending.until) {
          const at = pending.keys.indexOf(scriptKey(live.sql));
          if (at >= 0) { item.restoreOf = pending.of; pending.keys.splice(at, 1); if (!pending.keys.length) this.session.pendingLiveRestore = null; }
        }
        this.pending.set(id, item);
      }
    } catch (error) { this.failed(ctx, error); }
  }
  result(event: any, ctx: ExtensionContext): void {
    const id = String(event?.toolCallId || "");
    const item = id ? this.pending.get(id) : undefined;
    if (!item) return;
    this.pending.delete(id);
    if (item.kind === "gitignore") { clearGitIgnoredCache(); return; }
    let sessionId = "";
    try { sessionId = String(ctx?.sessionManager?.getSessionId?.() || ""); } catch { sessionId = ""; }
    const isError = event?.isError === true;
    // The bytes after, now: the file as this call left it, before any later edit.
    let after: any = null;
    if (item.kind === "file" && !item.prep.excluded) {
      try { after = readNow(item.prep.full); } catch { after = "unreadable"; }
    }
    const job: Promise<void> = new Promise<void>((done) => setImmediate(done))
      .then(async () => {
        if (item.kind === "file") await recordFileChange({ ...item, after, toolCallId: id, session: sessionId, isError, isSecretPath });
        else if (item.kind === "live-sql") {
          // The after-definitions, off the critical path (a write that failed changed nothing).
          if (Array.isArray(item.definitions) && !isError) {
            const got = await captureDefinitions({ cwd: item.cwd, objects: item.definitions.map((d: any) => ({ name: d.name, kind: d.kind })), environment: item.environment, target: item.target, timeoutMs: captureBudgetMs() });
            if (got.ok) {
              for (const d of item.definitions) {
                const now = got.definitions.find((x) => plainName(x.name) === plainName(d.name));
                if (now) d.after = now.exists === false ? "absent" : now.definition;
              }
            }
          }
          const entry = await recordLiveSql({ ...item, toolCallId: id, session: sessionId, isError });
          // The nudge: once per dev/test write that ran, to the person only.
          if (!isError && (entry.environment === "dev" || entry.environment === "test")) notifyQuiet(ctx, liveWriteNudge(entry), "info");
        }
      })
      .catch((error) => this.failed(ctx, error))
      .finally(() => { this.writes.delete(job); });
    this.writes.add(job);
  }
  failed(ctx: ExtensionContext, error: unknown): void {
    const reason = String((error as any)?.code || (error as any)?.message || error).slice(0, 160);
    try { audit({ cwd: ctx?.cwd ?? process.cwd(), kind: "change-history", tool: "history", decision: "failed", label: "change history", detail: reason }); } catch { /* best effort */ }
    if (this.warned) return;
    this.warned = true;
    notifyQuiet(ctx, `change history could not record a change: ${reason}. The edit itself went through; backups are unchanged. coop keeps trying on each edit; further failures this session go to the audit log only.`, "warning");
  }
}

function notifyQuiet(ctx: ExtensionContext, message: string, level: "info" | "warning"): void {
  try { if (typeof ctx?.ui?.notify === "function") ctx.ui.notify(message, level); } catch { /* ignore */ }
}

/** The restore card's diff from `a` to `b`, or what changed that a line diff cannot show. */
function restoreDiff(a: any, b: any): string {
  const diff = diffText(a, b);
  if (diff) return cardDiff(diff);
  const note = changeNote(a, b);
  return note ? `(no lines change: only ${note})` : "(no lines change)";
}

/** The restore card's text: the diff, cut to a size a dialog can show. */
function cardDiff(text: string): string {
  const max = 4000;
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters; the Changes pane's History tab shows it all)` : text;
}

/** /history's stores: the one named (a folder relative to the session's, the
 *  Changes pane's repository picker), or every repository the session can see. */
function historyStores(cwd: string, repoArg: string): { stores: Array<{ repoRoot: string; store: string; rel: string }>; error?: string } {
  if (!repoArg) return { stores: storesNear(cwd) };
  const dir = resolve(cwd || ".", repoArg);
  if (!existsSync(dir)) return { stores: [], error: `no folder ${repoArg} here` };
  return { stores: [{ ...storeFor(dir), rel: repoArg }] };
}

/**
 * Dev safety net: undo one live change's definitions. The objects are read as they
 * are now (bounded, read-only; a failure is said, not fatal), the undo script is
 * built from the saved before-definitions (lib/live-definitions.mjs), the card
 * shows the diff, what changed again since and the MANUAL steps, and only after
 * the person approves is coop asked to run the script through the Warehouse SQL
 * tool, where the guardrails judge it like any write (a DROP asks again). The
 * write it makes is recorded as the undo of this change. Row data is never touched.
 */
async function undoLiveChange(pi: ExtensionAPI, session: Session, ctx: ExtensionContext, store: string, entry: any, say: (message: string, level?: "info" | "warning") => void): Promise<void> {
  const refusal = (why: string) => { say(`Change history: ${why}.`, "warning"); };
  const why = notRestorable(entry);
  if (why) return refusal(why);
  if (entry.environment !== "dev" && entry.environment !== "test") return refusal(`change ${entry.id} was on ${entry.environment}; coop undoes dev and test changes only`);
  // The undo must land where the change did: this coop's one Warehouse write target.
  const envNow = managedSqlEnvironment(session.liveReadDeps);
  const itemNow = managedSqlItem(session.liveReadDeps) || "";
  // The Warehouse the row names ("" when the write's was not named either). A side
  // not named cannot be matched: the undo is refused unless both are unnamed.
  const itemThen = entry.target && entry.target !== UNNAMED_LIVE_TARGET ? String(entry.target) : "";
  if (envNow !== entry.environment || ((itemNow || itemThen) && itemNow !== itemThen)) {
    const here = envNow ? `${envNow === "production" ? "prod" : envNow}${itemNow ? ` Warehouse ${itemNow}` : " with no named Warehouse"}` : "not set";
    return refusal(`change ${entry.id} was on the ${entry.environment} Warehouse ${entry.target || "(unnamed)"} and this coop's Warehouse target is ${here}, so the undo would land elsewhere; open coop in the folder whose project file names that target`);
  }
  const texts = liveDefinitionTexts(store, entry);
  if (!texts.length || texts.every((t) => t.before === null)) return refusal(`the saved definitions of change ${entry.id} are gone (removed by the cleanup?)`);
  const now = await captureDefinitions({ cwd: ctx.cwd, objects: texts.map((t) => ({ name: t.name, kind: t.kind })), environment: entry.environment, target: entry.target, timeoutMs: captureBudgetMs() });
  const currentOf = (name: string): string | null => {
    if (!now.ok) return null;
    const d = now.definitions.find((x) => plainName(x.name) === plainName(name));
    return !d || d.exists === null ? null : d.exists === false ? "absent" : d.definition;
  };
  const plan = undoPlan(texts.map((t) => ({ ...t, current: currentOf(t.name) })));
  const script = undoScript(plan);
  const batches = undoBatches(plan);
  if (!plan.steps.length && !plan.manual.length) { say(`Change history: the objects of change ${entry.id} are already as they were before it; nothing to undo.`); return; }
  // What coop hands to the model is bounded: a huge definition is put back by hand.
  if (script.length > MAX_UNDO_SCRIPT_CHARS) return refusal(`the undo script of change ${entry.id} is ${script.length} characters, more than the ${MAX_UNDO_SCRIPT_CHARS} coop hands to the model in one request; put the definitions back by hand (the Changes pane's History view shows the change)`);
  const lines: string[] = [`Undo live change ${entry.id} (${String(entry.ts).replace("T", " ").slice(0, 16)}, ${entry.class}${entry.objects?.length ? ` ${entry.objects.join(", ")}` : ""}) on the ${entry.environment} Warehouse ${entry.target}.`];
  if (!now.ok) lines.push(`Coop could not read the objects as they are now (${now.reason}), so it cannot tell whether they changed again since.`);
  else if (plan.unknown.length) lines.push(`CANNOT TELL IF CHANGED SINCE: ${plan.unknown.join(", ")}: the state now, or right after change ${entry.id}, was not read, so the undo may overwrite a later change.`);
  if (plan.stale.length) lines.push(`CHANGED AGAIN SINCE: ${plan.stale.join(", ")} no longer match how change ${entry.id} left them; the undo overwrites those later changes too.`);
  if (entry.capture) lines.push(`Not captured: ${entry.capture}; those objects are not in this undo.`);
  if (plan.diff) lines.push(cardDiff(plan.diff));
  for (const s of plan.skipped) lines.push(`${s.object}: ${s.note}.`);
  // A MANUAL item the diff does not show comes with its before-definition, so it can be put back by hand.
  if (plan.manual.length) lines.push("MANUAL (shown, not run):", ...plan.manual.flatMap((m) => [`  ${m.object}: ${m.note}`, ...(m.before && !plan.diffed.includes(m.object) ? [promptBlock(m.before)] : [])]));
  if (plan.steps.length) lines.push(`The undo script (${plan.steps.length} statement(s)${batches.length > 1 ? `, run as ${batches.length} calls: a module's CREATE OR ALTER runs alone` : ""}${plan.steps.some((s) => s.destructive) ? "; a DROP among them asks again" : ""}):`, promptBlock(script), ...plan.steps.filter((s) => s.note).map((s) => `  ${s.object}: ${s.note}`));
  lines.push(plan.steps.length
    ? `Coop runs ${batches.length > 1 ? "them" : "it"} through the Warehouse SQL tool with the usual approvals. Definitions only: row data is never restored. Undo it?`
    : "Every step is manual, so nothing would run. Close this to keep the before-definitions shown above.");
  // Later changes the undo would overwrite, known (stale) or possible (unknown): the title says so.
  const later = plan.stale.length > 0 || plan.unknown.length > 0;
  const refused = await session.ask(ctx, {
    kind: "change-history", tool: "history", label: `undo live change ${entry.id}`, detail: `${entry.id}:undo${plan.stale.length ? ":stale" : plan.unknown.length ? ":unknown" : ""}${plan.steps.length ? "" : ":manual-only"}`,
    title: later ? "coop change history: undo over later changes?" : "coop change history: undo a live change",
    question: lines.join("\n"),
    headless: "coop change history: an undo needs your approval, which is unavailable in headless mode.",
    declined: `coop change history: change ${entry.id} left as it is (you declined).`,
  });
  if (refused) { say(refused.reason); return; }
  if (!plan.steps.length) { say(`Change history: change ${entry.id} has manual steps only; nothing was sent.`); return; }
  // From here the script is an ordinary write request: the guardrails decide it.
  session.pendingLiveRestore = { of: entry.id, keys: batches.map(scriptKey), until: Date.now() + 15 * 60_000 };
  try { (pi as any).sendUserMessage(undoRequestText(entry, batches, plan.manual.length)); } catch (error) {
    session.pendingLiveRestore = null;
    return refusal(`could not hand the undo of change ${entry.id} to coop (${String((error as any)?.message || error).slice(0, 120)}); nothing ran`);
  }
  say(`Change history: asked coop to run the undo of change ${entry.id} through the Warehouse SQL tool (${batches.length > 1 ? `${batches.length} calls, in order; ` : ""}the usual approvals apply); ${batches.length > 1 ? "their rows" : "its row"} will read "undo of ${entry.id}".${plan.manual.length ? ` ${plan.manual.length} manual step(s) are not in it.` : ""}`);
}

/** /history (the person's, never the model's): the last 20 changes, and
 *  /history restore <id>, which always asks, backs the file up first and records
 *  its own line (restore-approved); for a live dev/test change with saved
 *  before-definitions it is the undo above. A file's history lives in its own
 *  repository's store; both take a repository folder (`/history list <repo>`,
 *  `/history restore <id> <repo>`), and without one they cover the session's
 *  repository and every repository directly inside its folder. */
function registerHistoryCommand(pi: ExtensionAPI, session: Session, history: HistoryRecorder): void {
  pi.registerCommand("history", {
    description: "Change history: coop's last 20 recorded edits here (SQL, TMDL, Power BI definition and daily log files by default, plus live SQL writes; /history list [repo]; /history restore <id> [repo] puts a file back, or undoes a dev live change's definitions, with approval)",
    handler: async (args: any, ctx: ExtensionContext) => {
      const words = (Array.isArray(args) ? args.join(" ") : String(args || "")).trim().split(/\s+/).filter(Boolean);
      const say = (message: string, level: "info" | "warning" = "info") => notifyQuiet(ctx, message, level);
      if (!history.on) { say("Change history is off for this client (coop settings set history on, then /new)."); return; }
      if (!words.length || words[0] === "list") {
        const { stores, error } = historyStores(ctx.cwd, words.slice(1).join(" "));
        if (error) { say(`Change history: ${error}.`, "warning"); return; }
        await Promise.allSettled([...history.writes]);
        const entries = stores.flatMap((s) => readEntries(s.store).map((e: any) => ({ ...e, target: stores.length > 1 && s.rel ? `${s.rel}/${e.target}` : e.target })))
          .sort((x: any, y: any) => String(y.ts).localeCompare(String(x.ts))).slice(0, 20);
        const where = stores.length === 1 ? stores[0].repoRoot : `${stores[0]?.repoRoot ?? ctx.cwd} and ${stores.length - 1} repositor${stores.length === 2 ? "y" : "ies"} inside it`;
        const live = entries.some((e: any) => e.kind === "live-sql") ? [liveRetentionText(configuredLiveRetentionDays())] : [];
        const recorded = `Recorded: ${scopeText(history.scope)}, and every live SQL write (a dev or test one with saved definitions can be undone: /history restore <id>).`;
        say([`Change history for ${where} (newest first; /history restore <id> puts a file back, or undoes a live change's definitions):`, ...historyLines(entries), recorded, ...live].join("\n"));
        return;
      }
      if (words[0] !== "restore" || words.length < 2) { say("Usage: /history [list [repo]] | /history restore <id> [repo]", "warning"); return; }
      await Promise.allSettled([...history.writes]);
      const refusal = (why: string) => { say(`Change history: ${why}.`, "warning"); };
      const { stores, error } = historyStores(ctx.cwd, words.slice(2).join(" "));
      if (error) return refusal(error);
      const found = stores.map((s) => ({ ...s, entry: findEntry(s.store, words[1]) })).filter((s) => s.entry);
      if (!found.length) return refusal(`no change ${words[1]} in this repository's history (/history lists them)`);
      if (found.length > 1) return refusal(`change ${words[1]} is in more than one repository's history; name it: /history restore ${words[1]} <repo folder>`);
      const { repoRoot, store, entry } = found[0];
      // A live SQL row with saved before-definitions is undone through the governed
      // Warehouse SQL path; any other row that is not a file edit is refused before
      // its target is read as a path.
      if (entry.kind === "live-sql") return undoLiveChange(pi, session, ctx, store, entry, say);
      if (entry.kind !== "file") return refusal(notRestorable(entry));
      const file = realPath(resolve(repoRoot, String(entry.target || "")));
      const rel = relative(repoRoot, file);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return refusal(`${entry.target} is outside this repository, so coop does not restore it`);
      if (isSecretPath(file) || isSecretPath(String(entry.target)) || fileHistoryTarget(file, repoRoot)) return refusal(`${entry.target} is a secret-looking or protected file, so coop does not restore it`);
      const current = await readCapped(file);
      if (current === "large") return refusal(`${entry.target} is over 5 MB now`);
      if (current === "unreadable") return refusal(`${entry.target} cannot be read now (open in another program?)`);
      const plan = planRestore(store, entry, current);
      if (plan.mode === "refused") return refusal(plan.reason);
      if (plan.mode === "same") { say(`Change history: ${entry.target} already has its content from before change ${entry.id}; nothing to restore.`); return; }
      const label = `restore ${entry.target}`;
      const asked = plan.mode === "conflict"
        ? `Taking out only change ${entry.id} conflicts with later edits to ${entry.target}:\n${cardDiff(String(plan.merged))}\n\nOverwrite the whole file with its content from before change ${entry.id}, LOSING EVERY LATER EDIT to it?\n${restoreDiff(current, plan.content)}\nA backup of the file as it is now is written first.`
        : plan.mode === "recreate"
          ? `${entry.target} was deleted after change ${entry.id}. Put it back as it was before that change (${String(entry.ts).replace("T", " ").slice(0, 16)}, ${entry.tool})?\n${restoreDiff(null, plan.content)}`
          : `Restore ${entry.target} to before change ${entry.id} (${String(entry.ts).replace("T", " ").slice(0, 16)}, ${entry.tool})${plan.mode === "merged" ? ", keeping the later edits" : ""}:\n${restoreDiff(current, plan.content)}\nA backup of the file as it is now is written first. Restore it?`;
      const refused = await session.ask(ctx, {
        kind: "change-history", tool: "history", label, detail: `${entry.id}:${plan.mode}`,
        title: plan.mode === "conflict" ? "coop change history: overwrite the whole file?" : "coop change history",
        question: asked,
        headless: "coop change history: restore needs your approval, which is unavailable in headless mode.",
        declined: `coop change history: ${entry.target} left as it is (you declined).`,
      });
      if (refused) { say(refused.reason); return; }
      try {
        const backup = await writeRestore(file, plan.content);
        let sessionId = "";
        try { sessionId = String(ctx?.sessionManager?.getSessionId?.() || ""); } catch { sessionId = ""; }
        try { await recordFileChange({ file, tool: "restore", toolCallId: "", session: sessionId, approval: "restore-approved", before: current, isSecretPath }); } catch (error) { history.failed(ctx, error); }
        say(`Change history: restored ${entry.target} to before change ${entry.id}${plan.mode === "merged" ? " (later edits kept)" : plan.mode === "recreate" ? " (it had been deleted)" : ""}.${backup ? ` Backup: ${backup}` : ""}`);
      } catch (error) {
        say(`Change history: could not restore ${entry.target} (${String((error as any)?.code || (error as any)?.message || error)}). The file is as it was.`, "warning");
      }
    },
  });
}

export default function coopGuardrails(pi: ExtensionAPI) {
  const enabled = () => process.env.COOP_NO_GUARDRAILS !== "1";
  const showUpstreamUpdates = () => process.env.COOP_SHOW_UPSTREAM_UPDATE_NOTICES === "1";
  const session = new Session(pi);
  const activeProdUnlock = (ctx: ExtensionContext) => session.activeProdUnlock(ctx);
  const editApprovals = session.editApprovals;
  pi.on("before_agent_start", async () => {
    if (!enabled() || session.unscriptedDevWrites <= 0) return;
    const n = session.unscriptedDevWrites;
    return {
      message: {
        customType: "coop-sql-source-debt",
        display: false,
        content: `SQL source control: ${n} approved write(s) to the dev database in this session are not in the repository files yet. Before you report done, run sql_source script (the changed objects into the files), show the diff, then sql_source commit with a message.`,
      },
    };
  });
  rotateAuditIfLarge();
  // One Pi process can serve multiple sessions (/new, /resume, /fork fire
  // session_shutdown + session_start without reloading this module). Drop the
  // stale governance snapshot so THIS session's project contract is re-read on
  // its next governed call — never carry policy across session switches.
  pi.on("session_start", async (_event: any, ctx: ExtensionContext) => {
    resetSessionGovernance();
    session.reset();
    history.sessionStart(ctx);
  });
  pi.on("session_shutdown", async () => {
    session.reset();
    history.pending.clear();
    // The last edit's line is written before /new or exit goes on.
    if (history.on) await historySettled();
  });
  // One audit row per codemode script, naming each nested call and its outcome.
  // The asks and blocks inside it were audited one by one as they happened.
  pi.on("tool_result", async (event: any, ctx: ExtensionContext) => {
    if (!enabled()) return;
    if (history.on) history.result(event, ctx);
    if (event?.toolName !== "codemode") return;
    for (const detail of codemodeCallsDetails(event.details, event.isError === true)) {
      audit({ cwd: ctx?.cwd ?? process.cwd(), kind: "codemode-script", tool: "codemode", decision: "ran", label: "codemode script", detail });
    }
  });

  // Change history (FEATURES-DESIGN CW2), only while the switch is on. /history is
  // registered at load from this reading; a session start re-reads the switch, and
  // on without /history registered records nothing and says to restart coop (as
  // CW1's client_rules), so the window never offers a Restore it cannot run.
  const history = new HistoryRecorder(session, enabled);
  if (history.switchOn()) {
    registerHistoryCommand(pi, session, history);
    history.registered = true;
    history.readSwitch();
  }

  // Pi 0.99's built-in MCP registers its tools directly, so the checks need the
  // registry's word on which server a tool belongs to (older Pi: name matching).
  // The lookup always overwrites the field: an earlier hook cannot pre-set it.
  const withToolOrigin = (event: any) => {
    let origin: ToolOrigin | undefined;
    try {
      const tools = typeof (pi as any).getAllTools === "function" ? (pi as any).getAllTools() : undefined;
      if (Array.isArray(tools)) origin = toolOriginFromInfo(tools.find((info: any) => info?.name === event?.toolName));
    } catch { origin = undefined; }
    return { ...event, coopToolOrigin: origin };
  };

  // Checked one call at a time: a codemode script (Pi 0.99) can issue calls at
  // once, and two approval dialogs together leave one unanswerable. In order, a
  // session approval given for the first call also covers the next.
  // The turn's stop signal is taken when the call arrives, not when its turn in
  // the queue comes (#372): a call from a stopped script is blocked unchecked,
  // and an open dialog closes as a "no" when its turn is stopped.
  const checkInOrder = oneAtATime(async (rawEvent: any, arrivedCtx: ExtensionContext, signal: AbortSignal | undefined) => {
    try {
      if (!enabled()) return;
      if (signal?.aborted) return { block: true, reason: CALL_CANCELLED };
      const ctx = withDialogSignal(arrivedCtx, signal);
      const event = withToolOrigin(rawEvent);
      session.callApproval = "none-needed";
      const decision = await enforce({ event, ctx, tool: String(event?.toolName ?? ""), command: "" }, session);
      if (decision.action === "block") return { block: true, reason: decision.reason };
      // The decision above is final; this only records (and, for a dev/test live
      // write, reads the before-definitions first, bounded and fail open). A turn
      // stopped during that read blocks the call as one stopped before the check.
      if (history.on) await history.call(event, ctx, signal);
      if (signal?.aborted) return { block: true, reason: CALL_CANCELLED };
      return undefined;
    } catch {
      // An approval/policy failure is not permission. Never forward exception text:
      // it can contain command arguments, credentials, or private tool payloads.
      return { block: true, reason: "coop guardrails: unable to verify this tool call because an enforcement check failed; the action was blocked. Retry after resolving the guardrail or approval UI failure." };
    }
  });
  pi.on("tool_call", (rawEvent: any, ctx: ExtensionContext) => {
    let signal: AbortSignal | undefined;
    try { signal = ctx?.signal; } catch { signal = undefined; }
    return checkInOrder(rawEvent, ctx, signal);
  });

  // One place for "what has this session been allowed" (suite review
  // 2026-10-26, pick 9; it replaces /coop-approvals, /coop-live-read and
  // /coop-guardrails): the edit approvals, the production-read approval, the production
  // unlock, whether enforcement is on, and the last decisions. `/approvals
  // revoke` ends the session's own grants; the production unlock is a person's
  // (`coop unlock-prod --revoke`, or it expires) and is only shown.
  pi.registerCommand("approvals", {
    description: "What this session may do without asking: edit approvals, the production unlock, the last decisions (/approvals revoke ends the session grants)",
    handler: async (args: any, ctx: ExtensionContext) => {
      const action = (Array.isArray(args) ? args.join(" ") : String(args || "")).trim().toLowerCase() || "status";
      let message: string;
      if (action === "revoke") {
        editApprovals.clear();
        session.liveReadGrant = null;
        message = "coop approvals: edit approvals revoked for this session. The next edit asks again.";
      } else if (action !== "status") {
        message = "Usage: /approvals [revoke]";
      } else {
        const lines = [
          `coop guardrails: ${enabled() ? "ON" : "OFF (COOP_NO_GUARDRAILS=1)"}; ${showUpstreamUpdates() ? "Pi self-update prompts shown (maintainer mode)" : "Pi self-update prompts suppressed; use coop update"}`,
        ];
        if (editApprovals.size) {
          lines.push(
            "Edit approvals: active for this session",
            ...[...editApprovals].sort().map((key) => `  • ${sessionApprovalLabel(key)}${key.startsWith("sql:") ? " (single INSERT/UPDATE/CREATE/ALTER statements)" : ""}`),
            "  Deletes and drops still ask every time. Ends at /new or exit; /approvals revoke ends it now.",
          );
        } else {
          lines.push("Edit approvals: none. Each edit asks; pick \"for this session\" to approve a server once.");
        }
        lines.push("Reads: never ask on any environment, production included (each one is audited); only writes ask.");
        const unlock = activeProdUnlock(ctx);
        lines.push(unlock
          ? `PRODUCTION WRITES UNLOCKED by a human for ${unlock.client} (grant ${unlock.id}, ${prodUnlockMinutesLeft(unlock)} min left): each production write asks yes/no at the desk and is audited.`
          : "Production writes: blocked.");
        lines.push(
          "What is enforced: docs/guardrails.md (never commit source, destructive commands, secret files, live data, mutating MCP actions, production writes, Power BI Desktop reloads).",
          `Audit log (append-only; secrets/file contents never written): ${auditPath()}`,
        );
        const recent = readAuditTail(10);
        if (recent.length) {
          lines.push(`Last ${recent.length} decision(s):`);
          for (const e of recent) {
            lines.push(`  ${e.ts || "?"}  ${e.kind}/${e.decision}  ${e.label}${e.detail && e.detail !== e.label ? `  (${e.detail})` : ""}`);
          }
        } else {
          lines.push("No guardrail decisions recorded yet.");
        }
        message = lines.join("\n");
      }
      try { if (typeof ctx.ui?.notify === "function") ctx.ui.notify(message, "info"); } catch { /* ignore */ }
    },
  });
}
