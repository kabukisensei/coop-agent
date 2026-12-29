// 16x16 line icons; colour comes from CSS (currentColor).
const ICONS = {
  plus: "M8 3v10M3 8h10",
  menu: "M2.5 4h11M2.5 8h11M2.5 12h11",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  terminal: "M2.5 3.5h11v9h-11zM4.5 6l2 2-2 2M8 10h3.5",
  folder: "M2 4.5h4l1.2 1.5H14v6.5H2z",
  stop: "M4.5 4.5h7v7h-7z",
  send: "M3 8h9M8.5 4.5 12 8l-3.5 3.5",
  plane: "M1.5 6.75 14 2 9.25 14 7 9 1.5 6.75ZM7 9l7-7",
  copy: "M5.5 5.5h7v8h-7zM3.5 10.5v-8h7",
  check: "M3 8.5 6.5 12 13 4.5",
  close: "M4 4l8 8M12 4l-8 8",
  chevron: "M6 4l4 4-4 4",
  swap: "M3 5.5h10M10.5 3 13 5.5 10.5 8M13 10.5H3M5.5 8 3 10.5 5.5 13",
  spark: "M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2",
  file: "M4 2h5l3 3v9H4zM9 2v3h3M6.5 8.5h3M6.5 11h3",
  image: "M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6a.5.5 0 1 1 0 .1",
  shield: "M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z",
  book: "M3 3h4.5A1.5 1.5 0 0 1 9 4.5V13a1.5 1.5 0 0 0-1.5-1.5H3zM13 3H10.5A1.5 1.5 0 0 0 9 4.5V13a1.5 1.5 0 0 1 1.5-1.5H13z",
  restart: "M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5",
  warn: "M8 2.5 14 13H2zM8 6.5v3M8 11.2h.01",
  up: "M4 10l4-4 4 4",
  down: "M4 6l4 4 4-4",
  back: "M10 4 6 8l4 4",
  diff: "M3.5 2.5h6l3 3v8h-9zM8 5v4M6 7h4M6 11h4",
  form: "M3 2.5h10v11H3zM5 5.5h6M5 8h6M5 10.5h3.5",
  graph: "M2.5 3h3v3h-3zM10.5 3h3v3h-3zM6.5 10h3v3h-3zM4 6l3.5 4M12 6l-3.5 4",
  plug: "M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3",
};

export function icon(name, label) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("aria-hidden", label ? "false" : "true");
  if (label) svg.setAttribute("aria-label", label);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name] || ICONS.more);
  svg.append(path);
  return svg;
}
