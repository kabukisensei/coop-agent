// The phone companion page (master plan MC3, contract in desktop/COMPANION.md).
// It shows the coop window's live session: the conversation, whether coop is
// working, and the questions coop is waiting on, drawn with the window's own
// parsers. It sends four things: chat, stop, an answer, and pairing. Every text
// from the VM is placed with textContent or the window's Markdown renderer,
// which builds DOM nodes and never parses HTML.
import { renderTokyoSend, tokyoActive } from "./shared/themes.mjs";
import { parseConfirm, confirmLabels, parseQuestionSelect, parseQuestionMulti, multiAnswer } from "./shared/dialogs.mjs";
import { renderMarkdown } from "./shared/markdown.mjs";
import { splitAttachmentNote } from "./shared/attach-note.mjs";

const $ = (id) => document.getElementById(id);
const THEMES = ["modern-dark", "modern-light", "retro-dark", "retro-light", "tokyo-dark", "tokyo-light"];
const app = { incarnation: "", status: "disconnected", messages: new Map(), questions: new Map(), source: null, ready: false, retry: null, attachments: [] };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) if (child) node.append(child);
  return node;
}

// ---- theme (the one thing kept on the phone) ----------------------------------
// Style and mode are independent. Keep the old site names readable as Retro.

function storedTheme() {
  try {
    const t = (localStorage.getItem("coop-theme") || "").replace(/^site-/, "retro-");
    if (THEMES.includes(t)) return t;
  } catch { /* private mode */ }
  return matchMedia("(prefers-color-scheme: light)").matches ? "modern-light" : "modern-dark";
}
function applyTheme(theme) {
  const wasTokyo = tokyoActive();
  const [style, mode] = theme.split("-");
  document.documentElement.dataset.theme = theme;
  if (style === "retro") document.documentElement.dataset.look = "site";
  else delete document.documentElement.dataset.look;
  const tokyo = tokyoActive();
  for (const b of document.querySelectorAll(".seg-btn")) {
    b.setAttribute("aria-checked", String(b.dataset.style === style || b.dataset.mode === mode));
  }
  document.querySelector('[data-mode="dark"]').textContent = tokyo ? "Night" : "Dark";
  document.querySelector('[data-mode="light"]').textContent = tokyo ? "Day" : "Light";
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (bg) document.querySelector('meta[name="theme-color"]').setAttribute("content", bg);
  if (wasTokyo !== tokyo) updateTokyoLayout(tokyo);
}
function pickTheme(part) {
  const [style, mode] = (document.documentElement.dataset.theme || "modern-dark").split("-");
  const theme = `${part.style || style}-${part.mode || mode}`;
  applyTheme(theme);
  try { localStorage.setItem("coop-theme", theme); } catch { /* private mode */ }
}

// ---- session sheets (MC7): the window's model, thinking, compact, name and details ----

function openSheet(title, ...body) {
  setMenu(false);
  $("sheet-title").textContent = title;
  $("sheet-body").replaceChildren(...body.flat().filter(Boolean));
  if (!$("sheet").open) $("sheet").showModal();
}
const closeSheet = () => { if ($("sheet").open) $("sheet").close(); };

async function control(body, done) {
  const { json } = await submit("/api/session", { incarnation: app.incarnation, ...body });
  closeSheet();
  if (!json.ok) { if (json.message && json.code !== "bad-request") toast(json.message); else refusal(json); return; }
  if (done) toast(done, "info");
  loadDetails();
}

async function loadDetails() {
  if (!app.ready) return null;
  const { json } = await api("GET", "/api/session");
  if (!json.ok) return null;
  const d = json.details;
  app.details = d;
  $("menu-model-now").textContent = d.model ? d.model.name : "No model";
  $("menu-thinking-now").textContent = d.thinkingLevel;
  $("menu-name-now").textContent = d.sessionName || "Not named";
  return d;
}

