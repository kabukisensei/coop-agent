// coop desktop: the Electron main process (master plan row D1b).
//
// One window per working folder; each tab in it is one session with its own Pi
// in RPC mode (several sessions at once, as each terminal runs its own coop),
// started from the launch spec `coop desktop` built with the same Build-CoopPiArgs the
// terminal uses. The renderer is untrusted: it is sandboxed, sees only the
// small bridge in preload.cjs, and every command it sends is rebuilt from an
// allowlist (lib/rpc-commands.mjs) before it reaches Pi.
import { app, BrowserWindow, WebContentsView, ipcMain, protocol, session, dialog, shell, clipboard, nativeTheme, Menu, Notification, screen } from "electron";
import { readFile } from "node:fs/promises";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join, basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSpec, piArgv, piEnv, freshSessionSpec, desktopSessionPath } from "./lib/spec.mjs";
import { PiSession } from "./lib/pi-session.mjs";
import { IMAGE_LIMITS, buildCommand } from "./lib/rpc-commands.mjs";
import { listSessions, isSessionPath } from "./lib/sessions.mjs";
import { ownerOf, markOpenElsewhere, SessionArbiter } from "./lib/session-owners.mjs";
import { MAX_TABS, afterClose, chooseMark, moveTab, stripHeight, stripRows, tabFor, tabKey, tabLabel } from "./lib/tabs.mjs";
import { consoleProcess } from "./lib/terminal.mjs";
import { resolveAsset, isAppUrl, CSP, APP_ORIGIN } from "./lib/serve.mjs";
import { readBranch } from "./lib/git.mjs";
import { listFiles, rankFiles } from "./lib/files.mjs";
import { isTokyo } from "./renderer/styles/themes.mjs";
import { fitToScreen, loadSettings, loadTabColours, saveSettings, saveTabColours, THEMES } from "./lib/settings.mjs";
import { changeRepos, pickDefaultChangeRepo, listChanges, listDrafts, fileDiff } from "./lib/changes.mjs";
import { editorPlan } from "./lib/editors.mjs";
import { readStandards, readSnapshot, readNote } from "./lib/standards-view.mjs";
import { getTeamProject, loadProject, previewProject, saveProject, shareProject, teamStatus } from "./lib/project-form.mjs";
import { DocsSetupRun, AnswerError, docsLocation, listDocsPages, pickedPathAnswer, readDocsPage, runDocsBuild } from "./lib/docs-setup.mjs";
import { attach, forget, pruneStore, saveUpload, findPdfjs, AttachError, LIMITS as ATTACH_LIMITS } from "./lib/attachments.mjs";
import { loadSplash } from "./lib/splash.mjs";
import { vibesDir, loadVibes, vibeSets, userName, fillVibe, pickVibe } from "./lib/vibes.mjs";
import { bootstrapProcess, consoleTail, doctorReport, findCoop, folderArgument, packagedPaths, updateInProgress, updateWaitProcess } from "./lib/bootstrap.mjs";
import { parseSetupStatus, setupView } from "./lib/setup-status.mjs";
import { describeProject, startFolder, windowTitle } from "./lib/projects.mjs";
import { clientRecord, contractClientName, saveClientRecord } from "../lib/client-folder.mjs";
import { searchProjectContract } from "../lib/standards.mjs";
import { menuTemplate, notificationFor } from "./lib/menu.mjs";
import { restartOnce } from "./lib/restart.mjs";
import { APP_ID, taskbarDetails } from "./lib/app-identity.mjs";
import { CompanionHub } from "./lib/companion-hub.mjs";
import { DeviceStore } from "./lib/companion-devices.mjs";
import { createCompanionServer, DEFAULT_PORT } from "./lib/companion-server.mjs";
import { tailnetOrigin } from "./lib/companion-tailscale.mjs";
import { createPushSender, loadVapid } from "./lib/companion-push.mjs";
import { configPath, draftsDirFor, folderPlaces, profileDir } from "../lib/paths.mjs";
import { changedText, featureFor, setFeature } from "../lib/features.mjs";
import { featureViewFor } from "./lib/features-view.mjs";
import { historyDiff, historyOnIn, historyRows } from "./lib/history-view.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RENDERER = join(HERE, "renderer");
// The checkout this code runs from: the terminal's clone, or, in the installed
// package (D1c), the staged copy inside the asar (desktop/, lib/, vibes/, the
// splash and the icon). Child processes cannot read an asar, so the package
// runs the standards reader on the terminal's checkout (repoRootFor) and keeps
// pdf.js and the PDF script unpacked beside the asar (packagedPaths).
const REPO = join(HERE, "..");
const PACKAGED = app.isPackaged;
// The package's app id (its installer writes it on the Start Menu shortcut), so
// Windows ties the package's windows and notifications to that shortcut and its
// icon. Each window also carries the id and a shell-readable icon (lib/app-identity.mjs).
if (process.platform === "win32" && PACKAGED) app.setAppUserModelId(APP_ID);
/** Give a window coop's taskbar identity: its icon and relaunch command (Windows). */
function setTaskbarIdentity(win) {
  if (process.platform !== "win32") return;
  try { win.setAppDetails(taskbarDetails({ packaged: PACKAGED, execPath: process.execPath, repo: REPO, systemRoot: process.env.SystemRoot })); } catch { /* the window still opens */ }
}
// Chromium's own log lines (the GPU process's "GetGpuDriverOverlayInfo: Failed
// to retrieve video device" on some Windows drivers) otherwise land in the
// terminal that ran `coop desktop`. They are not coop's and change nothing;
// keep only fatal ones. Must run before the app is ready.
app.commandLine.appendSwitch("log-level", "3");
const UNPACKED = PACKAGED ? packagedPaths(process.resourcesPath) : { pdfjsDir: "", pdfScript: "" };
const MAX_QUEUE = 20_000;
const MAX_COPY = 4 * 1024 * 1024;
// Pi answers these only when the work is done, which can include a question
// an extension asks the user (a /start menu, an approval), so no deadline.
// A new session in the same Pi: the phone's grant and questions end with the old one.
const sessionArbiter = new SessionArbiter();
const SESSION_CHANGES = new Set(["new_session", "switch_session", "fork", "clone"]);
const WAITS_ON_WORK = new Set(["prompt", "steer", "follow_up", "bash", "compact", "new_session", "switch_session", "fork", "clone"]);

// The spec and the Warehouse MCP token arrive in the environment (never argv
// or disk) and leave it at once, so no later child inherits them.
const initial = { spec: process.env.COOP_DESKTOP_SPEC || "", token: process.env.COOP_FABRIC_MCP_TOKEN || "" };
// The package started from its shortcut has no spec: its data goes where coop
// desktop would put it (the profile's desktop\data), so the process that
// coop.ps1 then starts with the spec shares this one's single-instance lock.
const dataRoot = process.env.COOP_DESKTOP_DATA || (PACKAGED ? join(profileDir(process.env), "desktop", "data") : "");
delete process.env.COOP_DESKTOP_SPEC;
delete process.env.COOP_FABRIC_MCP_TOKEN;
delete process.env.COOP_DESKTOP_DATA;

app.setName("coop");
// The window's data lives under coop's profile dir (<profile>\desktop\data, from
// coop desktop), so a redirected sandbox profile keeps it too; one folder per
// coop checkout, so a sandbox clone never shares the real one's window.
const checkout = createHash("sha256").update(HERE.toLowerCase()).digest("hex").slice(0, 12);
app.setPath("userData", join(isAbsolute(dataRoot) ? dataRoot : join(app.getPath("appData"), "coop", "desktop"), checkout));
const settingsFile = join(app.getPath("userData"), "settings.json");
let settings = loadSettings(settingsFile);
const tabColoursFile = join(app.getPath("userData"), "tab-colours.json");
const tabColours = loadTabColours(tabColoursFile);

// Match the native backing surface to the page while its styles load.
function windowBackground() {
  if (isTokyo(settings.theme)) return settings.theme.endsWith("-dark") ? "#1a1b26" : "#e1e2e7";
  return nativeTheme.shouldUseDarkColors ? "#0f1318" : "#f6f7f9";
}

// The native chrome (the Windows title bar and the File/Edit/View menu bar)
// follows the chosen theme: dark themes get a dark title bar and menu bar, light
// themes a light one, "auto" follows the OS. Set before any window opens; a
// change fires nativeTheme "updated", which re-broadcasts the theme below.
function applyNativeTheme(theme) {
  nativeTheme.themeSource = theme === "auto" ? "system" : theme.endsWith("-dark") ? "dark" : "light";
}
applyNativeTheme(settings.theme);
// Text pulled out of attached documents (D1b2) lives beside the settings; a
// week-old extract is of no use to anyone, so the store is pruned at start.
const attachmentStore = join(app.getPath("userData"), "attachments");
pruneStore(attachmentStore);
// Photos and files the phone sends (MC10) are saved here, never in the project.
const phoneUploadStore = join(app.getPath("userData"), "phone-uploads");
pruneStore(phoneUploadStore);
// pdf.js is the window runtime's second package, next to Electron; the
// installed package carries it unpacked beside its asar.
const pdfjsDir = PACKAGED ? UNPACKED.pdfjsDir : findPdfjs(process.execPath);

/** The checkout whose scripts a child node process may run: the terminal's. */
function repoRootFor(spec) {
  return PACKAGED && spec.coop ? dirname(dirname(spec.coop)) : REPO;
}
const splashArt = loadSplash(REPO);

protocol.registerSchemesAsPrivileged([
  { scheme: "coop", privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } },
]);

/** @type {Map<number, any>} tab state by its page's webContents id (one Pi each) */
const windows = new Map();
/** @type {Map<number, any>} each coop window (a frame of tabs) by BrowserWindow id */
const frames = new Map();
const runningPis = new Set();
let nextTabId = 1;

function send(state, channel, payload) {
  if (state.win.isDestroyed() || state.contents.isDestroyed()) return;
  if (!state.ready) {
    if (state.queue.length < MAX_QUEUE) state.queue.push([channel, payload]);
    return;
  }
  // A page that is reloading or crashing has no frame to receive this; the
  // reloaded page asks for the state again (coop:ready).
  try { state.contents.send(channel, payload); } catch { /* frame gone */ }
}

function broadcast(channel, payload) {
  const background = channel === "coop:theme" && windowBackground();
  for (const state of windows.values()) {
    if (background && !state.contents.isDestroyed()) state.view.setBackgroundColor(background);
    send(state, channel, payload);
  }
  for (const frame of frames.values()) {
    if (background && !frame.win.isDestroyed()) {
      frame.win.setBackgroundColor(background);
      if (frame.stripHeight !== sessionTop(frame)) layout(frame);
    }
    sendStrip(frame, channel, payload);
  }
  // The project picker and the setup progress follow the theme too.
  for (const win of [picker.win, setup.win]) {
    if (!win || win.isDestroyed()) continue;
    if (background) win.setBackgroundColor(background);
    try { win.webContents.send(channel, payload); } catch { /* gone */ }
  }
}

