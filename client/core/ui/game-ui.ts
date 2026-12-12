import { TouchVitals } from "./touch-vitals.ts";
import { instrumentSkin } from "./panel-layout.ts";
// Screens write their nodes into `frame` every frame. The shell draws that list and sends events back here.

import type { HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { ConsoleState, KEY_CONSOLE_DONE, KEY_CONSOLE_INPUT } from "./console.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { LED } from "../led-load.ts";
import { DASH_CODE } from "../dash-load.ts";
import { CHAT_HEARD, ChatState, KEY_CHAT_INPUT, KEY_CHAT_OPEN, KEY_CHAT_SEND, KEY_CHAT_TAG, NOTICE_HEARD } from "./chat.ts";
import { CraftWatch, HoverGate, SLIDER_GAP_MS, TribeWatch } from "./ui-sounds.ts";
import { buildCombat } from "./combat.ts";
import { buildHud, chatBand, hotbarCell, hotbarLeft, hotbarTop } from "./hud.ts";
import type { TouchPlay } from "../touch.ts";
import { KEY_MENU_OPEN, KEY_MENU_RESUME, KEY_UNMUTE, unmuteButton } from "./menu.ts";
import { CANVAS_HEIGHT, K_SLIDER, UiFrame } from "./nodes.ts";
import { Settings } from "../settings.ts";
import { buildOverhead } from "./tame.ts";
import type { Screen, ScreenCtx, ScreenRow } from "./screen.ts";
import { SESSION_DEAD, TEXT_GLOBAL, TEXT_LOCAL } from "../../../shared/net/protocol.ts";
import { inCreator } from "./creator-base.ts";
import { screenRail } from "./screens-load.ts";

/** The keys that turn a focused control: left and right a step, Home and End to its ends. */
const ARROWS = ["ArrowLeft", "ArrowRight", "Home", "End"];

/** The channel each key opens the chat box on. */
const CHAT_KEYS: Record<string, number> = { Enter: TEXT_GLOBAL, NumpadEnter: TEXT_GLOBAL, Insert: TEXT_LOCAL, Slash: TEXT_GLOBAL };

export class GameUi {
  /** Hears an occasion of the interface by its cue (shared/sound/cues.ts): set by the app where there is sound. */
  hear: ((cue: string) => void) | null = null;
  /** Milliseconds, for the sounds that follow time: hovers and sliders. */
  clock: () => number = Date.now;
  /** While a press is handled, its one sound: a click, or what the press did where that is heard. Null outside a press. */
  private pressing: string | null = null;
  /** Something was heard since Escape went down or a panel was dismissed. */
  private keyHeard = false;
  /** An error was heard since the last build, so a notice that came with it is not heard too. */
  private erred = false;
  private readonly hovers = new HoverGate();
  private slidAt = -Infinity;
  private readonly crafts = new CraftWatch();
  private readonly tribeNews = new TribeWatch();
  private harvestSeen = 0;
  readonly frame = new UiFrame();
  readonly console = new ConsoleState();
  readonly chat = new ChatState();
  /** Presses a key through the app's key rows: the app sets it. */
  pressKey: (code: string) => void = () => {};
  holdKey: (code: string, down: boolean) => void = () => {};
  startBuilding: (item: number) => void = () => {};
  /** The view rests on something that can be attacked: the app sets it each frame. */
  aimed = false;
  /** Shift is held: the app's key rows set it. */
  shift = false;
  private readonly activeScreens: Screen[] = [];
  private readonly survivorVitals = new TouchVitals();
  /** The screens, made for this interface, in their registered order. */
  readonly screens: readonly Screen[] = this.activeScreens;
  /** The session is in the creator, which is then the whole interface. */
  creating = false;
  /** What the player last used: 0 the keyboard and mouse, 1 a pad, 2 a finger. The HUD's controls and words follow it. */
  inputDevice = 0;
  /** The canvas's height in units, which a short window lowers (nodes.ts canvasHeight). The app sets it each frame. */
  canvasHeight = CANVAS_HEIGHT;
  /** The touch layer's state, which the app owns; whether the body it drives flies; and the buttons the last frame showed, a bit each. */
  touchPlay: TouchPlay | null = null;
  /**
   * The touch layer's layout (ui/touch.ts), once the shell has fetched it: a page fetches it when a finger is first
   * used, and until it comes the HUD is drawn as for a mouse. Null on a page never touched, which never pays for it.
   */
  private touchLayer: typeof import("./touch.ts") | null = null;
  get layer(): typeof this.touchLayer { return this.touchLayer; }
  set layer(next: typeof this.touchLayer) {
    if (this.touchLayer === next) return;
    this.touchLayer = next;
    this.survivorVitals.plan = next?.vitalsPlan ?? null;
  }
  /** The debug bar (debug/debug.ts), which the app fetches once Settings.debug is first on; null until then. */
  debug: import("../debug/debug.ts").DebugBar | null = null;
  flyer = false;
  swimmer = false;
  /** A piece is being built, or a vehicle set down: the touch cluster is then the builder's. The app sets both. */
  building = false;
  placing = false;
  /** Whether there is voice to talk on, and whether a creature is looked at: the app sets both, for the touch layer. */
  canTalk = false;
  creatureAhead = false;
  touchShown = 0;
  get touch(): boolean { return this.inputDevice === 2; }
  inspect = false;
  skateList = false;
  private touchBoard = false;
  menuFocus = KEY_MENU_RESUME;
  private focusNext = 0;
  private menuShift = false;
  readonly settings = new Settings();
  /** What the screens read, set before each call to them. */
  private readonly ctx: ScreenCtx = {
    session: null, registry: null, palette: null, hud: null, settings: this.settings, focus: 0, inputDevice: 0, finger: 0, mods: 0,
    frame: this.frame, covered: false, focusPending: false,
    hear: (cue) => this.sound(cue),
    focusTo: (key) => this.focusTo(key),
    moveFocus: (by) => this.moveFocus(by),
    hover: (key) => (this.menuFocus = key),
    press: (key, x, y) => this.pointer(0, key, x, y, 0, this.ctx.session),
    adjust: (by, end) => this.adjustFocused(by, end),
    pressKey: (code) => this.pressKey(code),
    holdKey: (code, down) => this.holdKey(code, down),
    startBuilding: (item) => this.startBuilding(item),
    screens: this.screens,
    aimed: false,
    shift: false,
  };
  /** The session has no body and chooses where to rise, so the mouse is free. */
  private dead = false;
  /** The screen the last build drew the tab rail over (screen-rail.ts), which then has the rail's keys and presses first. */
  private rail: Screen | null = null;
  /** The app sets both once it has them. */
  registry: Registry | null = null;
  palette: Uint8Array | null = null;
  /** A console line this client answers itself, without the server: the answer, or null for a line to send. */
  local: ((line: string) => string | null) | null = null;

  private sessionRows?: readonly ScreenRow[];

  constructor(rows: readonly ScreenRow[], sessionRows?: readonly ScreenRow[]) {
    this.sessionRows = sessionRows;
    this.activeScreens.push(...rows.map((make) => make()), this.survivorVitals);
  }

  private join(session: ClientSession | null): void {
    if (!session || !this.sessionRows) return;
    for (const make of this.sessionRows) this.activeScreens.push(make());
    this.sessionRows = undefined;
  }

  replaceScreen(before: Screen, after: Screen): void {
    const index = this.activeScreens.indexOf(before);
    if (index >= 0) this.activeScreens[index] = after;
  }

  /** Whether the screen of SCREENS named `name` is up. */
  opened(name: string): boolean {
    return this.screen(name).isOpen();
  }

  /** The screen of SCREENS by its name. */
  screen<S extends Screen>(name: string): S {
    for (const s of this.screens) if (s.name === name) return s as S;
    throw new Error(`no screen is named ${name}`);
  }

  /** A text field has the keyboard, so keys must not also drive the body. */
  get captureKeyboard(): boolean {
    if (this.inspect || this.console.open || this.chat.open) return true;
    for (const s of this.screens) if (s.isOpen() && (s.holdsKeys || s.keyboard?.())) return true;
    return false;
  }

  /** A text field is wanted: the shell of a touch device raises its keyboard within the press that asked. */
  get typing(): boolean {
    if (this.console.open || this.chat.open) return true;
    for (const s of this.screens) if (s.typing && s.isOpen() && s.typing()) return true;
    return false;
  }

  /** True when the mouse should steer the camera, with the shell holding pointer lock. */
  get wantsPointerLock(): boolean {
    return this.canPlay(true);
  }

  /** The shell asks for the mouse's raw movement with the lock: the player's choice, where the browser has not refused it. */
  get wantsRawMouse(): boolean {
    return this.settings.rawMouse && !this.settings.rawMouseRefused;
  }

  /** The body is played: no screen is open but those that keep the field (Screen.keepsField), and nothing types. */
  get playingField(): boolean {
    return this.canPlay(false);
  }

  private canPlay(lock: boolean, inspecting = false): boolean {
    if (this.inspect && !inspecting || this.console.open || this.chat.open || this.dead || this.creating || this.debug?.holdsPointer) return false;
    for (const s of this.screens) if (!s.keepsPointer && (lock || !s.keepsField) && s.isOpen()) return false;
    return true;
  }

  /** A screen that keeps the field is open. */
  private openedField(): boolean {
    for (const s of this.screens) if (s.keepsField && s.isOpen()) return true;
    return false;
  }

  /** An open screen takes the right thumb's place by touch. */
  private thumbsCovered(): boolean {
    for (const s of this.screens) if (s.coversThumbs && s.isOpen()) return true;
    return false;
  }

  /** Whether a screen of `group` is open. */
  private openIn(group: string): boolean {
    for (const s of this.screens) if (s.group === group && s.isOpen()) return true;
    return false;
  }

  /** The name the sounds call the open screen of `group` by, or "". */
  private openNameIn(group: string): string {
    for (const s of this.screens) if (s.group === group && s.isOpen()) return s.sound ?? s.name;
    return "";
  }

  /** The screen of `group` that `code` opens, or null. Undefined asks among the screens of no group. */
  private hotkeyed(group: string | undefined, code: string): Screen | null {
    for (const s of this.screens) if (s.group === group && s.hotkey === code) return s;
    return null;
  }

  /** A slider's new value, for the open screens of the list. */
  private slid(key: number, value: number): boolean {
    for (const s of this.screens) if (s.isOpen() && s.value?.(key, value, this.ctx)) return true;
    return false;
  }

  /** The server's answer to command `seq`, told to each screen of the list. */
  results(seq: number, code: number): void {
    for (const s of this.screens) s.result?.(seq, code, this.ctx);
  }

  /** Shuts every open modal screen of the list but `keep`, as one of the bag opens over them. */
  private closeModals(c: ScreenCtx = this.ctx, keep: Screen | null = null): void {
    for (const s of this.screens) if (s !== keep && s.layer === "modal" && s.isOpen()) s.close(c);
  }

  /** Hears `cue`, or within a press makes it the press's one sound. */
  private sound(cue: string): void {
    this.keyHeard = true;
    if (cue === "error") this.erred = true;
    if (this.pressing !== null) this.pressing = cue;
    else this.hear?.(cue);
  }

  /** A press of an interactive node is heard as a click, unless what it does is heard. */
  private clicked(): void {
    if (this.pressing === "") this.pressing = "click";
  }

  /** One of the bag's pages the rail lists is up, not as the corner chart that keeps the field. */
  private bagPaged(): boolean {
    for (const s of this.screens) if (s.group === "bag" && s.hotkey && s.isOpen() && !s.keepsField) return true;
    return false;
  }

  /** Opens `s` of the bag at `tab` and shuts every other screen, or with null shuts them all. */
  openBag(s: Screen | null, tab: number, c: ScreenCtx): void {
    const shut = this.openNameIn("bag");
    // From one of the bag's pages to another is a change of tab.
    this.sound(!s ? `screen/${shut || "inventory"}/close` : s.hotkey && this.bagPaged() ? "tab" : `screen/${s.sound ?? s.name}/open`);
    this.inspect = false;
    this.closeModals(c);
    s?.show?.(c);
    s?.selectTab?.(tab);
  }

  /** A chat line that a screen answers to (Screen.word) opens that screen: what chat says, or null. */
  opensBy(line: string, session: ClientSession | null): string | null {
    const s = this.screens.find((x) => x.word !== undefined && x.word === line.toLowerCase());
    if (!s || !session) return null;
    this.openBag(s, 0, this.at(session));
    return s.isOpen() ? "" : null;
  }

  /** The ctx with what this call knows. */
  private at(session: ClientSession | null, hud?: HudModel): ScreenCtx {
    const c = this.ctx;
    c.session = session;
    c.registry = this.registry;
    c.palette = this.palette;
    if (hud) c.hud = hud;
    c.focus = this.menuFocus;
    c.inputDevice = this.inputDevice;
    c.touchDock = this.layer?.touchDock;
    c.covered = this.console.open || this.chat.open;
    c.focusPending = this.focusNext !== 0;
    c.aimed = this.aimed;
    c.shift = this.shift;
    return c;
  }

  /** The open screen of the list that takes every key and press first, if any. */
  private takingAll(): Screen | null {
    for (const s of this.screens) if (s.takesAll && s.isOpen() && s.takesAll()) return s;
    return null;
  }

  /** An open screen wants the HUD under it bare. */
  private bareUnder(): boolean {
    for (const s of this.screens) if (s.bareHud && s.isOpen()) return true;
    return false;
  }

  /** In the creator, or under a screen that hides it, the HUD is not drawn. */
  private hudHidden(): boolean {
    if (this.creating) return true;
    for (const s of this.screens) if (s.hidesHud && s.isOpen() && s.hidesHud()) return true;
    return false;
  }

  /** Escape where no screen takes it: the debug bar's open drawer takes the pointer back first, else the menu opens. */
  escaped(): void {
    if (this.debug?.escaped()) return;
    this.inspect = this.skateList = false;
    this.menuShift = false;
    for (const s of this.screens) if (s.escape) return s.escape(this.at(this.ctx.session));
  }

  toggleDiagnostics(): void {
    this.settings.diagnostics = !this.settings.diagnostics;
    this.settings.changed();
  }

  /** The drawer is to open as soon as the debug bar comes: Shift+F3 turned the bar on. */
  debugAsked = false;

  /** Shift+F3 opens or closes the debug bar's drawer, turning the bar on first; F8 saves what the bar holds. */
  debugKey(code: string): void {
    if (code === "F8") return void this.debug?.save("");
    if (this.settings.debug && this.debug) return this.debug.toggle();
    this.debugAsked = true;
    if (!this.settings.debug) {
      this.settings.debug = true;
      this.settings.changed();
    }
  }

  /** Only the page that owned the completed tap may step back. */
  dismissPanel(id: string): void {
    if (this.frame.diagnosticPage?.id === id && this.debug?.holdsPointer) {
      this.debug.close();
      return;
    }
    const page = this.frame.panelPage;
    if (!page || page.id !== id) return;
    if (id === "console") { this.console.open = false; return; }
    if (id === "chat") { this.chat.close(); return; }
    const owner = this.frame.nodes[page.start]?.owner ?? -1;
    const screen = this.screens[owner];
    if (!screen?.isOpen()) return;
    const context = this.at(this.ctx.session);
    this.keyHeard = false;
    if (screen.dismiss) screen.dismiss(context);
    else if (!screen.key?.("Escape", true, false, context)) screen.close(context);
    // A page of the bag shut by a tap beside it is heard shutting, as by its key; any other step back as going back.
    if (!this.keyHeard) this.sound(screen.group === "bag" && !screen.isOpen() ? `screen/${screen.sound ?? screen.name}/close` : "back");
  }

  /** A press on the world itself, where no node took it: the debug bar's drawer gives the pointer back to the game. */
  clickWorld(u?: number, v?: number): void {
    this.fieldPress(0, u, v);
    this.debug?.clickWorld();
  }

  /** Open screens get first refusal before a world press at (u, v) in shares of the view. */
  fieldPress(finger: number, u = -1, v = -1): boolean {
    let took = false;
    const session = this.ctx.session;
    for (const s of this.screens) if (s.isOpen() && s.pressWorld?.(this.at(session), finger)) took = true;
    if (took || !session?.ee || u < 0 || !this.canPlay(true, true)) return took;
    if (!LED.pick?.(session, u, v, finger ? this.frame.height * this.frame.unit : 0)) return false;
    this.inspect = false;
    this.screen("ee").show?.(this.at(session));
    this.sound("click");
    return true;
  }

  /** The window lost focus: every screen lets go of a press in progress. */
  cancelPresses(): void {
    this.skateList = false;
    for (const s of this.screens) s.letGo?.(this.at(this.ctx.session));
  }

  /** Shuts the screens that keep the field, as chat takes the keyboard or the HUD goes. */
  private closeField(): void {
    for (const s of this.screens) if (s.keepsField && s.isOpen()) s.close(this.at(this.ctx.session));
  }

  /** The wheel while the pointer is free: the first open screen that takes it, else the debug bar. True where something took it. */
  wheel(dy: number, mode = 0, dx = 0): boolean {
    if (!this.console.open) {
      const top = this.takingAll(), c = this.at(this.ctx.session);
      for (const s of top ? [top] : this.screens) if (s.isOpen() && s.wheel?.(dy, mode, c, dx)) return true;
    }
    return this.debug?.wheel(dy) ?? false;
  }

  private focusTo(key: number): void { this.menuFocus = this.focusNext = key; }

  private moveFocus(by: number): void {
    // A screen that moves its own focus keeps it among its own buttons.
    const own = this.takingAll() ?? this.focusing();
    const at0 = own ? this.screens.indexOf(own) : -1;
    const keys = this.frame.nodes.slice(0, this.frame.count).filter((n) => n.interactive && (!own || (n.owner === at0 && !n.inPlay))).map((n) => n.key);
    const at = keys.indexOf(this.menuFocus);
    if (keys.length) this.focusTo(keys[at < 0 ? (by > 0 ? 0 : keys.length - 1) : (at + by + keys.length) % keys.length]!);
  }

  navigate(direction: number): number {
    if (direction) this.moveFocus(direction);
    if (!this.frame.find(this.menuFocus)?.interactive) this.moveFocus(1);
    return this.menuFocus;
  }

  adjustFocused(by: number, end = false): boolean {
    const top = this.takingAll();
    if (this.console.open || this.chat.open || (!top && !this.creating)) return false;
    const own = top?.adjust?.(this.menuFocus, by, end, this.at(this.ctx.session));
    if (own !== undefined) return own;
    const n = this.frame.find(this.menuFocus);
    if (n?.kind !== K_SLIDER) return false;
    this.input(n.key, String(end ? (by > 0 ? 1 : 0) : n.value + by * n.step));
    return true;
  }

  /** Returns true if the interface used the key. The shell must then suppress the browser's own handling. */
  key(code: string, down: boolean, repeat: boolean, session: ClientSession | null): boolean {
    if (code !== "Escape" || !down || repeat) return this.keyed(code, down, repeat, session);
    const open = this.screens.filter((s) => s.isOpen());
    this.keyHeard = false;
    const used = this.keyed(code, down, repeat, session);
    // Escape that shut a screen with no sound of its own is heard going back.
    if (!this.keyHeard && open.some((s) => !s.isOpen())) this.sound("back");
    return used;
  }

  private keyed(code: string, down: boolean, repeat: boolean, session: ClientSession | null): boolean {
    this.join(session);
    // Left and right turn a sheet's figure while its dial has the focus (figure-box.ts).
    const figure = this.frame.figure;
    if (figure?.turner && this.menuFocus === figure.dial && (code === "ArrowLeft" || code === "ArrowRight")) {
      if (down) figure.turner.nudge(code === "ArrowLeft" ? -1 : 1);
      return true;
    }
    if (this.rail && screenRail.code?.key(this, this.rail, code, down, repeat, this.at(session))) return true;
    // A screen that takes every key has them first, and adjusts its focused control through the ctx.
    const top = this.takingAll();
    if (top) return top.key?.(code, down, repeat, this.at(session)) ?? false;
    if (down && ARROWS.includes(code) && this.adjustFocused(code === "ArrowLeft" || code === "Home" ? -1 : 1, code === "Home" || code === "End")) return true;
    const con = this.console;
    const chat = this.chat;
    if(this.creating && !con.open) {
      if(code==="ShiftLeft" || code==="ShiftRight")this.menuShift=down;
      if(code==="Tab") { if(down)this.moveFocus(this.menuShift?-1:1); return true; }
    }
    // A listed screen whose field has the keyboard takes every key, and a key it does not use is typing.
    if (!con.open) for (const s of this.screens) if (s.isOpen() && s.keyboard?.()) return s.key?.(code, down, repeat, this.at(session)) ?? false;
    if (chat.open && !con.open) {
      // The chat box has the keyboard. It handles Enter, Escape and Tab, and every other key is typing.
      if (code === "ArrowUp" || code === "ArrowDown") {
        if (down && !repeat) chat.recall(code === "ArrowUp" ? -1 : 1);
        return true;
      }
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape" && code !== "Tab") return false;
      if (!down || repeat) return true;
      if (code === "Tab") chat.cycle(session);
      else if (code === "Escape") chat.close();
      else chat.submit(session);
      return true;
    }
    const focusing = this.focusing();
    if (code === "Backquote" || (code === "Tab" && !con.open && !focusing)) {
      // A held key opens or closes once, not once per repeat.
      if (down && !repeat) con.open = !con.open;
      return true;
    }
    if (!con.open) {
      if (focusing && (code === "ShiftLeft" || code === "ShiftRight")) this.menuShift = down;
      if (focusing && (code === "Tab" || code === "ArrowDown" || code === "ArrowUp")) {
        if (down) this.moveFocus(code === "ArrowUp" || (code === "Tab" && this.menuShift) ? -1 : 1);
        return true;
      }
      const focused = this.frame.find(this.menuFocus);
      if (focusing && down && !repeat && (code === "Enter" || code === "NumpadEnter" || code === "Space") && focused?.interactive && session) {
        return focusing.pointer?.(0, this.menuFocus, focused.x + focused.w / 2, focused.y + focused.h / 2, 0, this.at(session)) ?? false;
      }
      // An open screen of the list has its keys, then a screen's keys in play.
      for (const s of this.screens) if (s.isOpen() && s.key?.(code, down, repeat, this.at(session))) return true;
      if (session && this.wantsPointerLock) for (const s of this.screens) if (s.playKey?.(code, down, repeat, this.at(session))) return true;
      if (code === "KeyH" && (this.skateList || (this.wantsPointerLock && session && session.driving >= 0 && session.own.skate))) {
        this.skateList = down;
        return true;
      }
      if (code === "Escape" && this.skateList) { this.skateList = false; return true; }
      if (code === "KeyH" && (this.inspect || this.wantsPointerLock)) { this.inspect = down; return true; }
      if (code === "Escape" && this.inspect) { if (down && !repeat) this.inspect = false; return true; }
      if (code === "KeyL" && (this.inspect || this.wantsPointerLock)) { if (down && !repeat) { this.settings.minimap = !this.settings.minimap; this.settings.changed(); } return true; }
      if (code === "Escape" && this.debug?.holdsPointer) { if (down && !repeat) this.debug.close(); return true; }
      // A screen of no group opens by its hotkey from play.
      const own = this.hotkeyed(undefined, code);
      if (own && this.wantsPointerLock && !this.creating) {
        if (down && !repeat) own.show?.(this.at(session));
        return true;
      }
      // Chat does not open while the session is in the creator.
      if (CHAT_KEYS[code] !== undefined && !this.creating) {
        // The slash key opens the box with the slash typed, for a command (chat.ts); Tab in the box reaches the tribe's channel.
        if (down && !repeat) { this.closeField(); chat.begin(code === "Enter" || code === "NumpadEnter" ? chat.channel : CHAT_KEYS[code]!, session); if (code === "Slash") chat.input = "/"; }
        return true;
      }
      // Screens leave the keyboard to the body, so the survivor can keep walking with one open.
      const shifted = this.shift ? this.screens.find((s) => s.shiftKeys?.[code] !== undefined) : undefined;
      const hot = shifted ?? this.hotkeyed("bag", code), tab = shifted?.shiftKeys![code] ?? 0;
      if (hot || (code === "Escape" && this.openIn("bag"))) {
        // A key whose tab is up closes it, and else shows its tab.
        if (down && !repeat) this.openBag(hot && !(hot.isOpen() && (hot.tab ?? 0) === tab) ? hot : null, tab, this.at(session));
        return true;
      }
      if (code === "Escape") {
        if (down && !repeat) this.escaped();
        return true;
      }
      return false;
    }
    if (!down) return code === "Escape" || code === "Enter" || code === "Tab" || code === "ArrowUp" || code === "ArrowDown" || code === "PageUp" || code === "PageDown";
    switch (code) {
      case "Tab":
        // Kept from the browser, which would move focus out of the field.
        return true;
      case "Escape":
        con.open = false;
        return true;
      case "Enter":
        con.submit((line) => {
          const answer = this.local?.(line) ?? null;
          if (answer !== null) con.print(answer);
          else if (!session || (session.text(line) === 0 && session.state !== "active")) con.print("not connected; nothing was sent");
        });
        return true;
      case "ArrowUp":
        con.recall(-1);
        return true;
      case "ArrowDown":
        con.recall(1);
        return true;
      case "PageUp":
        con.scroll += con.page(this.frame);
        return true;
      case "PageDown":
        con.scroll = Math.max(0, con.scroll - con.page(this.frame));
        return true;
    }
    return false;
  }

  /**
   * `kind` is 0 for down, 1 for up, 2 for move, 3 for cancel and 4 for a lift (events.ts), over an interactive node.
   * `finger` is 0 for a mouse, else the touch's number; `mods` the keys held (MOD_ bits).
   */
  pointer(kind: number, key: number, x: number, y: number, button: number, session: ClientSession | null, finger = 0, mods = 0): void {
    if (this.settings.debug && this.debug?.pointer(kind, key, x, y, button)) return;
    if (kind === 2 && finger === 0 && this.frame.find(key)?.interactive && this.hovers.over(key, this.clock())) this.sound("hover");
    // A press that comes from a press, as a key presses the focused button, is part of the first.
    if (kind !== 0 || this.pressing !== null) return this.pointed(kind, key, x, y, button, session, finger, mods);
    this.pressing = "";
    try {
      this.pointed(kind, key, x, y, button, session, finger, mods);
    } finally {
      const cue = this.pressing;
      this.pressing = null;
      if (cue) this.hear?.(cue);
    }
  }

  private pointed(kind: number, key: number, x: number, y: number, button: number, session: ClientSession | null, finger: number, mods: number): void {
    if (key === KEY_CONSOLE_DONE) { if (kind === 0) this.console.open = false; return; }
    if (key === KEY_UNMUTE) { if (kind === 0 && button === 0) { this.settings.muted = false; this.settings.changed(); } return; }
    if(this.frame.find(key)?.kind===K_SLIDER) { if(kind===0 && button===0)this.focusTo(key); return; }
    // A drag along a sheet's figure turns it, whichever screen drew the sheet (figure-box.ts).
    const figure = this.frame.figure;
    if (figure?.turner && key === figure.dial) {
      if (kind !== 0 || button === 0) figure.turner.pointer(kind, x);
      if (kind === 0 && button === 0) this.focusTo(key);
      return;
    }
    if (this.rail && screenRail.code?.press(this, this.rail, kind, key, button, this.at(session))) return;
    const top = this.takingAll();
    if (top) {
      if (kind === 0 && button === 0 && this.frame.find(key)?.interactive) this.clicked();
      return void top.pointer?.(kind, key, x, y, button, this.at(session));
    }
    if (kind === 0 && key === KEY_MENU_OPEN) return this.escaped();
    if (!session || this.console.open) return;
    if (kind === 0 && key === KEY_CHAT_OPEN && this.playingField) {
      this.closeField();
      this.chat.begin(this.chat.channel, session);
      return;
    }
    if (kind === 0 && key === KEY_CHAT_TAG) {
      this.chat.cycle(session);
      return;
    }
    if (kind === 0 && key === KEY_CHAT_SEND) {
      this.chat.submit(session);
      return;
    }
    // A node a screen of the list drew goes to that screen alone, and only while it is still open: a press can come
    // between a close and the next frame.
    const owner = this.frame.find(key)?.owner ?? -1;
    const listed = owner >= 0 ? this.screens[owner]! : null;
    if (kind === 0 && key !== 0 && !listed?.quiet) this.clicked();
    // While in the creator, nothing but the creator takes a press.
    if (this.creating && !listed) return;
    if (listed) {
      const c = this.at(session);
      c.finger = finger;
      c.mods = mods;
      // What a screen draws with the HUD takes a press while the screen is closed.
      if (listed.isOpen() || this.frame.find(key)!.inPlay) listed.pointer?.(kind, key, x, y, button, c);
      c.finger = c.mods = 0;
      return;
    }
    for (const s of this.screens) if (s.catchAll && s.isOpen()) s.pointer?.(kind, key, x, y, button, this.at(session));
  }

  input(key: number, value: string): void {
    const n=this.frame.find(key);
    if(n?.kind===K_SLIDER) {
      if(value.trim()==="" || !Number.isFinite(Number(value)))return;
      const v=Math.max(0,Math.min(1,Math.round(Number(value)/n.step)*n.step));
      if (!this.slid(key, v)) return;
      // A step heard, but not every step of a fast drag.
      const now = this.clock();
      if (v !== n.value && now - this.slidAt >= SLIDER_GAP_MS) {
        this.slidAt = now;
        this.sound("slider");
      }
      n.value = v;
      return;
    }
    if (key === KEY_CONSOLE_INPUT) this.console.edit(value);
    else if (key === KEY_CHAT_INPUT) this.chat.edit(value);
    else for (const s of this.screens) if (s.text?.(key, value, this.ctx)) return;
  }

  build(aspect: number, hud: HudModel, session: ClientSession | null): void {
    this.join(session);
    const f = this.frame;
    f.begin(aspect, this.canvasHeight);
    // The debug bar keeps its room at the foot, and everything anchored there stands over it.
    if (this.settings.debug) this.debug?.reserve(f);
    const layer = this.touch ? this.layer : null;
    const plan = layer ? layer.touchPlan(f, this.settings.muted, this.canTalk) : null;
    this.touchShown = 0;
    this.creating = inCreator(session);
    this.dead = session?.sessionState === SESSION_DEAD;
    // A screen that came up by itself, as the inventory does with a container the server opens, shuts the others.
    for (const s of this.screens) if (s.absorb?.(this.at(session, hud))) this.closeModals(this.ctx, s);
    // A survivor still in the creator has no vitals, no position and nothing to aim at.
    if (session) this.news(session, hud, this.chat.absorb(session));
    if (session && (this.creating || this.dead)) this.chat.wait(session.serverTick);
    if (this.hudHidden()) this.closeField();
    if (!this.hudHidden()) {
      const playing = this.playingField, controls = (playing || this.inspect) && !session?.open;
      // A finger's zones lie under the whole HUD while the body is being played.
      const play = plan !== null && this.touchPlay !== null && session !== null && controls && playing;
      this.ctx.touchHelp = play && !this.openedField() && !this.settings.playControls && !hud.prompt &&
        !this.placing && !this.building && !this.flyer && !this.swimmer && !hud.vehicle?.active && !session?.airSupport.flight &&
        !this.touchPlay!.stick && !this.touchPlay!.action;
      if (play) {
        this.touchPlay!.floatingPad = this.settings.floatingPad;
        this.touchPlay!.padTravel = this.settings.padTravel;
        layer!.touchZones(f, this.touchPlay!, this.building);
      }
      if (session?.airSupport.flight && controls && !this.dead) {
        // The drone's feed and its tracking boxes stand in for the HUD (hud/air-feed.ts).
        DASH_CODE.code?.buildFeed(f, hud, this.inputDevice);
        if (play) this.touchShown = layer!.touchDrone(this.frame, this.touchPlay!);
        this.buildPlay(f, session, hud);
        return;
      }
      // Marks over creatures are under the rest of the HUD. The tame wheel names its creature itself.
      if (!this.screen("tame-wheel").isOpen()) buildOverhead(f, hud.overhead);
      hud.bare = this.dead || this.bareUnder();
      const board = !!hud.vehicle?.board;
      if (!board) this.skateList = false;
      if (this.touchPlay && board !== this.touchBoard) {
        this.touchBoard = board;
        this.touchPlay.more = false;
      }
      hud.skateFeed.list = board && playing && (this.skateList || !!(plan && this.touchPlay?.more));
      buildHud(f, hud, this.settings, controls, this.inspect, plan, session ? screenRail.code?.band(this, f) : 0);
      buildCombat(f, hud.combat);
      let radioTop = Infinity;
      if (session) {
        // A finger's keyboard covers the foot of the screen, so the box it types in stands at the top.
        const band = plan ? layer!.chatTop(f, plan) : chatBand(f, hud);
        const voice = this.chat.open ? hud.voice || (this.settings.muted ? "Voice playback muted" : this.canTalk ? "Nearby voice available" : "Microphone unavailable") : "";
        radioTop = this.chat.build(f, band.top, band.bottom, session.serverTick, plan, controls, voice, session);
      }
      if (!this.chat.open) hud.combat.harvest?.draw(f, radioTop);
      if (plan && this.touchPlay && controls) {
        this.touchPlay.tools = this.settings.playControls;
        this.touchShown = layer!.touchBar(f, this.touchPlay, plan.mic);
        const slots = hud.hotbar.length;
        if (play) this.touchShown |= layer!.touchControls(f, this.touchPlay, hud, this.placing ? "placing" : this.building ? "building" : this.flyer ? "flyer" : this.swimmer ? "swimmer" : "foot", slots ? hotbarLeft(f, slots) + slots * (hotbarCell(f, slots) + 3) - 3 : 0, slots ? hotbarTop(f, slots) : f.height, this.settings.minimap ? f.top + 12 + plan.map : 0, this.creatureAhead, !this.thumbsCovered());
      }
      if (controls && session) this.buildPlay(f, session, hud);
    } else if (this.creating) this.chat.close();
    // While the console or the chat box is open, the screen under it is not built, so nothing clickable hides behind either.
    const built = this.console.open || this.chat.open ? null : this.buildModal(f, session, hud);
    if (session && built?.group === "bag") screenRail.ask();
    this.rail = session && built && screenRail.code?.build(f, built, this.ctx) ? built : null;
    // The screens over the rest, such as the name prompt, go over every other screen but under the console.
    if (!this.creating && !this.console.open && !this.takingAll()) this.buildOver(f, session, hud);
    if (!this.touch && this.settings.muted && !this.console.open) {
      const hidden = this.hudHidden();
      unmuteButton(f, hidden ? 0 : hud.compassBottom, hidden ? null : hud);
    }
    if (this.settings.debug) this.debug?.build(f);
    if (session) this.console.absorb(session);
    this.console.build(f);
    if (this.focusNext) { const node = f.find(this.focusNext); if (node) node.focus = true; this.focusNext = 0; }
  }

  /** Hears what came since the last frame: a line from someone else, a notice, a craft finished, the tribe's news. */
  private news(session: ClientSession, hud: HudModel, lines: number): void {
    if (lines & CHAT_HEARD) this.sound("chat");
    const shown = hud.combat.harvest?.shown ?? this.harvestSeen;
    if ((lines & NOTICE_HEARD || shown !== this.harvestSeen) && !this.erred) this.sound("notice");
    this.harvestSeen = shown;
    if (this.crafts.done(session)) this.sound("craft/done");
    if (this.tribeNews.news(session)) this.sound("tribe");
    this.erred = false;
  }

  /** What the screens of the list draw with the HUD while the body is played. */
  private buildPlay(f: UiFrame, session: ClientSession, hud: HudModel): void {
    f.inPlay = true;
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i]!;
      if (!s.play) continue;
      f.owner = i;
      const start = f.count;
      s.play(f, this.at(session, hud));
      if (s.name === "talk") instrumentSkin(f, start);
    }
    f.owner = -1;
    f.inPlay = false;
  }

  /** The open screen of the list that moves its own focus, if any. */
  private focusing(): Screen | null {
    for (const s of this.screens) if (s.focusNav && s.isOpen()) return s;
    return null;
  }

  /** Builds every open screen of the "over" layer, in the list's order. */
  private buildOver(f: UiFrame, session: ClientSession | null, hud: HudModel): void {
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i]!;
      if (s.layer !== "over" || !s.isOpen()) continue;
      f.owner = i;
      const start = f.count;
      s.build(f, this.at(session, hud));
      instrumentSkin(f, start);
    }
    f.owner = -1;
  }

  /** Builds the first open modal screen of the list, and returns it; null where none is open. */
  private buildModal(f: UiFrame, session: ClientSession | null, hud: HudModel): Screen | null {
    for (let i = 0; i < this.screens.length; i++) {
      const s = this.screens[i]!;
      if (s.layer !== "modal" || !s.isOpen()) continue;
      f.owner = i;
      const start = f.count;
      s.build(f, this.at(session, hud));
      instrumentSkin(f, start);
      f.owner = -1;
      return s;
    }
    return null;
  }
}
