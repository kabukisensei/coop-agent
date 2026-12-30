// The Tokyo theme's tabs and its lean status bar: what each tab draws, what the
// MCP adapter's and the plan-usage extension's status texts become, and that
// the other themes keep their own bar.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installLiveDom } from "./fixtures/fake-dom.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(ROOT, "desktop", ...parts), "utf8");
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { failed += 1; console.error(`  ✗ ${name}\n    ${error && error.stack ? error.stack.split("\n").slice(0, 6).join("\n    ") : error}`); }
}

installLiveDom();
const tabs = await import("../desktop/lib/tabs.mjs");
const barFile = join(ROOT, "desktop", "renderer", "statusbar.mjs");
const bar = existsSync(barFile) ? await import(pathToFileURL(barFile).href) : {};
const { icon } = await import("../desktop/renderer/styles/icons.mjs");

// --- Tabs ---------------------------------------------------------------------

await check("tabs: no mark tells them apart, only the one in front is highlighted, and working and asking still show", async () => {
  const list = document.createElement("ol");
  list.setAttribute("id", "tabList");
  const add = document.createElement("button");
  add.setAttribute("id", "newTab");
  const strip = document.createElement("nav");
  strip.className = "tab-strip";
  strip.append(list, add);
  document.body.append(strip);
  Object.assign(document, { querySelector: (selector) => document.body.querySelector(selector), addEventListener() {} });
  const on = {};
  window.coop = new Proxy({}, { get: (_, name) => (name.startsWith("on") ? (callback) => { on[name] = callback; } : async () => null) });
  await import("../desktop/renderer/tabs.mjs");
  const open = [{ working: true }, {}, { asking: true }, {}].map((state, i) => ({ tabId: i + 1, label: `Session ${i + 1}`, mark: { colour: "blue", shape: "square" }, ...state }));
  const rows = tabs.stripRows(open, open[1]);
  assert.deepEqual(Object.keys(rows[0]), ["id", "label", "working", "asking", "active"]);
  on.onTheme({ theme: "tokyo-dark" });
  // Even a row that still says how to draw one.
  on.onTabs({ tabs: rows.map((row) => ({ ...row, mark: open[0].mark })), canAdd: true });
  assert.deepEqual(list.children.map((tab) => tab.children.map((part) => part.className)), [
    ["tab-mark working", "tab-label", "tab-close"], ["tab-label", "tab-close"], ["tab-mark asking", "tab-label", "tab-close"], ["tab-label", "tab-close"],
  ]);
  assert.deepEqual(list.children.map((tab) => [tab.classList.contains("active"), tab.getAttribute("aria-selected")]), [[false, "false"], [true, "true"], [false, "false"], [false, "false"]]);
  strip.remove();
});

await check("tabs: a tab-colours.json left by an earlier build is neither read nor touched", async () => {
  const { loadSettings, saveSettings } = await import("../desktop/lib/settings.mjs");
  const dir = mkdtempSync(join(tmpdir(), "coop-old-colours-"));
  try {
    const old = join(dir, "tab-colours.json");
    writeFileSync(old, "not json");
    saveSettings(join(dir, "settings.json"), { theme: "tokyo-dark" });
    assert.equal(loadSettings(join(dir, "settings.json")).theme, "tokyo-dark");
    assert.equal(readFileSync(old, "utf8"), "not json");
  } finally { rmSync(dir, { recursive: true, force: true }); }
  for (const file of [["main.mjs"], ["lib", "settings.mjs"], ["lib", "tabs.mjs"], ["renderer", "tabs.mjs"]]) assert.doesNotMatch(read(...file), /tab-?colours/i, file.join("/"));
  for (const file of ["app.css", "themes.css"]) assert.doesNotMatch(read("renderer", "styles", file), /\.tab-id\b|--tab-/, file);
});

// --- MCP ----------------------------------------------------------------------

await check("MCP count: the adapter's own texts, as connected of enabled", () => {
  for (const [text, connected, enabled] of [
    ["\u{1F50C} MCP: 6 servers enabled (6 connected)", 6, 6],
    ["\u{1F50C} MCP: 6 servers enabled (1 connected)", 1, 6],
    ["\u{1F50C} MCP: 6 servers enabled", 0, 6], // the adapter leaves out a zero
    ["MCP: 1 server enabled (1 connected)", 1, 1],
    ["\u{1F50C} MCP: 5 servers enabled (2 connected) (3 disabled)", 2, 5],
    ["\u{1F50C} MCP: 0 servers enabled (2 disabled)", 0, 0],
    ["\u{1F50C} MCP: 6 servers enabled (6 connected) · 2 MCP tasks", 6, 6],
    ["MCP 3/6", 3, 6], // its "compact" footer setting
  ]) assert.deepEqual(bar.mcpCount(text), { connected, enabled }, text);
});

