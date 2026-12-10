// The empty window's first minutes (desktop UX review, 2026-10-03): the
// set-up items a fresh machine still owes (sign-in, the COOP profile, Azure),
// each with the terminal command that settles it, and the three task guides a
// teammate can start from. Pure functions; app.mjs renders them.

/** How a launch notice from coop.ps1 is read: what to run, and where. */
const NOTICE_RULES = [
  { test: /onboarding is incomplete/i, id: "onboard", command: "coop onboard", text: "Your COOP profile (name, client platform) is not set up yet." },
  // The launch's own line ("live SQL sign-in unavailable: Azure authentication
  // is required; run az login") and the MCP adapter's report when the Warehouse
  // endpoint answers 401 without a token ("Failed to connect to fabric-sqlendpoint:
  // ... authentication may be required ...") are the same missing sign-in.
  { test: /az login|azure (cli )?(authentication|sign-in|login)|fabric-sqlendpoint|fabric warehouse mcp|sql sign-in unavailable|authentication (may be|is) required/i, id: "azure", command: "az login", text: "Azure sign-in is missing or expired, so live SQL reads (Fabric Warehouse, Azure SQL) are off." },
  { test: /\/login|model sign-in|no stored (provider )?credential/i, id: "login", command: "/login", text: "No model sign-in yet." },
];

/**
 * Launch notices that only inform (nothing to run, no restart): an update that
 * installed since this account's last launch or one waiting for coop to close,
 * the sign-in startup turning itself on, the default COOP profile. They go on
 * their own quiet card, never the set-up card: the window already runs the new
 * version, so "Restart coop" would change nothing (lib/common.ps1
 * Get-CoopUpdateLines; each shows once per account per version).
 */
const INFO_RULES = [
  { test: /^coop is updating this account's tools right now\b/i, id: "tools-updating" },
  { test: /^coop updated to v\S+/i, id: "updated" },
  { test: /^an update to v\S+ is ready\b/i, id: "update-ready" },
  { test: /^coop now opens ready when you sign in\b/i, id: "startup" },
  { test: /^COOP calls you\b/, id: "profile-default" },
];

/** The informational notice's id, or "" when the notice is not one. */
function infoId(text) {
  const rule = INFO_RULES.find((r) => r.test.test(text));
  return rule ? rule.id : "";
}

/** The informational launch notices: `[{ id, text }]`, in order, empty ones and duplicates dropped. */
export function noticeNotes(notices = []) {
  const notes = [];
  for (const raw of notices) {
    const text = String(raw || "").trim();
    const id = text ? infoId(text) : "";
    if (id && !notes.some((note) => note.id === id)) notes.push({ id, text });
  }
  return notes;
}

/**
 * The set-up list for a window: `[{ id, text, command, detail }]`, newest
 * launch notices included. `command` is what to run in the terminal coop opens
 * on this session (`/login` runs inside coop; the others in the console).
 * Empty when nothing is owed.
 */
export function setupItems({ loginPresent = true, notices = [] } = {}) {
  const items = [];
  const seen = new Set();
  const add = (item) => { if (!seen.has(item.id)) { seen.add(item.id); items.push(item); } };
  if (loginPresent === false) add({ id: "login", text: "No model sign-in yet. coop cannot answer until you sign in once.", command: "/login", detail: "" });
  for (const raw of notices) {
    if (infoId(String(raw || "").trim())) continue;
    const item = setupItem(raw);
    if (item) add(item);
  }
  return items;
}

/**
 * One notice as a set-up item: a known one gets its command and keeps the
 * raw text as the detail; any other becomes a plain item. null for an empty
 * notice. A notice Pi sends later (the MCP adapter's connection report) goes
 * through here too, so a missing sign-in reads the same whenever it arrives.
 */
export function setupItem(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  // Preflight supplies a tenant-specific remedy. Keep the command and the
  // recorded reason together, including when the last check was cached.
  if (/^Azure(?: sign-in for tenant|: not signed in to tenant)/i.test(text)) {
    const login = text.match(/run: (az login --tenant [a-z0-9.-]+ --allow-no-subscriptions)$/i);
    if (login) return { id: "azure", text: "Azure sign-in needs verification.", command: login[1], detail: text };
  }
  // A tenant id that is neither a GUID nor a domain name skips the sign-in
  // (lib/common.ps1 Invoke-CoopAzPreflight): the fix is the tenant id, not az login.
  if (/^Azure tenant id is not a GUID or domain name\b/i.test(text)) {
    return { id: "azure-tenant", text: "Check the configured Azure tenant ID.", command: "coop onboard --config-only", detail: text };
  }
  if (/^Azure token check (failed|timed out) for tenant/i.test(text)) {
    if (text.includes("AADSTS90002") && text.includes("fix the tenant id: run coop onboard --config-only")) {
      return { id: "azure-tenant", text: "Check the configured Azure tenant ID.", command: "coop onboard --config-only", detail: text };
    }
    const token = text.match(/run: (az account get-access-token --tenant [a-z0-9.-]+ --resource https:\/\/[a-z0-9./-]+)$/i);
    if (token) {
      const timeout = /^Azure token check timed out/i.test(text);
      return { id: timeout ? "azure-timeout" : "azure-token", text: timeout ? "The Azure token check timed out." : "The Azure token check failed.", command: token[1], detail: text };
    }
  }
  const rule = NOTICE_RULES.find((r) => r.test.test(text));
  if (rule) return { id: rule.id, text: rule.text, command: rule.command, detail: text };
  return { id: `notice:${text.slice(0, 80)}`, text, command: "", detail: "" };
}

/** One line for the banner above the conversation. */
export function setupSummary(items) {
  const commands = items.filter((item) => item.command).length;
  if (!items.length) return "";
  if (items.length === 1) return items[0].text;
  return `${items.length} set-up items${commands ? `, ${commands} need${commands === 1 ? "s" : ""} a terminal` : ""}.`;
}

/**
 * The three task guides the empty window offers (the top of the Start menu):
 * each button runs its prompt template (`prompts/<name>.md`), which asks for
 * the specifics first and pulls in the matching coop-standards articles.
 */
export const EXAMPLES = Object.freeze([
  { label: "Set up a fact table", command: "/new-fact", prompt: "Guide me through setting up a new gold fact table, following the Cooptimize standards." },
  { label: "Set up a dimension", command: "/new-dimension", prompt: "Guide me through setting up a new gold dimension table, following the Cooptimize standards." },
  { label: "Clean up a semantic model", command: "/clean-model", prompt: "Review a semantic model against the Cooptimize standards and fix only what I approve." },
]);
