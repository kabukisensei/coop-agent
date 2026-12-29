/**
 * A message sent right after another one queues instead of being refused with
 * "Agent is already processing". The window's real page script and the phone's
 * real hub, each over a stand-in for Pi 1.10.0's prompt contract
 * (fixtures/fake-pi-110.mjs, cited line by line to the Pi source). Gate lane:
 * no timers, no Electron, no Pi, no network.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CompanionHub } from "../desktop/lib/companion-hub.mjs";
import { ALREADY, FakePi110 } from "./fixtures/fake-pi-110.mjs";
import { openWindow } from "./fixtures/window-app.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`); }
  catch (error) { failed += 1; console.error(`  ✗ ${name}\n    ${String(error.message).split("\n").join("\n    ")}`); }
}
const BUSY = { queue: true, stop: true, working: true, status: true };
const IDLE = { queue: false, stop: false, working: false, status: false };
const sentAs = (pi) => pi.prompts().map((p) => [p.message, p.streamingBehavior]);

async function newWindow(options) {
  const pi = new FakePi110();
  const w = await openWindow(pi, options);
  return { pi, w };
}

// ---- the window ---------------------------------------------------------------
for (const [stage, where] of [["input", "an input hook"], ["before", "before_agent_start"]]) {
  for (const [how, behavior, list] of [["send", "steer", "steering"], ["altEnter", "followUp", "followUp"], ["queue", "followUp", "followUp"]]) {
    await check(`window: ${how} while the last message is still in ${where} queues it (${behavior})`, async () => {
      const { pi, w } = await newWindow();
      pi.hold(stage);
      w.send("message A");
      await w.settle();
      w[how]("message B");
      await w.settle();
      pi.open(stage);
      await w.settle();
      assert.equal(w.toastText(), "", "no error is shown");
      assert.deepEqual(pi[list], ["message B"], "Pi holds it as the person chose");
      assert.match(w.$("queue").textContent, /message B/, "it shows in the queued list");
      assert.equal(w.$("queue").hidden, false);
      assert.equal(w.$("prompt").value, "", "the draft is not handed back");
      pi.finish();
      await w.settle();
      assert.deepEqual(w.busy(), IDLE);
      assert.deepEqual(w.errors, []);
    });
  }
}

for (const theme of ["retro-dark", "modern-light", "tokyo-dark"]) {
  await check(`window (${theme}): from the send until coop settles, Queue, Stop and Working are there`, async () => {
    const { pi, w } = await newWindow({ theme });
    assert.deepEqual(w.busy(), IDLE);
    pi.hold("input");
    pi.hold("before");
    w.send("message A");
    assert.deepEqual(w.busy(), BUSY, "at once, before Pi answers");
    pi.open("input");
    await w.settle();
    assert.deepEqual(w.busy(), BUSY, "the run is being prepared");
    pi.open("before");
    await w.settle();
    assert.equal(pi.began, true);
    assert.deepEqual({ ...w.busy(), status: true }, BUSY, "the run");
    pi.finish();
    await w.settle();
    assert.deepEqual(w.busy(), IDLE, "agent_settled clears it");
  });
}

await check("window, no race: an idle send starts a run; Send steers and Queue waits while coop works", async () => {
  const { pi, w } = await newWindow();
  w.send("message A");
  await w.settle();
  assert.equal(pi.running, true);
  assert.deepEqual([pi.steering, pi.followUp], [[], []], "nothing queued");
  w.send("message B");
  w.queue("message C");
  await w.settle();
  assert.deepEqual([pi.steering, pi.followUp], [["message B"], ["message C"]]);
  assert.equal(w.toastText(), "");
  pi.finish();
  await w.settle();
  w.altEnter("message D");
  await w.settle();
  assert.equal(pi.running, true, "Alt+Enter on an idle coop just sends");
  assert.deepEqual(pi.followUp, []);
});

await check("window: a slash command Pi handles leaves the window ready, and its one-line notice is still in the conversation", async () => {
  const { pi, w } = await newWindow();
  pi.hold("command");
  w.send("/noop");
  await w.settle();
  assert.deepEqual(w.busy(), BUSY);
  pi.emit("event", { type: "extension_ui_request", id: "n1", method: "notify", message: "Done with it.", notifyType: "info" });
  await w.settle();
  assert.match(w.$("timeline").textContent, /Done with it\./);
  pi.open("command");
  await w.settle();
  assert.deepEqual(w.busy(), IDLE, "handled: no run, so nothing is left busy");
  assert.equal(w.toastText(), "");
});

await check("window: a refused message clears the busy state, says why and hands the draft back", async () => {
  const { pi, w } = await newWindow();
  pi.refuse = ["No API key found for openai."];
  w.send("message A");
  await w.settle();
  assert.deepEqual(w.busy(), IDLE);
  assert.match(w.toastText(), /coop did not take that message: No API key found for openai\./);
  assert.equal(w.$("prompt").value, "message A");
  assert.equal(pi.prompts().length, 1, "only the already-processing refusal is sent again");
});

await check("window: a run that fails to start leaves nothing busy, with another message queued behind it", async () => {
  const { pi, w } = await newWindow();
  pi.hold("before");
  w.send("message A");
  await w.settle();
  w.send("message B");
  await w.settle();
  assert.deepEqual(pi.steering, ["message B"]);
  pi.startError = "the hook failed";
  pi.open("before");
  await w.settle();
  assert.deepEqual(w.busy(), IDLE, "Pi sends no agent_settled here");
  assert.match(w.toastText(), /the hook failed/);
});

await check("window: a message still in its hook when the run before it settles keeps coop working, and Stop still reaches it", async () => {
  for (const stopped of [false, true]) {
    const { pi, w } = await newWindow();
    w.send("message A");
    await w.settle();
    pi.hold("input");
    w.send("message B");
    await w.settle();
    if (stopped) w.click(w.$("stopButton")); else pi.finish();
    await w.settle();
    assert.equal(pi.running, false, "A is over");
    assert.deepEqual(w.busy(), BUSY, "B is not");
    pi.open("input");
    await w.settle();
    assert.equal(pi.running, !stopped);
    if (!stopped) { pi.finish(); await w.settle(); }
    assert.deepEqual(w.busy(), IDLE);
  }
});

await check("window: coop stopping clears the busy state", async () => {
  const { pi, w } = await newWindow();
  pi.hold("input");
  w.send("message A");
  await w.settle();
  assert.deepEqual(w.busy(), BUSY);
  w.listeners.exit({ code: 1, reason: "", stderr: "" });
  assert.deepEqual([w.busy().queue, w.busy().stop, w.busy().working], [false, false, false]);
});

for (const [how, behavior] of [["send", "steer"], ["altEnter", "followUp"]]) {
  await check(`window: "already processing" is sent again once as chosen (${behavior}); a second refusal is shown`, async () => {
    const { pi, w } = await newWindow();
    pi.refuse = [ALREADY];
    w[how]("message A");
    await w.settle();
    assert.deepEqual(sentAs(pi), [["message A", behavior], ["message A", behavior]]);
    assert.equal(w.toastText(), "");
    assert.equal(pi.running, true, "the second one was taken");
    pi.finish();
    await w.settle();
    pi.sent = [];
    pi.refuse = [ALREADY, ALREADY];
    w[how]("message B");
    await w.settle();
    assert.equal(pi.prompts().length, 2, "exactly one more try");
    assert.match(w.toastText(), /coop did not take that message: Agent is already processing/);
    assert.equal(w.$("prompt").value, "message B");
    assert.deepEqual(w.busy(), IDLE);
  });
}

await check("window: Stop (button or Esc) before the run exists stops it as it starts; a newer message is not stopped", async () => {
  for (const stop of [(w) => w.click(w.$("stopButton")), (w) => w.escape()]) {
    const { pi, w } = await newWindow();
    pi.hold("input");
    w.send("message A");
    await w.settle();
    stop(w);
    await w.settle();
    pi.open("input");
    await w.settle();
    assert.equal(pi.running, false, "the run was stopped");
    assert.deepEqual(w.busy(), IDLE);
    w.send("message B");
    await w.settle();
    assert.equal(pi.running, true, "the stop is spent");
  }
  const { pi, w } = await newWindow();
  w.escape();
  await w.settle();
  assert.equal(pi.sent.some((c) => c.type === "abort"), false, "nothing to stop on an idle coop");
});

await check("window: /feedback and the Docs pane's button: as before when idle, queued when the last message has not started", async () => {
  const { pi, w } = await newWindow();
  w.click(w.$("feedbackButton"));
  await w.settle();
  w.listeners.menu({ action: "docs" });
  await w.settle();
  const refresh = () => w.click(w.body.querySelectorAll("button").find((b) => b.textContent === "Refresh from dev"));
  refresh();
  await w.settle();
  assert.deepEqual(pi.prompts().map((p) => p.message), ["/feedback", "/setup-docs refresh"]);
  assert.deepEqual(w.busy(), IDLE);
  assert.doesNotMatch(w.toastText(), /Could not start|did not take/);
  // Sent as plain messages (a command Pi does not know), so that the race applies to them.
  pi.commands = [];
  pi.hold("before");
  w.send("message A");
  await w.settle();
  w.click(w.$("feedbackButton"));
  refresh();
  await w.settle();
  assert.deepEqual(pi.steering, ["/feedback", "/setup-docs refresh"]);
  assert.doesNotMatch(w.toastText(), /Could not start|did not take/);
});

await check("window: a refresh that began before a run does not put the window back to ready", async () => {
  const { pi, w } = await newWindow();
  pi.hold("messages");
  w.listeners.refresh({ by: "phone", action: "export" });
  await w.settle();
  pi.begin("from an extension");
  pi.open("messages");
  await w.settle();
  assert.equal(w.busy().queue, true);
  assert.equal(w.busy().stop, true);
  pi.finish();
  await w.settle();
  assert.deepEqual(w.busy(), IDLE);
});

// ---- the phone ------------------------------------------------------------------
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
let submission = 0;
function newHub(pi = new FakePi110()) {
  const hub = new CompanionHub({ windowsUser: "VM\\user", client: "Example Co", appAccess: () => true });
  hub.attach(pi);
  hub.commands = pi.commands;
  const seen = [];
  const done = [];
  hub.on("event", (event) => seen.push(event));
  hub.on("attention", (event) => done.push(event.kind));
  const ids = () => ({ submissionId: `00000000-0000-4000-8000-${String(++submission).padStart(12, "0")}`, incarnation: hub.incarnation });
  return {
    pi, hub, seen, done,
    chat: (text, mode = "steer") => hub.chat("d1", { ...ids(), text, mode }),
    stop: () => hub.stop("d1", ids()),
    states: () => seen.filter((e) => e.type === "status").map((e) => e.data.state),
    state: async () => (await hub.snapshot()).status,
    notices: () => seen.filter((e) => e.type === "notice").map((e) => e.data.text),
  };
}

for (const stage of ["input", "before"]) {
  for (const [mode, list] of [["steer", "steering"], ["queue", "followUp"]]) {
    await check(`phone: a second message (${mode}) while the first is still in its ${stage} hook queues`, async () => {
      const { pi, chat, seen } = newHub();
      pi.hold(stage);
      assert.deepEqual(chat("message A"), { ok: true });
      await flush();
      assert.deepEqual(chat("message B", mode), { ok: true });
      await flush();
      pi.open(stage);
      await flush();
      assert.deepEqual(pi[list], ["message B"]);
      assert.deepEqual(seen.filter((e) => e.type === "status").at(-1).data.queue[list], ["message B"], "and shows in the phone's queue");
    });
  }
}

await check("phone: a message sent while the window's own message has not started queues too", async () => {
  const { pi, w } = await newWindow();
  const { chat } = newHub(pi);
  pi.hold("before");
  w.send("message A");
  await w.settle();
  chat("message B");
  await flush();
  assert.deepEqual(pi.steering, ["message B"]);
});

await check("phone, no race: an idle message starts a run, a busy one steers or queues", async () => {
  const { pi, chat, state } = newHub();
  chat("message A", "queue");
  await flush();
  assert.equal(pi.running, true);
  chat("message B");
  chat("message C", "queue");
  await flush();
  assert.deepEqual([pi.steering, pi.followUp], [["message B"], ["message C"]]);
  pi.finish();
  await flush();
  assert.equal(await state(), "idle");
});

await check("phone: working from the send until coop settles; one done notice", async () => {
  const { pi, chat, state, states, done } = newHub();
  pi.hold("input");
  chat("message A");
  assert.deepEqual(states(), ["running"], "Stop and Queue show at once");
  assert.equal(await state(), "running", "for a phone that connects now, too");
  pi.open("input");
  await flush();
  assert.equal(await state(), "running");
  pi.finish();
  await flush();
  assert.deepEqual(states(), ["running", "idle"]);
  assert.deepEqual(done, ["done"]);
});

await check("phone: a handled command and a refused message leave it ready, with no done notice; the refusal is shown", async () => {
  const { pi, chat, states, done, notices } = newHub();
  chat("/noop");
  await flush();
  assert.deepEqual(states(), ["running", "idle"]);
  pi.refuse = ["No API key found for openai."];
  chat("message A");
  await flush();
  assert.equal(states().at(-1), "idle");
  assert.deepEqual(done, []);
  assert.deepEqual(notices(), ["coop did not take that message: No API key found for openai."]);
  assert.equal(pi.prompts().length, 2);
});

await check("phone: a run that fails to start leaves nothing busy, with another message queued behind it", async () => {
  const { pi, chat, state } = newHub();
  pi.hold("before");
  chat("message A");
  await flush();
  chat("message B");
  await flush();
  pi.startError = "the hook failed";
  pi.open("before");
  await flush();
  assert.equal(await state(), "idle");
});

await check("phone: \"already processing\" is sent again once as chosen; a second refusal is shown; never into a new session", async () => {
  for (const [mode, behavior] of [["steer", "steer"], ["queue", "followUp"]]) {
    const { pi, chat, notices } = newHub();
    pi.refuse = [ALREADY];
    chat("message A", mode);
    await flush();
    assert.deepEqual(sentAs(pi), [["message A", behavior], ["message A", behavior]]);
    assert.deepEqual(notices(), []);
    pi.finish();
    pi.sent = [];
    pi.refuse = [ALREADY, ALREADY];
    chat("message B", mode);
    await flush();
    assert.equal(pi.prompts().length, 2);
    assert.match(notices().join(), /did not take that message: Agent is already processing/);
  }
  const { pi, hub, chat, notices } = newHub();
  pi.refuse = [ALREADY];
  chat("message A");
  hub.renew();
  await flush();
  assert.equal(pi.prompts().length, 1);
  assert.deepEqual(notices(), []);
});

await check("phone: Stop before the run exists stops it as it starts", async () => {
  const { pi, chat, stop, state } = newHub();
  pi.hold("input");
  chat("message A");
  await flush();
  stop();
  await flush();
  pi.open("input");
  await flush();
  assert.equal(pi.running, false);
  assert.equal(await state(), "idle");
});

await check("phone: while Pi waits to try a failed model call again it is still working, and nothing is announced as done", async () => {
  const { pi, chat, state, done } = newHub();
  chat("message A");
  await flush();
  pi.retryWait();
  assert.equal(await state(), "running");
  assert.deepEqual(done, []);
  chat("message B", "queue");
  await flush();
  assert.deepEqual(pi.followUp, ["message B"]);
  pi.finish();
  await flush();
  assert.equal(await state(), "idle");
  assert.deepEqual(done, ["done"]);
});

await check("phone: a message still in its hook when the run before it settles keeps the phone working", async () => {
  const { pi, chat, state } = newHub();
  chat("message A");
  await flush();
  pi.hold("input");
  chat("message B");
  await flush();
  pi.finish();
  assert.equal(await state(), "running");
  pi.open("input");
  await flush();
  pi.finish();
  assert.equal(await state(), "idle");
});

await check("phone: coop stopping ends it", async () => {
  const { pi, hub, chat } = newHub();
  pi.hold("input");
  chat("message A");
  pi.exited = true;
  pi.emit("exit", { code: 1 });
  assert.equal(hub.shown, "exited");
  assert.equal(hub.sends.waiting, false);
});

// ---- the one way to send ----------------------------------------------------------
await check("every message to Pi is built in one place, which always says how to queue it", async () => {
  const { promptCommand } = await import("../desktop/renderer/sends.mjs");
  const image = { type: "image", data: "AAAA", mimeType: "image/png" };
  assert.deepEqual(promptCommand("hi"), { type: "prompt", message: "hi", streamingBehavior: "steer" });
  assert.deepEqual(promptCommand("hi", { followUp: true, images: [image] }), { type: "prompt", message: "hi", images: [image], streamingBehavior: "followUp" });
  for (const folder of ["renderer", "lib"]) {
    for (const name of readdirSync(join(ROOT, "desktop", folder)).filter((f) => f.endsWith(".mjs") && f !== "sends.mjs")) {
      const source = readFileSync(join(ROOT, "desktop", folder, name), "utf8");
      assert.doesNotMatch(source, /type: "prompt", message/, `${folder}/${name} sends through promptCommand()`);
    }
  }
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  assert.equal((app.match(/promptCommand\(/g) || []).length, 4, "the prompt box, /feedback, the panes' slash buttons (and one comment)");
  assert.equal((app.match(/await sendToPi\(/g) || []).length, 3, "each through sendToPi()");
});

console.log(`\n${passed} send and queue tests passed, ${failed} failed.`);
// The Docs pane keeps looking for its result for minutes, and the last window is still open.
process.exit(failed ? 1 : 0);
