// The Tokyo theme's own messages: drawn at the right of the conversation, and
// the newest one pinned at the top while it is scrolled out above (pinned.mjs).
// The layout itself (nothing moves, what covers what) needs a browser.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installLiveDom } from "./fixtures/fake-dom.mjs";
import { attachmentNote } from "../desktop/renderer/attach-note.mjs";
import { createFinder } from "../desktop/renderer/find.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// A Windows checkout may turn the sources into CRLF, and these checks match them with \n.
const read = (...parts) => readFileSync(join(ROOT, "desktop", "renderer", ...parts), "utf8").replace(/\r\n/g, "\n");
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (error) { failed += 1; console.error(`  ✗ ${name}\n    ${error && error.stack ? error.stack.split("\n").slice(0, 6).join("\n    ") : error}`); }
}

const { document, fire, click } = installLiveDom();
let resized = () => {};
globalThis.ResizeObserver = class { constructor(callback) { resized = callback; } observe() {} };
const file = join(ROOT, "desktop", "renderer", "pinned.mjs");
const pinned = existsSync(file) ? await import(pathToFileURL(file).href) : {};
const css = read("styles", "app.css");
const app = read("app.mjs");

/** A conversation 500px high whose messages sit where the test puts them; `scroll` moves them. */
function conversation() {
  const main = document.createElement("main");
  const box = document.createElement("section");
  main.append(box);
  document.body.append(main);
  box.getBoundingClientRect = () => ({ top: 100, bottom: 600 });
  box.clientHeight = 500;
  box.scrolled = [];
  box.scrollBy = (options) => box.scrolled.push(options.top);
  const sent = [];
  const pin = pinned.createPinned({ box, latest: () => sent.at(-1) });
  box.before = (node) => main.insertBefore(node, box);
  pin.show(true);
  const say = (text, top, { height = 40, images = 0 } = {}) => {
    const node = document.createElement("article");
    const last = { item: { id: `u${sent.length}`, kind: "user", text, images }, node, top };
    node.getBoundingClientRect = () => ({ top: last.top - box.scrollTop, bottom: last.top - box.scrollTop + height });
    box.append(node);
    sent.push(last);
    pin.place();
    return last;
  };
  const scroll = (to) => { box.scrollTop = to; fire(box, "scroll"); };
  const root = main.querySelector(".pinned");
  root.querySelector(".pinned-band").offsetHeight = 47;
  return { main, box, pin, sent, say, scroll, root, text: () => (root.hidden ? null : root.querySelector(".pinned-text").textContent) };
}

// --- The pinned message -------------------------------------------------------

await check("pinned message: only once the message has scrolled out above, and gone when it is back", () => {
  const { say, scroll, text } = conversation();
  assert.equal(text(), null, "nothing sent yet");
  say("Load the sales model", 120);
  assert.equal(text(), null, "in view");
  scroll(59);
  assert.equal(text(), null, "its last pixel is still in view");
  scroll(60);
  assert.equal(text(), "Load the sales model");
  scroll(2000);
  assert.equal(text(), "Load the sales model");
  scroll(59);
  assert.equal(text(), null, "scrolled back up to it");
});

await check("pinned message: a message below the view is not pinned", () => {
  const { say, text } = conversation();
  say("Sent while reading further up", 5000);
  assert.equal(text(), null);
});

await check("pinned message: it follows the newest message", () => {
  const { say, scroll, text, root } = conversation();
  say("First", 120);
  scroll(1000);
  assert.equal(text(), "First");
  say("Second, steering the answer", 1400);
  assert.equal(text(), null, "the new one is in view");
  scroll(1500);
  assert.equal(text(), "Second, steering the answer");
  scroll(1000);
  assert.equal(text(), null, "the first is not pinned again above the second");
  assert.equal(root.parentNode.querySelectorAll(".pinned").length, 1);
});