await check("MCP count: any other text gives no count, never a wrong one", () => {
  for (const text of ["", "\u{1F50C} MCP: connecting to 3 servers...", "\u{1F50C} MCP: connecting to fabric...", "\u{1F50C} MCP: 6 servers enabled (2 blocked by project trust)",
    "MCP: 6 servers enabled (7 connected)", "MCP: 6 servers", "MCP: 6 servers enabled (1 connected", "MCP: 6 servers enabled (1 connected) and more", "MCP 7/6", "x MCP 1/6", "MCP: -1 servers enabled"]) {
    assert.equal(bar.mcpCount(text), null, text);
  }
});

// --- Plan usage ---------------------------------------------------------------

// What pi-better-openai 0.1.22 sent under Pi 1.10.0, at 7:35:10 PM on Tuesday, December 29, in US Central.
const AT = Date.UTC(2026, 11, 30, 1, 35, 10);
const SENT = "Usage: 5h: 62% | 7d: 80% | 5h ↺ 2h13m - 9:48 PM | 7d ↺ 3d11h - Sat 1/2 6:55 AM";
// The same resets as instants. What the bar should show is written from these in
// this machine's own language, so the checks hold on a 24-hour clock too.
const FIVE = Date.UTC(2026, 11, 30, 3, 48);
const WEEK = Date.UTC(2027, 0, 2, 12, 55);
const TIME = { hour: "numeric", minute: "2-digit" };
const plain = (text) => text.replace(/\u202f|\u00a0/g, " ");
const time = (at) => plain(new Date(at).toLocaleTimeString([], TIME));
const dayTime = (at) => plain(`${new Date(at).toLocaleDateString([], { weekday: "short" })} ${time(at)}`);
const dateTime = (at) => plain(new Date(at).toLocaleString([], { month: "short", day: "numeric", ...TIME }));
const inZone = (zone, fn) => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
};
/** The item's text, with Intl's narrow and no-break spaces as plain ones. */
const usage = (text, at = AT) => { const item = bar.usageItem(text, at); return item && plain(item.text); };

await check("usage: the five-hour window with its reset, and the whole text in the tooltip", () => inZone("America/Chicago", () => {
  assert.equal(usage(SENT), `5h 62% left · resets ${time(FIVE)}`);
  assert.equal(bar.usageItem(SENT, AT).title, SENT);
  assert.equal(usage(`gpt-5.5 fast | ${SENT}`), `5h 62% left · resets ${time(FIVE)}`, "fast mode's own segment comes first");
}));

await check("usage: the weekly window when less of it is left", () => inZone("America/Chicago", () => {
  assert.equal(usage(SENT.replace("7d: 80%", "7d: 18%")), `7d 18% left · resets ${dayTime(WEEK)}`);
  assert.equal(usage(SENT.replace("7d: 80%", "7d: 62%")), `5h 62% left · resets ${time(FIVE)}`, "a tie: the next reset first");
  assert.equal(usage("Usage: 5h: 90% | 7d: 10% | 5h ↺ 2h13m - 9:48 PM | 7d ↺ 6d23h - Tue 1/5 7:20 PM"), `7d 10% left · resets ${dateTime(Date.UTC(2027, 0, 6, 1, 20))}`, "a week away: the date, as today is a Tuesday too");
}));

await check("usage: the reset is in this computer's time zone, even if the text was written in UTC", () => {
  const utc = "Usage: 5h: 62% | 7d: 80% | 5h ↺ 2h13m - Wed 3:48 AM | 7d ↺ 3d11h - Sat 1/2 12:55 PM";
  inZone("America/Chicago", () => assert.equal(usage(utc), `5h 62% left · resets ${time(FIVE)}`));
  inZone("America/Chicago", () => assert.equal(usage(utc.replace("7d: 80%", "7d: 18%")), `7d 18% left · resets ${dayTime(WEEK)}`));
  inZone("America/New_York", () => assert.equal(usage(SENT), `5h 62% left · resets ${time(FIVE)}`));
  // After midnight here: the day is said.
  inZone("America/Chicago", () => assert.equal(usage("Usage: 5h: 62% | 7d: 80% | 5h ↺ 4h43m - Wed 12:18 AM"), `5h 62% left · resets ${dayTime(Date.UTC(2026, 11, 30, 6, 18))}`));
});

/** The weekly item of a text whose 7d part is `reset`. */
const weekly = (reset, at = AT) => usage(`Usage: 5h: 90% | 7d: 18% | 7d ↺ ${reset}`, at);

