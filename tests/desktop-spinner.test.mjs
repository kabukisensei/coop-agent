// The window's spinners, gate lane: a redraw keeps the spinner of a step that
// is still running, and reduced motion leaves spinners a fade in place. The
// small live DOM (tests/fixtures/fake-dom.mjs) counts what would start an
// animation over; tests/desktop-spinner-motion.test.mjs (extended lane) checks
// the same in Chrome, on the animation's own clock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { installLiveDom } from "./fixtures/fake-dom.mjs";
import { rendererPrefs } from "./fixtures/turn-stream-replay.mjs";
import { applyEvent, createTimeline, turns } from "../desktop/renderer/timeline.mjs";
import * as ui from "../desktop/renderer/ui.mjs";
import { patchTurn, renderItem, renderTurn } from "../desktop/renderer/view.mjs";
import { mountDocs } from "../desktop/renderer/pane-docs.mjs";

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), "..", "desktop", "renderer");
const read = (...path) => readFileSync(join(RENDERER, ...path), "utf8").replace(/\r\n/g, "\n");
const dom = installLiveDom();
const spinners = (node) => node.querySelectorAll(".spinner");

/** The same elements as before, in the page, and none of them started over. */
function kept(before, now, what) {
  assert.equal(now.length, before.length, `${what}: as many spinners`);
  now.forEach((node, i) => {
    assert.ok(node === before[i], `${what}: spinner ${i} is the same element`);
    assert.ok(!node.restarts, `${what}: spinner ${i} did not start over`);
    assert.ok(dom.body.contains(node), `${what}: spinner ${i} is in the page`);
  });
}

/** A turn on the page, redrawn over its last node as app.mjs flush() does. */
function liveTurn(events) {
  const tl = createTimeline();
  const prefs = { ...rendererPrefs(), expandTools: true };
  const box = ui.el("section");
  dom.body.append(box);
  const send = (event) => {
    applyEvent(tl, event);
    const [turn] = turns(tl.items);
    if (!turn) return;
    const old = box.children[0];
    const node = old && turn.some((item) => item.streaming) ? patchTurn(old, turn, tl, prefs) : renderTurn(turn, tl, prefs);
    if (old) ui.swap(old, node); else box.append(node);
  };
  events.forEach(send);
  assert.equal(box.children.length, 1);
  return { box, send };
}

const call = (id) => ({ type: "toolCall", id, name: "bash", arguments: { command: `run ${id}` } });
const running = (id) => ({ type: "tool_execution_start", toolCallId: id, toolName: "bash", args: call(id).arguments });
const output = (id, text) => ({ type: "tool_execution_update", toolCallId: id, partialResult: { content: [{ type: "text", text }] } });

test("a step's spinners stay the same through its output, and each step keeps its own when another ends", () => {
  const { box, send } = liveTurn([{ type: "agent_start" }, { type: "message_start", message: { role: "assistant", content: [] } },
    { type: "message_end", message: { role: "assistant", content: [call("a"), call("b")], stopReason: "toolUse" } }, running("a"), running("b")]);
  const first = spinners(box);
  assert.equal(first.length, 3, "the activity line and both tool cards");
  for (let i = 1; i <= 30; i += 1) send(output(i % 2 ? "a" : "b", `line ${i}`));
  kept(first, spinners(box), "30 updates");
  assert.match(box.textContent, /line 29[\s\S]*line 30/, "the newest output is drawn");
  send({ type: "tool_execution_end", toolCallId: "a", toolName: "bash", result: { content: [{ type: "text", text: "ended" }] }, isError: false });
  kept([first[0], first[2]], spinners(box), "step a ended");
  send({ type: "tool_execution_end", toolCallId: "b", toolName: "bash", result: { content: [] }, isError: false });
  assert.equal(spinners(box).length, 0, "no spinner outlives its step");
});

test("thinking that streams keeps the activity line's spinner", () => {
  const { box, send } = liveTurn([{ type: "agent_start" }, { type: "message_start", message: { role: "assistant", content: [] } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "one" } }]);
  const first = spinners(box);
  assert.equal(first.length, 1);
  for (let i = 0; i < 20; i += 1) send({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: ` more${i}` } });
  kept(first, spinners(box), "20 deltas");
  assert.match(box.textContent, /more19/);
});

