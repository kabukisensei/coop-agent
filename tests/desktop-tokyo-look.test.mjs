// The Tokyo theme's tabs and your messages as a browser draws them: computed
// styles and places from the window's real pages, in headless Chrome.
// Extended lane: it starts a browser. The gate lane's half reads the rules:
// tests/desktop-tokyo-bar.test.mjs and tests/desktop-tokyo-messages.test.mjs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { stripRows } from "../desktop/lib/tabs.mjs";
import { attachmentNote } from "../desktop/renderer/attach-note.mjs";
import { findChrome, startChrome } from "./fixtures/chrome-window.mjs";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome or Edge on this machine (COOP_TEST_CHROME names one)";
if (skip && process.env.COOP_TEST_CHROME_REQUIRED === "1") throw new Error(skip);

let browser;
before(async () => { if (chrome) browser = await startChrome(chrome); });
after(async () => { if (browser) await browser.close(); });

const NONE = "rgba(0, 0, 0, 0)";
const TOKYO = ["tokyo-dark", "tokyo-light"];

/** The strip's own page with `count` tabs, the one at `active` in front; `more` adds to the row at its index. */
async function strip(theme, count, active, { more = [], canAdd = true } = {}) {
  const page = await browser.open({ theme });
  await page.run(() => { location.assign("/tabs.html"); });
  const until = Date.now() + 15000;
  for (;;) {
    // Fails while the page is on its way, and until its module listens.
    try { await page.run(() => { if (location.pathname !== "/tabs.html") throw new Error("not there yet"); window.__send("onTabs", { tabs: [], canAdd: true }); }); break; } catch (error) {
      if (Date.now() > until) throw error;
      await new Promise((done) => setTimeout(done, 20));
    }
  }
  const tabs = Array.from({ length: count }, (_, i) => ({ tabId: i + 1, label: `A session with a long name ${i + 1}` }));
  await page.run((theme, tabs, canAdd) => {
    window.__send("onTheme", { theme, systemDark: true });
    window.__send("onTabs", { tabs, canAdd });
  }, theme, stripRows(tabs, tabs[active]).map((row, i) => ({ ...row, ...more[i] })), canAdd);
  return page;
}

const tabStyles = (page) => page.run(() => {
  const probe = document.body.appendChild(document.createElement("i"));
  const token = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const colours = Object.fromEntries(["--accent", "--border-strong", "--bg", "--strip-active", "--strip-tab"].map((name) => [name, token(name)]));
  probe.remove();
  const tabs = [...document.querySelectorAll(".tab")].map((tab) => {
    const s = getComputedStyle(tab);
    const box = tab.getBoundingClientRect();
    return { top: [s.borderTopWidth, s.borderTopStyle, s.borderTopColor], bottom: s.borderBottomWidth, side: [s.borderLeftWidth, s.borderLeftColor], fill: s.backgroundImage, surface: s.backgroundColor, y: [box.top, box.bottom], close: getComputedStyle(tab.querySelector(".tab-close")).opacity };
  });
  return { colours, tabs };
});

