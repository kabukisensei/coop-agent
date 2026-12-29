// Started by the hooks beside it: `commit-gate.mjs ref-update|push`, with the
// hook's own stdin. Exit 1 stops git; anything that goes wrong stops it too.
import { readFileSync } from "node:fs";
import { checkUpdate } from "../commit-gate.mjs";

let reason;
try {
  reason = checkUpdate(process.argv[2], readFileSync(0, "utf8"));
} catch {
  reason = "coop guardrails: coop could not check what this git command commits, so it was stopped. Ask the user to run it.";
}
if (reason) {
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
}
