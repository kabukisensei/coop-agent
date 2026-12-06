// Pin the instructions that a deployment runbook and its workflow skill actually load.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ");
const skill = read("../skills/coop-workflow/SKILL.md");
const runbook = read("../prompts/runbook.md");

test("workflow uses an in-place toggle and scopes the destructive fallback", () => {
  assert.match(skill, /PATCH.*jobs\/\{jobType\}\/schedules\/\{scheduleId\}/);
  for (const field of ["enabled", "configuration", "executionData"]) assert.ok(skill.includes(field), field);
  assert.match(skill, /interval-based/i);
  assert.match(skill, /separately approved/i);
  assert.match(skill, /POST.*captured definition/i);
});

test("runbook records a baseline and verifies restoration in deployment order", () => {
  const steps = ["runbook log", "**Pause.**", "**Deploy.**", "**Verify deployment.**", "**Resume.**", "**Verify restoration.**"];
  let last = -1;
  for (const step of steps) {
    const at = runbook.indexOf(step);
    assert.ok(at > last, step);
    last = at;
  }
  assert.match(runbook, /time zone.*cadence.*enabled/);
  assert.match(runbook, /already disabled/i);
  assert.match(runbook, /summary.*match/i);
  assert.match(runbook, /PRODUCTION.*desk/);
});