await check("pinned message: one line at first, the whole text on a click, one line again on the next", () => {
  const { say, scroll, root } = conversation();
  say("Line one\nLine two\nLine three", 120);
  scroll(1000);
  const bubble = root.querySelector(".pinned-message");
  assert.equal(root.classList.contains("open"), false);
  click(bubble);
  assert.equal(root.classList.contains("open"), true);
  click(bubble);
  assert.equal(root.classList.contains("open"), false);
  click(bubble);
  scroll(0);
  scroll(1000);
  assert.equal(root.classList.contains("open"), false, "pinned again: one line");
  click(bubble);
  say("Another\nmessage", 1200);
  scroll(3000);
  assert.equal(root.classList.contains("open"), false, "a new message starts at one line");
  click(bubble);
  say("Already above\nwhen it is drawn", 1300);
  assert.equal(root.querySelector(".pinned-text").textContent, "Already above\nwhen it is drawn");
  assert.equal(root.classList.contains("open"), false, "also when it takes the place of an open one");
});

await check("pinned message: Enter in the conversation opens and closes it, Escape closes it and only that", () => {
  const { box, pin, say, scroll, root } = conversation();
  say("Line one\nLine two", 120);
  fire(box, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), false, "not pinned, nothing to open");
  scroll(1000);
  assert.equal(pin.collapse(), false, "Escape is not taken while it is one line: it still stops coop");
  fire(box, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), true);
  fire(box, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), false);
  const button = document.createElement("button");
  box.append(button);
  fire(button, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), false, "Enter on a button in the conversation is the button's");
  fire(box, "keydown", { key: "Enter" });
  assert.equal(pin.collapse(), true);
  assert.equal(root.classList.contains("open"), false);
  assert.equal(pin.collapse(), false);
});

await check("pinned message: a message that fits on its line has nothing to open", () => {
  const { say, scroll, root } = conversation();
  say("Short", 120);
  scroll(1000);
  click(root.querySelector(".pinned-message"));
  assert.deepEqual([root.classList.contains("open"), root.classList.contains("more")], [false, false]);
  const tip = () => root.querySelector(".pinned-message").getAttribute("title");
  assert.equal(tip(), null, "and does not offer to show more");
  say("Too long for the line", 1100);
  Object.assign(root.querySelector(".pinned-text"), { scrollWidth: 900, clientWidth: 400 });
  scroll(3000);
  assert.equal(root.classList.contains("more"), true);
  assert.match(String(tip()), /to see all of it$/);
  click(root.querySelector(".pinned-message"));
  assert.equal(root.classList.contains("open"), true);
  Object.assign(root.querySelector(".pinned-text"), { scrollWidth: 400 });
  say("Short again", 3100);
  scroll(5000);
  assert.equal(tip(), null, "nor after a longer one");
});

await check("pinned message: a copy for the eye only, outside the conversation", () => {
  const { box, say, scroll, root } = conversation();
  say("```\nselect 1\n```\nSee [the docs](https://example.com)", 120);
  scroll(1000);
  assert.equal(root.getAttribute("aria-hidden"), "true");
  assert.equal(box.contains(root), false, "search, the jumps between messages and the live region read the conversation only");
  for (const node of root.all()) {
    assert.ok(!["BUTTON", "A", "INPUT", "SUMMARY"].includes(node.tagName), node.tagName);
    assert.ok(!node.hasAttribute("tabindex") || node.getAttribute("tabindex") === "-1");
  }
  let kept = false;
  root.dispatchEvent({ type: "mousedown", preventDefault() { kept = true; }, stopPropagation() {} });
  assert.equal(kept, true, "a click leaves the keyboard where it was");
});

await check("pinned message: attached files and images are named, without the note coop reads", () => {
  const { say, scroll, text, root } = conversation();
  const note = attachmentNote([{ kind: "office", name: "Budget.xlsx", label: "Excel", detail: "3 sheets", ref: "/tmp/x/Budget.xlsx" }]);
  say(`Check this${note}`, 120, { images: 2 });
  scroll(1000);
  assert.equal(text(), "Check this");
  assert.equal(root.querySelector(".pinned-files").textContent, "Budget.xlsx, 2 images");
  say("", 1100, { images: 1 });
  scroll(3000);
  assert.equal(root.querySelector(".pinned-files").textContent, "1 image");
  say(" ", 3100);
  scroll(5000);
  assert.equal(text(), null, "nothing to show");
});

