// The game's menu as a row of SCREENS: the menu itself, and the pages it holds (settings, controls, creative). Escape
// brings it up, and while it is up it takes every key and press before anything else. O opens settings alone.

import { SETTING_ROWS } from "../settings.ts";
import type { CreativeScreen } from "./creative.ts";
import { buildMenu, KEY_CONTROLS_DEVICE, KEY_CONTROL_GLYPHS, KEY_CONTROL_GROUP, KEY_CREATIVE_PASSWORD, KEY_MENU, KEY_MENU_BACK, KEY_MENU_CONTROLS, KEY_MENU_CREATIVE, KEY_MENU_DISCONNECT, KEY_MENU_LEAVE, KEY_MENU_RESUME, KEY_MENU_SETTINGS, KEY_SETTINGS_PANEL, KEY_SETTINGS_PARTS, KEY_SETTINGS_ROW, KEY_SETTINGS_TAB, MOST_SETTING_TABS, menuLink } from "./menu.ts";
import { K_INPUT, K_SECRET, K_SLIDER, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { PART_KEYS } from "./screen.ts";
import { buildWaiting, menuPages, retried } from "./screens-load.ts";
import type { StoragePage } from "./storage.ts";
import type { SiteLink } from "../travel.ts";

/** Keys the creative password's field types with, which the menu does not take from it. */
const FIELD_KEEPS = ["Escape", "Tab", "Enter", "NumpadEnter", "ArrowUp", "ArrowDown", "ShiftLeft", "ShiftRight"];
/** The card shown while a page's code comes, within the Creative page's keys. */
const KEY_PAGE_WAITING = 7190;

export const KEY_TOUCH_HELP = 5407;

export class MenuScreen implements Screen {
  readonly name = "menu";
  readonly layer = "modal";
  readonly group = "bag";
  /** O opens the settings, with the menu under them. */
  readonly hotkey = "KeyO";
  readonly dock = [
    { id: "settings", label: "Settings", art: "settings", rank: 60, tab: 0, open: (c: ScreenCtx) => c.pressKey("KeyO") },
    { id: "menu", label: "Menu", art: "emblem", rank: 70, touchOnly: true, open: (c: ScreenCtx) => c.pressKey("Escape") },
  ];
  /** The bag's sounds call it by the page O opens. */
  readonly sound = "options";
  readonly bands = [
    { from: KEY_SETTINGS_TAB, count: KEY_SETTINGS_PANEL + 10 - KEY_SETTINGS_TAB },
    { from: KEY_SETTINGS_ROW, count: 4 * SETTING_ROWS.length },
    { from: KEY_MENU - 2, count: 5600 - KEY_MENU + 2 },
    { from: 5600, count: 400 },
    { from: 7000, count: 200 },
    // The storage page's (storage.ts), to 8101.
    { from: 8000, count: 200 },
    // The keys of the settings page's parts (menu.ts KEY_SETTINGS_PARTS).
    { from: KEY_SETTINGS_PARTS, count: MOST_SETTING_TABS * PART_KEYS },
    // The keyboard's and the pad's pictures on the controls page (keyboard.ts, controller.ts).
    { from: 3100000, count: 20000 },
    { from: 3200000, count: 1000 },
  ];
  /** The menu is up. `options` is the settings page, which O can open alone. */
  menu = false;
  leaving = false;
  options = false;
  help = false;
  private helpFromPlay = false;
  helpDevice = 0;
  helpGroup = 0;
  /** The Creative page, within the menu. */
  creative = false;
  private creativeMade: CreativeScreen | null = null;
  /** The admin's tools, opened from the menu while the server shows creative mode: null until their code has come. */
  get creativeScreen(): CreativeScreen | null {
    const code = menuPages.code;
    if (code && !this.creativeMade) this.creativeMade = new code.CreativeScreen(this.held);
    return this.creativeMade;
  }
  /** The settings page's code (settings.ts), while that page is up and its code has come. */
  private get page(): typeof menuPages.code {
    return this.options ? menuPages.code : null;
  }
  /** The last build drew a page's "Opening…" card. */
  private waited = false;
  /** The hour the sundial holds, which the sky shows: NaN for none. */
  readonly held = { hour: NaN };
  /** The Storage tab's page (ui/storage.ts), which the app fetches after the first frame. */
  storage: StoragePage | null = null;
  /** The links the menu shows, as the page's server names them (links.json), and what opens one beside the game. */
  links: readonly SiteLink[] = [];
  openLink: ((url: string) => void) | null = null;
  /** Asked from the menu, for the app: load the page again, or go back to the roster. */
  reconnectRequested = false;
  leftWorld = false;
  private shift = false;

  isOpen(): boolean {
    return this.menu || this.options;
  }

  /** Tab 0 is the settings page, which the tab rail shows; 1 the rest of the menu. */
  get tab(): number { return this.options ? 0 : 1; }

  /** While the menu is up it holds every key. */
  get holdsKeys(): boolean {
    return this.menu;
  }

  takesAll(): boolean {
    return this.menu;
  }

  hidesHud(): boolean {
    return this.menu;
  }

  /** Escape with nothing else to close, and the HUD's menu button, bring it up at its first page. */
  escape(c: ScreenCtx): void {
    menuPages.ask();
    this.menu = true;
    this.shift = false;
    this.help = this.options = this.creative = this.leaving = false;
    c.focusTo(KEY_MENU_RESUME);
  }

  /** O: the settings, with the menu under them. */
  show(c: ScreenCtx): void {
    menuPages.ask();
    this.options = true;
    this.menu = true;
    c.focusTo(KEY_MENU_BACK);
  }

  close(): void {
    this.menu = this.options = this.help = this.creative = this.helpFromPlay = this.leaving = false;
  }

  /** The Creative entry follows the server's rule, and so does the page if it was open. */
  absorb(c: ScreenCtx): void {
    if (this.creative && !c.session?.creative) {
      this.creative = false;
      c.focusTo(KEY_MENU_RESUME);
    }
    if (c.session) this.creativeScreen?.pump(c.session, this.menu && this.creative && !c.covered);
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const session = c.session;
    // A focused field, the password's or a part's, has the keys a field types with; the menu keeps those that move between its controls.
    const typing = this.creative && c.focus === KEY_CREATIVE_PASSWORD, kind = c.frame.find(c.focus)?.kind;
    if ((typing || kind === K_INPUT || kind === K_SECRET) && !FIELD_KEEPS.includes(code)) return false;
    if (down && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(code) && c.adjust(code === "ArrowLeft" || code === "Home" ? -1 : 1, code === "Home" || code === "End")) return true;
    // Shift is let through, so the key rows do not let go of it before a tab's key comes (screen-rail.ts).
    if (code === "ShiftLeft" || code === "ShiftRight") {
      this.shift = down;
      return false;
    }
    if (code === "Escape" && down && !repeat) {
      c.hear("back");
      if (this.helpFromPlay) { this.close(); return true; }
      if (this.leaving) {
        this.leaving = false;
        c.focusTo(KEY_MENU_LEAVE);
      } else if (this.options || this.help) {
        this.options = this.help = false;
        c.focusTo(KEY_MENU_RESUME);
      } else if (this.creative) {
        this.creative = false;
        c.focusTo(KEY_MENU_CREATIVE);
      } else this.menu = false;
    }
    if (typing && down && !repeat && (code === "Enter" || code === "NumpadEnter")) {
      if (session) this.creativeScreen?.submit(session);
      return true;
    }
    if (down && (code === "Tab" || code === "ArrowDown" || code === "ArrowUp")) c.moveFocus(code === "ArrowUp" || (code === "Tab" && this.shift) ? -1 : 1);
    // A key presses the middle of what has the focus, as the pad does, so a dial is not turned to where the key never was.
    const n = c.frame.find(c.focus);
    if (down && !repeat && (code === "Enter" || code === "Space" || code === "NumpadEnter")) c.press(c.focus, n ? n.x + n.w / 2 : 0, n ? n.y + n.h / 2 : 0);
    return true;
  }

  /** Left and right on the focused control. Undefined leaves it to a slider. */
  adjust(key: number, by: number, end: boolean, c: ScreenCtx): boolean | undefined {
    if (this.menu && this.creative) return !end && !!this.creativeScreen?.adjust(key, by, this.shift);
    const page = this.page, part = page ? page.settingsPart(key, c.settings) : null;
    if (part === "stale") return false;
    // Undefined from the part leaves the step to a slider, as the page's own rows do.
    if (part) return part.part.adjust ? part.part.adjust(part.local, by, end, c) : undefined;
    if (c.frame.find(key)?.kind === K_SLIDER) return undefined;
    return !end && !!page && page.settingsAdjust(key, by, c.settings, c.hear);
  }

  play(f: UiFrame, c: ScreenCtx): void {
    if (c.touchHelp) c.touchDock?.helpButton(f, KEY_TOUCH_HELP);
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const session = c.session, interactive = c.frame.find(key)?.interactive === true;
    if (key === KEY_TOUCH_HELP && c.touchHelp && interactive && kind === 0 && button === 0) {
      menuPages.ask();
      this.helpFromPlay = this.help = this.menu = true;
      this.helpDevice = 2;
      c.focusTo(KEY_MENU_BACK);
      return true;
    }
    // A part of the settings page has its own presses, and none once its tab has been left.
    const page = this.page, part = page ? page.settingsPart(key, c.settings) : null;
    if (part === "stale") return true;
    if (part) {
      if (kind === 2 && interactive) c.hover(key);
      if (kind === 0 && interactive) c.focusTo(key);
      part.part.pointer?.(kind, part.local, x, y, button, c);
      return true;
    }
    if ((this.creative || this.help || this.options) && menuPages.failed && retried(kind, key, button, KEY_PAGE_WAITING)) {
      menuPages.ask();
      return true;
    }
    if (!this.menu) return kind === 0 && !!page && page.settingsClick(key, c.settings, c.hear);
    if (kind === 2 && interactive) c.hover(key);
    if (this.creative && session && (kind !== 0 || button === 0)) {
      const page = this.creativeScreen, tab = page?.tab;
      const used = page?.pointer(kind, key, x, y, session);
      if (used === "resume") this.close();
      else if (used && kind === 0 && interactive) c.focusTo(page && tab !== page.tab ? page.first(session) : key);
      if (used) return true;
    }
    if (kind !== 0 || button !== 0) return true;
    if (interactive) c.focusTo(key);
    if (key === KEY_MENU_RESUME) {
      if (session?.state === "closed") this.reconnectRequested = true;
      else this.menu = false;
    } else if (key === KEY_MENU_CREATIVE && session?.creative) {
      menuPages.ask();
      this.creative = true;
      c.focusTo(this.creativeScreen?.first(session) ?? KEY_MENU_BACK);
    } else if (key === KEY_MENU_SETTINGS) {
      menuPages.ask();
      this.options = true;
      c.focusTo(KEY_MENU_BACK);
    } else if (key === KEY_MENU_CONTROLS) {
      menuPages.ask();
      this.help = true;
      this.helpDevice = c.inputDevice;
      c.focusTo(KEY_MENU_BACK);
    } else if (key === KEY_MENU_BACK) {
      c.hear("back");
      if (this.helpFromPlay) { this.close(); return true; }
      c.focusTo(this.leaving ? KEY_MENU_LEAVE : this.creative ? KEY_MENU_CREATIVE : KEY_MENU_RESUME);
      this.options = this.help = this.creative = this.leaving = false;
    } else if (key === KEY_MENU_LEAVE) {
      this.leaving = true;
      c.focusTo(KEY_MENU_BACK);
    } else if (this.leaving && key === KEY_MENU_DISCONNECT) {
      this.leaving = false;
      session?.close();
      this.leftWorld = true;
      c.focusTo(KEY_MENU_RESUME);
    } else if (!this.options && !this.help && !this.creative) {
      const url = menuLink(key, this.links);
      if (url !== null) this.openLink?.(url);
    } else if (this.help && key >= KEY_CONTROLS_DEVICE && key <= KEY_CONTROLS_DEVICE + 2) {
      if (this.helpDevice !== key - KEY_CONTROLS_DEVICE) c.hear("tab");
      this.helpDevice = key - KEY_CONTROLS_DEVICE;
    } else if (this.help && key >= KEY_CONTROL_GROUP && key < KEY_CONTROL_GLYPHS) {
      if (this.helpGroup !== key - KEY_CONTROL_GROUP) c.hear("tab");
      this.helpGroup = key - KEY_CONTROL_GROUP;
    } else if (this.help && key === KEY_CONTROL_GLYPHS) {
      c.settings.padGlyphs = 1 - c.settings.padGlyphs;
      c.settings.changed();
      c.hear("toggle");
    } else if (page && !page.settingsClick(key, c.settings, c.hear)) this.storage?.click(key, c.settings);
    return true;
  }

  text(key: number, value: string, c: ScreenCtx): boolean {
    const part = this.page?.settingsPart(key, c.settings) ?? null;
    if (part === "stale") return true;
    if (part) return part.part.text?.(part.local, value, c) ?? false;
    if (key !== KEY_CREATIVE_PASSWORD) return false;
    this.creativeScreen?.edit(value);
    return true;
  }

  value(key: number, value: number, c: ScreenCtx): boolean {
    const page = this.page;
    if (!page) return false;
    const part = page.settingsPart(key, c.settings);
    if (part === "stale") return false;
    if (part) return part.part.value?.(part.local, value, c) ?? false;
    return page.settingsValue(key, value, c.settings);
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const session = c.session, hud = c.hud, code = menuPages.code;
    if (!hud) return;
    // A page that takes its card's place takes the focus its opening asked for, which the card had no Back to give.
    if (code && this.waited && (this.options || this.help || this.creative)) c.focusTo(KEY_MENU_BACK);
    this.waited = false;
    const waiting = (id: string, label: string): void => {
      this.waited = true;
      buildWaiting(f, c, KEY_PAGE_WAITING, id, label, menuPages.failed);
    };
    if (this.options || !this.menu) {
      if (!code) waiting("settings", "the settings");
      else if (this.menu) code.buildSettings(f, c.settings, hud.micLevel, c.focus, this.storage, c);
      else code.buildSettings(f, c.settings, hud.micLevel, 0, null, c);
    } else if (this.help || (this.creative && session)) {
      const creative = this.creativeScreen;
      if (!code) waiting(this.help ? "controls" : "creative", this.help ? "the controls" : "Creative");
      else if (this.help) code.buildControls(f, this.helpDevice, c.focus, this.helpGroup, c.settings.padGlyphs, c.inputDevice === 2);
      else if (creative && session) {
        creative.build(f, session, hud, c.focus, c.inputDevice);
        // The password's field gives way to the tools once the server has given the role.
        if (!f.find(c.focus)?.interactive && !c.focusPending) c.focusTo(creative.first(session));
      }
    } else buildMenu(f, hud, session?.state === "active", c.focus, this.links, session?.creative ?? false, c.inputDevice === 2 && c.settings.muted, c.inputDevice === 2, this.leaving);
  }
}
