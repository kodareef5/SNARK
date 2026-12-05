// The view from the sky as a screen (planning/workstreams/uplink.md, View), fetched the first time it is asked for
// (sky-view.ts askSky). The body is still played by the keys; the mouse and fingers are the view's. The wheel or a pinch
// zooms, about the pointer once the middle is free; a drag pans it where it may leave the wearer. Pins are the tribe's
// markers: a right click or a long press opens a small menu to place one, or to change or take away the one under it;
// a pin of the reader's to change is dragged to a new place and sent once, as it is let go. Nobody is given orders here.
// On a helmet a SCAN button opens the creature search beside the picture (tracker.ts). At a desk the terminal draws the
// view inside its frame (terminal.ts): the view then shuts no other screen, and a click may aim a strike (`pick`).

import { PIN_LABEL_BYTES, RESULT_DENIED, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, RESULT_RATE } from "../../../shared/net/protocol.ts";
import { fitBytes } from "../../../shared/net/codec.ts";
import { pinEdit } from "../pin-edit.ts";
import { PIN_TINT, PIN_WORDS, mayUnpin, pinAt, unpin, type PinView } from "../pins.ts";
import type { ClientSession } from "../session.ts";
import { SKY_BANDS, SKY_FIRST, SKY_LOOKS, SKY_PAN, SKY_STEP, closeSky, pickSky, skyOf, type SkyView } from "../sky-view.ts";
import { K_HOLD, K_INPUT, type UiFrame } from "./nodes.ts";
import { panelButton, panelField, panelWords } from "./panel-layout.ts";
import { KEY_SKY, KEY_SKY_BUTTON, KEY_SKY_MENU, KEY_SKY_SURFACE, PIN_SIDE, SkyModel, buildSky, fillSky } from "./sky-marks.ts";
import { wheelNotches, type Screen, type ScreenCtx } from "./screen.ts";
import { S_FEED_SMALL_LEFT, S_HUD_HIT, S_INPUT } from "./style.ts";
import { key as tekKey } from "./tek-kit.ts";
import { Tracker, type TrackerView } from "./tracker.ts";

/** The second held surface, by touch: the picture but the lower left, where the move stick stays. */
const KEY_SKY_SURFACE_2 = KEY_SKY + 9;
/** The buttons down the right, in order. */
const B_IN = 0, B_OUT = 1, B_LOOK = 2, B_BACK = 3, B_CLOSE = 4, B_FIND = 5;
/** At a desk the buttons are a row of the terminal's keys at the foot of the view, this wide in all, each this wide. */
export const DESK_KEYS_W = 206;
const DESK_KEY_W = [34, 34, 76, 50];
/** The helmet's creature search. */
export const KEY_SKY_TRACKER = KEY_SKY + 900;
/** The menu's nodes. */
const M_PANEL = 0, M_TITLE = 1, M_KIND = 2, M_SHARE = 7, M_LABEL = 8, M_DO = 9, M_DELETE = 10, M_CANCEL = 11, M_NOTE = 12;
export const KEY_SKY_LABEL = KEY_SKY_MENU + M_LABEL;
/** A refusal or an answer, under the readout, for this long. */
const NOTE_MS = 5000;
/** Units a press moves before it is a drag; milliseconds a finger is held still before a pin under it may be dragged, and before the menu opens. */
const MOVES = 4;
const HOLD_MS = 350;
const LONG_MS = 550;
/** Units from a pin's middle a press takes it. */
const PIN_REACH = PIN_SIDE;
/** The menu's width, units. */
const MENU_W = 300;

/** A press on the picture in progress: a mouse's (-1) or a finger's, and a second finger pinching with it. */
interface Grip {
  first: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  at: number;
  moved: boolean;
  /** The pin under the press that the reader may change, or null; whether it is being dragged; a finger held long enough to drag one. */
  pin: PinView | null;
  dragging: boolean;
  held: boolean;
  /** The long press opened the menu. */
  used: boolean;
  second: number;
  x2: number;
  y2: number;
  apart: number;
}

const grip = (): Grip => ({ first: 0, x: 0, y: 0, sx: 0, sy: 0, at: 0, moved: false, pin: null, dragging: false, held: false, used: false, second: 0, x2: 0, y2: 0, apart: 0 });

