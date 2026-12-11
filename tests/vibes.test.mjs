/**
 * Automated tests for Coop rotating feature-discovery vibes & tips contract.
 */
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const VIBES_DIR = join(ROOT, "vibes");

let passed = 0;
let failed = 0;

function ok(desc) {
  console.log(`  ✓ ${desc}`);
  passed++;
}

function ko(desc, err) {
  console.error(`  ✗ ${desc}`);
  if (err) console.error(`    ${err}`);
  failed++;
}

function readLines(filePath) {
  return readPool(filePath).map(({ line }) => line);
}

function readPool(filePath) {
  let section = "tips";
  const messages = [];
  for (const raw of readFileSync(filePath, "utf8").split("\n")) {
    const line = raw.trim();
    const heading = line.match(/^# --- (.+?) ---$/);
    if (heading) {
      section = heading[1].toLowerCase();
      continue;
    }
    if (line.length > 0 && !line.startsWith("#")) messages.push({ line, section });
  }
  return messages;
}

const POOL_NAMES = [
  "professional.txt",
  "data-doc.txt",
  "fabric.txt",
  "coop-internal.txt",
  "tips.txt",
];

const CREW_MEMBERS = ["Joel", "Eric", "Tanner", "Josh", "Simar", "April", "Aaron"];

const DISALLOWED_PATTERNS = [
  /\b(Spock|Starship|Klingon|Scotty|assimilated|Resistance is futile|Make it so|She cannae|Data, the final frontier|beam me up)\b/i,
  /\b(Leeloo|multipass|Aziz|Korben|meat popsicle|Big bada boom)\b/i,
];

const ACTIONABLE_PREFIX = /^(Add|Ask|Configure|Include|Open|Read|Run|Save|Scan|Set|Try|Type|Use)\b/;
const CLIENT_UNSAFE_PATTERNS = [/\bbastards\b/i, /screw you guys/i, /\bshit\b/i];
const OUT_OF_AGENT_PATTERNS = [
  /^Run coop\b/i,
  /^Run fab\b/i,
  /^Run te\b/i,
  /^Run powerbi-report-author\b/i,
  /^Import fabric_cicd\b/i,
];
// Tools coop no longer ships (the review CLIs were retired in ST1): no vibe may
// send anyone to them.
const RETIRED_TOOL_PATTERNS = [
  /\b(SQL|DAX)[ _-]review\b/i,
  /\bcoop[ -](sql|dax)\b/i,
  /\breview[ -]core\b/i,
  /\bcoop review\b/i,
  /\bcoop web\b/i,
  /\bcontext[ -_]mode\b/i,
  /\breview results\b/i,
];

console.log("→ vibes files existence and syntax");
for (const pool of POOL_NAMES) {
  const p = join(VIBES_DIR, pool);
  if (!existsSync(p)) {
    ko(`${pool} exists`);
    continue;
  }
  const lines = readLines(p);
  if (lines.length > 0) {
    ok(`${pool} exists with ${lines.length} lines`);
  } else {
    ko(`${pool} has non-empty lines`);
  }
}

console.log("→ no retired tools");
for (const pool of POOL_NAMES) {
  const stale = readLines(join(VIBES_DIR, pool)).filter((l) => RETIRED_TOOL_PATTERNS.some((p) => p.test(l)));
  if (stale.length) ko(`${pool} names a retired tool`, stale.join(" | "));
  else ok(`${pool} names no retired tool`);
}

console.log("→ plain text & visible length contract");
for (const pool of POOL_NAMES) {
  const lines = readLines(join(VIBES_DIR, pool));
  let invalidMarkdown = false;
  let excessiveLength = false;
  for (const l of lines) {
    if (l.includes("**") || l.includes("`") || l.includes("](")) {
      invalidMarkdown = true;
      console.error(`    [${pool}] Markdown found: ${l}`);
    }
    if (l.length > 100) {
      excessiveLength = true;
      console.error(`    [${pool}] Line too long (${l.length} chars): ${l}`);
    }
  }
  if (!invalidMarkdown) {
    ok(`${pool} contains only plain text (no markdown)`);
  } else {
    ko(`${pool} contains invalid markdown`);
  }
  if (!excessiveLength) {
    ok(`${pool} lines all within max length`);
  } else {
    ko(`${pool} contains overly long lines`);
  }
}

console.log("→ duplicate-message contract");
const allMessages = [];
for (const pool of POOL_NAMES) {
  const entries = readPool(join(VIBES_DIR, pool));
  const seen = new Set();
  const duplicates = [];
  for (const entry of entries) {
    const key = entry.line.toLowerCase();
    if (seen.has(key)) duplicates.push(entry.line);
    seen.add(key);
    allMessages.push({ ...entry, pool });
  }
  if (duplicates.length === 0) {
    ok(`${pool} has no duplicate messages`);
  } else {
    ko(`${pool} has duplicate messages`, duplicates.join(" | "));
  }
}

const repeatedLegacy = [];
const legacySeen = new Map();
for (const entry of allMessages.filter(({ section }) => section !== "tips")) {
  const key = entry.line.toLowerCase();
  if (legacySeen.has(key)) repeatedLegacy.push(`${legacySeen.get(key)} and ${entry.pool}: ${entry.line}`);
  else legacySeen.set(key, entry.pool);
}
if (repeatedLegacy.length === 0) {
  ok("legacy easter eggs are deduplicated across pools");
} else {
  ko("legacy easter eggs repeat across pools", repeatedLegacy.join(" | "));
}

console.log("→ disallowed themes removal (Star Trek and Fifth Element)");
for (const pool of POOL_NAMES) {
  const lines = readLines(join(VIBES_DIR, pool));
  let matchedDisallowed = false;
  for (const l of lines) {
    for (const pat of DISALLOWED_PATTERNS) {
      if (pat.test(l)) {
        matchedDisallowed = true;
        console.error(`    [${pool}] Disallowed theme match: ${l}`);
      }
    }
  }
  if (!matchedDisallowed) {
    ok(`${pool} contains zero disallowed theme references`);
  } else {
    ko(`${pool} contains disallowed theme references`);
  }
}

console.log("→ client-safety: real names restricted to coop-internal.txt");
for (const pool of POOL_NAMES) {
  const lines = readLines(join(VIBES_DIR, pool));
  if (pool === "coop-internal.txt") {
    // Give every worker several turns in the rotation, not a token mention.
    let allFound = true;
    for (const person of CREW_MEMBERS) {
      const references = lines.filter((l) => new RegExp(`\\b${person}\\b`).test(l)).length;
      if (references < 5) {
        allFound = false;
        console.error(`    ${person} has only ${references} internal references; expected at least 5`);
      }
    }
    if (allFound) {
      ok(`coop-internal.txt gives every crew member at least 5 references`);
    } else {
      ko(`coop-internal.txt is missing some crew members`);
    }
  } else {
    // Client-safe pool: MUST NOT contain any crew member names
    let foundName = false;
    for (const l of lines) {
      for (const person of CREW_MEMBERS) {
        if (new RegExp(`\\b${person}\\b`).test(l)) {
          foundName = true;
          console.error(`    [${pool}] Client-safe pool leaked real name: ${l}`);
        }
      }
    }
    if (!foundName) {
      ok(`${pool} is strictly client-safe (0 crew member names)`);
    } else {
      ko(`${pool} leaked real name`);
    }
    const unsafe = lines.filter((line) => CLIENT_UNSAFE_PATTERNS.some((pattern) => pattern.test(line)));
    if (unsafe.length === 0) {
      ok(`${pool} has no client-unsafe legacy phrases`);
    } else {
      ko(`${pool} has client-unsafe legacy phrases`, unsafe.join(" | "));
    }
  }
}

console.log("→ tips stay runnable from inside the active Coop session");
for (const pool of POOL_NAMES) {
  const tips = readPool(join(VIBES_DIR, pool)).filter(({ section }) => section === "tips");
  const escaped = tips.filter(({ line }) => OUT_OF_AGENT_PATTERNS.some((pattern) => pattern.test(line)));
  if (escaped.length === 0) {
    ok(`${pool} has no shell-only tips`);
  } else {
    ko(`${pool} contains tips that require leaving Coop`, escaped.map(({ line }) => line).join(" | "));
  }
}

console.log("→ actionable tip ratio (>= 80% tips in client-safe aggregate)");
let totalClientSafeLines = 0;
let totalClientSafeTips = 0;
for (const pool of POOL_NAMES) {
  if (pool === "coop-internal.txt") continue;
  const entries = readPool(join(VIBES_DIR, pool));
  const tips = entries.filter(({ section }) => section === "tips");
  const malformed = tips.filter(({ line }) => !ACTIONABLE_PREFIX.test(line));
  const pct = Math.round((tips.length / entries.length) * 100);
  totalClientSafeLines += entries.length;
  totalClientSafeTips += tips.length;
  if (malformed.length === 0) {
    ok(`${pool} marks only imperative, actionable lines as tips`);
  } else {
    ko(`${pool} has non-actionable lines in its tips section`, malformed.map(({ line }) => line).join(" | "));
  }
  if (pct >= 80) {
    ok(`${pool} has ${tips.length}/${entries.length} actionable tips (${pct}%)`);
  } else {
    ko(`${pool} tip percentage is below 80% (${pct}%)`);
  }
}

console.log("→ preserved and restored internal references");
const internalEntries = readPool(join(VIBES_DIR, "coop-internal.txt"));
for (const franchise of [
  "south park",
  "star wars",
  "monty python and the holy grail",
  "the office (us)",
  "office space",
]) {
  const count = internalEntries.filter(({ section }) => section === franchise).length;
  if (count > 0) ok(`coop-internal.txt preserves ${franchise} references (${count})`);
  else ko(`coop-internal.txt is missing ${franchise} references`);
}

const aggPct = Math.round((totalClientSafeTips / totalClientSafeLines) * 100);
if (aggPct >= 80) {
  ok(`client-safe aggregate has ${totalClientSafeTips}/${totalClientSafeLines} tips (${aggPct}% >= 80%)`);
} else {
  ko(`client-safe aggregate tip ratio too low (${aggPct}%)`);
}

console.log("→ key feature discoverability tips");
const defaultLines = POOL_NAMES.filter((p) => p !== "coop-internal.txt")
  .flatMap((p) => readLines(join(VIBES_DIR, p)));

// Product-discovery coverage only. Command validity is verified against the
// pinned tools and Pi documentation during review; string presence is not proof.
const WEBSITE_SLASH_COMMANDS = [
  "/start",
  "/setup-docs",
  "/openai-usage",
  "/discovery",
  "/impact",
  "/clean-model",
  "/fabric-architecture-review",
  "/spec-first",
  "/slice-next",
  "/annotate",
  "/explain",
  "/handoff",
  "/pr-description",
  "/skill:<name>",
  "/memory-insights",
  "/memory-pin",
  "/model",
  "/new",
  "/compact",
  "/coop-vibe",
  "/coop-splash",
  "/approvals",
];

const REQUIRED_NEEDLES = [
  "/copy",
  ...WEBSITE_SLASH_COMMANDS,
  "build Markdown docs",
  "sql_impact",
  "active standards",
];

let allNeedlesFound = true;
for (const needle of REQUIRED_NEEDLES) {
  const found = defaultLines.some((l) => l.includes(needle));
  if (!found) {
    allNeedlesFound = false;
    console.error(`    Missing required tip needle: ${needle}`);
  }
}
if (allNeedlesFound) {
  ok(`all ${WEBSITE_SLASH_COMMANDS.length} website slash commands appear in client-safe pools`);
  ok(`all ${REQUIRED_NEEDLES.length} key feature discovery needles found in client-safe pools`);
} else {
  ko(`some key feature needles missing`);
}

console.log("→ {user} placeholder");
const powerlineSrc = readFileSync(join(ROOT, "extensions/coop-powerline/index.ts"), "utf8");
{
  // Only easter-egg lines may carry {user}; tips stay literal and copy-pasteable.
  const placeholderTips = allMessages.filter(({ line, section }) => section === "tips" && line.includes("{user}"));
  if (placeholderTips.length === 0) ok("{user} placeholder appears only in easter-egg sections");
  else ko("{user} placeholder used in a tips section", placeholderTips.map(({ line }) => line).join(" | "));
  const substitutes =
    powerlineSrc.includes("function fillVibe(") &&
    powerlineSrc.includes("effectiveProfileName()") &&
    powerlineSrc.includes("userInfo().username") &&
    powerlineSrc.includes('return "Dave";') &&
    /const pickVibe = \(\): string => fillVibe\(/.test(powerlineSrc);
  if (substitutes) ok("coop-powerline fills {user} from the COOP profile (per-user, else machine-level), then the OS login, then Dave");
  else ko("coop-powerline does not substitute {user} in picked vibes");
}

// The default rotation (suite review 2026-12-03, reversing 0.23.0's "the default
// rotation includes coop-internal"): what shows before anyone picks a set is on
// client screens, so it is the professional and tips sets only. `all` is every
// set but coop-internal; coop-internal (crew in-jokes, swearing) shows only when
// it is picked by name. The terminal (extensions/coop-powerline) and the window
// (desktop/lib/vibes.mjs) each load the sets and must agree.
console.log("→ default rotation: professional and tips only; coop-internal only when picked by name");
{
  const lines = (pool) => readLines(join(VIBES_DIR, pool));
  const defaults = [...lines("professional.txt"), ...lines("tips.txt")];
  const internal = lines("coop-internal.txt");
  const internalOnly = internal.filter((l) => !defaults.includes(l));
  const clientSafe = POOL_NAMES.filter((p) => p !== "coop-internal.txt").flatMap(lines);
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const unsafe = (list) => list.filter((l) => CLIENT_UNSAFE_PATTERNS.some((p) => p.test(l)));
  if (unsafe(internal).length > 0 && internalOnly.length > 0) ok("coop-internal.txt holds lines the other sets do not (the fixture this check needs)");
  else ko("coop-internal.txt no longer holds a client-unsafe line: this check proves nothing");

  const custom = mkdtempSync(join(tmpdir(), "coop-vibes-custom-"));
  writeFileSync(join(custom, "mine.txt"), "# mine\nTry the first custom tip.\nTry the second custom tip.\n");
  writeFileSync(join(custom, "coop-internal.txt"), "An in-joke nobody outside the crew gets.\n");

  const checkLoader = (who, load) => {
    const byDefault = load(VIBES_DIR, "");
    if (same(byDefault, defaults)) ok(`${who}: no set picked shows professional + tips (${byDefault.length} lines)`);
    else ko(`${who}: no set picked must show exactly professional + tips`, `${byDefault.length} lines, expected ${defaults.length}`);
    const leaked = byDefault.filter((l) => internalOnly.includes(l));
    if (leaked.length === 0 && unsafe(byDefault).length === 0) ok(`${who}: no coop-internal line and no client-unsafe line shows by default`);
    else ko(`${who}: the default rotation shows coop-internal lines`, [...leaked.slice(0, 3), ...unsafe(byDefault)].join(" | "));
    const all = load(VIBES_DIR, "all");
    if (same(all, clientSafe) && all.every((l) => !internalOnly.includes(l))) ok(`${who}: "all" is every set but coop-internal (${all.length} lines)`);
    else ko(`${who}: "all" must be every set but coop-internal`, `${all.length} lines, expected ${clientSafe.length}`);
    if (same(load(VIBES_DIR, "coop-internal"), internal)) ok(`${who}: coop-internal still shows when it is picked by name`);
    else ko(`${who}: picking coop-internal by name must show its lines`);
    if (same(load(VIBES_DIR, "fabric"), lines("fabric.txt"))) ok(`${who}: a named set shows that set only`);
    else ko(`${who}: a named set must show that set only`);
    if (same(load(custom, ""), ["Try the first custom tip.", "Try the second custom tip."])) ok(`${who}: a vibes folder without professional or tips shows its own sets, never coop-internal`);
    else ko(`${who}: a custom vibes folder must show its own sets without coop-internal`, load(custom, "").join(" | "));
  };

  const win = await import(pathToFileURL(join(ROOT, "desktop", "lib", "vibes.mjs")).href);
  checkLoader("window", (dir, set) => win.loadVibes(dir, set));

  const dist = process.env.COOP_TEST_DIST;
  if (!dist) {
    ko("terminal: COOP_TEST_DIST is not set, so the bundled coop-powerline cannot be checked (tests/run.sh sets it)");
  } else {
    const savedDir = process.env.COOP_VIBES_DIR;
    const savedRandom = Math.random;
    try {
      const pl = await import(pathToFileURL(join(dist, "coop-powerline.mjs")).href);
      if (typeof pl.loadVibes !== "function") ko("terminal: coop-powerline must export loadVibes");
      else checkLoader("terminal", (dir, set) => { process.env.COOP_VIBES_DIR = dir; return pl.loadVibes(set || undefined); });
      // The real /coop-vibe command, every line of the pool it rotates through:
      // Math.random steps through [0, 1) so each index is picked.
      process.env.COOP_VIBES_DIR = VIBES_DIR;
      const commands = new Map();
      pl.default({ on() {}, registerCommand: (name, options) => commands.set(name, options) });
      const shown = async (arg) => {
        const seen = new Set();
        let label = "";
        for (let i = 0; i < 2000; i++) {
          Math.random = () => i / 2000;
          await commands.get("coop-vibe").handler(arg, { hasUI: false, ui: { notify: (m) => { const hit = /^vibe\[(.*?)\]: (.*)$/s.exec(m); if (hit) { label = hit[1]; seen.add(hit[2]); } } } });
          arg = ""; // the set stays picked; a bare /coop-vibe shows a fresh line of it
        }
        return { label, seen: [...seen] };
      };
      const literal = (list) => list.filter((l) => !l.includes("{user}"));
      const atStart = await shown("");
      if (literal(internalOnly).every((l) => !atStart.seen.includes(l)) && unsafe(atStart.seen).length === 0 && atStart.seen.length === new Set(defaults).size && literal(defaults).every((l) => atStart.seen.includes(l)))
        ok(`terminal: a new session rotates through professional + tips only (${atStart.seen.length} lines, label "${atStart.label}")`);
      else ko("terminal: a new session must rotate through professional + tips only", `${atStart.seen.length} lines shown, ${new Set(defaults).size} expected; unsafe: ${unsafe(atStart.seen).join(" | ")}`);
      if (atStart.label !== "all") ok("terminal: the default rotation is not labelled all");
      else ko("terminal: the default rotation is labelled all, which it is not");
      const everything = await shown("all");
      if (everything.label === "all" && literal(internalOnly).every((l) => !everything.seen.includes(l)) && everything.seen.length === new Set(clientSafe).size)
        ok(`terminal: /coop-vibe all rotates through every set but coop-internal (${everything.seen.length} lines)`);
      else ko("terminal: /coop-vibe all must rotate through every set but coop-internal", `${everything.seen.length} lines shown, ${new Set(clientSafe).size} expected`);
      const crew = await shown("coop-internal");
      if (crew.label === "coop-internal" && literal(internal).every((l) => crew.seen.includes(l)) && unsafe(crew.seen).length > 0)
        ok("terminal: /coop-vibe coop-internal shows the crew's set, because it was asked for by name");
      else ko("terminal: /coop-vibe coop-internal must show the crew's set");
    } finally {
      Math.random = savedRandom;
      if (savedDir === undefined) delete process.env.COOP_VIBES_DIR; else process.env.COOP_VIBES_DIR = savedDir;
    }
  }
  rmSync(custom, { recursive: true, force: true });
}

console.log("→ coop-powerline FALLBACK_VIBES");
const match = powerlineSrc.match(/const FALLBACK_VIBES = \[([\s\S]*?)\];/);
if (match) {
  const rawArray = match[1];
  const items = rawArray
    .split("\n")
    .map((l) => l.trim().replace(/^"/, "").replace(/",?$/, ""))
    .filter(Boolean);
  let safe = items.length >= 2;
  for (const item of items) {
    if (
      !ACTIONABLE_PREFIX.test(item) ||
      item.length > 100 ||
      CREW_MEMBERS.some((m) => item.includes(m)) ||
      DISALLOWED_PATTERNS.some((p) => p.test(item)) ||
      CLIENT_UNSAFE_PATTERNS.some((p) => p.test(item))
    ) {
      safe = false;
    }
  }
  if (safe && items.some((i) => i.includes("/copy"))) {
    ok(`FALLBACK_VIBES has ${items.length} safe tips including /copy`);
  } else {
    ko(`FALLBACK_VIBES is unsafe or missing /copy`);
  }
} else {
  ko(`Could not find FALLBACK_VIBES in coop-powerline/index.ts`);
}

console.log(`\n${passed} vibes tests passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
