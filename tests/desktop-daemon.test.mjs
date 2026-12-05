/**
 * The coop window's daemon backend (desktop/lib/daemon-session.mjs; the
 * contract is desktop/PARITY.md, "Daemon mode (experimental)"): the adapter
 * that makes a coop-next daemon session look like PiSession to the window.
 * It runs against a real HTTP server on 127.0.0.1 that streams the daemon's
 * frames as Server-Sent Events and takes its POSTs, with the frames of
 * tests/fixtures/daemon/session-frames.json. What the adapter emits is read
 * by the window's own timeline.mjs and dialogs.mjs, unchanged.
 *
 * Gate lane: a loopback server on an OS-chosen port, no network, no
 * Electron, no daemon process. Every wait is for an event; the watchdog only
 * fails a check whose event never comes.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DaemonSession, DAEMON_COMMANDS, UNSUPPORTED } from "../desktop/lib/daemon-session.mjs";
import { SseParser } from "../desktop/lib/daemon-session.mjs";
import { classifyQuestion } from "../desktop/lib/companion-protocol.mjs";
import { createTimeline, applyEvent, loadMessages } from "../desktop/renderer/timeline.mjs";
import { parseConfirm, confirmLabels, parseQuestionSelect } from "../desktop/renderer/dialogs.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "daemon", "session-frames.json"), "utf8"));
const TOKEN = "fixture-token";
const PHRASE = FIXTURE.deltas.find((frame) => frame.op.kind === "approval_requested" && frame.op.approval.decision.requiredPermitPhrase).op.approval.decision.requiredPermitPhrase;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Everything any check sent to the fake daemon or emitted to the window: the
// last check reads both for the phrase a production go-ahead is typed with.
const ALL_REQUESTS = [];
const ALL_EMITTED = [];

// ---- waiting for events, never for time -----------------------------------------

const bus = new EventEmitter();
bus.setMaxListeners(0);
const tick = () => bus.emit("tick");

function until(label, predicate) {
  return new Promise((resolve, reject) => {
    const look = () => {
      let value;
      try { value = predicate(); } catch (error) { done(); reject(error); return; }
      if (value) { done(); resolve(value); }
    };
    const watchdog = setTimeout(() => { done(); reject(new Error(`never happened: ${label}`)); }, 10_000);
    const done = () => { clearTimeout(watchdog); bus.off("tick", look); };
    bus.on("tick", look);
    look();
  });
}

/** A promise that must settle: the watchdog fails the check instead of hanging the run. */
function soon(label, promise) {
  let watchdog;
  const late = new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error(`never happened: ${label}`)), 10_000); });
  return Promise.race([promise, late]).finally(() => clearTimeout(watchdog));
}

// ---- the fake daemon: a real server, scripted by each check ------------------------

class FakeDaemon {
  constructor() {
    this.requests = []; // { method, tail, auth, body }
    this.streams = []; // every stream connection, in order
    this.streamStatus = 200;
    this.redirect = ""; // an address: every request with the token is answered 302 to the same path there
    this.respond = () => undefined; // (tail, body) => [status, payload] | "hold" | undefined (the default below)
    this.server = createServer((req, res) => this.#handle(req, res));
  }

  listen() {
    return new Promise((resolve) => this.server.listen(0, "127.0.0.1", () => {
      this.url = `http://127.0.0.1:${this.server.address().port}`;
      resolve(this);
    }));
  }

  close() {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  posts(tail) {
    return this.requests.filter((request) => request.method === "POST" && (tail === undefined || request.tail === tail));
  }

  #handle(req, res) {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const match = /^\/v1\/sessions\/([^/]+)\/(.+)$/.exec(new URL(req.url, this.url).pathname) || [];
      const raw = Buffer.concat(chunks).toString("utf8");
      const record = { method: req.method, session: decodeURIComponent(match[1] || ""), tail: match[2] || "", auth: req.headers.authorization || "", raw, body: raw ? JSON.parse(raw) : undefined };
      this.requests.push(record);
      ALL_REQUESTS.push(record);
      const json = (status, payload) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(payload)); tick(); };
      // As the daemon does: the token first, on every route.
      if (record.auth !== `Bearer ${TOKEN}`) return json(401, { error: "Unauthorized" });
      if (this.redirect) { res.writeHead(302, { location: `${this.redirect}${req.url}` }); res.end(); return tick(); }
      if (record.session !== FIXTURE.sessionId) return json(404, { error: "Session not found" });
      if (req.method === "GET" && record.tail === "stream") {
        if (this.streamStatus !== 200) return json(this.streamStatus, { error: "not now" });
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.flushHeaders();
        const stream = {
          res,
          // The response's close: the connection went away (a request's own "close" only says it was read).
          closed: new Promise((resolve) => res.on("close", resolve)),
          send: (...frames) => { for (const frame of frames) res.write(`data: ${JSON.stringify(frame)}\n\n`); },
          raw: (bytes) => res.write(bytes),
          drop: () => res.destroy(),
        };
        this.streams.push(stream);
        return tick();
      }
      const scripted = this.respond(record.tail, record.body);
      if (scripted === "hold") return tick();
      if (scripted) return json(scripted[0], scripted[1]);
      if (record.tail === "turns") return json(200, { accepted: true, duplicate: false, messageId: "msg_new" });
      if (/^(approvals|questions)\//.test(record.tail)) return json(200, { ok: true });
      // The daemon has no abort route yet.
      return json(404, { error: "Route not found" });
    });
  }
}

const DIALOGS = new Set(["select", "confirm", "input", "editor"]);
// A dialog id is the session's own: "dialog:<a UUID of the session>:<n>", n counting
// every showing of a dialog from 1. No id the daemon sent is in it.
const DIALOG_ID = /^dialog:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:([1-9][0-9]*)$/;
/** A dialog id as compared: "#n" for the session's nth showing. */
function showing(id) {
  const match = DIALOG_ID.exec(id);
  assert.ok(match, `not a dialog id of the session's own: ${id}`);
  return `#${match[1]}`;
}
/** The id of this session's nth showing (its first dialog gives the session's part of the id). */
const dialogId = (seen, n) => seen.events.find((event) => DIALOGS.has(event.method)).id.replace(/[0-9]+$/, String(n));
/** Events as compared: a status or notice id is a fresh UUID each time, so it is checked and dropped; a dialog's is its showing. */
function plain(events) {
  return events.map((event) => {
    if (event.type !== "extension_ui_request") return event;
    if (DIALOGS.has(event.method)) return { ...event, id: showing(event.id) };
    assert.match(event.id, UUID);
    const { id, ...rest } = event;
    return rest;
  });
}

