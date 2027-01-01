// One coop-next daemon session, shaped like PiSession for the rest of the
// window (experimental, not wired into main.mjs): the daemon's stream of
// frames (Server-Sent Events over loopback HTTP, bearer token) becomes the Pi
// events timeline.mjs already reads, the few commands the daemon has become
// HTTP calls answered in Pi's response envelope, and approvals and questions
// become the dialogs the window already draws. desktop/PARITY.md, "Daemon mode
// (experimental)", is the contract.
//
// A production go-ahead is never given here. An approval that needs one shows
// as a card that can only be declined; a person gives the go-ahead outside this
// session. The one approval body this file builds is `{ approved }`.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";

export const DAEMON_PROTOCOL_VERSION = 1;
/** The commands request() serves from the daemon; every other one is refused. */
export const DAEMON_COMMANDS = Object.freeze(["prompt", "abort", "get_state", "get_messages", "get_commands"]);
export const UNSUPPORTED = "unsupported in daemon mode";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
// The stream's answer to a wrong token, a refused client or a session that is
// not there: retrying cannot change it.
const TERMINAL = Object.freeze({
  401: "the coop daemon did not accept this window's token (HTTP 401)",
  403: "the coop daemon refused this window (HTTP 403)",
  404: "the coop daemon has no such session (HTTP 404)",
});
const PHASES = Object.freeze({
  discover: "Discovering",
  plan: "Planning",
  awaiting_approval: "Waiting for your approval",
  execute: "Making changes",
  verify: "Verifying",
  handoff: "Handing off",
});
const STATUS_WORKFLOW = "coop-workflow";
const STATUS_LINK = "coop-daemon";
const SYSTEM_MESSAGE = "coop-daemon-system";
const MAX_EVENT = 64 * 1024 * 1024;
const TOO_LONG = "The coop daemon sent a frame longer than the window accepts.";

/**
 * Server-Sent Events, as far as the daemon uses them: `data:` lines joined
 * into one payload per blank-line-terminated event. Lines end in LF, CRLF or
 * CR; a chunk may end anywhere, inside a line, between CR and LF or inside a
 * UTF-8 character. Comment lines (`:` first, the keepalive) and the `event`,
 * `id` and `retry` fields carry nothing the window reads.
 *
 * One event (its data so far plus the line being read) holds at most
 * `maxEvent` characters. The limit is checked before anything is kept, so a
 * longer one is never put together or handed on: push() throws, and from then
 * on every push() throws, because what follows a cut frame is its tail, not
 * the next event. The caller drops the connection.
 */
export class SseParser {
  constructor(onData, { maxEvent = MAX_EVENT } = {}) {
    this.onData = onData;
    this.maxEvent = maxEvent;
    this.line = "";
    this.data = [];
    this.size = 0;
    this.broken = false;
    this.afterCr = false;
    this.decoder = new TextDecoder("utf-8");
  }

  push(chunk) {
    if (this.broken) throw new Error(TOO_LONG);
    let text = typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    if (!text) return;
    // The last chunk ended on CR: an LF that opens this one belongs to it.
    if (this.afterCr) { this.afterCr = false; if (text.charCodeAt(0) === 10) text = text.slice(1); }
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code !== 10 && code !== 13) continue;
      this.#room(i - start);
      const line = this.line + text.slice(start, i);
      this.line = "";
      if (code === 13) {
        if (i + 1 === text.length) this.afterCr = true;
        else if (text.charCodeAt(i + 1) === 10) i += 1;
      }
      start = i + 1;
      this.#endLine(line);
    }
    this.#room(text.length - start);
    this.line += text.slice(start);
  }

  /** The event being read may take `more` characters, or the stream is over its limit and is read no further. */
  #room(more) {
    if (this.size + this.line.length + more <= this.maxEvent) return;
    this.broken = true;
    this.line = ""; this.data = []; this.size = 0;
    throw new Error(TOO_LONG);
  }

  #endLine(line) {
    if (line === "") {
      if (!this.data.length) return;
      const data = this.data.join("\n");
      this.data = [];
      this.size = 0;
      this.onData(data);
      return;
    }
    if (line.charCodeAt(0) === 58) return; // ":" starts a comment
    const colon = line.indexOf(":");
    if ((colon < 0 ? line : line.slice(0, colon)) !== "data") return;
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.charCodeAt(0) === 32) value = value.slice(1);
    this.data.push(value);
    this.size += value.length + 1;
  }
}