/** The pins' menu: where it stands, the place on the ground it is for, the pin it edits (-1 for a new one), and its choices. */
interface Menu {
  open: boolean;
  x: number;
  y: number;
  gx: number;
  gz: number;
  pin: number;
  kind: number;
  shared: boolean;
  label: string;
  typing: boolean;
}

const picked = [0, 0, 0];

export class SkyScreen implements Screen {
  readonly name = "sky";
  readonly layer = "modal";
  readonly bands = SKY_BANDS;
  readonly keepsField = true;
  readonly catchAll = true;
  readonly quiet = true;
  readonly bareHud = true;
  /** The session's view, once the screen has met it. */
  view: SkyView | null = null;
  readonly model = new SkyModel();
  private seen = -1;
  private readonly grip = grip();
  readonly menu: Menu = { open: false, x: 0, y: 0, gx: 0, gz: 0, pin: -1, kind: 0, shared: true, label: "", typing: false };
  /** Where the pointer last was over the picture, in shares of it. */
  private overU = 0.5;
  private overV = 0.5;
  /** The last word from the server or the menu, when, and the command whose answer is awaited. */
  note = "";
  private noteAt = 0;
  private asked = 0;
  /** The frame's time as last seen, ms. */
  private now = 0;
  /** A click on the picture that neither drags nor takes a pin is handed here as a place on the ground, as a strike aims. */
  pick: ((x: number, z: number) => void) | null = null;
  /** The helmet's creature search, and whether it is shown. */
  readonly tracker = new Tracker(KEY_SKY_TRACKER);
  finding = false;
  /** What the search reads of the view: its middle, and where a find pressed takes it. */
  readonly trackerView: TrackerView = {
    centre: () => ({ x: this.view?.x ?? 0, z: this.view?.z ?? 0 }),
    goTo: (x, z) => {
      const v = this.view;
      if (!v) return;
      // A helmet's view leaves the wearer only wider than SKY_PAN.
      if (!v.link) v.want = v.ground = Math.max(v.ground, SKY_PAN * 1.1);
      [v.x, v.z, v.follow, v.anchorU] = [x, z, false, -1];
    },
  };

  isOpen(): boolean {
    return this.view?.open ?? false;
  }

  absorb(c: ScreenCtx): boolean {
    if (!c.session) return false;
    const v = (this.view = skyOf(c.session));
    if (v.asked && !v.open) {
      v.asked = false;
      v.open = true;
      v.opened++;
      v.ground = v.want = SKY_FIRST;
      v.follow = true;
      v.look = 0;
      v.why = "";
    }
    this.now = v.frame?.nowMs ?? this.now;
    if (v.open && this.seen !== v.opened) {
      this.seen = v.opened;
      this.letGo();
      this.menu.open = this.menu.typing = false;
      this.tracker.typing = 0;
      this.note = "";
      // A desk's view is drawn in its terminal, which stays up.
      return v.link === null;
    }
    return false;
  }

  close(c: ScreenCtx): void {
    if (c.session) closeSky(c.session);
    this.menu.open = this.menu.typing = false;
    this.tracker.typing = 0;
    this.letGo();
  }

  reset(_why: unknown, c: ScreenCtx): void {
    this.close(c);
  }

  letGo(): void {
    Object.assign(this.grip, grip());
    this.model.ghostX = -1;
  }

  keyboard(): boolean {
    return this.isOpen() && ((this.menu.open && this.menu.typing) || (this.finding && this.tracker.keyboard()));
  }

  typing(): boolean {
    return this.keyboard();
  }

  text(key: number, value: string): boolean {
    if (this.tracker.owns(key)) return this.tracker.text(key, value);
    if (key !== KEY_SKY_LABEL) return false;
    this.menu.label = fitBytes(value, PIN_LABEL_BYTES);
    return true;
  }

  result(seq: number, code: number): void {
    this.tracker.result(seq, code);
    if (seq !== this.asked || seq === 0) return;
    this.asked = 0;
    if (code !== RESULT_OK) this.say(code === RESULT_RATE ? "Too many pins at once: wait a moment" : code === RESULT_NOT_YOURS ? "That pin is not yours to change" : code === RESULT_DENIED ? "Only a living tribe member places pins" : code === RESULT_INVALID ? "That pin is gone" : "The pin was refused");
  }

  private say(words: string): void {
    this.note = words;
    this.noteAt = this.now;
  }