function startPi(state, extraArgs = [], ownershipHeld = false) {
  const { command, args } = piArgv(state.spec);
  const effectiveArgs = [...args, ...extraArgs];
  let sessionPath;
  try { sessionPath = desktopSessionPath(effectiveArgs, state.spec.cwd); }
  catch (error) { send(state, "pi:notice", { level: "error", message: error.message }); return; }
  if (sessionPath && !ownershipHeld) {
    // Initial and second-instance launches must wait behind pending switches,
    // not merely check the cache before the other worker reports its target.
    return sessionArbiter.run(async () => {
      if (!windows.has(state.contents.id)) return;
      const owner = await sessionOwner(state, sessionPath);
      if (owner) { raise(owner); send(state, "pi:notice", { level: "warning", message: "That session is already open in another tab." }); return; }
      if (windows.has(state.contents.id)) startPi(state, extraArgs, true);
    });
  }
  const owner = sessionPath && ownerOf(sessionArbiter.states, state, sessionPath);
  if (owner) { raise(owner); send(state, "pi:notice", { level: "warning", message: "That session is already open in another tab." }); return; }
  const pi = new PiSession({
    command,
    args: effectiveArgs,
    cwd: state.spec.cwd,
    env: piEnv(state.spec, process.env, { fabricToken: state.token }),
  });
  state.pi = pi;
  state.sessionPending = Boolean(sessionPath);
  state.sessionFile = sessionPath;
  sessionArbiter.add(state);
  state.hub.attach(pi);
  pi.on("event", (message) => {
    if (state.pi !== pi) return;
    if (message.type === "extension_ui_request" && message.method === "setTitle") {
      const title = typeof message.title === "string" ? message.title.replace(/[\0-\x1f]/g, " ").slice(0, 120) : "";
      if (title) { state.title = title; if (state.frame.active === state && !state.win.isDestroyed()) state.win.setTitle(title); }
      return;
    }
    notifyInBackground(state, message);
    send(state, "pi:event", message);
    trackTab(state, message);
  });
  pi.on("protocol-error", (text) => send(state, "pi:notice", { level: "error", message: String(text) }));
  pi.on("exit", ({ code, reason, stderr }) => {
    runningPis.delete(pi);
    if (state.pi !== pi) return;
    if (!state.restarting) { state.sessionPending = false; sessionArbiter.remove(state); }
    if (state.working) { state.working = false; pushTabs(state.frame); }
    send(state, "pi:exit", { code, reason, stderr: String(stderr || "").slice(-4000) });
  });
  runningPis.add(pi);
  try {
    pi.start();
  } catch (error) {
    runningPis.delete(pi);
    state.sessionPending = false;
    sessionArbiter.remove(state);
    send(state, "pi:exit", { code: null, reason: error.message, stderr: "" });
  }
}

// A finished turn or a question while the window is in the background: one
// Windows notification (clicking it brings the window up) and a taskbar flash,
// cleared when the window gets focus. Off with the Settings toggle.
function notifyInBackground(state, message) {
  // A tab behind another counts as the background too.
  if (!settings.notify || state.win.isDestroyed() || (state.win.isFocused() && state.frame.active === state)) return;
  const body = notificationFor(message, { folder: basename(state.spec.cwd) });
  if (!body) return;
  try {
    state.win.flashFrame(true);
    if (Notification.isSupported()) {
      const note = new Notification({ title: "coop", body, silent: false });
      note.on("click", () => raise(state));
      note.show();
    }
  } catch { /* a desktop without notifications */ }
}

// The window shows the client, the project file and where it lives; never the
// team word (git processes on the main thread) or describeProject's branch
// (windowInfo reads the branch itself).
const PROJECT_FIELDS = Object.freeze({ team: false, branch: false });

function windowInfo(state) {
  const { spec } = state;
  if (!state.project) state.project = describeProject(spec.cwd, {}, PROJECT_FIELDS);
  return {
    version: spec.version,
    cwd: spec.cwd,
    folder: basename(spec.cwd) || spec.cwd,
    branch: readBranch(spec.cwd),
    // The project file coop reads here and the client it names (D1m).
    client: state.project.client,
    contract: state.project.contract,
    projectHome: state.project.home,
    platform: process.platform,
    theme: settings.theme,
    themes: THEMES,
    systemDark: nativeTheme.shouldUseDarkColors,
    canOpenTerminal: process.platform === "win32" && Boolean(spec.coop),
    canOpenFolder: Boolean(spec.coop),
    loginPresent: spec.loginPresent,
    notices: state.noticesShown ? [] : spec.notices,
    // Where coop is (F1): the launcher's one line, shown on the welcome.
    clientLine: spec.clientLine || "",
    // The first interactive launch per profile (coop.ps1 sets COOP_FIRST_RUN):
    // the window opens the Start menu once, as the terminal does.
    firstRun: !state.noticesShown && /^(1|true|yes|on)$/i.test(String(spec.env.COOP_FIRST_RUN || "")),
    notify: settings.notify,
    menuBar: settings.menuBar,
    daxEditor: settings.daxEditor,
    splash: splashArt,
    vibe: vibeFor(state),
    vibeSets: vibeSets(vibesDir(REPO)),
    attachLimits: { perMessage: ATTACH_LIMITS.perMessage, images: ATTACH_LIMITS.images, imageBytes: IMAGE_LIMITS.maxImageBytes, imageTotalBytes: IMAGE_LIMITS.maxTotalBytes },
    pdfReady: Boolean(pdfjsDir),
    // This client's feature switches (the Features list in Settings; the
    // Changes pane's review comments read theirs from here).
    features: featureView(state),
  };
}

// The Features list (FEATURES-DESIGN): this client's switches in ~/.coop/config,
// read and written in this process through lib/features.mjs, the one writer
// (`coop settings` runs the same module's CLI); no PowerShell start per click.
// The window's own settings.json is unchanged.
const FEATURE_LOCK_WAIT_MS = 500;
function featureFile(state) {
  return configPath(toolEnv(state));
}
function featureView(state) {
  return featureViewFor(featureFile(state));
}

// The terminal rotates a vibe under its splash and on its working line; the
// window asks for one here, from the same files, with the same {user} rule.
// Each set's tips are read once per window process, as the terminal reads them
// once per set (extensions/coop-powerline), not on every turn.
const vibePools = new Map();
function vibeFor(state) {
  const dir = vibesDir(REPO), key = `${dir}\0${state.vibeSet || ""}`;
  if (!vibePools.has(key)) vibePools.set(key, loadVibes(dir, state.vibeSet));
  return fillVibe(pickVibe(vibePools.get(key)), userName({ ...process.env, ...state.spec.env }));
}

const tabPreferences = () => ({
  preload: join(HERE, "preload.cjs"),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  spellcheck: true,
  devTools: process.env.COOP_DESKTOP_DEVTOOLS === "1",
});

/** A new coop window on the spec's folder, with one tab. */
function openWindow(rawSpec, token) {
  let spec;
  try {
    spec = parseSpec(rawSpec);
  } catch (error) {
    dialog.showErrorBox("coop", `coop could not open its window: ${error.message}`);
    if (!BrowserWindow.getAllWindows().length) app.quit();
    return;
  }
  const project = describeProject(spec.cwd, {}, PROJECT_FIELDS);
  // The saved size, cut down to the screen it opens on (a small VM display).
  let fit = { width: settings.width, height: settings.height };
  try { fit = fitToScreen(fit, screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize); } catch { /* keep the saved size */ }
  // The window's own page is the tab strip; each tab's session page is a view below it.
  const win = new BrowserWindow({
    width: fit.width,
    height: fit.height,
    minWidth: 640,
    minHeight: 420,
    // The client the project file names, then the folder (D1m).
    title: windowTitle(project),
    show: false,
    backgroundColor: windowBackground(),
    autoHideMenuBar: !settings.menuBar,
    icon: existsSync(join(HERE, "..", "themes", "coop.ico")) ? join(HERE, "..", "themes", "coop.ico") : undefined,
    webPreferences: { ...tabPreferences(), spellcheck: false },
  });
  setTaskbarIdentity(win);
  const frame = { win, id: win.id, tabs: [], active: null, stripReady: false, title: win.getTitle() };
  // The tab strip page's <title> would replace the project title in the taskbar.
  win.on("page-title-updated", (event) => event.preventDefault());
  frames.set(frame.id, frame);
  // The last folder opened: where the client folder question's dialog starts.
  try { settings = saveSettings(settingsFile, { ...settings, lastFolder: spec.cwd }); } catch { /* keep going */ }
  if (settings.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  win.on("focus", () => {
    try { win.flashFrame(false); } catch { /* gone */ }
    if (frame.active && !frame.active.contents.isDestroyed()) frame.active.contents.focus();
    installMenu();
  });
  for (const event of ["resize", "maximize", "unmaximize", "restore", "enter-full-screen", "leave-full-screen"]) win.on(event, () => layout(frame));
  win.on("close", () => {
    if (frames.size === 1) {
      const maximized = win.isMaximized();
      const [width, height] = maximized ? [settings.width, settings.height] : win.getSize();
      try { settings = saveSettings(settingsFile, { ...settings, width, height, maximized }); } catch { /* keep going */ }
    }
  });
  win.on("closed", () => {
    frames.delete(frame.id);
    // A view's page outlives its window unless it is closed too.
    for (const tab of [...frame.tabs]) { endTab(tab); try { if (!tab.contents.isDestroyed()) tab.contents.close(); } catch { /* already gone */ } }
    frame.tabs = [];
    installMenu();
  });
  win.webContents.on("before-input-event", (event, input) => onTabKey(frame, event, input));
  win.loadURL(`${APP_ORIGIN}/tabs.html`);
  addTab(frame, { spec, rawSpec, token, project });
}

/** A new tab in `frame`: the session page and its own Pi, on a new session unless `extraArgs` name one. */
function addTab(frame, { spec, rawSpec, token, extraArgs = [], noticesShown = false, ownershipHeld = false, project = null }) {
  if (frame.tabs.length >= MAX_TABS) return null;
  const view = new WebContentsView({ webPreferences: tabPreferences() });
  view.setBackgroundColor(windowBackground());
  const contents = view.webContents;
  const state = {
    frame, win: frame.win, view, contents, tabId: nextTabId++, label: "", title: "", working: false, asking: false,
    spec, rawSpec, token, pi: null, ready: false, queue: [], sessionFile: "", sessionId: "", mark: null, changes: [], changeRepo: null, changeDir: "", snapshots: new Map(), knowledgeRoots: new Map(), docs: null, build: null, vibeSet: "",
    // A second tab does not repeat the launch notices or the first-run Start menu.
    noticesShown,
    // One description per tab: the title, the companion's client and windowInfo read it.
    project: project || describeProject(spec.cwd, {}, PROJECT_FIELDS),
  };
  state.hub = newHub(state);
  windows.set(contents.id, state);
  // Phone access is on for the app (pair once): the companion listens from the first tab.
  if (settings.phoneAccess) ensureCompanion(state);
  frame.tabs.push(state);
  frame.win.contentView.addChildView(view);
  // A renderer that crashed or reloaded subscribes again; replaying keeps
  // dialogs Pi is waiting on visible.
  contents.on("did-start-loading", () => { state.ready = false; });
  // A crashed page is reloaded once a minute at most; Pi keeps running meanwhile.
  let lastReload = 0;
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || contents.isDestroyed() || Date.now() - lastReload < 60_000) return;
    lastReload = Date.now();
    contents.reload();
  });
  contents.on("before-input-event", (event, input) => onTabKey(frame, event, input));
  contents.loadURL(`${APP_ORIGIN}/index.html`);
  startPi(state, extraArgs, ownershipHeld);
  selectTab(state);
  return state;
}

