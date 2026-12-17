// The todo panel (`@juicesharp/rpiv-todo`) in the window. The extension draws
// its panel in the terminal as a TUI component (the factory form of Pi's
// `setWidget`), which Pi's RPC mode drops, so the window rebuilds the same
// panel from the session. Live results carry the full list in `details`.
// On resume, some snapshots are only on the active session branch.
//
// The lines follow the extension's overlay (its docs/overlay.md): a heading
// with the done/total count, one row per task with the status glyph, the
// activeForm of the task in progress, dependencies as `⛓ #1,#2`, task ids
// only when a dependency points at them, completed rows kept until the next
// turn starts, and a row budget that drops completed rows first.

export const TODO_TOOL = "todo";
/** The extension's `maxWidgetLines` default: heading plus rows. */
export const MAX_ROWS = 12;
export const COLLAPSE_KEY = "Alt+T";

const GLYPH = { pending: "○", in_progress: "◐", completed: "✓", deleted: "✗" };

/** The `details` envelope every successful `todo` call returns (tasks plus the next id). */
export function isTaskDetails(value) {
  return Boolean(value) && typeof value === "object" && Array.isArray(value.tasks) && typeof value.nextId === "number";
}

export function createTodos() {
  return { tasks: [], nextId: 1, hidden: new Set(), found: false };
}

/** Replace the list with a tool result's snapshot; other results change nothing. */
export function applyTodoResult(state, result) {
  const details = result && typeof result === "object" ? result.details : undefined;
  if (!isTaskDetails(details)) return false;
  // A `clear` starts the ids over: nothing hidden belongs to the new list.
  if (details.nextId < state.nextId) state.hidden.clear();
  state.tasks = details.tasks.filter((task) => task && typeof task === "object").map((task) => ({ ...task }));
  state.nextId = details.nextId;
  state.found = true;
  for (const id of [...state.hidden]) {
    const task = state.tasks.find((t) => t.id === id);
    if (!task || task.status !== "completed") state.hidden.delete(id);
  }
  return true;
}

/**
 * The last direct `todo` tool result. `found` says whether the messages carried one at
 * all: after a compaction `get_messages` holds the summary and what came after
 * it, so a caller keeps the list it has when nothing was found and the session
 * is the same.
 */
export function todosFromMessages(messages) {
  const state = createTodos();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message.role !== "toolResult" || message.toolName !== TODO_TOOL) continue;
    applyTodoResult(state, message);
  }
  // Rows completed in earlier turns stay out of the way on a resume.
  startTurn(state);
  return state;
}

// Pi keeps a nested call in codemode's call log without its result details.
// A compaction also drops earlier results. Only fetch the tree when the last
// direct result might be missing or stale.
export function needsTodoTree(messages) {
  if (!Array.isArray(messages)) return false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "compactionSummary") return true;
    if (m?.role !== "toolResult") continue;
    if (m.toolName === TODO_TOOL && isTaskDetails(m.details)) return false;
    if (m.toolName === "codemode" && Array.isArray(m.details?.calls) && m.details.calls.some((c) => c?.name === TODO_TOOL)) return true;
  }
  return false;
}

function isSavedTask(task) {
  return Number.isSafeInteger(task?.id) && typeof task.subject === "string"
    && typeof task.status === "string" && Object.hasOwn(GLYPH, task.status)
    && (task.activeForm === undefined || typeof task.activeForm === "string")
    && (task.blockedBy === undefined || (Array.isArray(task.blockedBy) && task.blockedBy.every(Number.isSafeInteger)));
}

