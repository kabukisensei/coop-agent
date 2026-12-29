// The Tokyo theme's tab marks and its lean status bar: which colour and shape a
// session gets, what the MCP adapter's and the plan-usage extension's status
// texts become, and that the other themes keep their own bar.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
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

/** Session ids in the shape Pi makes them, the same ones on every run. */
function sessionIds(count) {
  return Array.from({ length: count }, (_, i) => {
    const hex = (Math.imul(i + 1, 2654435761) >>> 0).toString(16).padStart(8, "0");
    return `019b${hex.slice(0, 4)}-${hex.slice(4)}-7${hex.slice(1, 4)}-8${hex.slice(5)}-${String(i).padStart(12, "0")}`;
  });
}

// --- Tab marks ----------------------------------------------------------------

await check("tab mark: one session always gets the same colour and shape, wherever its tab is", () => {
  const seen = new Map();
  const strip = sessionIds(8).map((sessionId, i) => ({ tabId: i + 1, label: `t${i}`, sessionId, mark: tabs.chooseMark(sessionId, [], seen) }));
  const marks = new Map(strip.map((tab) => [tab.tabId, tab.mark]));
  for (const row of tabs.stripRows(tabs.moveTab(strip, strip[6], 0), strip[3])) assert.deepEqual([row.id, row.mark], [row.id, marks.get(row.id)]);
  // Pinned, so a later change of the hash cannot quietly recolour sessions.
  assert.deepEqual(tabs.tabMark("019b0000-0000-7000-8000-000000000001"), { colour: "green", shape: "up" });
  assert.deepEqual(tabs.chooseMark("019b0000-0000-7000-8000-000000000001", [], new Map()), { colour: "green", shape: "up" });
});

await check("tab mark: up to seven new sessions side by side all differ in colour, and an eighth still gets a mark", () => {
  for (let run = 0; run < 50; run++) {
    const seen = new Map();
    const taken = [];
    for (const id of sessionIds(400).slice(run * 8, run * 8 + 8)) taken.push(tabs.chooseMark(id, taken, seen).colour);
    assert.equal(new Set(taken.slice(0, 7)).size, 7);
    assert.ok(tabs.TAB_COLOURS.includes(taken[7]));
  }
});

