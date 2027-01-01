import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classify, parseState, probe } from './pi-rpc.mjs';

const warning = 'Warning: No models available. Use /login to log into a provider via OAuth or API key. See:\n  C:\\fixture\\docs\\providers.md\n  C:\\fixture\\docs\\models.md\n';
const state = { id: 'one', type: 'response', command: 'get_state', success: true,
  data: { isStreaming: false, sessionId: 'synthetic' } };

test('auth unavailable never excuses a broken startup', () => {
  const sample = { stderr: warning, readyMs: 1, code: 0 };
  assert.equal(classify(sample).auth, 'unavailable');
  for (const bad of [{ code: 1 }, { readyMs: undefined }, { stderr: `Cannot find module 'bundle-name'\n${warning}` }]) {
    assert.throws(() => classify({ ...sample, ...bad }));
  }
});

test('exact response, not first byte, unrelated event or error', () => {
  for (const bad of [{ id: 'two' }, { type: 'event' }, { command: 'prompt' }, { success: false }, { data: {} }]) {
    assert.throws(() => parseState(JSON.stringify({ ...state, ...bad }), 'one'));
  }
});

test('offline handshake, process failures, dependency preservation and link refusal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coop-rpc-test-'));
  const pkg = join(root, 'node_modules', 'pi');
  const entry = join(pkg, 'dist', 'bundle', 'cli.js');
  const homes = join(root, 'homes');
  mkdirSync(homes);
  mkdirSync(join(pkg, 'dist', 'bundle'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@earendil-works/pi-coding-agent',
    version: 'fixture', bin: { pi: 'dist/bundle/cli.js' } }));
  const dependency = join(root, 'node_modules', 'bundle-name');
  mkdirSync(dependency);
  writeFileSync(join(dependency, 'index.js'), 'module.exports = 1');
  const fixture = `
    if (!require('bundle-name') || process.env.TEST_SENTINEL || process.argv.includes('-p') ||
        !process.argv.includes('--offline') || !process.argv.includes('--no-mcp')) process.exit(3);
    process.stdin.once('data', b => {
      const req = JSON.parse(b);
      if (req.type !== 'get_state' || !req.id || req.message) process.exit(4);
      const record = JSON.stringify({...${JSON.stringify(state)}, id:req.id});
      process.stderr.write(${JSON.stringify(warning)});
      process.stdout.write(record.slice(0, 7));
      setTimeout(() => process.stdout.write(record.slice(7) + '\\r\\n'), 20);
    });`;
  writeFileSync(entry, fixture);
  process.env.TEST_SENTINEL = 'synthetic';
  for (let i = 0; i < 2; i++) {
    const result = await probe(pkg, 'fixture', homes);
    assert.equal(result.auth, 'unavailable');
    assert.ok(result.readyMs >= 20);
  }
  assert.equal(readdirSync(homes).length, 2);
  assert.equal(readFileSync(entry, 'utf8'), fixture);
  assert.equal(readFileSync(join(dependency, 'index.js'), 'utf8'), 'module.exports = 1');
  const link = join(root, 'redirect');
  symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(probe(pkg, 'fixture', join(link, 'homes')), /link or junction/);
  await assert.rejects(probe(join(link, 'node_modules', 'pi'), 'fixture', homes), /link or junction/);
  assert.equal(readdirSync(homes).length, 2);
  for (const source of ['process.exit(0)', 'process.exit(1)', 'console.log("invalid JSON")']) {
    writeFileSync(entry, source);
    await assert.rejects(probe(pkg, 'fixture', homes));
  }
  writeFileSync(entry, 'setInterval(() => {}, 1000)');
  await assert.rejects(probe(pkg, 'fixture', homes, 200), /deadline/);
});