await check("pinned message: the wheel over it scrolls the conversation, or its own text when that is longer", () => {
  const { box, say, scroll, root } = conversation();
  say("a\nb", 120);
  scroll(1000);
  fire(root, "wheel", { deltaY: 120 });
  assert.deepEqual(box.scrolled, [120]);
  fire(root, "wheel", { deltaY: 120, ctrlKey: true });
  assert.deepEqual(box.scrolled, [120], "Ctrl and the wheel zoom");
  click(root.querySelector(".pinned-message"));
  const text = root.querySelector(".pinned-text");
  Object.assign(text, { scrollHeight: 900, clientHeight: 200 });
  fire(text, "wheel", { deltaY: 120 });
  assert.deepEqual(box.scrolled, [120]);
});

await check("pinned message: a conversation only a few lines high keeps them all", () => {
  const { box, say, scroll, text } = conversation();
  say("Hello", 120);
  scroll(1000);
  box.clientHeight = 100;
  resized();
  assert.equal(text(), null, "the checklist opened in a small window");
  box.clientHeight = 500;
  resized();
  assert.equal(text(), "Hello");
});

// The search bar takes the pinned message's place (display: none), and a box
// that is not laid out measures 0 everywhere.
/** A conversation with the window's own search bar, wired as app.mjs wires it. */
function searchable() {
  const it = conversation();
  const { root, pin, scroll } = it;
  const finding = () => document.body.classList.contains("finding");
  const sized = (node, sizes) => { for (const [name, size] of Object.entries(sizes)) Object.defineProperty(node, name, { configurable: true, get: () => (finding() ? 0 : size) }); };
  sized(root.querySelector(".pinned-band"), { offsetHeight: 47 });
  sized(root.querySelector(".pinned-text"), { scrollWidth: 900, clientWidth: 400 });
  const at = Object.fromEntries(["timeline", "findBar", "findInput", "findCount", "findPrev", "findNext", "findClose", "prompt"].map((id) => [id, document.createElement("div")]));
  at.findBar.hidden = true;
  at.findInput.select = () => {};
  // One match, 700px down: jumping to it scrolls the conversation.
  const match = { nodeValue: "the zebra", parentElement: { closest: () => null, scrollIntoView: () => scroll(700) } };
  document.createTreeWalker = () => { const nodes = [match]; return { nextNode: () => nodes.shift() || null }; };
  document.createRange = () => ({ setStart(node) { this.startContainer = node; }, setEnd() {} });
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  const window = { pin };
  new Function("app", "createFinder", "$", "prompt", app.match(/\n  app\.finder = createFinder\(\{[\s\S]*?\n  \}\);/)[0])(window, createFinder, (id) => at[id], () => at.prompt);
  return { ...it, at, finder: window.finder };
}

await check("pinned message: a cut one still opens after a search that jumped to a match", () => {
  const { box, say, scroll, root, at, finder } = searchable();
  const bubble = root.querySelector(".pinned-message");
  const marks = () => ["more", "open"].map((name) => root.classList.contains(name));
  say("One long line that is cut", 120);
  scroll(1000);
  assert.deepEqual(marks(), [true, false]);
  finder.open();
  at.findInput.value = "zebra";
  fire(at.findInput, "input");
  assert.equal(box.scrollTop, 700, "jumped to the match");
  fire(at.findInput, "keydown", { key: "Escape" });
  assert.equal(document.body.classList.contains("finding"), false);
  assert.equal(at.prompt.focused, true, "the keyboard goes back to the prompt");
  assert.deepEqual(marks(), [true, false], "still marked as cut");
  click(bubble);
  assert.deepEqual(marks(), [true, true], "a click opens it");
  click(bubble);
  fire(box, "keydown", { key: "Enter" });
  assert.deepEqual(marks(), [true, true], "and so does Enter");
});

await check("pinned message: redraws during a search leave its mark alone", () => {
  const { say, scroll, pin, root, finder } = searchable();
  say("One long line that is cut", 120);
  scroll(1000);
  finder.open();
  pin.place();
  assert.equal(root.classList.contains("more"), true);
  finder.hide();
});