  /** A pin command sent: its answer is awaited. */
  private sent(seq: number): void {
    if (seq === 0) this.say("Not sent: no connection");
    else this.asked = seq;
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const v = this.view;
    if (!v || !v.open) return false;
    if (this.keyboard() && this.tracker.keyboard()) {
      if (code === "Enter" || code === "NumpadEnter" || code === "Escape" || code === "Tab") {
        if (down && !repeat) this.tracker.typing = 0;
        return true;
      }
      return false;
    }
    if (this.keyboard()) {
      if (code === "Enter" || code === "NumpadEnter") {
        if (down && !repeat) this.commit(c.session!);
        return true;
      }
      if (code === "Escape") {
        if (down && !repeat) this.menu.typing = false;
        return true;
      }
      return false;
    }
    const once = down && !repeat;
    switch (code) {
      case "Escape":
        if (once) this.menu.open ? (this.menu.open = false) : this.close(c);
        return true;
      case "KeyN":
        // The visor's next row after SAT is its first: the view closes.
        if (once) this.close(c);
        return true;
      case "KeyV":
        if (once) v.look = (v.look + 1) % SKY_LOOKS.length;
        return true;
      case "KeyH":
      case "Home":
        if (once) v.follow = true;
        return true;
      case "Equal":
      case "NumpadAdd":
      case "Minus":
      case "NumpadSubtract":
        if (down) this.zoom(code === "Minus" || code === "NumpadSubtract" ? 1 : -1, false);
        return true;
    }
    return false;
  }

  /** `notches` of zoom, down (positive) widening, about the pointer where the middle is free and `pointed`. */
  zoom(notches: number, pointed: boolean): void {
    const v = this.view, f = v?.frame;
    if (!v || !f) return;
    v.want *= SKY_STEP ** notches;
    if (!pointed || v.follow) return;
    pickSky(f.cam, f.world.hf, this.overU, this.overV, picked);
    v.anchorU = this.overU;
    v.anchorV = this.overV;
    v.anchorX = picked[0]!;
    v.anchorZ = picked[2]!;
  }

  wheel(dy: number, mode: number): boolean {
    if (!this.isOpen()) return false;
    this.zoom(wheelNotches(dy, mode), true);
    return true;
  }

  /** The pin drawn nearest (x, y) within reach, or null. */
  private pinAt(x: number, y: number, s: ClientSession): PinView | null {
    const m = this.model;
    let best = PIN_REACH, id = -1;
    for (let i = 0; i < m.count; i++) {
      const k = m.marks[i]!;
      if (k.pin < 0) continue;
      const d = Math.hypot(k.x - x, k.y - y);
      if (d <= best) [best, id] = [d, k.pin];
    }
    return id < 0 ? null : (s.pins.find((p) => p.id === id) ?? null);
  }

  /** Whether the reader may change or take away `p`: its author, a rank over member, or the tribe's owner (server/pins.ts mayRemove). */
  mayChange(p: PinView, s: ClientSession): boolean {
    return mayUnpin(p, s.tribe.rank) || s.tribe.members.some((m) => m.owner && m.name === s.name);
  }

  /** Opens the menu at (x, y) units of `f`: for the pin under it, or a new pin where it meets the ground. */
  private menuAt(x: number, y: number, f: UiFrame, s: ClientSession): void {
    const v = this.view, fr = v?.frame;
    if (!v || !fr) return;
    const m = this.menu, pin = this.pinAt(x, y, s);
    pickSky(fr.cam, fr.world.hf, x / f.width, y / f.height, picked);
    [m.open, m.typing, m.x, m.y, m.gx, m.gz] = [true, false, x, y, picked[0]!, picked[2]!];
    if (pin) [m.pin, m.kind, m.shared, m.label] = [pin.id, pin.kind, pin.shared, pin.label];
    else [m.pin, m.label] = [-1, ""];
  }

