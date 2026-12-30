// The status bar's parts: the context meter every theme shows, and the Tokyo
// theme's whole bar, which keeps to the version, the state, the context, the
// MCP servers and one plan-usage item. The MCP adapter and pi-better-openai
// publish their status as finished text, so the readers here are strict: a text
// they do not know is shown as it came, never as a guessed number.
import { el, splitGlyph } from "./ui.mjs";
import { formatTokens } from "./timeline.mjs";

/** The status keys the two extensions publish under (Pi's `setStatus`). */
export const MCP_STATUS = "mcp";
export const USAGE_STATUS = "better-openai";

const TASKS = "(?: · \\d+ MCP tasks?)?";
const MCP_FULL = new RegExp(`^MCP: (\\d+) servers? enabled(?: \\((\\d+) connected\\))?(?: \\(\\d+ disabled\\))?${TASKS}$`);
const MCP_COMPACT = new RegExp(`^MCP (\\d+)/(\\d+)${TASKS}$`);

/** { connected, enabled } from pi-mcp-adapter's footer text, or null for any other text (connecting, blocked by project trust). */
export function mcpCount(text) {
  const line = splitGlyph(text).text.trim();
  const full = MCP_FULL.exec(line);
  const compact = full ? null : MCP_COMPACT.exec(line);
  if (!full && !compact) return null;
  const enabled = Number(full ? full[1] : compact[2]);
  const connected = Number(full ? full[2] || 0 : compact[1]); // the adapter leaves out "(0 connected)"
  return connected <= enabled ? { connected, enabled } : null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIMITS = { "5h": 5 * HOUR, "7d": 7 * DAY };
const RESET = /^(5h|7d) ↺ (?=\d)(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)? - (.+)$/;

/**
 * When a window resets: { left, time, countdown }. The countdown ("2h13m",
 * "3d11h"), counted from `at`, drops its smaller units, so it gives a minute or,
 * days ahead, a whole hour to look in; the clock written beside it says which
 * minute of that it is, read in this computer's zone, then in UTC (Pi's process
 * may run in it). Zones differ by quarter hours, so within one minute any
 * zone's clock will do. Days ahead in an unknown zone, `time` is null.
 */
function resetAt([, , days, hours, minutes, seconds, clock], at) {
  const left = Number(days || 0) * DAY + Number(hours || 0) * HOUR + Number(minutes || 0) * MINUTE + Number(seconds || 0) * 1000;
  const [, hour, minute] = [...clock.matchAll(/(\d{1,2})[:.](\d{2})(?!\d)/g)].at(-1) || []; // the last: a date may come first
  if (minute !== undefined) {
    // Minutes into a half day: the same for "7:35 PM" and "19:35".
    const written = (Number(hour) % 12) * 60 + Number(minute);
    const readings = [
      (when) => (when.getHours() % 12) * 60 + when.getMinutes() === written,
      (when) => (when.getUTCHours() % 12) * 60 + when.getUTCMinutes() === written,
    ];
    if (!days) readings.push((when) => (when.getUTCMinutes() - written) % 15 === 0);
    // One minute of room before, for the extension's rounding and the text's way here.
    const first = Math.floor((at + left) / MINUTE) * MINUTE - MINUTE;
    const last = at + left + (days ? HOUR : MINUTE);
    for (const reads of readings) {
      for (let time = first; time <= last; time += MINUTE) if (reads(new Date(time))) return { left, time };
    }
  }
  return days ? { left, time: null, countdown: `${days}d${hours || 0}h` } : { left, time: at + left };
}

/** "3:40 PM" today, "Sat 6:55 AM" this week, "Jan 5, 7:20 PM" later: this computer's own clock. */
function clockTime(time, at) {
  const when = new Date(time);
  const clock = { hour: "numeric", minute: "2-digit" };
  if (when.toDateString() === new Date(at).toDateString()) return when.toLocaleTimeString([], clock);
  if (time - at > 6 * DAY) return when.toLocaleString([], { month: "short", day: "numeric", ...clock });
  return `${when.toLocaleDateString([], { weekday: "short" })} ${when.toLocaleTimeString([], clock)}`;
}

/**
 * pi-better-openai's status text ("Usage: 5h: 62% | 7d: 80% | 5h ↺ 2h13m - 9:48 PM | ..."),
 * received at `at`, as one item: { text, title }. The five-hour window, which
 * resets first, or the weekly one when less of it is left. Null when it reports
 * no usage.
 */
export function usageItem(text, at) {
  const title = String(text || "").trim();
  const parts = title.split(" | ").filter((part) => part && !/^\S+ fast$/.test(part)); // fast mode's own segment
  if (!parts.length) return null;
  const windows = [];
  for (const [i, prefix] of ["Usage: 5h", "7d"].entries()) {
    const percent = new RegExp(`^${prefix}: (?:(\\d{1,3})%|--)$`).exec(parts[i] || "");
    if (!percent || Number(percent[1] || 0) > 100) return { text: title, title };
    windows.push({ name: i ? "7d" : "5h", percent: percent[1] === undefined ? null : Number(percent[1]), reset: null });
  }
  for (const part of parts.slice(2)) {
    const reset = RESET.exec(part);
    if (!reset) return { text: title, title };
    windows.find((window) => window.name === reset[1]).reset = resetAt(reset, at);
  }
  const [shown] = windows.filter((window) => window.percent !== null).sort((a, b) => a.percent - b.percent);
  if (!shown) return null;
  // The extension calls its first window "5h" on every plan. One that resets later than that is another length.
  const { reset } = shown;
  const name = reset && reset.left > LIMITS[shown.name] ? "" : `${shown.name} `;
  return { text: `${name}${shown.percent}% left${reset ? ` · resets ${reset.time === null ? `in ${reset.countdown}` : clockTime(reset.time, at)}` : ""}`, title };
}

/** The context meter, or null before the session has numbers. `more` adds lines to its tooltip. */
export function contextItem(stats, more = []) {
  const usage = stats && stats.contextUsage;
  if (!usage || !usage.contextWindow) return null;
  const pct = Math.max(0, Math.min(100, Math.round(usage.percent || 0)));
  const fill = el("span", { class: "meter-fill" });
  fill.style.width = `${pct}%`; // CSSOM: the page's CSP allows no inline style attributes
  return el("span", { class: `status-item context ${pct >= 80 ? "high" : ""}`, title: [`${formatTokens(usage.tokens)} of ${formatTokens(usage.contextWindow)} tokens in context`, ...more].join("\n") },
    el("span", { class: "meter" }, fill), el("span", { text: `${pct}% context` }));
}

function mcpItem(text) {
  const line = splitGlyph(text).text;
  const count = mcpCount(text);
  if (!count) return el("span", { class: "status-item ext mcp", title: line }, el("span", { class: "status-text", text: line }));
  const short = count.connected < count.enabled;
  return el("span", { class: `status-item mcp${short ? " short" : ""}`, title: short ? `${line}\nThe others are not connected now. coop connects a server when it first needs it; /mcp lists them.` : line },
    `MCP ${count.connected}/${count.enabled}`);
}

/** Tokyo's bar: the left and right groups. `usageAt` is when the usage text came. */
export function tokyoStatus({ version, state, stats, statuses, usageAt }) {
  const spent = [];
  if (stats && stats.tokens) spent.push(`This session: ${formatTokens(stats.tokens.input)} in, ${formatTokens(stats.tokens.output)} out`);
  if (stats && Number(stats.cost) > 0) spent.push(`Cost: $${Number(stats.cost).toFixed(2)}`);
  const others = [...statuses].filter(([key]) => key !== MCP_STATUS && key !== USAGE_STATUS).map(([, text]) => splitGlyph(text).text);
  const usage = usageItem(statuses.get(USAGE_STATUS), usageAt);
  return [
    el("span", { class: "status-left" },
      el("span", { class: "status-item status-brand", text: `coop${version ? ` v${version}` : ""}` }),
      el("span", { class: "status-item state", title: others.join("\n") || null, text: state }),
      contextItem(stats, spent),
      statuses.get(MCP_STATUS) ? mcpItem(statuses.get(MCP_STATUS)) : null),
    el("span", { class: "status-right" }, usage ? el("span", { class: "status-item ext usage", title: usage.title }, el("span", { class: "status-text", text: usage.text })) : null),
  ];
}