/** Stop a tab's Pi and work, as closing its window did. */
function endTab(state) {
  windows.delete(state.contents.id);
  state.hub.setAccess(false, "window-closed");
  state.sessionPending = true;
  Promise.resolve(state.pi ? state.pi.stop() : null).finally(() => { state.sessionPending = false; sessionArbiter.remove(state); });
  if (state.docs) state.docs.cancel();
  if (state.build) { try { state.build.kill(); } catch { /* already gone */ } }
}

/** Close one tab; the last tab closes its window. */
function closeTab(state) {
  const { frame } = state;
  if (!frame.tabs.includes(state)) return;
  if (frame.tabs.length === 1) { if (!frame.win.isDestroyed()) frame.win.close(); return; }
  const next = afterClose(frame.tabs, state, frame.active);
  frame.tabs = frame.tabs.filter((tab) => tab !== state);
  endTab(state);
  try { frame.win.contentView.removeChildView(state.view); } catch { /* window gone */ }
  try { if (!state.contents.isDestroyed()) state.contents.close(); } catch { /* already gone */ }
  if (next) selectTab(next);
  else pushTabs(frame);
}

/** Put a tab at `index` in its window's strip (a drag, or Ctrl+Shift+PageUp/PageDown); Ctrl+1..9 follow the new order. */
function placeTab(state, index) {
  const { frame } = state;
  const tabs = moveTab(frame.tabs, state, index);
  if (tabs === frame.tabs) return false;
  frame.tabs = tabs;
  pushTabs(frame);
  return true;
}

/** Show one tab: only the active tab's view is visible, under the strip. */
function selectTab(state) {
  const { frame } = state;
  frame.active = state;
  layout(frame);
  if (!frame.win.isDestroyed()) {
    frame.win.setTitle(state.title || frame.title);
    if (frame.win.isFocused() && !state.contents.isDestroyed()) state.contents.focus();
  }
  pushTabs(frame);
  installMenu();
}

// Reserve the full pointer target above the session view. A hidden strip
// still takes no space, and the built-in themes keep their original height.
function sessionTop(frame) {
  const height = stripHeight(settings.theme, frame.tabs.length);
  return height && isTokyo(settings.theme) ? 40 : height;
}

function layout(frame) {
  if (frame.win.isDestroyed()) return;
  const [width, height] = frame.win.getContentSize();
  frame.stripHeight = sessionTop(frame);
  for (const tab of frame.tabs) {
    tab.view.setBounds({ x: 0, y: frame.stripHeight, width, height: Math.max(0, height - frame.stripHeight) });
    tab.view.setVisible(tab === frame.active);
  }
}

function sendStrip(frame, channel, payload) {
  if (!frame.stripReady || frame.win.isDestroyed() || frame.win.webContents.isDestroyed()) return;
  try { frame.win.webContents.send(channel, payload); } catch { /* reloading */ }
}

function pushTabs(frame) {
  sendStrip(frame, "coop:tabs", { tabs: stripRows(frame.tabs, frame.active), canAdd: frame.tabs.length < MAX_TABS });
}

/** A tab's working and asking marks follow its Pi's events. */
function trackTab(state, message) {
  let working = state.working;
  if (message.type === "agent_start") working = true;
  // Done when Pi settles (queued follow-ups run after agent_end), as the page's busy mark.
  else if (message.type === "agent_settled") working = false;
  const asking = Boolean(state.pi && state.pi.openDialogs().length);
  if (working === state.working && asking === state.asking) return;
  state.working = working;
  state.asking = asking;
  pushTabs(state.frame);
}

/** A new tab on this window's folder, from the same launch spec: a new session, or the saved one `sessionPath` names. */
function newTab(frame, sessionPath = "") {
  const from = frame.active || frame.tabs[0];
  if (!from) return { success: false, error: "this window has no coop" };
  if (frame.tabs.length >= MAX_TABS) return { success: false, error: `A window holds up to ${MAX_TABS} tabs. Close one, or open a new window.` };
  const extraArgs = sessionPath ? ["--session", sessionPath] : [];
  addTab(frame, { spec: freshSessionSpec(from.spec), rawSpec: JSON.stringify({ ...freshSessionSpec(from.spec), schema: 1 }), token: from.token, extraArgs, noticesShown: true, ownershipHeld: Boolean(sessionPath) });
  return { success: true };
}

// Tab keys work from the strip and from every tab's page, before the page sees them.
function onTabKey(frame, event, input) {
  const action = tabKey(input);
  if (!action) return;
  event.preventDefault();
  if (action.type === "new") { const result = newTab(frame); if (!result.success && frame.active) send(frame.active, "pi:notice", { level: "warning", message: result.error }); return; }
  if (action.type === "close") { if (frame.active) closeTab(frame.active); return; }
  if (action.type === "move") { if (frame.active) placeTab(frame.active, frame.tabs.indexOf(frame.active) + action.delta); return; }
  const target = tabFor(action, frame.tabs, frame.active);
  if (target && target !== frame.active) selectTab(target);
}

// --- IPC ---------------------------------------------------------------------

function stateFor(event) {
  const state = windows.get(event.sender.id);
  if (!state || !event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error("not a coop window");
  return state;
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    const state = stateFor(event);
    try {
      return await fn(state, ...args);
    } catch (error) {
      return { success: false, error: error && error.message ? error.message : String(error) };
    }
  });
}

function piResult(response) {
  return { success: Boolean(response.success), data: response.data, error: response.error };
}

async function currentSessionFile(state) {
  if (state.pi && !state.pi.exited) {
    try {
      const pi = state.pi;
      const before = state.sessionFile;
      const response = await pi.request({ type: "get_state" });
      adoptSessionFile(state, pi, before, response);
      adoptSessionId(state, pi, response);
    } catch { /* fall back to the last known file */ }
  }
  return state.sessionFile;
}

/** Take Pi's reported session file unless a transition or a newer report got there first. */
function adoptSessionFile(state, pi, before, response) {
  if (state.pi === pi && state.sessionFile === before && response && response.success && typeof response.data?.sessionFile === "string" && (!state.sessionPending || response.data.sessionFile === state.sessionFile)) {
    state.sessionFile = response.data.sessionFile;
    state.sessionPending = false;
  }
}

/** The tab's mark on the strip comes from the session's id, which Pi reports with its state. */
function adoptSessionId(state, pi, response) {
  const id = response && response.success && response.data ? response.data.sessionId : "";
  if (state.pi !== pi || typeof id !== "string" || !id || id === state.sessionId) return;
  state.sessionId = id;
  const isNew = !tabColours.has(id);
  state.mark = chooseMark(id, state.frame.tabs.filter((tab) => tab !== state && tab.mark).map((tab) => tab.mark.colour), tabColours);
  if (isNew) { try { saveTabColours(tabColoursFile, tabColours); } catch { /* the colour holds until coop closes */ } }
  pushTabs(state.frame);
}

function isDialog(channel, payload) {
  return channel === "pi:event" && payload && payload.type === "extension_ui_request" && ["select", "confirm", "input", "editor"].includes(payload.method);
}

handle("coop:ready", (state) => {
  state.ready = true;
  const queued = state.queue;
  state.queue = [];
  // Dialogs come from Pi's open list instead, so a reloaded window shows the
  // questions Pi is still waiting on and none it already has an answer for.
  for (const [channel, payload] of queued) if (!isDialog(channel, payload)) send(state, channel, payload);
  if (state.pi && !state.pi.exited) for (const request of state.pi.openDialogs()) send(state, "pi:event", request);
  const info = windowInfo(state);
  state.noticesShown = true;
  return info;
});

handle("coop:info", (state) => windowInfo(state));

handle("coop:command", async (state, input) => {
  const command = buildCommand(input);
  if (!state.pi || state.pi.exited) return { success: false, error: "coop is not running in this window; restart it" };
  if (command.type === "prompt" && state.pickedPaths) state.pickedPaths.clear();
  const timeoutMs = WAITS_ON_WORK.has(command.type) ? 0 : undefined;
  if (SESSION_CHANGES.has(command.type)) return piResult(await sessionCommand(state, command));
  // Not queued: a status read must never wait behind another tab's session change.
  const pi = state.pi;
  const before = state.sessionFile;
  const response = await pi.request(command, { timeoutMs });
  if (command.type === "get_state") { adoptSessionFile(state, pi, before, response); adoptSessionId(state, pi, response); }
  return piResult(response);
});

handle("coop:answer", (state, id, answer) => {
  if (!state.pi || typeof id !== "string") return { success: false, error: "no such question" };
  // The phone companion's arbiter (MC2): the first answer from either screen wins.
  const result = state.hub.answerFromDesktop(id, answer);
  trackTab(state, {});
  return { success: result.ok, error: result.error };
});

handle("coop:sessions", (state) => ({ success: true, data: markOpenElsewhere(listSessions({ ...process.env, ...state.spec.env }, state.spec.cwd), sessionArbiter.states, state) }));

/**
 * The other window that has `path` open, asking each live Pi for its current
 * session first (a session started there since the last check counts too).
 */
async function sessionOwner(state, path) {
  await Promise.all([...sessionArbiter.states].filter((other) => other !== state).map((other) => currentSessionFile(other)));
  return ownerOf(sessionArbiter.states, state, path);
}

