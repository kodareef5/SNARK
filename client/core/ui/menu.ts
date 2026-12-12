import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { MINIMAP_SIZE, type HudModel } from "../hud.ts";
import type { SiteLink } from "../travel.ts";
import { K_BUTTON, K_HOLD, K_PANEL, textWidth, type UiFrame } from "./nodes.ts";
import { glass } from "./skin.ts";
import { S_UNMUTE, S_ICE, S_MENU, S_MENU_BUTTON, S_MENU_MAIN, S_MENU_NOTE, S_MENU_FOCUS, S_HUD_HIT } from "./style.ts";

export const KEY_MENU = 5400;
export const KEY_MENU_OPEN = 5399;
/** A press opts in to sound. The touch menu and desktop HUD share this action. */
export const KEY_UNMUTE = 5398;
const UNMUTE_TEXT = "Unmute sound";
export const KEY_MENU_RESUME = 5401;
export const KEY_MENU_SETTINGS = 5402;
export const KEY_MENU_CONTROLS = 5403;
export const KEY_MENU_BACK = 5404;
export const KEY_MENU_LEAVE = 5405;
/** Shown while the server shows creative mode (RULE_CREATIVE). */
export const KEY_MENU_CREATIVE = 5406;
export const KEY_MENU_DISCONNECT = 5408;
export const KEY_MENU_DETAILS = 5410;
/** The links the server names (links.json), a button each beneath Controls: +n the nth. */
export const KEY_MENU_LINK = 5420;
/** The most links the menu has room for. */
const MAX_LINKS = 2;
export const KEY_CONTROLS_DEVICE = 5430;
/** The controls guide's tabs, +n the nth (controls-help.ts), and its pad glyphs' switch. */
export const KEY_CONTROL_GROUP = 5440;
export const KEY_CONTROL_GLYPHS = 5450;
/** The Creative page's password field (creative.ts). */
export const KEY_CREATIVE_PASSWORD = 7050;
/** The settings page's tabs, panel and rows (settings.ts). */
export const KEY_SETTINGS_TAB = 2270;
export const KEY_SETTINGS_PANEL = 2300;
export const KEY_SETTINGS_ROW = 6200;
/** The keys the settings page's parts are given: PART_KEYS for each tab, from here (screen.ts PartKeys). */
export const KEY_SETTINGS_PARTS = 970000;
/** The most tabs the settings page has, its own and its parts'. */
export const MOST_SETTING_TABS = 16;

export function menuButton(f: UiFrame, key: number, x: number, y: number, width: number, text: string, primary = false, height = 44): void {
  if (primary) f.add(70000 + key, K_PANEL, x - 12, y + 2, width + 12, height - 4, S_MENU_FOCUS);
  const n = f.add(key, K_BUTTON, x, y, width, height, primary ? S_MENU_MAIN : S_MENU_BUTTON);
  n.text = text; n.label = text; n.interactive = true;
  if (primary) f.add(80000 + key, K_PANEL, x - 12, y + 8, 2, height - 16, S_ICE);
}

/** Find room for the desktop sound button without covering another control. */
export function unmuteButton(f: UiFrame, below = 0, hud: HudModel | null = null): void {
  const w = Math.ceil(textWidth(UNMUTE_TEXT, S_UNMUTE)) + 32, h = 44, left = f.left + 12, room = f.width - f.right - 12 - MINIMAP_SIZE - 10 - w;
  // Under the compass where it stands at the top.
  let y = Math.max(f.top + 12, below);
  let x = Math.max(left, Math.min(Math.round((f.width - w) / 2), room));
  const occupied = (): boolean => {
    for (let i = 0; i < f.count; i++) {
      const q = f.nodes[i]!;
      if (q.interactive && q.kind !== K_HOLD && x < q.x + q.w && q.x < x + w && y < q.y + q.h && q.y < y + h) return true;
    }
    return false;
  };
  if (occupied()) {
    if (!hud) return;
    x = left;
    y = Math.max(y, f.top + 64);
    if (occupied()) return;
  }
  glass(f, KEY_UNMUTE, x, y, w, h);
  f.add(90000 + KEY_UNMUTE, K_PANEL, x + 14, y + h - 7, w - 28, 2, S_ICE);
  const n = f.add(KEY_UNMUTE, K_BUTTON, x, y, w, h, S_UNMUTE);
  n.text = UNMUTE_TEXT; n.label = "Sound is off: unmute"; n.interactive = true;
}

