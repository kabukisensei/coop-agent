// The packaged window (master plan D1c, D1d): the same desktop/ code, installed
// by the unsigned per-user installer under %LOCALAPPDATA%\Programs\coop, with
// coop itself inside: resources\coop is a snapshot of the repository and
// resources\runtime holds the pinned Node, Pi and extension tree (D1d), so the
// package needs no terminal install. Started from its shortcut it has no
// launch spec, so it runs the bundled `bin\coop.ps1 desktop --app <this exe>`
// in a console (a terminal coop on PATH or in %LOCALAPPDATA% only when the
// package carries none). coop.ps1 then does everything it does for the
// runtime-tree window (on the first launch the install itself, then the
// launch checks, the Warehouse token, the spec) and starts this exe again with
// the spec in its environment; that second process hands the spec to the
// first through Electron's single-instance lock, and the window opens.
import { existsSync, readFileSync } from "node:fs";
import { join, win32 } from "node:path";

/** Where the terminal's `coop install` puts its launcher (scripts/install.ps1, step 6). */
export function launcherPath(env = process.env) {
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "coop", "bin", "coop.cmd") : "";
}

/** The package's own coop (D1d): resources\coop\bin\coop.ps1, or "" when it carries none. */
export function bundledCoop(resourcesPath, exists = existsSync) {
  if (!resourcesPath) return "";
  const coop = join(resourcesPath, "coop", "bin", "coop.ps1");
  return exists(coop) ? coop : "";
}

/**
 * The coop to ask for a window: the package's own snapshot first (D1d), then
 * the terminal coop's launcher, `coop.cmd` on PATH, then the install's own
 * %LOCALAPPDATA%\coop\bin\coop.cmd (the order bin/coop-desktop.ps1 uses once
 * there is no sibling checkout). "" when there is no coop at all.
 */
export function findCoop(env = process.env, exists = existsSync, resourcesPath = "") {
  const bundled = bundledCoop(resourcesPath, exists);
  if (bundled) return bundled;
  const candidates = [];
  const path = env.PATH || env.Path || "";
  for (const dir of path.split(";")) {
    const clean = dir.trim().replace(/^"|"$/g, "");
    if (clean && !/[\0\r\n]/.test(clean)) candidates.push(join(clean, "coop.cmd"));
  }
  const launcher = launcherPath(env);
  if (launcher) candidates.push(launcher);
  return candidates.find((candidate) => exists(candidate)) || "";
}

// Fixed text: paths travel in environment variables, never in a command line.
// The console shows coop's launch checks (as the "coop (window)" shortcut does).
// Its stdin is NUL (the window has no console of its own to hand it), so the
// Read-Host below cannot hold it open on a failure: what it said survives in
// the launch log (COOP_BOOT_LOG, <profile>\desktop\launch.log) instead. coop's
// own lines go there from lib/common.ps1 (Coop-Emit appends every line to that
// file with the time), this script adds its start, any PowerShell error and the
// exit code, and coop.exe shows the tail in its box. No Start-Transcript: it
// held the file open, so nothing else could append (the dev VM, 2026-10-20),
// and it never saw coop's lines anyway (they are written to stderr).
const SCRIPT = [
  "$log = $env:COOP_BOOT_LOG",
  "function Boot-Log($t) { if ($log) { try { [System.IO.File]::AppendAllText($log, (Get-Date -Format 'HH:mm:ss') + ' console: ' + $t + \"`r`n\") } catch { } } }",
  "Boot-Log ('PowerShell ' + $PSVersionTable.PSVersion + ' as ' + $env:USERNAME + ': running coop desktop')",
  "Set-Location -LiteralPath $env:COOP_BOOT_CWD",
  "$code = 1",
  "try { & $env:COOP_BOOT_COOP desktop --app $env:COOP_BOOT_APP; $code = $LASTEXITCODE } catch { Boot-Log ('error: ' + $_.Exception.Message); $code = 1 }",
  "if ($null -eq $code) { $code = 0 }",
  "Boot-Log ('coop desktop exited ' + $code)",
  // A successful coop desktop calls exit 0, so $code is 0 and this console
  // ends on the next line. Read-Host stays only for a non-zero code (setup
  // still runs in this visible console; its stdin is NUL, and the launch log
  // keeps the lines). No -NoExit.
  "if ($code) { Read-Host 'Press Enter to close' }",
  "exit $code",
].join("; ");

/**
 * What the setup console said, for the error box: the lines of the launch log
 * since coop.exe last started a console, without coop.exe's own lines and the
 * transcript's header and footer, the last `max` of them.
 */