let passed = 0;
let failed = 0;
/** One check: its own fake daemon, and every session it opened is stopped after it. */
async function check(name, fn) {
  const daemon = await new FakeDaemon().listen();
  const sessions = [];
  const open = (options = {}) => {
    const calls = [];
    const fetchImpl = options.fetchImpl || ((url, init) => { calls.push({ url: String(url), method: init.method, body: init.body }); return fetch(url, init); });
    const session = new DaemonSession({
      baseUrl: daemon.url, token: options.token === undefined ? TOKEN : options.token, sessionId: options.sessionId || FIXTURE.sessionId,
      fetchImpl, responseTimeoutMs: 8000, reconnect: { baseMs: 1, maxMs: 4, maxAttempts: 3 },
      maxEvent: options.maxEvent, // undefined: the adapter's own limit
    });
    const seen = { session, calls, events: [], errors: [], exits: [], closed: [], resyncs: [] };
    session.on("event", (event) => { seen.events.push(event); ALL_EMITTED.push(event); tick(); });
    session.on("protocol-error", (text) => { seen.errors.push(text); tick(); });
    session.on("exit", (info) => { seen.exits.push(info); tick(); });
    session.on("dialog-closed", (info) => { seen.closed.push(info); tick(); });
    session.on("resync", (info) => { seen.resyncs.push(info); tick(); });
    sessions.push(session);
    return seen;
  };
  /** Start a session and send it hello, the snapshot and the first `deltas` deltas. */
  const connect = async (seen, deltas = FIXTURE.deltas.length) => {
    const at = daemon.streams.length;
    seen.session.start();
    const stream = await until("the stream request", () => daemon.streams[at]);
    stream.send(FIXTURE.hello, FIXTURE.snapshot, ...FIXTURE.deltas.slice(0, deltas));
    return stream;
  };
  try {
    await fn({ daemon, open, connect });
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${String(error && error.stack || error).split("\n").slice(0, 8).join("\n    ")}`);
    failed += 1;
  } finally {
    for (const session of sessions) await session.stop();
    await daemon.close();
  }
}

// ---- what the fixture's frames must become --------------------------------------

const at = (iso) => Date.parse(iso);
const user = (text, ts) => ({ role: "user", content: [{ type: "text", text }], timestamp: at(ts) });
const assistant = (text, ts) => ({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: at(ts) });
const system = (text, ts) => ({ role: "custom", customType: "coop-daemon-system", content: text, display: true, timestamp: at(ts) });
const said = (message) => [{ type: "message_start", message }, { type: "message_end", message }];
const status = (statusKey, statusText) => ({ type: "extension_ui_request", method: "setStatus", statusKey, ...(statusText ? { statusText } : {}) });
const notices = (events) => events.filter((event) => event.method === "notify").map((event) => [event.notifyType, event.message]);

const M1 = user("Tidy vSales.sql", "2026-12-04T09:00:00.000Z");
const M2 = assistant("I will read the view first. Café ☕ 🐝", "2026-12-04T09:00:02.000Z");
const M3 = system("The lineage docs are three days old.", "2026-12-04T09:00:03.000Z");
const M4 = user("Go ahead", "2026-12-04T09:00:10.000Z");
const M5 = assistant("Here is the plan.\n\n1. Reformat the view.", "2026-12-04T09:00:12.000Z");
const M6 = assistant("The view is reformatted.", "2026-12-04T09:00:30.000Z");

const PLAIN_APPROVAL = {
  type: "extension_ui_request", id: "#1", method: "confirm", title: "coop guardrails",
  message: [
    "coop wants to run edit_file (write local).",
    "Edits a tracked SQL file.",
    "Targets: sql/vSales.sql",
    "",
    "  path: sql/vSales.sql",
    "  edits: [{\"find\":\"select *\",\"replace\":\"SELECT\\n    SaleId,\\n    Amount\"}]",
    "",
    "Run it?",
  ].join("\n"),
};
const LAYOUT_QUESTION = {
  type: "extension_ui_request", id: "#2", method: "select",
  title: "Which layout should vSales.sql use?\n\nThe team standard is one column per line.",
  options: ["1. Cooptimize style (recommended) — Upper-case keywords, one column per line", "2. Keep as is — Fix the spacing only", "3. Type something."],
};
const PRODUCTION_APPROVAL = {
  type: "extension_ui_request", id: "#3", method: "confirm", title: "coop guardrails",
  message: [
    "PRODUCTION: coop wants to run sql_execute.",
    "Changes a production object.",
    "Targets: dbo.vSales",
    "",
    "  statement: ALTER VIEW dbo.vSales AS",
    "    SELECT SaleId, Amount FROM dbo.Sales;",
    "  target: warehouse",
    "",
    "This needs a separate production go-ahead, which a person gives outside this session. The coop window cannot approve it; you can decline it here.",
  ].join("\n"),
};
const NOTE_QUESTION = { type: "extension_ui_request", id: "#4", method: "input", title: "What should the change note say?" };

// hello, the snapshot and every delta of the fixture, in order (the four dialogs are the session's showings 1 to 4).
const BUILT = [
  ...said(M1), ...said(M2), status("coop-workflow", "Discovering"),
  ...said(M3), status("coop-workflow", "Planning"),
  ...said(M4), ...said(M5), status("coop-workflow", "Waiting for your approval"),
  PLAIN_APPROVAL, LAYOUT_QUESTION, PRODUCTION_APPROVAL, NOTE_QUESTION,
];

/** The conversation as the window's own timeline builds it from these events (app.mjs: dialogs and status go elsewhere). */
function timelineOf(events) {
  const tl = createTimeline();
  for (const event of events) if (event.type !== "extension_ui_request") applyEvent(tl, event);
  return tl;
}
const shown = (tl) => tl.items.map((item) => (item.kind === "assistant"
  ? ["assistant", item.blocks.map((block) => block.text).join("\n"), item.streaming]
  : [item.kind, item.text]));
const CONVERSATION = [
  ["user", "Tidy vSales.sql"],
  ["assistant", "I will read the view first. Café ☕ 🐝", false],
  ["custom", "The lineage docs are three days old."],
  ["user", "Go ahead"],
  ["assistant", "Here is the plan.\n\n1. Reformat the view.", false],
];

// ---- the checks ----------------------------------------------------------------

await check("hello: protocol version 1 is taken; any other version is a protocol error and the session stops", async ({ daemon, open }) => {
  const seen = open();
  seen.session.start();
  const stream = await until("the stream request", () => daemon.streams[0]);
  assert.equal(daemon.requests[0].auth, `Bearer ${TOKEN}`);
  stream.send({ ...FIXTURE.hello, protocolVersion: 2 }, FIXTURE.snapshot);
  await until("the session to stop", () => seen.exits.length);
  const reason = "The coop daemon speaks protocol version 2 and this coop window speaks version 1. Update coop.";
  assert.deepEqual(seen.errors, [reason]);
  assert.deepEqual(seen.exits, [{ code: null, reason, stderr: "" }]);
  assert.deepEqual(seen.events, [], "a frame of an unknown protocol reached the window");
  await soon("the stream to close", stream.closed);
  assert.equal(daemon.streams.length, 1, "the session reconnected after a version it cannot speak");
  assert.equal(seen.session.retryTimer, null);

  // A stream that does not say hello first is of no known version either.
  const silent = open();
  silent.session.start();
  (await until("the second stream request", () => daemon.streams[1])).send(FIXTURE.snapshot);
  await until("the session to stop", () => silent.exits.length);
  assert.deepEqual(silent.errors, ["The coop daemon's stream did not start with hello"]);
  assert.deepEqual(silent.events, []);

  // Version 1 goes on to the snapshot.
  const good = open();
  good.session.start();
  (await until("the third stream request", () => daemon.streams[2])).send(FIXTURE.hello, FIXTURE.snapshot);
  await until("the snapshot's messages", () => good.events.length >= 5);
  assert.deepEqual([good.errors, good.exits], [[], []]);
});

await check("a snapshot then deltas become the Pi events the window's timeline and dialog cards read", async ({ open, connect }) => {
  const seen = open();
  await connect(seen);
  await until("every frame's events", () => seen.events.length >= BUILT.length);
  assert.deepEqual(plain(seen.events), BUILT);
  assert.deepEqual([seen.errors, seen.exits, seen.closed, seen.resyncs], [[], [], [], []]);

  // The window's own timeline: one entry per message, the system message as a custom entry.
  assert.deepEqual(shown(timelineOf(seen.events)), CONVERSATION);

  // The window's own dialog readers: an approval card with its code block and verb, a question card.
  const approval = parseConfirm(PLAIN_APPROVAL.message);
  assert.deepEqual(approval.blocks.map((block) => block.kind), ["text", "code"]);
  assert.equal(approval.blocks[1].text, "path: sql/vSales.sql\nedits: [{\"find\":\"select *\",\"replace\":\"SELECT\\n    SaleId,\\n    Amount\"}]");
  assert.equal(approval.question, "Run it?");
  assert.deepEqual(confirmLabels({ title: PLAIN_APPROVAL.title, question: approval.question, message: PLAIN_APPROVAL.message }), { yes: "Run it", no: "No", risky: true });
  const question = parseQuestionSelect(LAYOUT_QUESTION.title, LAYOUT_QUESTION.options);
  assert.equal(question.question, LAYOUT_QUESTION.title);
  assert.deepEqual(question.options.map((option) => [option.label, option.description, option.other]), [
    ["Cooptimize style (recommended)", "Upper-case keywords, one column per line", false],
    ["Keep as is", "Fix the spacing only", false],
    ["Type something.", "", true],
  ]);

  // The same surface PiSession gives the window for open dialogs.
  assert.deepEqual(plain(seen.session.openDialogs()), [PLAIN_APPROVAL, LAYOUT_QUESTION, PRODUCTION_APPROVAL, NOTE_QUESTION]);
  assert.deepEqual(plain([seen.session.dialog(dialogId(seen, 4))]), [NOTE_QUESTION]);
  assert.equal(seen.session.dialog("nope"), undefined);

  // Commands answered from the snapshot and its deltas, in Pi's response envelope.
  const messages = await seen.session.request({ type: "get_messages" });
  assert.deepEqual(messages, { id: "d1", type: "response", command: "get_messages", success: true, data: { messages: [M1, M2, M3, M4, M5] } });
  assert.deepEqual(shown(loadMessages(createTimeline(), messages.data.messages)), CONVERSATION);
  assert.deepEqual(await seen.session.request({ type: "get_state" }), {
    id: "d2", type: "response", command: "get_state", success: true,
    data: {
      sessionId: FIXTURE.sessionId, isStreaming: false, isCompacting: false, messageCount: 5, pendingMessageCount: 0,
      daemon: { protocolVersion: 1, connected: true, seq: 11, clientId: "fixture-client", workflowPhase: "awaiting_approval", pendingApprovals: 2, pendingQuestions: 2 },
    },
  });
  assert.deepEqual(await seen.session.request({ type: "get_commands" }), { id: "d3", type: "response", command: "get_commands", success: true, data: { commands: [] } });
  // Anything else fails the way a Pi command fails; the window shows that failure (PARITY.md says how).
  assert.deepEqual(await seen.session.request({ type: "set_model", provider: "openai", modelId: "gpt-5" }), { id: "d4", type: "response", command: "set_model", success: false, error: "unsupported in daemon mode" });
  assert.deepEqual(await seen.session.request({ type: "bash", command: "dir" }), { id: "d5", type: "response", command: "bash", success: false, error: UNSUPPORTED });
});

await check("a dropped stream reconnects and the next snapshot is the truth: no message twice, dialogs follow the daemon", async ({ daemon, open, connect }) => {
  const seen = open();
  // Up to the production approval; the note question (the last delta) comes while the stream is down.
  const first = await connect(seen, FIXTURE.deltas.length - 1);
  await until("the first connection's events", () => seen.events.length >= BUILT.length - 1);
  const before = seen.events.length;
  first.drop();
  const second = await until("the reconnect", () => daemon.streams[1]);
  const M7 = assistant("Anything else?", "2026-12-04T09:00:40.000Z");
  second.send(
    FIXTURE.hello,
    // Before this connection's snapshot a delta is not applied: the snapshot carries it.
    { type: "delta", seq: 14, op: { kind: "workflow_updated", workflow: { ...FIXTURE.reconnect.snapshot.workflow, phase: "handoff" } } },
    FIXTURE.reconnect,
    // Deltas the snapshot already holds, by sequence number (a status, an
    // approval since settled, a message) and by message id.
    FIXTURE.deltas[1],
    FIXTURE.deltas[5],
    FIXTURE.deltas[2],
    { type: "delta", seq: 16, op: { kind: "message_added", message: FIXTURE.reconnect.snapshot.messages[5] } },
    { type: "delta", seq: 17, op: { kind: "message_added", message: { id: "msg_0007", ts: "2026-12-04T09:00:40.000Z", role: "assistant", text: "Anything else?" } } },
  );
  await until("the message after the reconnect", () => seen.events.some((event) => event.type === "message_end" && event.message.timestamp === M7.timestamp));
  assert.deepEqual(plain(seen.events.slice(before)), [
    status("coop-daemon", "Reconnecting to coop..."),
    ...said(M6), // the one message the window had not been shown
    status("coop-workflow", "Making changes"),
    NOTE_QUESTION, // asked while the stream was down
    status("coop-daemon"),
    ...said(M7),
  ]);
  // The timeline the window builds from everything it was sent: each message once.
  assert.deepEqual(shown(timelineOf(seen.events)), [...CONVERSATION, ["assistant", "The view is reformatted.", false], ["assistant", "Anything else?", false]]);
  // What the daemon no longer waits on is closed; what it still waits on is not asked twice.
  assert.deepEqual(seen.closed, [{ id: dialogId(seen, 1), outcome: "gone" }, { id: dialogId(seen, 2), outcome: "gone" }]);
  assert.deepEqual(plain(seen.session.openDialogs()), [PRODUCTION_APPROVAL, NOTE_QUESTION]);
  assert.equal(seen.events.filter((event) => event.id === dialogId(seen, 3)).length, 1);
  assert.equal(daemon.streams.length, 2);
  assert.deepEqual([seen.errors, seen.exits, seen.resyncs], [[], [], []]);

  // The same state again changes nothing (the status line is the marker that it was read).
  const again = seen.events.length;
  const current = { ...FIXTURE.reconnect.snapshot, seq: 17, messages: [...FIXTURE.reconnect.snapshot.messages, { id: "msg_0007", ts: "2026-12-04T09:00:40.000Z", role: "assistant", text: "Anything else?" }] };
  second.send({ type: "snapshot", snapshot: current }, { type: "delta", seq: 18, op: { kind: "workflow_updated", workflow: { ...current.workflow, phase: "verify" } } });
  await until("the marker", () => seen.events.length > again);
  assert.deepEqual(plain(seen.events.slice(again)), [status("coop-workflow", "Verifying")]);

  // A conversation that is not the one shown plus more cannot be repaired with
  // message events: the window is told to reload it, and get_messages has it.
  const rewritten = { ...current, seq: 19, workflow: { ...current.workflow, phase: "verify" }, messages: [current.messages[0], current.messages[3]] };
  second.send({ type: "snapshot", snapshot: rewritten });
  await until("the resync", () => seen.resyncs.length);
  assert.deepEqual(seen.resyncs, [{ reason: "snapshot" }]);
  assert.equal(seen.events.length, again + 1, "a rewritten conversation was sent as message events");
  assert.deepEqual((await seen.session.request({ type: "get_messages" })).data.messages, [M1, M4]);
});

await check("seq: a delta or a snapshot without a whole-number seq is a protocol error and is not applied", async ({ daemon, open, connect }) => {
  const DELTA = "The coop daemon sent a delta without a sequence number";
  const SNAPSHOT = "The coop daemon sent a snapshot without a sequence number";
  const NOT_JSON = "The coop daemon sent a frame that is not JSON";
  const seen = open();
  const stream = await connect(seen);
  await until("every frame's events", () => seen.events.length >= BUILT.length);
  const before = seen.events.length;

  // What each of these deltas would do if it were applied: a message, a status, a card closed, a card opened.
  const message = { kind: "message_added", message: { id: "msg_unsequenced", ts: "2026-12-04T09:00:50.000Z", role: "assistant", text: "Not in the sequence." } };
  const workflow = { kind: "workflow_updated", workflow: { phase: "handoff" } };
  const resolved = { kind: "approval_resolved", approvalId: "apr_plain01", approved: true };
  const asked = { kind: "question_requested", question: { ...FIXTURE.deltas[8].op.question, questionId: "q_unsequenced" } };
  stream.send({ type: "delta", op: message }); // seq missing
  stream.send({ type: "delta", seq: null, op: workflow });
  stream.send({ type: "delta", seq: "12", op: resolved }); // a string
  stream.send({ type: "delta", seq: 12.5, op: asked }); // not a whole number
  stream.raw(`data: {"type":"delta","seq":1e999,"op":${JSON.stringify(message)}}\n\n`); // reads as Infinity
  stream.raw(`data: {"type":"delta","seq":9007199254740993,"op":${JSON.stringify(workflow)}}\n\n`); // past the whole numbers a double holds
  stream.raw(`data: {"type":"delta","seq":NaN,"op":${JSON.stringify(message)}}\n\n`); // NaN is not JSON: the whole frame is refused
  // The next delta of the sequence is applied, and is the only thing the window sees.
  stream.send({ type: "delta", seq: 12, op: { kind: "workflow_updated", workflow: { phase: "execute" } } });
  await until("the next delta of the sequence", () => seen.events.length > before);
  assert.deepEqual(plain(seen.events.slice(before)), [status("coop-workflow", "Making changes")]);
  assert.deepEqual(seen.errors, [DELTA, DELTA, DELTA, DELTA, DELTA, DELTA, NOT_JSON]);
  assert.deepEqual(seen.closed, []);
  assert.deepEqual(plain(seen.session.openDialogs()), [PLAIN_APPROVAL, LAYOUT_QUESTION, PRODUCTION_APPROVAL, NOTE_QUESTION]);
  const state = (await seen.session.request({ type: "get_state" })).data;
  assert.deepEqual([state.messageCount, state.daemon.seq, state.daemon.workflowPhase], [5, 12, "execute"]);

  // A snapshot without a usable seq is not taken. Read as 0 it would put the
  // window behind every delta it has applied, and each would be applied again.
  const other = FIXTURE.reconnect.snapshot; // another state: a sixth message, two dialogs gone
  for (const seq of [undefined, null, "15", 1.5, -1]) stream.send({ type: "snapshot", snapshot: { ...other, seq } });
  stream.raw(`data: ${JSON.stringify({ type: "snapshot", snapshot: { ...other, seq: "NaN" } }).replace("\"NaN\"", "NaN")}\n\n`);
  // A delta the window holds already (seq 4, "Planning"), then the next of the sequence.
  stream.send(FIXTURE.deltas[1], { type: "delta", seq: 13, op: { kind: "workflow_updated", workflow: { phase: "verify" } } });
  await until("the delta after the snapshots", () => seen.events.length > before + 1);
  assert.deepEqual(plain(seen.events.slice(before + 1)), [status("coop-workflow", "Verifying")]);
  assert.deepEqual(seen.errors.slice(7), [SNAPSHOT, SNAPSHOT, SNAPSHOT, SNAPSHOT, SNAPSHOT, NOT_JSON]);
  assert.deepEqual([seen.closed, seen.resyncs, seen.exits], [[], [], []]);
  assert.equal(seen.session.openDialogs().length, 4);
  assert.equal((await seen.session.request({ type: "get_state" })).data.daemon.seq, 13);

  // A connection's first snapshot without a seq shows nothing, and no delta is applied until a good one comes.
  const fresh = open();
  fresh.session.start();
  const next = await until("the second stream request", () => daemon.streams[1]);
  const { seq, ...unsequenced } = FIXTURE.snapshot.snapshot;
  assert.equal(seq, 2);
  next.send(FIXTURE.hello, { type: "snapshot", snapshot: unsequenced }, FIXTURE.deltas[0]);
  await until("the snapshot to be refused", () => fresh.errors.length);
  assert.deepEqual(fresh.events, []);
  next.send(FIXTURE.snapshot, FIXTURE.deltas[1]);
  await until("the delta after the good snapshot", () => fresh.events.length >= 6);
  // The message of the delta sent behind the refused snapshot (seq 3) is not there.
  assert.deepEqual(plain(fresh.events), [...said(M1), ...said(M2), status("coop-workflow", "Discovering"), status("coop-workflow", "Planning")]);
  assert.deepEqual([fresh.errors, fresh.exits], [[SNAPSHOT], []]);

  // A negative seq is a whole number and still no place in the sequence: it is reported as the others are, not dropped without a word.
  const reported = seen.errors.length;
  const shownBefore = seen.events.length;
  stream.send({ type: "delta", seq: -1, op: { kind: "workflow_updated", workflow: { phase: "handoff" } } });
  stream.send({ type: "delta", seq: -9007199254740991, op: message });
  stream.send({ type: "delta", seq: 14, op: { kind: "workflow_updated", workflow: { phase: "plan" } } });
  await until("the delta after the negative ones", () => seen.events.length > shownBefore);
  assert.deepEqual(seen.errors.slice(reported), [DELTA, DELTA]);
  assert.deepEqual(plain(seen.events.slice(shownBefore)), [status("coop-workflow", "Planning")]);
  const after = (await seen.session.request({ type: "get_state" })).data;
  assert.deepEqual([after.messageCount, after.daemon.seq, after.daemon.workflowPhase, seen.exits], [5, 14, "plan", []]);
});

await check("a frame split across chunks, CRLF and CR line ends, keepalive comments and multi-line data read the same", async ({ daemon, open }) => {
  // The fixture's stream written three ways (LF with other fields and
  // keepalive comments, CRLF with the JSON over several data lines, bare CR),
  // then cut into pieces of one to seven bytes on the way in: inside frames,
  // inside "é" and "☕", and between the CR and the LF of every other CRLF.
  const frames = [FIXTURE.hello, FIXTURE.snapshot, ...FIXTURE.deltas];
  let wire = ": connected\n\n";
  frames.forEach((frame, index) => {
    const json = JSON.stringify(frame);
    if (index % 3 === 0) wire += `event: message\nid: ${index}\ndata: ${json}\n\n: keepalive\n\n`;
    else if (index % 3 === 1) wire += `${JSON.stringify(frame, null, 1).split("\n").map((line) => `data: ${line}\r\n`).join("")}\r\n:\r\n`;
    else wire += `retry: 1000\rdata:${json}\r\r`;
  });
  const bytes = Buffer.from(wire, "utf8");
  const sizes = [1, 2, 3, 5, 1, 7];
  let pieces = 0;
  let crlf = 0;
  let splitCrlf = 0;
  const fetchImpl = async (url, init) => {
    const response = await fetch(url, init);
    if (!String(url).endsWith("/stream")) return response;
    const cut = new TransformStream({
      transform(chunk, controller) {
        for (let i = 0; i < chunk.length;) {
          let end = Math.min(chunk.length, i + sizes[pieces++ % sizes.length]);
          for (let at = i; at < end; at++) {
            if (chunk[at] !== 13 || chunk[at + 1] !== 10) continue;
            if (crlf++ % 2 === 0) { end = at + 1; splitCrlf += 1; } // this piece ends on the CR
            else if (end === at + 1) end = at + 2; // this one keeps its CRLF whole
            break;
          }
          controller.enqueue(chunk.subarray(i, end));
          i = end;
        }
      },
    });
    return new Response(response.body.pipeThrough(cut), { status: response.status, headers: response.headers });
  };
  const seen = open({ fetchImpl });
  seen.session.start();
  const stream = await until("the stream request", () => daemon.streams[0]);
  // The daemon's own writes end mid-frame too.
  const half = Math.floor(bytes.length / 2) + 1;
  stream.raw(bytes.subarray(0, half));
  stream.raw(bytes.subarray(half));
  await until("every frame's events", () => seen.events.length >= BUILT.length);
  assert.ok(pieces > bytes.length / 7 && pieces > 500, `the stream arrived in ${pieces} pieces`);
  assert.ok(splitCrlf > 20 && crlf - splitCrlf > 20, `${splitCrlf} of ${crlf} CRLFs were cut in two`);
  assert.deepEqual(plain(seen.events), BUILT);
  assert.deepEqual([seen.errors, seen.exits], [[], []]);

  // One frame that is not JSON is reported and the stream goes on.
  stream.raw("data: {not json\n\n");
  stream.send({ type: "delta", seq: 12, op: { kind: "workflow_updated", workflow: { phase: "execute" } } });
  await until("the frame after the bad one", () => seen.events.length > BUILT.length);
  assert.deepEqual(seen.errors, ["The coop daemon sent a frame that is not JSON"]);
  assert.deepEqual(plain(seen.events.slice(BUILT.length)), [status("coop-workflow", "Making changes")]);
});

await check("a frame over the limit is never put together: the parser stops there, and the session drops the stream for the next snapshot", async ({ daemon, open }) => {
  const TOO_LONG = "The coop daemon sent a frame longer than the window accepts.";
  const thrown = { message: TOO_LONG };
  // The parser alone, one event limited to 100 characters.
  const parse = () => {
    const got = [];
    return { got, parser: new SseParser((data) => got.push(data), { maxEvent: 100 }) };
  };

  // An event of exactly the limit is taken (the line "data: " and 94 characters).
  const edge = parse();
  edge.parser.push(`data: ${"x".repeat(94)}\n\n`);
  assert.deepEqual(edge.got, ["x".repeat(94)]);

  // Over the limit in ONE chunk, between two good events: the one before it is
  // delivered, the long one never is, and nothing after it is read.
  const one = parse();
  assert.throws(() => one.parser.push(`data: {"n":1}\n\ndata: ${"x".repeat(95)}\n\ndata: {"n":2}\n\n`), thrown);
  assert.deepEqual(one.got, ["{\"n\":1}"]);
  assert.throws(() => one.parser.push("data: {\"n\":3}\n\n"), thrown);
  assert.deepEqual(one.got, ["{\"n\":1}"]);

  // The data lines of one event count together: eight short lines fit, ten do not.
  const eight = parse();
  eight.parser.push(`${"data: 0123456789\n".repeat(8)}\n`);
  assert.deepEqual(eight.got, [Array(8).fill("0123456789").join("\n")]);
  const ten = parse();
  assert.throws(() => ten.parser.push(`${"data: 0123456789\n".repeat(10)}\n`), thrown);
  assert.deepEqual(ten.got, []);
  // A line that is not data is held to the limit while it is read, too.
  assert.throws(() => parse().parser.push(`: ${"k".repeat(200)}`), thrown);

  // Over the limit ACROSS chunks: neither chunk is too long, the line they make is.
  const across = parse();
  across.parser.push(`data: ${"x".repeat(60)}`);
  assert.throws(() => across.parser.push("x".repeat(60)), thrown);
  // The long line's tail, and the frames behind it, are not read as new events.
  assert.throws(() => across.parser.push("x\n\ndata: {\"tail\":true}\n\n"), thrown);
  assert.throws(() => across.parser.push("data: {\"later\":true}\n\n"), thrown);
  assert.deepEqual(across.got, []);

  // The session, with a limit of 2000 characters and its stream arriving in
  // pieces of 256 bytes, so the long frame is over the limit across chunks.
  const pieces = async (url, init) => {
    const response = await fetch(url, init);
    if (!String(url).endsWith("/stream")) return response;
    const cut = new TransformStream({ transform(chunk, controller) { for (let i = 0; i < chunk.length; i += 256) controller.enqueue(chunk.subarray(i, i + 256)); } });
    return new Response(response.body.pipeThrough(cut), { status: response.status, headers: response.headers });
  };
  const seen = open({ fetchImpl: pieces, maxEvent: 2000 });
  seen.session.start();
  const first = await until("the stream request", () => daemon.streams[0]);
  first.send(FIXTURE.hello, FIXTURE.snapshot);
  await until("the snapshot", () => seen.events.length >= 5);
  const before = seen.events.length;
  // A message of 5000 characters, and behind it a delta that is fine.
  first.send({ type: "delta", seq: 3, op: { kind: "message_added", message: { id: "msg_long", ts: "2026-12-04T09:00:03.000Z", role: "assistant", text: "y".repeat(5000) } } }, FIXTURE.deltas[1]);
  // The window lets go of that stream: what is behind the long frame cannot be told into frames.
  await soon("the stream to be dropped", first.closed);
  const second = await until("the reconnect", () => daemon.streams[1]);
  assert.deepEqual(seen.errors, [TOO_LONG]);
  // Neither the long message nor the delta behind it was applied.
  assert.deepEqual(plain(seen.events.slice(before)), [status("coop-daemon", "Reconnecting to coop...")]);
  // The next connection's snapshot is the truth, and its deltas are read again.
  second.send(FIXTURE.hello, FIXTURE.snapshot, FIXTURE.deltas[1]);
  await until("the delta after the reconnect", () => seen.events.length >= before + 3);
  assert.deepEqual(plain(seen.events.slice(before + 1)), [status("coop-daemon"), status("coop-workflow", "Planning")]);
  assert.deepEqual([seen.errors, seen.exits], [[TOO_LONG], []]);
  assert.deepEqual(shown(timelineOf(seen.events)), CONVERSATION.slice(0, 2));

  // A daemon whose snapshot is always over the limit: the first try and three more, then the session ends and says why.
  const small = open({ maxEvent: 200 });
  small.session.start();
  for (let n = 2; n < 6; n++) (await until("the next stream request", () => daemon.streams[n])).send(FIXTURE.hello, FIXTURE.snapshot);
  await until("the session to give up", () => small.exits.length);
  assert.deepEqual(small.exits, [{ code: null, reason: "the coop daemon sent a frame longer than the window accepts; gave up after 3 tries", stderr: "" }]);
  assert.deepEqual(small.errors, Array(4).fill(TOO_LONG));
  assert.deepEqual(plain(small.events), [status("coop-daemon", "Reconnecting to coop...")]);
  assert.equal(daemon.streams.length, 6);
});

await check("401 (and 403, 404) on the stream end the session with the reason; other failures retry a bounded number of times", async ({ daemon, open }) => {
  const wrong = open({ token: "not-the-token" });
  wrong.session.start();
  await until("the session to stop", () => wrong.exits.length);
  assert.deepEqual(wrong.exits, [{ code: null, reason: "the coop daemon did not accept this window's token (HTTP 401)", stderr: "" }]);
  assert.equal(daemon.requests.length, 1, "the session tried again with a token the daemon refused");
  assert.equal(wrong.session.retryTimer, null);
  assert.deepEqual([wrong.events, wrong.errors], [[], []]);
  await assert.rejects(wrong.session.request({ type: "get_state" }), /The coop daemon session is not running/);

  const missing = open({ sessionId: "ses_missing" });
  missing.session.start();
  await until("the session to stop", () => missing.exits.length);
  assert.deepEqual(missing.exits, [{ code: null, reason: "the coop daemon has no such session (HTTP 404)", stderr: "" }]);
  assert.equal(daemon.requests.length, 2);

  daemon.streamStatus = 403;
  const refused = open();
  refused.session.start();
  await until("the session to stop", () => refused.exits.length);
  assert.deepEqual(refused.exits, [{ code: null, reason: "the coop daemon refused this window (HTTP 403)", stderr: "" }]);
  assert.equal(daemon.requests.length, 3);

  // A daemon that is not ready is tried again: the first try, then three more, then the session ends.
  daemon.streamStatus = 503;
  const busy = open();
  busy.session.start();
  await until("the session to give up", () => busy.exits.length);
  assert.deepEqual(busy.exits, [{ code: null, reason: "the coop daemon answered HTTP 503; gave up after 3 tries", stderr: "" }]);
  assert.equal(daemon.requests.length, 3 + 4);
  assert.deepEqual(plain(busy.events), [status("coop-daemon", "Reconnecting to coop...")]);

  // The token goes to this computer only.
  for (const baseUrl of ["http://daemon.example:4100", "https://127.0.0.1:4100", "http://user:pw@127.0.0.1:4100", "not a url"]) {
    assert.throws(() => new DaemonSession({ baseUrl, token: TOKEN, sessionId: "s" }), /The coop daemon's address/);
  }
  assert.throws(() => new DaemonSession({ baseUrl: daemon.url, token: "", sessionId: "s" }), /needs a token/);
});

await check("prompt posts exactly one turn with a fresh requestId and answers in Pi's envelope", async ({ daemon, open, connect }) => {
  const seen = open();
  await connect(seen, 0);
  // The window sends prompt with no deadline (main.mjs, WAITS_ON_WORK).
  const first = await seen.session.request({ type: "prompt", message: "Tidy vSales.sql" }, { timeoutMs: 0 });
  const second = await seen.session.request({ type: "prompt", message: "Tidy vSales.sql" });
  const turns = daemon.posts("turns");
  assert.equal(turns.length, 2, "one prompt is one POST");
  assert.deepEqual(daemon.posts().length, 2);
  for (const turn of turns) {
    assert.deepEqual(Object.keys(turn.body).sort(), ["requestId", "text"]);
    assert.match(turn.body.requestId, UUID);
    assert.equal(turn.body.text, "Tidy vSales.sql");
    assert.equal(turn.auth, `Bearer ${TOKEN}`);
    assert.equal(turn.session, FIXTURE.sessionId);
  }
  assert.notEqual(turns[0].body.requestId, turns[1].body.requestId, "two prompts shared a requestId, so the daemon would drop the second");
  assert.deepEqual(first, { id: "d1", type: "response", command: "prompt", success: true, data: { requestId: turns[0].body.requestId, duplicate: false } });
  assert.deepEqual(second, { id: "d2", type: "response", command: "prompt", success: true, data: { requestId: turns[1].body.requestId, duplicate: false } });

  // The daemon's turn is text: an image is refused, not dropped; nothing is posted.
  assert.deepEqual(await seen.session.request({ type: "prompt", message: "Look", images: [{ type: "image", data: "AAAA", mimeType: "image/png" }] }),
    { id: "d3", type: "response", command: "prompt", success: false, error: "unsupported in daemon mode: images" });
  assert.equal(daemon.posts().length, 2);

  // A refusal is Pi's failure envelope with what the daemon said, never a throw.
  daemon.respond = () => [500, { error: "Session not found: ses_fixture01" }];
  assert.deepEqual(await seen.session.request({ type: "prompt", message: "Again" }),
    { id: "d4", type: "response", command: "prompt", success: false, error: "the coop daemon answered HTTP 500: Session not found: ses_fixture01" });
  daemon.respond = () => [200, { accepted: false }];
  assert.equal((await seen.session.request({ type: "prompt", message: "Again" })).success, false);
});

await check("an approval is answered with a POST of { approved }; one that needs a production go-ahead cannot be approved from the window", async ({ daemon, open, connect }) => {
  const seen = open();
  const stream = await connect(seen);
  await until("the dialogs", () => seen.session.openDialogs().length === 4);

  // The plain approval: Yes posts { approved: true } and nothing else.
  // An answer that says neither yes nor no is not one: the card stays, nothing is sent.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1) }), false);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: "true" }), false);
  assert.deepEqual(plain([seen.session.dialog(dialogId(seen, 1))]), [PLAIN_APPROVAL]);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: true }), true);
  assert.equal(seen.session.dialog(dialogId(seen, 1)), undefined);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: true }), false, "one dialog took two answers");
  await until("the approval's POST", () => daemon.posts("approvals/apr_plain01").length);
  assert.deepEqual(daemon.posts().map((post) => [post.tail, post.raw, post.auth]), [["approvals/apr_plain01", "{\"approved\":true}", `Bearer ${TOKEN}`]]);
  // The daemon's own frame settles it; the window's card is already closed.
  stream.send(FIXTURE.resolved.approval);

  // The production approval is a card the window reads as risky, with no verb to approve by.
  const card = seen.session.dialog(dialogId(seen, 3));
  assert.deepEqual(plain([card]), [PRODUCTION_APPROVAL]);
  assert.equal(parseConfirm(card.message).question, "");
  // The phone's classifier keeps it at the desk (decline only), as with Pi's PRODUCTION confirms.
  assert.deepEqual([classifyQuestion(card, "i".repeat(22)).phone, classifyQuestion(card, "i".repeat(22)).reason], ["desktop", "production"]);

  // Approving it sends nothing at all.
  const posted = daemon.posts().length;
  const called = seen.calls.length;
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 3), confirmed: true }), false);
  assert.equal(seen.calls.length, called, "approving a production action called the daemon");
  // A real round trip after it: had anything been sent, it would be on the daemon's list before this.
  await seen.session.request({ type: "abort" });
  assert.deepEqual(daemon.posts().slice(posted).map((post) => post.tail), ["abort"]);
  assert.deepEqual(seen.calls.slice(called).map((call) => call.url.split("/").pop()), ["abort"]);
  // The person is told why, and the approval is still open (under a new dialog id, the session's fifth showing) to decline.
  assert.deepEqual(notices(seen.events), [["warning", "This needs a separate production go-ahead, which a person gives outside this session. The coop window cannot approve it; you can decline it here."]]);
  const again = { ...PRODUCTION_APPROVAL, id: "#5" };
  assert.deepEqual(plain([seen.events.at(-1)]), [again]);
  assert.deepEqual(seen.session.openDialogs().map((dialog) => showing(dialog.id)), ["#2", "#4", "#5"]);

  // No (or Esc) declines it: { approved: false }, and still nothing more.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 5), cancelled: true }), true);
  await until("the decline's POST", () => daemon.posts("approvals/apr_prod01").length);
  assert.deepEqual(daemon.posts("approvals/apr_prod01").map((post) => post.raw), ["{\"approved\":false}"]);
  stream.send({ type: "delta", seq: 13, op: { kind: "approval_resolved", approvalId: "apr_prod01", approved: false } });

  // An approval of a kind this window does not know can only be declined too.
  const odd = structuredClone(FIXTURE.deltas[5]);
  Object.assign(odd, { seq: 14 });
  Object.assign(odd.op.approval, { approvalId: "apr_odd01" });
  odd.op.approval.decision.action = "require_two_people";
  stream.send(odd);
  await until("the unknown approval", () => seen.session.dialog(dialogId(seen, 6)));
  assert.match(seen.session.dialog(dialogId(seen, 6)).message, /does not know this kind of approval, so it cannot approve it; you can decline it here\.$/);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 6), confirmed: true }), false);
  assert.equal(daemon.posts("approvals/apr_odd01").length, 0);
  assert.deepEqual(notices(seen.events).at(-1), ["warning", "The coop window does not know this kind of approval, so it cannot approve it; you can decline it here."]);

  // An approval settled somewhere else (another client, the desk) closes its card here.
  stream.send({ type: "delta", seq: 15, op: { kind: "approval_resolved", approvalId: "apr_odd01", approved: true } });
  await until("the card to close", () => seen.closed.length);
  assert.deepEqual(seen.closed, [{ id: dialogId(seen, 7), outcome: "approved" }]);
  assert.equal(daemon.posts("approvals/apr_odd01").length, 0);
});

await check("questions: an option posts its id, typed text posts freeText, a resolved question closes its card", async ({ daemon, open, connect }) => {
  const seen = open();
  const stream = await connect(seen);
  await until("the dialogs", () => seen.session.openDialogs().length === 4);

  // Only what was offered is an answer.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 2), value: "4. Delete the view" }), false);
  assert.deepEqual(plain([seen.session.dialog(dialogId(seen, 2))]), [LAYOUT_QUESTION]);
  // "Type something." asks for the text in an input card on the same question.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 2), value: "3. Type something." }), true);
  const typed = { type: "extension_ui_request", id: "#5", method: "input", title: LAYOUT_QUESTION.title, placeholder: "Type your answer" };
  assert.deepEqual(plain([seen.events.at(-1)]), [typed]);
  assert.equal(daemon.posts().length, 0);
  // Esc there goes back to the options.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 5), cancelled: true }), true);
  assert.deepEqual(plain([seen.events.at(-1)]), [{ ...LAYOUT_QUESTION, id: "#6" }]);
  // An option is answered by its id.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 6), value: "2. Keep as is — Fix the spacing only" }), true);
  await until("the answer's POST", () => daemon.posts("questions/q_layout01").length);
  assert.deepEqual(daemon.posts().map((post) => [post.tail, post.raw]), [["questions/q_layout01", "{\"selectedOptionId\":\"opt_keep\"}"]]);
  stream.send(FIXTURE.resolved.question);

  // A question with no options is an input card; its text is the answer.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 4), value: "Reformatted vSales" }), true);
  await until("the typed answer's POST", () => daemon.posts("questions/q_note01").length);
  assert.deepEqual(daemon.posts("questions/q_note01").map((post) => post.raw), ["{\"freeText\":\"Reformatted vSales\"}"]);

  // A question answered somewhere else closes its card here.
  const asked = structuredClone(FIXTURE.deltas[6]);
  Object.assign(asked, { seq: 20 });
  Object.assign(asked.op.question, { questionId: "q_other01" });
  stream.send(asked, { type: "delta", seq: 21, op: { kind: "question_resolved", response: { questionId: "q_other01", freeText: "from the terminal", answeredAt: "2026-12-04T09:01:00.000Z" } } });
  await until("the card to close", () => seen.closed.length);
  assert.deepEqual(seen.closed, [{ id: dialogId(seen, 7), outcome: "answered" }]);
  assert.equal(seen.session.dialog(dialogId(seen, 7)), undefined);

  // The daemon cannot withdraw a question: Esc leaves it open and says so.
  const second = structuredClone(asked);
  Object.assign(second, { seq: 22 });
  Object.assign(second.op.question, { questionId: "q_other02" });
  stream.send(second);
  await until("the next question", () => seen.session.dialog(dialogId(seen, 8)));
  const posts = daemon.posts().length;
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 8), cancelled: true }), true);
  assert.deepEqual(notices(seen.events), [["warning", "coop is still waiting for an answer to that question."]]);
  assert.deepEqual(seen.session.openDialogs().map((dialog) => showing(dialog.id)), ["#1", "#3", "#9"]);
  assert.equal(daemon.posts().length, posts);
});

await check("an answer the daemon did not get opens the dialog again; one it refuses closes it", async ({ daemon, open, connect }) => {
  const seen = open();
  await connect(seen);
  await until("the dialogs", () => seen.session.openDialogs().length === 4);
  daemon.respond = () => [500, { error: "boom" }];
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: true }), true);
  await until("the approval to open again", () => seen.session.dialog(dialogId(seen, 5)));
  assert.deepEqual(plain([seen.events.at(-1)]), [{ ...PLAIN_APPROVAL, id: "#5" }]);
  assert.deepEqual(notices(seen.events), [["error", "coop did not get your answer, so the question is open again."]]);
  // The daemon's 403 is "no such approval" (settled elsewhere, or not this window's to settle).
  daemon.respond = () => [403, { ok: false, error: "Unknown approvalId: apr_plain01" }];
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 5), confirmed: false }), true);
  await until("the notice", () => notices(seen.events).length === 2);
  assert.deepEqual(notices(seen.events)[1], ["warning", "That question is no longer open; coop did not use your answer."]);
  assert.deepEqual(seen.session.openDialogs().map((dialog) => showing(dialog.id)), ["#2", "#3", "#4"]);
  assert.deepEqual(daemon.posts().map((post) => post.raw), ["{\"approved\":true}", "{\"approved\":false}"]);
});

await check("abort: a daemon without the route (404) answers success false and does not throw", async ({ daemon, open, connect }) => {
  const seen = open();
  await connect(seen, 0);
  assert.deepEqual(await seen.session.request({ type: "abort" }), { id: "d1", type: "response", command: "abort", success: false, error: "the coop daemon cannot stop a turn yet" });
  assert.deepEqual(daemon.posts().map((post) => [post.tail, post.raw]), [["abort", "{}"]]);
  // With the route, it is Pi's bare success.
  daemon.respond = (tail) => (tail === "abort" ? [200, { ok: true }] : undefined);
  assert.deepEqual(await seen.session.request({ type: "abort" }), { id: "d2", type: "response", command: "abort", success: true });
  assert.deepEqual([seen.errors, seen.exits], [[], []]);
});

await check("stop() closes the stream and emits exit once; waiting requests are rejected and nothing reconnects", async ({ daemon, open, connect }) => {
  const seen = open();
  const stream = await connect(seen);
  await until("the dialogs", () => seen.session.openDialogs().length === 4);
  // A prompt the daemon is still holding when the window closes.
  daemon.respond = () => "hold";
  const waiting = seen.session.request({ type: "prompt", message: "Tidy vSales.sql" }, { timeoutMs: 0 });
  const rejected = assert.rejects(waiting, /The coop daemon session ended/);
  await until("the held prompt", () => daemon.posts("turns").length);
  await seen.session.stop();
  await seen.session.stop();
  await soon("the held prompt to be rejected", rejected);
  await soon("the stream to close", stream.closed); // the daemon saw this window's stream close
  assert.deepEqual(seen.exits, [{ code: 0, reason: "", stderr: "" }]);
  assert.equal(seen.session.exited, true);
  assert.deepEqual(seen.session.openDialogs(), []);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: true }), false);
  await assert.rejects(seen.session.request({ type: "get_state" }), /The coop daemon session is not running/);
  assert.equal(daemon.streams.length, 1);
  assert.equal(seen.session.retryTimer, null);
  assert.equal(daemon.posts("approvals/apr_plain01").length, 0);
  assert.throws(() => seen.session.start(), /already started/);
});

await check("stop() from inside an event listener: nothing more is emitted and no dialog is left open", async ({ daemon, open }) => {
  // The fixture's first snapshot with something of every kind in it: two messages, a workflow phase, an approval and a question.
  const full = { type: "snapshot", snapshot: { ...FIXTURE.snapshot.snapshot, pendingApprovals: [FIXTURE.deltas[5].op.approval], pendingQuestions: [FIXTURE.deltas[6].op.question] } };
  /** A session whose own listener leaves it, on the first event `when` picks (seen.events holds that event already). */
  const stopsOn = (when) => {
    const seen = open();
    let left = false;
    seen.session.on("event", (event) => { if (!left && when(event)) { left = true; seen.session.stop(); } });
    return seen;
  };
  const STOPPED = [{ code: 0, reason: "", stderr: "" }];

  // On the first message while the snapshot is replayed: not that message's end, not the next message, no status, no card.
  const replay = stopsOn((event) => event.type === "message_start");
  replay.session.start();
  (await until("the stream request", () => daemon.streams[0])).send(FIXTURE.hello, full);
  await until("the session to stop", () => replay.exits.length);
  assert.deepEqual(replay.events, [{ type: "message_start", message: M1 }]);
  assert.deepEqual(replay.session.openDialogs(), []);
  assert.deepEqual([replay.exits, replay.errors, replay.closed], [STOPPED, [], []]);
  // The snapshot it left in the middle of is not taken: not its seq, its client id or its workflow phase.
  assert.deepEqual([replay.session.seq, replay.session.clientId, replay.session.workflowPhase, [...replay.session.statuses]], [0, "", "", []]);

  // On the workflow's status line, after the messages: the cards are not opened.
  const phase = stopsOn((event) => event.method === "setStatus");
  phase.session.start();
  (await until("the second stream request", () => daemon.streams[1])).send(FIXTURE.hello, full);
  await until("the session to stop", () => phase.exits.length);
  assert.deepEqual(plain(phase.events), [...said(M1), ...said(M2), status("coop-workflow", "Discovering")]);
  assert.deepEqual(phase.session.openDialogs(), []);
  assert.deepEqual(phase.exits, STOPPED);
  // It left before the snapshot's asks were read, so the snapshot does not count as read to the end.
  assert.equal(phase.session.synced, false);

  // On the notice that a production approval cannot be approved here: the card is not put back.
  const notice = stopsOn((event) => event.method === "notify");
  notice.session.start();
  (await until("the third stream request", () => daemon.streams[2])).send(FIXTURE.hello, { type: "snapshot", snapshot: { ...FIXTURE.snapshot.snapshot, pendingApprovals: [FIXTURE.deltas[7].op.approval] } });
  await until("the production card", () => notice.session.openDialogs().length === 1);
  const shownBefore = notice.events.length;
  assert.equal(notice.session.answer({ type: "extension_ui_response", id: notice.session.openDialogs()[0].id, confirmed: true }), false);
  assert.deepEqual(notices(notice.events.slice(shownBefore)), [["warning", "This needs a separate production go-ahead, which a person gives outside this session. The coop window cannot approve it; you can decline it here."]]);
  assert.equal(notice.events.length, shownBefore + 1, "a card was shown after the session ended");
  assert.deepEqual(notice.session.openDialogs(), []);
  assert.deepEqual(notice.exits, STOPPED);
  assert.equal(daemon.posts().length, 0);

  // On a card that a reconnect's snapshot opens: the question behind it is not
  // opened, and the "Reconnecting" line is not taken away on a session that has ended.
  const card = stopsOn((event) => event.method === "confirm");
  card.session.start();
  const first = await until("the fourth stream request", () => daemon.streams[3]);
  first.send(FIXTURE.hello, FIXTURE.snapshot);
  await until("the first snapshot", () => card.events.length >= 5);
  first.drop();
  (await until("the reconnect", () => daemon.streams[4])).send(FIXTURE.hello, full);
  await until("the session to stop", () => card.exits.length);
  assert.deepEqual(plain(card.events.slice(5)), [status("coop-daemon", "Reconnecting to coop..."), PLAIN_APPROVAL]);
  assert.deepEqual(card.session.openDialogs(), []);
  assert.deepEqual([card.exits, card.errors, card.closed], [STOPPED, [], []]);

  // On the first card of a snapshot whose later asks have ids the window refuses ("..", "."):
  // the session has ended, so nothing is said about them. No protocol-error comes after exit.
  const refused = stopsOn((event) => event.method === "confirm");
  const order = []; // what the window is told, in order
  refused.session.on("protocol-error", (text) => order.push(`protocol-error: ${text}`));
  refused.session.on("exit", () => order.push("exit"));
  refused.session.start();
  const plainApproval = FIXTURE.deltas[5].op.approval;
  (await until("the sixth stream request", () => daemon.streams[5])).send(FIXTURE.hello, {
    type: "snapshot",
    snapshot: {
      ...FIXTURE.snapshot.snapshot,
      pendingApprovals: [plainApproval, { ...plainApproval, approvalId: ".." }, { ...plainApproval, approvalId: "apr_later01" }],
      pendingQuestions: [{ ...FIXTURE.deltas[6].op.question, questionId: "." }, FIXTURE.deltas[6].op.question],
    },
  });
  await until("the session to stop", () => refused.exits.length);
  assert.deepEqual(order, ["exit"]);
  assert.deepEqual(plain(refused.events), [...said(M1), ...said(M2), status("coop-workflow", "Discovering"), PLAIN_APPROVAL]);
  assert.deepEqual(refused.session.openDialogs(), []);
  assert.deepEqual([refused.exits, refused.errors, refused.closed], [STOPPED, [], []]);
  // The same snapshot to a session that stays: the two refused ids are reported, so the silence above is the stop's doing.
  const stays = open();
  stays.session.start();
  (await until("the seventh stream request", () => daemon.streams[6])).send(FIXTURE.hello, {
    type: "snapshot",
    snapshot: { ...FIXTURE.snapshot.snapshot, pendingApprovals: [plainApproval, { ...plainApproval, approvalId: ".." }], pendingQuestions: [{ ...FIXTURE.deltas[6].op.question, questionId: "." }] },
  });
  await until("the card", () => stays.session.openDialogs().length === 1);
  assert.deepEqual(stays.errors, ["The coop daemon sent an approval with an id the window cannot answer to", "The coop daemon sent a question with an id the window cannot answer to"]);
  assert.deepEqual(stays.exits, []);
});

await check("dialog ids are the session's own: approvals \"x\" and \"x#2\" never share one, and each answer goes to its own approval", async ({ daemon, open, connect }) => {
  const seen = open();
  const stream = await connect(seen, 0);
  // Two approvals wait at once. The daemon chose their ids: "x" (a statement on the warehouse) and "x#2" (a local edit).
  const asked = (seq, approvalId, toolName) => {
    const frame = structuredClone(FIXTURE.deltas[5]);
    Object.assign(frame, { seq });
    Object.assign(frame.op.approval, { approvalId, toolName });
    return frame;
  };
  stream.send(asked(3, "x", "sql_execute"), asked(4, "x#2", "edit_file"));
  await until("both cards", () => seen.session.openDialogs().length === 2);
  const [first, second] = seen.session.openDialogs();
  assert.match(first.message, /^coop wants to run sql_execute /);
  assert.match(second.message, /^coop wants to run edit_file /);
  assert.deepEqual([showing(first.id), showing(second.id)], ["#1", "#2"]);

  // No to the first does not reach the daemon (503), so it is shown again, under a third id.
  let down = true;
  daemon.respond = () => (down ? [503, { error: "not now" }] : undefined);
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: first.id, confirmed: false }), true);
  await until("the first card again", () => seen.session.openDialogs().length === 2);
  down = false;
  const again = seen.session.openDialogs()[1];
  assert.equal(again.message, first.message);
  assert.equal(new Set([first.id, second.id, again.id]).size, 3, "a dialog shown again took the id of another approval's dialog");
  assert.equal(showing(again.id), "#3");
  // The second approval's card is still its own: the id the window and the phone hold for it shows the edit.
  assert.deepEqual(seen.session.dialog(second.id), second);
  assert.equal(seen.session.dialog(first.id), undefined);
  assert.equal(seen.events.filter((event) => event.id === second.id).length, 1);

  // Yes on the edit's card approves the edit, never the statement.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: second.id, confirmed: true }), true);
  await until("the edit's POST", () => daemon.posts().length === 2);
  // No on the statement's card, shown again, declines the statement.
  assert.equal(seen.session.answer({ type: "extension_ui_response", id: again.id, confirmed: false }), true);
  await until("the statement's POST", () => daemon.posts().length === 3);
  assert.deepEqual(daemon.posts().map((post) => [post.tail, post.raw]), [
    ["approvals/x", "{\"approved\":false}"], // the one the daemon did not take
    ["approvals/x%232", "{\"approved\":true}"],
    ["approvals/x", "{\"approved\":false}"],
  ]);
  // An id that was answered is spent, whoever still holds it.
  for (const id of [first.id, second.id, again.id]) assert.equal(seen.session.answer({ type: "extension_ui_response", id, confirmed: true }), false);
  assert.equal(daemon.posts().length, 3);

  // Another session's ids are its own too: an id held for one session opens nothing in another.
  const other = open();
  (await connect(other, 0)).send(asked(3, "x", "sql_execute"));
  await until("the other session's card", () => other.session.openDialogs().length === 1);
  assert.equal(showing(other.session.openDialogs()[0].id), "#1");
  assert.notEqual(other.session.openDialogs()[0].id, first.id);
  assert.equal(other.session.dialog(first.id), undefined);
  assert.equal(other.session.answer({ type: "extension_ui_response", id: first.id, confirmed: true }), false);
  assert.equal(daemon.posts().length, 3);
});

await check("a redirect is never followed, a hello for another session ends the session, and \".\" or \"..\" is never an id in a daemon URL", async ({ daemon, open, connect }) => {
  // Another server on this computer, where a daemon that answers 302 points the window.
  const elsewhere = { requests: [] };
  elsewhere.server = createServer((req, res) => {
    elsewhere.requests.push({ method: req.method, url: req.url, auth: req.headers.authorization || "" });
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{\"accepted\":true,\"ok\":true}");
    tick();
  });
  await new Promise((resolve) => elsewhere.server.listen(0, "127.0.0.1", resolve));
  try {
    const seen = open();
    await connect(seen);
    await until("the dialogs", () => seen.session.openDialogs().length === 4);
    daemon.redirect = `http://127.0.0.1:${elsewhere.server.address().port}`;

    // A command POST answered 302 fails as a daemon that cannot be reached does. Nothing goes to the other address.
    assert.deepEqual(await seen.session.request({ type: "prompt", message: "Tidy vSales.sql" }),
      { id: "d1", type: "response", command: "prompt", success: false, error: "could not reach the coop daemon" });
    assert.deepEqual(await seen.session.request({ type: "abort" }),
      { id: "d2", type: "response", command: "abort", success: false, error: "could not reach the coop daemon" });
    // An answer's POST too: it was not delivered, so its card opens again.
    assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialogId(seen, 1), confirmed: true }), true);
    await until("the approval to open again", () => seen.session.dialog(dialogId(seen, 5)));
    assert.deepEqual(notices(seen.events), [["error", "coop did not get your answer, so the question is open again."]]);
    assert.deepEqual(daemon.posts().map((post) => post.tail), ["turns", "abort", "approvals/apr_plain01"]);

    // The stream answered 302 is a daemon that cannot be reached: tried again, then the session ends.
    const requests = daemon.requests.length;
    const moved = open();
    moved.session.start();
    await until("the session to give up", () => moved.exits.length);
    assert.deepEqual(moved.exits, [{ code: null, reason: "could not reach the coop daemon; gave up after 3 tries", stderr: "" }]);
    assert.deepEqual(daemon.requests.slice(requests).map((request) => [request.method, request.tail]), Array(4).fill(["GET", "stream"]));
    assert.deepEqual(plain(moved.events), [status("coop-daemon", "Reconnecting to coop...")]);

    // Seven requests were answered 302 and none was followed: the other address was never contacted, so the token never went there.
    assert.deepEqual(elsewhere.requests, [], "the window followed a redirect away from the daemon's address");
    daemon.redirect = "";

    // A hello that names another session: the stream is not this window's session, and the session ends.
    const wrong = open();
    wrong.session.start();
    const stream = await until("the stream request", () => daemon.streams[1]);
    stream.send({ ...FIXTURE.hello, sessionId: "ses_other01" }, FIXTURE.snapshot);
    await until("the session to stop", () => wrong.exits.length);
    assert.deepEqual(wrong.errors, ["The coop daemon answered for another session"]);
    assert.deepEqual(wrong.exits, [{ code: null, reason: "The coop daemon answered for another session", stderr: "" }]);
    assert.deepEqual(wrong.events, [], "another session's snapshot reached the window");
    await soon("the stream to close", stream.closed);
    assert.equal(daemon.streams.length, 2, "the session reconnected to a daemon that answers for another session");

    // "." and ".." are not ids: in a URL they are dropped, and the request would go to another route.
    for (const sessionId of [".", ".."]) assert.throws(() => new DaemonSession({ baseUrl: daemon.url, token: TOKEN, sessionId }), /needs a session id/);
    const dots = open();
    const third = await connect(dots, 0);
    const approval = (approvalId) => ({ ...FIXTURE.deltas[5].op.approval, approvalId });
    const question = (questionId) => ({ ...FIXTURE.deltas[8].op.question, questionId });
    const NO_APPROVAL = "The coop daemon sent an approval with an id the window cannot answer to";
    const NO_QUESTION = "The coop daemon sent a question with an id the window cannot answer to";
    third.send(
      { type: "delta", seq: 3, op: { kind: "approval_requested", approval: approval("..") } },
      { type: "delta", seq: 4, op: { kind: "approval_requested", approval: approval(".") } },
      { type: "delta", seq: 5, op: { kind: "question_requested", question: question("..") } },
      { type: "delta", seq: 6, op: { kind: "question_requested", question: question(".") } },
      { type: "delta", seq: 7, op: { kind: "approval_requested", approval: approval("...") } }, // three dots is a name like any other
    );
    await until("the one card", () => dots.session.openDialogs().length);
    assert.deepEqual(dots.errors, [NO_APPROVAL, NO_APPROVAL, NO_QUESTION, NO_QUESTION]);
    assert.deepEqual(dots.session.openDialogs().map((dialog) => showing(dialog.id)), ["#1"]);
    const posted = daemon.posts().length;
    assert.equal(dots.session.answer({ type: "extension_ui_response", id: dialogId(dots, 1), confirmed: true }), true);
    await until("the answer's POST", () => daemon.posts().length > posted);
    assert.deepEqual(daemon.posts().slice(posted).map((post) => [post.session, post.tail, post.raw]), [[FIXTURE.sessionId, "approvals/...", "{\"approved\":true}"]]);
    // The same in a snapshot.
    third.send(
      { type: "snapshot", snapshot: { ...FIXTURE.snapshot.snapshot, seq: 8, pendingApprovals: [approval("..")], pendingQuestions: [question(".")] } },
      { type: "delta", seq: 9, op: { kind: "workflow_updated", workflow: { phase: "plan" } } },
    );
    await until("the delta after the snapshot", () => dots.events.some((event) => event.statusText === "Planning"));
    assert.deepEqual(dots.errors.slice(4), [NO_APPROVAL, NO_QUESTION]);
    assert.deepEqual(dots.session.openDialogs(), []);
    assert.equal(daemon.posts().length, posted + 1);
  } finally {
    elsewhere.server.closeAllConnections();
    await new Promise((resolve) => elsewhere.server.close(() => resolve()));
  }
});