const fmtTokens = (n) => (n === undefined ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

function choice(label, detail, current, onclick) {
  return el("button", { type: "button", class: `choice${current ? " current" : ""}`, "aria-current": current ? "true" : null, onclick },
    el("span", { class: "item-name", text: label }), detail ? el("span", { class: "item-detail", text: detail }) : null);
}

const SHEETS = {
  // Pair once: every tab open in the coop window on this phone's client. The
  // phone uses the one picked here until it closes, then the window's front tab.
  async tabs() {
    const { json } = await api("GET", "/api/tabs");
    if (!json.ok) { refusal(json); return; }
    const pick = async (tab) => {
      closeSheet();
      if (tab.current) return;
      closeStream();
      const { json: r } = await submit("/api/tabs", { tabId: tab.id });
      if (!r.ok) { if (r.message) toast(r.message); else refusal(r); load(); return; }
      app.pendingNote = `Switched to ${tab.sessionName || tab.label}.`;
      if (tokyoActive()) loadNewSession(); else load();
    };
    const state = (t) => (t.asking ? "waiting for you" : t.working ? "working" : "");
    openSheet("Switch session",
      el("p", { class: "note", text: "The sessions open in the coop window on the VM for this client. New ones appear when you open a tab there." }),
      json.tabs.length ? el("div", { class: "choices" }, json.tabs.map((t) => choice(t.sessionName || t.label || "New session", [t.folder, state(t), t.current ? "on this phone" : ""].filter(Boolean).join(" · "), t.current, () => pick(t)))) : el("p", { class: "note", text: "No session is open for this client." }));
  },
  async model() {
    const d = await loadDetails();
    if (!d) return toast("Could not read the session. Try again.");
    const current = d.model ? `${d.model.provider}/${d.model.id}` : "";
    const list = el("div", { class: "choices" }, d.models.map((m) => choice(m.name, `${m.provider}/${m.id}${m.contextWindow ? ` · ${fmtTokens(m.contextWindow)} context` : ""}`, `${m.provider}/${m.id}` === current,
      () => control({ action: "model", provider: m.provider, modelId: m.id }, `Model: ${m.name}`))));
    openSheet("Model", d.models.length ? list : el("p", { text: "coop lists no models. Sign in on the VM." }));
  },
  async thinking() {
    const d = await loadDetails();
    if (!d) return toast("Could not read the session. Try again.");
    const levels = d.levels.length ? d.levels : ["off", "minimal", "low", "medium", "high"];
    openSheet("Thinking", el("div", { class: "choices" }, levels.map((level) => choice(level, "", level === d.thinkingLevel,
      () => control({ action: "thinking", level }, `Thinking: ${level}`)))));
  },
  compact() {
    const field = el("textarea", { id: "compact-text", rows: "3", maxlength: "4000", placeholder: "What to keep (optional)" });
    openSheet("Compact the conversation",
      el("p", { class: "note", text: "coop summarizes the conversation so far to free context. The summary stays in the session." }),
      el("label", { class: "sr-only", for: "compact-text", text: "What to keep" }), field,
      el("div", { class: "sheet-actions" }, el("button", { type: "button", class: "btn primary", text: "Compact", onclick: () => control({ action: "compact", instructions: field.value.trim() }, "Compacting…") })));
  },
  async name() {
    const d = await loadDetails();
    const field = el("input", { id: "name-text", maxlength: "200", placeholder: "Session name", enterkeyhint: "done" });
    field.value = (d && d.sessionName) || "";
    const save = () => { if (field.value.trim()) control({ action: "name", name: field.value.trim() }, `Session named ${field.value.trim()}`); };
    field.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
    openSheet("Name this session", el("label", { class: "sr-only", for: "name-text", text: "Session name" }), field,
      el("div", { class: "sheet-actions" }, el("button", { type: "button", class: "btn primary", text: "Save", onclick: save })));
  },
  // Search, prompt jumps and prompt history in one sheet (MC8): the terminal's
  // Ctrl+F, Ctrl+Up/Down and Up. It reads only what this page already shows.
  find() {
    const field = el("input", { id: "find-text", type: "search", placeholder: "Search the conversation", enterkeyhint: "search", autocomplete: "off" });
    const list = el("div", { class: "choices find-results" });
    const jump = (node) => {
      closeSheet();
      node.scrollIntoView({ block: "center" });
      node.classList.add("found");
      setTimeout(() => node.classList.remove("found"), 1600);
    };
    const reuse = (text) => { closeSheet(); $("message").value = text; $("message").focus(); renderCompletions(); };
    const draw = () => {
      const q = field.value.trim().toLowerCase();
      const nodes = [...$("timeline").querySelectorAll(".msg")];
      const textOf = (n) => texts.get(n) || n.textContent;
      const hits = q ? nodes.filter((n) => textOf(n).toLowerCase().includes(q)) : nodes.filter((n) => n.classList.contains("user"));
      list.replaceChildren(...hits.reverse().slice(0, 50).map((n) => {
        const text = textOf(n);
        const at = q ? Math.max(0, text.toLowerCase().indexOf(q) - 30) : 0;
        const row = el("div", { class: "find-row" },
          choice(`${at ? "…" : ""}${text.slice(at, at + 120)}`, n.classList.contains("user") ? "Your prompt" : "coop", false, () => jump(n)));
        if (n.classList.contains("user")) row.append(el("button", { type: "button", class: "btn find-reuse", text: "Reuse", "aria-label": "Put this prompt in the text box", onclick: () => reuse(textOf(n)) }));
        return row;
      }));
      if (!hits.length) list.replaceChildren(el("p", { class: "note find-none", text: q ? "Nothing matches." : "No prompts yet." }));
    };
    field.addEventListener("input", draw);
    draw();
    openSheet("Find", el("label", { class: "sr-only", for: "find-text", text: "Search the conversation" }), field, list);
  },
  // Sessions from the phone (MC9): the phone keeps its access to a session it
  // starts or opens itself. Ids only; the VM resolves them.
  async sessions() {
    const { json } = await api("GET", "/api/sessions");
    if (!json.ok) { refusal(json); return; }
    const act = async (body, done) => {
      const before = app.incarnation;
      const { json: r } = await submit("/api/sessions", { incarnation: app.incarnation, ...body });
      closeSheet();
      if (!r.ok) { if (r.message) toast(r.message); else refusal(r); return; }
      if (r.file) { toast(`Exported ${r.file} beside the session on the VM.`, "info"); return; }
      // The new session reloads the page's view; the note and a fork's prompt follow it.
      if (body.action === "fork" && r.text) app.pendingText = r.text;
      app.pendingNote = done;
      if (app.incarnation !== before && app.ready) afterReload();
    };
    const when = (ms) => (ms ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
    const forkList = () => openSheet("Fork from a prompt",
      el("p", { class: "note", text: "coop starts a new session from just before that prompt and puts the prompt back in the text box." }),
      json.prompts.length ? el("div", { class: "choices" }, [...json.prompts].reverse().map((p) => choice(p.text || "(empty prompt)", "", false, () => act({ action: "fork", entryId: p.entryId }, "Forked into a new session.")))) : el("p", { class: "note", text: "There is no earlier prompt to fork from yet." }));
    // The session tree, read-only as in the window (MC9): a prompt forks from there.
    const treeView = async () => {
      const { json: t } = await api("GET", "/api/tree");
      if (!t.ok) { refusal(t); return; }
      const who = { user: "You", assistant: "coop" };
      const rows = t.rows.map((r) => {
        const body = [el("span", { class: "tree-role", text: who[r.role] || "summary" }), r.label ? el("span", { class: "chip", text: r.label }) : null, el("span", { class: "tree-text", text: r.text })];
        const row = r.entryId
          ? el("button", { type: "button", class: `tree-row ${r.role}${r.current ? " current" : ""}`, "aria-label": `Fork from: ${r.text}` }, ...body)
          : el("div", { class: `tree-row ${r.role}${r.current ? " current" : ""}` }, ...body);
        if (r.entryId) row.addEventListener("click", () => act({ action: "fork", entryId: r.entryId }, "Forked into a new session."));
        row.style.setProperty("--depth", String(Math.min(r.depth, 8)));
        return row;
      });
      openSheet("Session tree",
        el("p", { class: "note", text: "Tap one of your prompts to fork a new session from just before it. Moving within the session and labels are in the terminal's /tree." }),
        rows.length ? el("div", { class: "tree" }, rows) : el("p", { class: "note", text: "Nothing in this session yet." }),
        t.truncated ? el("p", { class: "note", text: "The tree is longer than the phone shows; the window shows all of it." }) : null);
    };
    openSheet("Sessions",
      el("div", { class: "sheet-grid" },
        el("button", { type: "button", class: "btn primary", text: "New session", onclick: () => act({ action: "new" }, "Started a new session.") }),
        el("button", { type: "button", class: "btn", text: "Fork…", onclick: forkList }),
        el("button", { type: "button", class: "btn", text: "Clone", onclick: () => act({ action: "clone" }, "Cloned into a new session.") }),
        el("button", { type: "button", class: "btn", text: "Export HTML", onclick: () => act({ action: "export" }) }),
        el("button", { type: "button", class: "btn", text: "Tree", onclick: treeView }),
        el("button", { type: "button", class: "btn", text: "Restart coop", onclick: () => act({ action: "reload" }, "coop restarted on this session.") })),
      el("h3", { class: "detail-label", text: "Saved in this folder" }),
      json.sessions.length ? el("div", { class: "choices" }, json.sessions.map((s) => choice(s.name || s.title || "Untitled session", [when(s.modified), `${s.messages} prompt${s.messages === 1 ? "" : "s"}`, s.current ? "this session" : ""].filter(Boolean).join(" · "), s.current,
        s.current ? () => closeSheet() : () => act({ action: "resume", sessionId: s.id }, "Opened the saved session.")))) : el("p", { class: "note", text: "No saved sessions yet." }));
  },
  // Notices (MC11): an empty push through Apple's or Google's service; the
  // phone shows a fixed line, so no session text ever leaves the tailnet.
  async notices() {
    const { json } = await api("GET", "/api/push");
    if (!json.ok) { refusal(json); return; }
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const explain = el("p", { class: "note", text: "A notice says only \u201ccoop is waiting for you\u201d, when coop asks a question or finishes while this page is closed. It travels through Apple's or Google's push service, so it never carries what coop said." });
    let body;
    if (!json.available) body = el("p", { class: "note", text: "Notices are not set up in this coop window." });
    else if (!supported) body = el("p", { class: "note", text: apple && !installed ? "On iPhone, add coop to the Home Screen first: tap Share, then Add to Home Screen. Open coop from there and turn notices on here." : "This browser cannot show notices. Add coop to the Home Screen and open it from there." });
    else body = el("button", { type: "button", class: `btn${json.on ? "" : " primary"}`, text: json.on ? "Turn notices off" : "Turn notices on", onclick: () => (json.on ? noticesOff() : noticesOn(json.publicKey)) });
    openSheet("Notices", explain, body);
  },
  async details() {
    const d = await loadDetails();
    if (!d) return toast("Could not read the session. Try again.");
    const s = d.stats;
    const rows = [
      ["Name", d.sessionName || "Not named"],
      ["Model", d.model ? `${d.model.name} (${d.model.provider})` : "None"],
      ["Thinking", d.thinkingLevel],
      ["Prompts", s.prompts],
      ["Answers", s.answers],
      ["Tool calls", s.toolCalls],
      ["Tokens", s.tokensIn !== undefined ? `${fmtTokens(s.tokensIn)} in, ${fmtTokens(s.tokensOut)} out` : undefined],
      ["Cost", s.cost !== undefined ? `$${s.cost.toFixed(4)}` : undefined],
      ["Context", s.contextTokens !== undefined && s.contextWindow ? `${fmtTokens(s.contextTokens)} of ${fmtTokens(s.contextWindow)} (${Math.round(s.contextPercent || 0)}%)` : undefined],
      ["Auto-compact", d.autoCompaction ? "On" : "Off"],
    ].filter(([, v]) => v !== undefined && v !== "");
    openSheet("Session details", el("dl", { class: "facts" }, rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: String(v) })])));
  },
};

