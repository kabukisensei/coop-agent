// Start the coop window in its own session and return.
//
// macOS and Linux only (bin/coop.ps1). PowerShell's Start-Process leaves the
// child in the terminal's session, so closing that terminal delivers SIGHUP
// and kills the window. Node's detached spawn calls setsid, which macOS does
// not ship as a command. Stdin is /dev/null. Stdout and stderr append to the
// launch log named by COOP_WINDOW_LOG. This process exits 0 once the child has
// started, and 1 (the reason on stderr) when it cannot.
import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";

const log = process.env.COOP_WINDOW_LOG;
const exe = process.argv[2];
const args = process.argv.slice(3);

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

if (!log || !exe) fail("missing the window executable or the launch log");

let fd;
try {
  mkdirSync(dirname(log), { recursive: true });
  fd = openSync(log, "a");
} catch (err) {
  fail(err && err.message ? err.message : String(err));
}

const env = { ...process.env };
delete env.COOP_WINDOW_LOG;

let settled = false;
const child = spawn(exe, args, {
  detached: true,
  stdio: ["ignore", fd, fd],
  cwd: process.cwd(),
  env,
});
// If neither event arrives, do not leave the launcher waiting.
const timer = setTimeout(() => {
  if (!settled) fail("the window process did not start");
}, 5000);

child.once("spawn", () => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  child.unref();
  process.exit(0);
});
child.once("error", (err) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  fail(err && err.message ? err.message : String(err));
});