await check("tab mark: a session keeps its colour across a restart, whatever is open then", async () => {
  const { loadTabColours, saveTabColours } = await import("../desktop/lib/settings.mjs");
  const dir = mkdtempSync(join(tmpdir(), "coop-tab-colours-"));
  try {
    const file = join(dir, "data", "tab-colours.json");
    const seen = loadTabColours(file);
    const [a, b] = sessionIds(2);
    const own = tabs.tabMark(a).colour;
    const moved = tabs.chooseMark(a, [own], seen);
    assert.notEqual(moved.colour, own, "its first choice was taken");
    tabs.chooseMark(b, [], seen);
    saveTabColours(file, seen);
    const later = loadTabColours(file);
    assert.deepEqual(tabs.chooseMark(a, [], later), moved, "alone");
    assert.deepEqual(tabs.chooseMark(a, [...tabs.TAB_COLOURS], later), moved, "next to every colour");
    writeFileSync(file, '[["x","mauve"],["y","red"],[3,"red"]]');
    assert.deepEqual([...loadTabColours(file)], [["y", "red"]], "only what coop can draw is read back");
    writeFileSync(file, "not json");
    assert.equal(loadTabColours(file).size, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const full = new Map(sessionIds(1000).map((id) => [id, "red"]));
  tabs.chooseMark("one more", [], full);
  assert.deepEqual([full.size, full.has("one more"), full.has(sessionIds(1)[0])], [1000, true, false], "the oldest goes first");
});

await check("tab mark: the colours and shapes are all used, about equally", () => {
  const colours = new Map();
  const pairs = new Map();
  const ids = sessionIds(2800);
  for (const id of ids) {
    const { colour, shape } = tabs.tabMark(id);
    assert.ok(tabs.TAB_COLOURS.includes(colour) && tabs.TAB_SHAPES.includes(shape));
    colours.set(colour, (colours.get(colour) || 0) + 1);
    pairs.set(`${colour} ${shape}`, (pairs.get(`${colour} ${shape}`) || 0) + 1);
  }
  assert.equal(colours.size, 7);
  assert.equal(pairs.size, 7 * tabs.TAB_SHAPES.length);
  for (const [colour, n] of colours) assert.ok(n > 300 && n < 500, `${colour}: ${n} of 2800, 400 expected`);
  for (const [pair, n] of pairs) assert.ok(n > 50 && n < 160, `${pair}: ${n} of 2800, 100 expected`);
});

await check("tab mark: the strip gets a tab's mark once its session is known, and none before", () => {
  const mark = { colour: "green", shape: "up" };
  const [known, unknown] = tabs.stripRows([{ tabId: 1, label: "", sessionId: "one", mark }, { tabId: 2, label: "", sessionId: "", mark: null }], null);
  assert.deepEqual(known.mark, mark);
  assert.equal("mark" in unknown, false);
});

await check("tab mark: the main process takes the session id from Pi's own state, and redraws only on a change", () => {
  const source = read("main.mjs").match(/function adoptSessionId\([\s\S]*?\n\}/)[0];
  const pushed = [];
  const saved = [];
  const adopt = runInNewContext(`${source}\nadoptSessionId`, { pushTabs: (frame) => pushed.push(frame), chooseMark: tabs.chooseMark, tabColours: new Map(), tabColoursFile: "file", saveTabColours: (_, colours) => saved.push(colours.size) });
  const pi = {};
  const state = { pi, sessionId: "", mark: null };
  state.frame = { tabs: [{ mark: tabs.tabMark("one") }, { mark: null }, state] };
  adopt(state, pi, { success: true, data: { sessionId: "one" } });
  adopt(state, pi, { success: true, data: { sessionId: "one" } });
  assert.deepEqual([state.sessionId, pushed.length, saved.length], ["one", 1, 1]);
  assert.notEqual(state.mark.colour, tabs.tabMark("one").colour, "the tab beside it has that colour");
  adopt(state, {}, { success: true, data: { sessionId: "from the coop before a restart" } });
  adopt(state, pi, { success: false });
  adopt(state, pi, { success: true, data: {} });
  assert.deepEqual([state.sessionId, pushed.length], ["one", 1]);
});

/** WCAG contrast of two #rrggbb colours. */
function contrast(a, b) {
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

await check("tab mark: every colour has a token in both Tokyo themes, readable on the strip, and a rule", () => {
  const css = read("renderer", "styles", "themes.css");
  const rules = read("renderer", "styles", "app.css");
  for (const theme of ["tokyo-dark", "tokyo-light"]) {
    const at = css.indexOf(`[data-theme="${theme}"]`);
    const body = css.slice(at, css.indexOf("}", at));
    const token = (name) => (body.match(new RegExp(`${name}: (#[0-9a-f]{6});`)) || [])[1];
    const seen = new Set();
    for (const colour of tabs.TAB_COLOURS) {
      const value = token(`--tab-${colour}`);
      assert.ok(value, `${theme} defines --tab-${colour}`);
      assert.ok(contrast(value, token("--bg")) >= 3, `${theme} ${colour}: ${contrast(value, token("--bg")).toFixed(2)}`);
      seen.add(value);
    }
    assert.equal(seen.size, 7, `${theme}: seven different colours`);
  }
  for (const colour of tabs.TAB_COLOURS) assert.ok(rules.includes(`[data-theme^="tokyo"] .tab-id[data-colour="${colour}"] { background: var(--tab-${colour}); }`), colour);
  assert.match(rules, /\n\.tab-id \{ display: none; \}/, "the other themes draw no mark and keep their spacing");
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
console.log("✓ Tokyo tab marks and status bar");
