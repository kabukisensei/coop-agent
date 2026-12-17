// Small DOM helpers shared by the window: elements, icons, modals, toasts,
// pickers. Text always goes in through textContent.

import { icon } from "./styles/icons.mjs";
export { icon };

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== "string") node[key] = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Replace a node's children, skipping null, undefined and false (as el() does). */
export function fill(node, ...children) {
  node.replaceChildren(...children.flat().filter((child) => child !== undefined && child !== null && child !== false));
  return node;
}

// Extensions lead some lines with an emoji (the MCP adapter's plug, the memory
// extension's brain). The window draws its own line icon in its place, so the
// status bar and the toasts match the rest of the window.
const GLYPHS = { "\u{1F50C}": "plug", "\u{1F9E0}": "book" };

/** { icon, text }: the window's icon name for a known leading emoji ("" when none), and the text without it. */
export function splitGlyph(text) {
  const value = String(text === undefined || text === null ? "" : text);
  for (const [glyph, name] of Object.entries(GLYPHS)) {
    if (value.startsWith(glyph)) return { icon: name, text: value.slice(glyph.length).replace(/^\uFE0F?\s*/, "") };
  }
  return { icon: "", text: value };
}

// --- Modals -------------------------------------------------------------------

const layer = () => document.getElementById("modalLayer");
const stack = [];

/**
 * Open a modal window. Returns { close, root }. onCancel runs on Esc or the
 * close button; buttons: [{ label, kind, onClick }] (onClick returning false
 * keeps it open).
 */
export function openModal({ title, titleIcon = "", body, buttons = [], onCancel, wide = false, className = "" }) {
  const root = layer();
  const previous = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    box.remove();
    stack.splice(stack.indexOf(entry), 1);
    root.hidden = stack.length === 0;
    if (previous && typeof previous.focus === "function" && document.contains(previous)) previous.focus();
  };
  const cancel = () => { if (onCancel) onCancel(); close(); };
  const footer = buttons.length ? el("div", { class: "modal-buttons" }, buttons.map((button) => el("button", {
    type: "button",
    class: `btn ${button.kind || ""}`,
    text: button.label,
    onclick: () => { if (button.onClick && button.onClick() === false) return; close(); },
  }))) : null;
  const bodyBox = el("div", { class: "modal-body" }, body);
  const box = el("div", { class: `modal ${wide ? "wide" : ""} ${className}`, role: "dialog", "aria-modal": "true", "aria-label": title || "coop" },
    el("div", { class: "modal-title" },
      el("span", { class: "modal-title-text" }, titleIcon ? icon(titleIcon) : null, el("span", { text: title || "coop" })),
      el("button", { type: "button", class: "btn icon title-close", title: "Close (Esc)", onclick: cancel }, icon("close", "Close"))),
    bodyBox,
    footer);
  box.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
    if (event.key === "Tab") trapFocus(box, event);
  });
  const entry = { box, cancel };
  stack.push(entry);
  root.append(box);
  root.hidden = false;
  requestAnimationFrame(() => {
    const target = ["[autofocus]", "input, textarea, select", ".option", ".modal-buttons .btn.primary", ".modal-buttons .btn", ".btn"].map((selector) => box.querySelector(selector)).find(Boolean);
    if (target) target.focus();
    // A body taller than the window (the shortcuts list) scrolls with the
    // keyboard too: it takes the focus when nothing inside it can.
    if (bodyBox.scrollHeight > bodyBox.clientHeight + 1 && !bodyBox.querySelector("button, input, textarea, select, [tabindex='0']")) {
      bodyBox.tabIndex = 0;
      bodyBox.setAttribute("role", "group");
      bodyBox.setAttribute("aria-label", title || "coop");
    }
  });
  return { close, cancel, root: box };
}

export function modalOpen() {
  return stack.length > 0;
}

function trapFocus(box, event) {
  const items = [...box.querySelectorAll("button, input, textarea, select, [tabindex='0']")].filter((node) => !node.disabled && node.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

/**
 * A filterable list (model picker, sessions, palette, extension selects).
 * items: [{ label, detail, value, hint }]. Resolves with the value or undefined.
 */
export function pickFrom({ title, items, placeholder = "Type to filter", filter = true, message = "", detail = "", current, onOpen }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    const input = filter ? el("input", { class: "field", type: "text", placeholder, autofocus: true, "aria-label": placeholder }) : null;
    const list = el("ul", { class: "pick-list", role: "listbox", "aria-label": title || "Choices" });
    let shown = items;
    let active = Math.max(0, items.findIndex((item) => item.value === current));
    const render = () => {
      list.replaceChildren(...shown.map((item, index) => el("li", {
        class: `option ${index === active ? "active" : ""} ${item.value === current ? "current" : ""} ${item.className || ""}`,
        role: "option",
        tabindex: filter ? "-1" : "0",
        "aria-selected": index === active ? "true" : "false",
        onclick: () => { finish(item.value); modal.close(); },
        onmousemove: () => { if (active !== index) { active = index; render(); } },
      }, el("span", { class: "option-label", text: item.label }), item.hint ? el("span", { class: "option-hint", text: item.hint }) : null, item.detail ? el("span", { class: "option-detail", text: item.detail }) : null)));
      const node = list.children[active];
      if (node) node.scrollIntoView({ block: "nearest" });
    };
    const onKey = (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); active = Math.min(shown.length - 1, active + 1); render(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); active = Math.max(0, active - 1); render(); }
      else if (event.key === "PageDown") { event.preventDefault(); active = Math.min(shown.length - 1, active + 8); render(); }
      else if (event.key === "PageUp") { event.preventDefault(); active = Math.max(0, active - 8); render(); }
      else if (event.key === "Enter") { event.preventDefault(); if (shown[active]) { finish(shown[active].value); modal.close(); } }
    };
    if (input) {
      input.addEventListener("input", () => {
        const q = input.value.trim().toLowerCase();
        shown = q ? items.filter((item) => `${item.label} ${item.detail || ""} ${item.hint || ""}`.toLowerCase().includes(q)) : items;
        active = 0;
        render();
      });
      input.addEventListener("keydown", onKey);
    }
    list.addEventListener("keydown", onKey);
    const body = el("div", { class: "picker" }, message ? el("p", { class: "dialog-message", text: message }) : null,
      detail ? el("pre", { class: "dialog-code" }, el("code", { text: detail })) : null, input, list);
    const modal = openModal({ title, body, onCancel: () => finish(undefined), wide: true });
    if (onOpen) onOpen(modal);
    render();
    if (!filter) requestAnimationFrame(() => { const node = list.children[active]; if (node) node.focus(); });
  });
}

// --- Toasts -------------------------------------------------------------------

export function toast(message, level = "info", { timeout } = {}) {
  const host = document.getElementById("toasts");
  const lead = splitGlyph(message);
  const node = el("div", { class: `toast ${level}`, role: level === "error" ? "alert" : "status" },
    lead.icon ? icon(lead.icon) : null,
    el("span", { class: "toast-text", text: lead.text }),
    el("button", { type: "button", class: "btn icon", title: "Dismiss", onclick: () => node.remove() }, icon("close", "Dismiss")));
  host.append(node);
  while (host.children.length > 5) host.firstElementChild.remove();
  const ms = timeout !== undefined ? timeout : level === "error" ? 20000 : level === "warning" ? 12000 : 6000;
  if (ms > 0) setTimeout(() => node.remove(), ms);
  return node;
}

export function relativeTime(ms) {
  const diff = Date.now() - ms;
  if (!Number.isFinite(diff)) return "";
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(ms).toLocaleDateString();
}
