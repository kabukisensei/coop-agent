/**
 * The coop window package (master plan D1c, D1d): the installed package's
 * bootstrap (the bundled coop first, then the terminal coop; the console that
 * asks it for a window; the --doctor report with the bundled runtime; the
 * unpacked paths), the electron-builder configuration against the plan's NSIS
 * and fuse decisions plus the D1d extraResources, the staged app (every file
 * the window imports, the version, pdf.js as the one dependency), the runtime
 * stage's pure parts (the Node download the manifest pins, the prefix specs,
 * the snapshot filter, the marker) and the acceptance script's NSIS
 * invocation, host guard and package paths.
 *
 * Gate lane: no Electron, no electron-builder, no npm, no network. The stage
 * is written without `npm ci` (install: false) into a temp folder; the runtime
 * is never staged here (it downloads Node and installs with it on Windows).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { bootstrapProcess, bundledCoop, consoleTail, doctorReport, findCoop, folderArgument, launcherPath, packagedPaths, packagedRuntime, updateInProgress, updateWaitProcess } from "../desktop/lib/bootstrap.mjs";
import { consoleProcess } from "../desktop/lib/terminal.mjs";
import { formatElapsed, parseSetupStatus, setupView } from "../desktop/lib/setup-status.mjs";
import { APP_ID, taskbarDetails } from "../desktop/lib/app-identity.mjs";
import { loadSettings, saveSettings } from "../desktop/lib/settings.mjs";
import { DOWNLOAD_HOSTS, NODE_SHIMS_DROPPED, PACK_CHECKS, listFiles, packIdentity, packName, packsNsh, stagePacks, PIPX_SHIM, bundledDownloads, fetchSourcedWheel, gitForWindowsTag, hasWheel, sourcedWheelUrl, longestPath, nodeDownload, prefixPackages, pythonToolSources, pythonToolSpecs, prunable, pruneTree, readVersion, runtimeMarker, shellInvocation, shippedPackage, snapshotIncludes, stage, stageEntries, stagePackage } from "../desktop/scripts/build-installer.mjs";
import { UPDATE_TASK, assertDisposableInstallerHost, nsisInvocation, packagePaths, pathHasEntry } from "../desktop/scripts/verify-installer.mjs";
import { verifiedInstaller } from "../desktop/scripts/check-installer-report.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = JSON.parse(readFileSync(join(ROOT, "config", "release-manifest.json"), "utf8"));
const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${String(error && error.stack || error).split("\n").slice(0, 6).join("\n    ")}`);
    failed += 1;
  }
}

const temp = mkdtempSync(join(tmpdir(), "coop-installer-test-"));
const decode = (encoded) => Buffer.from(encoded, "base64").toString("utf16le");

// --- bootstrap ------------------------------------------------------------------
await check("findCoop: coop.cmd on PATH wins, then the install's launcher, else empty", () => {
  const env = { PATH: "C:\\tools;\"C:\\Program Files\\x\";C:\\Users\\me\\AppData\\Local\\coop\\bin", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local", SystemRoot: "C:\\Windows" };
  const launcher = join("C:\\Users\\me\\AppData\\Local", "coop", "bin", "coop.cmd");
  assert.equal(launcherPath(env), launcher);
  assert.equal(findCoop(env, (p) => p === join("C:\\tools", "coop.cmd")), join("C:\\tools", "coop.cmd"));
  assert.equal(findCoop(env, (p) => p === launcher), launcher);
  assert.equal(findCoop(env, () => false), "");
  assert.equal(findCoop({}, () => true), "");
});

await check("findCoop: the package's own coop snapshot (D1d) answers before any terminal coop", () => {
  const resources = "C:\\Users\\me\\AppData\\Local\\Programs\\coop\\resources";
  const bundled = join(resources, "coop", "bin", "coop.ps1");
  const env = { PATH: "C:\\tools", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" };
  assert.equal(bundledCoop(resources, (p) => p === bundled), bundled);
  assert.equal(bundledCoop(resources, () => false), "");
  assert.equal(bundledCoop("", () => true), "");
  assert.equal(findCoop(env, () => true, resources), bundled);
  assert.equal(findCoop(env, (p) => p === join("C:\\tools", "coop.cmd"), resources), join("C:\\tools", "coop.cmd"));
  assert.equal(findCoop(env, () => true), join("C:\\tools", "coop.cmd"));
});

await check("packagedRuntime: the marker names Node, Pi and the extension tree; a package without one is null", () => {
  const resources = "C:\\p\\resources";
  const runtime = join(resources, "runtime");
  const marker = JSON.stringify({ schema: 1, coop: "0.30.0", node: { version: "22.19.0", dir: "node" }, npm: { prefix: "npm" }, pi: "0.87.1", extensions: { dir: "extensions", lockSha256: "ab" } });
  const have = new Set([join(runtime, "coop-runtime.json"), join(runtime, "node", "node.exe"), join(runtime, "npm", "pi.cmd"), join(runtime, "extensions", "node_modules")]);
  const full = packagedRuntime(resources, { exists: (p) => have.has(p), read: () => marker });
  assert.deepEqual(full, { node: "22.19.0", pi: "0.87.1", extensions: true, coop: "0.30.0" });
  const bare = packagedRuntime(resources, { exists: (p) => p === join(runtime, "coop-runtime.json"), read: () => marker });
  assert.deepEqual(bare, { node: "", pi: "", extensions: false, coop: "0.30.0" });
  assert.equal(packagedRuntime(resources, { exists: () => false, read: () => marker }), null);
  assert.equal(packagedRuntime(resources, { exists: () => true, read: () => "{" }), null);
  assert.equal(packagedRuntime(resources, { exists: () => true, read: () => JSON.stringify({ schema: 2 }) }), null);
  assert.equal(packagedRuntime("", { exists: () => true, read: () => marker }), null);
});

await check("bootstrapProcess: a console running `coop desktop --app <exe>`, paths only in the environment", () => {
  const proc = bootstrapProcess({ coop: "C:\\Users\\me\\AppData\\Local\\coop\\bin\\coop.cmd", app: "C:\\Users\\me\\AppData\\Local\\Programs\\coop\\coop.exe", cwd: "C:\\work\\repo", log: "C:\\Users\\me\\.coop\\desktop\\launch.log", env: { X: "1", COOP_BOOT_LOG: "stale" }, systemRoot: "C:\\Windows" });
  assert.equal(proc.command, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.equal(proc.options.windowsHide, false);
  assert.equal(proc.options.stdio, "ignore");
  assert.equal(proc.options.cwd, "C:\\work\\repo");
  assert.equal(proc.options.env.COOP_BOOT_COOP, "C:\\Users\\me\\AppData\\Local\\coop\\bin\\coop.cmd");
  assert.equal(proc.options.env.COOP_BOOT_APP, "C:\\Users\\me\\AppData\\Local\\Programs\\coop\\coop.exe");
  assert.equal(proc.options.env.X, "1");
  const script = decode(proc.args[proc.args.length - 1]);
  assert.match(script, /desktop --app \$env:COOP_BOOT_APP/);
  assert.match(script, /Read-Host/);
  // The console appends to the launch log named in the environment (a silent launch leaves it behind): its start, PowerShell errors and the exit code around coop desktop; never Start-Transcript (it held the file so coop's own lines could not be appended).
  assert.equal(proc.options.env.COOP_BOOT_LOG, "C:\\Users\\me\\.coop\\desktop\\launch.log");
  assert.match(script, /AppendAllText\(\$log[\s\S]*running coop desktop[\s\S]*try \{ & \$env:COOP_BOOT_COOP desktop --app \$env:COOP_BOOT_APP; \$code = \$LASTEXITCODE \} catch \{ Boot-Log[\s\S]*coop desktop exited/);
  assert.doesNotMatch(script, /Start-Transcript/);
  assert.equal(bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w", env: { COOP_BOOT_LOG: "stale" }, systemRoot: "C:\\Windows" }).options.env.COOP_BOOT_LOG, undefined, "no log: no stale COOP_BOOT_LOG reaches the console");
  assert.throws(() => bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w", log: "launch.log", systemRoot: "C:\\Windows" }), /log is not an absolute path/);
  // The error box shows what the console said: coop's lines since this launch's console started, not coop.exe's lines or the transcript's header.
  const log = [
    "2026-10-20T19:00:00.000Z coop.exe 0.37.0 [1]: starting coop's setup console (coop desktop) in C:\\dev\\a; its transcript follows",
    "old line from an earlier launch",
    "2026-10-20T20:04:56.000Z coop.exe 0.37.0 [2]: starting coop's setup console (coop desktop) in C:\\dev\\a; its transcript follows",
    "**********************", "Windows PowerShell transcript start", "Start time: 20261020130459", "Username: VM\\coopuser2", "RunAs User: VM\\coopuser2", "PSVersion: 5.1.26100.1", "**********************",
    "", "First launch of the coop window: setting up this computer", "  - everything comes from this package", "  x setup did not finish: do what the lines above say",
    "PS>TerminatingError(): \"The pipeline has been stopped.\"", "2026-10-20T20:07:08.000Z coop.exe 0.37.0 [2]: the setup console exited with code 1 after 131s; windows open: 0",
  ].join("\r\n");
  assert.deepEqual(consoleTail(log), ["First launch of the coop window: setting up this computer", "  - everything comes from this package", "  x setup did not finish: do what the lines above say"]);
  assert.deepEqual(consoleTail(log, 1), ["  x setup did not finish: do what the lines above say"]);
  assert.deepEqual(consoleTail(""), []);
  assert.doesNotMatch(script, /coop\.exe|C:\\/);
  assert.throws(() => bootstrapProcess({ coop: "coop", app: "C:\\a.exe", cwd: "C:\\w", systemRoot: "C:\\Windows" }), /coop is not an absolute path/);
  assert.throws(() => bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w\n", systemRoot: "C:\\Windows" }), /cwd/);
});

await check("bootstrapProcess: the setup's progress file travels in COOP_BOOT_STATUS, never an inherited phase", () => {
  const status = "C:\\Users\\me\\.coop\\desktop\\setup-status.json";
  const proc = bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w", status, env: { COOP_BOOT_PHASE: "old", COOP_BOOT_STEP: "3", COOP_BOOT_STEPS: "8" }, systemRoot: "C:\\Windows" });
  assert.equal(proc.options.env.COOP_BOOT_STATUS, status);
  for (const key of ["COOP_BOOT_PHASE", "COOP_BOOT_STEP", "COOP_BOOT_STEPS"]) assert.equal(proc.options.env[key], undefined, `${key} starts empty`);
  assert.equal(bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w", env: { COOP_BOOT_STATUS: "stale" }, systemRoot: "C:\\Windows" }).options.env.COOP_BOOT_STATUS, undefined, "no status file: no stale COOP_BOOT_STATUS");
  assert.throws(() => bootstrapProcess({ coop: "C:\\c.cmd", app: "C:\\a.exe", cwd: "C:\\w", status: "setup-status.json", systemRoot: "C:\\Windows" }), /status is not an absolute path/);
});

await check("setup progress: the status file read and worded for the setup window", () => {
  const since = "2026-10-29T13:00:00.000Z";
  const at = Date.parse(since);
  const raw = JSON.stringify({ schema: 1, step: 4, steps: 8, phase: "Installing coop's Python tools", detail: "Python tools (3 of 7): coop-sql-source-control 1.0.12", since });
  const status = parseSetupStatus(`\uFEFF${raw}`);
  assert.deepEqual(status, { step: 4, steps: 8, phase: "Installing coop's Python tools", detail: "Python tools (3 of 7): coop-sql-source-control 1.0.12", since: at });
  const view = setupView(status, { startedAt: at - 125000, now: at + 42000, lines: ["13:00:01 a", "", "13:00:02 b"] });
  assert.equal(view.stepLine, "Step 4 of 8: Installing coop's Python tools");
  assert.equal(view.detailLine, "Python tools (3 of 7): coop-sql-source-control 1.0.12 (42s)");
  assert.equal(view.elapsed, "2m 47s");
  assert.equal(view.fraction, 3.5 / 8);
  assert.deepEqual(view.lines, ["13:00:01 a", "13:00:02 b"]);
  // A phase with no count (the refresh, "Opening the coop window"): no step number, a moving bar.
  const open = setupView(parseSetupStatus(JSON.stringify({ schema: 1, step: 0, steps: 0, phase: "Opening the coop window", detail: "", since })), { startedAt: at, now: at });
  assert.equal(open.stepLine, "Opening the coop window");
  assert.equal(open.detailLine, "");
  assert.equal(open.fraction, null);
  assert.equal(setupView(null, { startedAt: at, now: at + 1000 }).stepLine, "Starting coop");
  // Not a status: nothing to show (the window does not open).
  for (const bad of ["", "{", "[]", JSON.stringify({ schema: 2, phase: "x" }), JSON.stringify({ schema: 1, phase: "" }), JSON.stringify({ schema: 1, phase: 3 })]) assert.equal(parseSetupStatus(bad), null, bad);
  // Counts are bounded and control characters never reach the page.
  const odd = parseSetupStatus(JSON.stringify({ schema: 1, step: 9, steps: 3, phase: "a\u001b[31mb", detail: "x\ny", since: "never" }));
  assert.deepEqual(odd, { step: 3, steps: 3, phase: "a [31mb", detail: "x y", since: 0 });
  assert.equal(parseSetupStatus(JSON.stringify({ schema: 1, step: -1, steps: 1.5, phase: "p" })).steps, 0);
  assert.equal(formatElapsed(0), "0s");
  assert.equal(formatElapsed(59999), "59s");
  assert.equal(formatElapsed(3600000 + 120000), "1h 02m");
});

await check("setup progress: the window, its page and its bridge", () => {
  const main = readFileSync(join(ROOT, "desktop", "main.mjs"), "utf8");
  const preload = readFileSync(join(ROOT, "desktop", "preload.cjs"), "utf8");
  // The console gets the file to write; the window polls it and closes once the coop window opens.
  assert.match(main, /bootstrapProcess\(\{[^}]*status: setupStatusFile/);
  assert.match(main, /startSetupProgress\(setupStatusFile, launchLog\);\s*const child = spawn/);
  assert.match(main, /function setupTick\(\) \{\s*if \(frames\.size\) \{ stopSetupProgress\(\); return; \}/);
  assert.match(main, /loadURL\(`\$\{APP_ORIGIN\}\/setup\.html`\)/);
  // Closing it early never ends the launch: the console still hands its spec over.
  assert.match(main, /app\.on\("window-all-closed", \(\) => \{ if \(!picker\.awaitingSpec && !booting\) app\.quit\(\); \}\)/);
  assert.match(main, /setupHandle\("coop:setup-state"/);
  assert.match(preload, /setupState: \(\) => ipcRenderer\.invoke\("coop:setup-state"\)/);
  assert.match(preload, /onSetupStatus: listen\("coop:setup-status"\)/);
  const page = readFileSync(join(ROOT, "desktop", "renderer", "setup.html"), "utf8");
  assert.match(page, /<title>coop - setting up<\/title>/);
  assert.match(page, /<script type="module" src="setup\.mjs"><\/script>/);
  for (const id of ["setupStep", "setupBar", "setupFill", "setupDetail", "setupElapsed", "setupLines"]) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.ok(stageEntries().includes("desktop/renderer/"), "the page ships with the window");
});

await check("Open folder from the package passes the exe through COOP_TERMINAL_APP", () => {
  const packaged = consoleProcess({ mode: "window", coop: "C:\\coop\\bin\\coop.ps1", cwd: "C:\\w", app: "C:\\p\\coop.exe", env: {}, systemRoot: "C:\\Windows" });
  assert.equal(packaged.options.env.COOP_TERMINAL_APP, "C:\\p\\coop.exe");
  const inner = decode(packaged.args[packaged.args.length - 1]);
  const script = decode(inner.match(/'-EncodedCommand','([^']+)'/)[1]);
  assert.match(script, /if \(\$env:COOP_TERMINAL_APP\) \{ & \$env:COOP_TERMINAL_COOP desktop --app \$env:COOP_TERMINAL_APP \} else \{ & \$env:COOP_TERMINAL_COOP desktop \}/);
  const runtime = consoleProcess({ mode: "window", coop: "C:\\coop\\bin\\coop.ps1", cwd: "C:\\w", env: {}, systemRoot: "C:\\Windows" });
  assert.equal(runtime.options.env.COOP_TERMINAL_APP, "");
  assert.throws(() => consoleProcess({ mode: "window", coop: "C:\\coop\\bin\\coop.ps1", cwd: "C:\\w", app: "coop.exe", env: {}, systemRoot: "C:\\Windows" }), /app is not an absolute path/);
});

await check("packagedPaths: pdf.js and its script beside the asar, unpacked", () => {
  const resources = "C:\\Users\\me\\AppData\\Local\\Programs\\coop\\resources";
  const have = new Set([
    join(resources, "app.asar.unpacked", "node_modules", "pdfjs-dist", "package.json"),
    join(resources, "app.asar.unpacked", "desktop", "scripts", "pdf-text.mjs"),
  ]);
  const paths = packagedPaths(resources, (p) => have.has(p));
  assert.equal(paths.pdfjsDir, join(resources, "app.asar.unpacked", "node_modules", "pdfjs-dist"));
  assert.equal(paths.pdfScript, join(resources, "app.asar.unpacked", "desktop", "scripts", "pdf-text.mjs"));
  assert.deepEqual(packagedPaths(resources, () => false), { pdfjsDir: "", pdfScript: "" });
});

await check("folderArgument: the last plain absolute argument that exists", () => {
  assert.equal(folderArgument(["--doctor", "C:\\work"], (p) => p === "C:\\work"), "C:\\work");
  assert.equal(folderArgument(["C:\\work"], () => false), "");
  assert.equal(folderArgument(["work"], () => true), "");
  assert.equal(folderArgument([], () => true), "");
});

await check("doctorReport: one JSON-able line naming the package, coop and pdf.js", () => {
  const resources = "C:\\p\\resources";
  const report = doctorReport({ version: "0.29.0", packaged: true, execPath: "C:\\p\\coop.exe", env: { PATH: "", LOCALAPPDATA: "C:\\nowhere" }, resourcesPath: resources });
  assert.deepEqual(report, { product: "coop window", version: "0.29.0", packaged: true, exe: "C:\\p\\coop.exe", coop: "", pdfjs: false, pdfScript: false, runtime: null });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(report)));
  assert.equal(doctorReport({ version: "0.29.0", packaged: false, execPath: "C:\\e.exe", env: { PATH: "", LOCALAPPDATA: "C:\\nowhere" }, resourcesPath: resources }).runtime, null);
});

await check("settings keep the last folder for the package's picker", () => {
  const file = join(temp, "settings.json");
  const saved = saveSettings(file, { theme: "retro-dark", lastFolder: "C:\\work\\repo" });
  assert.equal(saved.lastFolder, "C:\\work\\repo");
  assert.equal(loadSettings(file).lastFolder, "C:\\work\\repo");
  assert.equal(saveSettings(file, { lastFolder: "bad\nvalue" }).lastFolder, "");
  assert.equal(loadSettings(join(temp, "missing.json")).lastFolder, "");
});

// --- electron-builder configuration ------------------------------------------
const config = require("../desktop/installer/electron-builder.cjs");

await check("electron-builder: NSIS per-machine with elevation (F3), data kept, shortcuts, unsigned (plan 11.2 and 11.5)", () => {
  assert.equal(config.appId, "com.cooptimize.coop");
  assert.equal(config.productName, "coop");
  assert.equal(config.electronVersion, MANIFEST.desktop.electron);
  assert.deepEqual(config.win.target, [{ target: "nsis", arch: ["x64"] }]);
  // F3 (Aaron 2026-10-20): one install per machine, one administrator prompt.
  assert.equal(config.nsis.perMachine, true);
  assert.equal(config.nsis.allowElevation, true);
  assert.equal(config.nsis.uninstallDisplayName, "coop");
  assert.equal(config.nsis.oneClick, false);
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  assert.equal(config.nsis.runAfterFinish, false);
  assert.equal(config.nsis.createDesktopShortcut, true);
  assert.equal(config.nsis.createStartMenuShortcut, true);
  assert.equal(config.nsis.shortcutName, "coop");
  assert.match(config.artifactName, /^coop-window-\$\{version\}-\$\{os\}-\$\{arch\}\.\$\{ext\}$/);
  assert.equal(config.nsis.artifactName, config.artifactName);
  // D1d: the uninstaller drops the first launch's `coop` link and "coop"
  // shortcuts through the snapshot's scripts/window-uninstall.ps1.
  assert.equal(config.nsis.include, join(ROOT, "desktop", "installer", "resources", "installer.nsh"));
  const nsh = readFileSync(config.nsis.include, "utf8");
  assert.match(nsh, /!macro customUnInstall/);
  assert.match(nsh, /resources\\coop\\scripts\\window-uninstall\.ps1" "\$INSTDIR"/);
  // D1k: an upgrade (the new installer runs this uninstaller with --updated) keeps them.
  assert.match(nsh, /\$\{ifNot\} \$\{isUpdated\}[\s\S]*window-uninstall\.ps1[\s\S]*\$\{endIf\}/);
  assert.ok(existsSync(join(ROOT, "scripts", "window-uninstall.ps1")) && snapshotIncludes("scripts/window-uninstall.ps1"));
  // F3: the machine-wide step from the installer (customInstall) and its undo
  // (customUnInstall, not on an upgrade), through the snapshot's scripts/machine-install.ps1.
  assert.match(nsh, /!macro customInstall[\s\S]*\$installMode == "all"[\s\S]*resources\\coop\\scripts\\machine-install\.ps1" -InstallDir "\$INSTDIR"/);
  assert.match(nsh, /!macro customUnInstall[\s\S]*\$\{ifNot\} \$\{isUpdated\}[\s\S]*machine-install\.ps1" -Remove -InstallDir "\$INSTDIR"/);
  // F3: this account's older per-user coop is uninstalled first, completely (no --updated), from customInit.
  assert.match(nsh, /!macro customInit[\s\S]*ReadRegStr \$R2 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\$\{APP_GUID\}" "InstallLocation"[\s\S]*ExecWait '"\$R2\\Uninstall coop\.exe" \/S \/currentuser _\?=\$R2'/);
  assert.doesNotMatch(nsh.split("!macro customInit")[1].split("!macroend")[0], /--updated/);
  // A v0.37.0 per-user install wrote no InstallLocation: the folder comes from its UninstallString, else the default per-user dir.
  assert.match(nsh, /!macro customInit[\s\S]*ReadRegStr \$R3 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\$\{APP_GUID\}" "UninstallString"[\s\S]*\$\{GetParent\} \$R3 \$R2[\s\S]*\$LOCALAPPDATA\\Programs\\coop\\Uninstall coop\.exe/);
  assert.match(nsh, /!macro customInstall[\s\S]*WriteRegStr SHCTX "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\$\{APP_GUID\}" "InstallLocation" "\$INSTDIR"/);
  // The installer is 32-bit: the scripts run in the 64-bit PowerShell (Sysnative) on a 64-bit Windows, and the log is named.
  assert.match(nsh, /!macro coopPowerShell OUT[\s\S]*\$\{RunningX64\}[\s\S]*\$WINDIR\\Sysnative\\WindowsPowerShell\\v1\.0\\powershell\.exe/);
  assert.doesNotMatch(nsh, /nsExec::ExecToLog '"\$SYSDIR/);
  assert.match(nsh, /MessageBox[^\n]*%ProgramData%\\coop\\logs\\machine-install\.log/);
  // #515: a failed machine step fails the installer itself (exit 3), silent runs included.
  const customInstall = nsh.split("!macro customInstall")[1].split("!macroend")[0];
  assert.match(customInstall, /\$\{if\} \$0 != 0[\s\S]*SetErrorLevel 3[\s\S]*\$\{ifNot\} \$\{Silent\}/);
  assert.ok(customInstall.indexOf("SetErrorLevel 3") < customInstall.indexOf("${ifNot} ${Silent}"), "the exit code is set outside the interactive-only message box");
  // #516: the real uninstall (never an upgrade) runs window-uninstall.ps1, which drops this install's "coop at sign-in".
  const customUnInstall = nsh.split("!macro customUnInstall")[1].split("!macroend")[0];
  assert.match(customUnInstall, /^\s*\$\{ifNot\} \$\{isUpdated\}[\s\S]*window-uninstall\.ps1/);
  const windowUninstall = readFileSync(join(ROOT, "scripts", "window-uninstall.ps1"), "utf8");
  assert.match(windowUninstall, /'coop at sign-in'/);
  assert.match(windowUninstall, /Remove-CoopStartupValues \$InstallDir \$keys/);
  // The installer acceptance injects the failure and checks the exit code and the Run value.
  const acceptance = readFileSync(join(ROOT, "desktop", "scripts", "verify-installer.mjs"), "utf8");
  assert.match(acceptance, /COOP_MACHINE_INSTALL_FAIL: "task"/);
  assert.match(acceptance, /failedCode !== "3"/);
  assert.match(acceptance, /uninstall left the "coop at sign-in" Run value/);
  // #517: the repeat-install check pins one release for both runs; the live lookup is checked once on its own.
  for (const workflow of ["ci.yml", "release.yml"]) {
    const text = readFileSync(join(ROOT, ".github", "workflows", workflow), "utf8");
    const stepText = text.split("the one-liner (irm | iex form)")[1].split("- name:")[0];
    assert.match(stepText, /COOP_BOOTSTRAP_RESOLVE_ONLY = '1'/, workflow);
    assert.match(stepText, /\$env:COOP_BOOTSTRAP_VERSION = \$pinned/, workflow);
    assert.ok(stepText.indexOf("COOP_BOOTSTRAP_VERSION = $pinned") < stepText.indexOf("$first ="), `${workflow}: the pin is set before the first install`);
    assert.match(stepText, /the coop window \$\(\[regex\]::Escape\(\$pinned\)\) is already installed/, workflow);
    // A release from before #520 writes no machine-setup record: only then may the second run reinstall.
    assert.match(stepText, /\.version\) -eq \$pinned\) \{ \$legacy = \$false \}/, workflow);
    assert.match(stepText, /if \(-not \(\$legacy -and /, workflow);
  }
  // F3: what the installer says.
  assert.match(nsh, /!macro customWelcomePage[\s\S]*MUI_WELCOMEPAGE_TEXT "coop installs once for every account on this computer\.\$\\r\$\\n\$\\r\$\\nEach Windows account keeps its own client's sessions, memory and backups under its user folder\.\$\\r\$\\n\$\\r\$\\nUpdates install themselves overnight\./);
  assert.match(nsh, /!macro customFinishPage[\s\S]*MUI_PAGE_FINISH/);
  // What the installer says while it works: electron-builder starts with SetDetailsPrint none, so each step turns the status line on for itself.
  assert.match(nsh, /!macro coopStep TEXT\s+SetDetailsPrint both\s+DetailPrint "\$\{TEXT\}"\s+SetDetailsPrint listonly\s+!macroend/);
  const checkRunning = nsh.split("!macro customCheckAppRunning")[1].split("!macroend")[0];
  assert.match(checkRunning, /Step 1 of 3[\s\S]*!insertmacro IS_POWERSHELL_AVAILABLE\s+!insertmacro _CHECK_APP_RUNNING[\s\S]*Step 2 of 3/, "electron-builder's own running-app check still runs, between steps 1 and 2");
  assert.match(checkRunning, /!ifndef BUILD_UNINSTALLER/);
  assert.match(nsh, /!macro customInstall[\s\S]*coopStep "Step 3 of 3: [^"]*"\s+SetDetailsPrint both\s+!insertmacro coopPowerShell \$R9\s+nsExec::ExecToLog[^\n]*machine-install\.ps1/);
  for (const script of ["scripts/machine-install.ps1", "scripts/auto-update.ps1", "scripts/sign-in.ps1"]) {
    assert.ok(existsSync(join(ROOT, script)) && snapshotIncludes(script), `${script} ships in the snapshot`);
  }
  for (const icon of [config.win.icon, config.nsis.installerIcon, config.nsis.uninstallerIcon]) {
    assert.equal(icon, join(ROOT, "themes", "coop.ico"));
    assert.ok(existsSync(icon));
  }
  assert.equal(config.win.signtoolOptions, null);
  assert.equal(config.asar, true);
  assert.deepEqual(config.asarUnpack, ["node_modules/pdfjs-dist/**", "desktop/scripts/pdf-text.mjs"]);
  assert.equal(config.directories.app, join(ROOT, "desktop", "installer", "stage"));
  // D1d: the runtime and the coop snapshot ride beside the asar as plain folders.
  assert.deepEqual(config.extraResources, [
    { from: join(ROOT, "desktop", "installer", "runtime"), to: "runtime", filter: ["coop-runtime.json"] },
    { from: join(ROOT, "desktop", "installer", "coop"), to: "coop" },
  ]);
});

await check("update indicator: a shortcut clicked while an update installs shows \"coop is updating\" and reopens coop after", () => {
  const now = Date.parse("2026-11-11T16:00:00Z");
  const record = join("C:\\ProgramData", "coop", "updating.json");
  const files = { [record]: JSON.stringify({ version: "0.41.0", started: "2026-11-11T15:55:00Z" }) };
  const opts = (f) => ({ programData: "C:\\ProgramData", exists: (p) => p in f, read: (p) => f[p], now });
  assert.deepEqual(updateInProgress(opts(files)), { version: "0.41.0" });
  // No record, a stale one (a run that was cut off), a future one, or junk: no update.
  assert.equal(updateInProgress(opts({})), null);
  assert.equal(updateInProgress(opts({ [record]: JSON.stringify({ version: "0.41.0", started: "2026-11-11T12:00:00Z" }) })), null);
  assert.equal(updateInProgress(opts({ [record]: JSON.stringify({ version: "0.41.0", started: "2026-11-11T17:00:00Z" }) })), null);
  assert.equal(updateInProgress(opts({ [record]: "not json" })), null);
  assert.deepEqual(updateInProgress(opts({ [record]: JSON.stringify({ version: "x; rm", started: "2026-11-11T15:59:00Z" }) })), { version: "" });
  assert.equal(updateInProgress({ programData: "" }), null);
  const env = { SystemRoot: "C:\\Windows", PATH: "C:\\x" };
  const wait = updateWaitProcess({ app: "C:\\Program Files\\coop\\coop.exe", version: "0.41.0", folder: "C:\\work\\client", env });
  assert.equal(wait.command, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.equal(wait.options.env.COOP_WAIT_EXE, "C:\\Program Files\\coop\\coop.exe");
  assert.equal(wait.options.env.COOP_WAIT_VERSION, "0.41.0");
  assert.equal(wait.options.env.COOP_WAIT_FOLDER, "C:\\work\\client");
  assert.equal(wait.options.cwd, "C:\\Windows", "nothing in the install folder is held open");
  assert.equal(wait.options.detached, true);
  const script = Buffer.from(wait.args[wait.args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
  assert.match(script, /coop\\updating\.json/);
  assert.match(script, /coop is updating/);
  assert.match(script, /Start-Process -FilePath \$env:COOP_WAIT_EXE/);
  assert.doesNotMatch(script, /C:\\Program Files/, "paths travel in the environment, not the script");
  assert.equal(updateWaitProcess({ app: "C:\\coop\\coop.exe", version: "bad", env }).options.env.COOP_WAIT_VERSION, "");
  assert.throws(() => updateWaitProcess({ app: "relative.exe", env }), /absolute/);
  // The CI warm-start check reads each launch step's time from the launch log.
  const common = readFileSync(join(ROOT, "lib", "common.ps1"), "utf8");
  assert.match(common, /function Write-CoopLaunchTiming[\s\S]*"timing: \$Step \$ms ms"[\s\S]*COOP_BOOT_LOG/);
  const coopPs = readFileSync(join(ROOT, "bin", "coop.ps1"), "utf8");
  for (const name of ["extension check", "standards refresh", "Azure sign-in check", "Warehouse token", "PowerShell start and loading coop"]) assert.ok(coopPs.includes(name), `coop.ps1 times the ${name}`);
  // The window mints its Warehouse token after the project file travels as
  // COOP_PROJECT_YML (warehouse_mcp.py's launcher_project_yml reads it), as the
  // terminal launch does.
  const desktopFn = coopPs.split("function Invoke-CoopDesktop {")[1];
  assert.ok(desktopFn.indexOf("Set-CoopProjectYmlEnv") > 0, "the window exports the project file");
  assert.ok(desktopFn.indexOf("Set-CoopProjectYmlEnv") < desktopFn.indexOf("Get-CoopFabricMcpToken"), "the window exports the project file before it mints the token");
  // The launch asks Pi's version once, and the standards refresh runs beside the other checks.
  assert.equal((common.match(/-PiVersion \(Get-CoopLaunchPiVersion\)\) \{ return \$true \}/g) || []).length, 2, "both setup checks share the launch's one `pi --version`");
  assert.equal((coopPs.match(/Invoke-CoopScript \(Join-Path \$script:CoopRoot 'scripts\\(sync|install)\.ps1'\)[^\n]*\r?\n    Reset-CoopLaunchPiVersion/g) || []).length, 2, "the setup that can move Pi makes the launch ask its version again");
  assert.match(coopPs, /\$standardsRefresh = Start-CoopStandardsRefresh[\s\S]*Invoke-CoopLaunchPreflight[\s\S]*Wait-CoopStandardsRefresh \$standardsRefresh[\s\S]*Write-CoopStandardsPlaceNote/, "the refresh starts first and is awaited where it always ran");
  // auto-update.ps1 writes the record around the installer and always removes it.
  const auto = readFileSync(join(ROOT, "scripts", "auto-update.ps1"), "utf8");
  assert.match(auto, /\$updating = Join-Path \$machine 'updating\.json'[\s\S]*try \{\s+\$p = Start-Process[\s\S]*\} finally \{\s+Remove-Item -LiteralPath \$updating/);
  // main.mjs checks before anything else in the packaged bootstrap and quits.
  const main = readFileSync(join(ROOT, "desktop", "main.mjs"), "utf8");
  const boot = main.split("async function bootstrap() {")[1];
  assert.ok(boot.indexOf("updateInProgress()") < boot.indexOf("findCoop("), "the update check runs first");
  // The upgrade's uninstaller keeps Electron's files and app.asar so coop.exe can start meanwhile.
  const nsh = readFileSync(join(ROOT, "desktop", "installer", "resources", "installer.nsh"), "utf8");
  const remove = nsh.split("!macro customRemoveFiles")[1].split("!macroend")[0];
  assert.match(remove, /\$R8 == "locales"[\s\S]*\.dll[\s\S]*\.pak[\s\S]*keeping \$R8/);
  assert.match(nsh.split("!macro coopRemoveResources")[1].split("!macroend")[0], /\$R6 != "app\.asar"/);
});

// --- runtime packs (faster updates) -------------------------------------------------
await check("packs: each runtime folder is one pack with a content id; packs.nsh lists them; only coop-runtime.json rides in the app archive", async () => {
  const temp = mkdtempSync(join(tmpdir(), "coop-packs-"));
  try {
    const runtime = join(temp, "runtime");
    mkdirSync(join(runtime, "az", "bin"), { recursive: true });
    mkdirSync(join(runtime, "python-wheels"), { recursive: true });
    writeFileSync(join(runtime, "az", "bin", "az.cmd"), "@echo az\r\n");
    writeFileSync(join(runtime, "az", "b.txt"), "b");
    writeFileSync(join(runtime, "python-wheels", "x-1.0-py3-none-any.whl"), "w");
    writeFileSync(join(runtime, "coop-runtime.json"), JSON.stringify({ schema: 1, node: { dir: "node" } }));
    assert.deepEqual(listFiles(join(runtime, "az")), ["b.txt", "bin/az.cmd"]);
    const a = packIdentity(join(runtime, "az"));
    assert.match(a.id, /^[0-9a-f]{16}$/);
    assert.equal(a.files, 2);
    assert.equal(a.check, PACK_CHECKS.az);
    // Same content, same id (a release that moved no pin keeps the folder); any change, a new id.
    assert.equal(packIdentity(join(runtime, "az")).id, a.id);
    writeFileSync(join(runtime, "az", "b.txt"), "c");
    assert.notEqual(packIdentity(join(runtime, "az")).id, a.id);
    // A folder with no known check file uses its first file.
    assert.equal(packIdentity(join(runtime, "python-wheels")).check, "x-1.0-py3-none-any.whl");
    assert.throws(() => packName("bad name"), /pack name/);
    const packed = [];
    const nsh = join(temp, "packs.nsh");
    const packs = await stagePacks({ runtimeDir: runtime, packsDir: join(temp, "packs"), nshFile: nsh, pack: async (file, dir) => { packed.push([file, dir]); writeFileSync(file, "7z"); } });
    assert.deepEqual(packs.map((p) => p.dir), ["az", "python-wheels"]);
    assert.deepEqual(packed.map(([, dir]) => dir), [join(runtime, "az"), join(runtime, "python-wheels")]);
    const marker = JSON.parse(readFileSync(join(runtime, "coop-runtime.json"), "utf8"));
    assert.equal(marker.node.dir, "node", "the marker keeps what it had");
    assert.deepEqual(marker.packs.map((p) => [p.dir, p.id, p.files, p.check]), packs.map((p) => [p.dir, p.id, p.files, p.check]));
    const text = readFileSync(nsh, "utf8");
    assert.equal(text, packsNsh(packs));
    assert.match(text, /!macro coopUnpackRuntime\r\n  !insertmacro coopPack "az" "[0-9a-f]{16}" "2" "bin\\az\.cmd" "[^"]+az\.7z"\r\n/);
    assert.match(text, /!macro coopIsPack NAME OUT[\s\S]*\$\{if\} \$\{NAME\} == "python-wheels"/);
    // The runtime folder stays whole for the CI steps that run the staged Pi.
    assert.ok(existsSync(join(runtime, "az", "bin", "az.cmd")));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  const nsh = readFileSync(join(ROOT, "desktop", "installer", "resources", "installer.nsh"), "utf8");
  // packs.nsh is required (a build without it stops), and unpacked before the machine step.
  assert.match(nsh, /^!include "packs\.nsh"$/m);
  const customInstall = nsh.split("!macro customInstall")[1].split("!macroend")[0];
  assert.ok(customInstall.indexOf("!insertmacro coopUnpackRuntime") > 0 && customInstall.indexOf("!insertmacro coopUnpackRuntime") < customInstall.indexOf("machine-install.ps1"), "the packs are in place before machine-install.ps1 runs the ODBC installers");
  assert.match(customInstall, /\$coopPackFailed == "yes"[\s\S]*SetErrorLevel 4/);
  // A pack is kept only when its marker names this build's id and its check file is there; the marker is written after the unpack.
  const pack = nsh.split("!macro coopPack DIR ID FILES CHECK FILE")[1].split("!macroend")[0];
  assert.match(pack, /\\\.coop-pack"[\s\S]*\$\{CHECK\}"[\s\S]*\$\{if\} \$R6 == "\$\{ID\}"/);
  assert.match(pack, /RMDir \/r "\$INSTDIR\\resources\\runtime\\\$\{DIR\}"[\s\S]*Nsis7z::Extract[\s\S]*FileWrite \$R5 "\$\{ID\}"/);
  assert.match(pack, /SetCompress off[\s\S]*File "\/oname=\$PLUGINSDIR\\coop-pack\.7z" "\$\{FILE\}"/);
  // An upgrade's uninstaller keeps marked runtime folders (and coop.exe); a real uninstall removes the folder whole.
  const remove = nsh.split("!macro customRemoveFiles")[1].split("!macroend")[0];
  assert.match(remove, /\$\{if\} \$\{isUpdated\}[\s\S]*\$R8 == "resources"[\s\S]*coopRemoveResources[\s\S]*\$\{else\}\s+RMDir \/r \$INSTDIR/);
  const keep = nsh.split("!macro coopRemoveResources")[1].split("!macroend")[0];
  assert.match(keep, /\$R6 == "runtime"[\s\S]*\\\.coop-pack"[\s\S]*keeping/);
});

// --- the bundled runtime (D1d) ----------------------------------------------------
await check("runtime: the manifest pins the nodejs.org win-x64 zip by version and SHA-256", () => {
  const node = nodeDownload(MANIFEST);
  assert.equal(node.version, MANIFEST.desktop.node.version);
  assert.equal(node.url, `https://nodejs.org/dist/v${node.version}/node-v${node.version}-win-x64.zip`);
  assert.equal(node.file, `node-v${node.version}-win-x64.zip`);
  assert.match(node.sha256, /^[0-9a-f]{64}$/);
  // The bundled Node satisfies the terminal's own floor.
  assert.ok(node.version.localeCompare(MANIFEST.node.min, undefined, { numeric: true }) >= 0, `bundled ${node.version} >= node.min ${MANIFEST.node.min}`);
  assert.throws(() => nodeDownload({ desktop: {} }), /desktop\.node/);
  assert.throws(() => nodeDownload({ desktop: { node: { version: "22.19.0", sha256: "short" } } }), /desktop\.node/);
});

await check("runtime: only the Node zip's PowerShell shims are dropped (PowerShell must reach npm.cmd)", () => {
  assert.deepEqual(NODE_SHIMS_DROPPED, ["npm.ps1", "npx.ps1"]);
});

await check("runtime: pruning drops declarations, source maps and dist-types, keeps sources, JavaScript and licenses", () => {
  for (const [name, dir] of [["index.d.ts", false], ["index.d.mts", false], ["index.d.cts", false], ["index.js.map", false], ["styles.css.map", false], ["dist-types", true]]) {
    assert.ok(prunable(name, dir), `${name} is pruned`);
  }
  for (const [name, dir] of [["index.ts", false], ["index.js", false], ["index.mjs", false], ["package.json", false], ["LICENSE", false], ["README.md", false], ["SKILL.md", false], ["types.d.ts.txt", false], ["dist", true], ["types", true], ["dist-types", false], ["src", true]]) {
    assert.ok(!prunable(name, dir), `${name} stays`);
  }
  const tree = mkdtempSync(join(tmpdir(), "coop-prune-"));
  try {
    const pkg = join(tree, "node_modules", "@aws-sdk", "client");
    mkdirSync(join(pkg, "dist-types", "deep", "deeper"), { recursive: true });
    mkdirSync(join(pkg, "dist-cjs"), { recursive: true });
    mkdirSync(join(tree, "node_modules", "ext", "src"), { recursive: true });
    writeFileSync(join(pkg, "dist-types", "deep", "deeper", "x.d.ts"), "");
    writeFileSync(join(pkg, "dist-cjs", "index.js"), "");
    writeFileSync(join(pkg, "dist-cjs", "index.js.map"), "");
    writeFileSync(join(pkg, "dist-cjs", "index.d.ts"), "");
    writeFileSync(join(pkg, "package.json"), "{}");
    writeFileSync(join(tree, "node_modules", "ext", "src", "index.ts"), "");
    writeFileSync(join(tree, "node_modules", "ext", "README.md"), "");
    const before = longestPath(join(tree, "node_modules"));
    assert.equal(before.path, "@aws-sdk/client/dist-types/deep/deeper/x.d.ts");
    const removed = pruneTree(join(tree, "node_modules"));
    assert.deepEqual(removed, { files: 2, dirs: 1 });
    assert.ok(!existsSync(join(pkg, "dist-types")) && !existsSync(join(pkg, "dist-cjs", "index.js.map")) && !existsSync(join(pkg, "dist-cjs", "index.d.ts")));
    assert.ok(existsSync(join(pkg, "dist-cjs", "index.js")) && existsSync(join(pkg, "package.json")) && existsSync(join(tree, "node_modules", "ext", "src", "index.ts")) && existsSync(join(tree, "node_modules", "ext", "README.md")));
    const after = longestPath(join(tree, "node_modules"));
    assert.equal(after.path, "@aws-sdk/client/dist-cjs/index.js");
    assert.equal(after.length, after.path.length);
    assert.deepEqual(longestPath(join(tree, "missing")), { length: 0, path: "" });
    assert.deepEqual(pruneTree(join(tree, "missing")), { files: 0, dirs: 0 });
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

await check("runtime: the bundled prefix holds the manifest's Pi and every npm tool at its pin", () => {
  const specs = prefixPackages(MANIFEST);
  assert.equal(specs[0], `${MANIFEST.pi.package}@${MANIFEST.pi.version}`);
  for (const [name, pin] of Object.entries(MANIFEST.npm_tools)) assert.ok(specs.includes(`${name}@${pin}`), `${name}@${pin}`);
  assert.equal(specs.length, 1 + Object.keys(MANIFEST.npm_tools).length);
});

await check("runtime: the marker lib/common.ps1 reads names the folders, the pins and the lock", () => {
  const marker = runtimeMarker({ manifest: MANIFEST, version: "0.30.0", lockSha256: "ab".repeat(32) });
  assert.deepEqual(marker, {
    schema: 1,
    coop: "0.30.0",
    node: { version: MANIFEST.desktop.node.version, dir: "node" },
    npm: { prefix: "npm" },
    pi: MANIFEST.pi.version,
    extensions: { dir: "extensions", lockSha256: "ab".repeat(32) },
    git: { version: MANIFEST.desktop.git.version, dir: "git" },
    python: { version: MANIFEST.desktop.python.version, dir: "python", wheels: "python-wheels" },
    azureCli: { version: MANIFEST.desktop.azure_cli.version, dir: "az" },
    odbc: { version: MANIFEST.desktop.odbc.version, dir: "installers", msi: "msodbcsql.msi", vcRedist: "VC_redist.x64.exe", vcRedistVersion: MANIFEST.desktop.vc_redist.version },
  });
});

// --- everything else a teammate needs (D1k) ---------------------------------------
await check("runtime: Git, Python, the Azure CLI, ODBC 18 and its VC++ runtime come from their publishers, pinned by SHA-256", () => {
  const items = bundledDownloads(MANIFEST);
  assert.deepEqual(items.map((i) => i.key), ["git", "python", "azure_cli", "odbc", "vc_redist"]);
  for (const item of items) {
    assert.match(item.sha256, /^[0-9a-f]{64}$/, `${item.key} sha256`);
    assert.ok(DOWNLOAD_HOSTS.includes(new URL(item.url).hostname), `${item.key} from ${item.url}`);
    assert.ok(item.url.startsWith("https://"), item.url);
  }
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.equal(by.git.url, `https://github.com/git-for-windows/git/releases/download/${gitForWindowsTag(MANIFEST.desktop.git.version)}/MinGit-${MANIFEST.desktop.git.version}-64-bit.zip`);
  // A Git for Windows re-release (`2.56.0(4)`) carries its fourth part in the pin.
  assert.equal(gitForWindowsTag("2.56.0"), "v2.56.0.windows.1");
  assert.equal(gitForWindowsTag("2.56.0.4"), "v2.56.0.windows.4");
  assert.equal(bundledDownloads({ ...MANIFEST, desktop: { ...MANIFEST.desktop, git: { version: "2.56.0.4", sha256: "ab".repeat(32) } } }).find((i) => i.key === "git").url,
    "https://github.com/git-for-windows/git/releases/download/v2.56.0.windows.4/MinGit-2.56.0.4-64-bit.zip");
  assert.equal(by.python.url, `https://api.nuget.org/v3-flatcontainer/python/${MANIFEST.desktop.python.version}/python.${MANIFEST.desktop.python.version}.nupkg`);
  assert.equal(by.python.from, "tools");
  // The Fabric CLI needs 3.10-3.13.
  assert.match(MANIFEST.desktop.python.version, /^3\.(10|11|12|13)\./);
  // The Azure CLI zip's Scripts\ carries Python Fabric's fab.exe: dropped.
  assert.deepEqual(by.azure_cli.drop, ["Scripts"]);
  assert.equal(by.odbc.name, "msodbcsql.msi");
  assert.equal(by.vc_redist.name, "VC_redist.x64.exe");
  assert.throws(() => bundledDownloads({ desktop: { ...MANIFEST.desktop, git: undefined } }), /desktop\.git/);
  assert.throws(() => bundledDownloads({ desktop: { ...MANIFEST.desktop, python: { version: "3.14.0", sha256: "ab".repeat(32) } } }), /desktop\.python/);
  assert.throws(() => bundledDownloads({ desktop: { ...MANIFEST.desktop, odbc: { ...MANIFEST.desktop.odbc, url: "https://example.com/msodbcsql.msi" } } }), /desktop\.odbc\.url/);
  assert.throws(() => bundledDownloads({ desktop: { ...MANIFEST.desktop, vc_redist: { ...MANIFEST.desktop.vc_redist, url: "http://download.microsoft.com/x.exe" } } }), /desktop\.vc_redist\.url/);
});

await check("runtime: the wheel folder must hold every manifest Python tool at its pin; pipx runs through a .cmd", () => {
  const specs = pythonToolSpecs(MANIFEST);
  for (const [name, pin] of Object.entries(MANIFEST.python_tools)) assert.ok(specs.includes(`${name}==${pin}`), `${name}==${pin}`);
  // wheel names built from the manifest pins, so a pin bump never leaves a stale literal here
  const pin = (name) => MANIFEST.python_tools[name];
  const wheel = (name, tail = "py3-none-any") => `${name.replace(/-/g, "_")}-${pin(name)}-${tail}.whl`;
  const files = [wheel("coop-data-doc"), wheel("coop-schema-compare"), wheel("coop-sql-source-control"), wheel("ms-fabric-cli"), wheel("pyodbc", "cp313-cp313-win_amd64"), wheel("fabric-cicd")];
  for (const name of ["coop-data-doc", "coop-schema-compare", "coop-sql-source-control", "ms-fabric-cli", "pyodbc"]) assert.ok(hasWheel(files, name, pin(name)), name);
  assert.ok(!hasWheel(files, "pyodbc", "0.0.1"));
  assert.ok(!hasWheel([`coop-data-doc-${pin("coop-data-doc")}.tar.gz`], "coop-data-doc", pin("coop-data-doc")));
  assert.equal(PIPX_SHIM, '@"%~dp0..\\python.exe" -m pipx %*\r\n');
});

await check("runtime: a Python tool that is not on PyPI (sqlsc) comes from its GitHub release, anonymously or by token, hash-checked, fail closed", async () => {
  const sources = pythonToolSources(MANIFEST);
  const sqlsc = sources.find((s) => s.name === "coop-sql-source-control");
  assert.ok(sqlsc, "coop-sql-source-control has a source");
  assert.equal(sqlsc.version, MANIFEST.python_tools["coop-sql-source-control"]);
  assert.equal(sqlsc.repo, "kabukisensei/coop-sql-source-control");
  assert.equal(sqlsc.tag, `v${sqlsc.version}`);
  assert.ok(hasWheel([sqlsc.file], sqlsc.name, sqlsc.version), "the asset is the pinned wheel");
  assert.equal(sqlsc.tokenEnv, "COOP_SQLSC_TOKEN");
  assert.throws(() => pythonToolSources({ python_tools: {}, python_tool_sources: { x: { github_release: "a/b", tag: "v1", asset: "x-1-py3-none-any.whl", sha256: "0".repeat(64), token_env: "T" } } }), /no python_tools pin/);
  assert.throws(() => pythonToolSources({ python_tools: { x: "2" }, python_tool_sources: { x: { github_release: "a/b", tag: "v2", asset: "x-1-py3-none-any.whl", sha256: "0".repeat(64), token_env: "T" } } }), /must be the x 2 wheel/);
  assert.throws(() => pythonToolSources({ python_tools: { x: "1" }, python_tool_sources: { x: { github_release: "https://github.com/a/b", tag: "v1", asset: "x-1-py3-none-any.whl", sha256: "0".repeat(64), token_env: "T" } } }), /owner\/repo/);
  const cache = mkdtempSync(join(tmpdir(), "coop-sqlsc-wheel-"));
  const bytes = Buffer.from("not really a wheel");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const source = { ...sqlsc, sha256: sha };
  const calls = [];
  let isPublic = false;
  const fetchImpl = async (url, init) => {
    calls.push({ url, accept: init.headers.Accept, auth: init.headers.Authorization });
    if (url === sourcedWheelUrl(sqlsc)) return isPublic ? { ok: true, status: 200, arrayBuffer: async () => bytes } : { ok: false, status: 404 };
    if (url.startsWith("https://api.github.com/repos/kabukisensei/coop-sql-source-control/releases/tags/v")) {
      return { ok: true, status: 200, json: async () => ({ assets: [{ name: "other.whl", url: "https://api.github.com/x" }, { name: sqlsc.file, url: "https://api.github.com/repos/kabukisensei/coop-sql-source-control/releases/assets/1" }] }) };
    }
    if (url.endsWith("/assets/1")) return { ok: true, status: 200, arrayBuffer: async () => bytes };
    return { ok: false, status: 404 };
  };
  assert.equal(sourcedWheelUrl(sqlsc), `https://github.com/kabukisensei/coop-sql-source-control/releases/download/${sqlsc.tag}/${sqlsc.file}`);
  await assert.rejects(() => fetchSourcedWheel(source, cache, { env: {}, fetchImpl }), /HTTP 404 \(a private repository needs a token in COOP_SQLSC_TOKEN\)/);
  assert.equal(calls.length, 1, "no token: one anonymous try at the public URL, no API call");
  assert.equal(calls[0].auth, undefined);
  calls.length = 0;
  const got = await fetchSourcedWheel(source, cache, { env: { COOP_SQLSC_TOKEN: "tok" }, fetchImpl });
  assert.equal(got, join(cache, sqlsc.file));
  assert.deepEqual(readFileSync(got), bytes);
  assert.equal(calls[0].accept, "application/vnd.github+json");
  assert.equal(calls[1].accept, "application/octet-stream");
  assert.ok(calls.every((c) => c.auth === "Bearer tok"));
  calls.length = 0;
  await fetchSourcedWheel(source, cache, { env: {}, fetchImpl });
  assert.equal(calls.length, 0, "a verified cached wheel needs no token and no download");
  rmSync(got, { force: true });
  isPublic = true;
  const anon = await fetchSourcedWheel(source, cache, { env: {}, fetchImpl });
  assert.deepEqual(readFileSync(anon), bytes);
  assert.equal(calls.length, 1, "a public release: one anonymous download");
  assert.equal(calls[0].auth, undefined);
  const wrong = { ...source, sha256: "1".repeat(64) };
  rmSync(join(cache, wrong.file), { force: true });
  await assert.rejects(() => fetchSourcedWheel(wrong, cache, { env: { COOP_SQLSC_TOKEN: "tok" }, fetchImpl }), /does not match/);
  assert.ok(!existsSync(join(cache, wrong.file)), "a wheel with the wrong hash is not kept");
  await assert.rejects(() => fetchSourcedWheel({ ...source, tag: "v9.9.9" }, cache, { env: { COOP_SQLSC_TOKEN: "tok" }, fetchImpl: async () => ({ ok: false, status: 404 }) }), /HTTP 404/);
  await assert.rejects(() => fetchSourcedWheel({ ...source, tag: "v9.9.9" }, cache, { env: {}, fetchImpl: async () => ({ ok: false, status: 500 }) }), /HTTP 500$/);
});

await check("snapshot: coop's own files ship, the development-only ones do not", () => {
  for (const file of ["bin/coop.ps1", "bin/coop.cmd", "lib/common.ps1", "scripts/install.ps1", "config/release-manifest.json", "config/extensions-lock.json", "docs/guardrails.md", "skills/coop-workflow/SKILL.md", "extensions/coop-tools/index.ts", "themes/coop.ico", "vibes/x.txt", "VERSION", "README.md", ".coop/project.example.yml", "Install coop.cmd"]) {
    assert.ok(snapshotIncludes(file), `${file} ships`);
  }
  for (const file of ["tests/run.sh", "tests/fixtures/_common.ps1", "desktop/main.mjs", "desktop/installer/electron-builder.cjs", ".github/workflows/ci.yml", "docs/history/old-plan.md", "acceptance/x.md", ".gitignore", ".gitattributes", ".coop/project.yml"]) {
    assert.ok(!snapshotIncludes(file), `${file} stays out`);
  }
  // Windows separators are the same decision.
  assert.ok(!snapshotIncludes("tests\\run.sh") && snapshotIncludes("bin\\coop.ps1"));
});

await check("electron-builder: the September fuse policy (run-as-node off, asar integrity on, asar only)", () => {
  assert.deepEqual(config.electronFuses, {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    grantFileProtocolExtraPrivileges: false,
  });
});

await check("desktop/installer pins electron-builder with a lockfile and no other dependency", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "desktop", "installer", "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.devDependencies), ["electron-builder"]);
  assert.match(pkg.devDependencies["electron-builder"], /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.dependencies, undefined);
  const lock = JSON.parse(readFileSync(join(ROOT, "desktop", "installer", "package-lock.json"), "utf8"));
  assert.equal(lock.packages["node_modules/electron-builder"].version, pkg.devDependencies["electron-builder"]);
});

// --- the staged app -----------------------------------------------------------------
await check("stage: every module the window imports, the vibes, the splash and the icon ship", () => {
  const entries = stageEntries(ROOT);
  for (const entry of entries) assert.ok(existsSync(join(ROOT, entry)), `${entry} exists`);
  assert.ok(entries.includes("desktop/main.mjs") && entries.includes("desktop/preload.cjs") && entries.includes("desktop/lib/") && entries.includes("desktop/renderer/") && entries.includes("desktop/companion/"));
  assert.ok(entries.includes("desktop/scripts/pdf-text.mjs"));
  assert.ok(entries.includes("vibes/") && entries.includes("themes/coop.ico") && entries.includes("extensions/coop-powerline/assets/splash.ansi"));
  // Every `../../lib/<x>.mjs` and `../lib/<x>.mjs` import under desktop/ is staged.
  const imports = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (statSync(file).isDirectory()) { if (name !== "installer" && name !== "scripts") walk(file); continue; }
      if (!/\.(mjs|cjs)$/.test(name)) continue;
      for (const match of readFileSync(file, "utf8").matchAll(/from "(\.\.\/)+lib\/([^"]+)"/g)) imports.add(`lib/${match[2]}`);
    }
  };
  walk(join(ROOT, "desktop"));
  assert.ok(imports.size >= 3, `found ${imports.size} lib imports`);
  for (const file of imports) assert.ok(entries.includes(file), `${file} is staged`);
  // No test, fixture or installer tooling ships.
  assert.ok(!entries.some((entry) => /tests|installer|record-fixture|runtime-lock/.test(entry)));
});

await check("stage: package.json carries the window's version and pdf.js; Electron is dropped after npm ci", () => {
  const version = readVersion(ROOT);
  assert.match(version, /^\d+\.\d+\.\d+/);
  const staged = stagePackage({ version, manifest: MANIFEST });
  assert.equal(staged.version, version);
  assert.equal(staged.main, "desktop/main.mjs");
  assert.equal(staged.type, "module");
  assert.deepEqual(staged.dependencies, { electron: MANIFEST.desktop.electron, "pdfjs-dist": MANIFEST.desktop.pdfjs });
  const shipped = shippedPackage(staged);
  assert.deepEqual(shipped.dependencies, { "pdfjs-dist": MANIFEST.desktop.pdfjs });
  assert.equal(shipped.version, version);
});

await check("a .cmd through the shell is quoted, so a checkout path with a space still builds", () => {
  const npm = "C:\\Users\\Aaron J\\coop-agent\\node_modules\\.bin\\npm.cmd";
  assert.deepEqual(shellInvocation(npm, ["ci", "--prefix", "C:\\Stage Dir"], "win32"), { command: `"${npm}"`, args: ["ci", "--prefix", '"C:\\Stage Dir"'], shell: true });
  assert.deepEqual(shellInvocation("npm.cmd", ["ci"], "win32"), { command: "npm.cmd", args: ["ci"], shell: true });
  assert.deepEqual(shellInvocation("C:\\Program Files\\node.exe", ["-v"], "win32"), { command: "C:\\Program Files\\node.exe", args: ["-v"], shell: false }, "no shell, no quoting: spawn passes the path whole");
  assert.deepEqual(shellInvocation("/opt/a b/npm.cmd", ["ci"], "linux"), { command: "/opt/a b/npm.cmd", args: ["ci"], shell: false });
});

await check("stage --no-install writes the files at their checkout paths with the shipped package.json", () => {
  const stageDir = join(temp, "stage");
  const result = stage({ root: ROOT, stageDir, install: false });
  assert.equal(result.stageDir, stageDir);
  for (const entry of stageEntries(ROOT)) assert.ok(existsSync(join(stageDir, entry)), `${entry} staged`);
  const pkg = JSON.parse(readFileSync(join(stageDir, "package.json"), "utf8"));
  assert.equal(pkg.name, "coop-window");
  assert.deepEqual(pkg.dependencies, { "pdfjs-dist": MANIFEST.desktop.pdfjs });
  assert.ok(!existsSync(join(stageDir, "package-lock.json")));
  // Every relative import under the staged desktop/ and lib/ (modules and
  // JSON alike) resolves inside the stage: the asar has nothing else.
  const walk = (dir, files = []) => {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (statSync(file).isDirectory()) { if (name !== "renderer") walk(file, files); } else if (/\.(mjs|cjs)$/.test(name)) files.push(file);
    }
    return files;
  };
  let imports = 0;
  for (const file of [...walk(join(stageDir, "desktop")), ...walk(join(stageDir, "lib"))]) {
    for (const match of readFileSync(file, "utf8").matchAll(/from "(\.\.?\/[^"]+)"/g)) {
      imports += 1;
      assert.ok(existsSync(join(dirname(file), match[1])), `${relative(stageDir, file)} imports ${match[1]}, which is staged`);
    }
  }
  assert.ok(imports > 20, `checked ${imports} imports`);
  const vibes = readdirSync(join(stageDir, "vibes"));
  assert.ok(vibes.length > 0);
  assert.equal(relative(stageDir, join(stageDir, "themes", "coop.ico")).split(sep).join("/"), "themes/coop.ico");
});

// --- the acceptance script -----------------------------------------------------
await check("verify-installer refuses every host but an opted-in GitHub-hosted Windows runner", () => {
  assert.throws(() => assertDisposableInstallerHost({}, "linux"), /Windows only/);
  assert.throws(() => assertDisposableInstallerHost({ GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" }, "win32"), /COOP_INSTALLER_TEST=1/);
  assert.throws(() => assertDisposableInstallerHost({ GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "self-hosted", COOP_INSTALLER_TEST: "1" }, "win32"), /GitHub-hosted/);
  assert.doesNotThrow(() => assertDisposableInstallerHost({ GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", COOP_INSTALLER_TEST: "1" }, "win32"));
});

await check("verify-installer: NSIS gets /S /allusers (F3; /currentuser for an older release) then /D= or _?= last and unquoted", () => {
  const install = nsisInvocation("C:\\dist\\coop-window-0.38.0-win-x64.exe", "C:\\Program Files\\coop");
  assert.deepEqual(install.args, ["/S", "/allusers", "/D=C:\\Program Files\\coop"]);
  assert.equal(install.options.windowsVerbatimArguments, true);
  const uninstall = nsisInvocation("C:\\Program Files\\coop\\Uninstall coop.exe", "C:\\Program Files\\coop", { uninstall: true });
  assert.deepEqual(uninstall.args, ["/S", "/allusers", "_?=C:\\Program Files\\coop"]);
  const previous = nsisInvocation("C:\\prev\\coop-window-0.37.0-win-x64.exe", "C:\\Users\\me\\AppData\\Local\\Programs\\coop", { mode: "currentuser" });
  assert.deepEqual(previous.args, ["/S", "/currentuser", "/D=C:\\Users\\me\\AppData\\Local\\Programs\\coop"]);
  assert.throws(() => nsisInvocation("relative.exe", "C:\\x"), /invalid/);
  assert.throws(() => nsisInvocation("C:\\a.exe", "C:\\x\"y"), /invalid/);
  assert.throws(() => nsisInvocation("C:\\a.exe", "C:\\x", { mode: "everyone" }), /install mode/);
});

await check("verify-installer: the package's paths follow electron-builder's per-machine layout (F3), the per-user one for an older release", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local", APPDATA: "C:\\Users\\me\\AppData\\Roaming", USERPROFILE: "C:\\Users\\me", ProgramFiles: "C:\\Program Files", ProgramData: "C:\\ProgramData", Public: "C:\\Users\\Public" };
  const paths = packagePaths(env);
  assert.equal(paths.mode, "machine");
  assert.equal(paths.installDir, join("C:\\Program Files", "coop"));
  assert.equal(paths.exe, join("C:\\Program Files", "coop", "coop.exe"));
  assert.equal(paths.uninstaller, join("C:\\Program Files", "coop", "Uninstall coop.exe"));
  // D1m: the package's shortcut is plain "coop", for every account (F3).
  assert.equal(paths.startMenuShortcut, join("C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs", "coop.lnk"));
  assert.equal(paths.desktopShortcut, join("C:\\Users\\Public", "Desktop", "coop.lnk"));
  // The account's own files (a terminal install's, or an older package's first launch).
  assert.equal(paths.terminalShortcut, join("C:\\Users\\me", "Desktop", "coop (terminal).lnk"));
  assert.equal(paths.startMenuTerminalShortcut, join("C:\\Users\\me\\AppData\\Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "coop (terminal).lnk"));
  assert.equal(paths.launcherLink, join("C:\\Users\\me\\AppData\\Local", "coop", "bin", "coop.cmd"));
  assert.equal(paths.userDesktopShortcut, join("C:\\Users\\me", "Desktop", "coop.lnk"));
  assert.equal(paths.profileData, join("C:\\Users\\me", ".coop", "desktop", "data"));
  assert.equal(paths.electronAppData, join("C:\\Users\\me\\AppData\\Roaming", "coop"));
  // F3: the machine-wide pieces scripts/machine-install.ps1 writes.
  assert.equal(paths.machineShim, join("C:\\Program Files", "coop", "bin", "coop.cmd"));
  assert.equal(paths.machineBin, join("C:\\Program Files", "coop", "bin"));
  assert.equal(paths.machineMarker, join("C:\\Program Files", "coop", "resources", "runtime", "machine-install.json"));
  assert.equal(paths.autoUpdate, join("C:\\Program Files", "coop", "resources", "coop", "scripts", "auto-update.ps1"));
  assert.equal(paths.updateState, join("C:\\ProgramData", "coop", "update-state.json"));
  assert.equal(paths.dryRunState, join("C:\\ProgramData", "coop", "update-state.dry-run.json"));
  assert.equal(paths.updateLog, join("C:\\ProgramData", "coop", "logs", "update.log"));
  assert.equal(UPDATE_TASK, "coop update");
  // D1d: the runtime and the snapshot beside the asar.
  assert.equal(paths.runtime, join(paths.installDir, "resources", "runtime"));
  assert.equal(paths.nodeExe, join(paths.runtime, "node", "node.exe"));
  assert.equal(paths.piShim, join(paths.runtime, "npm", "pi.cmd"));
  assert.equal(paths.extensions, join(paths.runtime, "extensions"));
  assert.equal(paths.coopPs1, join(paths.installDir, "resources", "coop", "bin", "coop.ps1"));
  assert.equal(paths.coopCmd, join(paths.installDir, "resources", "coop", "bin", "coop.cmd"));
  // The 64-bit Program Files wins over a 32-bit process's view.
  assert.equal(packagePaths({ ...env, ProgramW6432: "C:\\Program Files", ProgramFiles: "C:\\Program Files (x86)" }).installDir, join("C:\\Program Files", "coop"));
  // The per-user layout of releases before F3 (the upgrade acceptance installs one first).
  const user = packagePaths(env, "user");
  assert.equal(user.mode, "user");
  assert.equal(user.installDir, join("C:\\Users\\me\\AppData\\Local", "Programs", "coop"));
  assert.equal(user.uninstaller, join(user.installDir, "Uninstall coop.exe"));
  assert.equal(user.startMenuShortcut, join("C:\\Users\\me\\AppData\\Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "coop.lnk"));
  assert.equal(user.desktopShortcut, join("C:\\Users\\me", "Desktop", "coop.lnk"));
  assert.equal(user.launcherLink, paths.launcherLink);
  // The machine PATH entry test behind the acceptance.
  assert.ok(pathHasEntry("C:\\Windows;C:\\Program Files\\coop\\bin\\;%SystemRoot%", "c:\\program files\\coop\\bin"));
  assert.ok(!pathHasEntry("C:\\Windows;C:\\Program Files\\coop;%SystemRoot%", "C:\\Program Files\\coop\\bin"));
});

await check("check-installer-report: publishes only the exe whose SHA-256 the passing report names (#277)", () => {
  const dir = join(temp, "release-installer");
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, "coop-window-9.9.9-win-x64.exe");
  writeFileSync(exe, "not really an installer");
  const sha = createHash("sha256").update(readFileSync(exe)).digest("hex");
  const report = { ok: true, installer: "coop-window-9.9.9-win-x64.exe", installerSha256: sha, version: "9.9.9", steps: [] };
  assert.deepEqual(verifiedInstaller(report, dir, "9.9.9"), { file: exe, sha256: sha, version: "9.9.9" });
  assert.throws(() => verifiedInstaller({ ...report, ok: false, error: "uninstall left the package installed" }, dir, "9.9.9"), /does not say ok: uninstall left/);
  assert.throws(() => verifiedInstaller({ ...report, installerSha256: "0".repeat(64) }, dir, "9.9.9"), /the acceptance passed on 0{64}/);
  assert.throws(() => verifiedInstaller({ ...report, version: "9.9.8" }, dir, "9.9.9"), /ran on version 9\.9\.8, this release is 9\.9\.9/);
  assert.throws(() => verifiedInstaller({ ...report, installerSha256: undefined }, dir, "9.9.9"), /no installer SHA-256/);
  assert.throws(() => verifiedInstaller(null, dir, "9.9.9"), /not an object/);
  writeFileSync(join(dir, "coop-window-9.9.9-other.exe"), "a second build");
  assert.throws(() => verifiedInstaller(report, dir, "9.9.9"), /expected one coop-window-\*\.exe .* found 2/);
});

await check("ci.yml: the upgrade acceptance installs the latest release, then this build over it (D1k)", () => {
  const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8").replace(/\r\n/g, "\n");
  const jobs = ci.split(/^  (?=[a-z-]+:\s*$)/m);
  const upgrade = jobs.find((job) => job.startsWith("installer-upgrade:"));
  const gate = jobs.find((job) => job.startsWith("gate:"));
  assert.ok(upgrade, "ci.yml has an installer-upgrade job");
  assert.match(upgrade, /needs: \[installer\]/);
  assert.match(upgrade, /COOP_INSTALLER_TEST: '1'/);
  assert.match(upgrade, /gh release download --repo "\$env:GITHUB_REPOSITORY" --pattern 'coop-window-\*\.exe' --pattern 'installer-acceptance\.json'/);
  assert.match(upgrade, /run: node desktop\/scripts\/verify-upgrade\.mjs --previous /);
  // F3: the acceptance runs auto-update.ps1's dry run against api.github.com; the token keeps the runner off the rate limit.
  const installerJob = jobs.find((job) => job.startsWith("installer:"));
  assert.match(installerJob, /GH_TOKEN: \$\{\{ github\.token \}\}\s+run: node desktop\/scripts\/verify-installer\.mjs/);
  assert.match(upgrade, /run: node desktop\/scripts\/verify-launch\.mjs /, "the shortcut is double-clicked and a window must open");
  assert.match(gate, /needs: \[[^\]]*\binstaller-upgrade\b/, "the gate needs the upgrade job");
  // verify-launch.mjs finds the picker by its window title; the page's <title> replaces the BrowserWindow one.
  const launch = readFileSync(join(ROOT, "desktop", "scripts", "verify-launch.mjs"), "utf8");
  const pickerTitle = /const PICKER_TITLE = "([^"]+)"/.exec(launch)[1];
  assert.match(readFileSync(join(ROOT, "desktop", "renderer", "picker.html"), "utf8"), new RegExp(`<title>${pickerTitle}</title>`), "picker.html carries the title the launch check waits for");
});

await check("verify-upgrade.mjs: from v0.38.0 the previous release is a machine install, so case A upgrades it in place", async () => {
  const { atLeastVersion } = await import(pathToFileURL(join(ROOT, "desktop", "scripts", "verify-upgrade.mjs")).href);
  assert.equal(atLeastVersion("0.37.0", "0.38.0"), false, "a per-user release installs for this account first");
  assert.equal(atLeastVersion("0.38.0", "0.38.0"), true);
  assert.equal(atLeastVersion("0.38.1", "0.38.0"), true);
  assert.equal(atLeastVersion("1.0.0", "0.38.0"), true);
  assert.equal(atLeastVersion("", "0.38.0"), false);
  const upgrade = readFileSync(join(ROOT, "desktop", "scripts", "verify-upgrade.mjs"), "utf8");
  assert.match(upgrade, /if \(!prevMachine\) \{\s+seconds = await install\(previous, user\.installDir, "currentuser"\)/);
  assert.match(upgrade, /seconds = await install\(previous, machine\.installDir, "allusers"\)/);
});

await check("release.yml: the tag build runs the acceptance on the release bytes and publishes only a verified exe (#277)", () => {
  // A Windows checkout may carry CRLF: normalise before matching line-anchored text.
  const release = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8").replace(/\r\n/g, "\n");
  const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8").replace(/\r\n/g, "\n");
  const jobs = release.split(/^  (?=[a-z-]+:\s*$)/m);
  const installer = jobs.find((job) => job.startsWith("installer:"));
  const publish = jobs.find((job) => job.startsWith("release:"));
  assert.ok(installer && publish, "release.yml has installer and release jobs");
  // The PR job's verifier step, same opt-in, same script, on the tag build.
  assert.match(installer, /COOP_INSTALLER_TEST: '1'/, "the tag installer job opts the disposable runner in");
  assert.match(installer, /run: node desktop\/scripts\/verify-installer\.mjs --output "\$env:RUNNER_TEMP\\installer-acceptance\.json"/, "the tag installer job runs the same verifier as ci.yml");
  assert.match(ci, /run: node desktop\/scripts\/verify-installer\.mjs --output "\$env:RUNNER_TEMP\\installer-acceptance\.json"/, "ci.yml still runs the verifier the same way");
  assert.doesNotMatch(installer, /continue-on-error/, "a failed acceptance fails the installer job");
  assert.match(installer, /if: always\(\)\s+with:\s+name: coop-window-installer-acceptance\s+path: \$\{\{ runner\.temp \}\}\/installer-acceptance\.json\s+if-no-files-found: error/, "the report is uploaded on success and failure");
  // The release job depends on the installer job, so a failed acceptance publishes nothing.
  assert.match(publish, /needs: \[installer, upgrade\]/, "release needs the installer and upgrade jobs");
  // The upgrade acceptance runs on a fresh runner: verify-upgrade.mjs refuses one
  // the installer job already installed coop on (the v0.38.8 tag run failed so).
  const upgradeJob = jobs.find((job) => job.startsWith("upgrade:"));
  assert.ok(upgradeJob, "release.yml has an upgrade job");
  assert.match(upgradeJob, /needs: \[installer\]\s+runs-on: windows-latest/, "the upgrade job has its own Windows runner");
  assert.match(upgradeJob, /name: coop-window-installer\s+path: \$\{\{ runner\.temp \}\}\/current/, "it tests the installer job's bytes");
  assert.match(upgradeJob, /verify-upgrade\.mjs/, "it runs the upgrade verifier");
  assert.doesNotMatch(installer, /verify-upgrade\.mjs/, "the installer job no longer runs the upgrade verifier after its own install cycle");
  assert.doesNotMatch(publish, /if: always\(\)|if: \$\{\{ always/, "release does not run past a failed installer job");
  assert.match(publish, /name: coop-window-installer-acceptance\s+path: installer/, "release downloads the report beside the exe");
  const order = [publish.indexOf("name: coop-window-installer\n"), publish.indexOf("check-installer-report.mjs installer/installer-acceptance.json installer"), publish.indexOf("Create GitHub Release")];
  assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], "download, then the report check, then publish");
  assert.match(publish, /files: \|\s+installer\/coop-window-\*\.exe\s+installer\/installer-acceptance\.json\s+fail_on_unmatched_files: true/, "the release carries the exe and its acceptance report");
  // The ancestry and VERSION guard is still the first step of the release job.
  assert.match(publish, /Refuse a tag that isn't VERSION or isn't on origin\/main/, "the tag guard stays");
  assert.ok(publish.indexOf("Refuse a tag that isn't VERSION") < publish.indexOf("Refuse an installer the acceptance did not pass on"), "tag guard runs before the installer check");
});

// --- taskbar identity ---------------------------------------------------------
await check("taskbar identity: the package's appId, an icon and a relaunch the shell can read", () => {
  assert.equal(APP_ID, config.appId, "windows and the installer's Start Menu shortcut share one id");
  const exe = "C:\\Users\\a\\AppData\\Local\\Programs\\coop\\coop.exe";
  assert.deepEqual(taskbarDetails({ packaged: true, execPath: exe, repo: "C:\\x\\resources\\app.asar", systemRoot: "C:\\Windows" }), {
    appId: APP_ID, appIconPath: exe, appIconIndex: 0, relaunchCommand: `"${exe}"`, relaunchDisplayName: "coop",
  }, "the package is its own icon and relaunch, never a path inside the asar");
  const terminal = taskbarDetails({ packaged: false, execPath: "C:\\r\\electron.exe", repo: "C:\\Users\\a\\coop-agent", systemRoot: "C:\\WINDOWS" });
  assert.equal(terminal.appId, APP_ID);
  assert.equal(terminal.appIconPath, "C:\\Users\\a\\coop-agent\\themes\\coop.ico", "the checkout's coop icon, not electron.exe's");
  assert.equal(terminal.relaunchCommand, '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "C:\\Users\\a\\coop-agent\\bin\\coop-desktop.ps1" desktop', "a pinned button starts the same launcher as the coop shortcut");
  assert.ok(!JSON.stringify(terminal).includes("electron.exe"), "nothing points at bare Electron");
});

rmSync(temp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