  /** Places the menu's new pin, or saves the pin it edits, and shuts it. */
  private commit(s: ClientSession): void {
    const m = this.menu;
    if (!m.open) return;
    const pin = m.pin >= 0 ? s.pins.find((p) => p.id === m.pin) : undefined;
    if (m.pin >= 0 && !pin) this.say("That pin is gone");
    else if (pin) this.sent(pinEdit(s, pin.id, pin.x, pin.z, m.kind, pin.mine ? m.shared : pin.shared, m.label));
    else this.sent(pinAt(s, m.gx, m.gz, m.kind, m.shared, m.label));
    m.open = m.typing = false;
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const v = this.view, s = c.session;
    if (!v || !v.open || !s) return false;
    const f = c.frame;
    if (key >= KEY_SKY_MENU && key < KEY_SKY_MENU + 30) {
      if (kind === 0 && button === 0) this.pressMenu(key - KEY_SKY_MENU, s);
      return true;
    }
    if (this.tracker.owns(key)) {
      if (kind === 0 && button === 0) this.tracker.press(key, s, this.trackerView);
      return true;
    }
    if (key >= KEY_SKY_BUTTON && key <= KEY_SKY_BUTTON + B_FIND) {
      if (kind === 0 && button === 0) this.pressButton(key - KEY_SKY_BUTTON, c);
      return true;
    }
    if (kind === 3) {
      this.letGo();
      return true;
    }
    if (kind === 0 || kind === 2) [this.overU, this.overV] = [x / f.width, y / f.height];
    if (button === 2) {
      if (kind === 0) this.menuAt(x, y, f, s);
      return true;
    }
    if (button !== 0 && kind <= 1) return true;
    const g = this.grip, finger = c.finger || -1, now = this.now;
    if (kind === 0) {
      if (g.first === 0 || finger === g.first) {
        Object.assign(g, grip());
        [g.first, g.x, g.y, g.sx, g.sy, g.at] = [finger, x, y, x, y, now];
        this.menu.typing = false;
        this.tracker.typing = 0;
        // A mouse takes a pin it may change at once; a finger once it has held still a moment (build). Aiming takes none.
        const pin = this.pick ? null : this.pinAt(x, y, s);
        g.pin = pin && this.mayChange(pin, s) ? pin : null;
        if (finger < 0) {
          g.held = g.pin !== null;
          if (this.menu.open) this.menu.open = false;
        }
      } else if (g.second === 0) {
        [g.second, g.x2, g.y2, g.apart, g.moved, g.dragging, g.pin] = [finger, x, y, Math.hypot(x - g.x, y - g.y), true, false, null];
        this.model.ghostX = -1;
      }
      return true;
    }
    if (kind === 2) {
      if (finger === g.second) [g.x2, g.y2] = [x, y];
      else if (finger !== g.first) return true;
      if (g.second !== 0) {
        if (finger === g.first) [g.x, g.y] = [x, y];
        // Two fingers: apart is wider, closer is nearer, about the middle between them.
        const apart = Math.hypot(g.x2 - g.x, g.y2 - g.y);
        if (g.apart > 8 && apart > 8) {
          [this.overU, this.overV] = [(g.x + g.x2) / 2 / f.width, (g.y + g.y2) / 2 / f.height];
          this.zoom(Math.log(g.apart / apart) / Math.log(SKY_STEP), true);
        }
        g.apart = apart;
        return true;
      }
      if (!g.moved && Math.hypot(x - g.sx, y - g.sy) > MOVES) g.moved = true;
      if (!g.moved || g.used) return true;
      if (g.pin && g.held) {
        g.dragging = true;
        [this.model.ghostX, this.model.ghostY, this.model.ghostTint] = [x, y, PIN_TINT[g.pin.kind] ?? 0xffffff];
      } else if (v.free && v.frame) {
        // The picture goes with the pointer: right is east, which is -x; down is south, which is -z.
        const per = v.ground / f.height;
        v.x += (x - g.x) * per;
        v.z += (y - g.y) * per;
        v.follow = false;
        v.anchorU = -1;
      }
      [g.x, g.y] = [x, y];
      return true;
    }
    // Let go: a dragged pin goes where it was dropped, in one edit.
    if (finger === g.second) {
      g.second = 0;
      return true;
    }
    if (finger !== g.first) return true;
    // A tap beside the menu shuts it; a long press that opened it does not.
    if (!g.moved && !g.used) this.menu.open = this.menu.typing = false;
    if (g.dragging && g.pin && v.frame) {
      pickSky(v.frame.cam, v.frame.world.hf, x / f.width, y / f.height, picked);
      const p = g.pin;
      this.sent(pinEdit(s, p.id, picked[0]!, picked[2]!, p.kind, p.shared, p.label));
    } else if (!g.moved && !g.used && this.pick && v.frame) {
      pickSky(v.frame.cam, v.frame.world.hf, x / f.width, y / f.height, picked);
      this.pick(picked[0]!, picked[2]!);
    }
    this.letGo();
    return true;
  }

