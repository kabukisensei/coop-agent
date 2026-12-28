// Which paths coop may commit: the one source-versus-docs rule. The guardrails'
// text gate (extensions/coop-guardrails) and the git hook behind it
// (lib/commit-gate.mjs) both read it here, so the two can never disagree.
// Pure and dependency-free: the hook loads this file on every ref update.

import { realpathSync } from "node:fs";
import { resolve } from "node:path";

// Paths the agent MAY commit; everything else counts as source. The .coop/project.yml
// `approval_policy.agent_allowed_to_commit` globs are merged in on top of these.
export const DEFAULT_ALLOWED_GLOBS = [
  "docs/**",
  "site/**",
  "data-docs/**",
  "data-docs-site/**",
];

/** The project file's glob matcher: `**` any number of path segments, `*` within
 *  a segment, `?` one character; case-insensitive. */
export function commitGlobMatches(path, glob) {
  const g = String(glob).trim();
  let s = "";
  let i = 0;
  while (i < g.length) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      s += ".*";
      i += 2;
      if (g[i] === "/") { s += "\\/?"; i++; }
    } else if (c === "*") { s += "[^/]*"; i++; }
    else if (c === "?") { s += "[^/]"; i++; }
    else if (/[A-Za-z0-9_\-./]/.test(c)) { s += c.replace(/[.]/g, "\\$&"); i++; }
    else { s += "\\" + c; i++; }
  }
  try { return new RegExp("^" + s + "$", "i").test(path); } catch { return false; }
}

/** The client's instructions (FEATURES-DESIGN, CW1): anything under a `.coop/rules/`
 *  folder. Those files steer coop for the whole team, so committing them asks, even
 *  when they are Markdown or a project glob allows them. A path test only: the
 *  guardrails never open these files. */
export function isClientRulesPath(file) {
  // Windows drops trailing dots and spaces from a name and reads `name:stream`
  // as the same file (an alternate data stream): `.coop./rules ./x`, `rules:x`.
  return /(^|[\\/])\.coop[. ]*[\\/]rules[. ]*([\\/:]|$)/i.test(file);
}

/** A committed path is allowed only after explicit deny rules have been checked. */
export function isAllowedCommitPath(file, allowedGlobs, deniedGlobs) {
  if (deniedGlobs.some((g) => commitGlobMatches(file, g))) return false;
  if (isClientRulesPath(file)) return false; // never auto-allowed: the commit asks (gitCommitRule)
  if (/\.(md|markdown)$/i.test(file)) return true; // documentation anywhere, unless denied
  return allowedGlobs.some((g) => commitGlobMatches(file, g));
}

export function canonicalRepoPath(p) {
  let out = resolve(p);
  try { out = (realpathSync.native || realpathSync)(out); } catch { /* non-existent path stays resolved */ }
  return process.platform === "win32" ? out.toLowerCase() : out;
}

/** The commit globs for the repository at `repoDir`, from the session's project
 *  file entries ({ path, allowed, denied }). Only the entry whose path matches
 *  adds its globs; an unmatched repository gets the built-in defaults. */
export function commitPolicyFrom(entries, repoDir) {
  const result = { allowed: [...DEFAULT_ALLOWED_GLOBS], denied: [] };
  const target = canonicalRepoPath(repoDir);
  const hit = entries.find((e) => canonicalRepoPath(e.path) === target);
  if (hit) {
    result.allowed.push(...hit.allowed);
    result.denied.push(...hit.denied);
  }
  return result;
}