await check("usage: a reset days away is not an hour early when it shares this minute", () => inZone("America/Chicago", () => {
  // 7:35:10 PM now, 7:35:00 AM on Saturday: 3 days, 11 hours and 59:50, which the text cuts to 3d11h.
  const reset = Date.UTC(2027, 0, 2, 13, 35);
  assert.equal(weekly("3d11h - Sat 1/2 7:35 AM"), `7d 18% left · resets ${dayTime(reset)}`);
  assert.equal(weekly("3d11h - Sat 1/2 1:35 PM"), `7d 18% left · resets ${dayTime(reset)}`, "written in UTC");
  // The other end of the same hour: 6:36 AM is 3d11h away too.
  assert.equal(weekly("3d11h - Sat 1/2 6:36 AM"), `7d 18% left · resets ${dayTime(Date.UTC(2027, 0, 2, 12, 36))}`);
  // Across the change to summer time, from Thursday 8:35:10 PM to Monday 8:35 AM.
  assert.equal(weekly("3d10h - Mon 3/15 8:35 AM", Date.UTC(2027, 2, 12, 2, 35, 10)), `7d 18% left · resets ${dayTime(Date.UTC(2027, 2, 15, 13, 35))}`);
}));

await check("usage: a reset days away is right in a zone half an hour off the text's", () => {
  for (const zone of ["Asia/Kolkata", "Asia/Kathmandu", "Australia/Adelaide"]) {
    inZone(zone, () => assert.equal(weekly("3d11h - Sat 1/2 12:55 PM"), `7d 18% left · resets ${dayTime(WEEK)}`, zone));
    inZone(zone, () => assert.equal(usage("Usage: 5h: 62% | 7d: 80% | 5h ↺ 2h13m - 3:48 AM"), `5h 62% left · resets ${time(FIVE)}`, zone));
  }
});

await check("usage: a reset clock from an unknown zone, or none, gives the countdown, never a wrong hour", () => inZone("America/New_York", () => {
  assert.equal(weekly("3d11h - Sat 1/2 6:55 AM"), "7d 18% left · resets in 3d11h", "written in US Central");
  // Within the hour any zone's minute will do: 2h13m10s from 7:35:50 PM is 9:49 PM there, not 9:48.
  assert.equal(usage("Usage: 5h: 62% | 7d: 80% | 5h ↺ 2h13m - 9:49 PM", AT + 40_000), `5h 62% left · resets ${time(FIVE + 60_000)}`);
  assert.equal(weekly("3d0h - soon"), "7d 18% left · resets in 3d0h");
}));

await check("usage: a 24-hour clock beside a date with dots is read too", () => inZone("Europe/Berlin", () => {
  // Sunday 02:35:10 there; the date before the clock looks like one (2.12).
  const at = Date.UTC(2026, 10, 29, 1, 35, 10);
  assert.equal(weekly("3d16h - Mi. 2.12. 18:55", at), `7d 18% left · resets ${dayTime(Date.UTC(2026, 11, 2, 17, 55))}`);
}));

await check("usage: missing parts are left out, and no usage shows nothing", () => inZone("America/Chicago", () => {
  assert.equal(usage("Usage: 5h: 62% | 7d: 80%"), "5h 62% left", "reset times turned off");
  assert.equal(usage("Usage: 5h: -- | 7d: 80% | 7d ↺ 3d11h - Sat 1/2 6:55 AM"), `7d 80% left · resets ${dayTime(WEEK)}`);
  assert.equal(usage("Usage: 5h: 62% | 7d: -- | 5h ↺ 13m - 7:48 PM"), `5h 62% left · resets ${time(Date.UTC(2026, 11, 30, 1, 48))}`);
  for (const text of [undefined, "", "Usage: 5h: -- | 7d: --", "gpt-5.5 fast"]) assert.equal(bar.usageItem(text, AT), null, String(text));
}));

await check("usage: a plan with only a weekly window is not called a five-hour one", () => inZone("America/Chicago", () => {
  // The extension names its first window "5h" whatever its length; five hours cannot be days from its reset.
  assert.equal(usage("Usage: 5h: 80% | 7d: -- | 5h ↺ 3d11h - Sat 6:55 AM"), `80% left · resets ${dayTime(WEEK)}`);
}));

await check("usage: a text it does not know is shown as it came", () => {
  for (const text of ["Usage: 5h: 162% | 7d: 80%", "Usage: 5h: 62%", "Usage: 1h: 62% | 7d: 80%", "Usage: 5h: 62% | 7d: 80% | 5h resets soon", "Usage: 5h: 62% | 7d: 80% | extra", "Plan: 62% left"]) {
    assert.deepEqual(bar.usageItem(text, AT), { text, title: text });
  }
});

