// The desk's terminal (planning/workstreams/uplink.md, Terminal): a Tek console that comes up while the survivor sits
// at a desk with its box open, and goes as they get up. Its apps stand down the left edge: Fabricate (the desk's own
// crafting), Satellite (the view from the sky through the desk's far eye), Tracker (the creature search over that
// view) and Strike (the ion cannon, aimed on that view). The view is the sky screen's own, drawn inside the frame with
// its presses its own; the terminal gives it the far eye (terminal-sat.ts) and shuts it on Fabricate and on getting up.
// Escape or STAND UP closes the desk's box, which stands the survivor up (server/rest.ts).

import { CMD_CLOSE } from "../../../shared/net/protocol.ts";
import { foundOf } from "../found.ts";
import type { ClientSession } from "../session.ts";
import { closeSky, openSky, skyOf } from "../sky-view.ts";
import { TERMINAL_BANDS, atDesk } from "../terminal-load.ts";
import { uplinkOf } from "../uplink.ts";
import { K_PANEL, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { DESK_KEYS_W, SkyScreen } from "./sky-screen.ts";
import { FabApp } from "./terminal-fab.ts";
import { DeskEye } from "./terminal-sat.ts";
import { StrikeApp, strikeDishes } from "./terminal-strike.ts";
import { TK_EDGE, TK_GLASS, TK_HEAD, TK_KEY, TK_READ_BIG, TK_SCAN, TK_SMALL, TK_TEXT, TK_WARN, glass, key, words } from "./tek-kit.ts";
import { Tracker, type TrackerView } from "./tracker.ts";

export type TerminalApp = "fab" | "sat" | "track" | "strike";
/** The apps down the left edge, in order, with their number keys. */
export const TERMINAL_APPS: readonly TerminalApp[] = ["fab", "sat", "track", "strike"];
const APP_WORDS: Record<TerminalApp, string> = { fab: "FABRICATE", sat: "SATELLITE", track: "TRACKER", strike: "STRIKE" };

const K = TERMINAL_BANDS[0].from;
/** The frame's keys: the bar, the rail and its apps, the status strip, the corners, the overlay while the eye comes. */
export const KEY_TERMINAL_APP = K + 10;
export const KEY_TERMINAL_STAND = K + 4;
/** Under each app's key, a word of its state. */
export const KEY_TERMINAL_APP_STATE = K + 20;
const BAR = K, TITLE = K + 2, SIGNAL = K + 3, RAIL = K + 5, APP_WORDS_KEY = KEY_TERMINAL_APP_STATE, STRIP = K + 30, STRIP_WORDS = K + 32, CORNERS = K + 40, WAIT = K + 50;
export const KEY_TERMINAL_FAB = K + 100, KEY_TERMINAL_TRACKER = K + 400, KEY_TERMINAL_STRIKE = K + 600;
/** Units: the bar's height, the rail's width, the side panel's width over the view. */
const BAR_H = 46, RAIL_W = 150, SIDE_W = 360;
/** How fast the grain over the view comes and goes, a share of the way each frame. */
const NOISE_EASE = 0.12;

const skyApp = (a: TerminalApp): boolean => a !== "fab";

export class TerminalScreen implements Screen {
  readonly name = "terminal";
  readonly layer = "modal";
  readonly bands = TERMINAL_BANDS;
  /** The HUD under it is bare: hiding it would shut the view, which keeps the field. */
  readonly bareHud = true;
  app: TerminalApp = "fab";
  private on = false;
  /** The box it was shut for while still seated, which keeps it down until the survivor sits again. */
  private dismissed: ClientSession["open"] = null;
  /** The box as last absorbed, and whether it came this frame: the inventory then opens and asks other screens to shut. */
  private box: ClientSession["open"] = null;
  private fresh = false;
  /** The desk's far eye for this sitting. */
  eye: DeskEye | null = null;
  readonly fab = new FabApp(KEY_TERMINAL_FAB);
  readonly tracker = new Tracker(KEY_TERMINAL_TRACKER);
  readonly strike = new StrikeApp(KEY_TERMINAL_STRIKE);
  private session: ClientSession | null = null;
  private readonly view: TrackerView = {
    centre: () => {
      const v = this.session ? skyOf(this.session) : null;
      return { x: v?.x ?? 0, z: v?.z ?? 0 };
    },
    goTo: (x, z) => {
      if (!this.session) return;
      const v = skyOf(this.session);
      [v.x, v.z, v.follow, v.anchorU] = [x, z, false, -1];
    },
  };

  isOpen(): boolean {
    return this.on;
  }


  keyboard(): boolean {
    return this.on && ((this.app === "fab" && this.fab.typing) || (this.app === "track" && this.tracker.keyboard()));
  }

  typing(): boolean {
    return this.keyboard();
  }

  absorb(c: ScreenCtx): boolean {
    const s = c.session, reg = c.registry;
    const seated = !!s && !!reg && atDesk(s, reg);
    this.fresh = (s?.open ?? null) !== this.box;
    this.box = s?.open ?? null;
    if (!seated) this.dismissed = null;
    if (seated && !this.on && s!.open !== this.dismissed) this.enter(s!);
    else if (!seated && this.on) this.shut(c);
    if (!this.on || !s) return false;
    // The view, while an app over it is up: its eye, its grain while the eye comes, the aim and the find picked.
    const v = skyOf(s), sky = this.sky(c);
    if (skyApp(this.app) && !v.open && !v.asked) openSky(s, this.eye);
    this.eye?.step();
    const acquiring = this.eye?.state().acquiring ?? false;
    v.noise += ((acquiring ? 1 : 0) - v.noise) * NOISE_EASE;
    if (sky) {
      sky.pick = this.app === "strike" ? (x, z) => this.strike.aim(x, z) : null;
      sky.model.aim = this.app === "strike" ? this.strike.aimed(s) : null;
      sky.model.picked = this.app === "track" ? this.tracker.picked : -1;
    }
    return false;
  }

  /** The survivor sat down: the terminal comes up on the app it was left on. */
  private enter(s: ClientSession): void {
    this.on = true;
    this.session = s;
    this.eye = new DeskEye(s);
    if (skyApp(this.app)) openSky(s, this.eye);
  }

  /** Puts it down, and the view with it. */
  private shut(c: ScreenCtx): void {
    this.on = false;
    const s = c.session ?? this.session;
    if (s && skyOf(s).link && skyOf(s).link === this.eye) closeSky(s);
    const sky = this.sky(c);
    if (sky) [sky.pick, sky.model.aim, sky.model.picked] = [null, null, -1];
    [this.fab.typing, this.tracker.typing] = [false, 0];
    this.strike.disarm();
    this.eye = null;
  }

  close(c: ScreenCtx): void {
    // A desk's box that came this frame opened the inventory under the terminal, which shuts the rest: not this.
    if (!this.on || this.fresh) return;
    this.dismissed = c.session?.open ?? null;
    this.shut(c);
  }

  reset(_why: unknown, c: ScreenCtx): void {
    if (this.on) this.shut(c);
  }

  /** Gets up: the desk's box is closed, and the server stands the survivor up. */
  standUp(c: ScreenCtx): void {
    if (c.session?.open) c.session.command(CMD_CLOSE);
    this.dismissed = c.session?.open ?? null;
    if (this.on) this.shut(c);
  }

  /** Brings up another app: the view opens for those over it and shuts for Fabricate. */
  choose(app: TerminalApp, c: ScreenCtx): void {
    const s = c.session;
    if (!s || app === this.app) return;
    if (skyApp(app) && !skyApp(this.app)) openSky(s, this.eye);
    else if (!skyApp(app) && skyApp(this.app)) closeSky(s);
    if (app !== "strike") this.strike.disarm();
    [this.app, this.fab.typing, this.tracker.typing] = [app, false, 0];
    c.hear("tab");
  }

  private sky(c: ScreenCtx): SkyScreen | null {
    for (const s of c.screens) if (s instanceof SkyScreen) return s;
    return null;
  }

  text(key: number, value: string): boolean {
    return this.fab.text(key, value) || (this.tracker.owns(key) && this.tracker.text(key, value));
  }

  result(seq: number, code: number, c: ScreenCtx): void {
    this.eye?.result(seq, code);
    if (this.fab.result(seq, code, c.session?.tickClock ?? 0)) c.hear("error");
    this.tracker.result(seq, code);
    this.strike.result(seq, code);
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (!this.on) return false;
    const once = down && !repeat;
    if (this.keyboard()) {
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape" && code !== "Tab") return false;
      if (once) [this.fab.typing, this.tracker.typing] = [false, 0];
      return true;
    }
    if (code === "Escape") {
      if (once && !this.strike.disarm()) this.standUp(c);
      return true;
    }
    const n = /^Digit([1-4])$/.exec(code);
    if (n) {
      if (once) this.choose(TERMINAL_APPS[Number(n[1]) - 1]!, c);
      return true;
    }
    // The view's N would shut it: here the apps do.
    return code === "KeyN" && skyApp(this.app);
  }

  wheel(dy: number, mode: number, c: ScreenCtx): boolean {
    if (!this.on) return false;
    const sky = this.sky(c);
    if (skyApp(this.app)) return sky?.wheel(dy, mode) ?? true;
    this.fab.page = Math.max(0, this.fab.page + Math.sign(dy));
    return true;
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    const s = c.session, reg = c.registry;
    if (!this.on || !s || !reg) return false;
    if (kind !== 0 || button !== 0) return true;
    if (key >= KEY_TERMINAL_APP && key < KEY_TERMINAL_APP + TERMINAL_APPS.length) this.choose(TERMINAL_APPS[key - KEY_TERMINAL_APP]!, c);
    else if (key === KEY_TERMINAL_STAND) this.standUp(c);
    else if (this.app === "fab") this.fab.press(key, s, reg, c.hear);
    else if (this.app === "track") this.tracker.press(key, s, this.view);
    else if (this.app === "strike") this.strike.press(key, s);
    return true;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session, reg = c.registry;
    if (!s || !reg) return;
    const W = f.width, H = f.height, L = f.left, T = f.top, R = W - f.right, B = H - f.bottom;
    const cx = L + RAIL_W + 8, cy = T + BAR_H + 8, cw = R - cx - 8, ch = B - cy - 8;
    const side = this.app === "track" || this.app === "strike" ? Math.min(SIDE_W, cw * 0.45) : 0;
    // The view under the frame, as the sky screen's own nodes.
    const sky = this.sky(c), v = skyOf(s);
    if (skyApp(this.app) && sky && v.open) {
      const m = sky.model, own = f.owner;
      [m.insetL, m.insetT, m.insetR, m.insetB] = [RAIL_W + 8, BAR_H + 4, side > 0 ? side + 12 : 0, 44];
      f.owner = c.screens.indexOf(sky);
      sky.build(f, c);
      f.owner = own;
    }
    this.chrome(f, s, L, T, R, B);
    if (this.app === "fab") return this.fab.build(f, cx, cy, cw, ch, s, reg);
    // Over the view: its corners, the grain and words while the eye comes, and a strip of its state.
    const vw = cw - (side > 0 ? side + 8 : 0);
    const corner = (i: number, x: number, y: number, w: number, h: number): void => void (f.add(CORNERS + i, K_PANEL, x, y, w, h, TK_EDGE).alpha = 0.9);
    [[cx, cy], [cx + vw, cy], [cx, cy + ch], [cx + vw, cy + ch]].forEach(([x, y], i) => {
      corner(i * 2, i % 2 ? x! - 22 : x!, i > 1 ? y! - 2 : y!, 22, 2);
      corner(i * 2 + 1, i % 2 ? x! - 2 : x!, i > 1 ? y! - 22 : y!, 2, 22);
    });
    const eye = this.eye?.state() ?? { words: "NO EYE", acquiring: true };
    if (eye.acquiring || !v.open) {
      f.add(WAIT, K_PANEL, cx, cy, vw, ch, TK_SCAN).alpha = 0.55 + 0.45 * Math.min(1, v.noise);
      glass(f, WAIT + 3, cx + vw / 2 - 170, cy + ch / 2 - 40, 340, 76);
      words(f, WAIT + 1, cx + vw / 2 - 160, cy + ch / 2 - 26, 320, TK_READ_BIG, v.open ? "ACQUIRING SIGNAL" : "OPENING THE VIEW");
      words(f, WAIT + 2, cx + vw / 2 - 160, cy + ch / 2 + 6, 320, TK_SMALL, "THE SKY EYE IS COMING OVER THE PLACE");
    }
    // The strip leaves the view's own keys their corner (sky-screen.ts DESK_KEYS_W).
    const sy = B - 8 - 34, sw = Math.min(vw - 32 - DESK_KEYS_W, 560);
    glass(f, STRIP, cx + 12, sy, sw, 30, TK_GLASS);
    const refusal = this.eye?.refusal ?? "";
    words(f, STRIP_WORDS, cx + 22, sy + 8, 180, eye.acquiring ? TK_WARN : TK_TEXT, `EYE · ${eye.words}`);
    words(f, STRIP_WORDS + 1, cx + 210, sy + 8, sw - 210, refusal !== "" ? TK_WARN : TK_SMALL, refusal !== "" ? refusal : this.app === "strike" ? "CLICK TO AIM · DRAG PAN · WHEEL ZOOM" : "DRAG PAN · WHEEL ZOOM · V LOOK");
    if (this.app === "track") this.tracker.build(f, R - 8 - side, cy, side, ch, s, reg, this.view);
    else if (this.app === "strike") this.strike.build(f, R - 8 - side, cy, side, ch, s, this.view.centre());
  }

  /** The bar over the top, and the apps down the left edge with a word of each one's state. */
  private chrome(f: UiFrame, s: ClientSession, L: number, T: number, R: number, B: number): void {
    glass(f, BAR, L, T, R - L, BAR_H);
    words(f, TITLE, L + 16, T + 8, 260, TK_HEAD, "TEK UPLINK · TERMINAL");
    words(f, TITLE + 1, L + 16, T + 22, 320, TK_TEXT, (s.open?.name || "WORKSTATION").toUpperCase());
    const u = uplinkOf(s), lit = strikeDishes(s).length;
    words(f, SIGNAL, R - 420, T + 15, 250, u.signal ? TK_TEXT : TK_WARN, u.signal ? `SIGNAL · ${lit} ${lit === 1 ? "DISH" : "DISHES"} LIT` : "NO SIGNAL AT THIS DESK");
    key(f, KEY_TERMINAL_STAND, R - 160, T + 8, 148, 30, "STAND UP · ESC", true, false, TK_KEY);
    glass(f, RAIL, L, T + BAR_H, RAIL_W, B - T - BAR_H);
    const found = foundOf(s), eye = this.eye?.state().words ?? "";
    const state: Record<TerminalApp, string> = {
      fab: s.station ? `${s.station.jobs.length} QUEUED` : "",
      sat: skyOf(s).open ? eye : "VIEW SHUT",
      track: found.phase === "scanning" || found.phase === "waiting" ? "SCANNING" : found.tick > 0 ? `${found.creatures.length} FOUND` : "READY",
      strike: !u.ion ? "OFFLINE" : `${strikeDishes(s).reduce((n, d) => n + d.charges, 0)} CHARGES`,
    };
    TERMINAL_APPS.forEach((app, i) => {
      const y = T + BAR_H + 14 + i * 78;
      key(f, KEY_TERMINAL_APP + i, L + 10, y, RAIL_W - 20, 44, `${i + 1}  ${APP_WORDS[app]}`, true, this.app === app).label = `${APP_WORDS[app]} (${i + 1})`;
      words(f, APP_WORDS_KEY + i, L + 14, y + 50, RAIL_W - 28, app === "strike" && !u.ion ? TK_WARN : TK_SMALL, state[app]);
    });
  }
}
