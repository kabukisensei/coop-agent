// Shared by Electron, the window pages and the phone companion.
import { icon } from "./icons.mjs";

export const THEME_LABELS = Object.freeze({
  auto: "Match Windows",
  "modern-dark": "Modern dark",
  "modern-light": "Modern light",
  "retro-dark": "Retro dark",
  "retro-light": "Retro light",
  "tokyo-dark": "Tokyo Night",
  "tokyo-light": "Tokyo Day",
});

export function isTokyo(theme) {
  return theme === "tokyo-dark" || theme === "tokyo-light";
}

export function tokyoActive() {
  return isTokyo(document.documentElement.dataset.theme);
}

export function applyWindowTheme({ theme, systemDark }) {
  const resolved = theme === "auto" ? (systemDark ? "modern-dark" : "modern-light") : theme;
  document.documentElement.dataset.theme = resolved;
  // data-style controls the switch widget and Retro bevels. Tokyo keeps the flat switches.
  document.documentElement.dataset.style = resolved.startsWith("retro") ? "retro" : "modern";
}

// Keep the short label stable while the accessible name explains mid-turn delivery.
export function renderTokyoSend(button, busy) {
  button.replaceChildren("Send", icon("plane"));
  button.title = busy ? "Send now, while coop works (Enter)" : "Send (Enter)";
  button.setAttribute("aria-label", button.title);
}
