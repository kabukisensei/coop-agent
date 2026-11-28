// A streamed multi-step assistant turn replayed through the renderer's own
// timeline (desktop/renderer/timeline.mjs applyEvent) and drawn on the tiny
// fake DOM of diff-render-cases.mjs, one frame per event, the way app.mjs
// flush() draws it. `replay` returns, per frame, the turn drawn fresh
// (renderTurn) and, when the renderer has it, drawn over the last frame
// (patchTurn), serialized, plus the elements each frame created.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { installFakeDom, serialize } from "./diff-render-cases.mjs";

/** The events of one turn: `steps` tool steps, each a short explanation (with a
 * code block) and an edit call, then a long streamed answer. */
export function turnEvents({ steps = 10, answerChunks = 200 } = {}) {
  const events = [{ type: "agent_start" }];
  for (let s = 0; s < steps; s += 1) {
    const id = `call-${s}`;
    const text = `Step ${s}: checking the view.\n\n\`\`\`sql\nSELECT ${s} AS step\nFROM dbo.Sales\n\`\`\`\n\nThen editing it.`;
    events.push({ type: "message_start", message: { role: "assistant", content: [] } });
    events.push({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
    for (const piece of text.match(/[\s\S]{1,12}/g)) events.push({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: piece } });
    events.push({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", contentIndex: 1, id, toolName: "edit" } });
    const args = { path: `views/v${s}.sql`, edits: [{ oldText: `SELECT ${s}`, newText: `SELECT ${s + 1}` }] };
    events.push({ type: "message_update", assistantMessageEvent: { type: "toolcall_end", contentIndex: 1, toolCall: { id, name: "edit", arguments: args } } });
    events.push({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }, { type: "toolCall", id, name: "edit", arguments: args }], stopReason: "toolUse" } });
    events.push({ type: "tool_execution_start", toolCallId: id, toolName: "edit", args });
    events.push({ type: "tool_execution_end", toolCallId: id, toolName: "edit", result: { content: [{ type: "text", text: `Edited views/v${s}.sql` }] }, isError: false });
  }
  events.push({ type: "message_start", message: { role: "assistant", content: [] } });
  events.push({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
  let answer = "";
  for (let i = 0; i < answerChunks; i += 1) {
    const piece = i % 40 === 0 ? `\n\n## Part ${i / 40}\n\n` : i % 9 === 0 ? "\n\n" : `word${i} and **more** text `;
    answer += piece;
    events.push({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: piece } });
  }
  events.push({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: answer }], stopReason: "stop", model: "test-model" } });
  events.push({ type: "agent_settled" });
  return events;
}

export function rendererPrefs() {
  return {
    showThinking: false, expandTools: false, toolOpen: new Map(), thinkingOpen: new Map(),
    activityFold: true, activityOpen: new Map(), outputs: new Map(),
    outputState(key) { if (!this.outputs.has(key)) this.outputs.set(key, { all: false, redraw: () => {} }); return this.outputs.get(key); },
    redrawOwner() {}, asking: () => false,
  };
}

/** diff-render-cases' fake DOM plus what the turn view also calls. */
function installTurnDom() {
  installFakeDom();
  const Fake = globalThis.Node;
  globalThis.document.createElementNS = (_ns, tag) => globalThis.document.createElement(tag);
  if (!Fake.prototype.replaceChildren) Fake.prototype.replaceChildren = function (...nodes) { this.children = []; this.append(...nodes); };
  if (!Fake.prototype.setAttributeNS) Fake.prototype.setAttributeNS = function (_ns, name, value) { this.setAttribute(name, value); };
  if (!Object.getOwnPropertyDescriptor(Fake.prototype, "classList")) {
    Object.defineProperty(Fake.prototype, "classList", { get() { const node = this; return { add: (...names) => { node.className = [...new Set([...node.className.split(" ").filter(Boolean), ...names])].join(" "); }, remove: (...names) => { node.className = node.className.split(" ").filter((n) => n && !names.includes(n)).join(" "); }, contains: (name) => node.className.split(" ").includes(name) }; } });
  }
}

export async function replay(rendererDir, options = {}) {
  installTurnDom();
  let created = 0;
  const make = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => { created += 1; return make(tag); };
  const timeline = await import(pathToFileURL(join(rendererDir, "timeline.mjs")).href);
  const view = await import(pathToFileURL(join(rendererDir, "view.mjs")).href);
  const tl = timeline.createTimeline();
  const prefs = options.prefs || rendererPrefs();
  const frames = [];
  let patched = null;
  for (const event of turnEvents(options)) {
    const { changed } = timeline.applyEvent(tl, event);
    const id = changed.find((c) => (tl.byId.get(c) || {}).kind === "assistant");
    if (!id) continue;
    const turn = timeline.turnOf(tl.items, id);
    const streaming = turn.some((item) => item.streaming);
    created = 0;
    let t = performance.now();
    const fresh = view.renderTurn(turn, tl, prefs);
    const freshMs = performance.now() - t, freshCreated = created;
    let drawn = null, patchedCreated = null, patchedMs = null;
    if (view.patchTurn) {
      created = 0;
      t = performance.now();
      // As flush() does: over the last frame while streaming, else whole.
      drawn = patched && streaming ? view.patchTurn(patched, turn, tl, prefs) : view.renderTurn(turn, tl, prefs);
      patchedMs = performance.now() - t;
      patchedCreated = created;
      patched = drawn;
    }
    frames.push({ streaming, fresh: serialize(fresh), patched: drawn ? serialize(drawn) : null, freshCreated, patchedCreated, freshMs, patchedMs });
  }
  globalThis.document.createElement = make;
  return frames;
}
