// Change history (CW2), extended lane: what a write waits for. 600 real write
// calls through the bundled guardrails' tool_call and tool_result handlers, with
// the switch off and on, each to its own file (so no cache is warm); the
// per-write difference is the overhead the person can feel (the design's bar:
// under 10 ms at p95). Off runs no history code at all, so "on" carries every
// cost: the folder check, the path rules and the two reads. Then one file just
// under 5 MB (read twice on the tool path) and one excluded path (a .csv: never
// read). The recording itself runs after the result and is timed on its own.
// A shared CI runner can stall for a stretch (issue #668: a 27 ms p95 beside a
// 2.55 ms median). So the sample is fixed, never repeated, and read in 15 blocks of
// 40 consecutive writes: each block gives its own p95 overhead, and the bar is on
// the median of the 15. A stall spoils the blocks it falls in, not the median; a
// write path that really got slower, on every write or on one in ten, is slower in
// every block.
//   COOP_TEST_DIST=<bundled extensions> node tests/action-history-overhead.test.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), "coop-cw2-perf-")));
const HOME = join(root, "home");
Object.assign(process.env, { HOME, USERPROFILE: HOME, COOP_DIR: HOME, PI_CODING_AGENT_DIR: join(root, "agent"), COOP_ROOT: ROOT });
mkdirSync(join(HOME, ".coop"), { recursive: true });
mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
const repo = join(root, "client");
mkdirSync(join(repo, "docs"), { recursive: true });
mkdirSync(join(repo, "data"), { recursive: true });
spawnSync("git", ["init", "-q", repo]);

const cg = await import(pathToFileURL(`${process.env.COOP_TEST_DIST}/coop-guardrails.mjs`).href);
const lib = await import(pathToFileURL(join(ROOT, "lib", "action-history.mjs")).href);
const BLOCKS = 15;
const BLOCK = 40;
const N = BLOCKS * BLOCK;
const text = (i) => Array.from({ length: 120 }, (_, n) => `SELECT ${n} AS c${n}, '${i}' AS v; -- line ${n}`).join("\n");