for (const theme of TOKYO) {
  test(`${theme}: the tab in front has the highlight and no bottom border, the others neither`, { skip }, async () => {
    const page = await strip(theme, 4, 1);
    const check = ({ colours, tabs }, what) => {
      const [front] = tabs.splice(1, 1);
      assert.deepEqual(front.top, ["2px", "solid", colours["--accent"]], `${what}: the accent bar`);
      assert.equal(front.bottom, "0px", `${what}: open to its page`);
      assert.ok(front.fill.includes(colours["--strip-active"]) && front.fill.endsWith(`${colours["--bg"]})`), `${what}: lifted, and the header's surface at its foot (${front.fill})`);
      assert.equal(front.close, "1", `${what}: its close button shows`);
      for (const tab of tabs) {
        assert.deepEqual(tab.top, ["1px", "solid", colours["--border-strong"]], what);
        assert.deepEqual(tab.side, ["1px", colours["--border-strong"]], what);
        assert.equal(tab.bottom, "1px", what);
        assert.equal(tab.fill, "none", what);
        assert.equal(tab.surface, colours["--strip-tab"], what);
        assert.equal(tab.close, "0", what);
        assert.ok(tab.y[0] > front.y[0] && tab.y[1] === front.y[1], `${what}: set back from the one in front`);
      }
    };
    check(await tabStyles(page), "at rest");
    // A click leaves the keyboard on the tab: the highlight must not go with it.
    await page.run(() => document.querySelector(".tab.active").focus());
    check(await tabStyles(page), "with the keyboard on it");
    const dragged = await page.run(() => { const tab = document.querySelector(".tab.active"); tab.classList.add("dragging"); return [getComputedStyle(tab).color, getComputedStyle(tab).borderTopColor]; });
    assert.equal(dragged[0], dragged[1], "in the accent colour while it is dragged");
    await page.close();
  });

  test(`${theme}: a title starts at its tab's edge, or right after a working or asking mark`, { skip }, async () => {
    // Long enough for the widest tab; the mark is what an earlier build drew.
    const label = "A session with a name that is much too long to fit in its tab";
    const page = await strip(theme, 4, 0, { more: [{ working: true }, {}, { asking: true }, {}].map((state) => ({ label, mark: { colour: "blue", shape: "square" }, ...state })) });
    const tabs = await page.run(() => [...document.querySelectorAll(".tab")].map((tab) => {
      const box = tab.getBoundingClientRect();
      const title = tab.querySelector(".tab-label").getBoundingClientRect();
      const mark = tab.querySelector(".tab-mark");
      const m = mark?.getBoundingClientRect();
      return {
        parts: [...tab.children].map((part) => part.className), width: box.width, from: title.left - box.left, title: title.width,
        mark: mark && { from: m.left - box.left, gap: title.left - m.right, middle: Math.abs(m.top + m.height / 2 - (title.top + title.height / 2)) <= 1.5, text: mark.textContent, fill: getComputedStyle(mark).backgroundColor, ink: getComputedStyle(mark).color },
      };
    }));
    assert.deepEqual(tabs.map((tab) => tab.parts), [["tab-mark working", "tab-label", "tab-close"], ["tab-label", "tab-close"], ["tab-mark asking", "tab-label", "tab-close"], ["tab-label", "tab-close"]]);
    for (const tab of [tabs[1], tabs[3]]) assert.deepEqual([tab.width, tab.from, tab.title], [240, 13, 196]);
    for (const tab of [tabs[0], tabs[2]]) {
      assert.deepEqual([tab.width, tab.mark.from, tab.mark.gap, tab.mark.middle], [240, 13, 8, true]);
      assert.ok(tab.title >= 178, `${tab.title}px for the title beside its mark`);
    }
    const [working, asking] = [tabs[0].mark, tabs[2].mark];
    assert.deepEqual([working.text, asking.text, asking.fill], ["", "?", NONE], "a dot, and a question mark with no dot");
    const { colours } = await tabStyles(page);
    assert.equal(new Set([working.fill, asking.ink, colours["--accent"]]).size, 3, "each its own colour, and not the highlight's");
    await page.close();
  });

  test(`${theme}: the new-tab button keeps the strip's look when no more tabs fit`, { skip }, async () => {
    const page = await strip(theme, 12, 0, { canAdd: false });
    const look = await page.run(async () => {
      await Promise.all(document.getAnimations().map((fade) => fade.finished)); // to its disabled colours
      const button = document.getElementById("newTab");
      const s = getComputedStyle(button);
      const sides = ["Top", "Right", "Bottom", "Left"].map((side) => [s[`border${side}Width`], s[`border${side}Style`], s[`border${side}Color`]].join(" "));
      const probe = document.body.appendChild(document.createElement("i"));
      const token = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
      return { off: button.disabled, sides: [...new Set(sides)], border: `1px solid ${token("--border-strong")}`, fill: s.backgroundColor, surface: token("--strip-tab"), ink: s.color, faint: token("--text-faint"), size: [button.offsetWidth, button.offsetHeight], cursor: s.cursor };
    });
    assert.equal(look.off, true);
    assert.deepEqual(look.sides, [look.border], "a thin line all round, not the dashes of other disabled buttons");
    assert.equal(look.fill, look.surface);
    assert.deepEqual(look.size, [40, 32]);
    assert.deepEqual([look.ink, look.cursor], [look.faint, "not-allowed"], "still seen to be off");
    await page.close();
  });

  test(`${theme}: the whole height of the strip selects a tab, and its own marks keep their tooltips`, { skip }, async () => {
    const page = await strip(theme, 3, 0);
    const hits = await page.run(() => {
      const other = document.querySelectorAll(".tab")[1];
      const box = other.getBoundingClientRect();
      const x = box.left + box.width / 2;
      other.querySelector(".tab-label").before(Object.assign(document.createElement("span"), { className: "tab-mark asking", textContent: "?" }));
      const mark = other.querySelector(".tab-mark").getBoundingClientRect();
      const height = document.querySelector(".tab-strip").offsetHeight;
      return { height, scrolls: document.getElementById("tabList").scrollHeight > height, missed: Array.from({ length: height }, (_, y) => y).filter((y) => document.elementFromPoint(x, y)?.closest(".tab") !== other), mark: document.elementFromPoint(mark.left + mark.width / 2, mark.top + mark.height / 2).className };
    });
    assert.deepEqual(hits, { height: 40, scrolls: false, missed: [], mark: "tab-mark asking" });
    await page.close();
  });

  test(`${theme}: the line where a dragged tab would land shows whole, also at both ends`, { skip }, async () => {
    const page = await strip(theme, 3, 0);
    const lines = await page.run(() => {
      const list = document.getElementById("tabList").getBoundingClientRect();
      const tabs = [...document.querySelectorAll(".tab")];
      return [[0, "before"], [1, "before"], [2, "after"]].map(([i, side]) => {
        tabs[i].classList.add(`drop-${side}`);
        const s = getComputedStyle(tabs[i], `::${side}`);
        const box = tabs[i].getBoundingClientRect();
        const border = parseFloat(getComputedStyle(tabs[i]).borderLeftWidth);
        const left = side === "before" ? box.left + border + parseFloat(s.left) : box.right - border - parseFloat(s.right) - parseFloat(s.width);
        const shown = [s.width, left >= list.left - 0.01 && left + parseFloat(s.width) <= list.right + 0.01];
        tabs[i].classList.remove(`drop-${side}`); // last: the computed style is a live one
        return shown;
      });
    });
    assert.deepEqual(lines, [["4px", true], ["4px", true], ["4px", true]]);
    await page.close();
  });

  test(`${theme}: with more tabs than fit, the one in front is in view, also after the window gets narrower`, { skip }, async () => {
    const page = await strip(theme, 12, 11);
    const inView = () => page.run(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const list = document.getElementById("tabList");
      const [outer, tab] = [list, document.querySelector(".tab.active")].map((node) => node.getBoundingClientRect());
      done({ scrolls: list.scrollWidth > list.clientWidth, inView: tab.left >= outer.left - 1 && tab.right <= outer.right + 1 });
    }))));
    assert.deepEqual(await inView(), { scrolls: true, inView: true });
    await page.run(() => { document.querySelector(".strip-body").style.width = "500px"; window.dispatchEvent(new Event("resize")); });
    assert.deepEqual(await inView(), { scrolls: true, inView: true });
    // Leaving for another theme and coming back starts the strip at its left end.
    await page.run((theme) => { document.getElementById("tabList").scrollLeft = 0; window.__send("onTheme", { theme, systemDark: true }); }, theme);
    assert.deepEqual(await inView(), { scrolls: true, inView: true });
    await page.close();
  });
}

