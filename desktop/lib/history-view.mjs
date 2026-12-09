// Change history (FEATURES-DESIGN CW2) for the Changes pane's History view:
// this repository's recorded changes and one change's diff, read-only, from the
// store lib/action-history.mjs keeps under <profile dir>/history. Nothing here
// writes; Restore in the pane only fills the prompt with /history restore <id>
// (a file edit, or a live dev/test change with saved before-definitions).
import { configuredLiveRetentionDays, earlierLiveChange, entryDiff, findEntry, liveRetentionText, liveStatement, liveUndoNote, readEntries, storeFor } from "../../lib/action-history.mjs";
import { configPath } from "../../lib/paths.mjs";
import { unifiedDiff } from "../../lib/text-diff.mjs";
import { LIMITS } from "./changes.mjs";

export const HISTORY_ROWS = 200;
const OFF = "Change history is off for this client (Settings, Features).";

/** True only when the window's feature view says Change history is on. */
export function historyOnIn(view) {
  return Boolean(view) && view.ok !== false && Array.isArray(view.features) && view.features.some((f) => f && f.key === "history" && f.on === true);
}

/** The rows for the repository holding `dir`: { success, data: { repoRoot, entries } }. */
export function historyRows(dir, { on, env = process.env, limit = HISTORY_ROWS } = {}) {
  if (!on) return { success: false, error: OFF };
  const { repoRoot, store } = storeFor(dir, env);
  const entries = readEntries(store, { limit }).map((entry) => {
    const { id, ts, session, tool, target, approval, result, kind, excluded, before, environment, class: statementClass, objects, truncated, restorable, restoreOf, definitions } = entry;
    if (kind !== "live-sql") return { id, ts, session, tool, target, approval, result, kind, excluded: excluded || "", created: before === "absent" };
    // Dev safety net: a live row with saved before-definitions has an undo
    // (definitions only); `undoNote` says why one has none. Blob names stay here.
    return {
      id, ts, session, tool, target, approval, result, kind, excluded: excluded || "", created: false, environment: environment || "unknown", class: statementClass || "other",
      objects: Array.isArray(objects) ? objects : [], truncated: truncated === true,
      restorable: restorable === "definitions", undoNote: liveUndoNote(entry), restoreOf: typeof restoreOf === "string" ? restoreOf : "",
      defined: definitions && typeof definitions === "object" ? Object.keys(definitions) : [],
    };
  });
  // Said once for the list, not on every row.
  const liveNote = entries.some((e) => e.kind === "live-sql") ? liveRetentionText(configuredLiveRetentionDays(configPath(env))) : "";
  return { success: true, data: { repoRoot, entries, liveNote } };
}

const noBom = (text) => text.replace(/^\uFEFF/, "");
const when = (ts) => String(ts || "").replace("T", " ").slice(0, 16);

/**
 * A live SQL row as a diff of its statement: against the newest earlier live
 * change to the same objects (what changed), else all added (the first one coop
 * recorded). `compared` says which in one line. Past the file diffs' limits (a new
 * file over LIMITS.newFileBytes, a diff over LIMITS.diffBytes) it is tooLarge, as
 * a file's would be; the statement itself still comes back for Copy.
 */
export function liveDiff(store, entry, statement) {
  const earlier = earlierLiveChange(store, entry);
  const objects = (entry.objects || []).join(", ");
  const before = earlier ? liveStatement(store, earlier) : null;
  let compared = "first recorded live change to these objects";
  if (earlier && before !== null) compared = `compared with the earlier live change on ${objects} at ${when(earlier.ts)} (change ${earlier.id})`;
  else if (earlier) compared = `the earlier live change on ${objects} at ${when(earlier.ts)} (change ${earlier.id}) is no longer kept, so the whole statement shows as new`;
  const against = before === null ? "" : earlier.id;
  if (before === null && Buffer.byteLength(statement, "utf8") > LIMITS.newFileBytes) return { diff: "", tooLarge: true, compared, against };
  // A byte-order mark is left out of the lines (an invisible -/+ pair otherwise),
  // as diffText does for files; the statement itself stays byte for byte.
  const diff = unifiedDiff(noBom(before === null ? "" : before), noBom(statement));
  if (Buffer.byteLength(diff, "utf8") > LIMITS.diffBytes) return { diff: "", tooLarge: true, compared, against };
  return { diff, compared: diff ? compared : `${compared}: no lines changed`, against };
}

/** One change's diff: { success, data: { diff } } or { success, data: { error } } for a change with none. */
export function historyDiff(dir, id, { on, env = process.env } = {}) {
  if (!on) return { success: false, error: OFF };
  const { store } = storeFor(dir, env);
  const entry = findEntry(store, id);
  if (!entry) return { success: false, error: "that change is not in this repository's history; refresh it" };
  if (entry.kind === "live-sql") {
    if (entry.excluded) return { success: true, data: { live: true, error: `Its statement was not kept (${entry.excluded}), so there is no diff to show.` } };
    const statement = liveStatement(store, entry);
    if (statement === null) return { success: true, data: { live: true, error: "Its statement is gone (removed by the cleanup?)." } };
    return { success: true, data: { live: true, statement, ...liveDiff(store, entry, statement) } };
  }
  if (entry.kind !== "file") return { success: true, data: { error: "Not a file edit (a live change or a command), so there is no diff here and it is not restorable here." } };
  if (entry.excluded) return { success: true, data: { error: `Its content was not kept (${entry.excluded}), so there is no diff to show.` } };
  const diff = entryDiff(store, entry);
  if (diff === null) return { success: true, data: { error: "Its stored content is gone (removed by the cleanup?)." } };
  if (typeof diff === "object") return { success: true, data: { error: `No lines changed: only ${diff.note} changed.` } };
  return { success: true, data: { diff } };
}
