// Tokyo: the last message you sent, pinned over the top of the conversation
// while the message itself is scrolled out above. It is a copy for the eye:
// outside the conversation's box, so it takes no room there and search, the
// jumps between messages, the keyboard and screen readers keep to the real one.
import { el, icon } from "./ui.mjs";
import { splitAttachmentNote } from "./attach-note.mjs";

const MORE = "Your last message. Click it, or press Enter in the conversation, to see all of it";
// A conversation lower than this (a small window with the checklist open) needs all its lines.
const ROOM = 140;

/**
 * box: the scrolling conversation. latest(): { item, node } of the newest sent
 * message (timeline.mjs) and its drawn element, or nothing.
 */
export function createPinned({ box, latest }) {
  const text = el("div", { class: "pinned-text", tabindex: "-1" }); // -1: Chrome lets Tab reach a box that scrolls
  const files = el("span", { class: "pinned-files" });
  const message = el("div", { class: "pinned-message" }, text, files, icon("chevron"));
  const band = el("div", { class: "pinned-band" }, el("div", { class: "pinned-column" }, message));
  const root = el("div", { class: "pinned", "aria-hidden": "true" }, band);
  root.hidden = true;
  let item = null;

  const isOpen = () => root.classList.contains("open");
  /** Drawn now. While the search bar is open it is not (app.css), and all its sizes read 0. */
  const drawn = () => !root.hidden && band.offsetHeight > 0;

  function fill(next) {
    item = next;
    const sent = splitAttachmentNote(item.text || "");
    const names = sent.files.map((file) => file.name);
    if (item.images) names.push(item.images === 1 ? "1 image" : `${item.images} images`);
    text.textContent = sent.text.trim();
    files.textContent = names.join(", ");
    text.hidden = !text.textContent;
    files.hidden = !names.length;
    text.scrollTop = 0;
    root.classList.remove("open");
  }

  /** Show, update or hide it for where the conversation is now. */
  function place() {
    const last = root.parentNode && box.clientHeight >= ROOM ? latest() : null;
    const above = last && last.node && box.contains(last.node) && last.node.getBoundingClientRect().bottom <= box.getBoundingClientRect().top;
    if (above && last.item !== item) fill(last.item);
    if (!above || (text.hidden && files.hidden)) {
      root.hidden = true;
      root.classList.remove("open");
      return;
    }
    root.hidden = false;
    if (isOpen() || !drawn()) return;
    const more = /\n/.test(text.textContent) || text.scrollWidth > text.clientWidth || files.scrollWidth > files.clientWidth;
    root.classList.toggle("more", more);
    if (more) message.setAttribute("title", MORE); else message.removeAttribute("title");
  }

  function toggle() {
    if (!drawn() || !(isOpen() || root.classList.contains("more"))) return;
    root.classList.toggle("open");
    text.scrollTop = 0;
  }

  /** Back to one line. False when there was nothing to close, so Escape keeps its other uses. */
  function collapse() {
    if (!isOpen() || !drawn()) return false;
    toggle();
    return true;
  }

  message.addEventListener("click", toggle);
  root.addEventListener("mousedown", (event) => event.preventDefault()); // the keyboard stays where it was
  root.addEventListener("wheel", (event) => {
    if (event.ctrlKey || (isOpen() && text.contains(event.target) && text.scrollHeight > text.clientHeight)) return;
    box.scrollBy({ top: event.deltaY });
  }, { passive: true });
  box.addEventListener("scroll", place, { passive: true });
  new ResizeObserver(place).observe(box);
  box.addEventListener("keydown", (event) => { if (event.key === "Enter" && event.target === box) toggle(); });
  // Tab can land on a control the pinned message covers: bring it out below.
  box.addEventListener("focusin", (event) => requestAnimationFrame(() => {
    if (!drawn() || event.target === box || !event.target.matches(":focus-visible")) return;
    const over = band.getBoundingClientRect();
    const at = event.target.getBoundingClientRect();
    if (at.top < over.bottom && at.bottom > over.top) box.scrollBy({ top: at.top - over.bottom - 6 });
  }));

  return {
    place, collapse,
    /** Tokyo only: in the page, or out of it. */
    show(on) { if (on) box.before(root); else root.remove(); place(); },
    /** How much of the conversation it covers now. */
    get height() { return root.hidden ? 0 : band.offsetHeight; },
  };
}