function keyBytes(base64url) {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "="));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

async function noticesOn(publicKey) {
  closeSheet();
  try {
    if (await Notification.requestPermission() !== "granted") { toast("Notices are blocked for coop. Allow them in the phone's settings, then try again."); return; }
    const registration = await navigator.serviceWorker.ready;
    const subscription = (await registration.pushManager.getSubscription()) || (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
    const { json } = await submit("/api/push", { action: "on", endpoint: subscription.endpoint });
    if (json.ok) toast("Notices are on for this phone.", "info"); else refusal(json);
  } catch (error) {
    toast(`Notices could not be turned on: ${(error && error.message) || error}`);
  }
}

async function noticesOff() {
  closeSheet();
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
  } catch { /* the window forgets it anyway */ }
  const { json } = await submit("/api/push", { action: "off" });
  if (json.ok) toast("Notices are off for this phone.", "info"); else refusal(json);
}

// ---- the menu: a side drawer like the coop website's ------------------------------

function setMenu(open) {
  const menu = $("menu");
  if (open === menu.classList.contains("open")) return;
  menu.classList.toggle("open", open);
  menu.setAttribute("aria-hidden", String(!open));
  $("scrim").hidden = !open;
  $("menu-open").setAttribute("aria-expanded", String(open));
  for (const id of ["main", "composer"]) $(id).inert = open;
  document.querySelector(".bar").inert = open;
  document.body.classList.toggle("menu-open", open);
  (open ? $("menu-close") : $("menu-open")).focus();
}

// ---- requests ------------------------------------------------------------------

const REASONS = {
  "not-paired": ["Pair this phone", "Open coop on the VM and choose Session > Phone > Pair a phone. Enter the code it shows."],
  "revoked": ["This phone was removed", "Pair it again from the coop window: Session > Phone > Pair a phone."],
  "device-expired": ["Pairing expired", "Pair this phone again from the coop window: Session > Phone > Pair a phone."],
  "wrong-user": ["Different Windows user", "This phone was paired by another Windows user on this computer. Pair it again from your own coop window: Session > Phone > Pair a phone."],
  "wrong-client": ["Different client", "This phone was paired for another client. Pair it for this client from the coop window."],
  "access-off": ["Phone access is off", "Open coop on the VM with this client's project, and check Session > Phone > Allow phone access in the coop window."],
  "wrong-session": ["The session changed", "coop moved to another session, and the phone followed it. Nothing was sent; send it again if you still want it."],
  "pi-not-running": ["coop is not running", "coop stopped in the window on the VM. Restart it there."],
  "rate-limited": ["Too many requests", "Wait a minute and try again."],
};

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-Coop-Companion": "1" },
    body: method === "GET" ? undefined : JSON.stringify(body || {}),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json: json || { ok: false, code: "error" } };
}

/** A write with its submission id, retried with the same id when the network drops: it never runs twice. */
async function submit(path, body) {
  const payload = { submissionId: uuid(), ...body };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await api("POST", path, payload); } catch { await new Promise((r) => setTimeout(r, 800 * (attempt + 1))); }
  }
  return { status: 0, json: { ok: false, code: "offline" } };
}

function toast(text, level = "warning") {
  const note = el("li", { class: `notice ${level}`, role: "status", text });
  $("timeline").append(note);
  note.scrollIntoView({ block: "end" });
}

function refusal(json) {
  const reason = REASONS[json.code];
  // Pair once: the session moved on (a desk /new, another tab): follow it.
  if (json.code === "wrong-session") { app.pendingNote = reason[1]; loadNewSession(); return; }
  if (reason && ["not-paired", "revoked", "device-expired", "wrong-user", "wrong-client", "access-off"].includes(json.code)) { showGate(json.code); return; }
  if (json.message && ["desktop-only", "unknown-command", "not-an-option", "too-large", "not-found", "busy"].includes(json.code)) { toast(json.message); return; }
  toast(reason ? reason[1] : json.code === "desktop-only" ? "That runs on the desktop only." : json.code === "already-answered" ? "That question was already answered." : json.code === "offline" ? "No connection to the VM. Try again." : `Not sent (${json.code}).`);
}

// ---- screens -------------------------------------------------------------------

function showGate(code) {
  closeStream();
  app.ready = false;
  const [title, text] = REASONS[code] || ["Can't reach coop", "The VM did not answer. Check that Tailscale is on, then try again."];
  $("gate-title").textContent = title;
  $("gate-text").textContent = text;
  $("pair").hidden = !["not-paired", "revoked", "device-expired", "wrong-client"].includes(code);
  $("retry").hidden = !$("pair").hidden;
  $("gate").hidden = false;
  $("session").hidden = true;
  $("composer").hidden = true;
  $("menu-session").hidden = true;
  setStatus("disconnected");
}