function load(on) {
  // Every write here is a .md: history.paths "all" so each one is recorded (the cost measured is of recording).
  writeFileSync(join(HOME, ".coop", "config"), JSON.stringify({ features: { history: on }, history: { paths: "all" } }));
  const handlers = {};
  cg.default({ on: (ev, h) => { handlers[ev] = h; }, registerCommand() {}, exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
  return handlers;
}
const ctx = { cwd: repo, hasUI: true, ui: { confirm: async () => true, notify() {} }, sessionManager: { getSessionId: () => "perf" } };

// Off and on alternate write by write (two instances, each read its switch at
// load), so warm-up and machine noise fall on both alike.
async function run() {
  const handlers = { off: load(false), on: load(true) };
  const times = { off: [], on: [] };
  for (let i = 0; i < N + 20; i++) {
    for (const mode of i % 2 ? ["on", "off"] : ["off", "on"]) {
      const h = handlers[mode];
      const toolCallId = `${mode}-${i}`;
      const input = { path: `docs/perf-${mode}-${i}.md`, content: text(`${mode}-${i}`) };
      const t0 = performance.now();
      await h.tool_call({ toolName: "write", toolCallId, input }, ctx);
      const t1 = performance.now();
      writeFileSync(join(repo, input.path), input.content); // the tool itself, not timed
      const t2 = performance.now();
      await h.tool_result({ toolName: "write", toolCallId, input, content: [], isError: false }, ctx);
      const t3 = performance.now();
      if (i >= 20) times[mode].push((t1 - t0) + (t3 - t2)); // 20 warm-up writes
      await new Promise((r) => setImmediate(r));
    }
  }
  return times;
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

/** One write's handler time, off and on, `reps` times each: the medians. */
async function one(path, content, reps = 5) {
  const handlers = { off: load(false), on: load(true) };
  const times = { off: [], on: [] };
  for (let i = 0; i < reps; i++) {
    for (const mode of ["off", "on"]) {
      const h = handlers[mode];
      const toolCallId = `one-${mode}-${path}-${i}`;
      const input = { path, content };
      const t0 = performance.now();
      await h.tool_call({ toolName: "write", toolCallId, input }, ctx);
      const t1 = performance.now();
      writeFileSync(join(repo, path), content);
      const t2 = performance.now();
      await h.tool_result({ toolName: "write", toolCallId, input, content: [], isError: false }, ctx);
      times[mode].push((t1 - t0) + (performance.now() - t2));
      await cg.historySettled();
    }
  }
  return { off: pct(times.off, 50), on: pct(times.on, 50) };
}

const BAR_MS = 10;
const MEDIAN_BAR_MS = 5;
const { off, on } = await run();
// The measurement is of a recorder that records: every "on" write has its line.
await cg.historySettled();
const recorded = lib.readEntries(lib.storeFor(repo).store, { limit: Infinity }).filter((e) => e.session === "perf" && e.toolCallId.startsWith("on-"));
assert.equal(recorded.length, N + 20, "history on recorded every write");
assert.ok(recorded.every((e) => e.before && e.after && !e.excluded), "with its content");
const blockP95 = Array.from({ length: BLOCKS }, (_, b) => {
  const part = (xs) => xs.slice(b * BLOCK, (b + 1) * BLOCK);
  return pct(part(on), 95) - pct(part(off), 95);
});
const overhead = { median: pct(on, 50) - pct(off, 50), p95: pct(blockP95, 50) };
// The deferred recording, timed directly (off the critical path).
const rec = [];
for (let i = 0; i < 200; i++) {
  const file = join(repo, "docs", "rec.md");
  const before = (() => { try { return readFileSync(file); } catch { return null; } })();
  writeFileSync(file, text(`r${i}`));
  const t0 = performance.now();
  await lib.recordFileChange({ file, tool: "write", before });
  rec.push(performance.now() - t0);
}
const bigText = "x".repeat(lib.MAX_FILE_BYTES - 1024);
writeFileSync(join(repo, "docs", "big.md"), bigText);
const big = await one("docs/big.md", `${bigText.slice(1)}y`);
const bigLine = lib.readEntries(lib.storeFor(repo).store, { limit: 5 }).find((e) => e.target === "docs/big.md");
assert.ok(bigLine && bigLine.after && !bigLine.excluded, "the 5 MB file's content is kept");
const excluded = await one("data/extract.csv", text("csv"));
assert.equal(lib.readEntries(lib.storeFor(repo).store, { limit: 5 }).find((e) => e.target === "data/extract.csv").excluded, "data file");
const ms = (x) => `${x.toFixed(3)} ms`;
const report = {
  writes: N,
  blockP95,
  inlineOff: { median: pct(off, 50), p95: pct(off, 95) },
  inlineOn: { median: pct(on, 50), p95: pct(on, 95) },
  overhead,
  deferredRecord: { median: pct(rec, 50), p95: pct(rec, 95) },
  file5MB: { off: big.off, on: big.on, overhead: big.on - big.off },
  excludedCsv: { off: excluded.off, on: excluded.on, overhead: excluded.on - excluded.off },
};
console.log(`  change history per-write cost over ${N} writes (4.7 KB files, a new file each write):`);
console.log(`    guardrails handlers, history off: median ${ms(report.inlineOff.median)}, p95 ${ms(report.inlineOff.p95)}`);
console.log(`    guardrails handlers, history on:  median ${ms(report.inlineOn.median)}, p95 ${ms(report.inlineOn.p95)}`);
console.log(`    overhead a write waits for:       median ${ms(overhead.median)}, p95 ${ms(overhead.p95)} (median of ${BLOCKS} blocks of ${BLOCK})`);
console.log(`    p95 overhead per block: ${blockP95.map((x) => x.toFixed(2)).join(", ")} ms`);
console.log(`    deferred recording (after the result): median ${ms(report.deferredRecord.median)}, p95 ${ms(report.deferredRecord.p95)}`);
console.log(`    one file just under 5 MB (median of 5): off ${ms(big.off)}, on ${ms(big.on)}, overhead ${ms(big.on - big.off)}`);
console.log(`    one excluded path (.csv, median of 5):  off ${ms(excluded.off)}, on ${ms(excluded.on)}, overhead ${ms(excluded.on - excluded.off)}`);
if (process.env.COOP_HISTORY_PERF_JSON) writeFileSync(process.env.COOP_HISTORY_PERF_JSON, JSON.stringify(report, null, 2));
assert.ok(overhead.p95 < BAR_MS, `p95 overhead is under ${BAR_MS} ms (median of ${BLOCKS} blocks: ${ms(overhead.p95)}; per block: ${blockP95.map((x) => ms(x)).join(", ")})`);
// A noisy "off" side can bring a block's p95 difference down by accident. That does
// not move the median over all the writes, so a slower write path shows there too.
assert.ok(overhead.median < MEDIAN_BAR_MS, `median overhead over ${N} writes is under ${MEDIAN_BAR_MS} ms (${ms(overhead.median)})`);
console.log(`  ✓ change history adds under ${BAR_MS} ms per write at p95`);
console.log(`  ✓ and under ${MEDIAN_BAR_MS} ms at the median (${ms(overhead.median)})`);
