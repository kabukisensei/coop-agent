// How a message goes to Pi, for the window and the phone's hub. Pi runs hooks
// and sign-in checks before a run shows (agent_start), and a second message in
// that gap is refused unless it says how to queue: "steer" (Send) or
// "followUp" (Queue). Pi reads that only while a run is active, so every
// message carries it, whether or not coop looks busy from here.

/** The prompt command for `message`: Send steers, `followUp` waits its turn. */
export function promptCommand(message, { followUp = false, images = [] } = {}) {
  return { type: "prompt", message, ...(images.length ? { images } : {}), streamingBehavior: followUp ? "followUp" : "steer" };
}

/** Send `command` with `request`; if Pi still says it is already processing, send it once more. */
export async function deliver(command, request) {
  const result = await request(command);
  return result && !result.success && /already processing/i.test(result.error || "") ? request(command) : result;
}

/**
 * The messages sent whose run has not settled: coop counts as working while
 * there is one. Pi answers each prompt "started" or "queued" (a run has it),
 * "handled" (no run) or with an error.
 */
export function createSends() {
  const open = new Map(); // send -> whether a run has it
  let stop = false;
  let ended = 0;
  return {
    get waiting() { return open.size > 0; },
    start() { const send = { ended }; open.set(send, false); stop = false; return send; },
    /**
     * Pi's answer to a send. True when the caller must ask Pi whether a run is
     * active: this one was refused while others wait, or a run ended before the
     * answer got here, which may have been its own.
     */
    answered(send, result) {
      const taken = Boolean(result && result.success && result.data && ["started", "queued"].includes(result.data.disposition));
      if (taken && open.has(send)) open.set(send, true); else open.delete(send);
      return open.size > 0 && (!(result && result.success) || send.ended !== ended);
    },
    /** Pi is gone. */
    clear() { open.clear(); },
    /** No run is active: it settled, or it failed to start (Pi settles nothing then). A message Pi has not answered yet stays. */
    noRun() { ended += 1; for (const [send, taken] of open) if (taken) open.delete(send); },
    /** Stop was pressed: Pi's abort does nothing for a message whose run does not exist yet, so it is due again when that starts. */
    stopAtStart() { stop = open.size > 0; },
    stopDue() { const due = stop && open.size > 0; stop = false; return due; },
  };
}