export function consoleTail(logText, max = 8) {
  const lines = String(logText || "").split(/\r?\n/);
  let start = 0;
  lines.forEach((line, i) => { if (/ coop\.exe .*: starting coop's setup console/.test(line)) start = i + 1; });
  // (The transcript header lines are an older build's; a log may still hold them.)
  const noise = /^(\*{5,}|Windows PowerShell transcript (start|end)|Start time:|End time:|Username:|RunAs User:|Configuration Name:|Machine:|Host Application:|Process ID:|PSVersion:|PSEdition:|PSCompatibleVersions:|BuildVersion:|CLRVersion:|WSManStackVersion:|PSRemotingProtocolVersion:|SerializationVersion:|Transcript started|Command start time:|PS>)/;
  const said = lines.slice(start).map((l) => l.trimEnd()).filter((l) => l && !/^\d{4}-\d\d-\d\dT[^ ]+ coop\.exe /.test(l) && !noise.test(l));
  return said.slice(-max);
}

function checkPath(name, value) {
  if (typeof value !== "string" || !win32.isAbsolute(value) || /[\0\r\n]/.test(value)) throw new Error(`${name} is not an absolute path`);
}

/**
 * The console process that asks the terminal coop to open this package's
 * window on a folder. Windows only; the caller spawns it and waits for its
 * exit (a new console appears because the packaged app has none).
 */
export function bootstrapProcess({ coop, app, cwd, log = "", status = "", env = process.env, systemRoot = env.SystemRoot }) {
  checkPath("coop", coop);
  checkPath("app", app);
  checkPath("cwd", cwd);
  checkPath("SystemRoot", systemRoot);
  if (log) checkPath("log", log);
  if (status) checkPath("status", status);
  const powershell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const bootEnv = { ...env, COOP_BOOT_COOP: coop, COOP_BOOT_APP: app, COOP_BOOT_CWD: cwd };
  if (log) bootEnv.COOP_BOOT_LOG = log; else delete bootEnv.COOP_BOOT_LOG;
  // The setup's progress file (lib/setup-status.mjs); a phase inherited from
  // another coop's console never carries over into this one.
  for (const key of ["COOP_BOOT_PHASE", "COOP_BOOT_STEP", "COOP_BOOT_STEPS"]) delete bootEnv[key];
  if (status) bootEnv.COOP_BOOT_STATUS = status; else delete bootEnv.COOP_BOOT_STATUS;
  return {
    command: powershell,
    args: ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")],
    options: { cwd, env: bootEnv, windowsHide: false, shell: false, stdio: "ignore" },
  };
}

/**
 * Where the package keeps the files its child processes read: electron-builder
 * leaves `asarUnpack` entries beside the asar, and plain node (which reads the
 * PDF text) cannot open an asar. "" entries mean the package lacks them.
 */
export function packagedPaths(resourcesPath, exists = existsSync) {
  const unpacked = join(resourcesPath, "app.asar.unpacked");
  const pdfjs = join(unpacked, "node_modules", "pdfjs-dist");
  const pdfScript = join(unpacked, "desktop", "scripts", "pdf-text.mjs");
  return {
    pdfjsDir: exists(join(pdfjs, "package.json")) ? pdfjs : "",
    pdfScript: exists(pdfScript) ? pdfScript : "",
  };
}

/**
 * What resources\runtime carries (D1d), from its coop-runtime.json: the Node
 * and Pi versions and whether the extension tree is there. null when the
 * package has no runtime (a D1c-era package) or the marker is unreadable.
 */
export function packagedRuntime(resourcesPath, { exists = existsSync, read = (file) => readFileSync(file, "utf8") } = {}) {
  if (!resourcesPath) return null;
  const dir = join(resourcesPath, "runtime");
  const marker = join(dir, "coop-runtime.json");
  if (!exists(marker)) return null;
  let info;
  try { info = JSON.parse(read(marker)); } catch { return null; }
  if (!info || info.schema !== 1 || !info.node || !info.npm) return null;
  const nodeExe = join(dir, String(info.node.dir || "node"), "node.exe");
  const prefix = join(dir, String(info.npm.prefix || "npm"));
  const extensions = info.extensions ? join(dir, String(info.extensions.dir || "extensions"), "node_modules") : "";
  return {
    node: exists(nodeExe) ? String(info.node.version || "") : "",
    pi: exists(join(prefix, "pi.cmd")) ? String(info.pi || "") : "",
    extensions: Boolean(extensions && exists(extensions)),
    coop: String(info.coop || ""),
  };
}

/** The folder named on the command line (`coop.exe <folder>`), else "". */
export function folderArgument(argv, exists = existsSync) {
  const rest = argv.filter((arg) => typeof arg === "string" && !arg.startsWith("--"));
  const folder = rest[rest.length - 1];
  return folder && win32.isAbsolute(folder) && !/[\0\r\n]/.test(folder) && exists(folder) ? folder : "";
}

/**
 * What `coop.exe --doctor` prints: one JSON line a script can read (the CI
 * job installs the package, runs this and uninstalls). Nothing is started.
 */
export function doctorReport({ version, packaged, execPath, env = process.env, resourcesPath = "" }) {
  const paths = packaged && resourcesPath ? packagedPaths(resourcesPath) : { pdfjsDir: "", pdfScript: "" };
  const resources = packaged ? resourcesPath : "";
  return {
    product: "coop window",
    version,
    packaged,
    exe: execPath,
    coop: findCoop(env, existsSync, resources),
    pdfjs: Boolean(paths.pdfjsDir),
    pdfScript: Boolean(paths.pdfScript),
    // D1d: the bundled runtime, or null for a package without one.
    runtime: packagedRuntime(resources),
  };
}

/**
 * An update installing over this package right now (scripts/auto-update.ps1
 * writes %ProgramData%\coop\updating.json around the installer): `{ version }`,
 * else null. A record older than `maxMinutes` is a run that was cut off. The
 * A shortcut clicked during an update then says so and waits instead of
 * looking uninstalled (a client VM, 2026-11-11).
 */
export function updateInProgress({ programData = process.env.ProgramData || "", exists = existsSync, read = (file) => readFileSync(file, "utf8"), now = Date.now(), maxMinutes = 90 } = {}) {
  if (programData) {
    const record = join(programData, "coop", "updating.json");
    if (exists(record)) {
      try {
        const info = JSON.parse(read(record));
        const started = Date.parse(String(info && info.started || ""));
        if (Number.isFinite(started) && now - started >= 0 && now - started < maxMinutes * 60000) {
          return { version: /^\d+\.\d+\.\d+$/.test(String(info.version || "")) ? String(info.version) : "" };
        }
      } catch { /* an unreadable record is no update */ }
    }
  }
  return null;
}

// The "coop is updating" window: Windows PowerShell from System32, so nothing
// in the install folder stays open while the installer replaces it. It waits
// for the update to finish, then starts coop.exe again with the same folder
// argument. Fixed text; paths travel in environment variables.
const UPDATE_WAIT_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "Add-Type -AssemblyName System.Drawing",
  "$record = Join-Path $env:ProgramData 'coop\\updating.json'",
  "$what = if ($env:COOP_WAIT_VERSION) { 'coop is updating to version ' + $env:COOP_WAIT_VERSION + '.' } else { 'coop is updating.' }",
  "$form = New-Object System.Windows.Forms.Form",
  "$form.Text = 'coop'; $form.Width = 440; $form.Height = 170; $form.StartPosition = 'CenterScreen'; $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false; $form.MinimizeBox = $true; $form.TopMost = $true",
  "$label = New-Object System.Windows.Forms.Label",
  "$label.Text = $what + ' It opens by itself when the update finishes, usually within a few minutes.'; $label.Left = 16; $label.Top = 16; $label.Width = 400; $label.Height = 44",
  "$bar = New-Object System.Windows.Forms.ProgressBar",
  "$bar.Style = 'Marquee'; $bar.MarqueeAnimationSpeed = 30; $bar.Left = 16; $bar.Top = 70; $bar.Width = 392; $bar.Height = 18",
  "$form.Controls.Add($label); $form.Controls.Add($bar)",
  "$start = Get-Date",
  "$timer = New-Object System.Windows.Forms.Timer",
  "$timer.Interval = 2000",
  "$timer.Add_Tick({ if (-not (Test-Path -LiteralPath $record)) { $timer.Stop(); Start-Sleep -Seconds 3; if ($env:COOP_WAIT_FOLDER) { Start-Process -FilePath $env:COOP_WAIT_EXE -ArgumentList ('\"' + $env:COOP_WAIT_FOLDER + '\"') } else { Start-Process -FilePath $env:COOP_WAIT_EXE }; $form.Close() } elseif (((Get-Date) - $start).TotalMinutes -gt 90) { $timer.Stop(); $label.Text = 'The update is taking longer than expected. Start coop again later; if it still does not open, tell your coop admin.'; $bar.Style = 'Blocks' } })",
  "$timer.Start()",
  "[void]$form.ShowDialog()",
].join("\n");

/** The PowerShell process that shows the "coop is updating" window (see above). Windows only. */
export function updateWaitProcess({ app, version = "", folder = "", env = process.env, systemRoot = env.SystemRoot }) {
  checkPath("app", app);
  checkPath("SystemRoot", systemRoot);
  if (folder) checkPath("folder", folder);
  const powershell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const waitEnv = { ...env, COOP_WAIT_EXE: app, COOP_WAIT_VERSION: /^\d+\.\d+\.\d+$/.test(version) ? version : "", COOP_WAIT_FOLDER: folder };
  return {
    command: powershell,
    args: ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(UPDATE_WAIT_SCRIPT, "utf16le").toString("base64")],
    options: { cwd: systemRoot, env: waitEnv, windowsHide: true, shell: false, stdio: "ignore", detached: true },
  };
}