  private pressButton(b: number, c: ScreenCtx): void {
    const v = this.view!;
    if (b === B_IN || b === B_OUT) this.zoom(b === B_IN ? -1 : 1, false);
    else if (b === B_LOOK) v.look = (v.look + 1) % SKY_LOOKS.length;
    else if (b === B_BACK) v.follow = true;
    else if (b === B_CLOSE) this.close(c);
    else if (b === B_FIND) {
      this.finding = !this.finding;
      this.tracker.typing = 0;
    }
  }

  private pressMenu(k: number, s: ClientSession): void {
    const m = this.menu, pin = m.pin >= 0 ? s.pins.find((p) => p.id === m.pin) : undefined;
    const may = !pin || this.mayChange(pin, s);
    m.typing = k === M_LABEL && may;
    if (k >= M_KIND && k < M_KIND + PIN_WORDS.length && may) m.kind = k - M_KIND;
    else if (k === M_SHARE && (!pin || pin.mine)) m.shared = !m.shared;
    else if (k === M_DO && may) this.commit(s);
    else if (k === M_DELETE && pin && may) {
      this.sent(unpin(s, pin.id));
      m.open = false;
    } else if (k === M_CANCEL) m.open = m.typing = false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const v = this.view, s = c.session, W = f.width, H = f.height, m = this.model, g = this.grip;
    m.touch = c.inputDevice === 2;
    const desk = !!v?.link, finding = this.finding && !desk && !!s && !!c.registry;
    if (!desk) [m.insetL, m.insetT, m.insetR, m.insetB, m.picked] = [0, 0, 0, 0, finding ? this.tracker.picked : -1];
    if (v?.frame && s && c.hud) fillSky(m, v, v.frame, c.hud, W, H);
    // A finger held still: first a pin under it may be dragged, then the menu opens.
    if (s && g.first > 0 && !g.moved && g.second === 0 && !g.used) {
      if (g.pin && this.now - g.at >= HOLD_MS) g.held = true;
      if (this.now - g.at >= LONG_MS) {
        g.used = true;
        this.menuAt(g.x, g.y, f, s);
      }
    }
    if (this.note !== "" && this.now - this.noteAt > NOTE_MS) this.note = "";
    const hold = (key: number, x: number, y: number, w: number, h: number): void => {
      const n = f.add(key, K_HOLD, x, y, w, h, S_HUD_HIT);
      n.interactive = true;
      n.label = "View from the sky";
    };
    if (m.touch) {
      hold(KEY_SKY_SURFACE, 0, 0, W, H * 0.55);
      hold(KEY_SKY_SURFACE_2, W * 0.4, H * 0.55, W * 0.6, H * 0.45);
    } else hold(KEY_SKY_SURFACE, 0, 0, W, H);
    buildSky(f, m, W, H);
    if (this.note !== "") f.text(KEY_SKY + 5, f.left + m.insetL + 16, f.top + m.insetT + 48, 420, S_FEED_SMALL_LEFT, this.note.toUpperCase());
    // The buttons down the right. At a desk the terminal shuts the view and has a search of its own, and the rest are a
    // row of its keys in the corner of the strip at the view's foot, clear of the marks.
    const side = 40, bx = W - f.right - m.insetR - side - 12, by = f.top + m.insetT + 60;
    const words = ["+", "-", SKY_LOOKS[m.look]!.label, desk ? "MID" : "ME", "X", "SCAN"];
    const labels = ["Zoom in", "Zoom out", "Next look: plain, night, heat (V)", desk ? "Back over the eye (H)" : "Back over you (H)", "Close the view (Esc)", "Creature search"];
    if (desk) {
      let x = W - f.right - m.insetR - 12 - DESK_KEYS_W;
      [B_IN, B_OUT, B_LOOK, B_BACK].forEach((b, i) => {
        tekKey(f, KEY_SKY_BUTTON + b, x, H - f.bottom - 42, DESK_KEY_W[i]!, 30, words[b]!, b !== B_BACK || !m.follow).label = labels[b]!;
        x += DESK_KEY_W[i]! + 4;
      });
    } else [B_IN, B_OUT, B_LOOK, B_BACK, B_FIND, B_CLOSE].forEach((b, i) => {
      const n = panelButton(f, KEY_SKY_BUTTON + b, bx, by + i * (side + 6), side, side, words[b]!, b !== B_BACK || !m.follow, b === B_FIND && finding);
      n.label = labels[b]!;
    });
    if (finding) {
      const tw = Math.min(330, W - f.left - f.right - side - 40), ty = f.top + 68, th = Math.min(540, H - f.bottom - 64 - ty);
      this.tracker.build(f, f.left + 12, ty, tw, th, s!, c.registry!, this.trackerView);
    }
    if (this.menu.open) this.buildMenu(f, s);
  }