export function menuBackdrop(f: UiFrame, alpha = 1): void {
  f.add(KEY_MENU, K_PANEL, 0, 0, f.width, f.height, S_MENU).alpha = alpha;
}

export function buildMenu(f: UiFrame, hud: HudModel, connected: boolean, focus = KEY_MENU_RESUME, links: readonly SiteLink[] = [], creative = false, offerSound = false, touch = false, leaving = false): void {
  const start = f.count;
  const top = f.height * f.unit < 540 ? 16 : Math.min(190, f.height * f.unit * .20);
  const {x, y, w, u} = panelBox(f, 350, true, top);
  const header = 78 * u;
  const shown = links.slice(0, MAX_LINKS);
  const actions: [number, string][] = leaving
    ? [[KEY_MENU_BACK, "Stay in session"], [KEY_MENU_DISCONNECT, "Disconnect"]]
    : [[KEY_MENU_RESUME, connected ? "Resume" : "Reconnect"], [KEY_MENU_SETTINGS, "Settings"], [KEY_MENU_CONTROLS, "Controls"]];
  if (!leaving) {
    if (offerSound) actions.push([KEY_UNMUTE, UNMUTE_TEXT]);
    if (creative) actions.push([KEY_MENU_CREATIVE, "Creative"]);
    shown.forEach((link, i) => actions.push([KEY_MENU_LINK + i, link.label]));
    if (connected) actions.push([KEY_MENU_LEAVE, "Leave"]);
  }
  const pitch = 48 * u, body = (actions.length * 48 + 57) * u;
  panelField(f, KEY_MENU, x, y, w, header, true);
  const emblem = f.picture(KEY_MENU_DETAILS + 4, x + 17*u, y + 21*u, 38*u, 38*u, S_MENU_NOTE, "ui:glass-emblem");
  const inset = (emblem ? 66 : 22) * u;
  panelWords(f, KEY_MENU_DETAILS + 2, x + inset, y + 9*u, w - inset - 12*u, connected ? "SURVIVOR SESSION" : "SESSION", "muted");
  panelWords(f, KEY_MENU_DETAILS + 1, x + inset, y + 32*u, w - inset - 12*u, leaving ? "Leave this world?" : "Game menu", "title");
  panelField(f, KEY_MENU_DETAILS + 5, x, y + header, w, body);
  actions.forEach(([key,label], row) => {
    const n = panelButton(f, key, x + 14*u, y + header + (8*u) + row*pitch, w - 28*u, 46*u, label, true, key === focus);
    n.panelClass += " panel-menu-row";
  });
  const bottom = y + header + body;
  const status = connected ? "Connected  ·  " + Math.round(hud.pingMs) + " ms" : "Disconnected";
  panelWords(f, KEY_MENU_DETAILS, x + 24*u, bottom - 34*u, w - 48*u, status, "muted");
  finishPanel(f, leaving ? "menu-leave" : "menu", leaving ? "Leave this world?" : "Game menu", start, bottom, touch);
}

/** Where the menu's link button `key` goes; null for any other key. */
export function menuLink(key: number, links: readonly SiteLink[]): string | null {
  const n = key - KEY_MENU_LINK;
  return n >= 0 && n < Math.min(links.length, MAX_LINKS) ? links[n]!.url : null;
}

export function smallButton(f: UiFrame, key: number, x: number, y: number, w: number, h: number, text: string, label = text, selected = false): void {
  const b = f.add(key, K_BUTTON, x, y, w, h, S_HUD_HIT);
  b.panelClass = selected ? "panel-action panel-selected" : "panel-action";
  b.text = text; b.label = label; b.interactive = true;
  if (selected) f.add(90000 + key, K_PANEL, x, y + h - 2, w, 1, S_ICE);
}
