// The tab rail across the top of the bag's screens: one tab for each way in that they offer (Screen.dock), lowest rank
// first, as the field menu lists them. GameUi draws it over the screen it built, and gives it the keys and presses first.
// A tab's key, [ and ], a click or a tap switch; the close button shuts them all.

import type { GameUi } from "./game-ui.ts";
import { badge, bindings } from "./field-tray.ts";
import { K_BUTTON, K_INPUT, K_PANEL, K_SECRET, fitText, lineHeight, textWidth, type UiFrame } from "./nodes.ts";
import { RAIL_BAND } from "./rail-band.ts";
import type { DockEntry, Screen, ScreenCtx } from "./screen.ts";
import { screenRail } from "./screens-load.ts";
import { S_HUD_HIT, S_HUD_KEY, S_KEY_SMALL, S_LABEL, S_PANEL } from "./style.ts";

/** The rail's keys: its strip, its close button, then a key a tab, each with parts at +300 to +600. */
export const KEY_RAIL = 18100000;
export const KEY_RAIL_CLOSE = KEY_RAIL + 1;
export const KEY_RAIL_TAB = KEY_RAIL + 10;

export interface RailTab { readonly entry: DockEntry; readonly screen: Screen }

const lists = new WeakMap<readonly Screen[], RailTab[]>();

/** Whether `tabs` still pairs each way in of the bag's screens with the screen that offers it. */
function fresh(tabs: readonly RailTab[], screens: readonly Screen[]): boolean {
  let n = 0;
  for (const s of screens) {
    if (s.group !== "bag" || !s.dock) continue;
    for (const e of s.dock) {
      if (e.touchOnly) continue;
      n++;
      let found = false;
      for (const t of tabs) if (t.entry === e && t.screen === s) found = true;
      if (!found) return false;
    }
  }
  return n === tabs.length;
}

/** The tabs: the ways in that the bag's screens offer, but those for touch alone, lowest rank first. */
export function railTabs(screens: readonly Screen[]): readonly RailTab[] {
  const kept = lists.get(screens);
  if (kept && fresh(kept, screens)) return kept;
  const tabs: RailTab[] = [];
  for (const screen of screens) if (screen.group === "bag" && screen.dock) for (const entry of screen.dock) if (!entry.touchOnly) tabs.push({ entry, screen });
  tabs.sort((a, b) => a.entry.rank - b.entry.rank);
  lists.set(screens, tabs);
  return tabs;
}

/** The tab that shows what `s` shows, or -1: the one that names its tab, else one of its screen's that names none. */
export function litTab(tabs: readonly RailTab[], s: Screen): number {
  let lit = -1;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]!;
    if (t.screen !== s) continue;
    if (t.entry.tab === (s.tab ?? 0)) return i;
    if (t.entry.tab === undefined && lit < 0) lit = i;
  }
  return lit;
}

/** A key as the badges write it: its letter, or "\", after "⇧" with Shift. */
const named = (code: string, shift: boolean): string => (shift ? "⇧" : "") + (code === "Backslash" ? "\\" : code.startsWith("Key") ? code.slice(3) : code);

/** A field has the keyboard, so a key is typed. */
function typing(c: ScreenCtx): boolean {
  const kind = c.frame.find(c.focus)?.kind;
  if (kind === K_INPUT || kind === K_SECRET) return true;
  for (const s of c.screens) if (s.isOpen() && s.keyboard?.()) return true;
  return false;
}

/** Opens tab `t`, or with null shuts the screen. */
function go(ui: GameUi, t: RailTab | null, c: ScreenCtx): void {
  ui.openBag(t?.screen ?? null, t?.entry.tab ?? 0, c);
}

/** The height the rail will take at the top of `f`, so the HUD stands below it; 0 where it will not show. */
function band(ui: GameUi, f: UiFrame): number {
  if (ui.console.open || ui.chat.open) return 0;
  const tabs = railTabs(ui.screens);
  for (const s of ui.screens) if (s.isOpen() && s.group === "bag" && litTab(tabs, s) >= 0) return RAIL_BAND / f.unit;
  return 0;
}

