// Synthetic, standalone Pi only. No prompt, login, extension, MCP or model work.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function checkPath(path) {
  for (let p = resolve(path); ; p = dirname(p)) {
    if (lstatSync(p).isSymbolicLink()) throw Error('link or junction in benchmark path');
    if (p === dirname(p)) break;
  }
}

// Recognize only the complete pinned, signed-out diagnostic. A mixed failure
// (e.g. missing bundle-name followed by an auth warning) must never pass.
export function classify({ stderr, code, readyMs }) {
  const diagnostic = stderr.trim().replaceAll('\\', '/').replaceAll('\r\n', '\n');
  const signedOut = /^Warning: No models available\. Use \/login to log into a provider via OAuth or API key\. See:\n +[^\n]+\/docs\/providers\.md\n +[^\n]+\/docs\/models\.md$/.test(diagnostic);
  if (diagnostic && !signedOut) throw Error('unexpected diagnostic');
  if (code !== 0 || !Number.isFinite(readyMs) || readyMs < 0) throw Error('RPC unavailable');
  return { readyMs, auth: signedOut ? 'unavailable' : 'not tested' };
}

export function parseState(line, id) {
  const message = JSON.parse(line);
  if (message.type !== 'response' || message.id !== id || message.command !== 'get_state' ||
      message.success !== true || typeof message.data?.isStreaming !== 'boolean' ||
      typeof message.data?.sessionId !== 'string' || !message.data.sessionId) {
    throw Error('unexpected RPC response');
  }
}

export async function probe(pkg, version, home, deadline = 60000) {
  checkPath(pkg);
  checkPath(home);
  const manifest = join(pkg, 'package.json');
  const entry = join(pkg, 'dist', 'bundle', 'cli.js');
  checkPath(manifest);
  checkPath(entry);
  const meta = JSON.parse(readFileSync(manifest, 'utf8'));
  if (meta.name !== '@earendil-works/pi-coding-agent' || meta.version !== version || meta.bin?.pi !== 'dist/bundle/cli.js') {
    throw Error('unexpected Pi package');
  }
  // Exclusive creation: never reuse credentials or clear an existing directory.
  const root = join(home, randomUUID());
  mkdirSync(root);
  const env = { HOME: root, USERPROFILE: root, TEMP: root, TMP: root, TMPDIR: root,
    APPDATA: root, LOCALAPPDATA: root, PI_CODING_AGENT_DIR: join(root, 'agent'),
    PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const id = randomUUID();
  const start = performance.now();
  const child = spawn(process.execPath, [entry, '--mode', 'rpc', '--offline', '--no-session',
    '--no-mcp', '--no-extensions', '--no-context-files', '--no-tools'], { env, cwd: root, windowsHide: true });
  return new Promise((accept, reject) => {
    let pending = '', stderr = '', readyMs, failure;
    function fail(error) {
      failure ??= error;
      child.kill('SIGKILL');
    }
    const timer = setTimeout(() => fail(Error('RPC deadline exceeded')), deadline);
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.stderr.on('error', fail);
    child.stderr.setEncoding('utf8').on('data', text => {
      stderr += text;
      if (stderr.length > 8192) fail(Error('excess diagnostics'));
    });
    child.stdout.setEncoding('utf8').on('data', text => {
      pending += text;
      if (pending.length > 65536) return fail(Error('oversized response'));
      if (!pending.includes('\n')) return;
      try {
        if (readyMs !== undefined || !pending.endsWith('\n')) throw Error('extra RPC output');
        parseState(pending.slice(0, -1), id);
        readyMs = performance.now() - start;
        pending = '';
        child.stdin.end(); // EOF only after the correlated response; verify clean shutdown.
      } catch (error) { fail(error); }
    });
    child.on('close', code => {
      clearTimeout(timer);
      try {
        if (failure || pending) throw failure ?? Error('truncated RPC output');
        accept(classify({ stderr, code, readyMs }));
      } catch (error) { reject(error); }
    });
    child.stdin.write(JSON.stringify({ type: 'get_state', id }) + '\n');
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await probe(...process.argv.slice(2, 5))));
  } catch {
    console.error('Standalone Pi RPC probe failed (package, protocol, diagnostics, deadline or exit).');
    process.exitCode = 1;
  }
}