await check("an id with half a surrogate pair in it is never an id in a daemon URL: refused when it arrives, so no answer can throw on it", async ({ daemon, open, connect }) => {
  // JSON may carry half a pair ("\ud800" parses), and encodeURIComponent throws URIError on one.
  const HIGH = String.fromCharCode(0xd800);
  const LOW = String.fromCharCode(0xdc00);
  const BEE = String.fromCodePoint(0x1f41d); // a whole pair: an id like any other
  const NO_APPROVAL = "The coop daemon sent an approval with an id the window cannot answer to";
  const NO_QUESTION = "The coop daemon sent a question with an id the window cannot answer to";
  const approval = (approvalId) => ({ ...FIXTURE.deltas[5].op.approval, approvalId });
  const question = (questionId) => ({ ...FIXTURE.deltas[8].op.question, questionId });
  const seen = open();
  const stream = await connect(seen, 0);
  const before = seen.events.length;
  stream.send(
    { type: "delta", seq: 3, op: { kind: "approval_requested", approval: approval(`apr_${HIGH}`) } },
    { type: "delta", seq: 4, op: { kind: "question_requested", question: question(`${LOW}q`) } },
    { type: "delta", seq: 5, op: { kind: "approval_requested", approval: approval(`a${LOW}${HIGH}b`) } }, // the two halves the wrong way round
    { type: "delta", seq: 6, op: { kind: "approval_requested", approval: approval(`apr_${BEE}`) } },
    { type: "delta", seq: 7, op: { kind: "workflow_updated", workflow: { phase: "plan" } } }, // the marker that all of them were read
  );
  await until("the delta behind them", () => seen.events.some((event) => event.statusText === "Planning"));
  // Whatever is open can be answered: no answer throws, and each one is taken.
  const cards = seen.session.openDialogs();
  for (const dialog of cards) assert.equal(seen.session.answer({ type: "extension_ui_response", id: dialog.id, confirmed: false }), true);
  // Only the approval with the whole pair was opened; the others were refused as they arrived.
  assert.deepEqual(seen.errors, [NO_APPROVAL, NO_QUESTION, NO_APPROVAL]);
  assert.deepEqual(cards.map((dialog) => showing(dialog.id)), ["#1"]);
  assert.equal(seen.events.slice(before).filter((event) => DIALOGS.has(event.method)).length, 1);
  await until("the answer's POST", () => daemon.posts().length);
  assert.deepEqual(daemon.posts().map((post) => [post.session, post.tail, post.raw]), [[FIXTURE.sessionId, "approvals/apr_%F0%9F%90%9D", "{\"approved\":false}"]]);
  // The same in a snapshot: nothing is opened for them, and the stream goes on.
  stream.send(
    { type: "snapshot", snapshot: { ...FIXTURE.snapshot.snapshot, seq: 8, pendingApprovals: [approval(HIGH)], pendingQuestions: [question(`q_${LOW}`)] } },
    { type: "delta", seq: 9, op: { kind: "workflow_updated", workflow: { phase: "verify" } } },
  );
  await until("the delta after the snapshot", () => seen.events.some((event) => event.statusText === "Verifying"));
  assert.deepEqual(seen.errors.slice(3), [NO_APPROVAL, NO_QUESTION]);
  assert.deepEqual(seen.session.openDialogs(), []);
  assert.deepEqual([seen.exits, daemon.posts().length], [[], 1]);

  // A session id with half a pair in it is not a session id: the session is not made, so none is left waiting on a stream it cannot ask for.
  for (const sessionId of [`ses_${HIGH}`, `${LOW}ses`, HIGH]) assert.throws(() => new DaemonSession({ baseUrl: daemon.url, token: TOKEN, sessionId }), /needs a session id/);
  assert.equal(new DaemonSession({ baseUrl: daemon.url, token: TOKEN, sessionId: `ses_${BEE}` }).sessionId, `ses_${BEE}`);
});