/** Draws the rail over `over`, the screen just built, and is true; false where no tab shows what it shows. */
function build(f: UiFrame, over: Screen, c: ScreenCtx): boolean {
  const tabs = railTabs(c.screens), lit = litTab(tabs, over);
  if (lit < 0) return false;
  // CSS pixels to units: a finger's 44 pixels fit at every scale.
  const u = 1 / f.unit, band = RAIL_BAND * u, gap = 3 * u, h = band - 6 * u, top = f.top + 3 * u, icon = 30 * u;
  const left = f.left + 4 * u, right = f.width - f.right - 4 * u, room = right - left - h - gap * tabs.length;
  const keys = c.inputDevice === 0;
  let word = 0;
  if (c.inputDevice !== 2) for (const t of tabs) word = Math.max(word, textWidth(t.entry.label, S_LABEL) + (keys ? textWidth(bindings[t.entry.id] ?? "", S_HUD_KEY) + 5 + 6 * u : 0));
  // A tab is an icon and a word where they fit, and else an icon alone.
  const full = icon + word + 18 * u, words = word > 0 && full * tabs.length <= room;
  const w = words ? full : Math.min(60 * u, room / tabs.length);
  const strip = f.add(KEY_RAIL, K_PANEL, f.left, f.top, f.width - f.left - f.right, band, S_PANEL);
  strip.panelClass = "instrument-glass";
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]!, k = KEY_RAIL_TAB + i, x = left + i * (w + gap);
    const plate = f.add(k, K_BUTTON, x, top, w, h, S_HUD_HIT);
    plate.panelClass = i === lit ? "instrument-key instrument-chosen" : "instrument-key";
    plate.label = t.entry.label;
    plate.interactive = true;
    const key = keys ? bindings[t.entry.id] ?? "" : "";
    const inner = w - (key ? badge(f, k, x + w - 3 * u, top + 3 * u, key) + 3 * u : 0);
    // Its picture by its id: Tribe's field-menu art is Survivor's, which here would show twice.
    const picture = f.picture(k + 300, words ? x + 6 * u : x + (inner - icon) / 2, top + (h - icon) / 2, icon, icon, S_LABEL, "ui:glass-" + t.entry.id);
    if (words) f.text(k + 400, x + icon + 12 * u, top + (h - lineHeight(S_LABEL)) / 2, inner - icon - 12 * u, S_LABEL, t.entry.label);
    else if (!picture) f.text(k + 400, x + 2 * u, top + (h - lineHeight(S_KEY_SMALL)) / 2, inner - 4 * u, S_KEY_SMALL, fitText(t.entry.label, inner - 4 * u, S_KEY_SMALL));
  }
  const close = f.add(KEY_RAIL_CLOSE, K_BUTTON, right - h, top, h, h, S_HUD_HIT);
  close.panelClass = "instrument-key";
  close.label = "Close";
  close.interactive = true;
  if (!f.picture(KEY_RAIL_CLOSE + 300, right - h + (h - icon) / 2, top + (h - icon) / 2, icon, icon, S_LABEL, "ui:glyph-close")) close.text = "×";
  return true;
}

/** A key while the rail is up over `over`: a tab's own key, or [ and ] to step. True if the rail took it. */
function key(ui: GameUi, over: Screen, code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
  // The settings page holds every key, the key rows' Shift too.
  if (code === "ShiftLeft" || code === "ShiftRight") ui.shift = down;
  // A key since the screen shut, before the next build, is play's.
  if (!over.isOpen() || ui.console.open || ui.chat.open || typing(c) || over.keyFirst?.(code, c)) return false;
  const tabs = railTabs(c.screens), lit = litTab(tabs, over);
  const step = code === "BracketRight" ? 1 : code === "BracketLeft" ? tabs.length - 1 : 0;
  const to = step ? (lit + step) % tabs.length : tabs.findIndex((t) => bindings[t.entry.id] === named(code, ui.shift));
  if (lit < 0 || to < 0) return false;
  // The lit tab's own key shuts the screen, as it would from play.
  if (down && !repeat) go(ui, step || to !== lit ? tabs[to]! : null, c);
  return true;
}

/** A press on the rail's nodes. True if the node was the rail's. */
function press(ui: GameUi, over: Screen, kind: number, key: number, button: number, c: ScreenCtx): boolean {
  if (key < KEY_RAIL || key >= KEY_RAIL + 1000) return false;
  if (kind !== 0 || button !== 0 || !over.isOpen()) return true;
  const tabs = railTabs(c.screens), at = key - KEY_RAIL_TAB;
  if (key === KEY_RAIL_CLOSE) go(ui, null, c);
  else if (at >= 0 && at < tabs.length && at !== litTab(tabs, over)) go(ui, tabs[at]!, c);
  return true;
}

export const RAIL = { band, build, key, press };

screenRail.code = RAIL;