  private buildMenu(f: UiFrame, s: ClientSession | null): void {
    const m = this.menu, u = 1 / (f.unit || 1), pin = m.pin >= 0 ? s?.pins.find((p) => p.id === m.pin) : undefined;
    if (m.pin >= 0 && !pin) {
      m.open = false;
      return;
    }
    const may = !pin || this.mayChange(pin, s!), share = !pin || pin.mine;
    const w = Math.min(MENU_W * u, f.width - f.left - f.right - 16), pad = 10 * u, row = 44 * u;
    const h = 46 * u + (may ? row * 3 + 18 * u : 0) + 30 * u;
    const x = Math.min(f.width - f.right - w - 8, Math.max(f.left + 8, m.x + 12)), y = Math.min(f.height - f.bottom - h - 8, Math.max(f.top + 8, m.y - 12));
    const k = (n: number): number => KEY_SKY_MENU + n;
    panelField(f, k(M_PANEL), x, y, w, h, true).interactive = true;
    const title = pin ? `${PIN_WORDS[pin.kind] ?? "Pin"} pin · ${pin.mine ? "yours" : pin.author ? `by ${pin.author}` : "the tribe's"}` : "New pin here";
    panelWords(f, k(M_TITLE), x + pad, y + 4 * u, w - 2 * pad, title, "title");
    let top = y + 46 * u;
    if (may) {
      const across = (w - 2 * pad) / PIN_WORDS.length;
      PIN_WORDS.forEach((word, i) => {
        const b = panelButton(f, k(M_KIND + i), x + pad + i * across, top, across - 2 * u, row - 4 * u, word, true, i === m.kind);
        b.label = "Pin kind: " + word;
      });
      top += row;
      const shareW = 82 * u;
      const sb = panelButton(f, k(M_SHARE), x + pad, top, shareW, row - 4 * u, m.shared ? "Tribe" : "Only me", share);
      sb.label = share ? (m.shared ? "Shared with the tribe" : "Seen by you alone") : "Only its author says who sees it";
      const label = f.add(k(M_LABEL), K_INPUT, x + pad + shareW + 6 * u, top, w - 2 * pad - shareW - 6 * u, row - 4 * u, S_INPUT);
      label.panelClass = "instrument-input";
      label.text = m.label;
      label.label = "Pin label";
      label.interactive = true;
      label.focus = m.typing;
      top += row;
      const third = (w - 2 * pad) / 3;
      panelButton(f, k(M_DO), x + pad, top, third - 4 * u, row - 4 * u, pin ? "Save" : "Place").label = pin ? "Save the pin" : "Place a pin here";
      if (pin) panelButton(f, k(M_DELETE), x + pad + third, top, third - 4 * u, row - 4 * u, "Delete").label = "Take the pin away";
      panelButton(f, k(M_CANCEL), x + pad + third * 2, top, third - 4 * u, row - 4 * u, "Cancel");
      top += row;
    } else {
      panelButton(f, k(M_CANCEL), x + w - pad - 90 * u, y + 4 * u, 90 * u, 38 * u, "Close");
      panelWords(f, k(M_NOTE), x + pad, top, w - 2 * pad, "Only its author, an officer or the owner changes it.", "muted");
      return;
    }
    if (pin && !pin.mine) panelWords(f, k(M_NOTE), x + pad, top, w - 2 * pad, "Only its author says who sees it.", "muted");
    else panelWords(f, k(M_NOTE), x + pad, top, w - 2 * pad, pin ? "Drag it on the view to move it." : "Enter places it.", "muted");
  }
}