await check("pinned message: one first pinned during a search is measured when the search closes", () => {
  const { say, scroll, root, finder } = searchable();
  say("One long line that is cut", 120);
  finder.open();
  scroll(1000);
  assert.equal(root.classList.contains("more"), false, "nothing to measure yet");
  finder.hide();
  assert.equal(root.classList.contains("more"), true);
  click(root.querySelector(".pinned-message"));
  assert.equal(root.classList.contains("open"), true);
});

await check("pinned message: Enter in the conversation does not open it behind the search bar", () => {
  const { box, say, scroll, root, finder } = searchable();
  say("Line one\nLine two", 120);
  scroll(1000);
  finder.open();
  fire(box, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), false);
  finder.hide();
  fire(box, "keydown", { key: "Enter" });
  assert.equal(root.classList.contains("open"), true);
});

await check("pinned message: one left open when a search starts is not Escape's to close until the search ends", () => {
  const { say, scroll, pin, root, finder } = searchable();
  say("Line one\nLine two", 120);
  scroll(1000);
  click(root.querySelector(".pinned-message"));
  finder.open();
  assert.equal(pin.collapse(), false, "not drawn: Escape is the search bar's, or stops coop");
  assert.equal(root.classList.contains("open"), true);
  finder.hide();
  assert.equal(pin.collapse(), true);
  assert.equal(root.classList.contains("open"), false);
});

