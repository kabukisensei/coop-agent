import assert from "node:assert/strict";
import test from "node:test";
import {
  applyTodoResult, createTodos, restingTask, todoChecklist, todosFromTree, workingTask,
} from "../desktop/renderer/todos.mjs";

const escapes = "\x1b[31m\x1b[0m";
const invisible = "\u200b\u200c\u200d\u2060\u00ad\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200e\u200f\u061c\ufeff";
const active = (id, subject, activeForm) => ({ id, status: "in_progress", subject, activeForm });
const pending = (id, subject, blockedBy) => ({ id, status: "pending", subject, blockedBy });
function live(...tasks) {
  const state = createTodos();
  applyTodoResult(state, { details: { tasks, nextId: tasks.length + 1 } });
  return state;
}

test("Tokyo skips empty current and next tasks without losing counts or dependencies", () => {
  for (const empty of [escapes, invisible, " \t\n ", "\ud800"]) {
    const state = live(active(1, empty, empty), active(2, "Read files", "reading files"),
      pending(3, empty), pending(4, "Blocked", [3]), pending(5, "Compare counts"));
    assert.equal(workingTask(state, true), "Reading files");
    assert.equal(todoChecklist(state).current, "Read files");
    assert.equal(todoChecklist(state).next, "Compare counts");
    assert.equal(restingTask(state), "Compare counts");
    assert.equal(todoChecklist(state).rows.length, 5);
    state.tasks.push(active(6, "Check totals", empty));
    assert.equal(workingTask(state, true), "Reading files +1");
  }
});

test("Tokyo never announces completion for unfinished unnamed tasks", () => {
  const done = { id: 3, subject: "Read files", status: "completed" };
  for (const state of [live(active(1, escapes), pending(2, invisible)), live(pending(1, escapes), done),
    live({ ...done, subject: invisible })]) {
    assert.equal(workingTask(state, true), "Working");
    assert.equal(restingTask(state), "");
    assert.equal(todoChecklist(state).current, "");
    assert.equal(todoChecklist(state).next, "");
  }
  assert.equal(todoChecklist(live(done)).current, "All done");
});

test("Tokyo captions stop at 300 code points and drop isolated surrogates", () => {
  const boundary = "A".repeat(299) + "😀";
  for (const [input, expected] of [[boundary + "Z", boundary], ["😀".repeat(301), "😀".repeat(300)],
    ["\ud800Read\udfff files\ud800", "Read files"]]) {
    const state = live(active(1, input, input));
    for (const text of [workingTask(state, true), restingTask(state)]) {
      assert.ok(text.isWellFormed());
      assert.equal(text, expected);
      assert.ok([...text].length <= 300);
    }
    assert.ok(todoChecklist(state).current.isWellFormed());
  }
});

test("Tokyo removes invisible and directional controls while retaining multilingual text and emoji components", () => {
  const text = "العربية עברית 中文 日本語 한글";
  const state = live(active(1, invisible + text + invisible, invisible + "checking" + invisible),
    pending(2, "👨\u200d👩\u200d👧\u200d👦 🏳️\u200d🌈", [1]));
  assert.equal(workingTask(state, true), "Checking");
  assert.equal(restingTask(state), "👨👩👧👦 🏳️🌈");
  assert.equal(todoChecklist(state).current, text);
  assert.deepEqual(todoChecklist(state).rows[1].after, [text]);
});

test("Tokyo resumes the active branch with the same checklist and task line as a live result", () => {
  const tasks = [active(1, escapes), active(2, "Read\u200b files", "re\u202eading files"), pending(3, "Compare\ufeff counts")];
  const saved = (id, tasks, children) => ({
    entry: { id, type: "custom", customType: "rpiv-todo-state", data: { tasks, nextId: 4 } }, children,
  });
  const tree = [saved("saved", tasks, [{ entry: { id: "leaf", type: "compaction" } }]),
    saved("sibling", [active(1, "Unrelated")])];
  const resumed = todosFromTree({ tree, leafId: "leaf" });
  assert.deepEqual(todoChecklist(resumed), todoChecklist(live(...tasks)));
  assert.equal(todoChecklist(resumed).current, "Read files");
  assert.equal(restingTask(resumed), "Compare counts");
  assert.equal(workingTask(resumed, true), "Reading files");
});