function renderSend(running) {
  const send = $("send");
  if (tokyoActive()) renderTokyoSend(send, running);
  else {
    send.removeAttribute("aria-label");
    send.removeAttribute("title");
    send.textContent = running ? "Send now" : "Send";
  }
}

function setStatus(state, todoNext) {
  const changed = state !== app.status;
  app.status = state;
  const chip = $("status");
  chip.textContent = { idle: "ready", running: "working", exited: "stopped", disconnected: "offline" }[state] || state;
  chip.className = `chip ${state}`;
  const running = state === "running";
  $("stop").hidden = !running;
  // As in the window: while coop works, Send now steers and Queue waits its turn.
  $("queue-send").hidden = !running;
  renderSend(running);
  const off = !app.ready || state === "exited" || state === "disconnected";
  $("send").disabled = off;
  $("queue-send").disabled = off;
  if (changed && tokyoActive() && app.panel) {
    // A new turn's panel follows its status event. Never replay the old caption.
    renderPanel({ ...app.panel, todoActivity: undefined, todoNext });
  }
}

function renderQueue(queue) {
  const q = queue || { steering: [], followUp: [] };
  const items = [...(q.steering || []).map((t) => ["Steering", t]), ...(q.followUp || []).map((t) => ["Queued", t])];
  const box = $("queue");
  box.hidden = !items.length;
  box.replaceChildren(...items.map(([kind, text]) => el("div", { class: "queued" }, el("span", { class: "chip", text: kind }), el("span", { class: "queued-text", text }))));
  if (items.length) {
    const edit = el("button", { class: "link", type: "button", text: "Edit queued" });
    edit.addEventListener("click", dequeue);
    box.append(edit);
  }
}

async function dequeue() {
  const { json } = await submit("/api/dequeue", { incarnation: app.incarnation });
  if (!json.ok) { refusal(json); return; }
  const box = $("message");
  box.value = [...(json.texts || []), box.value].filter(Boolean).join("\n\n");
  box.focus();
}

// ---- / commands (MC6): Pi's own list, as the window's completion shows it ------

function renderCompletions() {
  const list = $("completions");
  if (mentionAt()) { renderMentions(); return; }
  const match = /^\/([A-Za-z0-9:._-]*)$/.exec($("message").value.trimStart());
  if (!match) { list.hidden = true; list.replaceChildren(); return; }
  const query = match[1].toLowerCase();
  const all = app.commands || [];
  const hits = [...all.filter((c) => c.name.toLowerCase().startsWith(query)), ...(query ? all.filter((c) => !c.name.toLowerCase().startsWith(query) && c.name.toLowerCase().includes(query)) : [])].slice(0, 40);
  list.hidden = !hits.length;
  list.replaceChildren(...hits.map((c) => {
    const item = el("li", { role: "option" });
    const pick = el("button", { type: "button", class: "completion" }, el("span", { class: "name", text: `/${c.name}` }), el("span", { class: "detail", text: c.description }));
    pick.addEventListener("click", () => { $("message").value = `/${c.name} `; renderCompletions(); $("message").focus(); });
    item.append(pick);
    return item;
  }));
}

// ---- @ mentions (MC10): the folder's files, as the window's composer lists them ---

/** The "@word" being typed at the cursor, or null. */
function mentionAt() {
  const box = $("message");
  const before = box.value.slice(0, box.selectionStart ?? box.value.length);
  const match = /(^|\s)@([^\s@]*)$/.exec(before);
  return match ? { query: match[2], start: before.length - match[2].length - 1, end: before.length } : null;
}

let mentionAsk = 0;
async function renderMentions() {
  const list = $("completions");
  const at = mentionAt();
  const ask = ++mentionAsk;
  let files = [];
  try {
    const { json } = await api("GET", `/api/files?q=${encodeURIComponent(at.query)}`);
    if (json.ok) files = json.files || [];
  } catch { /* offline: no list */ }
  if (ask !== mentionAsk || !mentionAt()) return;
  list.hidden = !files.length;
  list.replaceChildren(...files.map((path) => {
    const item = el("li", { role: "option" });
    const pick = el("button", { type: "button", class: "completion" }, el("span", { class: "name", text: `@${path}` }));
    pick.addEventListener("click", () => {
      const box = $("message");
      const now = mentionAt() || at;
      // A folder stays open for the next part of the path; a file ends the mention.
      const insert = `@${path}${path.endsWith("/") ? "" : " "}`;
      box.value = box.value.slice(0, now.start) + insert + box.value.slice(now.end);
      const caret = now.start + insert.length;
      box.focus();
      box.setSelectionRange(caret, caret);
      renderCompletions();
    });
    item.append(pick);
    return item;
  }));
}

// ---- photos and files (MC10): each one goes to the VM as it is picked ----------

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const PHOTO_EDGE = 2048;

/** A photo made JPEG and at most PHOTO_EDGE on its long side; anything else as it is. */
async function prepare(file) {
  if (!/^image\//.test(file.type) || file.type === "image/gif") return { name: file.name, blob: file };
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return { name: file.name, blob: file };
    return { name: `${(file.name || "photo").replace(/\.[^.]+$/, "")}.jpg`, blob };
  } catch {
    return { name: file.name, blob: file };
  }
}

function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function renderAttachments() {
  const list = $("attachments");
  list.hidden = !app.attachments.length;
  list.replaceChildren(...app.attachments.map((a) => {
    const label = a.state === "pending" ? `${a.name} (sending…)` : a.state === "failed" ? `${a.name}: ${a.error}` : `${a.name}${a.detail ? ` (${a.detail})` : ""}`;
    const remove = el("button", { type: "button", class: "attachment-remove", "aria-label": `Remove ${a.name}`, text: "×" });
    remove.addEventListener("click", () => { app.attachments = app.attachments.filter((x) => x !== a); renderAttachments(); });
    return el("li", { class: `attachment ${a.state}` }, el("span", { class: "attachment-name", text: label }), remove);
  }));
}