// rpiv-todo 2.16 saves a custom entry for each mutation. Carry the latest
// valid snapshot down each path and stop at Pi's leaf, even if it has children.
export function todosFromTree(data) {
  if (!data?.leafId || !Array.isArray(data.tree)) return undefined;
  const stack = data.tree.map((node) => ({ node }));
  while (stack.length) {
    const { node, snapshot } = stack.pop();
    const entry = node?.entry;
    if (!entry) continue;
    const saved = entry.type === "custom" && entry.customType === "rpiv-todo-state" && isTaskDetails(entry.data)
      && Number.isSafeInteger(entry.data.nextId) && entry.data.tasks.every(isSavedTask);
    const latest = saved ? entry.data : snapshot;
    if (entry.id === data.leafId) {
      if (!latest) return undefined;
      const state = createTodos();
      applyTodoResult(state, { details: latest });
      startTurn(state);
      return state;
    }
    if (Array.isArray(node.children)) for (const child of node.children) stack.push({ node: child, snapshot: latest });
  }
  return undefined;
}

/** A new turn: the rows completed during the last one leave the panel. */
export function startTurn(state) {
  for (const task of state.tasks) if (task.status === "completed") state.hidden.add(task.id);
}

function visibleTasks(state) {
  return state.tasks.filter((task) => task.status !== "deleted" && !(task.status === "completed" && state.hidden.has(task.id)));
}

// Clean Tokyo text before choosing a fallback or capitalizing an active form.
// Leave the task snapshot intact for the original todoLines format.
export function cleanTaskText(value) {
  if (typeof value !== "string") return "";
  return value
    // In Unicode mode a valid surrogate pair matches as one code point.
    .replace(/[\ud800-\udfff\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, "")
    .replace(/(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[\s\S]*?(?:\x07|\x1b\\|\x9c|$)/g, "") // OSC and other control strings
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]/g, "") // CSI and short escapes
    .replace(/[\t\r\n]+/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "")
    .trim().replace(/\s+/g, " ");
}

// Bound the final caption, including capitalization and the concurrent count.
// Unicode mode counts code points and cannot split a surrogate pair.
function captionText(text) {
  return text.match(/^.{0,300}/su)[0];
}

/** One activity for the current turn. Read the full list before the phone's row budget. */
export function workingTask(state, busy) {
  if (!busy) return "";
  const tasks = visibleTasks(state);
  if (tasks.every(t => t.status === "completed") && tasks.some(t => cleanTaskText(t.subject))) return "Finishing up";
  const active = tasks.filter(t => t.status === "in_progress").map(task => {
    const form = cleanTaskText(task.activeForm);
    return form ? form.charAt(0).toUpperCase() + form.slice(1) : cleanTaskText(task.subject);
  }).filter(Boolean);
  if (!active.length) return "Working";
  return captionText(active.length > 1 ? `${active[0]} +${active.length - 1}` : active[0]);
}

/** Resolve outstanding dependencies by name, retaining the original task order. */
export function todoChecklist(state) {
  const tasks = visibleTasks(state).map(task => ({ ...task, subject: cleanTaskText(task.subject) }));
  if (!tasks.length) return null;
  const pending = new Map(tasks.filter((t) => t.status !== "completed").map((t) => [String(t.id), t.subject]));
  const rows = tasks.map((task) => {
    const ids = Array.isArray(task.blockedBy) ? task.blockedBy : [];
    const after = ids.map((id) => pending.get(String(id))).filter(Boolean);
    return { subject: task.subject, status: task.status, after };
  });
  // Unnamed tasks still count and can block another task, but cannot name a caption.
  const active = tasks.find(t => t.status === "in_progress" && t.subject);
  const waiting = tasks.filter(t => t.status === "pending" && t.subject);
  const next = waiting.find(t => !Array.isArray(t.blockedBy) || !t.blockedBy.some(id => pending.has(String(id)))) || waiting[0];
  const done = rows.filter((r) => r.status === "completed").length;
  const complete = done === rows.length && rows.some(r => r.subject);
  return { rows, done, current: complete ? "All done" : (active || next)?.subject || "", next: (next || active)?.subject || "" };
}

