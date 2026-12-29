// The window's spinners in a real browser: a running step's spinner turns and
// keeps turning while the window redraws around it, and with the system's
// animations turned off it fades in place instead of standing still. A still
// picture cannot show either, so this reads computed styles and the animation's
// own clock (tests/fixtures/spinner-motion.mjs, in headless Chrome).
// Extended lane: it starts a browser and lets real frames pass.
// tests/desktop-spinner.test.mjs is the gate lane's half.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { findChrome, startChrome } from "./fixtures/chrome-window.mjs";
import { THEMES, others, redraws, settle, startThinking, startTurn, styles } from "./fixtures/spinner-motion.mjs";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome or Edge on this machine (COOP_TEST_CHROME names one)";
if (skip && process.env.COOP_TEST_CHROME_REQUIRED === "1") throw new Error(skip);

let browser;
before(async () => { if (chrome) browser = await startChrome(chrome); });
after(async () => { if (browser) await browser.close(); });

const places = (rows) => rows.map((row) => row.place).sort();
const expected = (tasks) => ["shell command", tasks ? "task list" : "working line", "tool card", "tool line"].sort();

/** Every spinner is the element it was, and its clock ran with the page's. */
function keptGoing({ rows, elapsed }, what) {
  assert.ok(elapsed > 300, `${what}: frames passed (${elapsed} ms)`);
  for (const row of rows) {
    assert.ok(row.sameElement && row.count === 1, `${what}: the ${row.place} spinner is still the same element`);
    const ran = row.to - row.from;
    assert.ok(row.from !== null && Math.abs(ran - elapsed) < elapsed * 0.2, `${what}: the ${row.place} spinner's clock ran ${ran} of ${elapsed} ms`);
  }
}

async function redrawChecks(page, tasks) {
  const quiet = await redraws(page, { sends: "none" });
  assert.deepEqual(places(quiet.rows), expected(tasks));
  keptGoing(quiet, "left alone");
  const busy = await redraws(page);
  assert.deepEqual(busy.text, { tool: "line 45", queue: "queued 45", widget: "widget 45", shell: "out 45" }, "the redraws really drew the newest text");
  assert.deepEqual(places(busy.rows), expected(tasks));
  keptGoing(busy, "redrawn on every frame");
  await startThinking(page);
  const thinking = await redraws(page, { sends: "thinking" });
  assert.equal(thinking.text.thinking, "45");
  assert.deepEqual(places(thinking.rows), expected(tasks).filter((place) => place !== "tool card"), "the finished step's own spinner is gone");
  keptGoing(thinking, "while thinking streams");
  assert.equal(await settle(page), 0, "no spinner is left once coop is done");
}

for (const theme of THEMES) {
  for (const tasks of theme.startsWith("tokyo") ? [false, true] : [false]) {
    const where = `${theme}${tasks ? " with a task list" : ""}`;

    test(`${where}: a running spinner turns, and keeps turning across rapid redraws`, { skip }, async () => {
      const page = await browser.open({ theme });
      await startTurn(page, { tasks });
      const shown = await styles(page);
      assert.deepEqual(places(shown), expected(tasks));
      for (const row of shown) {
        assert.equal(row.animation, "spin", row.place);
        assert.ok(new Set(row.transforms).size >= 4, `the ${row.place} spinner turns: ${row.transforms.join(" ")}`);
        assert.ok(row.opacities.every((value) => value === 1), `the ${row.place} spinner does not fade`);
      }
      await redrawChecks(page, tasks);
      const { read } = await others(page);
      const tokyo = theme.startsWith("tokyo");
      assert.deepEqual(Object.fromEntries(Object.entries(read).map(([name, style]) => [name, style.animation])), {
        toast: tokyo ? "none" : "rise", "tab mark": tokyo ? "none" : "tab-pulse", "setup bar": "setup-slide",
        "answer actions": "none", switch: "none", "streaming caret": tokyo ? "none" : "blink",
      }, "every other animation is as it was");
      await page.close();
    });

    test(`${where}: with reduced motion a running spinner fades in place, and nothing else moves`, { skip }, async () => {
      const page = await browser.open({ theme, reducedMotion: true });
      await startTurn(page, { tasks });
      const shown = await styles(page);
      assert.deepEqual(places(shown), expected(tasks));
      for (const row of shown) {
        assert.deepEqual([...new Set(row.transforms)], ["none"], `the ${row.place} spinner does not turn or move`);
        assert.ok(Math.max(...row.opacities) > 0.95 && Math.min(...row.opacities) < 0.5, `the ${row.place} spinner fades: ${row.opacities.join(" ")}`);
      }
      await redrawChecks(page, tasks);
      const { read, animating } = await others(page);
      for (const [name, style] of Object.entries(read)) assert.deepEqual(style, { animation: "none", moves: false }, `${name} stays still`);
      assert.equal(animating, 0, "only spinners animate");
      await page.close();
    });
  }
}