async function attachFiles(files) {
  for (const file of files) {
    if (app.attachments.length >= 10) { toast("10 files at most per message."); break; }
    const entry = { name: file.name || "file", state: "pending", id: "", detail: "", error: "" };
    app.attachments.push(entry);
    renderAttachments();
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error("over 25 MB");
      const ready = await prepare(file);
      entry.name = ready.name || entry.name;
      const { json } = await submit("/api/upload", { incarnation: app.incarnation, name: entry.name.replace(/[\\/:*?"<>|]/g, "_"), data: await base64Of(ready.blob) });
      if (!json.ok) throw new Error(json.message || (REASONS[json.code] ? REASONS[json.code][1] : json.code));
      Object.assign(entry, { state: "ready", id: json.file.id, detail: json.file.kind === "image" ? "photo" : json.file.detail || json.file.label });
    } catch (error) {
      Object.assign(entry, { state: "failed", error: String((error && error.message) || error) });
    }
    renderAttachments();
  }
}

// The phone receives the bounded output of todoLines, including its count
// and any overflow summary. Resolve references only against visible tasks.
function phoneChecklist([heading, ...lines]) {
  const count = /Todos \((\d+)\/(\d+)\)/.exec(heading);
  if (!count) return null;
  const tasks = lines.map(line => {
    const body = line.replace(/^[├└]─ /, "");
    const match = /^([✓◐○]) (?:#(\d+) )?(.*)$/.exec(body);
    if (!match) return { subject: body.replace(/^\+/, "And ") };
    const [, mark, id, title] = match;
    const [subject, refs] = title.split(" ⛓ #");
    return { mark, id, subject, after: refs ? refs.split(",#") : [] };
  });
  const pending = new Map(tasks.filter(t => t.id && t.mark !== "✓").map(t => [t.id, t.subject]));
  const labels = { "✓": "Completed", "◐": "In progress", "○": "Pending" };
  const items = tasks.map(({ mark, subject, after = [] }) => {
    const names = after.map(id => pending.get(id)).filter(Boolean);
    return el("li", { "data-mark": mark },
      el("span", { class: "task-mark", role: mark && "img", "aria-label": labels[mark] }),
      el("span", {}, subject, names.length ? el("span", { class: "task-after", text: `After “${names.join("”, “")}”` }) : null));
  });
  return {
    complete: count[1] === count[2],
    count: `${count[1]} of ${count[2]}`, unit: count[2] === "1" ? "task" : "tasks",
    list: el("ul", { class: "todos", "aria-label": "Tasks" }, items),
  };
}

function setPanelOpen(open) {
  $("panel-toggle").setAttribute("aria-expanded", String(open));
  $("panel-body").hidden = !open;
}

// Keep only the disclosure choice, for this tab and session. A reconnect
// can replay the panel many times without changing the user's choice.
function restorePanel() {
  const key = `coop-tasks-${app.incarnation}`;
  let open = false;
  try { open = sessionStorage.getItem(key) === "open"; } catch { /* private mode */ }
  setPanelOpen(open);
}

function renderTaskSummary(tasks, activity, next) {
  const text = activity || (tasks && next) || "";
  const live = $("taskAnnouncement");
  const previous = live.textContent;
  if (previous !== text) live.textContent = text;
  const toggle = $("panel-toggle");
  if (!tasks) toggle.removeAttribute("aria-label");
  if (!tasks && !activity) return;
  const title = el("span", { class: "task-current" }, el("span", { text: text || "Tasks" }));
  if (text && previous && text !== previous) title.dataset.previous = previous;
  const summary = $("panel-status");
  summary.replaceChildren(title);
  if (activity) summary.prepend(el("span", { class: "task-spinner", "aria-hidden": "true" }));
  if (tasks) {
    const finished = tasks.complete && !activity && Boolean(text);
    const name = finished ? `Tasks, ${text}` : `Tasks, ${tasks.count} complete${text ? ", " + text : ""}`;
    if (toggle.getAttribute("aria-label") !== name) toggle.setAttribute("aria-label", name);
    if (!finished) summary.append(el("span", { class: "task-count", text: activity ? `${tasks.count} ${tasks.unit}` : tasks.count }));
  }
}

// The status line, the widgets and the todo panel above the prompt (MC8). A
// tap on the line folds the panel to that line, as Alt+T does in the terminal.
function renderPanel(p) {
  const panel = p || { status: [], widgets: [], todo: [] };
  app.panel = panel;
  // The line shows only what Aaron watches on the phone (2026-10-07): context
  // used and the plan usage left. Every other status line (MCP connections,
  // the daily log) moves into the panel a tap opens, with the todos.
  const statuses = panel.status || [];
  const plan = planLeft(statuses);
  const rest = statuses.filter((line) => line !== plan.line);
  const blocks = [];
  const tasks = tokyoActive() && panel.todo?.length && phoneChecklist(panel.todo);
  const activity = tokyoActive() && app.status === "running" ? panel.todoActivity || "Working" : "";
  if (!tasks && panel.todo?.length) blocks.push(["todos", panel.todo]);
  for (const w of panel.widgets || []) if (w.lines && w.lines.length) blocks.push([w.key, w.lines]);
  if (rest.length) blocks.push(["status", rest]);
  const status = [panel.compacting ? "Compacting…" : "", contextLine(panel.usage), plan.text].filter(Boolean).join(" · ");
  $("panel").hidden = !activity && !tasks && !status && !blocks.length;
  $("panel-status").textContent = status || panel.todo?.[0] || "Panel";
  $("panel-body").replaceChildren(...blocks.map(([key, lines]) => el("pre", { class: `widget${key === "todos" ? " todos" : ""}` }, el("code", { text: lines.join("\n") }))));
  $("panel-toggle").disabled = !tasks && !blocks.length;
  $("usage-line")?.remove();
  if (tokyoActive()) renderTaskSummary(tasks, activity, app.status === "idle" && panel.todoNext);
  if (tasks) $("panel-body").prepend(tasks.list);
  if ((tasks || activity) && status) $("composer").append(el("div", { id: "usage-line", text: status }));
  const context = contextLine(panel.usage);
  if (tokyoActive() && context && Math.round(panel.usage.contextPercent) >= 80) {
    const [before, after] = status.split(context);
    ($("usage-line") || $("panel-status")).replaceChildren(before, el("span", { class: "high", text: context }), after);
  }
}

// "38% context", as the window's status bar shows it.
function contextLine(u) {
  return u && Number.isFinite(u.contextPercent) && u.contextWindow ? `${Math.round(u.contextPercent)}% context` : "";
}

// The ChatGPT plan's usage left, from pi-better-openai's status
// ("Usage: 5h: 62% | 7d: 80% | ..."): "5h 62% left · 7d 80% left".
function planLeft(lines) {
  for (const line of lines) {
    const m = /Usage:\s*5h:\s*([^|]+?)\s*\|\s*7d:\s*([^|]+?)\s*(?:\||$)/.exec(line);
    if (m) return { line, text: `5h ${m[1]} left · 7d ${m[2]} left` };
  }
  return { line: null, text: "" };
}

function setIdentity(s) {
  const changed = app.incarnation !== s.incarnation;
  app.incarnation = s.incarnation;
  if (changed && tokyoActive()) {
    $("taskAnnouncement").textContent = "";
    restorePanel();
  }
  // The header keeps to one line: which client, which session. The menu holds the whole
  // line the window shows (Windows user, client, session, this phone).
  $("identity").textContent = [s.client, s.sessionName || "this session"].filter(Boolean).join(" · ");
  $("menu-identity").textContent = [s.windowsUser, s.client, s.sessionName || "this session", app.deviceName].filter(Boolean).join(" · ");
}

// Each message's own text, for Find (MC8): not the buttons drawn under it.
const texts = new WeakMap();

function renderMessage(m) {
  let node = app.messages.get(m.id);
  if (!node) {
    node = el("li", { class: `msg ${m.role}` });
    app.messages.set(m.id, node);
    $("timeline").append(node);
  }
  node.className = `msg ${m.role}${m.final ? "" : " partial"}`;
  // A message sent with files shows what was typed and the files' names (MC10).
  const sent = m.role === "user" ? splitAttachmentNote(m.text) : { text: m.text, files: [] };
  texts.set(node, sent.text);
  node.replaceChildren();
  if (m.role === "assistant") {
    renderMarkdown(document, m.text, node, { codeBlock });
    // A table that scrolls sideways is reachable from a keyboard too.
    for (const wrap of node.querySelectorAll(".md-table")) { wrap.tabIndex = 0; wrap.setAttribute("role", "group"); wrap.setAttribute("aria-label", "Table"); }
  }
  else if (sent.text.trim()) node.append(el("p", { text: sent.text }));
  const attached = [...(m.images ? [m.images === 1 ? "1 photo" : `${m.images} photos`] : []), ...sent.files.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`)];
  if (attached.length) node.append(el("ul", { class: "msg-files" }, attached.map((text) => el("li", { text: `Attached: ${text}` }))));
  // The terminal's /copy: every finished answer copies as Markdown (MC7).
  if (m.role === "assistant" && m.final) {
    node.append(el("div", { class: "msg-actions" },
      // The thinking behind the answer, folded as the window's Ctrl+T does (MC8).
      m.thinking ? el("button", { type: "button", class: "link", text: "Thinking", onclick: () => showDetail(`m:${m.id}`, "Thinking") }) : null,
      el("button", { type: "button", class: "link", text: "Copy", onclick: (e) => copyText(m.text, e.currentTarget) })));
  }
}

// A fenced block carries its own Copy, so one command can be taken without the whole answer.
function codeBlock(doc, lang, text) {
  const code = el("code", { text });
  if (tokyoActive() && lang.toLowerCase() === "diff") highlightDiff(code);
  return el("div", { class: "code-block", "data-lang": lang },
    el("pre", {}, code),
    el("button", { type: "button", class: "link code-copy", text: "Copy", onclick: (e) => copyText(text, e.currentTarget) }));
}

function highlightDiff(code) {
  const lines = code.textContent.split("\n");
  code.replaceChildren();
  for (const [i, line] of lines.entries()) {
    if (i) code.append("\n");
    const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
    code.append(el("span", { class: kind, text: line }));
  }
}

async function copyText(text, button) {
  let done = false;
  try { await navigator.clipboard.writeText(text); done = true; } catch {
    const area = el("textarea", { class: "sr-only", readonly: true });
    area.value = text;
    document.body.append(area);
    area.select();
    try { done = document.execCommand("copy"); } catch { /* not allowed */ }
    area.remove();
  }
  if (button) { button.textContent = done ? "Copied" : "Copy failed"; setTimeout(() => { button.textContent = "Copy"; }, 1500); }
}

// Keep the original single text run for the other themes' dotted underline.
function toolCaption(button) {
  const { verb, name } = button.dataset;
  const label = button.closest(".tool").dataset.label;
  const caption = button.firstElementChild;
  if (tokyoActive()) {
    caption.replaceChildren(verb === "Ran" ? "" : `${verb} `, el("span", { class: "tool-name", text: name }), label);
  } else caption.textContent = `${verb} ${name}${label}`;
}

function renderTool(t) {
  const id = `tool:${t.id}`;
  let node = app.messages.get(id);
  if (!node) { node = el("li", { class: "tool" }); app.messages.set(id, node); $("timeline").append(node); }
  const label = t.label ? ` ${t.label}` : "";
  if (t.state === "running" || !node.dataset.label) node.dataset.label = label;
  node.className = `tool ${t.state}`;
  const verb = t.state === "running" ? "Running" : t.state === "error" ? "Failed" : "Ran";
  const line = `${verb} ${t.name}${node.dataset.label}`;
  // A tap opens the call's arguments and output, as the window's Ctrl+O does (MC8).
  if (t.detail) {
    const button = el("button", { type: "button", class: "tool-open", "aria-label": `${line}: show details`,
      "data-verb": verb, "data-name": t.name, onclick: () => showDetail(`t:${t.id}`, line) }, el("span"));
    node.replaceChildren(button);
    toolCaption(button);
  } else node.textContent = line;
}

async function showDetail(id, title) {
  const { json } = await api("GET", `/api/detail?id=${encodeURIComponent(id)}`);
  if (!json.ok) { toast(json.message || "That detail is no longer kept on the VM."); return; }
  const d = json.detail;
  const block = (label, text, cls = "") => (text ? [el("h3", { class: "detail-label", text: label }), el("pre", { class: `detail-text ${cls}` }, el("code", { text }))] : []);
  if (d.kind === "thinking") openSheet(title, el("pre", { class: "detail-text thinking" }, el("code", { text: d.thinking })));
  else openSheet(title, ...block("Arguments", d.args), ...block(d.isError ? "Error" : "Output", d.output || (d.isError ? "" : "(no output yet)"), d.isError ? "error" : ""));
}

// ---- questions: the window's own parsers, the VM's own options --------------------

function questionCard(q) {
  const send = async (answer, buttons) => {
    buttons.forEach((b) => { b.disabled = true; });
    const { json } = await submit("/api/answer", { incarnation: app.incarnation, questionId: q.questionId, digest: q.digest, answer });
    if (!json.ok) { refusal(json); buttons.forEach((b) => { b.disabled = false; }); }
  };
  const card = el("section", { class: "card", "aria-label": "coop is asking" });
  const buttons = [];
  const button = (label, kind, answer) => { const b = el("button", { type: "button", class: `btn ${kind}`, text: label, onclick: () => send(answer, buttons) }); buttons.push(b); return b; };
  const desktopOnly = q.phone !== "answer";
  const title = q.title.split("\n")[0];

  if (q.method === "confirm") {
    const parsed = parseConfirm(q.message);
    const labels = confirmLabels({ title: q.title, question: parsed.question, message: q.message });
    if (labels.risky) card.classList.add("risky");
    card.append(el("h2", { text: title || "coop" }),
      ...parsed.blocks.map((b) => (b.kind === "code" ? el("pre", {}, el("code", { text: b.text })) : el("p", { text: b.text }))),
      parsed.question ? el("p", { class: "question", text: parsed.question }) : null);
    const row = el("div", { class: "buttons" });
    // No is first and primary: a stray tap never approves.
    row.append(button(labels.no, "primary", { confirmed: false }));
    if (!desktopOnly) row.append(button(labels.yes, labels.risky ? "danger" : "", { confirmed: true }));
    card.append(row);
  } else if (q.method === "select") {
    const parsed = parseQuestionSelect(q.title, q.options);
    const lines = q.title.split("\n");
    card.append(el("h2", { text: parsed ? (parsed.header ? `Question: ${parsed.header}` : "Question") : lines[0] || "coop" }),
      el("p", { text: parsed ? parsed.question : lines.slice(1).join("\n") }));
    const list = el("div", { class: "options", role: "group" });
    const items = parsed ? parsed.options : q.options.map((value) => ({ value, label: value, description: "" }));
    for (const item of items) {
      if (desktopOnly) break;
      const b = el("button", { type: "button", class: "btn", onclick: () => send({ value: item.value }, buttons) }, el("span", { text: item.label }), item.description ? el("span", { class: "detail", text: item.description }) : null);
      buttons.push(b);
      list.append(b);
    }
    card.append(list, el("div", { class: "buttons" }, button(desktopOnly ? "Decline" : "Cancel", "", { cancelled: true })));
    if (q.hidden > 0 && !desktopOnly) card.append(el("p", { class: "note", text: `${q.hidden} more ${q.hidden === 1 ? "option is" : "options are"} on the desktop only (they allow more than this one action).` }));
  } else if (q.method === "input" && parseQuestionMulti(q.title)) {
    const multi = parseQuestionMulti(q.title);
    const selected = new Set();
    const typed = el("input", { type: "text", placeholder: "Or type your own answer" });
    card.append(el("h2", { text: multi.header ? `Question: ${multi.header}` : "Question" }), el("p", { text: multi.question }),
      ...multi.options.map((o) => el("label", { class: "check-row" }, el("input", { type: "checkbox", onchange: (e) => { if (e.target.checked) selected.add(o.index); else selected.delete(o.index); } }), el("span", { text: o.description ? `${o.label} – ${o.description}` : o.label }))),
      typed);
    const answerBtn = el("button", { type: "button", class: "btn primary", text: "Answer", onclick: () => send({ value: multiAnswer(selected, typed.value) }, buttons) });
    buttons.push(answerBtn);
    card.append(el("div", { class: "buttons" }, answerBtn, button("Cancel", "", { cancelled: true })));
  } else {
    const editor = q.method === "editor";
    const field = editor ? el("textarea", { rows: "10", spellcheck: "false" }) : el("input", { type: "text", placeholder: q.placeholder });
    field.value = editor ? q.prefill : "";
    card.append(el("h2", { text: editor ? title || "Edit" : "coop" }), editor ? null : el("p", { text: q.title }), field);
    const ok = el("button", { type: "button", class: "btn primary", text: editor ? "Save" : "OK", onclick: () => send({ value: field.value }, buttons) });
    buttons.push(ok);
    card.append(el("div", { class: "buttons" }, ok, button("Cancel", "", { cancelled: true })));
  }
  if (desktopOnly) {
    card.classList.add("risky");
    card.append(el("p", { class: "note", text: q.reason === "production" ? "A production change: approve it on the desktop. You can decline it here." : "This needs the desktop. You can decline it here." }));
  }
  return card;
}

// Cards are kept by question, so text typed into one survives another arriving.
const cards = new Map();
function renderQuestions() {
  const box = $("questions");
  for (const id of cards.keys()) if (!app.questions.has(id)) cards.delete(id);
  for (const [id, q] of app.questions) if (!cards.has(id)) cards.set(id, questionCard(q));
  box.replaceChildren(...cards.values());
  if (cards.size) box.lastElementChild.scrollIntoView({ block: "nearest" });
}

// ---- the session ---------------------------------------------------------------

function loadNewSession() {
  closeStream();
  if (tokyoActive()) {
    setStatus("disconnected");
    renderPanel(null);
  }
  load();
}

let snapshotId = 0;
async function load() {
  const id = ++snapshotId;
  clearTimeout(app.retry);
  app.paused = false;
  app.failures = 0;
  let res;
  try { res = await api("GET", tokyoActive() ? "/api/snapshot?activity=1" : "/api/snapshot"); }
  catch { if (!tokyoActive() || id === snapshotId) showGate("offline"); return; }
  if (tokyoActive() && id !== snapshotId) return;
  if (!res.json.ok) { showGate(res.json.code); return; }
  const s = res.json.snapshot;
  app.deviceName = res.json.device ? res.json.device.name : "";
  app.messages.clear();
  app.questions.clear();
  cards.clear();
  $("timeline").replaceChildren();
  setIdentity(s);
  app.lastEventId = s.lastEventId;
  for (const m of s.messages) renderMessage(m);
  for (const q of s.questions) app.questions.set(q.questionId, q);
  renderQuestions();
  app.commands = Array.isArray(s.commands) ? s.commands : [];
  renderQueue(s.queue);
  app.panel = null;
  $("gate").hidden = true;
  $("session").hidden = false;
  $("composer").hidden = false;
  $("menu-session").hidden = false;
  app.ready = true;
  setStatus(s.status);
  renderPanel(s.panel);
  openStream();
  const last = $("timeline").lastElementChild;
  if (last) last.scrollIntoView({ block: "end" });
  // A fork puts its prompt back in the text box, as the window does.
  afterReload();
}

function afterReload() {
  if (app.pendingText) { $("message").value = app.pendingText; app.pendingText = ""; renderCompletions(); }
  if (app.pendingNote) { toast(app.pendingNote, "info"); app.pendingNote = ""; }
}

function closeStream() {
  if (app.source) { app.source.close(); app.source = null; }
}

function openStream() {
  closeStream();
  // Start right after the snapshot's last event, so nothing between the two is lost.
  const activity = tokyoActive() ? "&activity=1" : "";
  const source = new EventSource(`/api/events?after=${encodeURIComponent(app.lastEventId || "")}${activity}`);
  app.source = source;
  source.onopen = () => { app.failures = 0; };
  const on = (type, fn) => source.addEventListener(type, (e) => {
    if (tokyoActive() && source !== app.source) return;
    let ev;
    try { ev = JSON.parse(e.data); } catch { return; }
    if (ev.incarnation !== app.incarnation) {
      if (tokyoActive()) loadNewSession(); else load();
      return;
    }
    app.lastEventId = ev.id;
    fn(ev.data, ev);
  });
  // A gap the window can no longer fill: reload the snapshot rather than guess.
  source.addEventListener("resync", () => load());
  on("panel", (d) => renderPanel(d));
  on("status", (d) => { setStatus(d.state, d.todoNext); if (d.queue) renderQueue(d.queue); });
  on("message", (d) => { renderMessage(d); app.messages.get(d.id).scrollIntoView({ block: "end" }); });
  // Keep the newest line in view, whatever kind it is.
  on("tool", (d) => { renderTool(d); app.messages.get(`tool:${d.id}`).scrollIntoView({ block: "end" }); });
  on("notice", (d) => { const note = el("li", { class: `notice ${d.level}`, text: d.text }); $("timeline").append(note); note.scrollIntoView({ block: "end" }); });
  // A new incarnation the phone keeps access to (it started or opened the session, MC9): reload.
  on("session", (d) => {
    if (app.incarnation && d.incarnation !== app.incarnation) loadNewSession();
    else setIdentity(d);
  });
  on("question", (d) => { app.questions.set(d.questionId, d); renderQuestions(); });
  on("question_resolved", (d) => {
    if (!app.questions.delete(d.questionId)) return;
    renderQuestions();
    if (d.by === "desktop") toast("Answered on the desktop.");
    else if (d.outcome !== "answered") toast(d.outcome === "expired" ? "The question timed out." : "The question was cancelled.");
  });
  source.onerror = () => {
    closeStream();
    // In the background the phone stops the stream on purpose; it picks up
    // again where it left off when the page is back (resume).
    if (document.visibilityState === "hidden") { app.paused = true; return; }
    // A dropped connection gets one quiet retry from the last event first, so
    // a blip never flashes "offline" or redraws the page.
    app.failures = (app.failures || 0) + 1;
    if (app.failures === 1 && app.ready) { app.retry = setTimeout(openStream, 500); return; }
    // Then the stream ends for a reason (access off, the session changed, the
    // VM out of reach): buttons wait for the reloaded snapshot, never guess.
    app.ready = false;
    setStatus("disconnected");
    app.retry = setTimeout(load, 3000);
  };
}

// Phones suspend a page in the background, so the live stream cannot stay
// open. Going away closes it on purpose: the window then knows this phone is
// not watching and sends a notice when coop asks or finishes (MC11). Coming
// back reopens it from the last event seen, and the window replays what
// happened meanwhile: nothing is lost and the page is not redrawn. Only a gap
// longer than the window keeps (15 minutes or 2,000 events) reloads it.
function pause() {
  if (!app.ready || !app.source) return;
  clearTimeout(app.retry);
  closeStream();
  app.paused = true;
}

function resume() {
  if (document.visibilityState === "hidden") return;
  if (app.paused && app.ready) {
    app.paused = false;
    clearTimeout(app.retry);
    openStream();
    return;
  }
  if (!app.source) load();
}

// ---- wiring --------------------------------------------------------------------

async function sendMessage(mode = "steer") {
  const box = $("message");
  const text = box.value.trim();
  if (app.attachments.some((a) => a.state === "pending")) { toast("A file is still on its way; one moment.", "info"); return; }
  const files = app.attachments.filter((a) => a.state === "ready");
  if ((!text && !files.length) || !app.ready) return;
  if (/^!/.test(text)) { toast("A ! line runs a shell on the VM: use the coop window for that."); return; }
  $("send").disabled = true;
  $("queue-send").disabled = true;
  const body = { incarnation: app.incarnation, text, mode };
  if (files.length) body.attachments = files.map((a) => a.id);
  const { json } = await submit("/api/chat", body);
  if (json.ok) {
    box.value = "";
    app.attachments = app.attachments.filter((a) => !files.includes(a));
    renderAttachments();
    renderCompletions();
  } else refusal(json);
  setStatus(app.status);
}

// Apply the same layout on startup and when switching styles mid-session.
const defaultPlaceholder = $("message").placeholder;
let originalOpen = true;
function updateTokyoLayout(tokyo) {
  renderSend(app.status === "running");
  $("message").placeholder = tokyo ? "Message coop" : defaultPlaceholder;
  $("taskAnnouncement").hidden = !tokyo;
  $("taskAnnouncement").textContent = "";
  if (tokyo) {
    originalOpen = !$("panel-body").hidden;
    restorePanel();
  } else {
    $("panel-toggle").removeAttribute("aria-label");
    setPanelOpen(originalOpen);
  }
  if (app.panel) renderPanel(app.panel);
  // A stream opened in another style did not request task captions.
  if (app.source) {
    if (tokyo && app.panel?.todo?.length && !(app.status === "running" ? app.panel.todoActivity : app.panel.todoNext)) {
      closeStream();
      load();
    } else openStream();
  }
  for (const button of document.querySelectorAll(".tool-open")) toolCaption(button);
  for (const code of document.querySelectorAll('.code-block[data-lang="diff" i] code')) {
    if (tokyo) highlightDiff(code);
    else code.textContent = code.textContent;
  }
}
applyTheme(storedTheme());
for (const b of document.querySelectorAll(".seg-btn")) b.addEventListener("click", () => pickTheme(b.dataset));
$("menu-open").addEventListener("click", () => { setMenu(true); loadDetails(); });
for (const name of Object.keys(SHEETS)) $(`menu-${name}`).addEventListener("click", () => SHEETS[name]());
$("sheet-close").addEventListener("click", closeSheet);
$("panel-toggle").addEventListener("click", () => {
  const open = $("panel-toggle").getAttribute("aria-expanded") !== "true";
  const root = document.documentElement;
  const follow = tokyoActive() && open && root.scrollHeight - root.clientHeight - window.scrollY <= 1;
  setPanelOpen(open);
  if (tokyoActive()) {
    try { sessionStorage.setItem(`coop-tasks-${app.incarnation}`, open ? "open" : "closed"); } catch { /* private mode */ }
  }
  if (follow) window.scrollTo(0, root.scrollHeight);
});
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
$("menu-close").addEventListener("click", () => setMenu(false));
$("scrim").addEventListener("click", () => setMenu(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
$("menu-commands").addEventListener("click", () => {
  setMenu(false);
  const box = $("message");
  if (!box.value.startsWith("/")) box.value = "/";
  box.focus();
  renderCompletions();
});
$("attach").addEventListener("click", () => $("file-pick").click());
$("file-pick").addEventListener("change", () => { const picked = [...$("file-pick").files]; $("file-pick").value = ""; attachFiles(picked); });
$("send").addEventListener("click", () => sendMessage("steer"));
$("queue-send").addEventListener("click", () => sendMessage("queue"));
$("message").addEventListener("input", renderCompletions);
$("message").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); } });
$("stop").addEventListener("click", async () => { const { json } = await submit("/api/stop", { incarnation: app.incarnation }); if (!json.ok) refusal(json); });
$("retry").addEventListener("click", load);
$("signout").addEventListener("click", async () => { setMenu(false); await api("POST", "/api/logout", {}); showGate("not-paired"); });
$("pair").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { json } = await api("POST", "/api/pair", { code: $("code").value, deviceName: $("device").value.trim() });
  if (json.ok) { $("code").value = ""; load(); }
  else $("gate-text").textContent = json.code === "rate-limited" ? "Too many tries. Wait a while, then show a new code in the coop window." : "That code is wrong or has expired. Show a new one in the coop window: Session > Phone > Pair a phone.";
});
// The bar and the composer stay on screen, so "scroll into view" must stop
// short of them or the newest line lands underneath the composer.
function keepClear() {
  const root = document.documentElement.style;
  root.scrollPaddingTop = `${document.querySelector(".bar").offsetHeight + 8}px`;
  root.scrollPaddingBottom = `${$("composer").hidden ? 0 : $("composer").offsetHeight + 8}px`;
}
if ("ResizeObserver" in window) { const watch = new ResizeObserver(keepClear); watch.observe(document.querySelector(".bar")); watch.observe($("composer")); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") pause(); else resume(); });
window.addEventListener("pagehide", pause);
window.addEventListener("pageshow", resume);
window.addEventListener("online", resume);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
load();