/** Bring a tab and its window to the front. */
function raise(state) {
  if (state.win.isDestroyed()) return;
  if (state.win.isMinimized()) state.win.restore();
  state.win.show();
  state.win.focus();
  if (state.frame.active !== state) selectTab(state);
}

// Several sessions at once: another window on this folder with its own coop,
// from the same launch spec (the same arguments, environment and Warehouse
// token this window started with, as a restart reuses them). Its Pi starts a
// new session; approvals, guardrails and questions are its own.
handle("coop:new-window", (state) => {
  openWindow(JSON.stringify({ ...freshSessionSpec(state.spec), schema: 1 }), state.token);
  return { success: true };
});

handle("coop:new-tab", (state, path) => sessionArbiter.run(async () => {
  if (path === undefined || path === null || path === "") return newTab(state.frame);
  if (!isSessionPath({ ...process.env, ...state.spec.env }, path)) return { success: false, error: "that is not one of coop's saved sessions" };
  const owner = await sessionOwner(null, path);
  if (owner) { raise(owner); return { success: false, openElsewhere: true, error: "That session is open in another tab, so that tab is now in front." }; }
  if (!windows.has(state.contents.id)) return { success: false, error: "the tab closed" };
  return newTab(state.frame, path);
}));
handle("coop:close-tab", (state) => { closeTab(state); return { success: true }; });
// The page names its tab: the session's name or first prompt.
handle("coop:tab-label", (state, label) => {
  const text = typeof label === "string" ? label.slice(0, 200) : "";
  if (text !== state.label) { state.label = text; pushTabs(state.frame); }
  return { success: true };
});

// --- The tab strip: the window's own page ------------------------------------

function stripFor(event) {
  for (const frame of frames.values()) {
    if (!frame.win.isDestroyed() && frame.win.webContents.id === event.sender.id && event.senderFrame && isAppUrl(event.senderFrame.url)) return frame;
  }
  throw new Error("not a tab strip");
}

function stripHandle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    const frame = stripFor(event);
    try {
      return await fn(frame, ...args);
    } catch (error) {
      return { success: false, error: error && error.message ? error.message : String(error) };
    }
  });
}

const tabById = (frame, id) => frame.tabs.find((tab) => tab.tabId === id);

stripHandle("coop:strip-ready", (frame) => {
  frame.stripReady = true;
  return { theme: settings.theme, systemDark: nativeTheme.shouldUseDarkColors, tabs: stripRows(frame.tabs, frame.active), canAdd: frame.tabs.length < MAX_TABS };
});
stripHandle("coop:strip-select", (frame, id) => { const tab = tabById(frame, id); if (tab) selectTab(tab); return { success: Boolean(tab) }; });
stripHandle("coop:strip-close", (frame, id) => { const tab = tabById(frame, id); if (tab) closeTab(tab); return { success: Boolean(tab) }; });
stripHandle("coop:strip-new", (frame) => newTab(frame));
stripHandle("coop:strip-move", (frame, id, index) => { const tab = tabById(frame, id); if (tab) placeTab(tab, index); return { success: Boolean(tab) }; });

// @ mentions: the folder's file list, read once and kept for 20 seconds.
async function folderFiles(state, query) {
  if (!state.files || Date.now() - state.files.at > 20_000) state.files = { at: Date.now(), paths: await listFiles(state.spec.cwd) };
  return rankFiles(state.files.paths, String(query || "").slice(0, 200));
}

handle("coop:files", async (state, query) => ({ success: true, data: await folderFiles(state, query) }));

// A session change claims its target inside the app-wide arbiter, then waits
// on Pi outside it: Pi can stop on an extension's question for as long as the
// person takes, and other tabs must not wait behind that. The claim keeps the
// target owned meanwhile; one tab's own changes still run one at a time.
function sessionCommand(state, command, validate = () => {}, renewOptions = {}) {
  return inTabOrder(state, async () => {
    const claimed = await sessionArbiter.run(async () => {
      if (!windows.has(state.contents.id) || !state.pi || state.pi.exited) return { success: false, error: "coop is not running in this tab" };
      if (command.type === "switch_session") {
        if (!isSessionPath({ ...process.env, ...state.spec.env }, command.sessionPath)) return { success: false, error: "that is not one of coop's saved sessions" };
        const owner = await sessionOwner(state, command.sessionPath);
        if (owner) { raise(owner); return { success: false, openElsewhere: true, error: "That session is open in another tab, so that tab is now in front." }; }
      }
      if (!windows.has(state.contents.id) || state.pi.exited) return { success: false, error: "the tab closed" };
      validate();
      if (command.type === "switch_session") state.claimFile = command.sessionPath;
      return null;
    });
    if (claimed) return claimed;
    try {
      const response = await state.pi.request(command, { timeoutMs: 0 });
      if (response.success && !response.data?.cancelled) {
        if (command.type === "switch_session") { state.sessionFile = command.sessionPath; state.sessionPending = true; }
        else await currentSessionFile(state);
        state.hub.renew(renewOptions);
        return { ...response, incarnation: state.hub.incarnation };
      }
      return response;
    } finally {
      state.claimFile = "";
    }
  });
}

/** One tab's session changes in the order they were asked for. */
function inTabOrder(state, action) {
  const pending = (state.transitions || Promise.resolve()).then(action);
  state.transitions = pending.catch(() => {});
  return pending;
}

handle("coop:switch-session", async (state, path) => {
  const response = await sessionCommand(state, { type: "switch_session", sessionPath: path });
  return { ...piResult(response), ...(response.openElsewhere ? { openElsewhere: true } : {}) };
});

handle("coop:export", async (state) => {
  if (!state.pi || state.pi.exited) return { success: false, error: "coop is not running in this window; restart it" };
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const result = await dialog.showSaveDialog(state.win, {
    title: "Export this session",
    defaultPath: join(state.spec.cwd, `coop-session-${stamp}.html`),
    filters: [{ name: "Web page", extensions: ["html"] }],
  });
  if (result.canceled || !result.filePath) return { success: false, cancelled: true };
  return piResult(await state.pi.request({ type: "export_html", outputPath: result.filePath }));
});

handle("coop:open-terminal", async (state) => {
  if (process.platform !== "win32" || !state.spec.coop) return { success: false, error: "Open in terminal works on Windows" };
  const sessionFile = await currentSessionFile(state);
  const proc = consoleProcess({ mode: "terminal", coop: state.spec.coop, cwd: state.spec.cwd, session: sessionFile && existsSync(sessionFile) ? sessionFile : "", env: process.env });
  spawn(proc.command, proc.args, proc.options).unref();
  return { success: true };
});

/** Another folder in a new window: the same `coop desktop` the icon runs. */
function openFolderWindow(state, folder) {
  if (process.platform === "win32") {
    const proc = consoleProcess({ mode: "window", coop: state.spec.coop, cwd: folder, env: process.env, app: PACKAGED ? process.execPath : "" });
    spawn(proc.command, proc.args, proc.options).unref();
  } else {
    // Development on macOS or Linux: run the same command without a console.
    spawn("pwsh", ["-NoLogo", "-NoProfile", "-File", state.spec.coop, "desktop"], { cwd: folder, env: process.env, detached: true, stdio: "ignore" }).unref();
  }
  return { success: true };
}

handle("coop:open-folder", async (state) => {
  if (!state.spec.coop) return { success: false, error: "this window was not started by coop desktop" };
  const result = await dialog.showOpenDialog(state.win, { title: "Open a folder in a new coop window", defaultPath: state.spec.cwd, properties: ["openDirectory"] });
  if (result.canceled || !result.filePaths.length) return { success: false, cancelled: true };
  return openFolderWindow(state, result.filePaths[0]);
});

// File > Switch client (F1): the same question the icon asks on a fresh profile,
// then a new window on the folder chosen (the record is updated for every launch).
handle("coop:switch-project", async (state) => {
  if (!state.spec.coop) return { success: false, error: "this window was not started by coop desktop" };
  const folder = await pickProject(state.win);
  if (!folder) return { success: false, cancelled: true };
  return openFolderWindow(state, folder);
});

// --- The client folder question (F1) -----------------------------------------
// One small window asking "Where is this client's code?" with one button that
// opens the OS folder dialog; the choice is recorded in ~/.coop/client.json
// (one question, once per Windows user). It resolves the folder chosen or ""
// (Cancel, Escape, or the window closed). Its page is served like the main
// one; its IPC answers only that page.
const picker = { win: null, resolve: null, awaitingSpec: false };

function pickerState(event) {
  if (!picker.win || picker.win.isDestroyed() || event.sender.id !== picker.win.webContents.id || !event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error("not the client folder question");
  return picker;
}

function finishPicker(folder) {
  const done = picker.resolve;
  picker.resolve = null;
  if (picker.win && !picker.win.isDestroyed()) picker.win.close();
  picker.win = null;
  if (done) done(folder || "");
}

function pickProject(parent) {
  if (picker.win && !picker.win.isDestroyed()) { picker.win.focus(); return new Promise((resolve) => { const previous = picker.resolve; picker.resolve = (folder) => { if (previous) previous(folder); resolve(folder); }; }); }
  return new Promise((resolve) => {
    picker.resolve = resolve;
    picker.win = new BrowserWindow({
      width: 560,
      height: 360,
      minWidth: 420,
      minHeight: 300,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      title: "coop - client folder",
      show: false,
      backgroundColor: windowBackground(),
      autoHideMenuBar: true,
      icon: existsSync(join(HERE, "..", "themes", "coop.ico")) ? join(HERE, "..", "themes", "coop.ico") : undefined,
      webPreferences: { preload: join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: process.env.COOP_DESKTOP_DEVTOOLS === "1" },
    });
    setTaskbarIdentity(picker.win);
    picker.win.once("ready-to-show", () => picker.win.show());
    picker.win.on("closed", () => { picker.win = null; const done = picker.resolve; picker.resolve = null; if (done) done(""); });
    picker.win.loadURL(`${APP_ORIGIN}/picker.html`);
  });
}

function pickerHandle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try { return { success: true, data: await fn(pickerState(event), ...args) }; } catch (error) { return { success: false, error: error && error.message ? error.message : String(error) }; }
  });
}