// --- The bar ------------------------------------------------------------------

const STATS = { contextUsage: { percent: 79.2, tokens: 215000, contextWindow: 272000 }, tokens: { input: 15100000, output: 1100000 }, cost: 232.21 };
const tokyo = (over = {}) => {
  const parts = bar.tokyoStatus({ version: "0.48.0", state: "Ready", stats: STATS, usageAt: AT,
    statuses: new Map([["mcp", "\u{1F50C} MCP: 6 servers enabled (1 connected)"], ["better-openai", SENT], ["coop-daily-log", "daily log missing · 2026-12-29"]]), ...over });
  const root = document.createElement("div");
  root.append(...parts);
  return root;
};
const items = (root) => root.querySelectorAll(".status-item").map((item) => plain(item.textContent));

await check("Tokyo bar: version, state, context, MCP, then one usage item, in that order", () => inZone("America/Chicago", () => {
  const root = tokyo();
  assert.deepEqual(items(root), ["coop v0.48.0", "Ready", "79% context", "MCP 1/6", `5h 62% left · resets ${time(FIVE)}`]);
  assert.ok(root.querySelector(".status-left").querySelector(".meter-fill"), "the meter stays");
  assert.deepEqual(items(root.querySelector(".status-right")), [`5h 62% left · resets ${time(FIVE)}`]);
}));

await check("Tokyo bar: what left it is in the tooltips", () => {
  const root = tokyo();
  const context = root.querySelector(".context").getAttribute("title");
  for (const part of ["215k of 272k tokens in context", "15.1M in, 1.1M out", "$232.21"]) assert.ok(context.includes(part), `${part} in: ${context}`);
  assert.match(root.querySelector(".mcp").getAttribute("title"), /^MCP: 6 servers enabled \(1 connected\)/);
  assert.match(root.querySelector(".state").getAttribute("title"), /daily log missing · 2026-12-29/);
});

await check("Tokyo bar: MCP is in the warning colour only while a server is not connected", () => {
  const mcp = (text) => tokyo({ statuses: new Map([["mcp", text]]) }).querySelector(".mcp");
  assert.equal(mcp("\u{1F50C} MCP: 6 servers enabled (1 connected)").classList.contains("short"), true);
  assert.equal(mcp("\u{1F50C} MCP: 6 servers enabled (6 connected)").classList.contains("short"), false);
  assert.equal(mcp("\u{1F50C} MCP: 0 servers enabled (6 disabled)").classList.contains("short"), false);
  const odd = mcp("\u{1F50C} MCP: connecting to 3 servers...");
  assert.deepEqual([odd.textContent, odd.classList.contains("short")], ["MCP: connecting to 3 servers...", false], "a text without a count is shown as it came");
});

await check("Tokyo bar: nothing known yet leaves no placeholder", () => {
  assert.deepEqual(items(tokyo({ version: "", state: "Working", stats: null, statuses: new Map() })), ["coop", "Working"]);
});

await check("Tokyo bar: it follows the window's one busy source, and the other themes never reach it", () => {
  const app = read("renderer", "app.mjs");
  const render = app.match(/function renderStatus\(\) \{[\s\S]*?\n\}/)[0];
  assert.match(render, /if \(tokyoActive\(\)\) \{[\s\S]*?tokyoStatus\([\s\S]*?return;/);
  assert.match(app.match(/function renderBusy\(\) \{[\s\S]*?\n\}/)[0], /if \(tokyoActive\(\)\) renderStatus\(\);/, "a turn that starts or ends redraws the bar");
  assert.match(app.match(/function applyTheme\([\s\S]*?\n\}/)[0], /renderStatus\(\);/, "crossing into or out of Tokyo redraws the bar");
  assert.doesNotMatch(read("renderer", "styles", "app.css"), /\.busy \.status-brand \+ \.status-item \{ display: none/, "Working is not hidden");
});

// --- The model control --------------------------------------------------------

await check("model control: Tokyo's mark is a change icon from the window's set, not a chevron", () => {
  const css = read("renderer", "styles", "app.css");
  assert.doesNotMatch(css, /⌄/);
  const swap = icon("swap");
  assert.notEqual(swap.firstElementChild.getAttribute("d"), icon("no such icon").firstElementChild.getAttribute("d"), "the set has it");
  const render = read("renderer", "app.mjs").match(/function renderModelControls\(\) \{[\s\S]*?\n\}/)[0];
  assert.match(render, /tokyoActive\(\) \? icon\("swap"\) : null/);
});

if (failed) { console.error(`✗ ${failed} Tokyo tab and status bar test(s) failed`); process.exit(1); }
console.log("✓ Tokyo tabs and status bar");