await check("Page Up and Page Down go the right way under an open pinned message taller than the conversation", () => {
  const line = app.match(/box\.scrollBy\(\{ top: \(event\.key === "PageUp".*\);/)[0];
  const by = (key, clientHeight, height) => { let top; new Function("box", "app", "event", line)({ clientHeight, scrollBy: (options) => { top = options.top; } }, { pin: { height } }, { key }); return top; };
  assert.equal(by("PageDown", 500, 100), 340);
  assert.equal(by("PageUp", 500, 0), -425);
  assert.equal(by("PageDown", 150, 260), 40);
  assert.equal(by("PageUp", 150, 260), -40);
});

await check("pinned message: Tab during a search does not scroll for a message that is not drawn", async () => {
  const { box, say, scroll, root, finder } = searchable();
  globalThis.requestAnimationFrame = (callback) => callback();
  say("Line one\nLine two", 120);
  scroll(1000);
  const band = root.querySelector(".pinned-band");
  band.getBoundingClientRect = () => (document.body.classList.contains("finding") ? { top: 0, bottom: 0 } : { top: 100, bottom: 147 });
  const control = document.createElement("button");
  control.matches = () => true;
  control.getBoundingClientRect = () => ({ top: -5, bottom: 130 });
  box.append(control);
  finder.open();
  fire(control, "focusin");
  assert.deepEqual(box.scrolled, []);
  finder.hide();
  fire(control, "focusin");
  assert.deepEqual(box.scrolled, [-158], "drawn again: the control is brought out below it");
});

await check("pinned message: leaving Tokyo takes it out of the page", () => {
  const { main, pin, say, scroll } = conversation();
  say("Hello", 120);
  scroll(1000);
  pin.show(false);
  assert.equal(main.querySelector(".pinned"), null);
  scroll(1200);
  assert.equal(main.querySelector(".pinned"), null);
  assert.equal(pin.height, 0);
});

// --- The window's wiring ------------------------------------------------------

await check("pinned message: the window places it after every redraw and gives it Escape before Stop", () => {
  const body = (name) => app.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];
  for (const name of ["flush", "renderTimeline"]) assert.match(body(name), /scrollTop = box\.scrollHeight;\n\s+app\.pin\.place\(\);/, name);
  assert.match(body("applyTheme"), /app\.pin\.show\(entering\);/);
  const keys = body("onGlobalKey");
  const collapse = keys.indexOf("app.pin.collapse()");
  assert.ok(collapse > 0 && collapse < keys.indexOf("interrupt();"), "Escape");
  assert.match(keys, /\(box\.clientHeight - app\.pin\.height\) \* 0\.85/, "a page leaves out what the pinned message covers");
});

await check("pinned message: switching to Tokyo places it where the reader was, not at the end", () => {
  const places = [];
  const node = () => ({ replaceChildren() {}, append() {}, removeAttribute() {} });
  const nodes = { timeline: { ...node(), scrollTop: 40, scrollHeight: 5000, clientHeight: 500 }, themePicker: node(), taskAnnouncement: node(), working: node(), moreActions: node() };
  const box = nodes.timeline;
  const scope = {
    app: { info: {}, pin: { show() {}, place() { places.push(box.scrollTop); } } },
    $: (id) => nodes[id] || null,
    document: { querySelector: () => null },
    isTokyo: (theme) => theme.startsWith("tokyo"),
    nearBottom: () => false,
    prompt: node,
    el: node,
    defaultPlaceholder: "",
    // As in the window: a redraw goes to the end and places it there.
    renderTimeline() { box.scrollTop = box.scrollHeight; scope.app.pin.place(); },
  };
  for (const name of ["applyWindowTheme", "renderProjectLabel", "renderModelControls", "renderAttachments", "renderWidgets", "renderBusy", "renderStatus", "autosize"]) scope[name] = () => {};
  const applyTheme = new Function(...Object.keys(scope), `${app.match(/function applyTheme\([\s\S]*?\n\}/)[0]}\nreturn applyTheme;`)(...Object.values(scope));
  applyTheme({ theme: "tokyo-dark", systemDark: true });
  assert.equal(box.scrollTop, 40, "the reader's place");
  assert.equal(places.at(-1), 40, "placed for it, without waiting for a scroll event");
});

// --- Messages at the right ----------------------------------------------------

/** A Tokyo theme's colours by token name, and WCAG contrast between two. */
function tokens(theme) {
  const themes = read("styles", "themes.css");
  const at = themes.indexOf(`[data-theme="${theme}"]`);
  const body = themes.slice(at, themes.indexOf("}", at));
  return (name) => { const found = body.match(new RegExp(`--${name}: (#[0-9a-f]{6});`)); assert.ok(found, `${theme} defines --${name}`); return found[1]; };
}
function contrast(a, b) {
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** The declarations of every rule for exactly this selector. */
const rule = (selector) => css.split("\n").filter((line) => line.startsWith(`${selector} {`)).join("\n");

await check("your messages: text at the right in Tokyo with no box, at most 80% wide, left-aligned", () => {
  const T = '[data-theme^="tokyo"]';
  assert.match(rule(`${T} .msg.user`), /align-items: flex-end;/);
  const bubble = rule(`${T} .msg.user .bubble`);
  assert.match(bubble, /max-width: 80%;/);
  assert.match(bubble, /(^|[ ;{])color: var\(--your-text\);/, "its own colour, as no box tells it apart");
  assert.doesNotMatch(bubble, /border|background|padding|box-shadow/, "no box");
  assert.match(css, /\[data-theme\^="tokyo"\] :is\(\.msg\.user \.bubble, [^)]*\) \{\n  padding: 0; background: none; border: 0; border-radius: 0;\n\}/, "and the shared bubble's is taken off");
  assert.match(rule(`${T} :is(.msg-file, .msg.user .msg-meta)`), /border: 1px solid var\(--border-strong\);/, "files and images keep a frame of their own");
  assert.match(css, /\.pinned-message \{[^}]*border: 1px solid var\(--border-strong\);[^}]*color: var\(--your-text\);/, "the pinned copy: the same colour, in its thin outline");
  assert.doesNotMatch(bubble, /text-align: (right|end)/);
  assert.match(rule(`${T} .msg-files`), /max-width: 80%; justify-content: end;/);
  assert.match(rule(`${T} .msg.user .bubble:empty`), /display: none;/, "only files: no empty box");
  assert.doesNotMatch(css, /\.msg\.user::before/, "the prompt mark at the left is gone");
  assert.match(rule(`${T} .queue`), /align-items: flex-end;/);
  assert.match(rule(`${T} .queued`), /max-width: 80%;/);
});

await check("your messages: every new rule is Tokyo's, with no colour of its own", () => {
  const lines = css.split("\n").filter((line) => /\.pinned/.test(line));
  assert.ok(lines.length > 5);
  for (const line of lines) {
    for (const one of line.split("{")[0].split(/,(?![^(]*\))/).filter((part) => /\.pinned/.test(part))) assert.match(one, /\[data-theme\^="tokyo"\]/, line);
    assert.doesNotMatch(line, /#[0-9a-f]{3,8}\b|rgba?\(/, line);
  }
});

await check("your messages: their colour reads on the conversation, and is not the answers' colour", () => {
  for (const theme of ["tokyo-dark", "tokyo-light"]) {
    const token = tokens(theme);
    assert.ok(contrast(token("your-text"), token("bg")) >= 4.5, theme);
    assert.notEqual(token("your-text"), token("text"));
  }
});

// --- The tab strip ------------------------------------------------------------

await check("tabs: the one in front has the accent bar and no bottom border, the others a thin border all round", () => {
  const T = '[data-theme^="tokyo"]';
  const block = (selector) => { const at = css.indexOf(`\n${selector} {`); assert.ok(at >= 0, selector); return css.slice(at, css.indexOf("}", at)); };
  const front = block(`${T} .tab-strip .tab.active`);
  assert.match(front, /border-top: 2px solid var\(--accent\); border-bottom: 0;/);
  assert.match(front, /background: linear-gradient\(var\(--strip-active\), var\(--bg\)\);/, "down to the header's own surface");
  const rest = block(`${T} .tab-strip :is(.tab, .tab-new)`);
  assert.match(rest, /border: 1px solid var\(--border-strong\);/);
  assert.match(rest, /background: var\(--strip-tab\);/);
  assert.match(css, /\n\[data-theme\^="tokyo"\] :is\(\.tab:not\(\.active\), \.tab-new:enabled\):is\(:hover, :focus-within\) \{/, "pointer or keyboard on the tab in front leaves its highlight");
});

await check("tabs: text, marks, borders and the highlight read on every surface of the strip", () => {
  for (const theme of ["tokyo-dark", "tokyo-light"]) {
    const token = tokens(theme);
    const reads = (ink, surface, need) => { const ratio = contrast(token(ink), token(surface)); assert.ok(ratio >= need, `${theme}: --${ink} on --${surface} ${ratio.toFixed(2)}, needs ${need}`); };
    reads("text-muted", "strip-tab", 4.5);
    for (const surface of ["strip-active", "bg", "surface-2"]) reads("text-strong", surface, 4.5);
    for (const surface of ["strip-tab", "strip-active", "surface-2", "bg"]) for (const ink of ["warning", "brand-olive", "danger", "accent-strong"]) reads(ink, surface, 3);
    for (const surface of ["strip", "strip-active"]) reads("accent", surface, 3);
    for (const surface of ["strip", "strip-tab"]) reads("border-strong", surface, 3);
  }
});

await check("tabs: with no room for another, the new-tab button keeps its shape in the strip and only its sign fades", () => {
  const T = '[data-theme^="tokyo"]';
  assert.match(rule(`${T} .tab-strip .tab-new:disabled`), /\{ color: var\(--text-faint\); background: var\(--strip-tab\); border: 1px solid var\(--border-strong\); \}$/);
});

await check("tabs: the strip's page keeps the tab in front in view when it is drawn, resized or enters Tokyo", () => {
  const strip = read("tabs.mjs");
  assert.match(strip, /\$\("newTab"\)\.disabled = !canAdd;\n  showActive\(\);/);
  assert.match(strip, /coop\.onTheme\(\(data\) => \{ applyTheme\(data\); showActive\(\); \}\);/);
  assert.match(strip, /addEventListener\("resize", showActive\);/);
});

await check("completions: the list over the prompt covers the pinned message in a low window", () => {
  const T = '[data-theme^="tokyo"]';
  const level = (selector) => Number((rule(selector).match(/z-index: (\d+);/) || [])[1]);
  // The composer keeps its layers to itself, so its own level counts, not the list's.
  assert.ok(level(`${T} .pinned`) > 0);
  const composer = css.match(/\n\[data-theme\^="tokyo"\] \.composer \{([\s\S]*?)\}/)[1];
  assert.ok(Number((composer.match(/z-index: (\d+);/) || [])[1]) > level(`${T} .pinned`), "above the pinned message");
});

if (failed) { console.error(`✗ ${failed} Tokyo message test(s) failed`); process.exit(1); }
console.log("✓ Tokyo messages at the right and the pinned one");
