// What the window's spinners do in Chrome (chrome-window.mjs) while coop works:
// `measure` starts a turn on the real page and reads the spinners' computed
// style and animation clock. Used by tests/desktop-spinner-motion.test.mjs.

export const THEMES = ["modern-dark", "modern-light", "retro-dark", "retro-light", "tokyo-dark", "tokyo-light"];

/** Where a spinner shows while a step runs. The checklist's is Tokyo's working line when there are tasks. */
export const PLACES = {
  "tool line": ".activity-status .spinner",
  "tool card": ".tool-head .spinner",
  "shell command": ".shell-head .spinner",
  "working line": "#working .spinner",
  "task list": ".checklist .todos-head .spinner",
};

/** Start a turn: one bash tool running with its line open, a `!` command running, and (tasks) a todo list. */
export function startTurn(page, { tasks = false } = {}) {
  return page.run(async (tasks) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    const send = (event) => window.__send("onEvent", event);
    const call = { type: "toolCall", id: "call-1", name: "bash", arguments: { command: "sleep 60" } };
    const box = document.getElementById("prompt");
    box.value = "!sleep 60";
    document.getElementById("composer").requestSubmit();
    await frame();
    send({ type: "agent_start" });
    if (tasks) send({ type: "tool_execution_end", toolCallId: "todo-1", toolName: "todo", isError: false, result: { content: [], details: { nextId: 2, tasks: [{ id: 1, status: "in_progress", subject: "Read files", activeForm: "Reading files" }] } } });
    send({ type: "message_start", message: { role: "assistant", content: [] } });
    send({ type: "message_end", message: { role: "assistant", content: [call], stopReason: "toolUse" } });
    send({ type: "tool_execution_start", toolCallId: "call-1", toolName: "bash", args: call.arguments });
    await frame();
    document.querySelector(".activity > summary").click();
    await frame();
    document.querySelector(".tool-head").click();
    await frame();
  }, tasks);
}

/**
 * Each shown spinner: its animation, and its computed transform and opacity at
 * five points of one cycle (the clock is set, so nothing here depends on speed).
 */
export function styles(page) {
  return page.run((places) => Object.entries(places).flatMap(([place, selector]) => {
    const node = document.querySelector(selector);
    if (!node || !node.checkVisibility()) return [];
    const style = getComputedStyle(node);
    const [animation] = node.getAnimations();
    const row = { place, animation: style.animationName, transforms: [], opacities: [] };
    const duration = animation ? animation.effect.getComputedTiming().duration : 0;
    const now = animation && animation.currentTime;
    for (const part of [0, 0.25, 0.5, 0.75, 0.99]) {
      if (animation) animation.currentTime = duration * part;
      row.transforms.push(style.transform);
      row.opacities.push(Number(style.opacity));
    }
    if (animation) animation.currentTime = now;
    return [row];
  }), PLACES);
}

/**
 * Redraw on every frame, `frames` times: tool output, the queue (renderBusy), a
 * widget and shell output. Per spinner: whether it is still the same element,
 * and its animation clock before and after (`elapsed` is the page's own clock
 * over the same frames). `sends`: "all", "none" (the frames pass, nothing is
 * sent) or "thinking" (the model streams its thinking; see startThinking).
 */
export function redraws(page, { frames = 45, sends = "all" } = {}) {
  return page.run(async (places, frames, sends) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    const send = (event) => window.__send("onEvent", event);
    const clock = (node) => { const [animation] = node.getAnimations(); return animation ? Number(animation.currentTime) : null; };
    const shown = Object.entries(places).map(([place, selector]) => ({ place, selector, node: document.querySelector(selector) }))
      .filter(({ node }) => node && node.checkVisibility());
    await frame();
    const started = document.timeline.currentTime;
    for (const row of shown) row.from = clock(row.node);
    for (let i = 1; i <= frames; i += 1) {
      if (sends === "thinking") send({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: `thought ${i} ` } });
      if (sends === "all") {
        send({ type: "tool_execution_update", toolCallId: "call-1", partialResult: { content: [{ type: "text", text: `line ${i}` }] } });
        send({ type: "queue_update", steering: [], followUp: [`queued ${i}`] });
        send({ type: "extension_ui_request", method: "setWidget", widgetKey: "demo", widgetLines: [`widget ${i}`] });
        send({ type: "bash_execution_update", delta: `out ${i}\n` });
      }
      await frame();
    }
    const elapsed = document.timeline.currentTime - started;
    return {
      elapsed,
      text: { tool: document.querySelector(".tool-body .partial")?.textContent, queue: document.querySelector(".queued-text")?.textContent, widget: document.querySelector(".widgets .widget:not(.todos)")?.textContent, shell: document.querySelector(".shell .output")?.textContent.trim().split("\n").pop(), thinking: document.querySelector(".thinking-text")?.textContent.trim().split(" ").pop() },
      rows: shown.map(({ place, selector, node, from }) => {
        const now = document.querySelector(selector);
        const to = now ? clock(now) : null;
        return { place, sameElement: now === node, count: document.querySelectorAll(selector).length, from, to };
      }),
    };
  }, PLACES, frames, sends);
}

/** The running step ends and the model starts thinking out loud. */
export function startThinking(page) {
  return page.run(async () => {
    const send = (event) => window.__send("onEvent", event);
    send({ type: "tool_execution_end", toolCallId: "call-1", toolName: "bash", result: { content: [{ type: "text", text: "done" }] }, isError: false });
    send({ type: "message_start", message: { role: "assistant", content: [] } });
    send({ type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } });
    send({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "thought 0 " } });
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  });
}

/** Coop is done: the step ended and the agent settled. Returns how many spinners still show. */
export function settle(page) {
  return page.run(async () => {
    const send = (event) => window.__send("onEvent", event);
    send({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "All done." }], stopReason: "stop" } });
    send({ type: "agent_settled" });
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return [...document.querySelectorAll(".msg .spinner, #working .spinner, .checklist .spinner")].filter((node) => node.checkVisibility()).length;
  });
}

/** Everything else that moves in the window's styles: its animation and transition, and what is animating now. */
export function others(page) {
  return page.run(() => {
    const samples = { toast: ["toast"], "tab mark": ["tab-mark working"], "setup bar": ["setup-bar indeterminate", ""], "answer actions": ["msg-actions"], switch: ["switch"], "streaming caret": ["msg streaming", "md", ""] };
    const read = {};
    for (const [name, classes] of Object.entries(samples)) {
      const nodes = classes.map((className) => Object.assign(document.createElement("span"), { className }));
      nodes.reduce((parent, node) => { parent.append(node); return node; }, document.body);
      const last = nodes[nodes.length - 1];
      const style = getComputedStyle(last, name === "streaming caret" ? "::after" : null);
      read[name] = { animation: style.animationName, moves: style.transitionDuration.split(", ").some((time) => time !== "0s") };
    }
    const animating = document.getAnimations().filter((animation) => !(animation.effect.target.matches(".spinner") && !animation.effect.pseudoElement)).length;
    document.querySelectorAll("body > span:not(#taskAnnouncement)").forEach((node) => node.remove());
    return { read, animating };
  });
}