// The client named today (the record, else the project file the last folder reads), for the question's title.
pickerHandle("coop:picker-info", () => {
  const record = clientRecord();
  const client = record.client || (record.exists ? "" : (settings.lastFolder && existsSync(settings.lastFolder) ? describeProject(settings.lastFolder, {}, PROJECT_FIELDS).client : ""));
  return { client, root: record.root && existsSync(record.root) ? record.root : "" };
});
pickerHandle("coop:picker-theme", () => ({ theme: settings.theme, systemDark: nativeTheme.shouldUseDarkColors }));
// The one question's answer: the OS folder dialog, then the record (the client
// from the project file the folder finds: above, beside or inside it; "" when
// none, and the launch's set-up notices offer /setup-project), then the window.
pickerHandle("coop:picker-choose", async (state) => {
  const result = await dialog.showOpenDialog(state.win, { title: "Where is this client's code?", defaultPath: settings.lastFolder && existsSync(settings.lastFolder) ? settings.lastFolder : app.getPath("home"), properties: ["openDirectory"], buttonLabel: "Choose" });
  if (result.canceled || !result.filePaths.length) return "";
  const folder = result.filePaths[0];
  if (!isAbsolute(folder) || /[\0\r\n]/.test(folder) || !existsSync(folder)) throw new Error("that folder does not exist any more");
  const contract = searchProjectContract(folder) || "";
  saveClientRecord({ client: contract ? contractClientName(contract) : "", root: folder, project_file: contract });
  finishPicker(folder);
  return folder;
});
pickerHandle("coop:picker-cancel", () => { finishPicker(""); return true; });

// --- The first launch's progress (Aaron 2026-10-29) ---------------------------
// While the setup console installs coop's tools for this account (minutes on a
// first launch or a new version), a small window names the step and the item
// it is on, how long each has run, and the console's last lines
// (lib/setup-status.mjs). It appears only once the setup writes its status file
// (a launch with nothing to set up never does) and closes when the coop window
// opens; closing it early only hides it, and the setup goes on.
const setup = { win: null, file: "", log: "", logOffset: 0, startedAt: 0, timer: null, dismissed: false };
const SETUP_LOG_BYTES = 65536;

function setupWindowState(event) {
  if (!setup.win || setup.win.isDestroyed() || event.sender.id !== setup.win.webContents.id || !event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error("not the setup progress window");
  return setup;
}

/** This console's lines of the launch log (from where it started, at most the last 64 KB). */
function setupLogText() {
  let fd;
  try {
    const size = statSync(setup.log).size;
    const from = Math.max(size < setup.logOffset ? 0 : setup.logOffset, size - SETUP_LOG_BYTES);
    const buffer = Buffer.alloc(size - from);
    fd = openSync(setup.log, "r");
    readSync(fd, buffer, 0, buffer.length, from);
    return buffer.toString("utf8");
  } catch { return ""; } finally { if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ } }
}

function readSetup() {
  let status = null;
  try { status = parseSetupStatus(readFileSync(setup.file, "utf8")); } catch { status = null; }
  return { status, view: setupView(status, { startedAt: setup.startedAt, now: Date.now(), lines: consoleTail(setupLogText(), 6) }) };
}

function openSetupWindow() {
  setup.win = new BrowserWindow({
    width: 620,
    height: 400,
    minWidth: 460,
    minHeight: 320,
    title: "coop - setting up",
    show: false,
    backgroundColor: windowBackground(),
    autoHideMenuBar: true,
    icon: existsSync(join(HERE, "..", "themes", "coop.ico")) ? join(HERE, "..", "themes", "coop.ico") : undefined,
    webPreferences: { preload: join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: process.env.COOP_DESKTOP_DEVTOOLS === "1" },
  });
  setTaskbarIdentity(setup.win);
  setup.win.once("ready-to-show", () => { if (setup.win && !setup.win.isDestroyed()) setup.win.show(); });
  setup.win.on("closed", () => { setup.win = null; setup.dismissed = true; });
  setup.win.loadURL(`${APP_ORIGIN}/setup.html`);
}

function setupTick() {
  if (frames.size) { stopSetupProgress(); return; }
  const { status, view } = readSetup();
  if (!status) return;
  if (!setup.win && !setup.dismissed) openSetupWindow();
  if (setup.win && !setup.win.isDestroyed()) { try { setup.win.webContents.send("coop:setup-status", view); } catch { /* loading */ } }
}

function startSetupProgress(file, log) {
  stopSetupProgress();
  try { rmSync(file, { force: true }); } catch { /* the console overwrites it */ }
  let offset = 0;
  try { offset = statSync(log).size; } catch { offset = 0; }
  Object.assign(setup, { file, log, logOffset: offset, startedAt: Date.now(), dismissed: false });
  setup.timer = setInterval(setupTick, 500);
}

function stopSetupProgress() {
  if (setup.timer) clearInterval(setup.timer);
  setup.timer = null;
  const win = setup.win;
  setup.win = null;
  if (win && !win.isDestroyed()) win.close();
}

function setupHandle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try { return { success: true, data: await fn(setupWindowState(event), ...args) }; } catch (error) { return { success: false, error: error && error.message ? error.message : String(error) }; }
  });
}

setupHandle("coop:setup-state", () => ({ theme: settings.theme, systemDark: nativeTheme.shouldUseDarkColors, view: readSetup().view }));

// One restart at a time per window (#286): a second request during the
// shutdown gets the same restart, and a window closed meanwhile starts nothing.
handle("coop:restart", (state) => restartOnce(state, () => sessionArbiter.run(async () => {
  const sessionFile = await currentSessionFile(state);
  state.sessionPending = Boolean(sessionFile);
  if (state.pi) await state.pi.stop();
  if (state.contents.isDestroyed()) { state.sessionPending = false; sessionArbiter.remove(state); return { success: false, error: "the tab closed during the restart" }; }
  startPi(state, sessionFile && existsSync(sessionFile) ? ["--session", sessionFile] : [], true);
  return { success: true };
})));

handle("coop:theme", (state, theme) => {
  if (!THEMES.includes(theme)) return { success: false, error: "unknown theme" };
  settings = saveSettings(settingsFile, { ...settings, theme });
  applyNativeTheme(theme);
  broadcast("coop:theme", { theme, systemDark: nativeTheme.shouldUseDarkColors });
  installMenu();
  return { success: true };
});

// Window preferences: notifications in the background, the menu bar.
handle("coop:pref", (state, key, value) => {
  if (key === "notify") settings = saveSettings(settingsFile, { ...settings, notify: value !== false });
  else if (key === "menuBar") setMenuBar(value !== false);
  else if (key === "daxEditor") settings = saveSettings(settingsFile, { ...settings, daxEditor: value });
  else return { success: false, error: "unknown preference" };
  return { success: true, data: { notify: settings.notify, menuBar: settings.menuBar, daxEditor: settings.daxEditor } };
});

handle("coop:features", (state) => ({ success: true, data: featureView(state) }));

// One switch, then every tab hears the new list: Diff review comments applies at
// once in each tab's Changes pane; the others say when they take effect.
handle("coop:feature-set", (state, key, on) => {
  const feature = featureFor(typeof key === "string" ? key : "");
  if (!feature || typeof on !== "boolean") return { success: false, error: "unknown feature" };
  // This runs on the main process's thread, which a lock wait blocks: wait a
  // short while (another writer holds the lock for milliseconds), then say busy.
  setFeature(feature.key, on, { file: featureFile(state), waitMs: FEATURE_LOCK_WAIT_MS });
  const view = featureView(state);
  broadcast("coop:features", view);
  return { success: true, data: { ...view, text: changedText(feature, on) } };
});

handle("coop:copy", (state, text) => {
  if (typeof text !== "string" || text.length > MAX_COPY) return { success: false, error: "nothing to copy" };
  clipboard.writeText(text);
  return { success: true };
});