/** A conversation with a sent message of each kind, and what the browser made of them. */
async function messages(theme) {
  const page = await browser.open({ theme });
  return { page, drawn: await page.run(async (note) => {
    const say = (role, content) => { const message = { role, content: [{ type: "text", text: content }] }; for (const type of ["message_start", "message_end"]) window.__send("onEvent", { type, message }); };
    say("user", "Load the sales model");
    say("assistant", "The sales model is loaded.");
    say("user", "One line\nand another");
    say("user", "Why is this slow?\n\n```sql\nselect 1\n```\n\nIt was fine **before**.");
    say("user", "word ".repeat(200));
    say("user", "x".repeat(400));
    say("user", `Check this${note}`);
    await new Promise((done) => setTimeout(done, 200));
    const column = (document.getElementById("readingColumn") || document.querySelector(".msg.user")).getBoundingClientRect();
    const text = getComputedStyle(document.querySelector(".msg.assistant .md")).color;
    const bubbles = [...document.querySelectorAll(".msg.user .bubble")].map((node) => {
      const s = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return { borders: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth], background: s.backgroundColor, image: s.backgroundImage, shadow: s.boxShadow, padding: s.padding, align: s.textAlign, color: s.color, right: Math.abs(column.right - box.right) < 1, share: box.width / column.width, cut: node.scrollWidth > node.clientWidth };
    });
    const code = document.querySelector(".msg.user .code-block");
    const chip = getComputedStyle(document.querySelector(".msg.user .msg-file"));
    return { text, bubbles, code: getComputedStyle(code).backgroundColor, chip: [chip.borderTopWidth, chip.borderTopStyle] };
  }, attachmentNote([{ kind: "text", name: "notes.txt", ref: "/tmp/x/notes.txt" }])) };
}

for (const theme of [...TOKYO, "modern-dark", "modern-light", "retro-dark", "retro-light"]) {
  const plain = theme.startsWith("tokyo");
  test(`${theme}: your messages ${plain ? "are text at the right, with no box around them" : "keep their bubble"}`, { skip }, async () => {
    const { page, drawn } = await messages(theme);
    assert.equal(drawn.bubbles.length, 6);
    for (const bubble of drawn.bubbles) {
      assert.equal(bubble.align, "start", "text left-aligned inside");
      assert.equal(bubble.cut, false, "long lines wrap");
      assert.equal(bubble.right, true, "at the right edge");
      if (!plain) {
        assert.notEqual(bubble.background, NONE);
        assert.notEqual(bubble.padding, "0px");
        if (theme.startsWith("retro")) assert.ok(!bubble.borders.includes("0px"), "Retro's bevel");
        continue;
      }
      assert.deepEqual(bubble.borders, ["0px", "0px", "0px", "0px"]);
      assert.deepEqual([bubble.background, bubble.image, bubble.shadow, bubble.padding], [NONE, "none", "none", "0px"]);
      assert.ok(bubble.share <= 0.801, `${bubble.share} of the column`);
      assert.notEqual(bubble.color, drawn.text, "a colour of its own, as no box tells it apart");
    }
    assert.notEqual(drawn.code, NONE, "a code block keeps its own frame");
    assert.deepEqual(drawn.chip, [theme.startsWith("retro") ? "2px" : "1px", drawn.chip[1]], "an attached file keeps its own frame");
    assert.notEqual(drawn.chip[1], "none");
    await page.close();
  });
}
