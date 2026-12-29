// The coop window's own page script (desktop/renderer/app.mjs), run in node on
// the small DOM of fake-dom.mjs with the elements index.html names, and with
// `pi` where the main process would be. Every open() is a fresh window.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FakeElement, installLiveDom } from "./fake-dom.mjs";
import { buildCommand } from "../../desktop/lib/rpc-commands.mjs";

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "desktop", "renderer");
let windows = 0;

export async function openWindow(pi, { theme = "retro-dark" } = {}) {
  const dom = installLiveDom();
  const { document, window, body } = dom;
  for (const [, tag, id, rest] of readFileSync(join(RENDERER, "index.html"), "utf8").matchAll(/<(\w+)[^>]*?\sid="([^"]+)"([^>]*)>/g)) {
    if (document.getElementById(id)) continue;
    const node = new FakeElement(tag);
    node.setAttribute("id", id);
    node.hidden = /\shidden\b/.test(rest);
    body.append(node);
  }
  const sidebar = new FakeElement("aside");
  sidebar.setAttribute("class", "sidebar");
  body.append(sidebar);
  const keys = [];
  document.addEventListener = (type, fn) => { if (type === "keydown") keys.push(fn); };
  document.removeEventListener = () => {};
  // Compound selectors (".topbar :popover-open") are not in the fake DOM; nothing here is open.
  document.querySelector = (selector) => (/[\s:>]/.test(selector.trim()) ? null : body.querySelector(selector));
  document.querySelectorAll = (selector) => (/[\s:>]/.test(selector.trim()) ? [] : body.querySelectorAll(selector));
  document.activeElement = null;
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-style", theme.split("-")[0]);
  const matchMedia = () => ({ matches: false, addEventListener() {} });
  Object.assign(window, { matchMedia, innerWidth: 1200 });
  Object.assign(globalThis, {
    Element: FakeElement, HTMLElement: FakeElement, matchMedia, localStorage: window.localStorage,
    requestAnimationFrame: (fn) => setImmediate(fn), cancelAnimationFrame: (id) => clearImmediate(id),
    ResizeObserver: class { observe() {} disconnect() {} },
  });
  const listeners = {};
  const on = (name) => (fn) => { listeners[name] = fn; };
  // As main.mjs "coop:command": validated, sent to Pi, and only these three fields back.
  const command = async (input) => {
    const response = await pi.request(buildCommand(input));
    return { success: Boolean(response.success), data: response.data, error: response.error };
  };
  const known = {
    command,
    ready: async () => ({ version: "0", cwd: "/work", vibe: "Counting rows", theme, themeResolved: theme, notices: [], loginPresent: true, features: null }),
    onEvent: on("event"), onDialogClosed: on("dialog"), onExit: on("exit"), onNotice: on("notice"), onTheme: on("theme"),
    onFeatures: on("features"), onMenu: on("menu"), onRefresh: on("refresh"), tabLabel() {},
    vibe: async () => ({ success: true, data: "Counting rows" }),
    docsLocation: async () => ({ success: true, data: { exists: true, config: "coop-data-doc.yml", built: true, live: true, devTarget: true, snapshotAt: "" } }),
    sessions: async () => ({ success: true, data: [] }),
  };
  window.coop = new Proxy(known, { get: (target, name) => target[name] ?? (async () => ({ success: true, data: [] })) });
  const errors = [];
  pi.on("event", (message) => { try { listeners.event(message); } catch (error) { errors.push(error); } });
  await import(`${pathToFileURL(join(RENDERER, "app.mjs")).href}?window=${++windows}`);
  await dom.settle();
  const $ = (id) => document.getElementById(id);
  const type = (text) => { $("prompt").value = text; };
  return {
    ...dom, $, type, listeners, errors,
    toastText: () => dom.toasts.textContent,
    send(text) { type(text); dom.fire($("composer"), "submit"); },
    queue(text) { type(text); dom.click($("queueButton")); },
    altEnter(text) { type(text); dom.fire($("prompt"), "keydown", { key: "Enter", altKey: true }); },
    escape() { for (const fn of keys) fn({ key: "Escape", target: null, preventDefault() {}, stopPropagation() {} }); },
    /** What the person sees of "coop is working". */
    busy: () => ({ queue: !$("queueButton").hidden, stop: !$("stopButton").hidden, working: !$("working").hidden, status: /Working/.test($("statusbar").textContent) }),
  };
}