handle("coop:open-external", async (state, url) => {
  let parsed;
  try { parsed = new URL(url); } catch { return { success: false, error: "not a web address" }; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { success: false, error: "only web addresses open from coop" };
  const choice = await dialog.showMessageBox(state.win, {
    type: "question",
    buttons: ["Open", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: "Open this address in your browser?",
    detail: parsed.href.slice(0, 2000),
  });
  if (choice.response !== 0) return { success: false, cancelled: true };
  await shell.openExternal(parsed.href);
  return { success: true };
});

handle("coop:zoom", (state, step) => {
  const contents = state.contents;
  const level = step === 0 ? 0 : Math.max(-3, Math.min(4, contents.getZoomLevel() + (step > 0 ? 0.5 : -0.5)));
  contents.setZoomLevel(level);
  return { success: true, level };
});

// --- Panes (D1b2): read-only views, and two forms that write only through
// the /setup-project writer and coop-data-doc's own wizard -------------------

// coop's environment for the tools the panes run: the window's own without
// Electron's variables, plus the spec's (piEnv), never the Warehouse token.
function toolEnv(state) {
  return piEnv(state.spec, process.env);
}

// The repository the panel shows: the open folder's own or one directly inside
// it. `want` is a repository id from the last list (null keeps this tab's
// choice); the choice stays with the tab, and paths stay in main.
handle("coop:changes", async (state, want) => {
  const repos = changeRepos(state.spec.cwd);
  let repo = repos.find((r) => r.id === (typeof want === "string" ? want : state.changeRepo));
  let picked = null;
  if (!repo) ({ repo, result: picked } = await pickDefaultChangeRepo(repos));
  state.changeRepo = repo ? repo.id : null;
  state.changeDir = repo ? repo.dir : state.spec.cwd;
  const result = repo ? (picked || await listChanges(repo.dir)) : { repo: false, files: [], truncated: false };
  state.changes = result.files;
  // F2: the drafts coop wrote for this repository in this client's drafts folder.
  state.draftsDir = draftsDirFor(repo ? repo.dir : state.spec.cwd, toolEnv(state));
  state.drafts = listDrafts(state.draftsDir);
  return { success: true, data: { ...result, drafts: state.drafts, draftsDir: state.draftsDir, repos: repos.map(({ id, label, rel }) => ({ id, label, rel })), current: repo ? repo.id : null } };
});

handle("coop:change-diff", async (state, path) => {
  // A draft ("draft:<path>") is read from the drafts folder as a new file.
  if (typeof path === "string" && path.startsWith("draft:")) {
    const draft = (state.drafts || []).find((file) => file.path === path.slice(6));
    if (!draft) return { success: false, error: "that draft is not in the list; refresh it" };
    return { success: true, data: await fileDiff(state.draftsDir, { status: "new", path: draft.path }) };
  }
  const entry = state.changes.find((file) => file.path === path);
  if (!entry) return { success: false, error: "that file is not in the list of changes; refresh it" };
  return { success: true, data: await fileDiff(state.changeDir || state.spec.cwd, entry) };
});

// Change history (FEATURES-DESIGN CW2): the History view of the Changes pane,
// read-only (desktop/lib/history-view.mjs). Restore only fills the prompt with
// /history restore <id> for the person to send; the guardrails then ask.
const historyArgs = (state) => ({ on: historyOnIn(featureView(state)), env: toolEnv(state) });
handle("coop:history", async (state) => historyRows(state.changeDir || state.spec.cwd, historyArgs(state)));
handle("coop:history-diff", async (state, id) => historyDiff(state.changeDir || state.spec.cwd, id, historyArgs(state)));

// "Open in editor": the person edits a changed file in their own program (SSMS
// for SQL, Tabular Editor or Power BI Desktop for a model, else Windows' app
// for the file). The path is one from this tab's list, never the renderer's
// own; coop writes nothing here, and the panel shows the edit from git.
handle("coop:open-in-editor", async (state, path) => {
  let file = "";
  let root = state.changeDir || state.spec.cwd;
  if (typeof path === "string" && path.startsWith("draft:")) {
    const draft = (state.drafts || []).find((entry) => entry.path === path.slice(6));
    if (draft) { root = state.draftsDir; file = join(root, draft.path); }
  } else {
    const entry = (state.changes || []).find((change) => change.path === path);
    if (entry && entry.status !== "deleted") file = join(root, entry.path);
  }
  if (!file || !existsSync(file)) return { success: false, error: "that file is not in the list of changes (or is deleted); refresh it" };
  const plan = editorPlan(file, { daxEditor: settings.daxEditor, root });
  if (plan.warn) {
    const choice = await dialog.showMessageBox(state.win, { type: "warning", buttons: ["Open", "Cancel"], defaultId: 0, cancelId: 1, message: `Open in ${plan.editor}?`, detail: plan.warn });
    if (choice.response !== 0) return { success: false, cancelled: true };
  }
  if (plan.exe) {
    try {
      const child = spawn(plan.exe, plan.args, { cwd: dirname(plan.target), detached: true, stdio: "ignore", windowsHide: false });
      child.on("error", () => {});
      child.unref();
    } catch (error) {
      return { success: false, error: `could not start ${plan.editor}: ${error && error.message ? error.message : error}` };
    }
  } else {
    const error = await shell.openPath(plan.target);
    if (error) return { success: false, error };
  }
  return { success: true, data: { editor: plan.editor, fallback: plan.fallback || "" } };
});

// F2: the three places coop keeps its files for this folder (the Project pane
// shows them): this machine, this client, the repository, plus the standards,
// backups and drafts folders, from lib/paths.mjs alone.
handle("coop:folders", (state) => ({ success: true, data: folderPlaces(state.spec.cwd, toolEnv(state)) }));

handle("coop:standards", async (state) => {
  const result = await readStandards({ node: state.spec.node, repoRoot: repoRootFor(state.spec), cwd: state.spec.cwd, env: toolEnv(state) });
  state.snapshots = result.snapshots;
  state.snapshotKeep = result.keep;
  state.knowledgeRoots = result.roots;
  return { success: true, data: { source: result.source, domains: result.domains, knowledge: result.knowledge } };
});

// One note of a team knowledge clone (incremental-bi, coop-team-knowledge), by
// the path the listing gave; the clone's location stays in main.
handle("coop:knowledge-note", async (state, source, path) => {
  const root = state.knowledgeRoots && state.knowledgeRoots.get(source);
  if (!root) return { success: false, error: "that knowledge repository is not cloned here; run coop sync" };
  try { return { success: true, data: await readNote(root, path) }; }
  catch (error) { return { success: false, error: error.message }; }
});

handle("coop:standards-text", async (state, domain) => {
  const path = state.snapshots.get(domain);
  if (!path) return { success: false, error: "no standards are resolved for that domain" };
  return { success: true, data: await readSnapshot(path, { titles: (state.snapshotKeep && state.snapshotKeep.get(domain)) || null }) };
});

handle("coop:project-load", (state) => ({ success: true, data: loadProject(state.spec.cwd, { env: toolEnv(state) }) }));

handle("coop:project-preview", (state, input) => ({ success: true, data: previewProject(state.spec.cwd, input, { env: toolEnv(state) }) }));

handle("coop:project-save", (state, input, token) => {
  if (typeof token !== "string") return { success: false, error: "review the changes first" };
  return { success: true, data: saveProject(state.spec.cwd, input, token, { env: toolEnv(state) }) };
});

// The shared project file (C1): how the local file compares with the team's,
// "Get the team's project file", and "Share with the team" (the one Git write
// coop performs on its own, after the button: .coop/project.yml alone).
handle("coop:project-team", (state) => ({ success: true, data: teamStatus(state.spec.cwd, { env: toolEnv(state) }) }));
handle("coop:project-get", (state) => ({ success: true, data: getTeamProject(state.spec.cwd, { env: toolEnv(state) }) }));
handle("coop:project-share", (state, force) => ({ success: true, data: shareProject(state.spec.cwd, { env: toolEnv(state), force: force === true }) }));

// A folder for a path field, relative to what that field is relative to.
handle("coop:pick-folder", async (state, purpose, current) => {
  const def = typeof current === "string" ? current.slice(0, 2000) : "";
  let base;
  if (purpose === "project") base = loadProject(state.spec.cwd, { env: toolEnv(state) }).root;
  else if (purpose === "docs" && state.docs && state.docs.base) base = state.docs.base;
  else return { success: false, error: "nothing is asking for a folder" };
  const start = isAbsolute(def) ? def : join(base, def || ".");
  const result = await dialog.showOpenDialog(state.win, { title: "Choose a folder", defaultPath: existsSync(start) ? start : base, properties: ["openDirectory"] });
  if (result.canceled || !result.filePaths.length) return { success: false, cancelled: true };
  return { success: true, data: pickedPathAnswer(base, result.filePaths[0], def) };
});

handle("coop:docs-start", (state) => {
  if (state.docs && !state.docs.finished) return { success: false, error: "the docs setup is already running" };
  const run = new DocsSetupRun({ cwd: state.spec.cwd, env: toolEnv(state), send: (event) => send(state, "coop:docs", event) });
  state.docs = run;
  run.start().catch((error) => send(state, "coop:docs", { type: "done", ok: false, message: error.message }));
  return { success: true };
});

// A reloaded window asks for the question the wizard is waiting on.
handle("coop:docs-state", (state) => {
  const run = state.docs;
  return { success: true, data: { running: Boolean(run && !run.finished), prompt: run && run.pending ? run.pending.prompt : null, building: Boolean(state.build) } };
});

handle("coop:docs-answer", (state, id, value) => {
  if (!state.docs || state.docs.finished) return { success: false, error: "the docs setup is not running" };
  try {
    state.docs.answer(String(id), value);
    return { success: true };
  } catch (error) {
    if (error instanceof AnswerError) return { success: false, error: error.message };
    throw error;
  }
});

handle("coop:docs-cancel", (state) => {
  if (state.docs && !state.docs.finished) state.docs.cancel();
  if (state.build) { try { state.build.kill(); } catch { /* already gone */ } }
  return { success: true };
});

function docsView(state) {
  const where = docsLocation(state.spec.cwd, toolEnv(state));
  return { config: where.config, exists: where.exists, outputDir: where.outputDir, built: where.built, portal: Boolean(where.portal), live: where.live, devTarget: where.devTarget, snapshotAt: where.snapshotAt };
}

handle("coop:docs-location", (state) => ({ success: true, data: docsView(state) }));

handle("coop:docs-build", async (state) => {
  if (state.build) return { success: false, error: "a build is already running" };
  const where = docsLocation(state.spec.cwd, toolEnv(state));
  if (!where.exists) return { success: false, error: "set up the docs first" };
  try {
    const result = await runDocsBuild({
      cwd: state.spec.cwd,
      env: toolEnv(state),
      onChild: (child) => { state.build = child; },
      onLine: (line) => send(state, "coop:docs", { type: "build-line", line }),
    });
    return { success: true, data: { ...result, location: docsView(state) } };
  } finally {
    state.build = null;
  }
});

handle("coop:docs-page", (state, page) => {
  const where = docsLocation(state.spec.cwd, toolEnv(state));
  if (!where.built) return { success: false, error: "the docs are not built yet" };
  return { success: true, data: readDocsPage(where.outputDir, page) };
});

handle("coop:docs-pages", (state) => {
  const where = docsLocation(state.spec.cwd, toolEnv(state));
  if (!where.built) return { success: false, error: "the docs are not built yet" };
  return { success: true, data: listDocsPages(where.outputDir) };
});

// Attachments (D1b2): the picker, one file at a time (validated and read in
// lib/attachments.mjs), and the stored text of a chip removed before sending.
handle("coop:pick-files", async (state) => {
  const result = await dialog.showOpenDialog(state.win, {
    title: "Attach files",
    defaultPath: state.spec.cwd,
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Files coop reads", extensions: ["png", "jpg", "jpeg", "gif", "webp", "pdf", "docx", "xlsx", "pptx", "md", "txt", "csv", "tsv", "json", "yml", "yaml", "sql", "dax", "tmdl", "pq", "kql", "py", "ps1", "xml", "html", "log"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (result.canceled) return { success: true, data: [] };
  const picked = result.filePaths.slice(0, ATTACH_LIMITS.perMessage);
  // The renderer may attach only what this picker returned (cleared when the
  // prompt is sent); dropped and pasted files come by their File object through
  // the preload (coop:attach-dropped), never as a free path.
  if (!state.pickedPaths) state.pickedPaths = new Set();
  for (const path of picked) state.pickedPaths.add(path);
  return { success: true, data: picked };
});

const attachOptions = (state) => ({ cwd: state.spec.cwd, store: attachmentStore, node: state.spec.node, pdfjsDir, script: UNPACKED.pdfScript || undefined, env: { ...process.env, ...state.spec.env } });

handle("coop:attach-file", async (state, path) => {
  const file = String(path || "");
  if (!state.pickedPaths || !state.pickedPaths.has(file)) return { success: false, error: "that file was not chosen with Attach files" };
  return { success: true, data: await attach(file, attachOptions(state)) };
});

// A dropped or pasted file: the preload resolved its path from the File object
// itself (webUtils.getPathForFile), so the renderer never names a path.
handle("coop:attach-dropped", async (state, path) => ({ success: true, data: await attach(String(path || ""), attachOptions(state)) }));

handle("coop:attachment-forget", (state, id) => ({ success: forget(attachmentStore, String(id || "")) }));

handle("coop:vibe", (state, set) => {
  if (typeof set === "string" && set) {
    if (set === "all") state.vibeSet = "all"; // every set but coop-internal (lib/vibes.mjs)
    else if (vibeSets(vibesDir(REPO)).includes(set)) state.vibeSet = set;
    else return { success: false, error: `no vibe set named ${set}` };
  }
  return { success: true, data: vibeFor(state) };
});

handle("coop:docs-portal", async (state) => {
  const where = docsLocation(state.spec.cwd, toolEnv(state));
  if (!where.portal) return { success: false, error: "the docs portal is not built yet" };
  const error = await shell.openPath(where.portal);
  return error ? { success: false, error } : { success: true };
});


// --- Phone companion (master plan MC2, desktop/COMPANION.md) ---------------------
// One loopback server per Windows user, started when phone access is on;
// Tailscale's `serve` carries the tailnet name to it. Pair once: the phone is
// paired with coop, not a session. One app-wide switch (Session > Phone >
// Allow phone access, kept in the settings) gives every tab on a client
// phone access, through new sessions and restarts, and the phone picks among
// the open tabs on its own client.

const companion = { store: null, server: null, origin: "", starting: null };
const windowsUser = (() => { try { return `${hostname()}\\${userInfo().username}`; } catch { return ""; } })();

function companionStore() {
  if (!companion.store) companion.store = new DeviceStore(join(profileDir(process.env), "companion", "devices.json"));
  return companion.store;
}

function companionAudit(entry) {
  try {
    const dir = join(profileDir(process.env), "logs");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "companion.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, "utf8");
  } catch { /* the audit never stops the window */ }
}

/** The open sessions the phone may pick from: the focused window's tabs first, its front tab first. */
function phoneTabs() {
  const front = focusedFrame();
  const ordered = front ? [front, ...[...frames.values()].filter((frame) => frame !== front)] : [...frames.values()];
  const rows = [];
  for (const frame of ordered) {
    const tabs = frame.active ? [frame.active, ...frame.tabs.filter((tab) => tab !== frame.active)] : frame.tabs;
    for (const state of tabs) {
      if (!windows.has(state.contents.id)) continue;
      rows.push({ id: state.tabId, hub: state.hub, label: tabLabel(state.label), folder: basename(state.spec.cwd || ""), working: state.working, asking: state.asking });
    }
  }
  return rows;
}

// A companion that could not start says so once in the tab that tried.
let companionWarned = false;
function ensureCompanion(state) {
  startCompanion().catch((error) => {
    companionAudit({ kind: "start-failed", reason: String(error.message || error).slice(0, 200) });
    if (companionWarned) return;
    companionWarned = true;
    send(state, "pi:notice", { level: "warning", message: `Phone access is on, but the phone companion could not start: ${/EADDRINUSE/.test(error.message) ? `port ${DEFAULT_PORT} on this computer is taken by another program.` : error.message}` });
  });
}

function newHub(state) {
  const env = () => ({ ...process.env, ...state.spec.env });
  const hub = new CompanionHub({
    windowsUser,
    client: state.project.client,
    // Each new session in this tab follows the app-wide phone switch (pair once).
    appAccess: () => settings.phoneAccess,
    // Session actions from the phone (MC9): the same lists and checks as the window's own.
    host: {
      sessionCommand: (command, validate) => sessionCommand(state, command, validate, { keepAccess: true }),
      // A session another window holds stays off the phone's list (one window per session).
      list: () => listSessions(env(), state.spec.cwd).filter((s) => isSessionPath(env(), s.path) && !ownerOf(sessionArbiter.states, state, s.path)),
      exportPath: async () => {
        const file = await currentSessionFile(state);
        if (!file || !existsSync(file)) return "";
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
        return join(dirname(file), `coop-session-${stamp}.html`);
      },
      changed: (action) => send(state, "coop:refresh", { by: "phone", action }),
      // Photos and files from the phone (MC10): saved, then attached as the window attaches a file.
      attach: async (name, bytes) => {
        if (bytes.length > ATTACH_LIMITS.document) throw new AttachError(`${name} is over ${Math.round(ATTACH_LIMITS.document / 1024 / 1024)} MB; files up to that size can be attached.`);
        try {
          return await attach(saveUpload(phoneUploadStore, name, bytes), attachOptions(state));
        } catch (error) {
          throw error instanceof AttachError ? error : new Error(`${name} could not be saved on the computer.`);
        }
      },
      files: (query) => folderFiles(state, query),
      // /reload from the phone (MC9): the window restarts coop as its own /reload does.
      reload: () => send(state, "coop:refresh", { by: "phone", action: "reload" }),
    },
  });
  // The phone answered (or Pi's clock ran out): the desktop card closes.
  hub.on("resolved", ({ piId, by }) => { if (by !== "desktop") send(state, "coop:dialog-closed", { id: piId }); trackTab(state, {}); });
  // coop asked a question or finished a turn: a closed phone page gets a notice (MC11).
  hub.on("attention", () => { if (companion.server) companion.server.nudge(hub).catch(() => {}); });
  hub.on("access", ({ on, reason }) => {
    companionAudit({ kind: on ? "access-on" : "access-off", client: hub.client, reason });
    if (!on && reason === "pi-exited") send(state, "pi:notice", { level: "info", message: "Phone access is off for this tab until coop runs again." });
    installMenu();
  });
  return hub;
}

// Notices (MC11): one VAPID key pair per Windows user, beside the device list.
// Without it the phone's Notifications sheet says notices are not set up.
function companionPush(origin) {
  try {
    return createPushSender({ keys: loadVapid(join(profileDir(process.env), "companion", "push.json")), subject: origin });
  } catch {
    return null;
  }
}

async function startCompanion() {
  if (companion.server) return companion.origin;
  if (!companion.starting) {
    companion.starting = (async () => {
      const origin = settings.companionOrigin || await tailnetOrigin();
      if (!origin) throw new Error("Tailscale is not running or not signed in on this computer, so the phone cannot reach coop. Start Tailscale, sign in, and try again.");
      const server = createCompanionServer({
        store: companionStore(),
        tabs: phoneTabs,
        origin,
        webRoot: join(HERE, "companion"),
        shared: {
          "/shared/dialogs.mjs": join(RENDERER, "dialogs.mjs"),
          "/shared/markdown.mjs": join(RENDERER, "markdown.mjs"),
          "/shared/attach-note.mjs": join(RENDERER, "attach-note.mjs"),
          "/shared/icons.mjs": join(RENDERER, "styles", "icons.mjs"),
          "/shared/themes.mjs": join(RENDERER, "styles", "themes.mjs"),
          "/shared/themes.css": join(RENDERER, "styles", "themes.css"),
        },
        audit: companionAudit,
        port: DEFAULT_PORT,
        push: companionPush(origin),
      });
      await server.listen();
      companion.server = server;
      companion.origin = origin;
      return origin;
    })().finally(() => { companion.starting = null; });
  }
  return companion.starting;
}

/** Turn phone access on or off for the whole app; it stays as set across restarts. */
function setPhoneAccess(on) {
  settings = saveSettings(settingsFile, { ...settings, phoneAccess: on });
  for (const state of windows.values()) state.hub.setAccess(on, on ? "app-on" : "turned-off");
  installMenu();
}

async function togglePhone(state) {
  try {
    await togglePhoneNow(state);
  } catch (error) {
    dialog.showMessageBox(state.win, { type: "warning", title: "Phone", message: "Phone access could not be changed.", detail: error && error.message ? error.message : String(error) });
  }
}

async function togglePhoneNow(state) {
  if (settings.phoneAccess) {
    setPhoneAccess(false);
    send(state, "pi:notice", { level: "info", message: "Phone access is off. Paired phones stay paired; allow it again with Session > Phone > Allow phone access." });
    return;
  }
  try {
    const origin = await startCompanion();
    setPhoneAccess(true);
    const clients = [...new Set([...windows.values()].map((tab) => tab.hub.client).filter(Boolean))];
    send(state, "pi:notice", clients.length
      ? { level: "info", message: `Phone access is on for every tab (${clients.join(", ")}). Open ${origin} on a paired phone.` }
      : { level: "info", message: "Phone access is on, but no open tab's project file names a client yet. Open a client's project to use it from the phone." });
  } catch (error) {
    dialog.showMessageBox(state.win, { type: "warning", title: "Phone", message: "The phone companion could not start.", detail: /EADDRINUSE/.test(error.message) ? `Port ${DEFAULT_PORT} on this computer is taken by another program.` : error.message });
  }
}

async function pairPhone(state) {
  try {
    await pairPhoneNow(state);
  } catch (error) {
    dialog.showMessageBox(state.win, { type: "warning", title: "Pair a phone", message: "The phone could not be paired.", detail: error && error.message ? error.message : String(error) });
  }
}

async function pairPhoneNow(state) {
  if (!state.hub.client) {
    dialog.showMessageBox(state.win, { type: "info", title: "Pair a phone", message: "This folder's project file names no client.", detail: "A phone is paired for one client. Open the client's folder (File > Switch client), or create its project file with /setup-project, then pair the phone." });
    return;
  }
  let origin;
  try { origin = await startCompanion(); } catch (error) {
    dialog.showMessageBox(state.win, { type: "warning", title: "Pair a phone", message: "The phone companion could not start.", detail: error.message });
    return;
  }
  // Pairing is the "yes" to phone access: it turns on for the app, once.
  if (!settings.phoneAccess) setPhoneAccess(true);
  const { code } = companionStore().startPairing({ windowsUser, client: state.hub.client });
  companionAudit({ kind: "pairing-code-shown", client: state.hub.client });
  await dialog.showMessageBox(state.win, {
    type: "info",
    title: "Pair a phone",
    message: `Pairing code: ${code.slice(0, 4)}-${code.slice(4)}`,
    detail: `1. On the phone, with Tailscale on, open ${origin}\n2. Enter this code and a name for the phone.\n\nThe code works once and for 5 minutes. The phone is paired for ${state.hub.client} as ${windowsUser}, once: it can use any open ${state.hub.client} tab while coop runs, and picks one under Switch session. Turn it off with Session > Phone > Allow phone access.`,
    buttons: ["Done"],
  });
}

function removePhones(id) {
  const removed = companionStore().revoke(id);
  if (companion.server) companion.server.revoked(removed);
  for (const deviceId of removed) companionAudit({ kind: "revoked", device: deviceId });
  installMenu();
}

// --- Menu bar ------------------------------------------------------------------

/** The tab the menu acts on: the focused window's tab in front, else the first window's. */
function focusedFrame() {
  const win = BrowserWindow.getFocusedWindow();
  const frame = win ? frames.get(win.id) : undefined;
  return frame || frames.values().next().value;
}

function focusedState() {
  const frame = focusedFrame();
  return frame ? frame.active || undefined : undefined;
}

function installMenu() {
  const template = menuTemplate({
    run: (action) => { const state = focusedState(); if (state) send(state, "coop:menu", { action }); },
    tabs: {
      add: () => { const frame = focusedFrame(); if (frame) newTab(frame); },
      close: () => { const state = focusedState(); if (state) closeTab(state); },
      next: () => { const frame = focusedFrame(); const tab = frame && tabFor({ type: "next" }, frame.tabs, frame.active); if (tab) selectTab(tab); },
      prev: () => { const frame = focusedFrame(); const tab = frame && tabFor({ type: "prev" }, frame.tabs, frame.active); if (tab) selectTab(tab); },
      newWindow: () => { const state = focusedState(); if (state) openWindow(JSON.stringify({ ...freshSessionSpec(state.spec), schema: 1 }), state.token); },
    },
    setTheme: (theme) => { if (THEMES.includes(theme)) { settings = saveSettings(settingsFile, { ...settings, theme }); applyNativeTheme(theme); broadcast("coop:theme", { theme, systemDark: nativeTheme.shouldUseDarkColors }); } },
    theme: settings.theme,
    themes: THEMES,
    menuBar: settings.menuBar,
    toggleMenuBar: () => setMenuBar(!settings.menuBar),
    openExternal: (url) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); },
    about: () => {
      const state = focusedState();
      const version = state ? state.spec.version : app.getVersion();
      dialog.showMessageBox(state ? state.win : undefined, { type: "info", title: "About coop", message: `coop ${version}`, detail: PACKAGED ? "The coop window (installed package)." : "The coop window." });
    },
    isMac: process.platform === "darwin",
    phone: {
      accessOn: settings.phoneAccess,
      devices: companionStore().list(),
      toggleAccess: () => { const state = focusedState(); if (state) togglePhone(state); },
      pair: () => { const state = focusedState(); if (state) pairPhone(state); },
      remove: (id) => removePhones(id),
    },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setMenuBar(visible) {
  settings = saveSettings(settingsFile, { ...settings, menuBar: visible });
  for (const frame of frames.values()) {
    if (frame.win.isDestroyed()) continue;
    frame.win.setAutoHideMenuBar(!visible);
    frame.win.setMenuBarVisibility(visible);
  }
  installMenu();
}

// --- App lifecycle -----------------------------------------------------------

function harden() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  // The window never loads anything from the network.
  ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*", "file://*/*"] }, (_details, callback) => callback({ cancel: true }));
  protocol.handle("coop", async (request) => {
    const asset = resolveAsset(RENDERER, request.url);
    if (!asset) return new Response("Not found", { status: 404 });
    try {
      let body = await readFile(asset.file);
      // Seed the validated Tokyo theme before the first paint, ahead of renderer IPC.
      if (asset.type.startsWith("text/html") && isTokyo(settings.theme)) {
        body = body.toString("utf8").replace('data-theme="modern-dark"', `data-theme="${settings.theme}"`);
      }
      return new Response(body, { headers: { "content-type": asset.type, "content-security-policy": CSP, "x-content-type-options": "nosniff", "cache-control": "no-store" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  contents.on("will-redirect", (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

// `coop.exe --doctor`: one JSON line about this package, then exit (the CI
// job and `coop doctor` read it; nothing starts).
if (process.argv.includes("--doctor")) {
  const report = JSON.stringify(doctorReport({ version: app.getVersion(), packaged: PACKAGED, execPath: process.execPath, resourcesPath: process.resourcesPath }));
  process.stdout.write(report + "\n", () => app.exit(0));
}

// The installed package started with no spec (its shortcut, or `coop.exe
// <folder>`): ask the terminal coop for one. coop.ps1 starts this exe again
// with the spec; that process hands it over through the single-instance lock
// (second-instance below) and this one opens the window.
let booting = false;
async function bootstrap() {
  // An update is installing over this package (scripts/auto-update.ps1): say
  // so and open coop when it finishes, instead of failing on half-replaced
  // files. The window is a System32 PowerShell, so this process quits and
  // nothing in the install folder stays open for the installer.
  const updating = PACKAGED && process.platform === "win32" ? updateInProgress() : null;
  if (updating) {
    try {
      const wait = updateWaitProcess({ app: process.execPath, version: updating.version, folder: folderArgument(process.argv.slice(1)), env: process.env });
      spawn(wait.command, wait.args, wait.options).unref();
    } catch (error) {
      dialog.showErrorBox("coop", `coop is updating${updating.version ? ` to version ${updating.version}` : ""}. Start it again in a few minutes.\n\n(${error.message})`);
    }
    app.quit();
    return;
  }
  // The package's own coop snapshot (D1d) answers first; a terminal coop only
  // for a package that carries none.
  const coop = findCoop(process.env, existsSync, process.resourcesPath);
  if (!coop) {
    dialog.showErrorBox("coop", "This coop window package carries no coop of its own and the terminal coop is not installed on this computer.\n\nInstall the newest coop window from the release page (it includes everything), then start it again.");
    app.quit();
    return;
  }
  // The icon is the front door (D1m): `coop.exe <folder>` names the folder,
  // else the recorded client folder (~/.coop/client.json, F1; an old
  // home-project.json counts, and coop.ps1 carries it over at this launch),
  // else the one question.
  let folder = folderArgument(process.argv.slice(1)) || startFolder();
  if (!folder) {
    picker.awaitingSpec = true;
    folder = await pickProject();
    if (!folder) { picker.awaitingSpec = false; app.quit(); return; }
  }
  // The launch log (this client: <profile>\desktop\launch.log): one line from
  // this process at each step, and the setup console's whole transcript in
  // between, so a launch that opened no window is never silent (D1k; the dev
  // VM, 2026-10-20: a second account's coop.exe exited 0 with no window and no
  // output). Cut to a fresh file past 1 MB.
  const launchLog = join(profileDir(process.env), "desktop", "launch.log");
  const setupStatusFile = join(profileDir(process.env), "desktop", "setup-status.json");
  const logLine = (text) => {
    try {
      mkdirSync(dirname(launchLog), { recursive: true });
      if (existsSync(launchLog) && statSync(launchLog).size > 1048576) renameSync(launchLog, `${launchLog}.1`);
      appendFileSync(launchLog, `${new Date().toISOString()} coop.exe ${app.getVersion()} [${process.pid}]: ${text}\r\n`);
    } catch { /* best effort */ }
  };
  const seeLog = `\n\nThe launch log: ${launchLog}`;
  let proc;
  try {
    proc = bootstrapProcess({ coop, app: process.execPath, cwd: folder, log: launchLog, status: setupStatusFile, env: process.env });
  } catch (error) {
    logLine(`could not build the setup console command: ${error.message}`);
    dialog.showErrorBox("coop", `coop could not start its window: ${error.message}${seeLog}`);
    app.quit();
    return;
  }
  logLine(`starting coop's setup console (coop desktop) in ${folder}; its transcript follows`);
  const startedAt = Date.now();
  startSetupProgress(setupStatusFile, launchLog);
  const child = spawn(proc.command, proc.args, proc.options);
  booting = true;
  child.on("error", (error) => {
    booting = false;
    stopSetupProgress();
    logLine(`the setup console could not start: ${error.message}`);
    dialog.showErrorBox("coop", `coop could not start its window: ${error.message}${seeLog}`);
    app.quit();
  });
  child.on("exit", (code) => {
    booting = false;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    logLine(`the setup console exited with code ${code} after ${seconds}s; windows open: ${frames.size}`);
    // The console showed coop's own message on a failure (and waited for
    // Enter); on success the window is open by now. An exit with no window,
    // clean or not, is never silent (D1k: a shortcut that "never opens"): the
    // box names the code and the log.
    setTimeout(() => {
      if (frames.size || (picker.win && !picker.win.isDestroyed())) { stopSetupProgress(); return; }
      logLine(`no window opened after the setup console's exit (code ${code}); quitting`);
      // The console's own last lines (coop's message names the step that
      // failed), because the console closed with them.
      let said = "";
      try { said = consoleTail(readFileSync(launchLog, "utf8")).join("\n"); } catch { said = ""; }
      const saidBlock = said ? `\n\nThe setup console said:\n${said}` : "";
      if (code === 0) dialog.showErrorBox("coop", `coop finished starting but no window opened.${saidBlock}\n\nStart coop again from its shortcut. If it happens again, run coop doctor in a terminal and send its output and the launch log to your coop admin.${seeLog}`);
      else dialog.showErrorBox("coop", `coop could not start: its setup console exited with code ${code}.${saidBlock}\n\nStart coop again from its shortcut. If it happens again, send the launch log to your coop admin.${seeLog}`);
      stopSetupProgress();
      app.quit();
    }, 5000);
  });
}

// The shortcut clicked while coop is already running: never a silent no-op
// (D1k). Bring the open window (or the client folder question) forward, say so while
// the first launch's console is still setting up, else start again.
function onShortcutAgain() {
  if (picker.win && !picker.win.isDestroyed()) { picker.win.show(); picker.win.focus(); return; }
  const frame = [...frames.values()].pop();
  if (frame && frame.win && !frame.win.isDestroyed()) {
    if (frame.win.isMinimized()) frame.win.restore();
    frame.win.show();
    frame.win.focus();
    return;
  }
  if (booting) {
    // The progress window, brought back if it was closed, once the setup has said where it is.
    setup.dismissed = false;
    if (setup.win && !setup.win.isDestroyed()) { setup.win.show(); setup.win.focus(); return; }
    if (readSetup().status) { openSetupWindow(); return; }
    dialog.showMessageBox({ type: "info", title: "coop", message: "coop is still starting.", detail: "The first launch after an install or an update sets up coop's tools for your account, which can take several minutes. The \"coop - setting up\" window shows each step; the coop window opens when it finishes." }).catch(() => {});
    return;
  }
  bootstrap();
}

if (!app.requestSingleInstanceLock({ spec: initial.spec, token: initial.token })) {
  // Another coop window process is running: it opens this folder's window.
  app.quit();
} else {
  app.on("second-instance", (_event, _argv, _cwd, data) => {
    if (data && typeof data.spec === "string" && data.spec) {
      picker.awaitingSpec = false;
      openWindow(data.spec, typeof data.token === "string" ? data.token : "");
    } else if (PACKAGED) {
      onShortcutAgain();
    }
  });
  app.whenReady().then(() => {
    installMenu();
    harden();
    nativeTheme.on("updated", () => broadcast("coop:theme", { theme: settings.theme, systemDark: nativeTheme.shouldUseDarkColors }));
    if (!initial.spec && PACKAGED) bootstrap();
    else openWindow(initial.spec, initial.token);
    initial.token = "";
  });
}

// Closing the picker after a choice leaves no window until coop.ps1 hands
// the spec over (bootstrap below); the child's exit timer quits if none comes.
// The setup progress window closed early does not end the launch either: the
// console goes on and hands its spec over.
app.on("window-all-closed", () => { if (!picker.awaitingSpec && !booting) app.quit(); });

let stopping = false;
app.on("before-quit", (event) => {
  if (stopping || runningPis.size === 0) return;
  // Close each Pi's stdin and wait, so MCP servers and tools end with it.
  event.preventDefault();
  stopping = true;
  Promise.allSettled([...runningPis].map((pi) => pi.stop())).finally(() => app.quit());
});