// An id goes into a daemon URL as one path segment. "." and ".." are not one:
// a URL drops them, and the request would go to another route. Nor is an id
// with half a surrogate pair in it: it cannot be written into a URL at all
// (encodeURIComponent throws), so it is refused before anything is built on it.
const DOTS = new Set([".", ".."]);
function isSegment(id) {
  if (DOTS.has(id)) return false;
  try { encodeURIComponent(id); return true; } catch { return false; }
}

const oneLine = (value, max) => String(value === undefined || value === null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);

function toPiMessage(message) {
  if (!message || typeof message !== "object" || typeof message.id !== "string" || !message.id) return null;
  const text = typeof message.text === "string" ? message.text : "";
  const at = Date.parse(message.ts);
  const timestamp = Number.isFinite(at) ? at : undefined;
  switch (message.role) {
    case "user":
      return { role: "user", content: [{ type: "text", text }], timestamp };
    case "assistant":
      return { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp };
    case "system":
      // Pi's own system prompt is never shown; what the daemon says to the
      // person is, as the custom entry the timeline already draws.
      return { role: "custom", customType: SYSTEM_MESSAGE, content: text, display: true, timestamp };
    default:
      return null;
  }
}

/** A tool's arguments as the indented lines the approval card shows as code. */
function argLines(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const entries = Object.entries(args);
  const lines = [];
  for (const [key, value] of entries.slice(0, 12)) {
    let text;
    if (typeof value === "string") text = value;
    else { try { text = JSON.stringify(value); } catch { text = String(value); } }
    const parts = String(text === undefined ? "" : text).slice(0, 4000).replace(/\r\n?/g, "\n").split("\n").filter((part) => part.trim());
    lines.push(`  ${oneLine(key, 80)}: ${parts.length ? parts[0] : ""}`);
    for (const part of parts.slice(1, 40)) lines.push(`    ${part}`);
    if (parts.length > 40) lines.push(`    (${parts.length - 40} more lines)`);
  }
  if (entries.length > 12) lines.push(`  (${entries.length - 12} more arguments)`);
  return lines;
}

/**
 * The confirm card for one pending approval. Only what the card shows is
 * kept: the policy decision's own fields stay behind, and the phrase a
 * production go-ahead is typed with is never read.
 */
function approvalDialog(approval) {
  const decision = approval.decision && typeof approval.decision === "object" ? approval.decision : {};
  // Approvable here: a plain approval and nothing else. A production go-ahead,
  // or an action this window does not know, can only be declined.
  const goAhead = decision.action === "require_prod_permit" || Object.hasOwn(decision, "requiredPermitPhrase");
  const approvable = decision.action === "require_approval" && !goAhead;
  const production = goAhead || decision.environment === "production" || decision.effectiveCapability === "prod_mutation";
  const tool = oneLine(approval.toolName, 80) || "a tool";
  const capability = oneLine(decision.effectiveCapability, 40);
  const lines = [production ? `PRODUCTION: coop wants to run ${tool}.` : `coop wants to run ${tool}${capability ? ` (${capability.replace(/_/g, " ")})` : ""}.`];
  const reason = oneLine(decision.reason, 500);
  if (reason) lines.push(reason);
  const targets = Array.isArray(decision.targets) ? decision.targets.slice(0, 5).map((target) => oneLine(target, 200)).filter(Boolean) : [];
  if (targets.length) lines.push(`Targets: ${targets.join(", ")}`);
  const code = argLines(approval.args);
  if (code.length) lines.push("", ...code, "");
  // Why Yes does nothing on a card that can only be declined: its last line, and the notice when Yes is pressed anyway.
  let refusal = "";
  if (goAhead) refusal = "This needs a separate production go-ahead, which a person gives outside this session. The coop window cannot approve it; you can decline it here.";
  else if (!approvable) refusal = "The coop window does not know this kind of approval, so it cannot approve it; you can decline it here.";
  lines.push(approvable ? "Run it?" : refusal);
  return { approvable, refusal, fields: { method: "confirm", title: "coop guardrails", message: lines.join("\n") } };
}

