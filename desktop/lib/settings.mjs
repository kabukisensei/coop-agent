// The window's own preferences (theme, size), kept in Electron's userData
// folder. Nothing here changes how Pi or coop behave.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { THEME_LABELS } from "../renderer/styles/themes.mjs";
import { DAX_EDITORS } from "./editors.mjs";
import { TAB_COLOURS } from "./tabs.mjs";

// "auto" follows Windows' light or dark setting with the modern pair.
export const THEMES = Object.freeze(Object.keys(THEME_LABELS));

const DEFAULTS = Object.freeze({ theme: "auto", width: 1280, height: 860, maximized: false, lastFolder: "", notify: true, menuBar: true, daxEditor: "tabular-editor" });

function size(value, fallback, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function normalize(value) {
  const raw = value && typeof value === "object" ? value : {};
  return {
    theme: THEMES.includes(raw.theme) ? raw.theme : DEFAULTS.theme,
    width: size(raw.width, DEFAULTS.width, 640, 10000),
    height: size(raw.height, DEFAULTS.height, 420, 10000),
    maximized: raw.maximized === true,
    // The last window's folder: where the client folder question's dialog starts.
    // (The folder coop opens is ~/.coop/client.json, lib/client-folder.mjs, F1;
    // the picker's old `projects` list and `openNextTime` are read no more.)
    lastFolder: typeof raw.lastFolder === "string" && !/[\0\r\n]/.test(raw.lastFolder) ? raw.lastFolder.slice(0, 1024) : DEFAULTS.lastFolder,
    // A Windows notification and a taskbar flash when coop finishes or asks
    // while the window is in the background; the menu bar's visibility.
    notify: raw.notify !== false,
    menuBar: raw.menuBar !== false,
    // What "Open in editor" uses for a semantic model's files (DAX).
    daxEditor: DAX_EDITORS.includes(raw.daxEditor) ? raw.daxEditor : DEFAULTS.daxEditor,
    // The phone companion's address when it is not this computer's Tailscale
    // name (MC2); "" reads it from Tailscale.
    // Phone access for the whole app (pair once): every tab on a client, kept
    // across restarts. Off until a phone is paired or it is turned on.
    phoneAccess: raw.phoneAccess === true,
    companionOrigin: typeof raw.companionOrigin === "string" && /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(raw.companionOrigin) ? raw.companionOrigin.toLowerCase() : "",
  };
}

/**
 * The window's size on this screen: the saved size, but never bigger than the
 * screen's work area (the screen less the taskbar), so a size saved on a
 * larger screen, or the default on a small VM display, still fits. `workArea`
 * is Electron's `{ width, height }`; the minimums still hold.
 */
export function fitToScreen({ width, height }, workArea) {
  const room = workArea && workArea.width > 0 && workArea.height > 0 ? workArea : null;
  if (!room) return { width, height };
  return { width: Math.max(640, Math.min(width, room.width)), height: Math.max(420, Math.min(height, room.height)) };
}

export function loadSettings(file) {
  try { return normalize(JSON.parse(readFileSync(file, "utf8"))); } catch { return normalize({}); }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2) + "\n");
  renameSync(temp, file);
}

export function saveSettings(file, settings) {
  const clean = normalize(settings);
  writeJson(file, clean);
  return clean;
}

/** The colour each session's tab was given (lib/tabs.mjs chooseMark), oldest first: a Map. */
export function loadTabColours(file) {
  try { return new Map(JSON.parse(readFileSync(file, "utf8")).filter(([id, colour]) => typeof id === "string" && TAB_COLOURS.includes(colour))); } catch { return new Map(); }
}

export function saveTabColours(file, colours) { writeJson(file, [...colours]); }
