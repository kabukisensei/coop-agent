// The window's real page (desktop/renderer/index.html with its own modules and
// styles) in headless Chrome, with a stand-in for the preload bridge
// (window.coop). For what only a browser can answer: computed styles and
// running animations. No npm packages: Chrome is driven over its DevTools pipe,
// and the page is served from 127.0.0.1 with the window's own CSP.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CSP, resolveAsset } from "../../desktop/lib/serve.mjs";

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "desktop", "renderer");

/** Chrome (or Edge, the same engine) on this machine, or "". COOP_TEST_CHROME names one. */
export function findChrome() {
  if (process.env.COOP_TEST_CHROME) return process.env.COOP_TEST_CHROME;
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome.exe", "msedge.exe"];
  const places = String(process.env.PATH || "").split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => join(dir, name)));
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean)) {
    places.push(join(base, "Google", "Chrome", "Application", "chrome.exe"), join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
  }
  places.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  return places.find((path) => existsSync(path)) || "";
}

// Runs in the page before its own modules: every bridge call answers at once,
// except a shell command, which never ends. window.__send(channel, payload)
// plays the main process.
function bridge(theme) {
  const listeners = {};
  const answers = {
    ready: () => ({ theme, systemDark: true, folder: "demo", version: "0.0.0", vibe: "", features: {}, notices: [] }),
    command: (input) => (input.type === "bash" ? new Promise(() => {}) : { success: true, data: input.type === "get_messages" ? { messages: [] } : {} }),
    sessions: () => ({ success: true, data: [] }),
    vibe: () => ({ success: true, data: "" }),
  };
  window.coop = new Proxy({}, { get: (_, name) => {
    if (/^on[A-Z]/.test(name)) return (callback) => { listeners[name] = callback; };
    return async (...args) => (answers[name] ? answers[name](...args) : { success: false, error: "not in this test" });
  } });
  window.__send = (channel, payload) => listeners[channel](payload);
  window.__booted = () => Boolean(listeners.onRefresh) && document.documentElement.dataset.theme === theme && document.getElementById("sendButton").title !== "";
}

/** Start Chrome. Returns { version, open({ theme, reducedMotion }), close() }. */
export async function startChrome(chrome) {
  const server = createServer((request, response) => {
    const asset = resolveAsset(RENDERER, `coop://app${request.url}`);
    if (!asset || !existsSync(asset.file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "content-type": asset.type, "content-security-policy": CSP, "cache-control": "no-store" }).end(readFileSync(asset.file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const profile = mkdtempSync(join(tmpdir(), "coop-chrome-"));
  const child = spawn(chrome, ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--no-sandbox", "--disable-gpu", "--disable-extensions", "--disable-sync",
    "--disable-background-networking", "--disable-component-update", "--window-size=1200,900",
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const waiting = new Map();
  const failAll = (why) => { for (const { reject } of waiting.values()) reject(new Error(why)); waiting.clear(); };
  const exited = new Promise((done) => {
    child.on("exit", (code) => { failAll(`Chrome ended (${code})`); done(); });
    child.on("error", (error) => { failAll(`Chrome did not start: ${error.message}`); done(); });
  });
  child.stdio[3].on("error", () => {});
  let buffer = Buffer.alloc(0);
  child.stdio[4].on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (let end = buffer.indexOf(0); end >= 0; end = buffer.indexOf(0)) {
      const message = JSON.parse(buffer.subarray(0, end).toString("utf8"));
      buffer = buffer.subarray(end + 1);
      const call = waiting.get(message.id);
      if (!call) continue;
      waiting.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
    }
  });
  let lastId = 0;
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });

  async function open({ theme, reducedMotion = false }) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    /** Run a function in the page and return what it (or its promise) gives. */
    const run = async (fn, ...args) => {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    await page("Page.enable");
    await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }] });
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `(${bridge})(${JSON.stringify(theme)})` });
    await page("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await run(async () => {
      const until = Date.now() + 15000;
      while (!(window.__booted && window.__booted())) {
        if (Date.now() > until) throw new Error("the window's page did not start");
        await new Promise((done) => setTimeout(done, 20));
      }
    });
    return { run, close: () => send("Target.closeTarget", { targetId }) };
  }

  async function close() {
    // Asked to close, Chrome also ends its helpers, so the profile is free to delete.
    send("Browser.close").catch(() => child.kill());
    await exited;
    server.close();
    server.closeAllConnections();
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  try {
    return { version: (await send("Browser.getVersion")).product, open, close };
  } catch (error) { await close(); throw error; }
}