/** At rest name the next available step, or a paused task if none is waiting. */
export function restingTask(state) {
  const list = todoChecklist(state);
  if (!list) return "";
  if (list.done === list.rows.length && list.rows.some(r => r.subject)) return list.done === 1 ? "1 task done" : `All ${list.done} done`;
  return captionText(list.next);
}

// The extension's selectOverlayLayout: drop completed rows first, then the
// tail of the unfinished ones, with one row kept for the summary.
function layout(tasks, budget) {
  if (tasks.length <= budget) return { visible: tasks, hiddenCompleted: 0, truncatedTail: 0 };
  const inner = budget - 1;
  const unfinished = tasks.filter((task) => task.status !== "completed");
  const completed = tasks.length - unfinished.length;
  if (unfinished.length <= inner) {
    const kept = new Set(unfinished);
    for (const task of tasks) {
      if (kept.size >= inner) break;
      if (task.status === "completed") kept.add(task);
    }
    const visible = tasks.filter((task) => kept.has(task));
    return { visible, hiddenCompleted: completed - visible.filter((task) => task.status === "completed").length, truncatedTail: 0 };
  }
  return { visible: unfinished.slice(0, inner), hiddenCompleted: completed, truncatedTail: unfinished.length - inner };
}

function row(task, showIds) {
  let line = GLYPH[task.status] || "○";
  if (showIds) line += ` #${task.id}`;
  line += ` ${String(task.subject || "").replace(/[\r\n\t]+/g, " ")}`;
  if (task.status === "in_progress" && task.activeForm) line += ` (${String(task.activeForm).replace(/[\r\n\t]+/g, " ")})`;
  if (Array.isArray(task.blockedBy) && task.blockedBy.length) line += ` ⛓ ${task.blockedBy.map((id) => `#${id}`).join(",")}`;
  return line;
}

/**
 * The panel's lines, or none when nothing is left to show. `collapsed` keeps
 * the heading and the task in progress (or the next one waiting; a hint when
 * every row is done); `rows` is the
 * row budget including the heading (`MAX_ROWS` by default, every row when
 * tool output is expanded).
 */
export function todoLines(state, { collapsed = false, rows = MAX_ROWS } = {}) {
  const tasks = visibleTasks(state);
  if (!tasks.length) return [];
  const completed = tasks.filter((task) => task.status === "completed").length;
  const active = tasks.some((task) => task.status === "pending" || task.status === "in_progress");
  const heading = `${active ? "●" : "○"} Todos (${completed}/${tasks.length})`;
  if (collapsed) {
    // Folded, the panel keeps the task being worked on in sight (Aaron,
    // 2026-11-17): the rows in progress, else the next one waiting.
    const showIds = tasks.some((task) => Array.isArray(task.blockedBy) && task.blockedBy.length > 0);
    const working = tasks.filter((task) => task.status === "in_progress");
    const next = working.length ? working : tasks.filter((task) => task.status === "pending").slice(0, 1);
    if (!next.length) return [heading, `└─ collapsed, ${COLLAPSE_KEY} expands`];
    return [heading, ...next.map((task, i) => `${i === next.length - 1 ? "└─" : "├─"} ${row(task, showIds)}`)];
  }
  const showIds = tasks.some((task) => Array.isArray(task.blockedBy) && task.blockedBy.length > 0);
  const { visible, hiddenCompleted, truncatedTail } = layout(tasks, Math.max(2, rows) - 1);
  const lines = [heading, ...visible.map((task) => `├─ ${row(task, showIds)}`)];
  if (!hiddenCompleted && !truncatedTail) {
    lines[lines.length - 1] = lines[lines.length - 1].replace("├─", "└─");
    return lines;
  }
  const parts = [];
  if (hiddenCompleted) parts.push(`${hiddenCompleted} completed`);
  if (truncatedTail) parts.push(`${truncatedTail} pending`);
  lines.push(`└─ +${hiddenCompleted + truncatedTail} more (${parts.join(", ")})`);
  return lines;
}
