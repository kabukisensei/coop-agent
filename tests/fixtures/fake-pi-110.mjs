// A stand-in for Pi 1.10.0's prompt contract, for the sends of the window and
// the phone hub. Line numbers are @earendil-works/pi-coding-agent 1.10.0,
// dist/core/agent-session.js ("AS") and dist/modes/rpc/rpc-mode.js ("RPC").
// No timers: hold("input") or hold("before") keeps Pi in that part of its
// preflight until open(), and a run lasts until finish().
import { EventEmitter } from "node:events";

export const ALREADY = "Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message."; // AS 1829

export class FakePi110 extends EventEmitter {
  constructor() {
    super();
    this.exited = false;
    this.sent = []; // every command, as received
    this.commands = [{ name: "noop", source: "extension" }, { name: "feedback", source: "extension" }, { name: "setup-docs", source: "extension" }, { name: "start", source: "extension" }];
    this.running = false; // AS 1144 isStreaming
    this.aborted = false;
    this.steering = [];
    this.followUp = [];
    this.messages = [];
    this.refuse = []; // errors to answer the next prompts with, before anything else
    this.startError = ""; // before_agent_start fails: AS 1533-1543
    this.gates = { input: null, command: null, before: null, messages: null };
  }

  hold(name) { this.gates[name] = []; }
  open(name) { const waiting = this.gates[name] || []; this.gates[name] = null; for (const go of waiting) go(); }
  #pass(name) { return this.gates[name] ? new Promise((go) => this.gates[name].push(go)) : Promise.resolve(); }

  prompts() { return this.sent.filter((command) => command.type === "prompt"); }
  #event(message) { this.emit("event", message); }
  #queue() { this.#event({ type: "queue_update", steering: [...this.steering], followUp: [...this.followUp] }); }

  /** What PiSession.request resolves to: Pi's response record. */
  async request(command) {
    this.sent.push(command);
    const ok = (data) => ({ type: "response", command: command.type, success: true, data });
    switch (command.type) {
      case "prompt": return this.#prompt(command);
      case "abort": // AS 2133: marks an active run only; one still in its input hooks starts anyway
        if (this.running) { this.aborted = true; if (this.began) this.finish(); }
        return ok();
      case "clear_queue": {
        const data = { steering: this.steering, followUp: this.followUp };
        this.steering = []; this.followUp = [];
        this.#queue();
        return ok(data);
      }
      case "get_state": return ok({ isStreaming: this.running, sessionId: "s1", thinkingLevel: "off" }); // RPC 369
      case "get_messages": { await this.#pass("messages"); return ok({ messages: [] }); }
      case "get_commands": return ok({ commands: this.commands });
      default: return ok({});
    }
  }

  // RPC 315: an error is the reply unless preflightResult already answered.
  #prompt(command) {
    return new Promise((resolve) => {
      const answer = (disposition) => resolve({ type: "response", command: "prompt", success: true, data: { disposition } }); // RPC 328
      this.#session(command, answer).catch((error) => resolve({ type: "response", command: "prompt", success: false, error: error.message }));
    });
  }

  async #session({ message, streamingBehavior }, answer) {
    if (this.refuse.length) throw new Error(this.refuse.shift());
    // AS 1748: an extension command runs first, busy or not, and is "handled".
    if (message.startsWith("/") && this.commands.some((c) => c.name === message.slice(1).split(" ")[0])) {
      await this.#pass("command");
      return answer("handled");
    }
    await this.#pass("input"); // AS 1764
    if (this.running) return this.#enqueue(message, streamingBehavior, answer); // AS 1768
    await Promise.resolve(); // AS 1772, auth
    if (this.running) return this.#enqueue(message, streamingBehavior, answer); // AS 1781
    // AS 1785 and 1530: busy from here, "started" only once the run is prepared.
    this.running = true;
    this.began = false;
    this.aborted = false;
    await this.#pass("before");
    if (this.startError) { this.running = false; throw new Error(this.startError); } // no agent_settled
    answer("started");
    this.begin(message);
  }

  #enqueue(message, streamingBehavior, answer) {
    if (!streamingBehavior) throw new Error(ALREADY); // AS 1828
    (streamingBehavior === "followUp" ? this.followUp : this.steering).push(message);
    this.#queue();
    answer("queued"); // AS 1837
  }

  begin(message) {
    this.running = true;
    this.began = true;
    this.#event({ type: "agent_start" });
    this.#event({ type: "message_start", message: { role: "user", content: [{ type: "text", text: message }] } });
    if (this.aborted) this.finish(); // AS 784
  }

  /** The model answers: queued messages are delivered, then the run ends and settles. */
  finish() {
    for (const list of [this.steering, this.followUp]) {
      while (!this.aborted && list.length) {
        const text = list.shift();
        this.#queue();
        this.#event({ type: "message_start", message: { role: "user", content: [{ type: "text", text }] } });
      }
    }
    this.#event({ type: "agent_end", messages: [], willRetry: false });
    this.running = false; // AS 757
    this.#event({ type: "agent_settled", aborted: this.aborted }); // AS 762
  }

  /** The model call failed and Pi will try again: busy, but agent_end has been sent (AS 829). */
  retryWait() { this.#event({ type: "agent_end", messages: [], willRetry: true }); }

  dialog() { return undefined; }
  answer() { return false; }
}