await check("PARITY.md, Daemon mode: each daemon command and every other window command has a row that says what the adapter does", async ({ open, connect }) => {
  const parity = readFileSync(join(ROOT, "desktop", "PARITY.md"), "utf8").replace(/\r\n/g, "\n");
  const start = parity.indexOf("\n## Daemon mode (experimental)\n");
  assert.ok(start >= 0, "PARITY.md has no \"## Daemon mode (experimental)\" section");
  const end = parity.indexOf("\n## ", start + 4);
  const rows = new Map();
  for (const line of parity.slice(start, end < 0 ? undefined : end).split("\n")) {
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim());
    const key = /^`([^`]+)`$/.exec(cells[0] || "");
    if (key) rows.set(key[1], cells.slice(1));
  }
  // Every command the window can send (rpc-commands.mjs, plus the two main.mjs builds itself).
  const source = readFileSync(join(ROOT, "desktop", "lib", "rpc-commands.mjs"), "utf8");
  const builder = source.slice(source.indexOf("export function buildCommand"), source.indexOf("export function buildUiResponse"));
  const windowCommands = new Set([
    .../const BARE = new Set\(\[([\s\S]*?)\]\)/.exec(source)[1].match(/[a-z_]+/g),
    ...[...builder.matchAll(/case "([a-z_]+)":/g)].map((match) => match[1]),
    "switch_session", "export_html",
  ]);
  assert.ok(windowCommands.size >= 25 && windowCommands.has("prompt") && windowCommands.has("get_tree") && windowCommands.has("set_model"));
  const seen = open();
  await connect(seen, 0);
  for (const command of windowCommands) {
    const row = rows.get(command);
    assert.ok(row, `PARITY.md's daemon section has no row for ${command}`);
    const supported = DAEMON_COMMANDS.includes(command);
    assert.equal(row[0], supported ? "daemon" : "unsupported -> terminal", command);
    if (!supported) assert.deepEqual(await seen.session.request({ type: command }), { id: `d${seen.session.counter}`, type: "response", command, success: false, error: UNSUPPORTED });
  }
  for (const command of DAEMON_COMMANDS) assert.ok(windowCommands.has(command), `${command} is not a command the window sends`);
  for (const [key, row] of rows) if (row[0] === "daemon" || row[0] === "unsupported -> terminal") assert.ok(windowCommands.has(key), `PARITY.md's daemon section lists ${key}, which the window never sends`);
  // The frame mapping, one row per frame the protocol has.
  for (const frame of ["hello", "snapshot", "delta message_added", "delta workflow_updated", "delta approval_requested", "delta approval_resolved", "delta question_requested", "delta question_resolved"]) {
    assert.ok(rows.has(frame) && rows.get(frame)[1].length > 5, `PARITY.md's daemon section has no row for the ${frame} frame`);
  }
  // What "unsupported -> terminal" says happens: the adapter answers in Pi's
  // failure envelope and the window shows a failed command (a toast). It does
  // not say a terminal opens by itself, because nothing opens one.
  const section = parity.slice(start, end < 0 ? undefined : end).replace(/\s+/g, " ");
  const meaning = /- \*\*unsupported -> terminal\*\*: (.*?) \| Command \|/.exec(section);
  assert.ok(meaning, "PARITY.md's daemon section does not say what unsupported -> terminal means");
  assert.match(meaning[1], /answers in Pi's failure envelope \(`\{ id, type: "response", command, success: false, error: "unsupported in daemon mode" \}`\)/);
  assert.match(meaning[1], /it opens no terminal\./);
  assert.match(meaning[1], /an error toast/);
  assert.match(meaning[1], /A failed command never opens the terminal by itself\./);
  assert.match(meaning[1], /`TERMINAL_ONLY`/);
  assert.doesNotMatch(meaning[1], /default rule applies|opens in the terminal on the same session/);
  // That is what the window does with a failed command (renderer/app.mjs), and where its terminal-only list is.
  const app = readFileSync(join(ROOT, "desktop", "renderer", "app.mjs"), "utf8");
  assert.match(app, /async function cmdOrToast\(input, failure\) \{\s+const result = await cmd\(input\);\s+if \(!result\.success\) toast\(/);
  assert.match(readFileSync(join(ROOT, "desktop", "renderer", "commands.mjs"), "utf8"), /export const TERMINAL_ONLY = /);
});

await check("no production go-ahead travels through the adapter: not in a request, not to the window, not in its source", async () => {
  assert.ok(ALL_REQUESTS.length > 30 && ALL_EMITTED.length > 100);
  for (const request of ALL_REQUESTS) {
    assert.ok(!request.raw.includes(PHRASE) && !/permit/i.test(request.raw), `${request.tail} carried ${request.raw}`);
    if (request.tail.startsWith("approvals/")) assert.deepEqual(Object.keys(request.body), ["approved"]);
  }
  assert.ok(!JSON.stringify(ALL_EMITTED).includes(PHRASE), "the window was shown the phrase");
  const adapter = readFileSync(join(ROOT, "desktop", "lib", "daemon-session.mjs"), "utf8");
  assert.ok(!/typedPermit/.test(adapter), "the adapter names the field a go-ahead is sent in");
  // The one place the policy decision's phrase field is touched is the presence test.
  assert.deepEqual(adapter.match(/requiredPermitPhrase/g), ["requiredPermitPhrase"]);
});

console.log(`\n${passed} daemon session tests passed, ${failed} failed.`);
// No exit on success: the run ends when nothing is left open, so a timer or a
// stream that a stopped session leaks keeps it from ending instead of passing unseen.
if (failed > 0) process.exit(1);