test("a shell command keeps its spinner while it prints, and loses it at the end", () => {
  const item = { id: "b1", kind: "bash", command: "dir", output: "", running: true };
  const draw = () => renderItem(item, createTimeline(), rendererPrefs());
  const box = ui.el("section");
  dom.body.append(box);
  box.append(draw());
  const first = spinners(box);
  for (let i = 0; i < 5; i += 1) { item.output += `out ${i}\n`; ui.swap(box.children[0], draw()); }
  kept(first, spinners(box), "5 updates");
  assert.match(box.textContent, /out 4/);
  Object.assign(item, { running: false, exitCode: 0 });
  ui.swap(box.children[0], draw());
  assert.equal(spinners(box).length, 0);
});

test("refill draws new children around a running spinner and drops one that is not drawn again", () => {
  const line = ui.el("div");
  dom.body.append(line);
  const draw = (text, mark) => ui.refill(line, ui.el("span", { class: "spinner" }), mark ? ui.el("span", { class: "mark" }) : null, ui.el("span", { text }));
  draw("Working");
  const first = spinners(line);
  draw("Reading files", true);
  draw("Checking");
  kept(first, spinners(line), "the text changed twice");
  assert.equal(line.textContent, "Checking");
  assert.equal(line.children.length, 2);
  ui.refill(line, ui.el("span", { text: "Done" }));
  assert.equal(line.children.length, 1);
  assert.equal(spinners(line).length, 0);
});

test("the docs pane's build keeps its spinner while the log grows", async () => {
  let docs;
  let finish;
  const where = { exists: true, config: "coop-data-doc.yml", built: false, live: false };
  const coop = {
    docsLocation: async () => ({ success: true, data: where }), docsState: async () => ({ success: true, data: { running: false } }),
    docsBuild: () => new Promise((done) => { finish = done; }), onDocs: (listener) => { docs = listener; },
  };
  const box = ui.el("div");
  dom.body.append(box);
  mountDocs(box, {}, { coop, codeBlock: null, sendSlash: null });
  await dom.settle();
  dom.click(box.querySelectorAll("button").find((button) => button.textContent === "Build"));
  const first = spinners(box);
  assert.equal(first.length, 1);
  for (let i = 0; i < 10; i += 1) docs({ type: "build-line", line: `object ${i}` });
  kept(first, spinners(box), "10 log lines");
  assert.match(box.textContent, /object 9/);
  finish({ success: true, data: { code: 0, tail: [], location: where } });
  await dom.settle();
  assert.equal(spinners(box).length, 0);
});

test("the window redraws the conversation, the working line and the task list through them", () => {
  const app = read("app.mjs");
  const body = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}\n", app.indexOf(`function ${name}(`)));
  assert.match(body("flush"), /if \(old\) swap\(old, node\)/);
  assert.equal(body("renderWorking").match(/refill\(line, el\("span", \{ class: "spinner"/g).length, 2, "Tokyo's line and the other themes'");
  assert.ok(!/replaceChildren\(el\("span", \{ class: "spinner"/.test(app));
  assert.match(body("renderWidgets"), /refill\(box, [\s\S]*checklist && checklistPanel\(checklist\)\);/);
});

test("reduced motion: spinners fade in place, everything else stays still", () => {
  const css = read("styles", "app.css");
  const block = css.match(/@media \(prefers-reduced-motion: reduce\) \{\n([\s\S]*?)\n\}/)[1];
  assert.match(block, /\*, \*::before, \*::after \{ animation: none !important; transition: none !important; \}/);
  const [, name, seconds] = block.match(/\n  \.spinner \{ animation: ([\w-]+) ([\d.]+)s [^;]*infinite !important; \}/);
  assert.ok(Number(seconds) >= 1.5, "a slow fade");
  const frames = css.match(new RegExp(`@keyframes ${name} \\{(.*)\\}\\n`))[1];
  assert.deepEqual([...frames.matchAll(/([\w-]+):/g)].map((m) => m[1]), ["opacity"], "opacity only: nothing turns or moves");
  assert.equal(css.match(/animation:[^;]*!important/g).length, 2, "no other animation gets past the rule");
});