/** The select or input card for one pending question, in the numbered form dialogs.mjs reads. */
function questionDialog(question) {
  const title = [question.question, question.context].map((part) => (typeof part === "string" ? part.trim() : "")).filter(Boolean).join("\n\n") || "coop has a question";
  const offered = (Array.isArray(question.options) ? question.options : []).filter((option) => option && typeof option.id === "string" && option.id);
  if (!offered.length) return { optionIds: [], typeIndex: -1, fields: { method: "input", title } };
  const options = offered.map((option, index) => {
    const label = oneLine(option.label, 200) || option.id;
    const tradeoff = oneLine(option.tradeoff, 500);
    return `${index + 1}. ${label}${option.id === question.recommendedOptionId ? " (recommended)" : ""}${tradeoff ? ` — ${tradeoff}` : ""}`;
  });
  let typeIndex = -1;
  if (question.allowFreeText === true) { typeIndex = options.length; options.push(`${options.length + 1}. Type something.`); }
  return { optionIds: offered.map((option) => option.id), typeIndex, fields: { method: "select", title, options } };
}

function failureText(error) {
  const code = error && error.cause && typeof error.cause.code === "string" ? error.cause.code : "";
  return `could not reach the coop daemon${code ? ` (${code})` : ""}`;
}

function refusalText(result) {
  if (result.status === 401) return TERMINAL[401];
  const said = result.payload && typeof result.payload.error === "string" ? oneLine(result.payload.error, 300) : "";
  return `the coop daemon answered HTTP ${result.status}${said ? `: ${said}` : ""}`;
}

export class DaemonSession extends EventEmitter {
  #token;

  /**
   * `reconnect` bounds the stream's retries: the wait doubles from baseMs up
   * to maxMs, and after maxAttempts tries in a row without a snapshot the
   * session ends ("exit"), as a Pi that died does.
   */
  constructor({ baseUrl, token, sessionId, fetchImpl = globalThis.fetch, responseTimeoutMs = 120_000, reconnect = {}, maxEvent = MAX_EVENT } = {}) {
    super();
    if (typeof token !== "string" || !token) throw new Error("The coop daemon needs a token");
    if (typeof sessionId !== "string" || !sessionId || !isSegment(sessionId)) throw new Error("The coop daemon needs a session id");
    if (typeof fetchImpl !== "function") throw new Error("This Node has no fetch; the coop window needs Node 20 or later");
    let url;
    try { url = new URL(baseUrl); } catch { throw new Error("The coop daemon's address is not a URL"); }
    // The token only ever goes to this computer.
    if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname) || url.username || url.password) throw new Error("The coop daemon's address must be http on this computer (127.0.0.1)");
    this.#token = token;
    this.baseUrl = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    this.sessionId = sessionId;
    this.fetchImpl = fetchImpl;
    this.responseTimeoutMs = responseTimeoutMs;
    this.reconnect = { baseMs: 250, maxMs: 5000, maxAttempts: 8, ...reconnect };
    this.maxEvent = maxEvent; // the longest frame the stream may carry, in characters
    this.pending = new Set();
    this.dialogs = new Map(); // dialog id -> the extension_ui_request the window shows
    this.asks = new Map(); // "approval:<id>" | "question:<id>" -> what the daemon waits on
    this.owners = new Map(); // dialog id -> its ask
    // A dialog id is this session's own, one for each showing: no id the daemon sends is part of it.
    this.dialogPrefix = `dialog:${randomUUID()}:`;
    this.showings = 0;
    this.messages = []; // { id, message } in the daemon's order; message is Pi-shaped
    this.messageIds = new Set();
    this.statuses = new Map();
    this.counter = 0;
    this.seq = 0;
    this.clientId = "";
    this.workflowPhase = "";
    this.started = false;
    this.exited = false;
    this.connected = false;
    this.synced = false;
    this.attempt = 0;
    this.stream = null;
    this.retryTimer = null;
    this.whenSynced = new Promise((resolve) => { this.markSynced = resolve; });
  }

  start() {
    if (this.started) throw new Error("The coop daemon session is already started");
    this.started = true;
    this.#open();
    return this;
  }

  // ---- the stream ---------------------------------------------------------------

  #url(tail) {
    return `${this.baseUrl}/v1/sessions/${encodeURIComponent(this.sessionId)}/${tail}`;
  }

  #headers(extra) {
    return { authorization: `Bearer ${this.#token}`, ...extra };
  }

  /** What goes wrong while reading (a bad frame, a listener that throws on one) is reported; the stream goes on, as with Pi. */
  #report(error) {
    if (!this.exited) this.emit("protocol-error", error && error.message ? error.message : String(error));
  }

  #open() {
    this.#connect().catch((error) => this.#report(error));
  }

  async #connect() {
    if (this.exited) return;
    const controller = new AbortController();
    this.stream = controller;
    let response;
    try {
      response = await this.fetchImpl(this.#url("stream"), {
        method: "GET", headers: this.#headers({ accept: "text/event-stream", "cache-control": "no-cache" }), redirect: "error", signal: controller.signal,
      });
    } catch (error) {
      this.#retry(failureText(error));
      return;
    }
    const drop = () => { if (response.body) response.body.cancel().catch(() => {}); };
    if (this.exited) { drop(); return; }
    if (Object.hasOwn(TERMINAL, response.status)) { drop(); this.#finish(null, TERMINAL[response.status]); return; }
    if (!response.ok || !response.body) { drop(); this.#retry(`the coop daemon answered HTTP ${response.status}`); return; }
    const connection = { hello: false, snapshot: false };
    const parser = new SseParser((data) => { try { this.#onFrame(connection, data); } catch (error) { this.#report(error); } }, { maxEvent: this.maxEvent });
    const reader = response.body.getReader();
    let reason = "the coop daemon closed the stream";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (this.exited) { reader.cancel().catch(() => {}); return; }
        if (done) break;
        try { parser.push(value); } catch (error) {
          // A frame over the limit: the rest of this stream cannot be told
          // into frames, so the connection is dropped and tried again like
          // any lost one. The next snapshot is the truth, or the tries run out.
          this.#report(error);
          reader.cancel().catch(() => {});
          reason = "the coop daemon sent a frame longer than the window accepts";
          break;
        }
        if (this.exited) { reader.cancel().catch(() => {}); return; }
      }
    } catch {
      if (this.exited) return;
    }
    this.#retry(reason);
  }

  /** Bounded backoff: wait, then connect again; the next snapshot is the truth. */
  #retry(reason) {
    if (this.exited) return;
    this.connected = false;
    this.attempt += 1;
    const { baseMs, maxMs, maxAttempts } = this.reconnect;
    if (this.attempt > maxAttempts) { this.#finish(null, `${reason}; gave up after ${maxAttempts} tries`); return; }
    const wait = Math.min(maxMs, baseMs * 2 ** (this.attempt - 1));
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.#open(); }, wait);
    this.#status(STATUS_LINK, "Reconnecting to coop...");
  }

  #protocolStop(text) {
    if (this.exited) return;
    this.emit("protocol-error", text);
    this.#finish(null, text);
  }

  #finish(code, reason) {
    if (this.exited) return;
    this.exited = true;
    this.connected = false;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.stream) { this.stream.abort(); this.stream = null; }
    for (const call of this.pending) { clearTimeout(call.timer); call.controller.abort(); call.reject(new Error("The coop daemon session ended")); }
    this.pending.clear();
    this.dialogs.clear();
    this.owners.clear();
    this.asks.clear();
    this.markSynced();
    this.emit("exit", { code, reason, stderr: "" });
  }

  #onFrame(connection, data) {
    if (this.exited) return; // the rest of a chunk that ended the session
    let frame;
    try { frame = JSON.parse(data); } catch { this.emit("protocol-error", "The coop daemon sent a frame that is not JSON"); return; }
    if (!frame || typeof frame !== "object") return;
    if (!connection.hello) {
      if (frame.type !== "hello") { this.#protocolStop("The coop daemon's stream did not start with hello"); return; }
      if (frame.protocolVersion !== DAEMON_PROTOCOL_VERSION) {
        this.#protocolStop(`The coop daemon speaks protocol version ${oneLine(frame.protocolVersion, 20) || "unknown"} and this coop window speaks version ${DAEMON_PROTOCOL_VERSION}. Update coop.`);
        return;
      }
      if (frame.sessionId !== this.sessionId) { this.#protocolStop("The coop daemon answered for another session"); return; }
      connection.hello = true;
      return;
    }
    if (frame.type === "snapshot") this.#onSnapshot(connection, frame.snapshot);
    // Before this connection's snapshot a delta has nothing to apply to; the snapshot carries it.
    else if (frame.type === "delta" && connection.snapshot) this.#onDelta(frame);
  }

  /**
   * The daemon's whole state. The first one builds the conversation; one
   * after a reconnect adds only what the window has not been shown, closes
   * the dialogs the daemon no longer waits on and opens the new ones, so the
   * same snapshot twice changes nothing.
   */
  #onSnapshot(connection, snapshot) {
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.messages)) {
      this.emit("protocol-error", "The coop daemon sent a snapshot without messages");
      return;
    }
    // Its seq says which deltas it already holds. Without one it is not taken:
    // read as 0, every delta the window has applied would be applied again.
    if (!Number.isSafeInteger(snapshot.seq) || snapshot.seq < 0) {
      this.emit("protocol-error", "The coop daemon sent a snapshot without a sequence number");
      return;
    }
    connection.snapshot = true;
    this.attempt = 0;
    this.connected = true;
    const incoming = [];
    const ids = new Set();
    for (const message of snapshot.messages) {
      const shaped = toPiMessage(message);
      if (!shaped || ids.has(message.id)) continue;
      ids.add(message.id);
      incoming.push({ id: message.id, message: shaped });
    }
    const continues = this.messages.length <= incoming.length && this.messages.every((entry, index) => entry.id === incoming[index].id);
    if (continues) {
      const added = incoming.slice(this.messages.length);
      this.messages.push(...added);
      this.messageIds = ids;
      for (const entry of added) this.#emitMessage(entry.message);
    } else {
      // The daemon's conversation is not the one shown plus more: message
      // events cannot repair that, so the window reloads from get_messages.
      this.messages = incoming;
      this.messageIds = ids;
      this.emit("resync", { reason: "snapshot" });
    }
    // A listener may leave the session (stop()) on any event: the rest of the snapshot is then no one's.
    if (this.exited) return;
    this.seq = snapshot.seq;
    this.clientId = typeof snapshot.clientId === "string" ? snapshot.clientId : "";
    this.#workflow(snapshot.workflow);
    if (this.exited) return;
    const waiting = new Set();
    for (const approval of Array.isArray(snapshot.pendingApprovals) ? snapshot.pendingApprovals : []) waiting.add(this.#openApproval(approval));
    for (const question of Array.isArray(snapshot.pendingQuestions) ? snapshot.pendingQuestions : []) waiting.add(this.#openQuestion(question));
    for (const ask of [...this.asks.values()]) if (!waiting.has(ask.key)) this.#closeAsk(ask, "gone");
    this.#status(STATUS_LINK, "");
    if (!this.synced) { this.synced = true; this.markSynced(); }
  }

  #onDelta(frame) {
    // A delta that does not say where it comes in the sequence is not applied: it may be one already held.
    // A negative seq says it no more than a missing one does (a snapshot's is refused the same way).
    if (!Number.isSafeInteger(frame.seq) || frame.seq < 0) {
      this.emit("protocol-error", "The coop daemon sent a delta without a sequence number");
      return;
    }
    const op = frame.op;
    if (!op || typeof op !== "object") return;
    // A delta the snapshot already holds (or one sent twice) is not applied again.
    if (frame.seq <= this.seq) return;
    this.seq = frame.seq;
    switch (op.kind) {
      case "message_added": {
        const shaped = toPiMessage(op.message);
        if (!shaped || this.messageIds.has(op.message.id)) break;
        this.messageIds.add(op.message.id);
        this.messages.push({ id: op.message.id, message: shaped });
        this.#emitMessage(shaped);
        break;
      }
      case "workflow_updated":
        this.#workflow(op.workflow);
        break;
      case "approval_requested":
        this.#openApproval(op.approval);
        break;
      case "approval_resolved":
        this.#closeAsk(this.asks.get(`approval:${op.approvalId}`), op.approved === true ? "approved" : "declined");
        break;
      case "question_requested":
        this.#openQuestion(op.question);
        break;
      case "question_resolved":
        this.#closeAsk(this.asks.get(`question:${op.response && op.response.questionId}`), "answered");
        break;
      default:
        break; // a newer daemon's operation: nothing the window shows yet
    }
  }

  // Nothing is emitted, and no dialog is opened, once the session has ended:
  // a listener may call stop() from inside any event, and the code that
  // emitted it goes on from there.
  #emitMessage(message) {
    if (this.exited) return;
    this.emit("event", { type: "message_start", message });
    if (this.exited) return;
    this.emit("event", { type: "message_end", message });
  }

  #ui(method, fields) {
    if (this.exited) return;
    this.emit("event", { type: "extension_ui_request", id: randomUUID(), method, ...fields });
  }

  /** One line in the window's status bar; an empty text takes it away. */
  #status(key, text) {
    if ((this.statuses.get(key) || "") === text) return;
    if (text) this.statuses.set(key, text); else this.statuses.delete(key);
    this.#ui("setStatus", text ? { statusKey: key, statusText: text } : { statusKey: key });
  }

  #workflow(workflow) {
    const phase = workflow && typeof workflow.phase === "string" ? workflow.phase : "";
    this.workflowPhase = phase;
    this.#status(STATUS_WORKFLOW, Object.hasOwn(PHASES, phase) ? PHASES[phase] : oneLine(phase.replace(/[^A-Za-z0-9 _-]/g, "").replace(/_/g, " "), 40));
  }

  // ---- approvals and questions ---------------------------------------------------

  // Neither opens or reports anything on a session that has ended: a snapshot
  // goes through its whole list, and a listener may have left on an earlier card.
  #openApproval(approval) {
    if (this.exited) return "";
    if (!approval || typeof approval !== "object" || typeof approval.approvalId !== "string" || !approval.approvalId) return "";
    if (!isSegment(approval.approvalId)) { this.emit("protocol-error", "The coop daemon sent an approval with an id the window cannot answer to"); return ""; }
    const key = `approval:${approval.approvalId}`;
    if (!this.asks.has(key)) {
      const { approvable, refusal, fields } = approvalDialog(approval);
      this.#show({ key, kind: "approval", remoteId: approval.approvalId, approvable, refusal, fields, dialogId: null });
    }
    return key;
  }

  #openQuestion(question) {
    if (this.exited) return "";
    if (!question || typeof question !== "object" || typeof question.questionId !== "string" || !question.questionId) return "";
    if (!isSegment(question.questionId)) { this.emit("protocol-error", "The coop daemon sent a question with an id the window cannot answer to"); return ""; }
    const key = `question:${question.questionId}`;
    if (!this.asks.has(key)) {
      const { optionIds, typeIndex, fields } = questionDialog(question);
      this.#show({ key, kind: "question", remoteId: question.questionId, optionIds, typeIndex, fields, dialogId: null });
    }
    return key;
  }

  /**
   * Put an ask in front of the window as an open dialog. Each showing has its
   * own dialog id, because the window answers a dialog id once: an answer
   * that could not be taken or delivered leaves the ask open under a new one.
   * The id is the next number of this session's own count, so it can never be
   * the id of another ask's dialog, whatever ids the daemon gives its asks.
   */
  #show(ask, { fields = ask.fields, emit = true } = {}) {
    if (this.exited) return;
    this.asks.set(ask.key, ask);
    this.showings += 1;
    ask.dialogId = `${this.dialogPrefix}${this.showings}`;
    const request = { type: "extension_ui_request", id: ask.dialogId, ...fields };
    this.dialogs.set(ask.dialogId, request);
    this.owners.set(ask.dialogId, ask);
    if (emit) this.emit("event", request);
  }

  /** The daemon no longer waits on this: its dialog, if one is open, closes. */
  #closeAsk(ask, outcome) {
    if (!ask || this.asks.get(ask.key) !== ask) return;
    this.asks.delete(ask.key);
    if (!ask.dialogId) return;
    const id = ask.dialogId;
    ask.dialogId = null;
    this.dialogs.delete(id);
    this.owners.delete(id);
    this.emit("dialog-closed", { id, outcome });
  }

  /** Dialogs the daemon is still waiting on, oldest first. */
  openDialogs() {
    return [...this.dialogs.values()];
  }

  /** The open dialog with this id, or undefined. */
  dialog(id) {
    return this.dialogs.get(id);
  }

  /**
   * Answer an open dialog with an already-validated extension_ui_response.
   * Returns true when the answer was taken; the daemon's own "resolved"
   * frame then settles it.
   */
  answer(response) {
    const id = response && response.id;
    if (this.exited || !this.dialogs.has(id)) return false;
    const request = this.dialogs.get(id);
    const ask = this.owners.get(id);
    // An answer that is not one (main.mjs builds them with buildUiResponse) leaves the dialog as it is.
    if (response.cancelled !== true) {
      if (ask.kind === "approval" ? typeof response.confirmed !== "boolean" : typeof response.value !== "string") return false;
      if (request.method === "select" && !request.options.includes(response.value)) return false;
    }
    this.dialogs.delete(id);
    this.owners.delete(id);
    ask.dialogId = null;
    return ask.kind === "approval" ? this.#answerApproval(ask, response) : this.#answerQuestion(ask, request, response);
  }

  #answerApproval(ask, response) {
    const approved = response.cancelled !== true && response.confirmed === true;
    if (approved && !ask.approvable) {
      // Nothing is sent: a production go-ahead is a person's, given outside this session.
      this.#ui("notify", { notifyType: "warning", message: ask.refusal });
      this.#show(ask);
      return false;
    }
    // Esc on an approval card is No, as it is with Pi.
    this.#deliver(ask, `approvals/${encodeURIComponent(ask.remoteId)}`, { approved });
    return true;
  }

  #answerQuestion(ask, request, response) {
    if (response.cancelled === true) {
      // Esc on the typed answer goes back to the options. The daemon has no
      // way to withdraw a question, so a dismissed one stays open: listed by
      // openDialogs() (a reloaded window shows it again) until it is answered.
      if (request.method === "input" && ask.fields.method === "select") { this.#show(ask); return true; }
      this.#ui("notify", { notifyType: "warning", message: "coop is still waiting for an answer to that question." });
      this.#show(ask, { emit: false });
      return true;
    }
    const path = `questions/${encodeURIComponent(ask.remoteId)}`;
    if (request.method === "select") {
      const index = request.options.indexOf(response.value);
      if (index === ask.typeIndex) { this.#show(ask, { fields: { method: "input", title: ask.fields.title, placeholder: "Type your answer" } }); return true; }
      this.#deliver(ask, path, { selectedOptionId: ask.optionIds[index] });
      return true;
    }
    this.#deliver(ask, path, { freeText: response.value });
    return true;
  }

  /** Send one answer. Refused: the daemon no longer waits on it. Not delivered: it opens again. */
  #deliver(ask, path, body) {
    const call = this.#call(this.responseTimeoutMs, () => {});
    this.#post(path, body, call.controller.signal).then((result) => result, () => null).then((result) => {
      this.#settle(call);
      if (this.exited || this.asks.get(ask.key) !== ask || (result && result.ok)) return;
      if (result && result.status >= 400 && result.status < 500) {
        this.#ui("notify", { notifyType: "warning", message: "That question is no longer open; coop did not use your answer." });
        this.#closeAsk(ask, "gone");
        return;
      }
      this.#ui("notify", { notifyType: "error", message: "coop did not get your answer, so the question is open again." });
      this.#show(ask);
    }).catch((error) => this.#report(error));
  }

  // ---- commands ---------------------------------------------------------------------

  #call(timeoutMs, onTimeout) {
    const call = { controller: new AbortController(), timer: null, reject: () => {} };
    if (timeoutMs > 0) call.timer = setTimeout(() => { call.controller.abort(); if (this.#settle(call)) onTimeout(); }, timeoutMs);
    this.pending.add(call);
    return call;
  }

  #settle(call) {
    if (!this.pending.delete(call)) return false;
    clearTimeout(call.timer);
    return true;
  }

  async #post(path, body, signal) {
    const response = await this.fetchImpl(this.#url(path), {
      method: "POST", headers: this.#headers({ "content-type": "application/json", accept: "application/json" }), body: JSON.stringify(body), redirect: "error", signal,
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { /* not JSON: the status says enough */ }
    return { ok: response.ok, status: response.status, payload: payload && typeof payload === "object" ? payload : null };
  }

  /**
   * Run one already-validated command; resolves with a record in Pi's
   * response envelope (`{ id, type: "response", command, success, data | error }`).
   * A command the daemon has no call for answers `success: false` with
   * "unsupported in daemon mode". timeoutMs 0 waits as long as the session runs.
   */
  request(command, { timeoutMs = this.responseTimeoutMs } = {}) {
    if (!this.started || this.exited) return Promise.reject(new Error("The coop daemon session is not running"));
    const id = `d${++this.counter}`;
    const type = command && typeof command.type === "string" ? command.type : "";
    return new Promise((resolve, reject) => {
      const call = this.#call(timeoutMs, () => reject(new Error(`The coop daemon did not answer ${type}`)));
      call.reject = reject;
      const reply = (result) => { if (this.#settle(call)) resolve({ id, type: "response", command: type, ...result }); };
      this.#run(type, command || {}, call.controller.signal).then(reply, (error) => reply({ success: false, error: failureText(error) }));
    });
  }

  async #run(type, command, signal) {
    switch (type) {
      case "prompt": {
        if (typeof command.message !== "string" || !command.message.trim()) return { success: false, error: "message is empty" };
        // The daemon's turn is text: an image would be dropped without a word.
        if (Array.isArray(command.images) && command.images.length) return { success: false, error: `${UNSUPPORTED}: images` };
        const requestId = randomUUID();
        const result = await this.#post("turns", { requestId, text: command.message }, signal);
        if (!result.ok) return { success: false, error: refusalText(result) };
        if (!result.payload || result.payload.accepted !== true) return { success: false, error: "the coop daemon did not take the message" };
        return { success: true, data: { requestId, duplicate: result.payload.duplicate === true } };
      }
      case "abort": {
        const result = await this.#post("abort", {}, signal);
        if (result.status === 404) return { success: false, error: "the coop daemon cannot stop a turn yet" };
        if (!result.ok) return { success: false, error: refusalText(result) };
        return { success: true };
      }
      case "get_state":
        await this.whenSynced;
        return { success: true, data: this.#state() };
      case "get_messages":
        await this.whenSynced;
        return { success: true, data: { messages: this.messages.map((entry) => entry.message) } };
      case "get_commands":
        return { success: true, data: { commands: [] } };
      default:
        return { success: false, error: UNSUPPORTED };
    }
  }

  #state() {
    const asks = [...this.asks.values()];
    return {
      sessionId: this.sessionId,
      // The daemon has no frame for a turn starting or ending (PARITY.md).
      isStreaming: false,
      isCompacting: false,
      messageCount: this.messages.length,
      pendingMessageCount: 0,
      daemon: {
        protocolVersion: DAEMON_PROTOCOL_VERSION,
        connected: this.connected,
        seq: this.seq,
        clientId: this.clientId,
        workflowPhase: this.workflowPhase,
        pendingApprovals: asks.filter((ask) => ask.kind === "approval").length,
        pendingQuestions: asks.filter((ask) => ask.kind === "question").length,
      },
    };
  }

  /**
   * Leave the session: the stream closes and "exit" is emitted once. The
   * daemon and its session keep running; they are not this window's to end.
   */
  stop() {
    if (this.started && !this.exited) this.#finish(0, "");
    return Promise.resolve();
  }
}
